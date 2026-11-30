import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SMART_AOT_CONSTANTS,
  RAM_TIER_PROFILES,
  formatApkSize,
  analyzeSplits,
  parseZramConfig,
  parseMemInfo,
  resolveHardwareProfile,
  parseSystemRoles,
  parseCombinedSmartProbe,
  parseExtendedUsageStats,
  parseBatchApkStatSizes,
  classifySmartAotApps,
} from '../src/smart-aot.js';
import { parsePackageList, parseLauncherActivities, parseDumpsysPackageStream, parseUsageStats } from '../src/parser.js';
import { AdbController, prepareShellArgs } from '../src/adb-controller.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const MB = SMART_AOT_CONSTANTS.MB;

test('parseMemInfo & parseZramConfig evaluate static hardware specs and ignore transient SwapFree', () => {
  const mem8Gb = parseMemInfo(`
MemTotal:        7754320 kB
MemAvailable:    2400000 kB
SwapTotal:       4194304 kB
SwapFree:        1500000 kB
`);
  assert.strictEqual(mem8Gb.available, true);
  assert.strictEqual(mem8Gb.memTotalGbDisplay, '8 GB');
  assert.strictEqual(mem8Gb.isLowRamDevice, true);
  assert.strictEqual(mem8Gb.isMemorySafetyValveActive, true);

  const zram16 = parseZramConfig(`
swappiness=100
page_cluster=0
comp_algorithm=lzo-rle [lz4] zstd
disksize=8589934592
`);
  assert.strictEqual(zram16.swappiness, 100);
  assert.strictEqual(zram16.pageCluster, 0);
  assert.strictEqual(zram16.compAlgorithm, 'lz4');
  assert.strictEqual(zram16.disksizeBytes, 8589934592);

  // Even when SwapFree is nearly 0, a 16 GB device never flips safety valve
  const mem16GbLowFree = parseMemInfo(`
MemTotal:       15925732 kB
MemAvailable:     900000 kB
SwapTotal:       8388608 kB
SwapFree:          10000 kB
`, zram16);
  assert.strictEqual(mem16GbLowFree.memTotalGbDisplay, '16 GB');
  assert.strictEqual(mem16GbLowFree.isLowRamDevice, false);
  assert.strictEqual(mem16GbLowFree.isMemorySafetyValveActive, false);
  assert.strictEqual(mem16GbLowFree.swapTotalGbDisplay, '8 GB');

  const hw16 = resolveHardwareProfile(mem16GbLowFree, zram16);
  assert.strictEqual(hw16.tierKey, '16gb');
  assert.strictEqual(hw16.everythingQuotaCap, 14);
  assert.strictEqual(hw16.speedCap, 40);
  assert.strictEqual(hw16.largeAppMinBytes, 70 * MB);

  const memEmpty = parseMemInfo('');
  assert.strictEqual(memEmpty.available, false);
  assert.strictEqual(memEmpty.isMemorySafetyValveActive, false);
});

test('parseSystemRoles & parseCombinedSmartProbe handle Android 11~17 outputs', () => {
  const probeOut = `
===DEXOPT_IME_DEFAULT===
com.google.android.inputmethod.latin/com.android.inputmethod.latin.LatinIME
===DEXOPT_IME_LIST===
com.google.android.inputmethod.latin/com.android.inputmethod.latin.LatinIME
com.touchtype.swiftkey/com.touchtype.KeyboardService
===DEXOPT_HOME===
android/com.android.internal.app.ResolverActivity
com.google.android.apps.nexuslauncher/.NexusLauncherActivity
===DEXOPT_LAUNCHERS===
com.android.settings/.Settings
com.google.android.youtube/.HomeActivity
===DEXOPT_MEMINFO===
MemTotal:       12288000 kB
MemAvailable:    6000000 kB
SwapTotal:       4096000 kB
SwapFree:        2048000 kB
`;
  const parsed = parseCombinedSmartProbe(probeOut);
  assert.strictEqual(parsed.systemRoles.defaultImePackage, 'com.google.android.inputmethod.latin');
  assert.ok(parsed.systemRoles.enabledImePackages.has('com.touchtype.swiftkey'));
  assert.ok(parsed.systemRoles.launcherPackages.has('com.google.android.apps.nexuslauncher'));
  assert.ok(!parsed.systemRoles.launcherPackages.has('android'));
  assert.strictEqual(parsed.memInfo.memTotalGbDisplay, '12 GB');
  assert.strictEqual(parsed.memInfo.isMemorySafetyValveActive, false);

  const launchers = parseLauncherActivities(parsed.launcherText);
  assert.ok(launchers.has('com.android.settings'));
  assert.ok(launchers.has('com.google.android.youtube'));
});

test('parseExtendedUsageStats & parsePackageList parse launchCount, standbyBucket, and installer', () => {
  const pmOutput = `
package:/data/app/~~abc/tw.com.jkos.street-xyz==/base.apk=tw.com.jkos.street  installer=com.android.vending
package:/data/app/~~def/moe.shizuku.privileged.api-uvw==/base.apk=moe.shizuku.privileged.api  installer=null
package:/system/priv-app/Settings/Settings.apk=com.android.settings
`;
  const pkgMap = parsePackageList(pmOutput);
  assert.strictEqual(pkgMap.get('tw.com.jkos.street').installerPackageName, 'com.android.vending');
  assert.strictEqual(pkgMap.get('moe.shizuku.privileged.api').installerPackageName, null);
  assert.strictEqual(pkgMap.get('com.android.settings').installerPackageName, undefined);

  const usageOutput = `
  In-memory daily stats
    packages
      package=tw.com.jkos.street totalTimeUsed="00:45" appLaunchCount=4 standbyBucket=10
  In-memory weekly stats
    packages
      package=tw.com.jkos.street totalTimeUsed="03:20" appLaunchCount=16 lastTimeUsed="2026-11-28 19:00:00"
      package=moe.shizuku.privileged.api totalTimeVisible="01:10" mLaunchCount=5
  App Standby States:
    moe.shizuku.privileged.api: bucket=WORKING_SET
    com.cold.app: bucket=45
`;
  const { usageDetails, hasAnyLaunchCount } = parseExtendedUsageStats(usageOutput);
  assert.strictEqual(hasAnyLaunchCount, true);
  assert.strictEqual(usageDetails.get('tw.com.jkos.street').launchCount, 16);
  assert.strictEqual(usageDetails.get('tw.com.jkos.street').standbyBucket, 10);
  assert.strictEqual(usageDetails.get('moe.shizuku.privileged.api').launchCount, 5);
  assert.strictEqual(usageDetails.get('moe.shizuku.privileged.api').standbyBucket, 20);
  assert.strictEqual(usageDetails.get('com.cold.app').standbyBucket, 45);
});

test('parseBatchApkStatSizes & analyzeSplits separate split_config.* from feature splits', () => {
  const dirToPkg = new Map([
    ['/data/app/~~abc/com.example.shop-xyz==', 'com.example.shop'],
  ]);
  const fileToPkg = new Map([
    ['/data/app/~~abc/com.example.shop-xyz==/base.apk', 'com.example.shop'],
    ['/data/app/~~abc/com.example.shop-xyz==/base.dm', 'com.example.shop'],
  ]);
  const statOut = `
41943040 /data/app/~~abc/com.example.shop-xyz==/base.apk
10485760 /data/app/~~abc/com.example.shop-xyz==/split_config.arm64_v8a.apk
5242880 /data/app/~~abc/com.example.shop-xyz==/split_df_camera.apk
20480 /data/app/~~abc/com.example.shop-xyz==/base.dm
`;
  const stats = parseBatchApkStatSizes(statOut, dirToPkg, fileToPkg);
  assert.strictEqual(stats.get('com.example.shop').apkSizeBytes, 55 * MB);
  assert.strictEqual(stats.get('com.example.shop').hasDmFile, true);
  assert.strictEqual(formatApkSize(55 * MB), '55.0 MB');

  const splitStats = analyzeSplits([
    { name: 'split_config.arm64_v8a.apk' },
    { name: 'split_config.zh.apk' },
    { name: 'split_df_camera.apk' },
  ]);
  assert.strictEqual(splitStats.totalSplitCount, 3);
  assert.strictEqual(splitStats.configSplitCount, 2);
  assert.strictEqual(splitStats.featureSplitCount, 1);
});

test('Adjustment #1: Core IME/Launcher (50~120MB) gets speed; >120MB gets speed-profile', () => {
  const apps = [
    {
      packageName: 'com.google.android.inputmethod.latin',
      displayName: 'Gboard',
      isSystem: true,
      apkSizeBytes: 68 * MB,
      foregroundMs: 0,
      status: 'verify',
    },
    {
      packageName: 'com.giant.launcher',
      displayName: 'Giant Launcher',
      isSystem: false,
      apkSizeBytes: 135 * MB,
      foregroundMs: 600_000,
      status: 'speed',
    },
  ];
  const ctx = {
    memInfo: parseMemInfo('MemTotal: 12288000 kB\nSwapTotal: 4096000 kB\nSwapFree: 2048000 kB'),
    systemRoles: {
      defaultImePackage: 'com.google.android.inputmethod.latin',
      enabledImePackages: new Set(['com.google.android.inputmethod.latin']),
      launcherPackages: new Set(['com.giant.launcher']),
      systemUiPackages: new Set(['com.android.systemui']),
    },
  };
  const res = classifySmartAotApps(apps, ctx);
  const gboard = res.items.find((i) => i.packageName === 'com.google.android.inputmethod.latin');
  const launcher = res.items.find((i) => i.packageName === 'com.giant.launcher');

  assert.strictEqual(gboard.recommendedFilter, 'speed');
  assert.strictEqual(gboard.defaultChecked, true);
  assert.strictEqual(launcher.recommendedFilter, 'speed-profile');
  assert.strictEqual(launcher.isOverCompiled, true);
});

test('Adjustment #2: everything quota (8) is idempotent after compilation & refresh', () => {
  const apps = Array.from({ length: 10 }, (_, idx) => ({
    packageName: `com.pay.tool${idx + 1}`,
    displayName: `Pay Tool ${idx + 1}`,
    isSystem: false,
    installerPackageName: 'com.android.vending',
    apkSizeBytes: 25 * MB,
    foregroundMs: (20 - idx) * 10_000,
    launchCount: 20 - idx,
    standbyBucket: 10,
    priorityScore: 1.5 - idx * 0.05,
    status: 'verify',
  }));

  const ctx = {
    memInfo: parseMemInfo('MemTotal: 12288000 kB\nSwapTotal: 4096000 kB\nSwapFree: 2048000 kB'),
  };

  const before = classifySmartAotApps(apps, ctx);
  assert.strictEqual(before.summary.everythingCount, 8);
  const top8Before = before.items.filter((i) => i.recommendedFilter === 'everything').map((i) => i.packageName);
  assert.strictEqual(top8Before.length, 8);
  assert.ok(!top8Before.includes('com.pay.tool9'));
  assert.ok(!top8Before.includes('com.pay.tool10'));

  // Simulate compiling top 8 to everything and refreshing
  const afterApps = apps.map((a) => (top8Before.includes(a.packageName) ? { ...a, status: 'everything' } : a));
  const after = classifySmartAotApps(afterApps, ctx);
  const top8After = after.items.filter((i) => i.recommendedFilter === 'everything').map((i) => i.packageName);

  assert.deepStrictEqual(top8After, top8Before);
  for (const pkg of top8After) {
    const item = after.items.find((i) => i.packageName === pkg);
    assert.strictEqual(item.isAlreadyOptimal, true);
    assert.strictEqual(item.defaultChecked, false);
  }
  const tool9 = after.items.find((i) => i.packageName === 'com.pay.tool9');
  assert.strictEqual(tool9.recommendedFilter, 'speed');
});

test('Adjustment #3: GMS & Play Store get speed-profile; background system daemons get skip', () => {
  const apps = [
    {
      packageName: 'com.google.android.gms',
      displayName: 'Google Play Services',
      isSystem: true,
      apkSizeBytes: 215 * MB,
      foregroundMs: 0,
      standbyBucket: 5,
      status: 'speed-profile',
    },
    {
      packageName: 'com.android.vending',
      displayName: 'Google Play Store',
      isSystem: true,
      apkSizeBytes: 75 * MB,
      foregroundMs: 0,
      standbyBucket: 10,
      status: 'speed',
    },
    {
      packageName: 'com.qualcomm.qti.telephonyservice',
      displayName: 'Telephony Service',
      isSystem: true,
      isLauncherApp: false,
      apkSizeBytes: 5 * MB,
      foregroundMs: 0,
      standbyBucket: 10,
      status: 'verify',
    },
  ];
  const res = classifySmartAotApps(apps, {});
  assert.strictEqual(res.items.find((i) => i.packageName === 'com.google.android.gms').recommendedFilter, 'speed-profile');
  const vending = res.items.find((i) => i.packageName === 'com.android.vending');
  assert.strictEqual(vending.recommendedFilter, 'speed-profile');
  assert.strictEqual(vending.isOverCompiled, true);
  assert.strictEqual(res.items.find((i) => i.packageName === 'com.qualcomm.qti.telephonyservice').recommendedFilter, 'skip');
});

test('Memory safety valve downgrades everything to speed; cold over-compiled app downgrades to verify', async () => {
  const apps = [
    {
      packageName: 'tw.com.jkos.street',
      displayName: '街口支付',
      isSystem: false,
      installerPackageName: 'com.android.vending',
      apkSizeBytes: 38 * MB,
      foregroundMs: 180_000,
      launchCount: 15,
      standbyBucket: 10,
      status: 'verify',
    },
    {
      packageName: 'com.cold.bloated',
      displayName: 'Cold Bloated App',
      isSystem: false,
      installerPackageName: 'com.android.vending',
      apkSizeBytes: 32 * MB,
      foregroundMs: 0,
      launchCount: 0,
      standbyBucket: 45,
      status: 'everything',
    },
  ];
  const lowRamCtx = {
    memInfo: parseMemInfo('MemTotal: 7800000 kB\nSwapTotal: 4096000 kB\nSwapFree: 2048000 kB'),
  };
  const res = classifySmartAotApps(apps, lowRamCtx);
  assert.strictEqual(res.summary.safetyValveActive, true);
  assert.strictEqual(res.items.find((i) => i.packageName === 'tw.com.jkos.street').recommendedFilter, 'speed');

  const cold = res.items.find((i) => i.packageName === 'com.cold.bloated');
  assert.strictEqual(cold.recommendedFilter, 'skip');
  assert.strictEqual(cold.targetCompileMode, 'verify');
  assert.strictEqual(cold.isOverCompiled, true);
  assert.strictEqual(cold.defaultChecked, true);

  // Verify compilePackage with filter: 'verify' does NOT compile secondary dex to speed
  const adb = new AdbController();
  adb.deviceInfo = { sdk: 33 };
  const cmds = [];
  adb.exec = async (cmd) => {
    cmds.push(cmd);
    return { stdout: 'Success', stderr: '', exitCode: 0 };
  };
  await adb.compilePackage('com.cold.bloated', {
    filter: 'verify',
    force: true,
    skipQueryStatus: true,
    appInfo: {
      secondaryDex: [{ path: '/data/user/0/com.cold.bloated/app.jar', status: 'everything', isOptimizable: false }],
    },
  });
  assert.deepStrictEqual(cmds[0], ['cmd', 'package', 'compile', '-m', 'verify', '-f', 'com.cold.bloated']);
  assert.deepStrictEqual(cmds[1], ['cmd', 'package', 'compile', '-m', 'verify', '-f', '--secondary-dex', 'com.cold.bloated']);
});

test('Graceful degradation when stat fails (apkSizeBytes=0) & Demo Mode + HTML UI integration', async () => {
  const noSizeRes = classifySmartAotApps([
    {
      packageName: 'com.facebook.katana',
      displayName: 'Facebook',
      isSystem: false,
      apkSizeBytes: 0,
      foregroundMs: 1_200_000,
      standbyBucket: 10,
      status: 'verify',
    },
  ]);
  assert.strictEqual(noSizeRes.items[0].recommendedFilter, 'speed-profile');

  const adb = new AdbController();
  await adb.enableDemoMode();
  const demo = await adb.scanApps();
  assert.ok(demo.smartDeviceContext.memInfo.available);
  const demoSmart = classifySmartAotApps([...demo.frequentlyUsed, ...demo.general], demo.smartDeviceContext);
  assert.ok(demoSmart.summary.everythingCount >= 2);
  assert.ok(demoSmart.summary.speedCount >= 1);
  assert.ok(demoSmart.summary.speedProfileCount >= 3);
  assert.ok(demoSmart.summary.overCompiledCount >= 2);
  assert.ok(demoSmart.summary.skipCount >= 1);

  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
  assert.ok(html.includes('data-filter="smart_aot"'));
  assert.ok(html.includes('id="sectionSmartAot"'));
  assert.ok(html.includes('id="smartAotList"'));
  assert.ok(html.includes('id="btnExecuteSmartAot"'));
});

test('Android 17 multi-user usagestats isolates user=0 from user=10 and rejects epoch timestamps', () => {
  const sample = `
user=0
  In-memory daily stats
    packages
      package=com.active.main totalTimeUsed="01:20" appLaunchCount=7 lastTimeUsed="1970-01-01 08:00:00"
      package=com.epoch.neg totalTimeUsed="00:30" appLaunchCount=2 lastTimeUsed="1969-12-31 23:59:59"
  In-memory monthly stats
    packages
      package=com.monthly.only totalTimeUsed="10:00" appLaunchCount=30
  In-memory yearly stats
    packages
      package=com.yearly.only totalTimeUsed="20:00" appLaunchCount=120
User 0 App Standby States:
  com.active.main: bucket=10
  com.work.only: bucket=20 u=10
user=10
  In-memory weekly stats
    packages
      package=com.active.main totalTimeUsed="00:00" appLaunchCount=99 lastTimeUsed="2026-11-28 20:00:00"
      package=com.private.space totalTimeUsed="05:00" appLaunchCount=15
User 10 App Standby States:
  com.active.main: bucket=45
  com.private.space: bucket=50
`;
  const { usageDetails } = parseExtendedUsageStats(sample);

  const mainApp = usageDetails.get('com.active.main');
  assert.ok(mainApp);
  assert.strictEqual(mainApp.standbyBucket, 10);
  assert.strictEqual(mainApp.launchCount, 7);
  assert.strictEqual(mainApp.lastTimeUsed, null);

  assert.strictEqual(usageDetails.get('com.epoch.neg').lastTimeUsed, null);
  assert.strictEqual(usageDetails.get('com.monthly.only').launchCount, 0);
  assert.strictEqual(usageDetails.get('com.yearly.only').launchCount, 0);
  assert.strictEqual(usageDetails.has('com.work.only'), false);
  assert.strictEqual(usageDetails.has('com.private.space'), false);
});

test('Regression: foregroundMs === 0 with historical launchCount and WebAPK PWA never enter everything', () => {
  const apps = [
    {
      packageName: 'com.stale.launched',
      displayName: 'Stale Launched App',
      isSystem: false,
      installerPackageName: 'com.android.vending',
      apkSizeBytes: 22 * MB,
      foregroundMs: 0,
      launchCount: 15,
      standbyBucket: 20,
      status: 'verify',
    },
    {
      packageName: 'org.chromium.webapk.a1b2c3d4e5',
      displayName: 'WebAPK Shortcut',
      isSystem: false,
      installerPackageName: null,
      apkSizeBytes: 1 * MB,
      foregroundMs: 120_000,
      launchCount: 2,
      standbyBucket: 20,
      status: 'verify',
    },
  ];

  const res = classifySmartAotApps(apps, {});
  const stale = res.items.find((i) => i.packageName === 'com.stale.launched');
  const webapk = res.items.find((i) => i.packageName === 'org.chromium.webapk.a1b2c3d4e5');

  assert.notStrictEqual(stale.recommendedFilter, 'everything');
  assert.strictEqual(webapk.isSideloaded, false);
  assert.notStrictEqual(webapk.recommendedFilter, 'everything');
});

test('Regression: strict hasDmHint parsing, stat chunkSize=30, and skip checkbox/status guard in main.js', () => {
  const dump = `
Dexopt state:
  [com.dm.app]
    path: /odm/priv-app/DmTool/DmTool.apk
      arm64: [status=verify] [reason=vdex]
  [com.play.cloud]
    path: /data/app/~~abc/com.play.cloud-xyz==/base.apk
      arm64: [status=speed-profile] [reason=install-dm]
  [com.play.vdexdm]
    path: /data/app/~~def/com.play.vdexdm-uvw==/base.apk
      arm64: [status=verify] [reason=vdex-dm]
`;
  const map = parseDumpsysPackageStream(dump);
  assert.strictEqual(map.get('com.dm.app').hasDmHint, false);
  assert.strictEqual(map.get('com.play.cloud').hasDmHint, true);
  assert.strictEqual(map.get('com.play.vdexdm').hasDmHint, true);

  const adbCode = fs.readFileSync(path.join(rootDir, 'src/adb-controller.js'), 'utf-8');
  assert.ok(adbCode.includes('const chunkSize = 30;'), 'stat batch chunkSize must be 30 to avoid adbd 4KB truncation');

  const mainCode = fs.readFileSync(path.join(rootDir, 'src/main.js'), 'utf-8');
  assert.ok(mainCode.includes('isSkipMode'), 'renderSmartAotSection must disable checkbox when effectiveMode is skip');
  assert.ok(mainCode.includes("chk.closest('.smart-aot-row')"), 'checkbox change must toggle row highlight classes');
  assert.ok(mainCode.includes('if (app && updated?.status)'), 'handleExecuteSmartAot must guard updated?.status');
});

test('Regression: 4-space indented Broadcast response stats User 10 and nested unprefixed App Standby States preserve user=0 isolation', () => {
  const sample = `
user=0
  In-memory weekly stats
    packages
      package=com.active.main totalTimeUsed="10:00" appLaunchCount=8
  Broadcast response stats:
    User 10:
      com.some.broadcast: bucket=45
  App Standby States:
    com.active.main: bucket=10
  Carrier privileged apps:
    com.carrier.helper: bucket=40
user=10
  App Standby States:
    com.active.main: bucket=50
    com.private.legacy: bucket=45
`;
  const { usageDetails } = parseExtendedUsageStats(sample);

  assert.strictEqual(usageDetails.get('com.active.main').standbyBucket, 10);
  assert.strictEqual(usageDetails.get('com.active.main').launchCount, 8);
  assert.strictEqual(usageDetails.has('com.some.broadcast'), false);
  assert.strictEqual(usageDetails.has('com.carrier.helper'), false);
  assert.strictEqual(usageDetails.has('com.private.legacy'), false);
});

test('Regression: parseUsageStats isolates user=0 foregroundMs from user=10 and inline u=10 entries', () => {
  const sample = `
user=0
  In-memory weekly stats
    packages
      package=com.active.main totalTimeUsed="15:00" appLaunchCount=10
      package=com.inline.work totalTimeUsed="20:00" u=10
user=10
  In-memory weekly stats
    packages
      package=com.active.main totalTimeUsed="00:00" appLaunchCount=0
      package=com.private.only totalTimeUsed="45:00" appLaunchCount=20
`;
  const usageMap = parseUsageStats(sample);

  assert.ok(usageMap.has('com.active.main'));
  assert.strictEqual(usageMap.get('com.active.main').foregroundMs, 15 * 60_000);
  assert.strictEqual(usageMap.has('com.inline.work'), false);
  assert.strictEqual(usageMap.has('com.private.only'), false);
});

test('Regression: Smart AOT batch compilation with compilerReason cmdline or bg-dexopt never combines -m and -r', async () => {
  const adb = new AdbController();
  adb.deviceInfo = { sdk: 33 };
  adb._supportsArtService = false;

  const cmds = [];
  adb.exec = async (cmd) => {
    cmds.push(cmd);
    return { stdout: 'Success\n', stderr: '', exitCode: 0 };
  };

  const batchTargets = [
    { pkg: 'com.miui.calculator', mode: 'speed' },
    { pkg: 'com.digibites.accubattery', mode: 'speed-profile' },
    { pkg: 'com.cold.bloated', mode: 'verify' },
    { pkg: 'com.short.tool', mode: 'everything' },
  ];

  for (const reason of ['cmdline', 'bg-dexopt']) {
    for (const { pkg, mode } of batchTargets) {
      await adb.compileApp(pkg, mode, {
        compilerReason: reason,
        force: true,
        skipQueryStatus: true,
      });
    }
  }

  assert.strictEqual(cmds.length, 8);
  for (const cmd of cmds) {
    assert.ok(
      !(cmd.includes('-m') && cmd.includes('-r')),
      `Smart AOT command must not combine -m and -r: ${cmd.join(' ')}`
    );
  }
});

test('prepareShellArgs quotes sh -c / su -c scripts and ~ paths while keeping bare tokens unquoted', () => {
  const bare = prepareShellArgs(['cmd', 'package', 'compile', '-m', 'speed', '-f', 'com.example.app']);
  assert.deepStrictEqual(bare, ['cmd', 'package', 'compile', '-m', 'speed', '-f', 'com.example.app']);

  const shCmd = prepareShellArgs(['sh', '-c', 'stat -L -c "%s %n" "/data/app/~~abc/base.apk" 2>/dev/null || true']);
  assert.strictEqual(shCmd[0], 'sh');
  assert.strictEqual(shCmd[1], '-c');
  assert.strictEqual(shCmd[2], `'stat -L -c "%s %n" "/data/app/~~abc/base.apk" 2>/dev/null || true'`);
  assert.match(shCmd.join(' '), /^sh -c '.+'$/);

  const suCmd = prepareShellArgs(['su', '-c', "setprop dalvik.vm.dex2oat-threads 8"]);
  assert.strictEqual(suCmd.join(' '), "su -c 'setprop dalvik.vm.dex2oat-threads 8'");

  const pathWithTilde = prepareShellArgs(['cat', '/data/app/~~abc==/base.apk']);
  assert.strictEqual(pathWithTilde.join(' '), "cat '/data/app/~~abc==/base.apk'");
});

test('Regression: AdbController.scanApps quotes sh -c over wire, resolves HOME with MAIN action, and populates APK sizes', async () => {
  const adb = new AdbController();
  const wireCommands = [];

  adb.adb = { close: async () => {} };
  adb.subprocess = {
    shellProtocol: {
      spawnWaitText: async (cmdArray) => {
        const wire = Array.isArray(cmdArray) ? cmdArray.join(' ') : cmdArray;
        wireCommands.push(wire);

        if (wire.startsWith('pm list packages')) {
          return {
            stdout: [
              'package:/data/app/~~abc/com.example.pay-xyz==/base.apk=com.example.pay  installer=com.android.vending',
              'package:/system/priv-app/SonyLauncher/SonyLauncher.apk=com.sonymobile.launcher',
            ].join('\n'),
            stderr: '',
            exitCode: 0,
          };
        }
        if (wire.startsWith('dumpsys usagestats')) {
          return {
            stdout: [
              'user=0',
              '  In-memory weekly stats',
              '    packages',
              '      package=com.example.pay totalTimeUsed="02:00" appLaunchCount=12',
              '      package=com.sonymobile.launcher totalTimeUsed="06:00" appLaunchCount=29',
              '  App Standby States:',
              '    com.example.pay: bucket=10',
              '    com.sonymobile.launcher: bucket=10',
            ].join('\n'),
            stderr: '',
            exitCode: 0,
          };
        }
        if (wire.startsWith('sh -c ')) {
          // Verify outer sh -c argument is properly single-quoted so adbd /system/bin/sh receives entire script
          assert.match(wire, /^sh -c '.+'$/, `sh -c script must be single-quoted on wire: ${wire}`);
          if (wire.includes('DEXOPT_IME_DEFAULT')) {
            assert.ok(
              wire.includes('-a android.intent.action.MAIN -c android.intent.category.HOME'),
              'DEXOPT_HOME probe must include -a android.intent.action.MAIN'
            );
            return {
              stdout: [
                '===DEXOPT_IME_DEFAULT===',
                'com.google.android.inputmethod.latin/com.android.inputmethod.latin.LatinIME',
                '===DEXOPT_IME_LIST===',
                'com.google.android.inputmethod.latin/com.android.inputmethod.latin.LatinIME',
                '===DEXOPT_HOME===',
                'com.sonymobile.launcher/.HomeActivity',
                '===DEXOPT_LAUNCHERS===',
                'com.example.pay/.MainActivity',
                'com.sonymobile.launcher/.HomeActivity',
                '===DEXOPT_MEMINFO===',
                'MemTotal:       7754320 kB',
                'MemAvailable:    2400000 kB',
                'SwapTotal:       4194304 kB',
                'SwapFree:        1500000 kB',
              ].join('\n'),
              stderr: '',
              exitCode: 0,
            };
          }
          if (wire.includes('stat -L -c "%s %n"')) {
            return {
              stdout: [
                '36700160 /data/app/~~abc/com.example.pay-xyz==/base.apk',
                '20480 /data/app/~~abc/com.example.pay-xyz==/base.dm',
                '18874368 /system/priv-app/SonyLauncher/SonyLauncher.apk',
              ].join('\n'),
              stderr: '',
              exitCode: 0,
            };
          }
        }
        if (wire.startsWith('dumpsys package dexopt')) {
          return {
            stdout: [
              'Dexopt state:',
              '  [com.example.pay]',
              '    path: /data/app/~~abc/com.example.pay-xyz==/base.apk',
              '      arm64: [status=verify] [reason=vdex]',
              '  [com.sonymobile.launcher]',
              '    path: /system/priv-app/SonyLauncher/SonyLauncher.apk',
              '      arm64: [status=speed-profile] [reason=bg-dexopt]',
            ].join('\n'),
            stderr: '',
            exitCode: 0,
          };
        }
        return { stdout: '', stderr: '', exitCode: 0 };
      },
    },
  };

  const scanRes = await adb.scanApps();
  assert.strictEqual(scanRes.smartDeviceContext.systemRoles.defaultImePackage, 'com.google.android.inputmethod.latin');
  assert.ok(scanRes.smartDeviceContext.systemRoles.launcherPackages.has('com.sonymobile.launcher'));

  const smart = classifySmartAotApps([...scanRes.frequentlyUsed, ...scanRes.general], scanRes.smartDeviceContext);
  const payApp = smart.items.find((i) => i.packageName === 'com.example.pay');
  const launcherApp = smart.items.find((i) => i.packageName === 'com.sonymobile.launcher');

  assert.ok(payApp);
  assert.strictEqual(payApp.apkSizeBytes, 36700160);
  assert.notStrictEqual(payApp.apkSizeFormatted, '體積未知');
  assert.strictEqual(payApp.hasDmFile, true);

  assert.ok(launcherApp);
  assert.strictEqual(launcherApp.apkSizeBytes, 18874368);
  assert.strictEqual(launcherApp.roleLabel, '預設桌面啟動器');
  assert.strictEqual(launcherApp.recommendedFilter, 'speed');

  assert.ok(wireCommands.some((w) => w.startsWith("sh -c 'stat -L -c")));
});

test('Default Smart AOT view is active on first load in index.html and main.js', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
  const mainJs = fs.readFileSync(path.join(rootDir, 'src/main.js'), 'utf-8');

  const firstPillMatch = html.match(/<div class="flex items-center gap-2[^"]*" role="tablist"[^>]*>\s*<button[^>]*data-filter="([^"]+)"[^>]*class="([^"]+)"[^>]*aria-selected="([^"]+)"/);
  assert.ok(firstPillMatch, 'Expected filter tablist first button in index.html');
  assert.strictEqual(firstPillMatch[1], 'smart_aot', '✨ Smart AOT must be the first filter pill');
  assert.ok(firstPillMatch[2].includes('active'), '✨ Smart AOT pill must have active class by default');
  assert.strictEqual(firstPillMatch[3], 'true', '✨ Smart AOT pill must have aria-selected="true" by default');

  assert.match(mainJs, /currentFilter:\s*'smart_aot'/, 'state.currentFilter must default to smart_aot');
  assert.match(mainJs, /compileSmartAotApp\(/, 'handleExecuteSmartAot must call adbController.compileSmartAotApp');
  assert.match(mainJs, /runtimeOutcomes/, 'main.js must track smartAot.runtimeOutcomes');
});

test('Dormant bucket >= 40 without recent 7d usage, WebAPK shells, and Priority 5 ZRAM safety valve work accurately', () => {
  const apps = [
    {
      packageName: 'com.taipower.mobilecounter',
      displayName: '台電 App',
      isSystem: false,
      apkSizeBytes: 93 * MB,
      foregroundMs: 241_000, // yearly historical usage
      recentForegroundMs: 0, // 0 usage in daily/weekly
      standbyBucket: 40,
      status: 'verify',
    },
    {
      packageName: 'com.taobao.taobao',
      displayName: '淘寶',
      isSystem: false,
      apkSizeBytes: 210 * MB,
      foregroundMs: 2_683_000, // yearly historical usage
      recentForegroundMs: 0,
      standbyBucket: 45,
      status: 'everything',
    },
    {
      packageName: 'com.fubon.aibank',
      displayName: '富邦行動銀行',
      isSystem: false,
      apkSizeBytes: 113 * MB,
      foregroundMs: 126_000,
      recentForegroundMs: 126_000,
      standbyBucket: 40,
      status: 'verify',
    },
    {
      packageName: 'org.chromium.webapk.a62431c08c239f764_v2',
      displayName: 'Notebook PWA',
      isSystem: false,
      apkSizeBytes: 250 * 1024,
      foregroundMs: 1_000,
      recentForegroundMs: 1_000,
      standbyBucket: 45,
      status: 'verify',
    },
    {
      packageName: 'com.google.android.apps.wallpaper',
      displayName: 'Wallpapers',
      isSystem: true,
      apkSizeBytes: 22 * MB,
      foregroundMs: 30_000,
      recentForegroundMs: 30_000,
      standbyBucket: 25,
      status: 'everything',
    },
  ];

  const flagShip16GbCtx = {
    memInfo: parseMemInfo('MemTotal: 15925732 kB\nMemAvailable: 1985764 kB\nSwapTotal: 7962860 kB\nSwapFree: 505848 kB'),
  };
  assert.strictEqual(flagShip16GbCtx.memInfo.isMemorySafetyValveActive, false);

  const res = classifySmartAotApps(apps, flagShip16GbCtx);
  const taipower = res.items.find((i) => i.packageName === 'com.taipower.mobilecounter');
  const taobao = res.items.find((i) => i.packageName === 'com.taobao.taobao');
  const fubon = res.items.find((i) => i.packageName === 'com.fubon.aibank');
  const webapk = res.items.find((i) => i.packageName === 'org.chromium.webapk.a62431c08c239f764_v2');
  const wallpaper = res.items.find((i) => i.packageName === 'com.google.android.apps.wallpaper');

  assert.strictEqual(taipower.recommendedFilter, 'skip');
  assert.strictEqual(taipower.defaultChecked, false);

  assert.strictEqual(taobao.recommendedFilter, 'skip');
  assert.strictEqual(taobao.targetCompileMode, 'verify');
  assert.strictEqual(taobao.isOverCompiled, true);
  assert.strictEqual(taobao.defaultChecked, true);

  assert.strictEqual(fubon.recommendedFilter, 'speed-profile');
  assert.strictEqual(fubon.defaultChecked, true);

  assert.strictEqual(webapk.recommendedFilter, 'skip');
  assert.strictEqual(webapk.defaultChecked, false);

  assert.strictEqual(wallpaper.recommendedFilter, 'speed-profile');
  assert.strictEqual(wallpaper.isOverCompiled, true);
  assert.strictEqual(wallpaper.defaultChecked, true);
});

test('AdbController.compileSmartAotApp converges all no-profile & locked scenarios in a single pass', async () => {
  const adb = new AdbController();
  adb.deviceInfo = { sdk: 37 };
  adb._supportsArtService = true;

  // Simulated device state per package
  const deviceStatus = new Map([
    ['com.small.noprofile', 'verify'],
    ['com.large.overcompiled', 'everything'],
    ['com.large.verify.noprof', 'verify'],
    ['com.apex.locked', 'verify'],
  ]);

  adb.exec = async (cmd) => {
    const joined = cmd.join(' ');
    if (cmd[0] === 'cmd' && (cmd[1] === 'art' || cmd[1] === 'package') && cmd[2] === 'compile') {
      const pkg = cmd[cmd.length - 1];
      const mIdx = cmd.indexOf('-m');
      const mode = mIdx >= 0 ? cmd[mIdx + 1] : '';

      if (pkg === 'com.apex.locked') {
        return { stdout: 'Failure\n', stderr: '', exitCode: 1 };
      }
      if (mode === 'speed-profile') {
        // Simulate ArtService skipping speed-profile due to missing .prof
        return { stdout: 'Skipped\n', stderr: '', exitCode: 0 };
      }
      if (mode === 'speed' || mode === 'verify' || mode === 'everything') {
        deviceStatus.set(pkg, mode);
        return { stdout: 'Success\n', stderr: '', exitCode: 0 };
      }
    }
    if (cmd[0] === 'dumpsys' && cmd[1] === 'package') {
      const pkg = cmd[2];
      const st = deviceStatus.get(pkg) || 'verify';
      return {
        stdout: `Dexopt state:\n  [${pkg}]\n    path: /data/app/${pkg}/base.apk\n      arm64: [status=${st}] [reason=cmdline]\n`,
        stderr: '',
        exitCode: 0,
      };
    }
    return { stdout: `ok: ${joined}`, stderr: '', exitCode: 0 };
  };

  // 1. Small/medium app without profile -> auto-upgrades to speed
  const smallRes = await adb.compileSmartAotApp('com.small.noprofile', 'speed-profile', {
    isLargeOrCoreProfile: false,
    initialStatus: 'verify',
  });
  assert.strictEqual(smallRes.status, 'speed');
  assert.strictEqual(smallRes.runtimeOutcome, 'upgraded_to_speed_no_profile');

  // 2. Large app stuck in everything without profile -> protects ZRAM and debloats to verify
  const largeOverRes = await adb.compileSmartAotApp('com.large.overcompiled', 'speed-profile', {
    isLargeOrCoreProfile: true,
    initialStatus: 'everything',
  });
  assert.strictEqual(largeOverRes.status, 'verify');
  assert.strictEqual(largeOverRes.runtimeOutcome, 'debloated_awaiting_profile');

  // 3. Large app already in verify without profile -> stays verify
  const largeVerifyRes = await adb.compileSmartAotApp('com.large.verify.noprof', 'speed-profile', {
    isLargeOrCoreProfile: true,
    initialStatus: 'verify',
  });
  assert.strictEqual(largeVerifyRes.status, 'verify');
  assert.strictEqual(largeVerifyRes.runtimeOutcome, 'awaiting_profile');

  // 4. APEX/manifest locked app -> system_locked
  const lockedRes = await adb.compileSmartAotApp('com.apex.locked', 'speed', {
    isLargeOrCoreProfile: false,
    initialStatus: 'verify',
  });
  assert.strictEqual(lockedRes.status, 'verify');
  assert.strictEqual(lockedRes.runtimeOutcome, 'system_locked');

  // Re-classify with runtimeOutcomes -> actionableCount must drop to 0
  const apps = [
    { packageName: 'com.small.noprofile', displayName: 'Small', isSystem: false, apkSizeBytes: 20 * MB, foregroundMs: 60_000, recentForegroundMs: 60_000, standbyBucket: 20, status: smallRes.status },
    { packageName: 'com.large.overcompiled', displayName: 'Large Over', isSystem: false, apkSizeBytes: 200 * MB, foregroundMs: 60_000, recentForegroundMs: 60_000, standbyBucket: 20, status: largeOverRes.status },
    { packageName: 'com.large.verify.noprof', displayName: 'Large Verify', isSystem: false, apkSizeBytes: 180 * MB, foregroundMs: 60_000, recentForegroundMs: 60_000, standbyBucket: 20, status: largeVerifyRes.status },
    { packageName: 'com.apex.locked', displayName: 'APEX Locked', isSystem: true, isLauncherApp: true, apkSizeBytes: 10 * MB, foregroundMs: 60_000, recentForegroundMs: 60_000, standbyBucket: 10, status: lockedRes.status },
  ];
  const runtimeOutcomes = new Map([
    ['com.small.noprofile', smallRes.runtimeOutcome],
    ['com.large.overcompiled', largeOverRes.runtimeOutcome],
    ['com.large.verify.noprof', largeVerifyRes.runtimeOutcome],
    ['com.apex.locked', lockedRes.runtimeOutcome],
  ]);

  const after = classifySmartAotApps(apps, { runtimeOutcomes });
  assert.strictEqual(after.summary.actionableCount, 0, 'After one Smart AOT pass, actionableCount must converge to 0');
  assert.strictEqual(after.summary.overCompiledCount, 0);
});

test('Demo Mode single-pass Smart AOT execution reduces actionableCount to 0', async () => {
  const adb = new AdbController();
  await adb.enableDemoMode();
  const demo = await adb.scanApps();
  const apps = [...demo.frequentlyUsed, ...demo.general];

  const before = classifySmartAotApps(apps, demo.smartDeviceContext);
  assert.ok(before.summary.actionableCount > 0);

  const runtimeOutcomes = new Map();
  for (const item of before.items) {
    if (!item.defaultChecked) continue;
    const mode = item.targetCompileMode || item.recommendedFilter;
    const updated = await adb.compileSmartAotApp(item.packageName, mode, {
      isLargeOrCoreProfile: item.isLargeOrCoreProfile,
      initialStatus: item.statusNorm,
      appInfo: item,
    });
    const app = apps.find((a) => a.packageName === item.packageName);
    if (app && updated?.status) {
      app.status = updated.status;
    }
    if (updated?.runtimeOutcome) {
      runtimeOutcomes.set(item.packageName, updated.runtimeOutcome);
    }
  }

  const after = classifySmartAotApps(apps, {
    ...demo.smartDeviceContext,
    runtimeOutcomes,
  });
  assert.strictEqual(after.summary.actionableCount, 0, 'Demo Mode Smart AOT execution must converge to 0 actionable items in one pass');
});

test('Issue #10: Hardware tier profiles (8GB / 12GB / 16GB / 24GB) & Swappiness/zstd tuning', () => {
  const zramHighSwap = parseZramConfig('swappiness=140\ncomp_algorithm=[lz4]');
  const zramLowSwapZstd = parseZramConfig('swappiness=60\ncomp_algorithm=lz4 [zstd]');

  const mem16 = parseMemInfo('MemTotal: 15925732 kB\nSwapTotal: 8388608 kB', zramHighSwap);
  const hw16HighSwap = resolveHardwareProfile(mem16, zramHighSwap);
  assert.strictEqual(hw16HighSwap.tierKey, '16gb');
  assert.strictEqual(hw16HighSwap.everythingQuotaCap, 12); // 14 - 2 (swappiness > 100)

  const mem16Zstd = parseMemInfo('MemTotal: 15925732 kB\nSwapTotal: 8388608 kB', zramLowSwapZstd);
  const hw16LowSwapZstd = resolveHardwareProfile(mem16Zstd, zramLowSwapZstd);
  assert.strictEqual(hw16LowSwapZstd.everythingQuotaCap, 18); // 14 + 2 (swappiness <= 60) + 2 (zstd)
  assert.strictEqual(hw16LowSwapZstd.largeAppMinBytes, 75 * MB); // 70 + 5 MB (zstd)

  const hw24 = resolveHardwareProfile(parseMemInfo('MemTotal: 24500000 kB\nSwapTotal: 8388608 kB'));
  assert.strictEqual(hw24.tierKey, '24gb');
  assert.strictEqual(hw24.everythingQuotaCap, RAM_TIER_PROFILES['24gb'].everythingQuotaCap);
  assert.strictEqual(hw24.speedCap, 55);
  assert.strictEqual(hw24.largeAppMinBytes, 90 * MB);
});

test('Issue #10: Smart AOT target recommendations are 100% independent of SwapFree and current app.status', () => {
  const baseApps = [
    {
      packageName: 'com.short.pay',
      displayName: 'Short Pay',
      isSystem: false,
      installerPackageName: 'com.android.vending',
      apkSizeBytes: 35 * MB,
      foregroundMs: 120_000,
      recentForegroundMs: 120_000,
      launchCount: 15,
      standbyBucket: 10,
      priorityScore: 2.0,
    },
    {
      packageName: 'com.light.util',
      displayName: 'Light Util',
      isSystem: false,
      installerPackageName: 'com.android.vending',
      apkSizeBytes: 25 * MB,
      foregroundMs: 600_000,
      recentForegroundMs: 600_000,
      launchCount: 4,
      standbyBucket: 15,
      priorityScore: 2.5,
    },
    {
      packageName: 'com.medium.daily',
      displayName: 'Medium Daily (62 MB)',
      isSystem: false,
      installerPackageName: 'com.android.vending',
      apkSizeBytes: 62 * MB, // Under 16 GB 70 MB threshold -> speed-profile if active & not top-frequent
      foregroundMs: 50_000,
      recentForegroundMs: 50_000,
      launchCount: 1,
      standbyBucket: 30,
      priorityScore: 0.3,
    },
    {
      packageName: 'com.cold.non.sys',
      displayName: 'Cold Non-System',
      isSystem: false,
      installerPackageName: 'com.android.vending',
      apkSizeBytes: 30 * MB,
      foregroundMs: 0,
      recentForegroundMs: 0,
      launchCount: 0,
      standbyBucket: 45,
    },
  ];

  const zram = parseZramConfig('swappiness=100\npage_cluster=0\ncomp_algorithm=[lz4]');
  const ctxLowZramUsed = {
    zramConfig: zram,
    memInfo: parseMemInfo('MemTotal: 15925732 kB\nSwapTotal: 8388608 kB\nSwapFree: 8000000 kB', zram),
  };
  const ctxHighZramUsed = {
    zramConfig: zram,
    memInfo: parseMemInfo('MemTotal: 15925732 kB\nSwapTotal: 8388608 kB\nSwapFree: 100000 kB', zram),
  };

  const statusesA = { 'com.short.pay': 'verify', 'com.light.util': 'verify', 'com.medium.daily': 'verify', 'com.cold.non.sys': 'speed' };
  const statusesB = { 'com.short.pay': 'speed-profile', 'com.light.util': 'everything', 'com.medium.daily': 'speed', 'com.cold.non.sys': 'everything' };
  const statusesC = { 'com.short.pay': 'everything', 'com.light.util': 'speed', 'com.medium.daily': 'speed-profile', 'com.cold.non.sys': 'verify' };

  const runWith = (ctx, statusMap) => classifySmartAotApps(
    baseApps.map((a) => ({ ...a, status: statusMap[a.packageName] })),
    ctx
  );

  const resA = runWith(ctxLowZramUsed, statusesA);
  const resB = runWith(ctxHighZramUsed, statusesB);
  const resC = runWith(ctxHighZramUsed, statusesC);

  const pickTargets = (res) => res.items.map((i) => ({ pkg: i.packageName, filter: i.recommendedFilter }));
  assert.deepStrictEqual(pickTargets(resB), pickTargets(resA));
  assert.deepStrictEqual(pickTargets(resC), pickTargets(resA));

  // Verify strict target alignment (Option A)
  const shortInB = resB.items.find((i) => i.packageName === 'com.short.pay');
  assert.strictEqual(shortInB.recommendedFilter, 'everything');
  assert.strictEqual(shortInB.defaultChecked, true); // currently speed-profile != everything -> must upgrade!

  const lightInB = resB.items.find((i) => i.packageName === 'com.light.util');
  assert.strictEqual(lightInB.recommendedFilter, 'speed');
  assert.strictEqual(lightInB.isOverCompiled, true); // currently everything != speed -> downgrade to speed
  assert.strictEqual(lightInB.defaultChecked, true);

  const coldInA = resA.items.find((i) => i.packageName === 'com.cold.non.sys');
  assert.strictEqual(coldInA.recommendedFilter, 'skip');
  assert.strictEqual(coldInA.targetCompileMode, 'verify'); // currently speed -> downgrade to verify
  assert.strictEqual(coldInA.isOverCompiled, true);
  assert.strictEqual(coldInA.defaultChecked, true);

  const coldInC = resC.items.find((i) => i.packageName === 'com.cold.non.sys');
  assert.strictEqual(coldInC.defaultChecked, false); // already verify
});

test('Issue #10: Static Hardware & Kernel ZRAM card replaces transient ZRAM progress bar in index.html', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf-8');
  assert.ok(html.includes('id="smartHardwareTierBadge"'));
  assert.ok(html.includes('id="smartMemTotalLabel"'));
  assert.ok(html.includes('id="smartVmConfigLabel"'));
  assert.ok(html.includes('id="smartQuotaEverything"'));
  assert.ok(!html.includes('id="smartZramBar"'), 'Transient ZRAM saturation bar must be removed');
  assert.ok(!html.includes('id="smartZramPercent"'), 'Transient ZRAM saturation percent must be removed');
});
