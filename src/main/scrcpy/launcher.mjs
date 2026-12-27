import { spawn } from 'node:child_process';
import { DEVICE_INBOX_DIR } from '../shell/paths.mjs';

export function launchScrcpy({
  bin, serial, title, maxSize = 1280, displayId = null, window = null,
  alwaysOnTop = false,
}) {
  const args = [
    '--serial', serial,
    '--window-title', title,
    '--max-size', String(maxSize),
    '--no-audio',
    '--push-target', DEVICE_INBOX_DIR,
  ];
  if (displayId !== null && displayId !== undefined) {
    args.push('--display-id', String(displayId));
  }
  if (window && Number.isFinite(window.width) && window.width > 0) {
    args.push('--window-width', String(Math.round(window.width)));
    args.push('--window-height', String(Math.round(window.height)));
  }
  if (window && Number.isFinite(window.x) && Number.isFinite(window.y)) {
    args.push('--window-x', String(Math.round(window.x)));
    args.push('--window-y', String(Math.round(window.y)));
  }
  if (alwaysOnTop) args.push('--always-on-top');
  const child = spawn(bin, args, {
    stdio: 'ignore',
    windowsHide: false,
  });
  return { child, args };
}

export function waitForExit(child, onLog = console.log) {
  return new Promise((resolve) => {
    if (!child) return resolve(null);
    child.on('exit', (code) => resolve(code));
    child.on('error', (err) => { onLog(`[scrcpy] 启动失败: ${err.message}`); resolve(-1); });
  });
}
