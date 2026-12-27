// Remember and restore scrcpy window geometry per package (M3).
// Uses Win32 EnumWindows/GetWindowRect via an encoded PowerShell command
// so Chinese / em-dash window titles survive Windows console encoding.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { LOCAL_DIR, WINDOWS_FILE, readJson, writeJson } from './paths.mjs';

export const TITLE_SUFFIX = '— apk-relay';
const SNAPSHOT = path.join(LOCAL_DIR, 'windows-snapshot.json');

function psQuote(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }

function psMoveScript(needle, r) {
  return `
$Needle = ${psQuote(needle)}
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class RelayWinMove {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h, int x, int y, int w, int ht, bool repaint);
  public static bool Apply(string needle, int x, int y, int w, int ht) {
    bool done = false;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (done || !IsWindowVisible(h)) return true;
      var sb = new StringBuilder(512);
      GetWindowText(h, sb, sb.Capacity);
      if (sb.ToString().IndexOf(needle, StringComparison.Ordinal) < 0) return true;
      done = MoveWindow(h, x, y, w, ht, true);
      return true;
    }, IntPtr.Zero);
    return done;
  }
}
'@
$ok = [RelayWinMove]::Apply($Needle, ${Math.round(r.x)}, ${Math.round(r.y)}, ${Math.round(r.width)}, ${Math.round(r.height)})
if ($ok) { Write-Output 'OK' }
`;
}

export function applyWindowGeometry(title, rect) {
  const encoded = Buffer.from(psMoveScript(title, rect), 'utf16le').toString('base64');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    encoding: 'utf8', windowsHide: true, timeout: 10000,
  });
  return r.status === 0 && /OK/.test(r.stdout || '');
}

// scrcpy's --window-* options are SDL logical pixels and can differ from Win32
// physical GetWindowRect coordinates. Re-apply exact remembered geometry via Win32
// once the window appears, without blocking the caller.
export async function restoreWindowGeometry(title, rect) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let i = 0; i < 24; i++) {
    await sleep(250);
    try { if (applyWindowGeometry(title, rect)) return true; } catch {}
  }
  return false;
}

function psScript(outFile, needle) {
  return `
$Out = ${psQuote(outFile)}
$Needle = ${psQuote(needle)}
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;
public class RelayWinInfo {
  public string Title { get; set; }
  public int X { get; set; }
  public int Y { get; set; }
  public int Width { get; set; }
  public int Height { get; set; }
  public bool Maximized { get; set; }
}
public class RelayWin32 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  public static List<RelayWinInfo> Find(string needle) {
    var res = new List<RelayWinInfo>();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      var sb = new StringBuilder(512);
      GetWindowText(h, sb, sb.Capacity);
      string t = sb.ToString();
      if (t.IndexOf(needle, StringComparison.Ordinal) < 0) return true;
      RECT r;
      if (!GetWindowRect(h, out r)) return true;
      int w = r.Right - r.Left, ht = r.Bottom - r.Top;
      if (w < 200 || ht < 200) return true;
      res.Add(new RelayWinInfo { Title = t, X = r.Left, Y = r.Top, Width = w, Height = ht, Maximized = IsZoomed(h) });
      return true;
    }, IntPtr.Zero);
    return res;
  }
}
'@
$items = [RelayWin32]::Find($Needle)
$json = ConvertTo-Json -InputObject $items -Compress
if (-not $json) { $json = '[]' }
[System.IO.File]::WriteAllText($Out, $json, (New-Object System.Text.UTF8Encoding($false)))
`;
}

export function readWindowMemory() {
  return readJson(WINDOWS_FILE, { apps: {} });
}

export function windowArgsFor(pkg) {
  const rec = readWindowMemory().apps?.[pkg];
  if (!rec) return null;
  const { x, y, width, height } = rec;
  if (![x, y, width, height].every(Number.isFinite)) return null;
  if (width < 200 || height < 200) return null;
  return { x, y, width, height };
}

export function captureAppWindows() {
  const encoded = Buffer.from(psScript(SNAPSHOT, TITLE_SUFFIX), 'utf16le').toString('base64');
  const r = spawnSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded,
  ], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  if (r.status !== 0) {
    console.error('[window-memory] capture failed:', (r.stderr || '').trim().slice(0, 300));
    return [];
  }
  try {
    const arr = JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8').replace(/^\uFEFF/, ''));
    const list = Array.isArray(arr) ? arr : [arr];
    // PowerShell ConvertTo-Json preserves C# PascalCase property names.
    return list.map((w) => ({
      title: w.Title ?? w.title,
      x: w.X ?? w.x,
      y: w.Y ?? w.y,
      width: w.Width ?? w.width,
      height: w.Height ?? w.height,
      maximized: w.Maximized ?? w.maximized ?? false,
    })).filter((w) => w.title);
  } catch {
    return [];
  }
}

// Persist current geometry; titleToPkg maps scrcpy window title -> package.
export function rememberWindows(windows, titleToPkg) {
  if (!windows || !windows.length) return [];
  const data = readWindowMemory();
  if (!data.apps || typeof data.apps !== 'object') data.apps = {};
  const saved = [];
  for (const w of windows) {
    const pkg = titleToPkg[w.title];
    if (!pkg) continue;
    data.apps[pkg] = {
      x: w.x, y: w.y, width: w.width, height: w.height,
      maximized: !!w.maximized, title: w.title, updatedAt: new Date().toISOString(),
    };
    saved.push(pkg);
  }
  if (saved.length) writeJson(WINDOWS_FILE, data);
  return saved;
}
