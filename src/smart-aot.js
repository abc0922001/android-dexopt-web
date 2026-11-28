/**
 * Smart Adaptive AOT (智慧分級編譯) - Pure Parsers & Decision Classifier
 * Zero DOM dependencies; safe for unit testing in Node.js and browser execution.
 */

const MB = 1024 * 1024;
const GIB = 1024 * 1024 * 1024;

export const SMART_AOT_CONSTANTS = {
  MB,
  GIB,
  LARGE_APP_MIN_BYTES: 50 * MB,
  EVERYTHING_MAX_BYTES: 60 * MB,
  CORE_ROLE_MAX_BYTES: 120 * MB,
  MAX_FEATURE_SPLITS_FOR_EVERYTHING: 5,
  FALLBACK_FEATURE_SPLITS_LARGE: 2,
  FALLBACK_TOTAL_SPLITS_LARGE: 5,
  SHORT_SESSION_MIN_LAUNCHES: 5,
  SHORT_SESSION_MAX_AVG_MS: 30_000,
  FALLBACK_SHORT_SESSION_MAX_TOTAL_MS: 180_000,
  EVERYTHING_QUOTA_CAP: 8,
  LOW_RAM_THRESHOLD_BYTES: Math.round(8.4 * GIB),
  ZRAM_HIGH_WATERMARK_PERCENT: 85,
  TOP_FREQUENT_PERCENTILE: 0.30,
  TOP_FREQUENT_CAP: 25,
  CORE_SYSTEM_UI_PACKAGES: ['com.android.systemui'],
  CORE_SYSTEM_PROFILE_PACKAGES: ['com.google.android.gms', 'com.android.vending'],
  PLAY_STORE_INSTALLERS: ['com.android.vending', 'com.google.android.feedback'],
};

const KNOWN_LARGE_PACKAGE_EXACT = new Set([
  'com.facebook.katana',
  'com.facebook.orca',
  'com.instagram.android',
  'com.zhiliaoapp.musically',
  'com.ss.android.ugc.trill',
  'jp.naver.line.android',
  'com.tencent.mm',
  'com.google.android.youtube',
  'com.android.chrome',
  'com.google.android.chrome',
  'com.microsoft.emmx',
  'org.mozilla.firefox',
  'com.netflix.mediaclient',
  'com.google.android.gms',
  'com.google.android.googlequicksearchbox',
  'com.google.android.apps.maps',
  'com.google.android.apps.photos',
]);

const KNOWN_LARGE_PACKAGE_PREFIXES = [
  'com.shopee.',
  'com.taobao.',
  'com.miHoYo.',
  'com.HoYoverse.',
  'com.activision.',
  'com.pubg.',
  'com.garena.',
];

const CONFIG_SPLIT_REGEX_PREFIX = /^(?:split_)?config\./i;
const CONFIG_SPLIT_REGEX_SUFFIX = /[._]config\.(?:arm64_v8a|arm64|armeabi_v7a|armeabi|x86_64|x86|hdpi|mdpi|xhdpi|xxhdpi|xxxhdpi|tvdpi|anydpi|nodpi|[a-z]{2}(?:_[a-z]{2})?)(?:\.apk)?$/i;

/**
 * Format APK byte size into human-readable string
 * @param {number} bytes
 * @returns {string}
 */
export function formatApkSize(bytes) {
  if (!bytes || typeof bytes !== 'number' || bytes <= 0) {
    return '體積未知';
  }
  if (bytes < MB) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / MB).toFixed(1)} MB`;
}

/**
 * Distinguish resource/ABI config splits (split_config.*) from dynamic feature splits
 * @param {Array<object>} splits
 * @returns {{ totalSplitCount: number, configSplitCount: number, featureSplitCount: number }}
 */
export function analyzeSplits(splits = []) {
  if (!Array.isArray(splits) || splits.length === 0) {
    return { totalSplitCount: 0, configSplitCount: 0, featureSplitCount: 0 };
  }
  let configSplitCount = 0;
  let featureSplitCount = 0;

  for (const s of splits) {
    const rawName = String(s?.fileName || s?.name || s?.splitName || s?.path || '').split('/').pop() || '';
    const isConfig = CONFIG_SPLIT_REGEX_PREFIX.test(rawName) || CONFIG_SPLIT_REGEX_SUFFIX.test(rawName);
    if (isConfig) {
      configSplitCount++;
    } else {
      featureSplitCount++;
    }
  }

  return {
    totalSplitCount: splits.length,
    configSplitCount,
    featureSplitCount,
  };
}

/**
 * Fallback heuristic when APK size cannot be read via stat
 * @param {string} packageName
 * @returns {boolean}
 */
export function isKnownLargePackage(packageName) {
  if (!packageName || typeof packageName !== 'string') return false;
  if (KNOWN_LARGE_PACKAGE_EXACT.has(packageName)) return true;
  return KNOWN_LARGE_PACKAGE_PREFIXES.some((prefix) => packageName.startsWith(prefix));
}

/**
 * Parse `/proc/meminfo` output for RAM tier and ZRAM saturation
 * @param {string} text
 * @returns {{
 *   memTotalBytes: number,
 *   memAvailableBytes: number,
 *   swapTotalBytes: number,
 *   swapFreeBytes: number,
 *   swapUsedBytes: number,
 *   zramUsagePercent: number,
 *   memTotalGbDisplay: string,
 *   isLowRamDevice: boolean,
 *   isZramHighWatermark: boolean,
 *   isMemorySafetyValveActive: boolean,
 *   available: boolean
 * }}
 */
export function parseMemInfo(text) {
  const empty = {
    memTotalBytes: 0,
    memAvailableBytes: 0,
    swapTotalBytes: 0,
    swapFreeBytes: 0,
    swapUsedBytes: 0,
    zramUsagePercent: 0,
    memTotalGbDisplay: '未知',
    isLowRamDevice: false,
    isZramHighWatermark: false,
    isMemorySafetyValveActive: false,
    available: false,
  };

  if (!text || typeof text !== 'string') return empty;

  const extractKb = (key) => {
    const match = text.match(new RegExp(`^${key}:\\s*(\\d+)\\s*kB`, 'mi'));
    return match ? parseInt(match[1], 10) * 1024 : 0;
  };

  const memTotalBytes = extractKb('MemTotal');
  const memAvailableBytes = extractKb('MemAvailable');
  const swapTotalBytes = extractKb('SwapTotal');
  const swapFreeBytes = extractKb('SwapFree');

  if (memTotalBytes <= 0 && swapTotalBytes <= 0) {
    return empty;
  }

  const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);
  const zramUsagePercent = swapTotalBytes > 0
    ? Number(((swapUsedBytes / swapTotalBytes) * 100).toFixed(1))
    : 0;

  let memTotalGbDisplay = '未知';
  if (memTotalBytes > 0) {
    const gib = memTotalBytes / GIB;
    if (gib <= 4.3) memTotalGbDisplay = '4 GB';
    else if (gib <= 6.4) memTotalGbDisplay = '6 GB';
    else if (gib <= 8.5) memTotalGbDisplay = '8 GB';
    else if (gib <= 12.6) memTotalGbDisplay = '12 GB';
    else if (gib <= 16.8) memTotalGbDisplay = '16 GB';
    else if (gib <= 24.8) memTotalGbDisplay = '24 GB';
    else memTotalGbDisplay = `${gib.toFixed(1)} GB`;
  }

  const isLowRamDevice = memTotalBytes > 0 && memTotalBytes <= SMART_AOT_CONSTANTS.LOW_RAM_THRESHOLD_BYTES;
  const isZramHighWatermark = swapTotalBytes > 0 && zramUsagePercent > SMART_AOT_CONSTANTS.ZRAM_HIGH_WATERMARK_PERCENT;

  return {
    memTotalBytes,
    memAvailableBytes,
    swapTotalBytes,
    swapFreeBytes,
    swapUsedBytes,
    zramUsagePercent,
    memTotalGbDisplay,
    isLowRamDevice,
    isZramHighWatermark,
    isMemorySafetyValveActive: isLowRamDevice || isZramHighWatermark,
    available: true,
  };
}

/**
 * Parse system critical roles (IME, HOME Launcher, SystemUI) across Android 11~17 outputs
 * @param {{ defaultImeText?: string, imeListText?: string, homeResolveText?: string }} [input]
 * @returns {{
 *   defaultImePackage: string|null,
 *   enabledImePackages: Set<string>,
 *   launcherPackages: Set<string>,
 *   systemUiPackages: Set<string>
 * }}
 */
export function parseSystemRoles({ defaultImeText = '', imeListText = '', homeResolveText = '' } = {}) {
  const extractPkgFromComponent = (line) => {
    if (!line || typeof line !== 'string') return null;
    const trimmed = line.trim();
    if (!trimmed || trimmed === 'null') return null;

    // Match packageName=com.foo
    const pkgEq = trimmed.match(/packageName=([a-zA-Z0-9_\.]+)/);
    if (pkgEq && pkgEq[1] && pkgEq[1].includes('.')) return pkgEq[1];

    // Match com.foo/.Bar or com.foo/com.foo.Bar or name=com.foo/com.foo.Bar
    const slashMatch = trimmed.match(/(?:name=)?([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)\/[^\s]+/);
    if (slashMatch && slashMatch[1]) return slashMatch[1];

    // Bare package name
    if (/^[a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+$/.test(trimmed)) return trimmed;
    return null;
  };

  let defaultImePackage = null;
  for (const line of String(defaultImeText || '').split(/\r?\n/)) {
    const pkg = extractPkgFromComponent(line);
    if (pkg) {
      defaultImePackage = pkg;
      break;
    }
  }

  const enabledImePackages = new Set();
  if (defaultImePackage) enabledImePackages.add(defaultImePackage);
  for (const line of String(imeListText || '').split(/\r?\n/)) {
    const pkg = extractPkgFromComponent(line);
    if (pkg) enabledImePackages.add(pkg);
  }

  const launcherPackages = new Set();
  for (const line of String(homeResolveText || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Ignore Android ResolverActivity or FallbackHome
    if (trimmed.startsWith('android/') || trimmed.includes('FallbackHome') || trimmed.includes('ResolverActivity')) {
      continue;
    }
    const pkg = extractPkgFromComponent(trimmed);
    if (pkg && pkg !== 'android' && pkg !== 'com.android.settings') {
      launcherPackages.add(pkg);
    }
  }

  return {
    defaultImePackage,
    enabledImePackages,
    launcherPackages,
    systemUiPackages: new Set(SMART_AOT_CONSTANTS.CORE_SYSTEM_UI_PACKAGES),
  };
}

/**
 * Parse combined sh -c probe output into systemRoles, launcherText, and memInfo
 * @param {string} stdout
 */
export function parseCombinedSmartProbe(stdout) {
  const sections = {
    DEXOPT_IME_DEFAULT: '',
    DEXOPT_IME_LIST: '',
    DEXOPT_HOME: '',
    DEXOPT_LAUNCHERS: '',
    DEXOPT_MEMINFO: '',
  };

  if (stdout && typeof stdout === 'string') {
    let currentKey = null;
    for (const line of stdout.split(/\r?\n/)) {
      const markerMatch = line.match(/^===(DEXOPT_[A-Z_]+)===$/);
      if (markerMatch && Object.prototype.hasOwnProperty.call(sections, markerMatch[1])) {
        currentKey = markerMatch[1];
        continue;
      }
      if (currentKey) {
        sections[currentKey] += `${line}\n`;
      }
    }
  }

  return {
    systemRoles: parseSystemRoles({
      defaultImeText: sections.DEXOPT_IME_DEFAULT,
      imeListText: sections.DEXOPT_IME_LIST,
      homeResolveText: sections.DEXOPT_HOME,
    }),
    launcherText: sections.DEXOPT_LAUNCHERS,
    memInfo: parseMemInfo(sections.DEXOPT_MEMINFO),
  };
}

const STANDBY_BUCKET_NAME_MAP = {
  EXEMPTED: 5,
  ACTIVE: 10,
  WORKING_SET: 20,
  WORKING: 20,
  FREQUENT: 30,
  RARE: 40,
  RESTRICTED: 45,
  NEVER: 50,
};

/**
 * Parse extended fields from `dumpsys usagestats` (launchCount, lastTimeUsed, standbyBucket)
 * Handles Android 11~17 formats and avoids summing cumulative interval windows.
 * @param {string} text
 * @returns {{
 *   usageDetails: Map<string, { launchCount: number, lastTimeUsed: string|null, standbyBucket: number|null }>,
 *   hasAnyLaunchCount: boolean
 * }}
 */
export function parseExtendedUsageStats(text) {
  const usageDetails = new Map();
  if (!text || typeof text !== 'string') {
    return { usageDetails, hasAnyLaunchCount: false };
  }

  const perSectionLaunches = new Map();
  const eventLaunches = new Map();

  const ensureRecord = (pkg) => {
    if (!usageDetails.has(pkg)) {
      usageDetails.set(pkg, {
        launchCount: 0,
        lastTimeUsed: null,
        standbyBucket: null,
      });
    }
    return usageDetails.get(pkg);
  };

  let currentUser = 0;
  let currentSection = 'unknown';
  let inStandbySection = false;
  let inEventsSection = false;

  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Detect standalone user section header (0~2 leading spaces, e.g. "user=10" or "  User 10:")
    const standbyHeaderMatch = trimmed.match(/^(?:User\s+(\d+)\s+)?(?:App\s+Standby\s+States|Standby\s+Buckets|AppIdleHistory):/i);
    if (standbyHeaderMatch) {
      currentUser = standbyHeaderMatch[1] !== undefined ? parseInt(standbyHeaderMatch[1], 10) : currentUser;
      inStandbySection = true;
      inEventsSection = false;
      currentSection = 'standby';
      continue;
    }

    if (!/package\s*[=:]/i.test(line)) {
      const userHeaderMatch = line.match(/^\s{0,2}(?:user\s*=\s*(\d+)|User\s+(\d+):?)\s*$/i);
      if (userHeaderMatch) {
        currentUser = parseInt(userHeaderMatch[1] ?? userHeaderMatch[2], 10);
        inStandbySection = false;
        inEventsSection = false;
        currentSection = 'unknown';
        continue;
      }
    }

    if (/^(?:Broadcast\s+response\s+stats|Carrier\s+privileged\s+apps|Settings|mHeadlessSystemApps|mPowerWhitelistedApps)\b/i.test(trimmed)) {
      inStandbySection = false;
      inEventsSection = false;
      currentSection = 'other';
      continue;
    }

    // Detect section transitions
    if (/In-memory\s+daily\s+stats/i.test(trimmed) || /^Daily\s+stats/i.test(trimmed)) {
      currentSection = 'daily';
      inStandbySection = false;
      inEventsSection = false;
      continue;
    }
    if (/In-memory\s+weekly\s+stats/i.test(trimmed) || /^Weekly\s+stats/i.test(trimmed)) {
      currentSection = 'weekly';
      inStandbySection = false;
      inEventsSection = false;
      continue;
    }
    if (/In-memory\s+monthly\s+stats/i.test(trimmed) || /^Monthly\s+stats/i.test(trimmed)) {
      currentSection = 'monthly';
      inStandbySection = false;
      inEventsSection = false;
      continue;
    }
    if (/In-memory\s+yearly\s+stats/i.test(trimmed) || /^Yearly\s+stats/i.test(trimmed)) {
      currentSection = 'yearly';
      inStandbySection = false;
      inEventsSection = false;
      continue;
    }
    if (/^(?:events|In-memory\s+events):?$/i.test(trimmed)) {
      inEventsSection = true;
      inStandbySection = false;
      currentSection = 'events';
      continue;
    }

    const inlineUserMatch = trimmed.match(/(?:^|\s)(?:u|user)=(\d+)\b/i);
    const lineUser = inlineUserMatch ? parseInt(inlineUserMatch[1], 10) : currentUser;
    if (lineUser !== 0) {
      continue;
    }

    // Event-based foreground launch counting (fallback when summary appLaunchCount is missing)
    if (inEventsSection || (/type=(?:ACTIVITY_RESUMED|MOVE_TO_FOREGROUND)/i.test(trimmed) && /package=/i.test(trimmed))) {
      if (/type=(?:ACTIVITY_RESUMED|MOVE_TO_FOREGROUND)/i.test(trimmed)) {
        const pkgEventMatch = trimmed.match(/package[=:"'\s]+([a-zA-Z0-9_\.]+)/i);
        if (pkgEventMatch && pkgEventMatch[1] && pkgEventMatch[1].includes('.')) {
          const pkg = pkgEventMatch[1];
          eventLaunches.set(pkg, (eventLaunches.get(pkg) || 0) + 1);
          ensureRecord(pkg);
        }
      }
      continue;
    }

    // Extract package name from either `package=com.foo` or `com.foo: bucket=...`
    const pkgMatch =
      trimmed.match(/package[=:"'\s]+([a-zA-Z0-9_\.]+)/i) ||
      (inStandbySection ? trimmed.match(/^([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)\s*[:\s]/) : null);

    if (!pkgMatch || !pkgMatch[1] || !pkgMatch[1].includes('.')) continue;
    const pkg = pkgMatch[1];
    const record = ensureRecord(pkg);

    // Launch count
    const launchMatch = trimmed.match(/(?:appLaunchCount|mLaunchCount|launchCount)\s*[=:]\s*"?(\d+)"?/i);
    if (launchMatch) {
      const count = parseInt(launchMatch[1], 10);
      if (!perSectionLaunches.has(pkg)) {
        perSectionLaunches.set(pkg, { daily: 0, weekly: 0, monthly: 0, yearly: 0, unknown: 0 });
      }
      const bucket = perSectionLaunches.get(pkg);
      const key = ['daily', 'weekly', 'monthly', 'yearly'].includes(currentSection) ? currentSection : 'unknown';
      bucket[key] = Math.max(bucket[key], count);
    }

    // Last time used
    const lastTimeMatch = trimmed.match(/(?:lastTimeUsed|lastTimeVisible|lastTime)\s*[=:]\s*(?:"([^"]+)"|'([^']+)'|([^\s]+))/i);
    if (lastTimeMatch) {
      const val = (lastTimeMatch[1] || lastTimeMatch[2] || lastTimeMatch[3] || '').trim();
      if (val && !/^(?:0|1970-01-01|1969-12-31)\b/.test(val)) {
        record.lastTimeUsed = val;
      }
    }

    // Standby bucket (numeric or named)
    const bucketNumMatch = trimmed.match(/(?:standbyBucket|appStandbyBucket|bucket)\s*[=:]\s*"?(\d+)"?/i);
    if (bucketNumMatch) {
      record.standbyBucket = parseInt(bucketNumMatch[1], 10);
    } else {
      const bucketNameMatch = trimmed.match(/(?:standbyBucket|appStandbyBucket|bucket)\s*[=:]\s*"?([A-Z_]+)"?/i);
      if (bucketNameMatch) {
        const mapped = STANDBY_BUCKET_NAME_MAP[bucketNameMatch[1].toUpperCase()];
        if (mapped !== undefined) {
          record.standbyBucket = mapped;
        }
      }
    }
  }

  let hasAnyLaunchCount = false;
  for (const [pkg, record] of usageDetails.entries()) {
    const sections = perSectionLaunches.get(pkg);
    if (sections) {
      record.launchCount = sections.weekly || sections.daily || sections.unknown || 0;
    }
    if (record.launchCount === 0 && eventLaunches.has(pkg)) {
      record.launchCount = eventLaunches.get(pkg);
    }
    if (record.launchCount > 0) {
      hasAnyLaunchCount = true;
    }
  }

  return { usageDetails, hasAnyLaunchCount };
}

/**
 * Parse batch `stat -c "%s %n"` output into per-package APK size & .dm presence
 * @param {string} statText
 * @param {Map<string, string>} dirToPkgMap
 * @param {Map<string, string>} fileToPkgMap
 * @returns {Map<string, { apkSizeBytes: number, apkFileCount: number, hasDmFile: boolean }>}
 */
export function parseBatchApkStatSizes(statText, dirToPkgMap = new Map(), fileToPkgMap = new Map()) {
  const result = new Map();
  if (!statText || typeof statText !== 'string') return result;

  const ensureEntry = (pkg) => {
    if (!result.has(pkg)) {
      result.set(pkg, {
        apkSizeBytes: 0,
        apkFileCount: 0,
        hasDmFile: false,
      });
    }
    return result.get(pkg);
  };

  for (const line of statText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^(\d+)\s+(.+)$/);
    if (!match) continue;

    const size = parseInt(match[1], 10);
    const filePath = match[2].trim();
    if (!Number.isFinite(size) || size < 0) continue;

    let pkg = fileToPkgMap.get(filePath);
    if (!pkg) {
      const lastSlash = filePath.lastIndexOf('/');
      if (lastSlash > 0) {
        const dir = filePath.slice(0, lastSlash);
        pkg = dirToPkgMap.get(dir);
      }
    }
    if (!pkg) continue;

    const entry = ensureEntry(pkg);
    if (filePath.endsWith('.apk')) {
      entry.apkSizeBytes += size;
      entry.apkFileCount++;
    } else if (filePath.endsWith('.dm') && size > 0) {
      entry.hasDmFile = true;
    }
  }

  return result;
}

/**
 * Pure deterministic Smart Adaptive AOT Classifier
 * @param {Array<object>} apps Optimizable app records
 * @param {object} [deviceContext]
 * @param {object} [options]
 * @returns {{
 *   items: Array<object>,
 *   memInfo: object,
 *   systemRoles: object,
 *   summary: {
 *     totalCount: number,
 *     everythingCount: number,
 *     speedCount: number,
 *     speedProfileCount: number,
 *     skipCount: number,
 *     overCompiledCount: number,
 *     actionableCount: number,
 *     everythingQuotaCap: number,
 *     safetyValveActive: boolean
 *   }
 * }}
 */
export function classifySmartAotApps(apps = [], deviceContext = {}, options = {}) {
  const memInfo = deviceContext.memInfo || parseMemInfo('');
  const rawRoles = deviceContext.systemRoles || {};
  const systemRoles = {
    defaultImePackage: rawRoles.defaultImePackage || null,
    enabledImePackages: rawRoles.enabledImePackages instanceof Set
      ? rawRoles.enabledImePackages
      : new Set(rawRoles.enabledImePackages || []),
    launcherPackages: rawRoles.launcherPackages instanceof Set
      ? rawRoles.launcherPackages
      : new Set(rawRoles.launcherPackages || []),
    systemUiPackages: rawRoles.systemUiPackages instanceof Set
      ? rawRoles.systemUiPackages
      : new Set(rawRoles.systemUiPackages || SMART_AOT_CONSTANTS.CORE_SYSTEM_UI_PACKAGES),
  };

  const extendedUsageMap = deviceContext.extendedUsageMap instanceof Map ? deviceContext.extendedUsageMap : new Map();
  const apkStatMap = deviceContext.apkStatMap instanceof Map ? deviceContext.apkStatMap : new Map();
  const runtimeOutcomes = deviceContext.runtimeOutcomes instanceof Map ? deviceContext.runtimeOutcomes : new Map();
  const quotaCap = typeof options.everythingQuotaCap === 'number'
    ? options.everythingQuotaCap
    : SMART_AOT_CONSTANTS.EVERYTHING_QUOTA_CAP;

  const optimizableApps = (apps || []).filter((a) => a && !a.isCannotAot);

  // Merge telemetry per app
  const enriched = optimizableApps.map((app) => {
    const pkg = app.packageName;
    const extUsage = extendedUsageMap.get(pkg);
    const apkStat = apkStatMap.get(pkg);

    const foregroundMs = typeof app.foregroundMs === 'number' ? app.foregroundMs : 0;
    const dailyMs = typeof app.dailyMs === 'number' ? app.dailyMs : 0;
    const weeklyMs = typeof app.weeklyMs === 'number' ? app.weeklyMs : 0;
    const recentForegroundMs = typeof app.recentForegroundMs === 'number'
      ? app.recentForegroundMs
      : foregroundMs;
    const launchCount = typeof app.launchCount === 'number' ? app.launchCount : (extUsage?.launchCount || 0);
    const lastTimeUsed = app.lastTimeUsed || extUsage?.lastTimeUsed || null;
    const rawBucket = app.standbyBucket !== undefined && app.standbyBucket !== null
      ? app.standbyBucket
      : extUsage?.standbyBucket;
    const hasExplicitBucket = rawBucket !== undefined && rawBucket !== null;
    const effectiveBucket = hasExplicitBucket
      ? Number(rawBucket)
      : (recentForegroundMs > 0 ? 20 : 45);

    const apkSizeBytes = typeof app.apkSizeBytes === 'number' && app.apkSizeBytes > 0
      ? app.apkSizeBytes
      : (apkStat?.apkSizeBytes || 0);
    const hasKnownSize = apkSizeBytes > 0;
    const splitInfo = analyzeSplits(app.splits || []);
    const hasDmFile = Boolean(
      app.hasDmFile ||
      app.hasDmHint ||
      apkStat?.hasDmFile ||
      /\binstall-dm\b|-dm$/i.test(app.reason || '')
    );

    const installer = app.installerPackageName;
    const isPlayInstalled = installer ? SMART_AOT_CONSTANTS.PLAY_STORE_INSTALLERS.includes(installer) : false;
    const isWebApk = typeof pkg === 'string' && pkg.toLowerCase().startsWith('org.chromium.webapk.');
    const isSideloaded = !isWebApk && (Boolean(app.isSideloaded) || (!app.isSystem && !isPlayInstalled && !hasDmFile && installer !== undefined));

    const statusNorm = String(app.status || 'unknown').toLowerCase().trim();
    const isUncompiled = ['verify', 'run-from-apk', 'vdex', 'quicken', 'extract', 'unknown'].includes(statusNorm);

    return {
      ...app,
      foregroundMs,
      dailyMs,
      weeklyMs,
      recentForegroundMs,
      launchCount,
      lastTimeUsed,
      hasExplicitBucket,
      standbyBucket: effectiveBucket,
      apkSizeBytes,
      apkSizeFormatted: formatApkSize(apkSizeBytes),
      hasKnownSize,
      splitInfo,
      hasDmFile,
      isWebApk,
      isSideloaded,
      statusNorm,
      isUncompiled,
    };
  });

  // Determine whether device reports any launchCount at all
  const hasAnyLaunchCount = typeof deviceContext.hasAnyLaunchCount === 'boolean'
    ? deviceContext.hasAnyLaunchCount
    : enriched.some((a) => a.launchCount > 0);

  // Compute top 30% (capped at 25) active frequent apps (excluding dormant bucket >= 40 without recent 7d usage & WebAPK shells)
  const activePool = enriched.filter((a) => {
    if (a.isWebApk) return false;
    if (a.hasExplicitBucket && a.standbyBucket >= 40 && a.recentForegroundMs === 0) return false;
    return a.foregroundMs > 0 || a.launchCount > 0;
  });
  const topFrequentLimit = Math.min(
    SMART_AOT_CONSTANTS.TOP_FREQUENT_CAP,
    Math.ceil(activePool.length * SMART_AOT_CONSTANTS.TOP_FREQUENT_PERCENTILE)
  );
  const topFrequentSet = new Set();

  if (topFrequentLimit > 0) {
    const byPriority = [...activePool].sort((a, b) => {
      const pDiff = (b.priorityScore || 0) - (a.priorityScore || 0);
      if (pDiff !== 0) return pDiff;
      return b.foregroundMs - a.foregroundMs;
    });
    for (const item of byPriority.slice(0, topFrequentLimit)) {
      topFrequentSet.add(item.packageName);
    }

    const byLaunch = activePool.filter((a) => a.launchCount > 0).sort((a, b) => {
      if (b.launchCount !== a.launchCount) return b.launchCount - a.launchCount;
      return b.foregroundMs - a.foregroundMs;
    });
    for (const item of byLaunch.slice(0, topFrequentLimit)) {
      topFrequentSet.add(item.packageName);
    }
  }

  const everythingCandidates = [];
  const results = [];

  for (const item of enriched) {
    const pkg = item.packageName;
    const isDefaultIme = systemRoles.defaultImePackage === pkg;
    const isEnabledIme = systemRoles.enabledImePackages.has(pkg);
    const isHomeLauncher = systemRoles.launcherPackages.has(pkg);
    const isSystemUi = systemRoles.systemUiPackages.has(pkg);
    const isCoreInteractiveRole = isDefaultIme || isEnabledIme || isHomeLauncher || isSystemUi;
    const isCoreSystemProfileRole = SMART_AOT_CONSTANTS.CORE_SYSTEM_PROFILE_PACKAGES.includes(pkg);

    const isLargePackage = item.hasKnownSize
      ? (item.apkSizeBytes >= SMART_AOT_CONSTANTS.LARGE_APP_MIN_BYTES || item.splitInfo.featureSplitCount > SMART_AOT_CONSTANTS.MAX_FEATURE_SPLITS_FOR_EVERYTHING)
      : (item.splitInfo.featureSplitCount >= SMART_AOT_CONSTANTS.FALLBACK_FEATURE_SPLITS_LARGE ||
         item.splitInfo.totalSplitCount >= SMART_AOT_CONSTANTS.FALLBACK_TOTAL_SPLITS_LARGE ||
         isKnownLargePackage(pkg));

    const isActiveRecently = item.hasExplicitBucket
      ? (item.standbyBucket <= 30 || item.recentForegroundMs > 0)
      : (item.recentForegroundMs > 0);

    let roleLabel = null;
    if (isDefaultIme) roleLabel = '預設輸入法';
    else if (isEnabledIme) roleLabel = '已啟用輸入法';
    else if (isHomeLauncher) roleLabel = '預設桌面啟動器';
    else if (isSystemUi) roleLabel = '系統介面核心 (SystemUI)';

    const baseResult = {
      ...item,
      isDefaultIme,
      isEnabledIme,
      isHomeLauncher,
      isSystemUi,
      isCoreInteractiveRole,
      isCoreSystemProfileRole,
      isLargePackage,
      roleLabel,
      recommendedFilter: 'skip',
      targetCompileMode: null,
      reason: '',
      isOverCompiled: false,
      isAlreadyOptimal: false,
      defaultChecked: false,
      _everythingCandidateType: null,
    };

    // Priority 0: Pure background system daemon filter
    if (item.isSystem && !isCoreInteractiveRole && !isCoreSystemProfileRole && !item.isLauncherApp && item.foregroundMs === 0) {
      baseResult.recommendedFilter = 'skip';
      baseResult.isAlreadyOptimal = true;
      baseResult.reason = '系統底層背景服務（無前景互動），跳過維持現狀';
      results.push(baseResult);
      continue;
    }

    // Priority 0b: Chrome WebAPK shortcut shells (~300KB TWA wrappers never need/produce profiles)
    if (item.isWebApk) {
      baseResult.recommendedFilter = 'skip';
      baseResult.isAlreadyOptimal = true;
      baseResult.reason = 'Chrome WebAPK 網頁捷徑殼層（由 Chrome 引擎執行），跳過維持現狀';
      results.push(baseResult);
      continue;
    }

    // Priority 1: Core Interactive Roles (IME / Launcher / SystemUI) - evaluated BEFORE large package cap
    if (isCoreInteractiveRole) {
      if (item.hasKnownSize && item.apkSizeBytes > SMART_AOT_CONSTANTS.CORE_ROLE_MAX_BYTES) {
        baseResult.recommendedFilter = 'speed-profile';
        baseResult.reason = `${roleLabel}體積超過 120 MB (${item.apkSizeFormatted})，改採剖析導向兼顧記憶體 -> speed-profile`;
      } else {
        baseResult.recommendedFilter = 'speed';
        baseResult.reason = `${roleLabel}，低延遲優先確保零 JIT 卡頓 -> speed`;
      }
      results.push(baseResult);
      continue;
    }

    // Priority 2: Core System Profile Roles (GMS / Play Store) & Large Active Packages (>= 50 MB)
    if (isCoreSystemProfileRole) {
      baseResult.recommendedFilter = 'speed-profile';
      baseResult.reason = pkg === 'com.google.android.gms'
        ? 'Google Play 核心服務，維持頁面局部性防 ZRAM 膨脹 -> speed-profile'
        : 'Google Play 商店核心組件，維持頁面局部性 -> speed-profile';
      results.push(baseResult);
      continue;
    }

    if (isLargePackage) {
      if (isActiveRecently) {
        baseResult.recommendedFilter = 'speed-profile';
        baseResult.reason = item.hasKnownSize
          ? `大型活躍應用 (${item.apkSizeFormatted})，維持頁面局部性防 ZRAM 污染 -> speed-profile`
          : '大型多模組活躍應用，維持頁面局部性 -> speed-profile';
        results.push(baseResult);
        continue;
      }
      // Cold large package -> Priority 6 skip / de-bloat
      baseResult.recommendedFilter = 'skip';
      if (!item.isSystem && item.statusNorm === 'everything') {
        baseResult.isOverCompiled = true;
        baseResult.targetCompileMode = 'verify';
        baseResult.defaultChecked = true;
        baseResult.reason = '冷門大型套件曾設為 everything 過度編譯，建議降級為 verify 回收空間';
      } else {
        baseResult.isAlreadyOptimal = true;
        baseResult.reason = '冷門大型套件（無近期前景紀錄），跳過維持現狀';
      }
      results.push(baseResult);
      continue;
    }

    // Priority 3: `everything` candidate pool (idempotent: includes both uncompiled and already `everything`)
    const fitsEverythingSize = (!item.hasKnownSize || item.apkSizeBytes < SMART_AOT_CONSTANTS.EVERYTHING_MAX_BYTES) &&
      item.splitInfo.featureSplitCount <= SMART_AOT_CONSTANTS.MAX_FEATURE_SPLITS_FOR_EVERYTHING;

    if (fitsEverythingSize && (item.isUncompiled || item.statusNorm === 'everything')) {
      const avgSessionMs = (item.launchCount > 0 && item.foregroundMs > 0)
        ? item.foregroundMs / item.launchCount
        : Infinity;
      const isShortSession =
        (item.foregroundMs > 0 && isActiveRecently && item.launchCount >= SMART_AOT_CONSTANTS.SHORT_SESSION_MIN_LAUNCHES && avgSessionMs < SMART_AOT_CONSTANTS.SHORT_SESSION_MAX_AVG_MS) ||
        (!hasAnyLaunchCount && item.launchCount === 0 && item.standbyBucket <= 20 && item.foregroundMs > 0 && item.foregroundMs <= SMART_AOT_CONSTANTS.FALLBACK_SHORT_SESSION_MAX_TOTAL_MS);

      const isSideloadActive = item.isSideloaded && isActiveRecently;

      if (isShortSession || isSideloadActive) {
        baseResult._everythingCandidateType = isShortSession ? 'short_session' : 'sideload_active';
        everythingCandidates.push(baseResult);
        results.push(baseResult);
        continue;
      }
    }

    // Priority 4: Light/medium high-frequency apps -> `speed`
    if ((!item.hasKnownSize || item.apkSizeBytes < SMART_AOT_CONSTANTS.LARGE_APP_MIN_BYTES) &&
        item.standbyBucket <= 20 &&
        topFrequentSet.has(pkg)) {
      baseResult.recommendedFilter = 'speed';
      baseResult.reason = '高頻活躍輕量工具，完整方法編譯消除啟動延遲 -> speed';
      results.push(baseResult);
      continue;
    }

    // Priority 5: General active apps -> `speed-profile`
    if (isActiveRecently) {
      baseResult.recommendedFilter = 'speed-profile';
      baseResult.reason = '日常活躍應用，剖析導向編譯平衡空間與效能 -> speed-profile';
      results.push(baseResult);
      continue;
    }

    // Priority 6: Cold / zombie apps -> `skip` (or de-bloat if non-system & currently everything)
    baseResult.recommendedFilter = 'skip';
    if (!item.isSystem && item.statusNorm === 'everything') {
      baseResult.isOverCompiled = true;
      baseResult.targetCompileMode = 'verify';
      baseResult.defaultChecked = true;
      baseResult.reason = '冷門套件曾設為 everything 過度編譯，建議降級為 verify 回收空間';
    } else {
      baseResult.isAlreadyOptimal = true;
      baseResult.reason = '冷門低頻套件（無近期前景紀錄），跳過維持現狀';
    }
    results.push(baseResult);
  }

  // Resolve Priority 3 (`everything` candidates) deterministically without consulting `statusNorm`
  everythingCandidates.sort((a, b) => {
    if (a._everythingCandidateType !== b._everythingCandidateType) {
      return a._everythingCandidateType === 'short_session' ? -1 : 1;
    }
    if (b.launchCount !== a.launchCount) return b.launchCount - a.launchCount;
    if ((b.priorityScore || 0) !== (a.priorityScore || 0)) {
      return (b.priorityScore || 0) - (a.priorityScore || 0);
    }
    if (b.foregroundMs !== a.foregroundMs) return b.foregroundMs - a.foregroundMs;
    return a.packageName.localeCompare(b.packageName);
  });

  if (memInfo.isMemorySafetyValveActive) {
    const valveWhy = memInfo.isZramHighWatermark
      ? `ZRAM 飽和度 ${memInfo.zramUsagePercent}% > 85%`
      : `實體記憶體 ${memInfo.memTotalGbDisplay} <= 8 GB`;
    for (const cand of everythingCandidates) {
      cand.recommendedFilter = 'speed';
      cand.reason = `觸發記憶體安全閥 (${valveWhy})，自動降級為 speed -> speed`;
    }
  } else {
    everythingCandidates.forEach((cand, idx) => {
      if (idx < quotaCap) {
        cand.recommendedFilter = 'everything';
        cand.reason = cand._everythingCandidateType === 'short_session'
          ? '短時高頻啟動應用（未達 Profile 門檻），建議全量編譯 -> everything'
          : '側載活躍應用（無雲端剖析檔），建議全量編譯 -> everything';
      } else {
        const underSpeedLimit = !cand.hasKnownSize || cand.apkSizeBytes < SMART_AOT_CONSTANTS.LARGE_APP_MIN_BYTES;
        cand.recommendedFilter = underSpeedLimit ? 'speed' : 'speed-profile';
        cand.reason = `超出全機 everything 配額上限 (${quotaCap})，自動降級為 ${cand.recommendedFilter}`;
      }
    });
  }

  // Finalize action flags (isOverCompiled, isAlreadyOptimal, defaultChecked, targetCompileMode)
  for (const r of results) {
    const isLargeOrCoreProfile = Boolean(
      r.isLargePackage ||
      r.isCoreSystemProfileRole ||
      (r.isCoreInteractiveRole && r.hasKnownSize && r.apkSizeBytes > SMART_AOT_CONSTANTS.CORE_ROLE_MAX_BYTES)
    );
    r.isLargeOrCoreProfile = isLargeOrCoreProfile;
    r.runtimeOutcome = null;

    if (r.recommendedFilter !== 'skip') {
      if (r.recommendedFilter === 'everything') {
        r.targetCompileMode = 'everything';
        r.isOverCompiled = false;
        r.isAlreadyOptimal = r.statusNorm === 'everything';
        r.defaultChecked = !r.isAlreadyOptimal;
        if (r.isAlreadyOptimal && !r.reason.includes('已達最佳狀態')) {
          r.reason += '（已達最佳狀態）';
        }
      } else if (r.recommendedFilter === 'speed') {
        r.targetCompileMode = 'speed';
        if (r.statusNorm === 'speed') {
          r.isOverCompiled = false;
          r.isAlreadyOptimal = true;
          r.defaultChecked = false;
          if (!r.reason.includes('已達最佳狀態')) r.reason += '（已達最佳狀態）';
        } else if (r.statusNorm === 'everything') {
          if (memInfo.isMemorySafetyValveActive) {
            r.isOverCompiled = true;
            r.isAlreadyOptimal = false;
            r.defaultChecked = true;
          } else {
            r.isOverCompiled = false;
            r.isAlreadyOptimal = true;
            r.defaultChecked = false;
            if (!r.reason.includes('已達最佳狀態')) r.reason += '（已為 everything）';
          }
        } else {
          r.isOverCompiled = false;
          r.isAlreadyOptimal = false;
          r.defaultChecked = true;
        }
      } else if (r.recommendedFilter === 'speed-profile') {
        r.targetCompileMode = 'speed-profile';

        if (isLargeOrCoreProfile && (r.statusNorm === 'everything' || r.statusNorm === 'speed')) {
          r.isOverCompiled = true;
          r.isAlreadyOptimal = false;
          r.defaultChecked = true;
          r.reason = `${r.reason}（目前為 ${r.statusNorm}，建議降級瘦身並保留熱點）`;
        } else if (!isLargeOrCoreProfile && r.statusNorm === 'everything' && memInfo.isMemorySafetyValveActive) {
          r.isOverCompiled = true;
          r.isAlreadyOptimal = false;
          r.defaultChecked = true;
          r.reason = `${r.reason}（記憶體安全閥啟動且目前為 everything，建議降級以保護 ZRAM）`;
        } else if (r.statusNorm === 'speed-profile' || (!isLargeOrCoreProfile && (r.statusNorm === 'speed' || (r.statusNorm === 'everything' && !memInfo.isMemorySafetyValveActive)))) {
          r.isOverCompiled = false;
          r.isAlreadyOptimal = true;
          r.defaultChecked = false;
          if (!r.reason.includes('已達最佳狀態')) r.reason += '（已達最佳狀態）';
        } else {
          r.isOverCompiled = false;
          r.isAlreadyOptimal = false;
          r.defaultChecked = true;
        }
      }
    }

    // Apply verified runtime outcome from Smart AOT one-pass closed-loop execution
    const rawOutcome = runtimeOutcomes.get(r.packageName);
    const outcome = typeof rawOutcome === 'string' ? rawOutcome : rawOutcome?.outcome;
    if (outcome) {
      if (outcome === 'upgraded_to_speed_no_profile') {
        r.targetCompileMode = 'speed';
        r.isOverCompiled = false;
        r.isAlreadyOptimal = true;
        r.defaultChecked = false;
        r.runtimeOutcome = outcome;
        r.reason = '裝置尚無可用 Profile 熱點檔，已自動改用 speed 完整編譯到位（已達最佳狀態）';
      } else if (outcome === 'debloated_awaiting_profile') {
        r.targetCompileMode = 'verify';
        r.isOverCompiled = false;
        r.isAlreadyOptimal = true;
        r.defaultChecked = false;
        r.runtimeOutcome = outcome;
        r.reason = '已釋放過度編譯空間並重置為 verify（目前無有效熱點檔，待日常使用累積熱點後再升級）';
      } else if (outcome === 'awaiting_profile') {
        r.targetCompileMode = 'skip';
        r.isOverCompiled = false;
        r.isAlreadyOptimal = true;
        r.defaultChecked = false;
        r.runtimeOutcome = outcome;
        r.reason = '裝置尚無可用 Profile 熱點檔，維持輕量狀態保護 ZRAM（待累積熱點）';
      } else if (outcome === 'system_locked') {
        r.targetCompileMode = 'skip';
        r.isOverCompiled = false;
        r.isAlreadyOptimal = true;
        r.defaultChecked = false;
        r.runtimeOutcome = outcome;
        r.reason = `受系統分區／APEX 或 Manifest (useEmbeddedDex) 限制鎖定為 ${r.status}，已維持裝置允許之最佳狀態`;
      }
    }
  }

  const summary = {
    totalCount: results.length,
    everythingCount: results.filter((r) => r.recommendedFilter === 'everything').length,
    speedCount: results.filter((r) => r.recommendedFilter === 'speed').length,
    speedProfileCount: results.filter((r) => r.recommendedFilter === 'speed-profile').length,
    skipCount: results.filter((r) => r.recommendedFilter === 'skip').length,
    overCompiledCount: results.filter((r) => r.isOverCompiled).length,
    actionableCount: results.filter((r) => r.defaultChecked).length,
    everythingQuotaCap: quotaCap,
    safetyValveActive: memInfo.isMemorySafetyValveActive,
  };

  return {
    items: results,
    memInfo,
    systemRoles,
    summary,
  };
}
