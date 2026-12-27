// Shared APK -> window pipeline used by CLI, Electron shell, and .apk file association.
import fs from 'node:fs';
import path from 'node:path';
import { inspectApk } from './apk/inspector.mjs';
import { extractIcon } from './apk/icon.mjs';
import { Adb } from './adb/client.mjs';
import { RuntimeHost, ADB_BIN, SCRCPY, RUNTIMES } from './runtime/host.mjs';
import { launchScrcpy } from './scrcpy/launcher.mjs';
import { registerShortcut } from './shell/shortcuts.mjs';

export async function runApk(apkPath, opts = {}) {
  const {
    log = console.log,
    noScrcpy = false,
    shutdown = false,
    displayId = null,
    maxSize = 1280,
    runtime: forcedRuntime = null,
    shortcut = true,
  } = opts;

  const resolved = path.resolve(apkPath);
  if (!fs.existsSync(resolved)) throw new Error(`APK 不存在: ${resolved}`);

  log('=== [1/6] 解析 APK ===');
  const info = inspectApk(resolved);
  const runtimeName = forcedRuntime || info.runtime;
  if (!RUNTIMES[runtimeName]) throw new Error(`未知运行时: ${runtimeName}`);
  log(`  文件      : ${info.baseName} (${info.sizeMB} MB)`);
  log(`  包名      : ${info.package}  v${info.versionName ?? '?'}  (minSdk ${info.minSdk ?? '?'})`);
  log(`  启动入口  : ${info.launcher ?? '(未解析出)'}`);
  log(`  ABI       : ${info.abis.length ? info.abis.join(', ') : '(纯 Java/Kotlin)'}`);
  log(`  分派档位  : ${info.tier} → ${RUNTIMES[runtimeName].label}${forcedRuntime ? ' (手动指定)' : ''}`);
  log(`  说明      : ${info.reason}`);
  if (!info.package) throw new Error('无法解析包名，中止');

  let icon = null;
  if (shortcut) {
    log('\n=== [2/6] 图标与快捷方式 ===');
    try {
      icon = extractIcon(resolved, { packageName: info.package });
      if (icon.icoPath) {
        const links = registerShortcut({
          apkPath: resolved,
          packageName: info.package,
          appName: icon.appName,
          icoPath: icon.icoPath,
        });
        log(`  应用名称  : ${icon.appName}  (${icon.entry}, ${icon.pngBytes} B)`);
        log(`  图标      : ${icon.icoPath} (${icon.icoBytes} B)`);
        log(`  快捷方式  : ${links.join(' / ')}`);
      } else {
        log(`  [warn] 图标提取跳过: ${icon.reason}`);
      }
    } catch (e) {
      log(`  [warn] 快捷方式失败（不影响启动）: ${e.message}`);
    }
  }

  log('\n=== [3/6] 准备运行时 ===');
  const adb = new Adb(ADB_BIN);
  const host = new RuntimeHost(adb);
  const serial = await host.ensure(runtimeName, { log });

  log('\n=== [4/6] 安装 ===');
  const install = adb.install(resolved, serial);
  if (!/Success/i.test(install.text)) throw new Error(`安装失败:\n${install.text}`);
  log('  adb install: Success');

  if (info.forceAot) {
    log('\n=== [4b/6] 强制 AOT 编译（arm64 必需） ===');
    const aot = adb.forceAot(info.package, serial);
    log(`  ${aot.text.split(/\r?\n/)[0] || '(无输出)'}`);
    if (!/Success/i.test(aot.text) && !/Compiled/i.test(aot.text)) {
      log('  [warn] AOT 未明确成功，应用可能闪退');
    }
  }

  log('\n=== [5/6] 启动应用 ===');
  const candidates = [];
  const resolvedActivity = adb.resolveLauncher(info.package, serial);
  if (resolvedActivity && resolvedActivity.includes('/')) {
    candidates.push(resolvedActivity.split(/\r?\n/).pop().trim());
  }
  for (const l of info.allLaunchers) candidates.push(`${info.package}/${l}`);
  if (info.launcher) candidates.push(`${info.package}/${info.launcher}`);

  const displayArgs = displayId !== null ? ['--display', String(displayId)] : [];
  adb.shell(`am force-stop ${info.package}`, { serial });
  let started = null;
  const seen = new Set();
  for (const comp of candidates) {
    if (!comp || seen.has(comp)) continue;
    seen.add(comp);
    const r = adb.shell(`am start -W ${displayArgs.join(' ')} -n ${comp}`, { serial, timeout: 45000 });
    if (!/Error|Exception|not found/i.test(r.text)) { started = comp; break; }
  }
  if (!started) throw new Error(`所有启动入口均失败:\n${candidates.join('\n')}`);
  log(`  已启动: ${started}`);
  const focus = adb.shell('dumpsys window', { serial }).stdout.split(/\r?\n/)
    .find((l) => l.includes('mCurrentFocus'));
  if (focus) log(`  ${focus.trim()}`);

  if (noScrcpy) {
    log('\n[--no-scrcpy] 跳过投屏窗口，完成。');
    return { info, icon, serial, started, scrcpyChild: null };
  }

  log('\n=== [6/6] 打开独立窗口 (scrcpy) ===');
  const title = `${icon?.appName || info.package} — apk-relay`;
  const { child } = launchScrcpy({
    bin: SCRCPY, serial, title, maxSize, displayId,
  });
  await new Promise((resolve) => {
    child.on('exit', (code) => resolve(code));
    child.on('error', (err) => { log(`[scrcpy] 启动失败: ${err.message}`); resolve(-1); });
  });

  if (shutdown) {
    host.shutdown(serial);
    log('[runtime] 已关闭');
  } else {
    log(`[runtime] 保持常驻 (${serial})`);
  }
  return { info, icon, serial, started, scrcpyChild: child };
}
