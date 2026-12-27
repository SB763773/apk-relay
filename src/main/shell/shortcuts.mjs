// Create/remove Windows desktop + Start Menu shortcuts (.lnk) with extracted APK icons.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, resolveLauncherCommand } from './launcher.mjs';

export const START_MENU_DIR = path.join(os.homedir(), 'AppData', 'Roaming',
  'Microsoft', 'Windows', 'Start Menu', 'Programs', 'apk-relay');

function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}
function safeName(s, fallback = 'app') {
  return String(s || '').replace(/[\\/:*?"<>|\r\n\t]/g, '_').trim() || fallback;
}
function runPs(script) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
  if (r.status !== 0) throw new Error(r.stderr?.trim() || r.stdout?.trim() || `PowerShell exit ${r.status}`);
  return (r.stdout || '').trim();
}

export function shortcutPaths(packageName, appName) {
  const desktop = path.join(os.homedir(), 'Desktop');
  const name = `${safeName(appName || packageName)} — apk-relay.lnk`;
  return {
    desktop: path.join(desktop, name),
    startMenu: path.join(START_MENU_DIR, name),
  };
}

export function registerShortcut({ apkPath, packageName, appName, icoPath }) {
  const launcher = resolveLauncherCommand();
  const paths = shortcutPaths(packageName, appName);
  const args = `"${launcher.main}" "${path.resolve(apkPath)}"`;
  const icon = icoPath && fs.existsSync(icoPath) ? `${icoPath},0` : '';

  const script = `
$ws = New-Object -ComObject WScript.Shell
$targets = @(${psQuote(paths.desktop)}, ${psQuote(paths.startMenu)})
$created = @()
foreach ($p in $targets) {
  $dir = Split-Path -Parent $p
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $lnk = $ws.CreateShortcut($p)
  $lnk.TargetPath = ${psQuote(launcher.bin)}
  $lnk.Arguments = ${psQuote(args)}
  $lnk.WorkingDirectory = ${psQuote(ROOT)}
  $lnk.Description = ${psQuote(`apk-relay: ${appName || packageName}`)}
  if (${psQuote(icon)} -ne '') { $lnk.IconLocation = ${psQuote(icon)} }
  $lnk.Save()
  $created += $p
}
$created | ForEach-Object { Write-Output $_ }
`;
  return runPs(script).split(/\r?\n/).filter(Boolean);
}

// Desktop + Start Menu shortcut for the launcher shell itself (M4 clean-machine entry).
export function registerAppShortcut({ icoPath } = {}) {
  const launcher = resolveLauncherCommand();
  const name = 'apk-relay.lnk';
  const desktop = path.join(os.homedir(), 'Desktop', name);
  const startMenu = path.join(START_MENU_DIR, name);
  const icon = icoPath && fs.existsSync(icoPath) ? `${icoPath},0` : '';
  const script = `
$ws = New-Object -ComObject WScript.Shell
$targets = @(${psQuote(desktop)}, ${psQuote(startMenu)})
$created = @()
foreach ($p in $targets) {
  $dir = Split-Path -Parent $p
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $lnk = $ws.CreateShortcut($p)
  $lnk.TargetPath = ${psQuote(launcher.bin)}
  $lnk.Arguments = ${psQuote(`"${launcher.main}"`)}
  $lnk.WorkingDirectory = ${psQuote(ROOT)}
  $lnk.Description = 'apk-relay · APK 中转站'
  if (${psQuote(icon)} -ne '') { $lnk.IconLocation = ${psQuote(icon)} }
  $lnk.Save()
  $created += $p
}
$created | ForEach-Object { Write-Output $_ }
`;
  return runPs(script).split(/\r?\n/).filter(Boolean);
}

export function unregisterShortcut(packageName, appName) {
  const paths = shortcutPaths(packageName, appName);
  const removed = [];
  for (const p of Object.values(paths)) {
    if (fs.existsSync(p)) { fs.unlinkSync(p); removed.push(p); }
  }
  return removed;
}

export function listShortcuts() {
  const out = [];
  for (const dir of [path.join(os.homedir(), 'Desktop'), START_MENU_DIR]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith(' — apk-relay.lnk')) out.push(path.join(dir, f));
    }
  }
  return out;
}
