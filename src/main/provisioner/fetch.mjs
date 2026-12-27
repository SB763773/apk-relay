// Zero-dependency HTTP downloader with Range resume, checksum verification and ZIP extraction.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const MANIFEST = JSON.parse(
  fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'manifest.json'), 'utf8'),
);

export const DOWNLOAD_DIR = path.join(
  process.env.LOCALAPPDATA || path.join(process.env.HOME || '', 'AppData', 'Local'),
  'apk-relay', 'downloads',
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function request(url, { headers = {}, method = 'GET', timeout = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https:') ? https : http;
    const req = mod.request(url, { method, headers, timeout }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        resolve(request(next, { headers, method, timeout }));
        return;
      }
      resolve(res);
    });
    req.on('timeout', () => req.destroy(new Error(`请求超时: ${url}`)));
    req.on('error', reject);
    req.end();
  });
}

export function sha256File(file) {
  return hashFile(file, 'sha256');
}

export function hashFile(file, algo = 'sha256') {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash(algo);
    const stream = fs.createReadStream(file);
    stream.on('data', (d) => h.update(d));
    stream.on('end', () => resolve(h.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

async function fetchText(url) {
  const res = await request(url, { timeout: 20000 });
  if (res.statusCode !== 200) { res.resume(); throw new Error(`HTTP ${res.statusCode}: ${url}`); }
  let text = '';
  for await (const chunk of res) text += chunk;
  return text;
}

// Resolve sha256 from an upstream SHASUMS256.txt when the manifest pins a checksum URL.
export async function expectedHash(entry) {
  if (entry.sha256) return { algo: 'sha256', value: entry.sha256.toLowerCase() };
  if (entry.sha1) return { algo: 'sha1', value: entry.sha1.toLowerCase() };
  if (entry.sha256Url) {
    const name = path.basename(new URL(entry.url).pathname);
    const line = (await fetchText(entry.sha256Url)).split(/\r?\n/).find((l) => l.includes(name));
    if (line) return { algo: 'sha256', value: line.trim().split(/\s+/)[0].toLowerCase() };
  }
  return null;
}

function progressLine(label, done, total) {
  if (!total) return;
  const pct = Math.min(100, (done / total) * 100).toFixed(1);
  process.stdout.write(`\r  [${label}] ${pct}% (${(done / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB)`);
}

// Download with resume; validates both length and hash before returning.
export async function downloadFile(entry, { destDir = DOWNLOAD_DIR, label = 'download', onLog = console.log } = {}) {
  fs.mkdirSync(destDir, { recursive: true });
  const fileName = path.basename(new URL(entry.url).pathname);
  const dest = path.join(destDir, fileName);
  const part = `${dest}.part`;
  const hash = await expectedHash(entry);

  if (fs.existsSync(dest)) {
    const validHash = !hash || (await hashFile(dest, hash.algo)) === hash.value;
    const validSize = !entry.size || fs.statSync(dest).size === entry.size;
    if (validHash && validSize) {
      onLog(`  [${label}] 已缓存并校验通过: ${dest}`);
      return dest;
    }
    onLog(`  [${label}] 缓存校验失败，重新下载`);
    fs.unlinkSync(dest);
  }

  const urls = [entry.url, entry.fallbackUrl].filter(Boolean);
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    let start = fs.existsSync(part) ? fs.statSync(part).size : 0;
    const url = urls[(attempt - 1) % urls.length];
    try {
      const head = await request(url, { method: 'HEAD', timeout: 20000 });
      head.resume();
      const total = Number(head.headers['content-length']) || entry.size || 0;
      if (entry.size && total && total !== entry.size) {
        throw new Error(`远端大小 ${total} 与清单 ${entry.size} 不符`);
      }
      if (start >= total && total > 0) start = 0;
      const headers = start > 0 ? { Range: `bytes=${start}-` } : {};
      const res = await request(url, { headers, timeout: 60000 });
      if (res.statusCode === 416) { res.resume(); fs.unlinkSync(part); continue; }
      if (![200, 206].includes(res.statusCode)) {
        res.resume();
        throw new Error(`HTTP ${res.statusCode}: ${url}`);
      }
      const append = res.statusCode === 206 && start > 0;
      if (!append && start > 0) start = 0;
      const fd = fs.openSync(part, append ? 'a' : 'w');
      let done = append ? start : 0;
      let lastPrint = 0;
      for await (const chunk of res) {
        fs.writeSync(fd, chunk);
        done += chunk.length;
        if (done - lastPrint > 2 * 1048576) { progressLine(label, done, total); lastPrint = done; }
      }
      fs.closeSync(fd);
      if (total) progressLine(label, done, total);
      process.stdout.write('\n');

      if (entry.size && done !== entry.size) throw new Error(`下载不完整: ${done} != ${entry.size}`);
      if (hash) {
        const got = await hashFile(part, hash.algo);
        if (got !== hash.value) {
          fs.unlinkSync(part);
          throw new Error(`${hash.algo} 校验失败: ${got} != ${hash.value}`);
        }
      }
      fs.renameSync(part, dest);
      onLog(`  [${label}] 校验通过: ${dest}`);
      return dest;
    } catch (err) {
      lastErr = err;
      onLog(`  [${label}] 第 ${attempt} 次失败: ${err.message}`);
      if (attempt < 3) await sleep(1500);
    }
  }
  throw lastErr || new Error(`下载失败: ${label}`);
}

function psQuote(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

// Expand a ZIP with PowerShell Expand-Archive (built into Windows) to a staging folder.
export function extractZip(zipPath, destDir, { stagingName = '.stage' } = {}) {
  fs.mkdirSync(destDir, { recursive: true });
  const staging = path.join(destDir, stagingName);
  fs.rmSync(staging, { recursive: true, force: true });
  const cmd = `Expand-Archive -LiteralPath ${psQuote(zipPath)} -DestinationPath ${psQuote(staging)} -Force`;
  const encoded = Buffer.from(cmd, 'utf16le').toString('base64');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    encoding: 'utf8', windowsHide: true, timeout: 600000,
  });
  if (r.status !== 0) throw new Error(`解压失败: ${r.stderr || r.stdout || zipPath}`);
  return staging;
}

function singleDir(dir) {
  const items = fs.readdirSync(dir, { withFileTypes: true });
  return items.length === 1 && items[0].isDirectory() ? path.join(dir, items[0].name) : null;
}

function moveInto(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.rmSync(dest, { recursive: true, force: true });
  try { fs.renameSync(src, dest); }
  catch {
    fs.cpSync(src, dest, { recursive: true });
    fs.rmSync(src, { recursive: true, force: true });
  }
}

// Place extracted files into the layout expected by toolpaths.mjs.
export function finalizeLayout(layout, staging, { sdkDir, vendorDir }) {
  if (layout === 'electron') {
    moveInto(staging, path.join(vendorDir, 'electron'));
  } else if (layout === 'scrcpy') {
    const inner = singleDir(staging) || staging;
    moveInto(inner, path.join(vendorDir, 'scrcpy', 'scrcpy-win64-v5.2'));
  } else if (layout === 'node') {
    const inner = singleDir(staging) || staging;
    moveInto(inner, path.join(vendorDir, 'node', 'node-v22.14.0-win-x64'));
  } else if (layout === 'jdk') {
    const inner = singleDir(staging) || staging;
    moveInto(inner, path.join(sdkDir, 'jdk'));
  } else if (layout === 'cmdlineTools') {
    const inner = singleDir(staging) || staging;
    const latest = path.join(sdkDir, 'cmdline-tools', 'latest');
    moveInto(path.join(inner, 'bin'), path.join(latest, 'bin'));
    for (const f of fs.readdirSync(inner)) {
      if (f === 'bin') continue;
      fs.cpSync(path.join(inner, f), path.join(latest, f), { recursive: true });
    }
    fs.rmSync(staging, { recursive: true, force: true });
  } else {
    throw new Error(`未知布局: ${layout}`);
  }
}
