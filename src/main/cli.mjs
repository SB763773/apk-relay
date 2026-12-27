#!/usr/bin/env node
// apk-relay M2 CLI: one command from APK file to an interactive window.
// Usage: node src/main/cli.mjs <app.apk> [--no-scrcpy] [--no-shortcut] [--display-id=N] [--shutdown]

import path from 'node:path';
import { runApk } from './pipeline.mjs';

function parseArgs(argv) {
  const opts = { apk: null, noScrcpy: false, noShortcut: false, shutdown: false,
                 displayId: null, maxSize: 1280, runtime: null };
  for (const a of argv) {
    if (a === '--no-scrcpy') opts.noScrcpy = true;
    else if (a === '--no-shortcut') opts.noShortcut = true;
    else if (a === '--shutdown') opts.shutdown = true;
    else if (a.startsWith('--display-id=')) opts.displayId = Number(a.split('=')[1]);
    else if (a.startsWith('--max-size=')) opts.maxSize = Number(a.split('=')[1]);
    else if (a.startsWith('--runtime=')) opts.runtime = a.split('=')[1];
    else if (a === '--help' || a === '-h') opts.help = true;
    else if (!a.startsWith('-') && !opts.apk) opts.apk = a;
  }
  return opts;
}

const HELP = `
apk-relay M2 — 一条命令把 APK 变成独立窗口

用法:
  node src/main/cli.mjs <app.apk> [选项]

选项:
  --no-scrcpy          只安装并启动，不打开投屏窗口（用于验证链路）
  --no-shortcut        不生成图标与桌面快捷方式
  --display-id=N       投屏到指定 Android display id
  --max-size=N         scrcpy 最大边长，默认 1280
  --runtime=NAME       强制指定运行时（relay / relay-gapps），默认按 ABI 自动分派
  --shutdown           窗口关闭后同时关闭 Android 运行时（默认常驻以便秒启）
  -h, --help            显示帮助

示例:
  node src/main/cli.mjs samples/org.schabi.newpipe_1017.apk
`;

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.apk) { console.log(HELP); process.exit(opts.help ? 0 : 1); }
  await runApk(path.resolve(opts.apk), {
    noScrcpy: opts.noScrcpy,
    shortcut: !opts.noShortcut,
    shutdown: opts.shutdown,
    displayId: opts.displayId,
    maxSize: opts.maxSize,
    runtime: opts.runtime,
  });
}

main().catch((err) => {
  console.error('\n[FAIL]', err.message);
  process.exit(1);
});
