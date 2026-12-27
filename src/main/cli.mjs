#!/usr/bin/env node
// apk-relay M3 CLI: APK(s) -> independent window(s), plus display / bridge / reaper controls.
import fs from 'node:fs';
import path from 'node:path';
import { runApk } from './pipeline.mjs';
import { launchMany } from './multi.mjs';
import { Adb } from './adb/client.mjs';
import { ADB_BIN, RUNTIMES } from './runtime/host.mjs';
import { clearOverlays, ensureOverlays, displaySlotMap } from './display/manager.mjs';
import { syncBridge, bridgeStatus } from './filebridge/sync.mjs';
import { ensureDaemon } from './daemon/reaper.mjs';
import { readWindowMemory } from './shell/window-memory.mjs';
import { REAPER_FILE, SETTINGS_FILE, readJson, ensureDirs } from './shell/paths.mjs';

function parseArgs(argv) {
  const opts = {
    apks: [], noScrcpy: false, noShortcut: false, shutdown: false,
    displayId: null, maxSize: 1280, runtime: null, multi: false,
    autoDisplay: false, slots: null, idleMinutes: null, bridge: null,
    reaperStart: false, reaperStop: false, reaperStatus: false,
    bridgeOnce: false, bridgeStatus: false, resetDisplays: false,
    listWindows: false, alwaysOnTop: false, window: null,
    setup: false, setupStatus: false,
  };
  for (const a of argv) {
    if (a === '--no-scrcpy') opts.noScrcpy = true;
    else if (a === '--no-shortcut') opts.noShortcut = true;
    else if (a === '--shutdown') opts.shutdown = true;
    else if (a === '--multi') opts.multi = true;
    else if (a === '--auto-display') opts.autoDisplay = true;
    else if (a === '--always-on-top') opts.alwaysOnTop = true;
    else if (a === '--reaper-start') opts.reaperStart = true;
    else if (a === '--reaper-stop') opts.reaperStop = true;
    else if (a === '--reaper-status') opts.reaperStatus = true;
    else if (a === '--bridge-once') opts.bridgeOnce = true;
    else if (a === '--bridge-status') opts.bridgeStatus = true;
    else if (a === '--reset-displays') opts.resetDisplays = true;
    else if (a === '--list-windows') opts.listWindows = true;
    else if (a === '--setup') opts.setup = true;
    else if (a === '--setup-status') opts.setupStatus = true;
    else if (a.startsWith('--display-id=')) opts.displayId = Number(a.split('=')[1]);
    else if (a.startsWith('--max-size=')) opts.maxSize = Number(a.split('=')[1]);
    else if (a.startsWith('--runtime=')) opts.runtime = a.split('=')[1];
    else if (a.startsWith('--slots=')) opts.slots = Number(a.split('=')[1]);
    else if (a.startsWith('--idle-minutes=')) opts.idleMinutes = Number(a.split('=')[1]);
    else if (a.startsWith('--bridge=')) opts.bridge = a.split('=')[1] !== 'off';
    else if (a.startsWith('--window=')) {
      const m = /^(\d+)x(\d+)@(-?\d+),(-?\d+)$/.exec(a.split('=')[1]);
      if (!m) throw new Error('--window 格式应为 WxH@X,Y，例如 900x600@80,80');
      opts.window = { width: +m[1], height: +m[2], x: +m[3], y: +m[4] };
    }
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (!a.startsWith('-') && a.toLowerCase().endsWith('.apk')) opts.apks.push(a);
  }
  return opts;
}

const HELP = `
apk-relay M3 — APK → 独立窗口 / 多窗口并行 / 文件桥 / 空闲回收

用法:
  node src/main/cli.mjs <app.apk> [app2.apk ...] [选项]

启动:
  --multi               多 APK 并行打开，每应用一个虚拟 display + 独立窗口
  --auto-display        单 APK 也使用虚拟 display（多 APK 自动启用）
  --slots=N             预分配 display 槽位数，默认按应用数，上限 4
  --display-id=N        指定 Android display id（单 APK）
  --window=WxH@X,Y      覆盖窗口记忆，例如 900x600@80,80
  --max-size=N          scrcpy 最大边长，默认 1280
  --always-on-top       窗口置顶
  --runtime=NAME        强制运行时（relay / relay-gapps），默认按 ABI 分派
  --no-scrcpy           只安装并启动，不打开窗口
  --no-shortcut         不生成图标与快捷方式
  --shutdown            窗口关闭后关闭 Android 运行时

维护:
  --reaper-start        启动后台守护（窗口记忆 / 文件桥 / 空闲回收）
  --reaper-stop         停止后台守护
  --reaper-status       查看守护状态
  --idle-minutes=N      设置空闲回收阈值（默认 10 分钟）
  --bridge=on|off       开关自动文件桥
  --bridge-once         立即同步一次文件桥
  --bridge-status       查看文件桥目录与待传文件
  --reset-displays      清理全部虚拟 display
  --list-windows        查看已记住的窗口尺寸与位置
  --setup               执行 M4 一键安装 / 依赖自举
  --setup-status        查看依赖安装状态
  -h, --help            显示帮助

示例:
  node src/main/cli.mjs samples/org.fdroid.fdroid_2000053.apk
  node src/main/cli.mjs samples/org.schabi.newpipe_1017.apk samples/org.videolan.vlc_13070208.apk
  node src/main/cli.mjs --reaper-start --idle-minutes=10 --bridge=on
`;

const adb = new Adb(ADB_BIN);
const firstOnlineSerial = () => adb.devices().find((d) => d.state === 'device' && /^emulator-\d+$/.test(d.serial))?.serial || null;

async function main() {
  ensureDirs();
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { console.log(HELP); return; }

  if (opts.idleMinutes !== null || opts.bridge !== null) {
    const s = readJson(SETTINGS_FILE, {});
    if (opts.idleMinutes !== null) s.idleMinutes = Math.max(1, opts.idleMinutes);
    if (opts.bridge !== null) s.bridge = opts.bridge;
    const { writeJson } = await import('./shell/paths.mjs');
    writeJson(SETTINGS_FILE, s);
    console.log('[settings]', JSON.stringify(s));
  }
  if (opts.reaperStop) {
    const { spawnSync } = await import('node:child_process');
    const info = readJson(REAPER_FILE, {});
    if (info.pid) spawnSync('taskkill', ['/PID', String(info.pid), '/F', '/T'], { windowsHide: true });
    console.log('[reaper] stopped', info.pid || '(无)');
  }
  if (opts.reaperStart) console.log('[reaper]', JSON.stringify(ensureDaemon()));
  if (opts.reaperStatus) console.log('[reaper]', JSON.stringify(readJson(REAPER_FILE, {}), null, 2));
  if (opts.listWindows) console.log('[windows]', JSON.stringify(readWindowMemory(), null, 2));
  if (opts.setupStatus || opts.setup) {
    const { runSetup } = await import('./provisioner/setup.mjs');
    await runSetup(opts.setupStatus ? ['--status'] : []);
    if (!opts.apks.length) return;
  }

  const serial = firstOnlineSerial();
  if (opts.bridgeStatus) console.log('[bridge]', JSON.stringify(bridgeStatus(adb, serial), null, 2));
  if (opts.bridgeOnce) {
    if (!serial) throw new Error('运行时未在线，无法同步文件桥');
    console.log('[bridge]', JSON.stringify(syncBridge(adb, serial)));
  }
  if (opts.resetDisplays) {
    if (!serial) throw new Error('运行时未在线，无法清理虚拟 display');
    clearOverlays(adb, serial);
    const { DisplayAllocator } = await import('./display/manager.mjs');
    new DisplayAllocator().reset(serial);
    console.log('[display] 已清理:', JSON.stringify(displaySlotMap(adb, serial)));
  }

  const hasAction = opts.reaperStart || opts.reaperStop || opts.reaperStatus || opts.listWindows ||
                    opts.bridgeStatus || opts.bridgeOnce || opts.resetDisplays ||
                    opts.setupStatus || opts.setup ||
                    opts.idleMinutes !== null || opts.bridge !== null;
  if (!opts.apks.length) {
    if (!hasAction) console.log(HELP);
    return;
  }

  if (opts.apks.length > 1 || opts.multi) {
    await launchMany(opts.apks, {
      runtime: opts.runtime, shutdown: opts.shutdown, noShortcut: opts.noShortcut,
      maxSize: opts.maxSize,
    });
    return;
  }

  await runApk(path.resolve(opts.apks[0]), {
    noScrcpy: opts.noScrcpy, shortcut: !opts.noShortcut, shutdown: opts.shutdown,
    displayId: opts.displayId, autoDisplay: opts.autoDisplay, slotCount: opts.slots || 1,
    maxSize: opts.maxSize, window: opts.window, alwaysOnTop: opts.alwaysOnTop,
    runtime: opts.runtime,
  });
}

main().catch((err) => {
  console.error('\n[FAIL]', err.message);
  process.exit(1);
});
