#!/usr/bin/env node
// apk-relay background daemon (M3):
//   - samples scrcpy window geometry -> windows.json (window size/position memory)
//   - syncs host <-> Android file bridge
//   - shuts down the idle Android runtime after N minutes with no app windows
//
// Usage: node src/main/daemon/reaper.mjs [--start|--stop|--once|--status|--daemon]
//                                        [--idle-minutes=N] [--bridge=on|off]
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Adb } from '../adb/client.mjs';
import { ADB_BIN, RUNTIMES } from '../runtime/host.mjs';
import { DisplayAllocator, clearOverlays, currentSpecs } from '../display/manager.mjs';
import { syncBridge } from '../filebridge/sync.mjs';
import { captureAppWindows, rememberWindows } from '../shell/window-memory.mjs';
import { REAPER_FILE, SETTINGS_FILE, LAUNCH_LOCK_FILE, ensureDirs, readJson, writeJson } from '../shell/paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'reaper.mjs');
const TICK_MS = 4000;
const DEFAULT_IDLE_MIN = 10;

const args = process.argv.slice(2);
const arg = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
let settings = readJson(SETTINGS_FILE, {});
if (arg('idle-minutes') !== undefined) {
  settings.idleMinutes = Math.max(1, Number(arg('idle-minutes')) || DEFAULT_IDLE_MIN);
}
if (arg('bridge') !== undefined) settings.bridge = arg('bridge') !== 'off';
if (settings.idleMinutes === undefined) settings.idleMinutes = DEFAULT_IDLE_MIN;
if (settings.bridge === undefined) settings.bridge = true;
writeJson(SETTINGS_FILE, settings);

function pidAlive(pid) {
  if (!pid) return false;
  const r = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], {
    encoding: 'utf8', windowsHide: true,
  });
  return (r.stdout || '').includes(String(pid));
}

function daemonInfo() {
  return readJson(REAPER_FILE, {});
}

function startDaemon() {
  const info = daemonInfo();
  if (pidAlive(info.pid) && info.mode === 'daemon') {
    return { started: false, pid: info.pid };
  }
  const cmd = `Start-Process -FilePath 'node.exe' -ArgumentList '"${SCRIPT}" --daemon' -WindowStyle Hidden -PassThru | ForEach-Object { $_.Id }`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], {
    encoding: 'utf8', windowsHide: true, timeout: 20000,
  });
  const pid = Number((r.stdout || '').trim().split(/\r?\n/).pop());
  if (!Number.isFinite(pid) || pid <= 0) throw new Error(`无法启动守护进程: ${r.stderr || r.stdout}`);
  return { started: true, pid };
}

function stopDaemon() {
  const info = daemonInfo();
  if (!pidAlive(info.pid)) return { stopped: false, pid: info.pid || null };
  spawnSync('taskkill', ['/PID', String(info.pid), '/F', '/T'], { windowsHide: true });
  return { stopped: true, pid: info.pid };
}

let idleSec = 0;
let ticking = false;

// TCP probe is more reliable than spawning adb.exe every 4s inside a hidden
// Windows daemon (adb.exe occasionally returns empty stdout under contention).
function portOpen(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port });
    let done = false;
    const finish = (v) => { if (done) return; done = true; s.destroy(); resolve(v); };
    s.on('connect', () => finish(true));
    s.on('error', () => finish(false));
    s.setTimeout(600, () => finish(false));
  });
}

async function tick({ quiet = false } = {}) {
  if (ticking) return null;
  ticking = true;
  try {
  ensureDirs();
  const adb = new Adb(ADB_BIN);
  let serial = null;
  for (const name of Object.keys(RUNTIMES)) {
    const port = RUNTIMES[name].adbPort;
    if (await portOpen(port)) { serial = `emulator-${port}`; break; }
  }
  const allocator = new DisplayAllocator();

  const windows = captureAppWindows();
  const titleToPkg = {};
  if (serial) {
    for (const pkg of allocator.allPkgs(serial)) {
      const a = allocator.runtimeState(serial).apps[pkg];
      if (a?.title) titleToPkg[a.title] = pkg;
    }
  }
  const saved = rememberWindows(windows, titleToPkg);

  // Count only scrcpy app windows (titles end with the suffix).
  const appWindows = windows.filter((w) => w.title && w.title.includes('— apk-relay'));
  let bridged = null;
  if (serial && settings.bridge) {
    try { bridged = syncBridge(adb, serial, { log: quiet ? () => {} : console.log }); } catch {}
  }

  let reaped = false;
  if (serial && appWindows.length === 0) {
    idleSec += TICK_MS / 1000;
    // M6: lingering overlay displays keep SurfaceFlinger compositing N extra
    // 1280x720 layers (2D p50 degrades 16ms -> 26ms with 4 overlays). Release
    // them shortly after the last app window closes; ensureOverlays() recreates
    // the required slots on the next multi-window launch.
    const lock = readJson(LAUNCH_LOCK_FILE, {});
    const launchActive = Date.now() - (lock.at || 0) < 60000;
    if (!launchActive && idleSec >= 20 && currentSpecs(adb, serial).length > 0) {
      try {
        clearOverlays(adb, serial);
        allocator.reset(serial);
        try { fs.unlinkSync(LAUNCH_LOCK_FILE); } catch {}
        if (!quiet) console.log('[reaper] 无窗口空闲 20s，已释放 overlay display 降低合成开销');
      } catch {}
    }
    const threshold = settings.idleMinutes * 60;
    if (idleSec >= threshold) {
      // Clear persisted overlay setting before shutdown so the next cold boot
      // does not inherit N virtual displays from a previous session.
      try { clearOverlays(adb, serial); allocator.reset(serial); } catch {}
      const r = adb.emuKill(serial);
      reaped = r.code === 0;
      if (reaped) {
        if (!quiet) console.log(`[reaper] 空闲 ${settings.idleMinutes} 分钟，已关闭 ${serial} 释放内存`);
        allocator.reset(serial);
        idleSec = 0;
      } else {
        idleSec = threshold - 8; // retry on next tick if adb call failed
      }
    }
  } else {
    idleSec = 0;
  }

  const info = {
    pid: process.pid,
    mode: args.includes('--daemon') ? 'daemon' : 'once',
    startedAt: daemonInfo().startedAt || new Date().toISOString(),
    lastTick: new Date().toISOString(),
    idleSec: Math.round(idleSec),
    idleMinutes: settings.idleMinutes,
    bridgeEnabled: settings.bridge,
    activeWindows: appWindows.length,
    windowTitles: appWindows.map((w) => w.title),
    savedWindows: saved,
    runtimeSerial: serial,
    bridged,
    reaped,
  };
  if (args.includes('--daemon')) writeJson(REAPER_FILE, info);
  if (!quiet) {
    console.log(`[reaper] pid=${process.pid} windows=${appWindows.length} idle=${Math.round(idleSec)}s/${settings.idleMinutes}m runtime=${serial || 'none'} saved=${saved.join(',') || '-'}`);
  }
  return info;
  } finally {
    ticking = false;
  }
}

export function ensureDaemon() {
  return startDaemon();
}

export function restartDaemon() {
  stopDaemon();
  return startDaemon();
}

// True when the daemon is alive and aware of the active runtime (or just started).
export function daemonHealthy(serial) {
  const info = daemonInfo();
  if (!pidAlive(info.pid) || info.mode !== 'daemon') return false;
  if (info.runtimeSerial === serial) return true;
  return Date.now() - Date.parse(info.lastTick || 0) < 15000;
}

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT) {
  if (args.includes('--start')) console.log(JSON.stringify(startDaemon()));
  else if (args.includes('--stop')) console.log(JSON.stringify(stopDaemon()));
  else if (args.includes('--status')) console.log(JSON.stringify(daemonInfo(), null, 2));
  else if (args.includes('--once')) tick();
  else if (args.includes('--daemon')) {
    const prev = daemonInfo();
    if (prev.mode === 'daemon' && pidAlive(prev.pid) && prev.pid !== process.pid) {
      process.exit(0); // an existing daemon is alive
    }
    writeJson(REAPER_FILE, { ...prev, pid: process.pid, mode: 'daemon', startedAt: prev.startedAt || new Date().toISOString() });
    const runTick = () => tick({ quiet: true }).catch((e) => console.error('[reaper]', e.message));
    runTick();
    setInterval(runTick, TICK_MS);
  } else {
    console.log('用法: reaper.mjs [--start|--stop|--once|--status|--daemon] [--idle-minutes=N] [--bridge=on|off]');
  }
}
