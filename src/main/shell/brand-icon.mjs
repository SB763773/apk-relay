// Generate the apk-relay brand icon (.ico, 6 sizes) using .NET System.Drawing.
// Blue circle + white relay arrow; zero Node third-party dependencies.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const BRAND_ICON = path.join(os.homedir(), 'AppData', 'Local', 'apk-relay', 'icons', 'apk-relay.ico');

function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

export function ensureBrandIcon(outFile = BRAND_ICON, force = false) {
  if (!force && fs.existsSync(outFile)) return outFile;
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const script = `
Add-Type -AssemblyName System.Drawing
$sizes = @(16,32,48,64,128,256)
$blobs = New-Object System.Collections.Generic.List[byte[]]
$blue = [System.Drawing.Color]::FromArgb(255, 37, 99, 235)
$white = [System.Drawing.Color]::FromArgb(255, 255, 255, 255)
foreach ($s in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap($s, $s)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.ScaleTransform(($s / 100.0), ($s / 100.0))
  $g.FillEllipse((New-Object System.Drawing.SolidBrush($blue)), 2, 2, 96, 96)
  $pts = @(
    (New-Object System.Drawing.PointF(26, 31)),
    (New-Object System.Drawing.PointF(55, 31)),
    (New-Object System.Drawing.PointF(55, 18)),
    (New-Object System.Drawing.PointF(82, 50)),
    (New-Object System.Drawing.PointF(55, 82)),
    (New-Object System.Drawing.PointF(55, 69)),
    (New-Object System.Drawing.PointF(26, 69))
  )
  $g.FillPolygon((New-Object System.Drawing.SolidBrush($white)), $pts)
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  $blobs.Add($ms.ToArray())
  $ms.Dispose()
}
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
[System.IO.File]::WriteAllBytes(${psQuote(outFile)}, $ms.ToArray())
[System.IO.File]::WriteAllBytes(${psQuote(outFile)}.Replace('.ico', '.png'), $blobs[$n - 1])
$bw.Dispose(); $ms.Dispose()
Write-Output 'OK'
`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 60000,
  });
  if (!/OK/.test(r.stdout || '') || !fs.existsSync(outFile)) {
    throw new Error(`品牌图标生成失败: ${r.stderr || r.stdout || '(无输出)'}`);
  }
  return outFile;
}
