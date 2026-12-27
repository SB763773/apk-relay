// Extract the real launcher icon (PNG) from an APK via resources.arsc,
// then convert it into a multi-size Windows .ico using .NET System.Drawing.
// Zero Node third-party dependencies.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { openApk, readEntry } from './zip.mjs';
import { parseAXML } from './axml.mjs';
import { parseArsc } from './arsc.mjs';

export const ICON_DIR = path.join(os.homedir(), 'AppData', 'Local', 'apk-relay', 'icons');

function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

function safeName(s, fallback = 'app') {
  const clean = String(s || '').replace(/[\\/:*?"<>|\r\n\t]/g, '_').trim();
  return clean || fallback;
}

export function pngToIco(pngPath, icoPath) {
  const script = `
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile(${psQuote(pngPath)})
$sizes = @(16,32,48,64,128,256)
$blobs = New-Object System.Collections.Generic.List[byte[]]
foreach ($s in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap($s, $s)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.DrawImage($src, 0, 0, $s, $s)
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  $blobs.Add($ms.ToArray())
  $ms.Dispose()
}
$src.Dispose()
$n = $sizes.Count
$off = 6 + 16 * $n
$ms = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($ms)
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$n)
for ($i = 0; $i -lt $n; $i++) {
  $s = $sizes[$i]; $b = $blobs[$i]
  $dim = [byte]$(if ($s -eq 256) { 0 } else { $s })
  $bw.Write($dim); $bw.Write($dim); $bw.Write([byte]0); $bw.Write([byte]0)
  $bw.Write([uint16]1); $bw.Write([uint16]32)
  $bw.Write([uint32]$b.Length); $bw.Write([uint32]$off)
  $off += $b.Length
}
foreach ($b in $blobs) { $bw.Write($b) }
$bw.Flush()
[System.IO.File]::WriteAllBytes(${psQuote(icoPath)}, $ms.ToArray())
$bw.Dispose(); $ms.Dispose()
Write-Output 'OK'
`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 60000,
  });
  if (!/OK/.test(r.stdout || '') || !fs.existsSync(icoPath)) {
    throw new Error(`ICO 生成失败: ${r.stderr || r.stdout || '(无输出)'}`);
  }
  return icoPath;
}

function pickPng(apk, arsc, refs) {
  for (const ref of refs) {
    const cands = arsc.imageCandidates(ref).filter((c) => !/\.9\.png$/i.test(c.value || ''));
    const png = cands.find((c) => /\.png$/i.test(c.value || ''));
    if (png) return { entry: png.value, ref, source: 'mipmap-density' };

    // Adaptive icon XML (anydpi-v26): follow foreground drawable reference.
    const xml = cands.find((c) => /\.xml$/i.test(c.value || ''));
    if (xml) {
      const raw = readEntry(apk, xml.value);
      if (!raw) continue;
      let adaptive;
      try { adaptive = parseAXML(raw); } catch { continue; }
      if (adaptive.adaptiveForeground) {
        const fgRef = adaptive.adaptiveForeground;
        const fgPng = arsc.imageCandidates(fgRef).find((c) => /\.png$/i.test(c.value || ''));
        if (fgPng) return { entry: fgPng.value, ref, source: 'adaptive-foreground' };
      }
    }
  }

  // Fallback: largest PNG whose resource name mentions launcher/icon.
  const named = [...arsc.resources.values()].filter((r) =>
    /launcher|app_icon|ic_launcher/i.test(r.name || '') && r.typeName !== 'string');
  for (const rec of named) {
    const png = arsc.imageCandidates(rec.id).find((c) => /\.png$/i.test(c.value || ''));
    if (png) return { entry: png.value, ref: rec.id, source: 'name-fallback' };
  }
  return null;
}

const ICON_CACHE_FILE = path.join(ICON_DIR, 'icon-cache.json');

// M6: skip PNG -> ICO conversion when the same APK file is reopened.
// Key includes size + mtimeMs so a replaced/updated APK invalidates the cache.
function readIconCache(cacheKey) {
  try {
    const data = JSON.parse(fs.readFileSync(ICON_CACHE_FILE, 'utf8'));
    const hit = data.entries?.[cacheKey];
    if (hit && hit.icoPath && fs.existsSync(hit.icoPath) && fs.existsSync(hit.pngPath)) return hit;
  } catch {}
  return null;
}

function writeIconCache(cacheKey, value) {
  try {
    let data = {};
    try { data = JSON.parse(fs.readFileSync(ICON_CACHE_FILE, 'utf8')); } catch {}
    if (!data.entries || typeof data.entries !== 'object') data.entries = {};
    // Keep the cache bounded to the most recent 128 APKs.
    const keys = Object.keys(data.entries);
    if (keys.length >= 128) {
      for (const k of keys.slice(0, keys.length - 127)) delete data.entries[k];
    }
    data.entries[cacheKey] = value;
    fs.mkdirSync(path.dirname(ICON_CACHE_FILE), { recursive: true });
    fs.writeFileSync(ICON_CACHE_FILE, JSON.stringify(data), 'utf8');
  } catch {}
}

export function extractIcon(apkPath, { outDir = ICON_DIR, packageName = null } = {}) {
  let cacheKey = null;
  if (outDir === ICON_DIR) {
    try {
      const st = fs.statSync(apkPath);
      cacheKey = `${path.resolve(apkPath)}|${st.size}|${Math.round(st.mtimeMs)}|${packageName || ''}`;
      const cached = readIconCache(cacheKey);
      if (cached) return cached;
    } catch {}
  }
  const apk = openApk(apkPath);
  const manifest = parseAXML(readEntry(apk, 'AndroidManifest.xml'));
  const pkg = packageName || manifest.package || path.basename(apkPath, '.apk');
  const arscEntry = apk.entries.find((e) => e.name === 'resources.arsc');
  const arsc = arscEntry ? parseArsc(readEntry(apk, arscEntry.name)) : null;

  const appName = (arsc && arsc.stringOf(manifest.appLabel)) || pkg;
  const refs = [manifest.appIcon, manifest.appRoundIcon].filter(Boolean);
  const picked = arsc ? pickPng(apk, arsc, refs) : null;

  fs.mkdirSync(outDir, { recursive: true });
  const stem = safeName(pkg, 'app');
  const pngPath = path.join(outDir, `${stem}.png`);
  const icoPath = path.join(outDir, `${stem}.ico`);

  if (!picked) {
    return { appName, pkg, pngPath: null, icoPath: null, entry: null, reason: '未找到可提取的 PNG 图标' };
  }
  const data = readEntry(apk, picked.entry);
  if (!data || data.length < 8 || data.readUInt32BE(0) !== 0x89504e47) {
    return { appName, pkg, pngPath: null, icoPath: null, entry: picked.entry, reason: '图标不是 PNG' };
  }
  fs.writeFileSync(pngPath, data);
  pngToIco(pngPath, icoPath);
  const result = {
    appName,
    pkg,
    pngPath,
    icoPath,
    entry: picked.entry,
    source: picked.source,
    pngBytes: data.length,
    icoBytes: fs.statSync(icoPath).size,
  };
  if (cacheKey) writeIconCache(cacheKey, result);
  return result;
}
