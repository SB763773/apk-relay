#!/usr/bin/env node
// apk-relay M1: one command from APK file to an interactive window.
// Usage: node src/main/cli.mjs <app.apk> [--no-scrcpy] [--display-id=N] [--shutdown]

import fs from 'node:fs';
import path from 'node:path';
import { inspectApk } from './apk/inspector.mjs';
import { Adb } from './adb/client.mjs';
import { RuntimeHost, ADB_BIN, SCRCPY, RUNTIMES } from './runtime/host.mjs';
import { launchScrcpy } from './scrcpy/launcher.mjs';

function parseArgs(argv) {
  const opts = { apk: null, noScrcpy: false, shutdown: false, displayId: null, maxSize: 1280, runtime: null };
  for (const a of argv) {
    if (a === '--no-scrcpy') opts.noScrcpy = true;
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
apk-relay M1 — 一条命令把 APK 变成独立窗口

用法:
  node src/main/cli.mjs <app.apk> [选项]

选项:
  --no-scrcpy          只安装并启动，不打开投屏窗口（用于验证链路）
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
  const apkPath = path.resolve(opts.apk);
  if (!fs.existsSync(apkPath)) throw new Error(`APK 不存在: ${apkPath}`);

  console.log('=== [1/5] 解析 APK ===');
  const info = inspectApk(apkPath);
  console.log(`  文件      : ${info.baseName} (${info.sizeMB} MB)`);
  console.log(`  包名      : ${info.package}  v${info.versionName ?? '?'}  (minSdk ${info.minSdk ?? '?'})`);
  console.log(`  启动入口  : ${info.launcher ?? '(未解析出)'}`);
  console.log(`  ABI       : ${info.abis.length ? info.abis.join(', ') : '(纯 Java/Kotlin)'}`);
  const runtimeName = opts.runtime || info.runtime;
  if (!RUNTIMES[runtimeName]) throw new Error(`未知运行时: ${runtimeName}`);
  console.log(`  分派档位  : ${info.tier} → ${RUNTIMES[runtimeName].label}${opts.runtime ? ' (手动指定)' : ''}`);
  console.log(`  说明      : ${info.reason}`);
  if (!info.package) throw new Error('无法解析包名，中止');

  console.log('\n=== [2/5] 准备运行时 ===');
  const adb = new Adb(ADB_BIN);
  const host = new RuntimeHost(adb);
  const serial = await host.ensure(runtimeName);

  console.log('\n=== [3/5] 安装 ===');
  const install = adb.install(apkPath, serial);
  if (!/Success/i.test(install.text)) {
    throw new Error(`安装失败:\n${install.text}`);
  }
  console.log('  adb install: Success');

  if (info.forceAot) {
    console.log('\n=== [3b/5] 强制 AOT 编译（arm64 必需） ===');
    const aot = adb.forceAot(info.package, serial);
    console.log(`  ${aot.text.split(/\r?\n/)[0] || '(无输出)'}`);
    if (!/Success/i.test(aot.text) && !/Compiled/i.test(aot.text)) {
      console.warn('  [warn] AOT 未明确成功，应用可能闪退');
    }
  }

  console.log('\n=== [4/5] 启动应用 ===');
  const candidates = [];
  const resolved = adb.resolveLauncher(info.package, serial);
  if (resolved && resolved.includes('/')) candidates.push(resolved.split(/\r?\n/).pop().trim());
  for (const l of info.allLaunchers) candidates.push(`${info.package}/${l}`);
  if (info.launcher) candidates.push(`${info.package}/${info.launcher}`);

  const displayArgs = opts.displayId !== null ? ['--display', String(opts.displayId)] : [];
  adb.shell(`am force-stop ${info.package}`, { serial });
  let started = null;
  const seen = new Set();
  for (const comp of candidates) {
    if (!comp || seen.has(comp)) continue;
    seen.add(comp);
    const r = adb.shell(`am start -W ${displayArgs.join(' ')} -n ${comp}`, { serial, timeout: 45000 });
    if (!/Error|Exception|not found/i.test(r.text)) { started = comp; break; }
  }
  if (!started) throw new Error(`所有启动入口均失败:\n${candidates.join('\n')}`);
  console.log(`  已启动: ${started}`);
  const focus = adb.shell('dumpsys window', { serial }).stdout.split(/\r?\n/)
    .find((l) => l.includes('mCurrentFocus'));
  if (focus) console.log(`  ${focus.trim()}`);

  if (opts.noScrcpy) {
    console.log('\n[--no-scrcpy] 跳过投屏窗口，完成。');
    return;
  }

  console.log('\n=== [5/5] 打开独立窗口 (scrcpy) ===');
  const title = `${info.package} — apk-relay`;
  const { child } = launchScrcpy({
    bin: SCRCPY, serial, title, maxSize: opts.maxSize, displayId: opts.displayId,
  });
  await new Promise((resolve) => {
    child.on('exit', (code) => resolve(code));
    child.on('error', (err) => { console.error('[scrcpy] 启动失败:', err.message); resolve(-1); });
  });

  if (opts.shutdown) {
    host.shutdown(serial);
    console.log('[runtime] 已关闭');
  } else {
    console.log(`[runtime] 保持常驻 (${serial})；关闭命令: ${ADB_BIN} -s ${serial} emu kill`);
  }
}

main().catch((err) => {
  console.error('\n[FAIL]', err.message);
  process.exit(1);
});
