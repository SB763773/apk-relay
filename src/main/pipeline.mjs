// Shared APK -> window pipeline used by CLI, Electron shell, and .apk file association.
// M3 splits preparation (inspect/install/start) from window opening so multiple
// apps can share one runtime on separate virtual displays concurrently.
import fs from 'node:fs';
import path from 'node:path';
import { inspectApk } from './apk/inspector.mjs';
import { extractIcon } from './apk/icon.mjs';
import { Adb } from './adb/client.mjs';
import { RuntimeHost, ADB_BIN, SCRCPY, RUNTIMES } from './runtime/host.mjs';
import { launchScrcpy, waitForExit } from './scrcpy/launcher.mjs';
import { registerShortcut } from './shell/shortcuts.mjs';
import { windowArgsFor, TITLE_SUFFIX, restoreWindowGeometry, rememberWindows } from './shell/window-memory.mjs';
import { ensureOverlays, DisplayAllocator } from './display/manager.mjs';
import { ensureDaemon, daemonHealthy, restartDaemon } from './daemon/reaper.mjs';
import { LAUNCH_LOCK_FILE, writeJson } from './shell/paths.mjs';

export { TITLE_SUFFIX };

export async function prepareApk(apkPath, opts = {}) {
  const {
    log = console.log,
    noShortcut = false,
    runtime: forcedRuntime = null,
    displayId = null,
    autoDisplay = false,
    slotCount = 1,
    allocator = null,
    shortcut = !noShortcut,
  } = opts;

  const resolved = path.resolve(apkPath);
  if (!fs.existsSync(resolved)) throw new Error(`APK 不存在: ${resolved}`);

  // Tell the idle reaper a launch is in progress so it does not clear overlay
  // displays while a multi-window batch is allocating slots.
  try { writeJson(LAUNCH_LOCK_FILE, { at: Date.now(), pid: process.pid }); } catch {}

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

  // Background daemon: window memory + file bridge + idle reaper.
  // Restart it if it started while no runtime was online and never saw this serial.
  try {
    if (!daemonHealthy(serial)) restartDaemon();
    else ensureDaemon();
  } catch (e) { log(`  [warn] 守护进程未启动: ${e.message}`); }

  log('\n=== [4/6] 安装 ===');
  // M6: skip redundant streamed install when the exact same versionCode is
  // already on device (~1.9s saved per launch, less flash wear).
  const pkgDump = adb.shell(`dumpsys package ${info.package}`, { serial, timeout: 30000 }).stdout;
  const vm = /versionCode=(\d+)/.exec(pkgDump);
  const installedVersion = vm ? Number(vm[1]) : null;
  let sameVersion = !opts.forceInstall && installedVersion !== null
    && info.versionCode !== null && info.versionCode !== undefined
    && installedVersion === Number(info.versionCode);
  if (sameVersion) {
    log(`  adb install: 跳过（已安装同版本 versionCode=${installedVersion}）`);
  } else {
    const install = adb.install(resolved, serial);
    if (!/Success/i.test(install.text)) throw new Error(`安装失败:\n${install.text}`);
    log('  adb install: Success');
  }

  if (info.forceAot) {
    log('\n=== [4b/6] 强制 AOT 编译（arm64 必需） ===');
    log(`  [AOT] 开始 ${info.package}（DEX 编译耗时取决于 DEX 体积，而非 APK 总大小）`);
    const aot = await adb.forceAot(info.package, serial, { onProgress: log });
    const summary = [
      `${aot.elapsedSec}s`,
      aot.dex2oatWallMs !== null ? `dex2oat ${(aot.dex2oatWallMs / 1000).toFixed(2)}s` : null,
      aot.odexBytes !== null ? `odex ${(aot.odexBytes / 1048576).toFixed(1)}MB` : null,
      aot.status ? `status=${aot.status}` : null,
    ].filter(Boolean).join(' · ');
    log(`  [AOT] 完成: ${summary}`);
    if (aot.status && !/PERFORMED|VERIFIED/i.test(aot.status)) {
      log('  [warn] AOT 未明确成功，应用可能闪退');
    } else if (!/Success/i.test(aot.text) && !/PERFORMED|Compiled/i.test(aot.text)) {
      log('  [warn] AOT 未明确成功，应用可能闪退');
    }
  }

  const title = `${icon?.appName || info.package} ${TITLE_SUFFIX}`;
  let targetDisplay = displayId;
  let slot = null;
  if (autoDisplay) {
    const alloc = allocator || new DisplayAllocator();
    const { slots, specs } = await ensureOverlays(adb, serial, slotCount);
    slot = alloc.slotFor(serial, info.package, specs.length);
    targetDisplay = slots[slot];
    alloc.bind(serial, info.package, { slot, title, displayId: targetDisplay, spec: specs[slot - 1] });
    log(`\n  虚拟显示  : slot ${slot} → displayId ${targetDisplay} (共 ${specs.length} 个 display)`);
  }

  log('\n=== [5/6] 启动应用 ===');
  const candidates = [];
  const resolvedActivity = adb.resolveLauncher(info.package, serial);
  if (resolvedActivity && resolvedActivity.includes('/')) {
    candidates.push(resolvedActivity.split(/\r?\n/).pop().trim());
  }
  for (const l of info.allLaunchers) candidates.push(`${info.package}/${l}`);
  if (info.launcher) candidates.push(`${info.package}/${info.launcher}`);

  const displayArgs = targetDisplay !== null && targetDisplay !== undefined ? ['--display', String(targetDisplay)] : [];
  // Force-stop first: am start --display otherwise reuses the existing top activity
  // on its old display and silently ignores the new display id.
  adb.shell(`am force-stop ${info.package}`, { serial });
  const tryStart = () => {
    const seen = new Set();
    for (const comp of candidates) {
      if (!comp || seen.has(comp)) continue;
      seen.add(comp);
      const r = adb.shell(`am start -W ${displayArgs.join(' ')} -n ${comp}`, { serial, timeout: 45000 });
      if (!/Error|Exception|not found/i.test(r.text)) return comp;
    }
    return null;
  };
  let started = tryStart();
  if (!started && sameVersion) {
    // Cached version can be stale (e.g. different signing key / corrupted install).
    // Fall back to a real install and retry once before giving up.
    log('  [warn] 同版本缓存启动失败，回退重新安装');
    const install = adb.install(resolved, serial);
    if (!/Success/i.test(install.text)) throw new Error(`安装失败:\n${install.text}`);
    sameVersion = false;
    started = tryStart();
  }
  if (!started) throw new Error(`所有启动入口均失败:\n${candidates.join('\n')}`);
  log(`  已启动: ${started}${displayArgs.length ? ` (${displayArgs.join(' ')})` : ''}`);
  const focus = adb.shell('dumpsys window', { serial }).stdout.split(/\r?\n/)
    .find((l) => l.includes('mCurrentFocus'));
  if (focus) log(`  ${focus.trim()}`);

  return { info, icon, adb, host, runtime: runtimeName, serial, started, displayId: targetDisplay, slot, title };
}

export function openWindow(prepared, opts = {}) {
  const { log = console.log, maxSize = 1280, window = null, alwaysOnTop = false } = opts;
  const { info, serial, displayId, title } = prepared;
  const geometry = window || windowArgsFor(info.package);
  if (geometry) log(`\n  窗口记忆  : ${geometry.width}×${geometry.height} @ (${geometry.x},${geometry.y})`);
  log('\n=== [6/6] 打开独立窗口 (scrcpy) ===');
  const { child, args } = launchScrcpy({
    bin: SCRCPY, serial, title, maxSize, displayId, window: geometry, alwaysOnTop,
  });
  if (geometry) {
    restoreWindowGeometry(title, geometry).then((ok) => {
      if (!ok) return;
      rememberWindows([{ title, ...geometry, maximized: false }], { [title]: info.package });
      log(`  窗口记忆已还原: ${geometry.width}×${geometry.height} @ (${geometry.x},${geometry.y})`);
    }).catch(() => {});
  }
  return { child, args, geometry };
}

// Single-window blocking flow (M1/M2-compatible entry point).
export async function runApk(apkPath, opts = {}) {
  const { log = console.log, noScrcpy = false, shutdown = false, maxSize = 1280,
          displayId = null, autoDisplay = false, slotCount = 1, window = null } = opts;
  const prepared = await prepareApk(apkPath, { ...opts, displayId, autoDisplay, slotCount });
  if (noScrcpy) {
    log('\n[--no-scrcpy] 跳过投屏窗口，完成。');
    return { ...prepared, scrcpyChild: null };
  }
  const { child } = openWindow(prepared, { log, maxSize, window });
  await waitForExit(child, log);
  if (shutdown) {
    prepared.host.shutdown(prepared.serial);
    log('[runtime] 已关闭');
  } else {
    log(`[runtime] 保持常驻 (${prepared.serial})`);
  }
  return { ...prepared, scrcpyChild: child };
}

// Non-blocking flow used by the multi-window parallel launcher.
export async function launchApkWindow(apkPath, opts = {}) {
  const { maxSize = 1280, window = null, alwaysOnTop = false } = opts;
  const prepared = await prepareApk(apkPath, opts);
  const opened = openWindow(prepared, { log: opts.log || console.log, maxSize, window, alwaysOnTop });
  return { ...prepared, ...opened, scrcpyChild: opened.child };
}
