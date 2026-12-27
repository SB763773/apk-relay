/**
 * 从清华 F-Droid 镜像抓取三个代表性 APK 样本
 * 选型逻辑：覆盖 native 依赖的三个极端，用来验证「什么应用能跑、什么应用跑不动」
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SAMPLES = process.argv[2] || 'D:\\2026-12-06-16-08-01\\samples';
const BASE = 'https://mirrors.tuna.tsinghua.edu.cn/fdroid/repo/';
const INDEX = join(SAMPLES, 'index-v1.json');

if (!existsSync(SAMPLES)) mkdirSync(SAMPLES, { recursive: true });

if (!existsSync(INDEX)) {
  console.log('[..] 下载仓库索引 index-v1.json');
  const r = await fetch(BASE + 'index-v1.json');
  if (!r.ok) throw new Error(`index ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  writeFileSync(INDEX, buf);
  console.log(`[ok] 索引 ${(buf.length / 1048576).toFixed(1)} MB`);
} else {
  console.log('[skip] 索引已存在');
}

const idx = JSON.parse(readFileSync(INDEX, 'utf8'));

const targets = [
  { pkg: 'org.fdroid.fdroid', label: 'A · 纯 Java 客户端（最理想场景）' },
  { pkg: 'org.schabi.newpipe', label: 'B · Kotlin 视频应用（信息流）' },
  { pkg: 'org.videolan.vlc', label: 'C · native 重型播放器（最差场景）' },
];

for (const t of targets) {
  const arr = idx.packages?.[t.pkg];
  if (!arr || !arr.length) {
    console.log(`[xx] ${t.pkg} 不在索引中`);
    continue;
  }
  const best = arr.reduce((a, b) => (b.versionCode > a.versionCode ? b : a));
  const name = best.apkName;
  const dest = join(SAMPLES, name);
  if (existsSync(dest)) {
    console.log(`[skip] ${name}  (${(statSync(dest).size / 1048576).toFixed(1)} MB)`);
    continue;
  }
  console.log(`[..] ${t.label} -> ${name}`);
  const r = await fetch(BASE + name);
  if (!r.ok) {
    console.log(`[xx] 下载失败 ${r.status}`);
    continue;
  }
  const buf = Buffer.from(await r.arrayBuffer());
  writeFileSync(dest, buf);
  console.log(`[ok] ${name}  ${(buf.length / 1048576).toFixed(1)} MB  (v${best.versionName})`);
}

console.log('\n目录：' + SAMPLES);
