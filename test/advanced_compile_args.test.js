import test from 'node:test';
import assert from 'node:assert/strict';
import { AdbController, buildCompileCommand } from '../src/adb-controller.js';

test('buildCompileCommand supports -m everything', () => {
  const cmd = buildCompileCommand('com.example.app', { filter: 'everything' });
  assert.deepStrictEqual(cmd, ['cmd', 'package', 'compile', '-m', 'everything', '-f', 'com.example.app']);
});

test('buildCompileCommand supports -r compiler reason (hardware scheduling) without combining -m and -r', () => {
  const cmdDefault = buildCompileCommand('com.example.app', { filter: 'speed' });
  assert.deepStrictEqual(cmdDefault, ['cmd', 'package', 'compile', '-m', 'speed', '-f', 'com.example.app']);

  // cmdline is already implied by -m <filter>; never emit -m and -r together
  const cmdCmdline = buildCompileCommand('com.example.app', { filter: 'speed', compilerReason: 'cmdline' });
  assert.deepStrictEqual(cmdCmdline, ['cmd', 'package', 'compile', '-m', 'speed', '-f', 'com.example.app']);

  const cmdCmdlineProfile = buildCompileCommand('com.example.app', { filter: 'speed-profile', compilerReason: 'cmdline' });
  assert.deepStrictEqual(cmdCmdlineProfile, ['cmd', 'package', 'compile', '-m', 'speed-profile', '-f', 'com.example.app']);

  // bg-dexopt uses -r bg-dexopt alone (omitting -m) for speed-profile or when no explicit filter is specified
  const cmdBgProfile = buildCompileCommand('com.example.app', { filter: 'speed-profile', compilerReason: 'bg-dexopt' });
  assert.deepStrictEqual(cmdBgProfile, ['cmd', 'package', 'compile', '-r', 'bg-dexopt', '-f', 'com.example.app']);

  const cmdBgNoFilter = buildCompileCommand('com.example.app', { compilerReason: 'bg-dexopt' });
  assert.deepStrictEqual(cmdBgNoFilter, ['cmd', 'package', 'compile', '-r', 'bg-dexopt', '-f', 'com.example.app']);

  // Explicit non-profile filters (speed, everything, verify) retain -m and omit -r bg-dexopt
  const cmdBgSpeed = buildCompileCommand('com.example.app', { filter: 'speed', compilerReason: 'bg-dexopt' });
  assert.deepStrictEqual(cmdBgSpeed, ['cmd', 'package', 'compile', '-m', 'speed', '-f', 'com.example.app']);
});

test('buildCompileCommand supports --check-prof false', () => {
  const cmd = buildCompileCommand('com.example.app', { filter: 'speed-profile', checkProfFalse: true });
  assert.deepStrictEqual(cmd, ['cmd', 'package', 'compile', '-m', 'speed-profile', '-f', '--check-prof', 'false', 'com.example.app']);
});

test('buildCompileCommand supports -c clear profile', () => {
  const cmd = buildCompileCommand('com.example.app', { filter: 'verify', clearProfile: true, force: false });
  assert.deepStrictEqual(cmd, ['cmd', 'package', 'compile', '-c', '-m', 'verify', 'com.example.app']);
});

test('buildCompileCommand supports --split modular compilation', () => {
  const cmd = buildCompileCommand('com.example.app', { filter: 'speed', splitName: 'split_camera' });
  assert.deepStrictEqual(cmd, ['cmd', 'package', 'compile', '-m', 'speed', '-f', '--split', 'split_camera', 'com.example.app']);

  // Also supports options.split alias
  const cmdAlias = buildCompileCommand('com.example.app', { filter: 'speed', split: 'split_payment' });
  assert.deepStrictEqual(cmdAlias, ['cmd', 'package', 'compile', '-m', 'speed', '-f', '--split', 'split_payment', 'com.example.app']);
});

test('buildCompileCommand supports --secondary-dex', () => {
  const cmd = buildCompileCommand('com.example.app', { filter: 'speed', isSecondary: true });
  assert.deepStrictEqual(cmd, ['cmd', 'package', 'compile', '-m', 'speed', '-f', '--secondary-dex', 'com.example.app']);
});

test('buildCompileCommand adapts command for Android 14+ (SDK 34+) ART Service', () => {
  const cmdArt = buildCompileCommand('com.example.app', { filter: 'speed', compilerReason: 'cmdline' }, 34);
  assert.deepStrictEqual(cmdArt, ['cmd', 'art', 'compile', '-m', 'speed', '-f', 'com.example.app']);

  const cmdArtBg = buildCompileCommand('com.example.app', { filter: 'speed-profile', compilerReason: 'bg-dexopt' }, 34);
  assert.deepStrictEqual(cmdArtBg, ['cmd', 'art', 'compile', '-r', 'bg-dexopt', '-f', 'com.example.app']);

  const cmdLegacy = buildCompileCommand('com.example.app', { filter: 'speed', compilerReason: 'cmdline' }, 33);
  assert.deepStrictEqual(cmdLegacy, ['cmd', 'package', 'compile', '-m', 'speed', '-f', 'com.example.app']);
});

test('buildCompileCommand defends against command injection attacks', () => {
  assert.throws(() => {
    buildCompileCommand('com.example.app; rm -rf /', { filter: 'speed' });
  }, /無效的套件名稱/);

  assert.throws(() => {
    buildCompileCommand('com.example.app', { filter: 'speed', compilerReason: 'cmdline | reboot' });
  }, /無效的編譯原因/);

  assert.throws(() => {
    buildCompileCommand('com.example.app', { filter: 'speed', splitName: 'split_foo && cat /etc/passwd' });
  }, /無效的 Split 模組名稱/);

  assert.throws(() => {
    buildCompileCommand('com.example.app', { filter: 'speed; sleep 10' });
  }, /無效的編譯模式/);
});

test('AdbController in demo mode supports Root expert tuning operations', async () => {
  const controller = new AdbController();
  await controller.enableDemoMode();

  // Root access check
  const rootRes = await controller.checkRootAccess();
  assert.strictEqual(rootRes.hasRoot, true);
  assert.strictEqual(rootRes.uid, 0);

  // Read system properties
  const props = await controller.getDexoptSystemProps();
  assert.ok(props.threads);
  assert.ok(props.cpuSet);

  // Apply custom dex2oat props
  await controller.applyCustomDex2oatProps({
    threads: 8,
    cpuSet: '0-7',
    extraFlags: '--inline-max-code-units=128 --no-generate-mini-debug-info',
  });

  // Restore dex2oat props
  const restored = await controller.restoreDex2oatProps();
  assert.strictEqual(restored, true);
});

test('AdbController validates custom dex2oat props strictly', async () => {
  const controller = new AdbController();
  await controller.enableDemoMode();

  await assert.rejects(async () => {
    await controller.applyCustomDex2oatProps({ threads: 64 });
  }, /無效的執行緒數量/);

  await assert.rejects(async () => {
    await controller.applyCustomDex2oatProps({ cpuSet: '0-7; reboot' });
  }, /無效的 CPU 親和力遮罩/);

  await assert.rejects(async () => {
    await controller.applyCustomDex2oatProps({ extraFlags: '--inline-max-code-units=128; rm -rf /' });
  }, /額外旗標包含不安全字元/);
});

test('compilePackage automatically falls back from cmd art to cmd package when art service not found', async () => {
  const controller = new AdbController();
  controller.deviceInfo = { model: 'Real Device', release: '14', sdk: 34, title: 'Real Device (Android 14)' };

  const executedCmds = [];
  controller.exec = async (cmd) => {
    executedCmds.push(cmd);
    if (cmd[0] === 'cmd' && cmd[1] === 'art') {
      return { stdout: '', stderr: "cmd: Can't find service: art\n", exitCode: 20 };
    }
    if (cmd[0] === 'dumpsys') {
      return { stdout: 'arm64: [status=everything] [reason=cmdline]', stderr: '', exitCode: 0 };
    }
    return { stdout: 'Success\n', stderr: '', exitCode: 0 };
  };

  const res = await controller.compilePackage('com.com2us.mlbgm.normal.freefull.google.global.android.common', {
    filter: 'everything',
    force: true,
  });

  // Verify cmd art was attempted first and failed
  assert.strictEqual(executedCmds[0][1], 'art');

  // Verify fallback executed cmd package compile
  assert.strictEqual(executedCmds[1][1], 'package');
  assert.deepStrictEqual(executedCmds[1], [
    'cmd', 'package', 'compile', '-m', 'everything', '-f',
    'com.com2us.mlbgm.normal.freefull.google.global.android.common',
  ]);

  // Verify result status is everything
  assert.strictEqual(res.status, 'everything');

  // Verify controller remembered that art service is not supported
  assert.strictEqual(controller._supportsArtService, false);

  // Subsequent call should immediately use cmd package compile without trying cmd art
  executedCmds.length = 0;
  await controller.compilePackage('com.another.app', { filter: 'speed' });
  assert.strictEqual(executedCmds[0][1], 'package');
});

test('Regression: compilePackage never combines -m and -r across filters, secondary DEX, or pm fallback', async () => {
  const controller = new AdbController();
  controller.deviceInfo = { model: 'Legacy Device', release: '13', sdk: 33 };
  controller._supportsArtService = false;

  const executedCmds = [];
  controller.exec = async (cmd) => {
    executedCmds.push(cmd);
    if (cmd[0] === 'cmd' && cmd[1] === 'package' && cmd.includes('com.pm.fallback')) {
      return { stdout: '', stderr: '/system/bin/sh: cmd: not found\n', exitCode: 127 };
    }
    return { stdout: 'Success\n', stderr: '', exitCode: 0 };
  };

  const modes = ['speed', 'speed-profile', 'everything', 'verify'];
  for (const mode of modes) {
    await controller.compilePackage('com.example.test', {
      filter: mode,
      compilerReason: 'cmdline',
      force: true,
      skipQueryStatus: true,
      appInfo: {
        secondaryDex: [{ path: '/data/user/0/com.example.test/app.jar', status: 'speed', isOptimizable: true }],
        hasOptimizableSecondaryDex: true,
      },
    });
  }

  await controller.compilePackage('com.pm.fallback', {
    filter: 'speed',
    compilerReason: 'cmdline',
    force: true,
    skipQueryStatus: true,
  });

  assert.ok(executedCmds.length >= 5);
  for (const cmd of executedCmds) {
    assert.ok(
      !(cmd.includes('-m') && cmd.includes('-r')),
      `Command must never combine -m and -r: ${cmd.join(' ')}`
    );
  }
});

test('Regression: compilePackage retries with -m speed-profile if -r bg-dexopt returns non-zero exit code', async () => {
  const controller = new AdbController();
  controller.deviceInfo = { model: 'Custom ROM', release: '13', sdk: 33 };
  controller._supportsArtService = false;

  const executedCmds = [];
  controller.exec = async (cmd) => {
    executedCmds.push(cmd);
    if (cmd.includes('-r') && cmd.includes('bg-dexopt')) {
      return { stdout: '', stderr: 'Error: bg-dexopt reason unsupported', exitCode: 1 };
    }
    return { stdout: 'Success\n', stderr: '', exitCode: 0 };
  };

  const res = await controller.compilePackage('com.example.profile', {
    filter: 'speed-profile',
    compilerReason: 'bg-dexopt',
    force: true,
    skipQueryStatus: true,
  });

  assert.deepStrictEqual(executedCmds[0], ['cmd', 'package', 'compile', '-r', 'bg-dexopt', '-f', 'com.example.profile']);
  assert.deepStrictEqual(executedCmds[1], ['cmd', 'package', 'compile', '-m', 'speed-profile', '-f', 'com.example.profile']);
  assert.strictEqual(res.status, 'speed-profile');
});
