#!/usr/bin/env node
// apk-relay M4 one-shot installer / dependency provisioner (zero third-party deps).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { LOCAL_DIR, ensureDirs, readJson, writeJson } from '../shell/paths.mjs';
import { CODE_ROOT, resolveSdkRoot, VENDOR_DIR } from '../shell/toolpaths.mjs';
import { MANIFEST, downloadFile, extractZip, finalizeLayout } from './fetch.mjs';

const DEFAULT_STEPS = ['jdk', 'cmdlineTools', 'sdk', 'avds', 'scrcpy', 'electron', 'app', 'settings', 'shell', 'daemon'];
const ALL_STEPS = ['accel', ...DEFAULT_STEPS, 'node'];

function parseArgs(argv) {
  const opts = {
    steps: null, status: false, dryRun: false, applySettings: false,
    noShellReg: false, noDaemon: false, json: false,
    sdkDir: resolveSdkRoot(),
    vendorDir: VENDOR_DIR,
    installDir: LOCAL_DIR,
    downloadDir: path.join(LOCAL_DIR, 'downloads'),
  };
  for (const a of argv) {
    if (a === '--status') opts.status = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--apply-settings') opts.applySettings = true;
    else if (a === '--no-shell-reg') opts.noShellReg = true;
    else if (a === '--no-daemon') opts.noDaemon = true;
    else if (a === '--json') opts.json = true;
    else if (a.startsWith('--only=')) opts.steps = a.split('=')[1].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a.startsWith('--sdk-dir=')) opts.sdkDir = path.resolve(a.split('=')[1]);
    else if (a.startsWith('--vendor-dir=')) opts.vendorDir = path.resolve(a.split('=')[1]);
    else if (a.startsWith('--install-dir=')) opts.installDir = path.resolve(a.split('=')[1]);
    else if (a.startsWith('--download-dir=')) opts.downloadDir = path.resolve(a.split('=')[1]);
    else if (a === '-h' || a === '--help') opts.help = true;
  }
  return opts;
}

const HELP = `
apk-relay M4 — 干净机器一键部署 / 依赖自举

用法:
  node src/main/provisioner/setup.mjs [选项]

模式:
  --status                 只检查依赖状态，不下载不改动
  --dry-run                输出安装计划，不执行
  --only=a,b,c             只执行指定步骤 (${ALL_STEPS.join(',')})
  --json                   以 JSON 输出状态/结果

路径覆盖:
  --sdk-dir=PATH           Android SDK 目录 (默认 %LOCALAPPDATA%\\apk-relay\\android-sdk)
  --vendor-dir=PATH        Electron / scrcpy / Node 目录 (默认 %LOCALAPPDATA%\\apk-relay\\vendor)
  --install-dir=PATH       应用代码安装父目录 (默认 %LOCALAPPDATA%\\apk-relay)
  --download-dir=PATH      压缩包缓存目录 (默认 %LOCALAPPDATA%\\apk-relay\\downloads)

开关:
  --apply-settings         写入 settings.json paths 覆盖
  --no-shell-reg           不注册 .apk 关联与快捷方式
  --no-daemon              不启动后台守护
  -h, --help               显示帮助

示例:
  node src/main/provisioner/setup.mjs --status
  node src/main/provisioner/setup.mjs
  node src/main/provisioner/setup.mjs --only=scrcpy,electron --vendor-dir=D:\\test\\vendor
`;

function targetOf(key, ctx) {
  switch (key) {
    case 'node': return path.join(ctx.vendorDir, 'node', 'node-v22.14.0-win-x64', 'node.exe');
    case 'jdk': return path.join(ctx.sdkDir, 'jdk', 'bin', 'java.exe');
    case 'cmdlineTools': return path.join(ctx.sdkDir, 'cmdline-tools', 'latest', 'bin', 'sdkmanager.bat');
    case 'scrcpy': return path.join(ctx.vendorDir, 'scrcpy', 'scrcpy-win64-v5.2', 'scrcpy.exe');
    case 'electron': return path.join(ctx.vendorDir, 'electron', 'electron.exe');
    default: return null;
  }
}

function stageParentOf(key, ctx) {
  switch (key) {
    case 'electron': return ctx.vendorDir;
    case 'scrcpy': return path.join(ctx.vendorDir, 'scrcpy');
    case 'node': return path.join(ctx.vendorDir, 'node');
    case 'jdk':
    case 'cmdlineTools': return ctx.sdkDir;
    default: return ctx.vendorDir;
  }
}

function sdkPackagesInstalled(ctx) {
  const missing = MANIFEST.sdkPackages.filter((pkg) => {
    const rel = pkg.replace(/;/g, path.sep);
    return !fs.existsSync(path.join(ctx.sdkDir, rel));
  });
  return missing;
}

function avdNames(ctx) {
  const emulator = path.join(ctx.sdkDir, 'emulator', 'emulator.exe');
  if (!fs.existsSync(emulator)) return [];
  // emulator.exe works reliably under Node spawnSync; avdmanager.bat does not on Windows.
  const r = spawnSync(emulator, ['-list-avds'], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  return (r.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function accelCheck(ctx) {
  const emulator = path.join(ctx.sdkDir, 'emulator', 'emulator.exe');
  if (!fs.existsSync(emulator)) return { ok: false, mode: null, text: 'emulator 未安装' };
  const r = spawnSync(emulator, ['-accel-check'], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  const text = ((r.stdout || '') + (r.stderr || '')).trim();
  const mode = /AEHD/.test(text) ? 'AEHD' : /WHPX/.test(text) ? 'WHPX' : null;
  return { ok: r.status === 0 && Boolean(mode), mode, text: text.split(/\r?\n/).slice(0, 3).join(' | ') };
}

export function statusReport(ctx) {
  const deps = {};
  for (const key of Object.keys(MANIFEST.downloads)) {
    const p = targetOf(key, ctx);
    deps[key] = { ok: fs.existsSync(p), path: p };
  }
  const missingPackages = sdkPackagesInstalled(ctx);
  const existingAvds = avdNames(ctx);
  const missingAvds = MANIFEST.avds.filter((a) => !existingAvds.includes(a.name)).map((a) => a.name);
  const appMain = path.join(ctx.installDir, 'app', 'main', 'cli.mjs');
  return {
    versions: MANIFEST.versions,
    accel: accelCheck(ctx),
    deps,
    sdkPackages: { ok: missingPackages.length === 0, missing: missingPackages },
    avds: { ok: missingAvds.length === 0, existing: existingAvds, missing: missingAvds },
    installedApp: { ok: fs.existsSync(appMain), path: appMain },
    settings: readJson(path.join(LOCAL_DIR, 'settings.json'), {}),
  };
}

async function ensureArchive(key, ctx) {
  const target = targetOf(key, ctx);
  if (fs.existsSync(target)) {
    ctx.log(`  [${key}] 已就位: ${target}`);
    return target;
  }
  const entry = MANIFEST.downloads[key];
  const zip = await downloadFile(entry, { destDir: ctx.downloadDir, label: key, onLog: ctx.log });
  const parent = stageParentOf(key, ctx);
  const staging = extractZip(zip, parent);
  finalizeLayout(entry.layout, staging, ctx);
  fs.rmSync(staging, { recursive: true, force: true });
  if (!fs.existsSync(target)) throw new Error(`${key} 解压后未找到预期文件: ${target}`);
  ctx.log(`  [${key}] 安装完成: ${target}`);
  return target;
}

function psQuote(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

export function runTool(bin, args, ctx, { input = '', timeout = 600000 } = {}) {
  const env = {
    ...process.env,
    JAVA_HOME: path.join(ctx.sdkDir, 'jdk'),
    ANDROID_HOME: ctx.sdkDir,
    ANDROID_SDK_ROOT: ctx.sdkDir,
  };
  const lines = input ? input.replace(/\r?\n$/, '').split(/\r?\n/) : [];
  const prefix = lines.length ? `@(${lines.map(psQuote).join(',')}) | ` : '';
  const cmd = `${prefix}& ${psQuote(bin)} ${args.map(psQuote).join(' ')}`;
  const encoded = Buffer.from(cmd, 'utf16le').toString('base64');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    encoding: 'utf8', windowsHide: true, timeout, env,
  });
  if (r.status !== 0) {
    throw new Error(`${path.basename(bin)} ${args.join(' ')} 失败 (${r.status}): ${(r.stderr || r.stdout || '').trim().slice(-600)}`);
  }
  return (r.stdout || '').trim();
}

function ensureSdkPackages(ctx) {
  const manager = path.join(ctx.sdkDir, 'cmdline-tools', 'latest', 'bin', 'sdkmanager.bat');
  if (!fs.existsSync(manager)) throw new Error('cmdline-tools 未安装，请先执行 --only=cmdlineTools');
  ctx.log('  [sdk] 接受许可证...');
  try { runTool(manager, ['--licenses'], ctx, { input: 'y\n'.repeat(40), timeout: 120000 }); }
  catch (e) { ctx.log(`  [sdk] 许可证步骤跳过: ${e.message.split('\n')[0]}`); }
  const missing = sdkPackagesInstalled(ctx);
  if (!missing.length) { ctx.log('  [sdk] 全部包已安装'); return; }
  ctx.log(`  [sdk] 安装 ${missing.length} 个包: ${missing.join(', ')}`);
  runTool(manager, missing, ctx, { timeout: 1800000 });
}

function ensureAvds(ctx) {
  const manager = path.join(ctx.sdkDir, 'cmdline-tools', 'latest', 'bin', 'avdmanager.bat');
  const existing = avdNames(ctx);
  for (const avd of MANIFEST.avds) {
    if (existing.includes(avd.name)) { ctx.log(`  [avd] 已存在: ${avd.name}`); continue; }
    ctx.log(`  [avd] 创建 ${avd.name} (${avd.package})...`);
    runTool(manager, [
      'create', 'avd', '--name', avd.name, '--package', avd.package,
      '--device', avd.device, '--force',
    ], ctx, { input: '\n', timeout: 120000 });
  }
}

function installApp(ctx) {
  const target = path.join(ctx.installDir, 'app');
  if (path.resolve(CODE_ROOT) === path.resolve(target)) {
    ctx.log(`  [app] 已是安装目录: ${target}`);
    return target;
  }
  fs.mkdirSync(ctx.installDir, { recursive: true });
  fs.rmSync(target, { recursive: true, force: true });
  fs.cpSync(CODE_ROOT, target, { recursive: true });
  ctx.log(`  [app] 已复制到 ${target}`);
  return target;
}

function applySettings(ctx) {
  const settings = readJson(path.join(LOCAL_DIR, 'settings.json'), {});
  settings.paths = {
    ...(settings.paths || {}),
    sdkRoot: ctx.sdkDir,
    scrcpyBin: targetOf('scrcpy', ctx),
    electronExe: targetOf('electron', ctx),
  };
  if (fs.existsSync(targetOf('node', ctx))) settings.paths.nodeExe = targetOf('node', ctx);
  writeJson(path.join(LOCAL_DIR, 'settings.json'), settings);
  ctx.log('  [settings] 已写入工具路径覆盖');
}

async function registerShell(ctx) {
  const appDir = path.join(ctx.installDir, 'app', 'main', 'shell');
  const [{ ensureBrandIcon }, { registerAssoc }, { registerAppShortcut }] = await Promise.all([
    import(pathToFileURL(path.join(appDir, 'brand-icon.mjs')).href),
    import(pathToFileURL(path.join(appDir, 'assoc.mjs')).href),
    import(pathToFileURL(path.join(appDir, 'shortcuts.mjs')).href),
  ]);
  const ico = ensureBrandIcon();
  const lnks = registerAppShortcut({ icoPath: ico });
  const assoc = registerAssoc({ icoPath: ico });
  ctx.log(`  [shell] 快捷方式 ${lnks.length} 个 / ${JSON.stringify(assoc)}`);
  return { lnks, assoc };
}

function startDaemon(ctx) {
  const cli = path.join(ctx.installDir, 'app', 'main', 'cli.mjs');
  const r = spawnSync(process.execPath, [cli, '--reaper-start'], {
    encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
  if (r.status !== 0) throw new Error(`守护启动失败: ${r.stderr || r.stdout}`);
  ctx.log(`  [daemon] ${(r.stdout || '').trim()}`);
}

export async function runSetup(argv = []) {
  const opts = parseArgs(argv);
  if (opts.help) { console.log(HELP); return { ok: true }; }
  const ctx = {
    ...opts,
    log: opts.json ? () => {} : console.log,
  };
  ensureDirs();
  fs.mkdirSync(ctx.downloadDir, { recursive: true });

  if (opts.status) {
    const report = statusReport(ctx);
    if (opts.json) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`apk-relay 依赖状态  (SDK=${ctx.sdkDir})`);
      console.log(`  加速: ${report.accel.ok ? `${report.accel.mode} 可用` : report.accel.text}`);
      for (const [k, v] of Object.entries(report.deps)) console.log(`  ${k.padEnd(13)} ${v.ok ? 'OK  ' : '缺失'} ${v.path}`);
      console.log(`  sdkPackages  ${report.sdkPackages.ok ? 'OK' : '缺失: ' + report.sdkPackages.missing.join(', ')}`);
      console.log(`  avds         ${report.avds.ok ? 'OK (' + report.avds.existing.join(', ') + ')' : '缺失: ' + report.avds.missing.join(', ')}`);
      console.log(`  installedApp ${report.installedApp.ok ? 'OK' : '缺失'} ${report.installedApp.path}`);
    }
    return { ok: true, report };
  }

  // Node is only installed when the host has no usable Node 22+ (install.ps1 bootstrap).
  const steps = opts.steps || DEFAULT_STEPS;
  if (opts.dryRun) {
    const report = statusReport(ctx);
    console.log('安装计划:');
    console.log(`  目标 SDK: ${ctx.sdkDir}  |  vendor: ${ctx.vendorDir}  |  app: ${ctx.installDir}`);
    console.log(`  加速检测: ${report.accel.ok ? `${report.accel.mode} OK` : report.accel.text}`);
    for (const s of steps) {
      const missing = s === 'sdk' ? report.sdkPackages.missing
        : s === 'avds' ? report.avds.missing
        : (s === 'settings' ? [] : report.deps[s]?.ok ? [] : [s]);
      console.log(`  - ${s.padEnd(13)} ${Array.isArray(missing) && missing.length ? '待安装: ' + missing.join(', ') : '已完成或无需操作'}`);
    }
    return { ok: true, report };
  }

  const results = {};
  ctx.log(`[setup] 开始安装 apk-relay (${MANIFEST.versions.electron} / scrcpy ${MANIFEST.versions.scrcpy} / API ${MANIFEST.versions.androidApi})`);
  for (const step of steps) {
    if (!ALL_STEPS.includes(step)) throw new Error(`未知步骤: ${step}`);
    ctx.log(`[setup] ▸ ${step}`);
    if (step === 'accel') results.accel = accelCheck(ctx);
    else if (step === 'node' || ['jdk', 'cmdlineTools', 'scrcpy', 'electron'].includes(step)) results[step] = await ensureArchive(step, ctx);
    else if (step === 'sdk') ensureSdkPackages(ctx);
    else if (step === 'avds') ensureAvds(ctx);
    else if (step === 'app') results.app = installApp(ctx);
    else if (step === 'settings') {
      if (opts.applySettings || (path.resolve(ctx.installDir) === LOCAL_DIR && !opts.noShellReg)) applySettings(ctx);
      else ctx.log('  [settings] 隔离安装，跳过全局 settings.json 覆盖');
    } else if (step === 'shell') {
      if (!opts.noShellReg) results.shell = await registerShell(ctx);
      else ctx.log('  [shell] --no-shell-reg，跳过');
    } else if (step === 'daemon') {
      if (!opts.noDaemon) startDaemon(ctx);
      else ctx.log('  [daemon] --no-daemon，跳过');
    }
  }
  const report = statusReport(ctx);
  ctx.log('[setup] 完成');
  return { ok: true, results, report };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  runSetup(process.argv.slice(2)).catch((err) => {
    console.error('\n[FAIL]', err.stack || err.message);
    process.exit(1);
  });
}
