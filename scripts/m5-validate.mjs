#!/usr/bin/env node
/**
 * M5 验证：§12 三项待测（3D 帧率与 gfxstream 上限 / 大包 AOT 耗时与进度 / 设备指纹检测面）
 *
 * 用法：
 *   node scripts/m5-validate.mjs --3d samples/net.minetest.minetest_5180001.apk --activity net.minetest.minetest/.MainActivity
 *   node scripts/m5-validate.mjs --aot samples/space.celestia.mobilecelestia_727.apk
 *   node scripts/m5-validate.mjs --fingerprint [--serial=emulator-5557]
 *   node scripts/m5-validate.mjs --all [--json=docs/m5-report.json]
 *
 * 所有样本均取自 F-Droid 开源仓库；不依赖第三方闭源基准或游戏账号。
 */
import fs from 'node:fs';
import path from 'node:path';
import { toolStatus } from '../src/main/shell/toolpaths.mjs';
import { Adb } from '../src/main/adb/client.mjs';
import { RuntimeHost } from '../src/main/runtime/host.mjs';
import { inspectApk } from '../src/main/apk/inspector.mjs';

const TOOLS = toolStatus();
const adb = new Adb(TOOLS.adb);
const host = new RuntimeHost(adb);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const argv = process.argv.slice(2);
const arg = (name, def = null) => {
  const hit = argv.find((a) => a === `--${name}=` || a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : def;
};
const has = (name) => argv.includes(`--${name}`);
const report = { at: new Date().toISOString(), gpu: {}, fps3d: {}, aot: {}, fingerprint: {} };

// ------------------------------------------------------------------ GPU 后端
function readGpu(serial) {
  const sf = adb.shell('dumpsys SurfaceFlinger', { serial, timeout: 90000 }).stdout;
  const line = (sf.match(/^.*GLES:.*$/m) || [''])[0].trim();
  return {
    line,
    forwardedToNvidia: /NVIDIA|GeForce|RTX/i.test(line),
    translatorDisclosed: /Android Emulator OpenGL ES Translator/i.test(line),
    eglProp: adb.getprop('ro.hardware.egl', serial).trim(),
  };
}

// ------------------------------------------------------- 3D GLES 帧率采样
// gfxstream 的 EGL_emulation 每秒输出一次 app_time_stats（avg/min/max 帧耗时 + count 帧数）。
// 只统计目标应用 pid 的行，排除 system_server (528) 的合成器统计。
async function measure3d(apkPath, { serial, activity, seconds = 10, log = console.log }) {
  const info = inspectApk(apkPath);
  const pkg = info.package;
  if (!pkg) throw new Error(`无法从 ${apkPath} 解析包名`);
  const comp = activity || `${pkg}/${info.launcher}`;
  log(`[3d] 样本 ${path.basename(apkPath)} (${info.sizeMB} MB) → ${comp}`);
  const installed = adb.install(apkPath, serial);
  if (!/Success/i.test(installed.text)) throw new Error(`安装失败: ${installed.text}`);
  adb.shell('am force-stop ' + pkg, { serial });
  adb.shell('settings put secure immersive_mode_confirmations confirmed', { serial });
  adb.shell('settings put global deprecated_target_sdk_version_dialog_shown 1', { serial });
  adb.shell(`am start -n ${comp}`, { serial });
  await sleep(4000); // 等纹理/场景加载完，避开启动尖峰

  const pidLines = adb.shell('pidof ' + pkg, { serial }).stdout.trim().split(/\s+/);
  const pid = pidLines[0];
  adb.shell('logcat -c', { serial });
  const t0 = Date.now();
  await sleep(seconds * 1000);
  const elapsed = (Date.now() - t0) / 1000;
  const logs = adb.shell('logcat -d', { serial, timeout: 90000 }).stdout;
  const stats = [];
  const re = /^\d+-\d+\s+\d+:\d+:\d+\.\d+\s+(\d+)\s+(\d+)\s+D EGL_emulation:\s+app_time_stats:\s+avg=([\d.]+)ms min=([\d.]+)ms max=([\d.]+)ms count=(\d+)/;
  for (const line of logs.split(/\r?\n/)) {
    const m = re.exec(line);
    if (m && (!pid || m[1] === pid)) {
      stats.push({ tid: m[2], avgMs: +m[3], minMs: +m[4], maxMs: +m[5], count: +m[6] });
    }
  }
  // 取最近 2/3 的样本，剔除刚进入场景的加载尖峰
  const steady = stats.slice(Math.floor(stats.length / 3));
  const totalFrames = steady.reduce((s, x) => s + x.count, 0);
  const avgFrameMs = steady.length
    ? steady.reduce((s, x) => s + x.avgMs * x.count, 0) / Math.max(1, totalFrames) : 0;
  const result = {
    package: pkg, sizeMB: info.sizeMB, abis: info.abis, durationSec: +elapsed.toFixed(1),
    samples: steady.length, frames: totalFrames,
    fps: steady.length ? +(totalFrames / (steady.length * 1.0)).toFixed(1) : 0,
    avgFrameMs: +avgFrameMs.toFixed(2),
    minAvgMs: steady.length ? Math.min(...steady.map((x) => x.avgMs)) : 0,
    maxAvgMs: steady.length ? Math.max(...steady.map((x) => x.avgMs)) : 0,
  };
  log(`[3d] 稳态 ${result.fps} fps · 平均帧耗时 ${result.avgFrameMs}ms (${result.samples} 次采样 / ${result.frames} 帧)`);
  return result;
}

// ------------------------------------------------- 大包安装 + AOT 耗时/进度
async function measureAot(apkPath, { serial, log = console.log }) {
  const info = inspectApk(apkPath);
  log(`[aot] 样本 ${path.basename(apkPath)} (${info.sizeMB} MB) → ${info.package}`);
  const t0 = Date.now();
  const installed = adb.install(apkPath, serial);
  if (!/Success/i.test(installed.text)) throw new Error(`安装失败: ${installed.text}`);
  const installSec = +((Date.now() - t0) / 1000).toFixed(2);
  log(`[aot] adb install: Success (${installSec}s)`);
  const aot = await adb.forceAot(info.package, serial, { onProgress: log });
  const result = {
    package: info.package, apkMB: info.sizeMB, installSec,
    aotWallSec: aot.elapsedSec, dex2oatMs: aot.dex2oatWallMs,
    dex2oatCpuMs: aot.dex2oatCpuMs, odexMB: aot.odexBytes ? +(aot.odexBytes / 1048576).toFixed(2) : null,
    status: aot.status, dexContainers: aot.dexContainers,
  };
  log(`[aot] 完成: ${result.aotWallSec}s · dex2oat ${result.dex2oatMs}ms · odex ${result.odexMB}MB · ${result.status}`);
  return result;
}

// ------------------------------------------------------------ 设备指纹审计
function auditFingerprint(serial, log = console.log) {
  const keys = [
    'ro.build.fingerprint', 'ro.build.display.id', 'ro.build.type', 'ro.build.tags',
    'ro.product.model', 'ro.product.manufacturer', 'ro.product.brand', 'ro.product.board',
    'ro.hardware', 'ro.hardware.egl', 'ro.hardware.vulkan', 'ro.kernel.qemu',
    'ro.product.cpu.abi', 'ro.product.cpu.abilist', 'ro.serialno', 'gsm.version.baseband',
    'ro.dalvik.vm.native.bridge', 'ro.ndk_translation.version',
  ];
  const props = {};
  for (const k of keys) props[k] = adb.getprop(k, serial).trim();
  const sensors = adb.shell('dumpsys sensorservice', { serial }).stdout.split(/\r?\n/)
    .filter((l) => /\|/.test(l)).map((l) => l.trim());
  const cpuinfo = adb.shell('head -8 /proc/cpuinfo', { serial }).stdout;
  const cpuModel = (cpuinfo.match(/model name\s*:\s*(.+)/) || [])[1]?.trim() || '';

  const flags = [
    { id: 'FP1', name: 'ro.kernel.qemu=1', hit: props['ro.kernel.qemu'] === '1', value: props['ro.kernel.qemu'] },
    { id: 'FP2', name: 'Build.HARDWARE=ranchu / BOARD=goldfish', hit: /ranchu|goldfish/i.test(props['ro.hardware'] + ' ' + props['ro.product.board']), value: props['ro.hardware'] + ' / ' + props['ro.product.board'] },
    { id: 'FP3', name: 'Build.FINGERPRINT 含 sdk/emu', hit: /sdk|emu|generic/i.test(props['ro.build.fingerprint']), value: props['ro.build.fingerprint'] },
    { id: 'FP4', name: 'Build.MODEL 含 SDK built for', hit: /SDK built for/i.test(props['ro.product.model']), value: props['ro.product.model'] },
    { id: 'FP5', name: 'Build.TAGS=test-keys / TYPE=userdebug', hit: /test-keys/i.test(props['ro.build.tags']) || props['ro.build.type'] !== 'user', value: `${props['ro.build.tags']} / ${props['ro.build.type']}` },
    { id: 'FP6', name: '序列号 EMULATOR*', hit: /^EMULATOR/i.test(props['ro.serialno']), value: props['ro.serialno'] },
    { id: 'FP7', name: '基带 1.0.0.0 / 空', hit: /^1\.0\.0\.0$|^$/.test(props['gsm.version.baseband']), value: props['gsm.version.baseband'] },
    { id: 'FP8', name: 'Goldfish 传感器', hit: sensors.some((s) => /Goldfish/i.test(s)), value: `${sensors.filter((s) => /Goldfish/i.test(s)).length} / ${sensors.length} 个` },
    { id: 'FP9', name: 'EGL=emulation + GLES Translator', hit: props['ro.hardware.egl'] === 'emulation', value: props['ro.hardware.egl'] },
    { id: 'FP10', name: '/proc/cpuinfo 暴露宿主 CPU 型号', hit: /Intel|AMD|GenuineIntel/i.test(cpuinfo), value: cpuModel },
    { id: 'FP11', name: 'libndk_translation ARM 转译桥', hit: /libndk_translation/.test(props['ro.dalvik.vm.native.bridge']), value: props['ro.dalvik.vm.native.bridge'] || '(空)' },
  ];
  log(`[fp] ${serial} · 命中 ${flags.filter((f) => f.hit).length}/${flags.length} 项典型模拟器检测信号`);
  for (const f of flags) log(`  ${f.hit ? '[!]' : '[ ]'} ${f.id} ${f.name} = ${f.value}`);
  return { serial, props, cpuModel, sensorCount: sensors.length, hits: flags.filter((f) => f.hit).map((f) => f.id), flags };
}

// ------------------------------------------------------------------------ main
async function main() {
  const serial = arg('serial') || host.serialOf(arg('runtime') || 'relay');
  await host.ensure(arg('runtime') || 'relay');
  report.gpu = readGpu(serial);
  console.log('[gpu]', report.gpu.line);

  if (has('fingerprint') || has('all')) report.fingerprint = auditFingerprint(serial);
  if (has('all')) {
    // 双运行时互斥，切换一次采样 relay-gapps 的 Play 镜像指纹后切回
    const other = arg('runtime') === 'relay-gapps' ? 'relay' : 'relay-gapps';
    const otherSerial = await host.ensure(other);
    report.fingerprintGapps = auditFingerprint(otherSerial);
    report.gpuGapps = readGpu(otherSerial);
    await host.ensure(arg('runtime') || 'relay');
  }
  if (has('3d') || has('all')) {
    const apk = has('3d') ? arg('3d') : 'samples/net.minetest.minetest_5180001.apk';
    report.fps3d = await measure3d(apk, { serial, activity: arg('activity') });
  }
  if (has('aot') || has('all')) {
    const apk = has('aot') ? arg('aot') : 'samples/space.celestia.mobilecelestia_727.apk';
    report.aot = await measureAot(apk, { serial });
  }
  const json = arg('json');
  if (json) {
    fs.mkdirSync(path.dirname(path.resolve(json)), { recursive: true });
    fs.writeFileSync(json, JSON.stringify(report, null, 2) + '\n');
    console.log('[report]', json);
  }
}

main().catch((err) => { console.error('\n[FAIL]', err.stack || err.message); process.exit(1); });
