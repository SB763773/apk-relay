// Register / restore HKCU .apk file association (no administrator required).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveLauncherCommand } from './launcher.mjs';
import { ensureBrandIcon } from './brand-icon.mjs';

export const PROG_ID = 'apk-relay.apk';
export const BACKUP_FILE = path.join(os.homedir(), 'AppData', 'Local', 'apk-relay', 'assoc-backup.json');

function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}
function runPs(script) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
  if (r.status !== 0) throw new Error(r.stderr?.trim() || r.stdout?.trim() || `PowerShell exit ${r.status}`);
  return (r.stdout || '').trim();
}

export function currentAssoc() {
  const script = `
$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\\Classes\\.apk')
if ($k) { Write-Output ("PROGID=" + [string]$k.GetValue('')); $k.Close() } else { Write-Output 'PROGID=' }
`;
  const out = runPs(script);
  const m = /^PROGID=(.*)$/m.exec(out);
  return m ? m[1].trim() : '';
}

export function registerAssoc({ icoPath = null } = {}) {
  const prev = currentAssoc();
  if (prev && prev !== PROG_ID && !fs.existsSync(BACKUP_FILE)) {
    fs.mkdirSync(path.dirname(BACKUP_FILE), { recursive: true });
    fs.writeFileSync(BACKUP_FILE, JSON.stringify({ progId: prev, at: new Date().toISOString() }, null, 2));
  }
  const launcher = resolveLauncherCommand();
  const command = `"${launcher.bin}" "${launcher.main}" "%1"`;
  const iconFile = icoPath && fs.existsSync(icoPath) ? icoPath : ensureBrandIcon();
  const icon = `${iconFile},0`;

  const script = `
$cu = [Microsoft.Win32.Registry]::CurrentUser
$str = [Microsoft.Win32.RegistryValueKind]::String
$k = $cu.CreateSubKey('Software\\Classes\\.apk')
$k.SetValue('', ${psQuote(PROG_ID)}, $str)
$k.SetValue('Content Type', 'application/vnd.android.package-archive', $str)
$k.Close()
$p = $cu.CreateSubKey('Software\\Classes\\${PROG_ID}')
$p.SetValue('', 'Android 应用 (apk-relay)', $str)
$p.Close()
if (${psQuote(icon)} -ne '') {
  $ic = $cu.CreateSubKey('Software\\Classes\\${PROG_ID}\\DefaultIcon')
  $ic.SetValue('', ${psQuote(icon)}, $str)
  $ic.Close()
}
$c = $cu.CreateSubKey('Software\\Classes\\${PROG_ID}\\shell\\open\\command')
$c.SetValue('', ${psQuote(command)}, $str)
$c.Close()
Add-Type -Namespace Win32Relay -Name ShellNotify -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int wEventId, uint uFlags, System.IntPtr dwItem1, System.IntPtr dwItem2);'
[Win32Relay.ShellNotify]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
Write-Output 'OK'
`;
  const out = runPs(script);
  if (out !== 'OK') throw new Error(`文件关联写入异常: ${out}`);
  return { progId: PROG_ID, command, previousProgId: prev || null, launcher: launcher.kind };
}

export function unregisterAssoc() {
  let previous = null;
  if (fs.existsSync(BACKUP_FILE)) {
    try { previous = JSON.parse(fs.readFileSync(BACKUP_FILE, 'utf8')).progId; } catch {}
  }
  const script = `
$cu = [Microsoft.Win32.Registry]::CurrentUser
$cu.DeleteSubKeyTree('Software\\Classes\\${PROG_ID}', $false)
$k = $cu.OpenSubKey('Software\\Classes\\.apk', $true)
if ($k) {
  if (${psQuote(previous || '')} -ne '') { $k.SetValue('', ${psQuote(previous)}, [Microsoft.Win32.RegistryValueKind]::String) }
  else { $k.DeleteValue('', $false) }
  $k.Close()
}
Add-Type -Namespace Win32Relay -Name ShellNotify -MemberDefinition '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int wEventId, uint uFlags, System.IntPtr dwItem1, System.IntPtr dwItem2);'
[Win32Relay.ShellNotify]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
Write-Output 'OK'
`;
  runPs(script);
  if (fs.existsSync(BACKUP_FILE)) fs.unlinkSync(BACKUP_FILE);
  return { restoredProgId: previous || null };
}
