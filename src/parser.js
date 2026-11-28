/**
 * Android Dexopt Web - ADB Output Parser & Categorization Engine
 */

/**
 * Parse output of `pm list packages -f`
 * Example format:
 * package:/data/app/~~ab==/com.google.android.youtube-cd==/base.apk=com.google.android.youtube
 * package:/system/priv-app/Settings/Settings.apk=com.android.settings
 * 
 * @param {string} text
 * @returns {Map<string, { packageName: string, path: string, isSystem: boolean }>}
 */
export function parsePackageList(text) {
  const result = new Map();
  if (!text) return result;

  const lines = text.split(/\r?\n/);
  const regex = /^package:(?<path>.+?)=(?<pkg>[a-zA-Z0-9_\.]+)(?:\s+installer=(?<installer>\S+))?$/;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(regex);
    if (match && match.groups) {
      const { path, pkg, installer } = match.groups;
      const isSystem = !path.startsWith('/data/app/') && !path.startsWith('/data/user/');
      const lastSlash = path.lastIndexOf('/');
      const apkDir = lastSlash > 0 ? path.slice(0, lastSlash) : '';
      const installerPackageName = installer === undefined
        ? undefined
        : (installer === 'null' ? null : installer);
      result.set(pkg, {
        packageName: pkg,
        path,
        apkDir,
        isSystem,
        installerPackageName,
      });
    }
  }

  return result;
}

/**
/**
 * Parse time duration string (e.g. "123456", "01:23:45", "1h20m") to milliseconds
 * @param {string} val
 * @returns {number}
 */
export function parseDurationToMs(val) {
  if (!val) return 0;
  val = String(val).trim();

  // If purely digits, it's milliseconds
  if (/^\d+$/.test(val)) {
    return parseInt(val, 10);
  }

  // If ends with ms (e.g. "12345ms")
  const msMatch = val.match(/^(\d+)\s*ms$/i);
  if (msMatch) {
    return parseInt(msMatch[1], 10);
  }

  // If HH:MM:SS or MM:SS
  if (val.includes(':')) {
    const parts = val.split(':').map((p) => parseInt(p, 10) || 0);
    if (parts.length === 3) {
      return (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000;
    } else if (parts.length === 2) {
      return (parts[0] * 60 + parts[1]) * 1000;
    }
  }

  // If human readable: 1h23m or 45s (ensure m doesn't match ms)
  let ms = 0;
  const hMatch = val.match(/(\d+)\s*h/i);
  const mMatch = val.match(/(\d+)\s*m(?!s)/i);
  const sMatch = val.match(/(\d+)\s*s/i);

  if (hMatch) ms += parseInt(hMatch[1], 10) * 3600000;
  if (mMatch) ms += parseInt(mMatch[1], 10) * 60000;
  if (sMatch) ms += parseInt(sMatch[1], 10) * 1000;

  return ms;
}

/**
 * Format milliseconds into human-readable duration (e.g. "1h 25m", "15m")
 * @param {number} ms
 * @returns {string}
 */
export function formatUsageDuration(ms) {
  if (!ms || ms < 60000) return '';
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${mins}m`;
}

/**
 * Check if a package is a known resource overlay, config, cutout, navbar, or shim package without DEX code
 * @param {string} pkg
 * @returns {boolean}
 */
export function isNoCodeOrOverlayPackage(pkg) {
  if (!pkg || typeof pkg !== 'string') return false;
  const lower = pkg.toLowerCase();
  return (
    lower.endsWith('.overlay') ||
    lower.includes('.overlay.') ||
    lower.endsWith('gxoverlay') ||
    lower.includes('.auto_generated_rro_') ||
    lower.includes('.auto_generated_characteristics_rro') ||
    lower.endsWith('.config') ||
    lower.includes('.config.') ||
    lower.endsWith('.ctsshim') ||
    lower.includes('.ctsshim.') ||
    lower.startsWith('com.android.internal.display.cutout.emulation.') ||
    lower.startsWith('com.android.internal.systemui.navbar.') ||
    lower.startsWith('com.google.android.trichromelibrary') ||
    lower.endsWith('.resources') ||
    lower.includes('.resources.') ||
    lower === 'com.google.android.telecomresources' ||
    lower === 'com.google.android.compos.payload' ||
    lower.endsWith('.compos.payload') ||
    lower === 'com.google.android.virtualmachine.res'
  );
}

/**
 * Calculates multi-scale log-decay priority score for AOT compilation ordering
 * based on usage time across daily, weekly, monthly, and yearly intervals.
 * 
 * 步驟一：差分去重疊 (De-accumulation)
 * ΔT_D = T_D
 * ΔT_W = max(0, T_W - T_D)
 * ΔT_M = max(0, T_M - T_W)
 * ΔT_Y = max(0, T_Y - T_M)
 * 
 * 步驟二：日均強度正規化 (Daily Usage Rate，分鐘/天)
 * R_D = ΔT_D / (1 * 60,000)
 * R_W = ΔT_W / (6 * 60,000)      (扣除當日後之 6 天)
 * R_M = ΔT_M / (23 * 60,000)     (扣除當週後之 23 天)
 * R_Y = ΔT_Y / (335 * 60,000)    (扣除當月後之 335 天)
 * 
 * 步驟三：對數邊際效用加權計分 (Priority Score)
 * PriorityScore = 0.45 * ln(1 + R_D) + 0.30 * ln(1 + R_W) + 0.15 * ln(1 + R_M) + 0.10 * ln(1 + R_Y)
 * 
 * @param {{ dailyMs?: number, weeklyMs?: number, monthlyMs?: number, yearlyMs?: number, foregroundMs?: number }} intervals
 * @returns {number} PriorityScore (non-negative, rounded to 4 decimal places)
 */
export function calculateUsagePriorityScore({ dailyMs = 0, weeklyMs = 0, monthlyMs = 0, yearlyMs = 0, foregroundMs = 0 } = {}) {
  let TD = Math.max(0, dailyMs || 0);
  let TW = Math.max(0, weeklyMs || 0);
  let TM = Math.max(0, monthlyMs || 0);
  let TY = Math.max(0, yearlyMs || 0);

  // If all intervals are 0 but a legacy/fallback foregroundMs is provided, treat it as weeklyMs
  if (TD === 0 && TW === 0 && TM === 0 && TY === 0 && foregroundMs > 0) {
    TW = foregroundMs;
  }

  // 步驟一：差分去重疊 (De-accumulation)
  const deltaTD = TD;
  const deltaTW = Math.max(0, TW - TD);
  const deltaTM = Math.max(0, TM - TW);
  const deltaTY = Math.max(0, TY - TM);

  // 步驟二：日均強度正規化 (Daily Usage Rate, in minutes/day)
  const RD = deltaTD / (1 * 60000);
  const RW = deltaTW / (6 * 60000);
  const RM = deltaTM / (23 * 60000);
  const RY = deltaTY / (335 * 60000);

  // 步驟三：對數邊際效用加權計分 (Priority Score)
  const priorityScore = (
    0.45 * Math.log(1 + RD) +
    0.30 * Math.log(1 + RW) +
    0.15 * Math.log(1 + RM) +
    0.10 * Math.log(1 + RY)
  );

  return Number(priorityScore.toFixed(4));
}

/**
 * Parse output of `dumpsys usagestats`
 * Extracts packages that have recorded foreground time across multiple intervals:
 * daily, weekly, monthly, and yearly stats.
 * Computes multi-scale log-decay priority score and prioritizes weekly stats for card display.
 * 
 * @param {string} text
 * @returns {Map<string, { foregroundMs: number, weeklyMs: number, monthlyMs: number, dailyMs: number, yearlyMs: number, priorityScore: number, weightedScore: number }>}
 */
export function parseUsageStats(text) {
  const usageMap = new Map();
  if (!text) return usageMap;

  const lines = text.split(/\r?\n/);
  let currentUser = 0;
  let currentSection = 'unknown'; // 'daily' | 'weekly' | 'monthly' | 'yearly' | 'unknown'

  const getOrCreate = (pkg) => {
    if (!usageMap.has(pkg)) {
      usageMap.set(pkg, {
        packageName: pkg,
        foregroundMs: 0,
        weeklyMs: 0,
        monthlyMs: 0,
        dailyMs: 0,
        yearlyMs: 0,
        priorityScore: 0,
        weightedScore: 0,
      });
    }
    return usageMap.get(pkg);
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const standbyHeaderMatch = trimmed.match(/^(?:User\s+(\d+)\s+)?(?:App\s+Standby\s+States|Standby\s+Buckets|AppIdleHistory):/i);
    if (standbyHeaderMatch) {
      currentUser = standbyHeaderMatch[1] !== undefined ? parseInt(standbyHeaderMatch[1], 10) : currentUser;
      continue;
    }

    if (!/package\s*[=:]/i.test(line)) {
      const userHeaderMatch = line.match(/^\s{0,2}(?:user\s*=\s*(\d+)|User\s+(\d+):?)\s*$/i);
      if (userHeaderMatch) {
        currentUser = parseInt(userHeaderMatch[1] ?? userHeaderMatch[2], 10);
        currentSection = 'unknown';
        continue;
      }
    }

    if (/^(?:Broadcast\s+response\s+stats|Carrier\s+privileged\s+apps|Settings|mHeadlessSystemApps|mPowerWhitelistedApps)\b/i.test(trimmed)) {
      continue;
    }

    // Detect interval headers in dumpsys usagestats
    if (/In-memory\s+daily\s+stats/i.test(line) || /Daily\s+stats/i.test(line)) {
      currentSection = 'daily';
      continue;
    } else if (/In-memory\s+weekly\s+stats/i.test(line) || /Weekly\s+stats/i.test(line)) {
      currentSection = 'weekly';
      continue;
    } else if (/In-memory\s+monthly\s+stats/i.test(line) || /Monthly\s+stats/i.test(line)) {
      currentSection = 'monthly';
      continue;
    } else if (/In-memory\s+yearly\s+stats/i.test(line) || /Yearly\s+stats/i.test(line)) {
      currentSection = 'yearly';
      continue;
    }

    const inlineUserMatch = trimmed.match(/(?:^|\s)(?:u|user)=(\d+)\b/i);
    const lineUser = inlineUserMatch ? parseInt(inlineUserMatch[1], 10) : currentUser;
    if (lineUser !== 0) {
      continue;
    }

    if (!line.includes('totalTime') && !line.includes('TOTAL_TIME') && !line.includes('timeActive')) {
      continue;
    }

    const pkgMatch = line.match(/package[=:"'\s]+([a-zA-Z0-9_\.]+)/i) ||
                     line.match(/([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)\s+(?:totalTime|time)/i);
    const timeMatch = line.match(/(?:TOTAL_TIME_IN_FOREGROUND|totalTimeInForeground|totalTimeUsed|totalTimeVisible|totalTimeActive|totalTime|timeActive)\s*[=:]\s*(?:"([^"]+)"|'([^']+)'|([0-9a-zA-Z:+]+))/i);

    if (pkgMatch && pkgMatch[1]) {
      const pkg = pkgMatch[1];
      if (!pkg.includes('.')) continue;

      let ms = 0;
      if (timeMatch) {
        const cleanTime = (timeMatch[1] || timeMatch[2] || timeMatch[3] || '').trim();
        ms = parseDurationToMs(cleanTime);
      }

      if (ms > 0) {
        const record = getOrCreate(pkg);
        if (currentSection === 'daily') {
          record.dailyMs = Math.max(record.dailyMs, ms);
        } else if (currentSection === 'weekly') {
          record.weeklyMs = Math.max(record.weeklyMs, ms);
        } else if (currentSection === 'monthly') {
          record.monthlyMs = Math.max(record.monthlyMs, ms);
        } else if (currentSection === 'yearly') {
          record.yearlyMs = Math.max(record.yearlyMs, ms);
        } else {
          // If no section headers were found (e.g. mock test), populate weeklyMs
          record.weeklyMs = Math.max(record.weeklyMs, ms);
        }
      }
    }
  }

  // Calculate final foregroundMs, priorityScore, and weighted activity score
  for (const [pkg, record] of usageMap.entries()) {
    // Card display prioritizes weekly; fallbacks to monthly -> daily -> yearly
    if (record.weeklyMs > 0) {
      record.foregroundMs = record.weeklyMs;
    } else if (record.monthlyMs > 0) {
      record.foregroundMs = record.monthlyMs;
    } else if (record.dailyMs > 0) {
      record.foregroundMs = record.dailyMs;
    } else if (record.yearlyMs > 0) {
      record.foregroundMs = record.yearlyMs;
    } else {
      record.foregroundMs = 0;
    }

    // App 使用頻率多尺度對數衰減評分公式（AOT 編譯優先級排序）
    record.priorityScore = calculateUsagePriorityScore(record);
    // Maintain weightedScore backward compatibility with tests
    record.weightedScore = record.priorityScore;

    if (record.foregroundMs === 0 && record.priorityScore === 0) {
      usageMap.delete(pkg);
    }
  }

  return usageMap;
}

/**
 * Parse output of launcher intent queries:
 * `cmd package query-intent-activities -a android.intent.action.MAIN -c android.intent.category.LAUNCHER`
 * 
 * @param {string} text
 * @returns {Set<string>}
 */
export function parseLauncherActivities(text) {
  const launcherPkgs = new Set();
  if (!text) return launcherPkgs;

  const lines = text.split(/\r?\n/);
  // Match lines like:
  // activity: com.google.android.youtube/com.google.android.youtube.HomeActivity
  // packageName=com.google.android.youtube
  // 4a91b40 com.google.android.youtube/.app.honeycomb.Shell$HomeActivity filter 14d1019
  // com.google.android.youtube/.HomeActivity
  for (const line of lines) {
    const pkgMatch = line.match(/packageName=([a-zA-Z0-9_\.]+)/) ||
                     line.match(/(?:activity|component)[=:\s]+([a-zA-Z0-9_\.]+)\//) ||
                     line.match(/(?:^|\s+)([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)\/[a-zA-Z0-9_\.\$]+/);
    if (pkgMatch && pkgMatch[1]) {
      const p = pkgMatch[1];
      if (p.includes('.') && !p.startsWith('android.intent') && !p.startsWith('http') && p !== 'android') {
        launcherPkgs.add(p);
      }
    }
  }

  return launcherPkgs;
}

/**
 * Parse `dumpsys package` (single stream parsing for all packages)
 * Extracts per-package Dexopt status, reason, hasCode flag, splits, and secondary DEX files.
 * 
 * @param {string} text
 * @returns {Map<string, { status: string, reason: string, hasCode: boolean, isOverlay: boolean, splits: Array<object>, secondaryDex: Array<object>, hasSecondaryDex: boolean, hasOptimizableSecondaryDex: boolean, secondaryDexSummary: object|null }>}
 */
export function parseDumpsysPackageStream(text) {
  const dexoptMap = new Map();
  if (!text) return dexoptMap;

  const lines = text.split(/\r?\n/);
  let currentInfo = null;
  let inSecondaryDexSection = false;
  let currentSubItem = null; // { type: 'primary' | 'split' | 'secondary', path: string, ... }
  let inDexoptSection = false;
  let inIgnoredSection = false;

  const pkgStartRegex = /^(?:\s*Package\s*\[(?<pkg>[a-zA-Z0-9_\.]+)\]|\s*\[(?<pkg2>[a-zA-Z0-9_\.]+)\](?!\:)|\s*Package:\s*(?<pkg3>[a-zA-Z0-9_\.]+))/i;
  const patternBrackets = /\[status=(?<status>[a-zA-Z0-9_-]+)\](?:\s+\[reason=(?<reason>[a-zA-Z0-9_-]+)\])?/i;
  const patternFilter = /(?:compilation[-_\s]*filter|\bstatus)[=:\s]+(?<status>[a-zA-Z0-9_-]+)/i;
  const patternReason = /(?:compilation[-_\s]*reason|\breason)[=:\s]+(?<reason>[a-zA-Z0-9_-]+)/i;

  const finalizePreviousInfo = () => {
    if (!currentInfo) return;

    // Detect empty package block in Dexopt state: (Issue #9 Problem 3)
    // If package appeared in Dexopt state and has 0 paths and 0 status/filter lines,
    // or matches known RRO/Overlay/Config/Shim naming pattern, mark as cannotAot
    if (isNoCodeOrOverlayPackage(currentInfo.packageName)) {
      currentInfo.hasCode = false;
      currentInfo.isOverlay = true;
      if (currentInfo.status === 'unknown') currentInfo.status = 'N/A';
      if (currentInfo.reason === 'unknown') currentInfo.reason = 'no-code';
    } else if (
      currentInfo.inDexoptSection &&
      currentInfo.pathCount === 0 &&
      !currentInfo.hasPrimaryStatus &&
      currentInfo.packageName !== 'android'
    ) {
      currentInfo.hasCode = false;
      currentInfo.isOverlay = true;
      if (currentInfo.status === 'unknown') currentInfo.status = 'N/A';
      if (currentInfo.reason === 'unknown') currentInfo.reason = 'no-code';
    }

    // Summarize secondary DEX items if present
    if (currentInfo.secondaryDex && currentInfo.secondaryDex.length > 0) {
      currentInfo.hasSecondaryDex = true;
      const optimizable = currentInfo.secondaryDex.filter((s) => s.isOptimizable);
      currentInfo.hasOptimizableSecondaryDex = optimizable.length > 0;
      currentInfo.secondaryDexSummary = {
        total: currentInfo.secondaryDex.length,
        optimizableCount: optimizable.length,
        restrictedCount: currentInfo.secondaryDex.filter((s) => s.isUnsupportedContext || s.isRemoved).length,
        compiledCount: currentInfo.secondaryDex.filter((s) => s.status === 'speed' || s.status === 'speed-profile' || s.status === 'everything').length,
      };
    }
  };

  const getOrCreateInfo = (pkg) => {
    if (!dexoptMap.has(pkg)) {
      dexoptMap.set(pkg, {
        packageName: pkg,
        status: 'unknown',
        reason: 'unknown',
        hasCode: true,
        isOverlay: false,
        hasPrimaryStatus: false,
        hasDmHint: false,
        baseApkPath: null,
        pathCount: 0,
        inDexoptSection: false,
        splits: [],
        secondaryDex: [],
        hasSecondaryDex: false,
        hasOptimizableSecondaryDex: false,
        secondaryDexSummary: null,
      });
    }
    return dexoptMap.get(pkg);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Filter out non-package section blocks in dumpsys package (e.g. ContentProvider Authorities, Key Sets, Compiler stats)
    if (/^(?:ContentProvider Authorities|Key Set Manager|Permissions|Features|Shared users|Compiler stats):/i.test(line.trim())) {
      if (/^Compiler stats:/i.test(line.trim())) {
        finalizePreviousInfo();
        currentInfo = null;
        inDexoptSection = false;
      }
      inIgnoredSection = true;
      continue;
    }
    if (/^(?:Packages:|Dexopt state:)/i.test(line.trim())) {
      inIgnoredSection = false;
    }

    if (/^Dexopt state:/i.test(line.trim())) {
      inDexoptSection = true;
    }

    if (inIgnoredSection) continue;

    const pkgMatch = line.match(pkgStartRegex);
    if (pkgMatch && pkgMatch.groups) {
      const candidatePkg = pkgMatch.groups.pkg || pkgMatch.groups.pkg2 || pkgMatch.groups.pkg3;
      // Filter out non-package identifiers (e.g. instruction sets or paths)
      if (candidatePkg && candidatePkg.includes('.') && !candidatePkg.startsWith('http')) {
        finalizePreviousInfo();
        currentInfo = getOrCreateInfo(candidatePkg);
        if (inDexoptSection || /^\s*\[[a-zA-Z0-9_\.]+\]/i.test(line)) {
          currentInfo.inDexoptSection = true;
        }
        inSecondaryDexSection = false;
        currentSubItem = null;
        continue;
      }
    }

    if (!currentInfo) continue;

    if (line.includes('hasCode=false') || line.includes('apk does not have code') || (inDexoptSection && /^\s*\(none\)\s*$/i.test(line))) {
      currentInfo.hasCode = false;
    }

    if (line.includes('overlay') && (line.includes('isOverlay=true') || line.includes('targetPackage='))) {
      currentInfo.isOverlay = true;
    }

    // Detect known secondary dex files: section
    if (/known secondary dex files:/i.test(line)) {
      inSecondaryDexSection = true;
      currentSubItem = null;
      continue;
    }

    // Detect primary or split APK path line
    const pathMatch = line.match(/^\s*path:\s*(.+)$/i);
    if (pathMatch) {
      const p = pathMatch[1].trim();
      currentInfo.pathCount++;
      const isSplit = p.includes('/split_') || p.includes('.split_') || p.includes('split_');
      const rawFileName = p.split('/').pop() || p;
      const splitCleanName = rawFileName.replace(/^split_/, '').replace(/\.apk$/, '');
      currentSubItem = {
        type: isSplit ? 'split' : 'primary',
        path: p,
        fileName: rawFileName,
        name: isSplit ? rawFileName : 'base.apk',
        splitName: isSplit ? splitCleanName : null,
        status: 'unknown',
        reason: 'unknown',
      };
      if (isSplit) {
        currentInfo.splits.push(currentSubItem);
      } else if (!currentInfo.baseApkPath) {
        currentInfo.baseApkPath = p;
      }
      continue;
    }

    // Detect secondary dex file path inside known secondary dex files:
    if (inSecondaryDexSection) {
      const secPathMatch = line.match(/^\s*(\/[a-zA-Z0-9_\-\.\/]+(?:\.jar|\.dex|\.apk))(?:\s*\(removed\))?/i);
      if (secPathMatch) {
        const secPath = secPathMatch[1].trim();
        const isRemoved = line.includes('(removed)');
        currentSubItem = {
          type: 'secondary',
          path: secPath,
          status: 'unknown',
          reason: 'unknown',
          isRemoved,
          isUnsupportedContext: false,
          isOptimizable: false,
        };
        currentInfo.secondaryDex.push(currentSubItem);
        currentInfo.pathCount++;
        continue;
      }

      // Check class loader context & removed/error location
      if (/class loader context:/i.test(line)) {
        if (/UnsupportedClassLoaderContext/i.test(line) && currentSubItem && currentSubItem.type === 'secondary') {
          currentSubItem.isUnsupportedContext = true;
          currentSubItem.isOptimizable = false;
        }
      }
      if (/location is error/i.test(line) && currentSubItem && currentSubItem.type === 'secondary') {
        currentSubItem.isRemoved = true;
        currentSubItem.isOptimizable = false;
      }
    }

    // Extract status and reason from line
    let lineStatus = null;
    let lineReason = null;

    const bracketMatch = line.match(patternBrackets);
    if (bracketMatch && bracketMatch.groups) {
      lineStatus = bracketMatch.groups.status;
      lineReason = bracketMatch.groups.reason;
    } else {
      const filterMatch = line.match(patternFilter);
      if (filterMatch && filterMatch.groups && filterMatch.groups.status) {
        const s = filterMatch.groups.status;
        if (s !== 'kOatUpToDate') lineStatus = s;
      }
      const reasonMatch = line.match(patternReason);
      if (reasonMatch && reasonMatch.groups && reasonMatch.groups.reason) {
        lineReason = reasonMatch.groups.reason;
      }
    }

    if (lineStatus || lineReason) {
      if (inSecondaryDexSection) {
        if (currentSubItem && currentSubItem.type === 'secondary') {
          if (lineStatus) currentSubItem.status = lineStatus;
          if (lineReason) currentSubItem.reason = lineReason;
          currentSubItem.isOptimizable = !currentSubItem.isUnsupportedContext &&
                                         !currentSubItem.isRemoved &&
                                         currentSubItem.status !== 'speed' &&
                                         currentSubItem.status !== 'speed-profile' &&
                                         currentSubItem.status !== 'everything';
        }
      } else if (currentSubItem && currentSubItem.type === 'split') {
        if (lineStatus) currentSubItem.status = lineStatus;
        if (lineReason) currentSubItem.reason = lineReason;
      } else {
        // Primary APK (base.apk)
        // First-Match for primary base.apk locks the main status & reason! (Issue #9 Problem 1)
        if (lineStatus && (!currentInfo.hasPrimaryStatus || currentInfo.status === 'unknown')) {
          currentInfo.status = lineStatus;
          currentInfo.hasPrimaryStatus = true;
        }
        if (lineReason && (!currentInfo.hasPrimaryReason || currentInfo.reason === 'unknown')) {
          currentInfo.reason = lineReason;
          currentInfo.hasPrimaryReason = true;
          if (/\binstall-dm\b|-dm$/i.test(lineReason)) {
            currentInfo.hasDmHint = true;
          }
        }
      }
    }
    if (/\binstall-dm\b|\/base\.dm\b/.test(line)) {
      currentInfo.hasDmHint = true;
    }
  }

  finalizePreviousInfo();
  return dexoptMap;
}

/**
 * Parse a single package's dumpsys output (for partial re-query after compile)
 * @param {string} text
 * @param {string} [expectedPackage] Optional package name to retrieve from streamMap
 * @returns {{ status: string, reason: string, hasCode: boolean, splits: Array<object>, secondaryDex: Array<object>, hasSecondaryDex: boolean, hasOptimizableSecondaryDex: boolean, secondaryDexSummary: object|null }}
 */
export function parseSinglePackageDexopt(text, expectedPackage = null) {
  const result = {
    status: 'unknown',
    reason: 'unknown',
    hasCode: true,
    splits: [],
    secondaryDex: [],
    hasSecondaryDex: false,
    hasOptimizableSecondaryDex: false,
    secondaryDexSummary: null,
  };

  if (!text) return result;

  if (text.includes('hasCode=false') || text.includes('apk does not have code')) {
    result.hasCode = false;
  }

  // Use parseDumpsysPackageStream to ensure 100% parsing parity with batch scanning
  const streamMap = parseDumpsysPackageStream(text);
  if (streamMap.size > 0) {
    let targetInfo = null;
    if (expectedPackage && streamMap.has(expectedPackage)) {
      targetInfo = streamMap.get(expectedPackage);
    } else {
      targetInfo = streamMap.values().next().value;
    }

    if (targetInfo) {
      result.status = targetInfo.status;
      result.reason = targetInfo.reason;
      result.hasCode = targetInfo.hasCode;
      result.splits = targetInfo.splits;
      result.secondaryDex = targetInfo.secondaryDex;
      result.hasSecondaryDex = targetInfo.hasSecondaryDex;
      result.hasOptimizableSecondaryDex = targetInfo.hasOptimizableSecondaryDex;
      result.secondaryDexSummary = targetInfo.secondaryDexSummary;
      return result;
    }
  }

  const bracketMatch = text.match(/\[status=(?<status>[a-zA-Z0-9_-]+)\](?:\s+\[reason=(?<reason>[a-zA-Z0-9_-]+)\])?/i);
  if (bracketMatch && bracketMatch.groups) {
    if (bracketMatch.groups.status) result.status = bracketMatch.groups.status;
    if (bracketMatch.groups.reason) result.reason = bracketMatch.groups.reason;
    return result;
  }

  const filterMatch = text.match(/(?:compilation[-_\s]*filter|\bstatus)[=:\s]+(?<status>[a-zA-Z0-9_-]+)/i);
  if (filterMatch && filterMatch.groups && filterMatch.groups.status) {
    result.status = filterMatch.groups.status;
  }

  const reasonMatch = text.match(/(?:compilation[-_\s]*reason|\breason)[=:\s]+(?<reason>[a-zA-Z0-9_-]+)/i);
  if (reasonMatch && reasonMatch.groups && reasonMatch.groups.reason) {
    result.reason = reasonMatch.groups.reason;
  }

  return result;
}

/**
 * Parse output of `getprop` or `getprop | grep -E ...`
 * Extracts system dalvik.vm and pm.dexopt properties for compiler hardware scheduling diagnostics.
 *
 * @param {string} text Raw output from getprop command
 * @returns {{
 *   defaultThreads: string|null,
 *   defaultCpuSet: string|null,
 *   bgThreads: string|null,
 *   bgCpuSet: string|null,
 *   bootThreads: string|null,
 *   bootCpuSet: string|null,
 *   imageThreads: string|null,
 *   extraFlags: string|null,
 *   dex2oatFilter: string|null,
 *   pmFilters: Record<string, string>,
 *   rawProps: Record<string, string>,
 *   summary: string
 * }}
 */
export function parseSystemDexoptProps(text) {
  const result = {
    defaultThreads: null,
    threads: null,
    defaultCpuSet: null,
    cpuSet: null,
    bgThreads: null,
    bgDexoptThreads: null,
    bgCpuSet: null,
    bgDexoptCpuSet: null,
    bootThreads: null,
    bootImageThreads: null,
    bootCpuSet: null,
    imageThreads: null,
    extraFlags: null,
    dex2oatFilter: null,
    pmFilters: {},
    pmDexopt: {},
    rawProps: {},
    summary: '',
  };

  if (!text || typeof text !== 'string') return result;

  const lines = text.split(/\r?\n/);
  // Match both `[prop.name]: [prop.value]` and `prop.name: prop.value`
  const propRegex = /^\s*\[?([a-zA-Z0-9_\.\-]+)\]?\s*[:=]\s*\[?(.*?)\]?\s*$/;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const match = trimmed.match(propRegex);
    if (!match) continue;

    const key = match[1].trim();
    const val = match[2].trim();
    result.rawProps[key] = val;

    if (key === 'dalvik.vm.dex2oat-threads') {
      result.defaultThreads = result.threads = val;
    } else if (key === 'dalvik.vm.dex2oat-cpu-set') {
      result.defaultCpuSet = result.cpuSet = val;
    } else if (key === 'dalvik.vm.bg-dexopt.threads' || key === 'dalvik.vm.background-dex2oat-threads') {
      result.bgThreads = result.bgDexoptThreads = val;
    } else if (key === 'dalvik.vm.bg-dexopt.cpu-set' || key === 'dalvik.vm.background-dex2oat-cpu-set') {
      result.bgCpuSet = result.bgDexoptCpuSet = val;
    } else if (key === 'dalvik.vm.boot-dex2oat-threads') {
      result.bootThreads = result.bootImageThreads = val;
    } else if (key === 'dalvik.vm.boot-dex2oat-cpu-set') {
      result.bootCpuSet = val;
    } else if (key === 'dalvik.vm.image-dex2oat-threads') {
      result.imageThreads = val;
    } else if (key === 'dalvik.vm.dex2oat-flags') {
      result.extraFlags = val;
    } else if (key === 'dalvik.vm.dex2oat-filter') {
      result.dex2oatFilter = val;
    } else if (key.startsWith('pm.dexopt.')) {
      const subKey = key.slice('pm.dexopt.'.length);
      result.pmFilters[subKey] = val;
      result.pmDexopt[subKey] = val;
    }
  }

  result.summary = formatCpuConfigSummary(result);
  return result;
}

/**
 * Format CPU scheduling configuration summary into human-readable Traditional Chinese
 * @param {object} props
 * @param {'default'|'cmdline'|'bg-dexopt'} [mode='default']
 * @returns {string}
 */
export function formatCpuConfigSummary(props, mode = 'default') {
  if (!props) return '裝置調度設定：系統預設排程';

  const defThreads = props.threads || props.defaultThreads || '預設';
  const defCpus = (props.cpuSet || props.defaultCpuSet) ? ` (核心 ${props.cpuSet || props.defaultCpuSet})` : '';
  const bgThreads = props.bgDexoptThreads || props.bgThreads || '預設';
  const bgCpus = (props.bgDexoptCpuSet || props.bgCpuSet) ? ` (核心 ${props.bgDexoptCpuSet || props.bgCpuSet})` : '';

  if (mode === 'cmdline') {
    return `極速全核模式：使用 ${defThreads} 執行緒${defCpus}，以 -m 指定模式全速編譯（Android 預設即為 cmdline 排程）`;
  } else if (mode === 'bg-dexopt') {
    return `溫和降溫模式：speed-profile 改以 -r bg-dexopt 限制使用 ${bgThreads} 執行緒${bgCpus} 降溫（其餘模式保留 -m 優先）`;
  }

  return `極速模式：${defThreads} 執行緒${defCpus} ｜ 省電模式：${bgThreads} 執行緒${bgCpus}`;
}

/**
 * Categorize apps into three tiers:
 * - Frequently Used (Top)
 * - General (Middle)
 * - Cannot AOT (Bottom)
 * 
 * @param {Array<{ packageName: string, path: string, isSystem: boolean }>} packageList
 * @param {Map<string, object>|Set<string>} usageData
 * @param {Set<string>} launcherSet
 * @param {Map<string, { status: string, reason: string, hasCode: boolean, isOverlay: boolean }>} dexoptMap
 * @returns {{ frequentlyUsed: Array<object>, general: Array<object>, cannotAot: Array<object> }}
 */
export function classifyApps(packageList, usageData, launcherSet, dexoptMap, { maxFrequentlyUsed = 50, minForegroundMs = 0 } = {}) {
  const cannotAot = [];
  const candidates = [];

  const getUsageDetails = (pkg) => {
    if (!usageData) return { foregroundMs: 0, dailyMs: 0, weeklyMs: 0, recentForegroundMs: 0 };
    if (usageData instanceof Map) {
      const u = usageData.get(pkg);
      if (!u) return { foregroundMs: 0, dailyMs: 0, weeklyMs: 0, recentForegroundMs: 0 };
      const foregroundMs = u.foregroundMs || 0;
      const hasGranularIntervals = (
        u.dailyMs !== undefined ||
        u.weeklyMs !== undefined ||
        u.monthlyMs !== undefined ||
        u.yearlyMs !== undefined
      );
      const dailyMs = u.dailyMs || 0;
      const weeklyMs = u.weeklyMs || 0;
      const recentForegroundMs = hasGranularIntervals ? Math.max(dailyMs, weeklyMs) : foregroundMs;
      return { foregroundMs, dailyMs, weeklyMs, recentForegroundMs };
    }
    if (usageData instanceof Set) {
      const ms = usageData.has(pkg) ? 300000 : 0;
      return { foregroundMs: ms, dailyMs: 0, weeklyMs: ms, recentForegroundMs: ms };
    }
    return { foregroundMs: 0, dailyMs: 0, weeklyMs: 0, recentForegroundMs: 0 };
  };

  const getPriorityScore = (pkg) => {
    if (usageData instanceof Map) {
      const u = usageData.get(pkg);
      if (!u) return 0;
      if (typeof u.priorityScore === 'number') return u.priorityScore;
      if (typeof u.weightedScore === 'number') {
        return u.weightedScore > 20 ? calculateUsagePriorityScore(u) : u.weightedScore;
      }
      return calculateUsagePriorityScore(u);
    }
    if (usageData instanceof Set) {
      return usageData.has(pkg) ? 1.0 : 0;
    }
    return 0;
  };

  for (const pkgItem of packageList) {
    const pkg = pkgItem.packageName;
    const dexopt = dexoptMap.get(pkg) || {
      status: 'unknown',
      reason: 'unknown',
      hasCode: true,
      isOverlay: false,
      splits: [],
      secondaryDex: [],
      hasSecondaryDex: false,
      hasOptimizableSecondaryDex: false,
      secondaryDexSummary: null,
    };

    const isCannotAot = (
      dexopt.hasCode === false ||
      dexopt.isOverlay === true ||
      dexopt.status === 'verify-none' ||
      dexopt.status === 'error' ||
      dexopt.reason === 'no-code' ||
      isNoCodeOrOverlayPackage(pkg)
    );

    const usageDetails = getUsageDetails(pkg);
    const foregroundMs = usageDetails.foregroundMs;
    const priorityScore = getPriorityScore(pkg);
    const isLauncherApp = launcherSet.has(pkg);

    // 初始狀態下不預先判定 Profile，所有 App 均為未檢查狀態 (undefined)，
    // 按鈕一律遵循頂部 Dexopt modes，直到使用者主動點擊檢查 Profile 為止
    const initialHasProfile = undefined;
    const initialOverrideMode = undefined;

    const appRecord = {
      packageName: pkg,
      displayName: formatDisplayName(pkg),
      path: pkgItem.path,
      apkDir: pkgItem.apkDir || '',
      baseApkPath: dexopt.baseApkPath || pkgItem.path,
      installerPackageName: pkgItem.installerPackageName,
      hasDmHint: Boolean(dexopt.hasDmHint),
      isSystem: pkgItem.isSystem,
      status: isCannotAot && dexopt.status === 'unknown' ? 'N/A' : dexopt.status,
      reason: isCannotAot && dexopt.reason === 'unknown' ? 'no-code' : dexopt.reason,
      hasCode: dexopt.hasCode,
      hasProfile: initialHasProfile,
      profileLines: 0,
      overrideMode: initialOverrideMode,
      isCannotAot,
      isOptimizing: false,
      foregroundMs,
      dailyMs: usageDetails.dailyMs,
      weeklyMs: usageDetails.weeklyMs,
      recentForegroundMs: usageDetails.recentForegroundMs,
      priorityScore,
      usageTimeFormatted: formatUsageDuration(foregroundMs),
      isLauncherApp,
      splits: dexopt.splits || [],
      secondaryDex: dexopt.secondaryDex || [],
      hasSecondaryDex: dexopt.hasSecondaryDex || false,
      hasOptimizableSecondaryDex: dexopt.hasOptimizableSecondaryDex || false,
      secondaryDexSummary: dexopt.secondaryDexSummary || null,
    };

    if (isCannotAot) {
      appRecord.tier = 'cannot_aot';
      cannotAot.push(appRecord);
    } else {
      candidates.push(appRecord);
    }
  }

  // Calculate usage score to find truly frequently used apps:
  // 1. Multi-scale log-decay priority score is the primary factor.
  // 2. User launcher apps get priority over background services (+0.35 boost).
  // 3. User-installed background apps get minor priority (+0.10 boost).
  const scored = candidates.map((app) => {
    let score = app.priorityScore;
    if (app.isLauncherApp && !app.isSystem) {
      score += 0.35; // 0.35 boost on log-utility scale for user launcher apps
    } else if (!app.isSystem) {
      score += 0.10; // 0.10 boost for user-installed apps
    }
    app.rankingScore = Number(score.toFixed(4));
    return { app, score: app.rankingScore };
  });

  // Sort candidates by score descending:
  // 1. Higher score first
  // 2. Higher foregroundMs first
  // 3. User apps before system apps
  // 4. Alphabetical display name
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if ((b.app.foregroundMs || 0) !== (a.app.foregroundMs || 0)) {
      return (b.app.foregroundMs || 0) - (a.app.foregroundMs || 0);
    }
    if (a.app.isSystem !== b.app.isSystem) {
      return a.app.isSystem ? 1 : -1;
    }
    return a.app.displayName.localeCompare(b.app.displayName);
  });

  const frequentlyUsed = [];
  const general = [];

  for (const item of scored) {
    const app = item.app;
    // Issue #9 Problem 4: System apps without a launcher activity (e.g. systemui, hubui)
    // are strictly excluded from Frequently Used!
    const isSystemBackgroundService = app.isSystem && !app.isLauncherApp;

    const satisfiesMinThreshold = minForegroundMs > 0
      ? (app.foregroundMs >= minForegroundMs || item.score >= minForegroundMs)
      : item.score > 0;

    if (
      !isSystemBackgroundService &&
      frequentlyUsed.length < maxFrequentlyUsed &&
      satisfiesMinThreshold
    ) {
      app.tier = 'frequently_used';
      frequentlyUsed.push(app);
    } else {
      app.tier = 'general';
      general.push(app);
    }
  }

  // Fallback: If frequentlyUsed is still 0 (e.g. minForegroundMs was set too high or zero usage recorded)
  // Ensure the top candidates (preferring user-installed / launcher apps) are placed in Frequently Used!
  if (frequentlyUsed.length === 0 && general.length > 0) {
    const targetFallbackCount = Math.min(15, maxFrequentlyUsed, general.length);
    // First try user apps
    for (let i = 0; i < general.length && frequentlyUsed.length < targetFallbackCount; i++) {
      if (!general[i].isSystem) {
        const promoted = general.splice(i, 1)[0];
        promoted.tier = 'frequently_used';
        frequentlyUsed.push(promoted);
        i--;
      }
    }
    // If still empty (all system apps), take top general launcher apps (excluding pure background services)
    for (let i = 0; i < general.length && frequentlyUsed.length < targetFallbackCount; i++) {
      if (general[i].isLauncherApp) {
        const promoted = general.splice(i, 1)[0];
        promoted.tier = 'frequently_used';
        frequentlyUsed.push(promoted);
        i--;
      }
    }
    // Final emergency fallback if no launcher apps at all
    while (frequentlyUsed.length < targetFallbackCount && general.length > 0) {
      const promoted = general.shift();
      promoted.tier = 'frequently_used';
      frequentlyUsed.push(promoted);
    }
  }

  // Frequently used sorted by multi-scale log-decay rankingScore/priorityScore descending (AOT compilation priority!), then foregroundMs, then name
  frequentlyUsed.sort((a, b) => {
    const scoreA = typeof a.rankingScore === 'number' ? a.rankingScore : (typeof a.priorityScore === 'number' ? a.priorityScore : 0);
    const scoreB = typeof b.rankingScore === 'number' ? b.rankingScore : (typeof b.priorityScore === 'number' ? b.priorityScore : 0);
    if (scoreB !== scoreA) return scoreB - scoreA;
    if ((b.foregroundMs || 0) !== (a.foregroundMs || 0)) {
      return (b.foregroundMs || 0) - (a.foregroundMs || 0);
    }
    return a.displayName.localeCompare(b.displayName);
  });

  // General apps sorted alphabetically
  const sorter = (a, b) => a.displayName.localeCompare(b.displayName);
  general.sort(sorter);
  cannotAot.sort(sorter);

  return {
    frequentlyUsed,
    general,
    cannotAot,
  };
}

/**
 * Derive human-friendly display name from package name
 * @param {string} pkg
 * @returns {string}
 */
export function formatDisplayName(pkg) {
  const KNOWN_NAMES = {
    'com.android.chrome': 'Google Chrome',
    'jp.naver.line.android': 'LINE',
    'com.google.android.youtube': 'YouTube',
    'com.google.android.gm': 'Gmail',
    'com.google.android.apps.maps': 'Google Maps',
    'com.google.android.apps.photos': 'Google Photos',
    'com.google.android.calculator': 'Calculator',
    'com.google.android.calendar': 'Google Calendar',
    'com.android.settings': 'Settings',
    'com.android.vending': 'Google Play Store',
    'com.google.android.googlequicksearchbox': 'Google App',
    'com.facebook.katana': 'Facebook',
    'com.instagram.android': 'Instagram',
    'com.zhiliaoapp.musically': 'TikTok',
    'org.telegram.messenger': 'Telegram',
    'com.spotify.music': 'Spotify',
    'com.netflix.mediaclient': 'Netflix',
    'com.twitter.android': 'X (Twitter)',
    'com.android.chrome.beta': 'Chrome Beta',
    'com.google.android.apps.messaging': 'Google Messages',
    'com.google.android.apps.docs': 'Google Drive',
    'com.google.android.play.games': 'Google Play Games',
    'com.google.android.keep': 'Google Keep',
    'com.google.android.contacts': 'Contacts',
    'com.google.android.dialer': 'Phone',
    'com.google.android.deskclock': 'Clock',
    'com.google.android.apps.nexuslauncher': 'Pixel Launcher',
    'com.google.android.apps.wallpaper': 'Wallpapers',
    'com.google.android.gms': 'Google Play Services',
    'com.google.android.gsf': 'Google Services Framework',
    'com.android.systemui': 'System UI',
    'com.tencent.mm': 'WeChat',
    'com.facebook.orca': 'Messenger',
    'com.gpconsumermobile.plus': '環保集點 (GreenPoint)',
  };

  if (!pkg) return '';
  const lowerPkg = String(pkg).toLowerCase();
  for (const [knownPkg, knownName] of Object.entries(KNOWN_NAMES)) {
    if (knownPkg.toLowerCase() === lowerPkg) {
      return knownName;
    }
  }

  // Split by dot and take the last or second to last segment
  const parts = pkg.split('.').filter(Boolean);
  let name = parts[parts.length - 1] || pkg;

  // If last part is too generic like 'android', use previous part
  if (['android', 'app', 'client', 'mobile'].includes(name.toLowerCase()) && parts.length > 1) {
    name = parts[parts.length - 2];
  }

  // Capitalize words separated by underscores or camelCase
  name = name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  return name.split(' ').filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/**
 * Priority score for Dexopt status depending on sort direction
 * @param {string} status
 * @param {'unknown_first' | 'speed_first'} direction
 * @returns {number}
 */
export function getStatusPriority(status, direction = 'unknown_first') {
  const norm = String(status || '').toLowerCase().trim();

  if (direction === 'unknown_first') {
    // unknown comes first, then error, verify, speed-profile, speed, N/A
    switch (norm) {
      case 'unknown':
        return 100;
      case 'error':
        return 90;
      case 'verify':
      case 'quicken':
      case 'run-from-apk':
        return 80;
      case 'speed-profile':
        return 60;
      case 'speed':
      case 'everything':
        return 40;
      case 'n/a':
      case 'no-code':
        return 20;
      default:
        return 10;
    }
  } else {
    // speed comes first, then speed-profile, verify, error, unknown, N/A
    switch (norm) {
      case 'speed':
      case 'everything':
        return 100;
      case 'speed-profile':
        return 80;
      case 'verify':
      case 'quicken':
      case 'run-from-apk':
        return 60;
      case 'error':
        return 40;
      case 'unknown':
        return 30;
      case 'n/a':
      case 'no-code':
        return 20;
      default:
        return 10;
    }
  }
}

/**
 * Sort an array of app objects based on sortMode
 * @param {Array<object>} apps
 * @param {string} sortMode - 'default' | 'status_unknown_first' | 'status_speed_first' | 'name_asc' | 'usage_desc'
 * @returns {Array<object>} new sorted array
 */
export function sortApps(apps, sortMode = 'default') {
  if (!Array.isArray(apps)) return [];
  const list = [...apps];

  switch (sortMode) {
    case 'status_unknown_first':
      return list.sort((a, b) => {
        const diff = getStatusPriority(b.status, 'unknown_first') - getStatusPriority(a.status, 'unknown_first');
        if (diff !== 0) return diff;
        return a.displayName.localeCompare(b.displayName);
      });

    case 'status_speed_first':
      return list.sort((a, b) => {
        const diff = getStatusPriority(b.status, 'speed_first') - getStatusPriority(a.status, 'speed_first');
        if (diff !== 0) return diff;
        return a.displayName.localeCompare(b.displayName);
      });

    case 'name_asc':
      return list.sort((a, b) => a.displayName.localeCompare(b.displayName));

    case 'usage_desc':
      return list.sort((a, b) => {
        const scoreA = typeof a.priorityScore === 'number' ? a.priorityScore : 0;
        const scoreB = typeof b.priorityScore === 'number' ? b.priorityScore : 0;
        if (scoreB !== scoreA) return scoreB - scoreA;
        if ((b.foregroundMs || 0) !== (a.foregroundMs || 0)) {
          return (b.foregroundMs || 0) - (a.foregroundMs || 0);
        }
        return a.displayName.localeCompare(b.displayName);
      });

    case 'profile_ready_first':
      return list.sort((a, b) => {
        // 具備熱點優先 (3: 有 Profile, 2: 未檢查, 1: 無 Profile)
        const getProfilePriority = (app) => {
          if (app.hasProfile === true) return 3;
          if (app.hasProfile === undefined) return 2;
          return 1;
        };
        const pA = getProfilePriority(a);
        const pB = getProfilePriority(b);
        if (pA !== pB) return pB - pA;

        // 若皆具備 Profile，熱點行數多者優先
        if (a.hasProfile === true && b.hasProfile === true) {
          const linesA = typeof a.profileLines === 'number' ? a.profileLines : 0;
          const linesB = typeof b.profileLines === 'number' ? b.profileLines : 0;
          if (linesA !== linesB) return linesB - linesA;
        }

        // 次要條件：使用時間降冪，最後依名稱排序
        if ((b.foregroundMs || 0) !== (a.foregroundMs || 0)) {
          return (b.foregroundMs || 0) - (a.foregroundMs || 0);
        }
        return a.displayName.localeCompare(b.displayName);
      });

    case 'profile_none_first':
      return list.sort((a, b) => {
        // 無熱點優先 (3: 確認無 Profile, 2: 未檢查, 1: 有 Profile)
        const getNonePriority = (app) => {
          if (app.hasProfile === false) return 3;
          if (app.hasProfile === undefined) return 2;
          return 1;
        };
        const pA = getNonePriority(a);
        const pB = getNonePriority(b);
        if (pA !== pB) return pB - pA;

        // 次要條件：優先排列尚未完整 AOT 之狀態 (verify/unknown 優先)
        if (a.status !== b.status) {
          const diff = getStatusPriority(b.status, 'unknown_first') - getStatusPriority(a.status, 'unknown_first');
          if (diff !== 0) return diff;
        }
        return a.displayName.localeCompare(b.displayName);
      });

    case 'default':
    default:
      return list.sort((a, b) => {
        const scoreA = typeof a.rankingScore === 'number' ? a.rankingScore : (typeof a.priorityScore === 'number' ? a.priorityScore : 0);
        const scoreB = typeof b.rankingScore === 'number' ? b.rankingScore : (typeof b.priorityScore === 'number' ? b.priorityScore : 0);
        if (scoreB !== scoreA) return scoreB - scoreA;
        const prioA = typeof a.priorityScore === 'number' ? a.priorityScore : 0;
        const prioB = typeof b.priorityScore === 'number' ? b.priorityScore : 0;
        if (prioB !== prioA) return prioB - prioA;
        if ((b.foregroundMs || 0) !== (a.foregroundMs || 0)) {
          return (b.foregroundMs || 0) - (a.foregroundMs || 0);
        }
        if (a.isSystem !== b.isSystem) {
          return a.isSystem ? 1 : -1;
        }
        return a.displayName.localeCompare(b.displayName);
      });
  }
}

