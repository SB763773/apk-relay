#!/usr/bin/env node
/**
 * M0 基准：验证两件事
 *   1) gfxstream 是否真的把 GLES 转到了宿主 GPU（不是 SwiftShader 软件渲染）
 *   2) Android 侧能不能开出第二个 display（决定「一个 APK 一个窗口」能不能成立）
 *
 * 用法（由 m0-probe.ps1 调用，也可单独跑）：
 *   node m0-bench.mjs --adb D:\android-sdk\platform-tools\adb.exe --serial emulator-5554
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const opt = {};
for (let i = 0; i < argv.length; i += 2) {
  const k = argv[i].replace(/^--/, '');
  opt[k] = argv[i + 1];
}
const ADB = opt.adb;
const SERIAL = opt.serial || 'emulator-5554';
const OUT = opt.out || 'M0-REPORT.json';
const ACCEL = opt.accel || 'unknown';
const SCROLL_SEC = Number(opt.seconds || 8);

if (!ADB) {
  console.error('[XX] 缺少 --adb 参数');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function adb(args, timeout = 60000) {
  return execFileSync(ADB, ['-s', SERIAL, ...args], {
    encoding: 'utf8',
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  });
}
function adbSafe(args, timeout) {
  try {
    return adb(args, timeout) || '';
  } catch (e) {
    const out = (e.stdout || '').toString();
    const err = (e.stderr || '').toString();
    return out + err;
  }
}

const R = { meta: {}, gpu: {}, fps: {}, display: {}, verdict: {} };
const log = (s) => console.log(s);

log('');
log('+--------------------------------------------------------------+');
log('|  M0 benchmark: gfxstream + multi-display                      |');
log('+--------------------------------------------------------------+');

// ---------------------------------------------------------------- 设备信息
log('');
log('-- device ------------------------------------------------------');
const get = (k) => adbSafe(['shell', 'getprop', k]).trim();
R.meta.android = get('ro.build.version.release');
R.meta.sdk = get('ro.build.version.sdk');
R.meta.abi = get('ro.product.cpu.abi');
R.meta.abiList = get('ro.product.cpu.abilist');
R.meta.model = get('ro.product.model');
R.meta.hardware = get('ro.hardware');
R.meta.accel = ACCEL;

log(`  Android ${R.meta.android} (API ${R.meta.sdk})  |  ${R.meta.model}`);
log(`  ABI  ${R.meta.abi}   abilist: ${R.meta.abiList}`);
log(`  CPU 加速  ${ACCEL}`);

// --------------------------------------------------------------- GPU 后端
log('');
log('-- gpu backend (the decisive one) ------------------------------');
const sf = adbSafe(['shell', 'dumpsys', 'SurfaceFlinger'], 90000);
const glesLine = (sf.match(/^.*GLES:.*$/m) || [''])[0].trim();
R.gpu.rendererLine = glesLine || '(not found)';
R.gpu.eglProp = get('ro.hardware.egl');
R.gpu.vulkanProp = get('ro.hardware.vulkan');

const software = /swiftshader/i.test(glesLine);
const forwarded =
  /Android Emulator OpenGL ES Translator/i.test(glesLine) ||
  /NVIDIA|GeForce|RTX|ANGLE|Adreno|Mali|Intel/i.test(glesLine);
R.gpu.backend = software ? 'software' : forwarded ? 'host-forwarded' : 'unknown';

log(`  ro.hardware.egl = ${R.gpu.eglProp || '(empty)'}`);
log(`  GLES 行  ${R.gpu.rendererLine || '(未取到)'}`);
if (R.gpu.backend === 'software') {
  log('  [XX] 命中 SwiftShader —— 走的是软件渲染，宿主 GPU 没接上');
} else if (R.gpu.backend === 'host-forwarded') {
  log('  [OK] 已转发到宿主 GPU');
} else {
  log('  [!!] 无法判定，看上面的 GLES 原文');
}

// ------------------------------------------------------------- 2D 帧率
log('');
log('-- 2d frame rate (settings scrolling) --------------------------');

adbSafe(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP']);
adbSafe(['shell', 'wm', 'dismiss-keyguard']);
adbSafe(['shell', 'input', 'keyevent', '82']);
await sleep(1500);
const startOut = adbSafe(['shell', 'am', 'start', '-W', '-n', 'com.android.settings/.Settings'], 45000);
R.fps.activityStarted = !/Error|Exception/i.test(startOut);
log(`  settings 启动: ${R.fps.activityStarted ? 'ok' : 'failed'}`);

if (R.fps.activityStarted) {
  await sleep(2000);
  adbSafe(['shell', 'dumpsys', 'gfxinfo', 'com.android.settings', 'reset']);
  await sleep(500);
  // Drive the UI from INSIDE the device.
  // Looping `adb shell input` measures adb's process spawn cost (~200-400 ms
  // per call), not the device: a static screen emits no new frames, so the
  // result reads as ~4 fps while p50 shows 18 ms. This was a real false
  // negative during M0 - do not go back to per-call input injection.
  const events = Math.max(200, SCROLL_SEC * 40);
  const t0 = Date.now();
  // monkey prints its whole arg parser trace to stdout; drop it on the device
  // side so it does not pollute the benchmark output.
  adbSafe(['shell',
    `monkey -p com.android.settings --throttle 8 --pct-syskeys 0 --pct-appswitch 0 ${events} > /dev/null 2>&1; echo mdone`], 180000);
  const elapsed = (Date.now() - t0) / 1000;
  const gfx = adbSafe(['shell', 'dumpsys', 'gfxinfo', 'com.android.settings'], 60000);

  const num = (re) => {
    const m = gfx.match(re);
    return m ? Number(m[1]) : 0;
  };
  R.fps.frames = num(/Total frames rendered:\s*(\d+)/);
  R.fps.jankyFrames = num(/Janky frames:\s*(\d+)/);
  const jankPctMatch = gfx.match(/Janky frames:\s*\d+\s*\(([\d.]+)%\)/);
  R.fps.jankPct = jankPctMatch ? Number(jankPctMatch[1]) : 0;
  R.fps.p50 = num(/50th percentile:\s*(\d+)ms/);
  R.fps.p90 = num(/90th percentile:\s*(\d+)ms/);
  R.fps.p99 = num(/99th percentile:\s*(\d+)ms/);
  R.fps.missedVsync = num(/Number Missed Vsync:\s*(\d+)/);
  R.fps.durationSec = Number(elapsed.toFixed(1));
  R.fps.fps = R.fps.frames > 0 ? Number((R.fps.frames / elapsed).toFixed(1)) : 0;

  if (R.fps.frames === 0) {
    log('  [!!] 没采到帧（可能设置界面没在前台，或该版本无 gfxinfo 数据）');
  } else {
    log(`  实测 ${R.fps.fps} fps  |  jank ${R.fps.jankPct}%  |  p50 ${R.fps.p50}ms  p90 ${R.fps.p90}ms  p99 ${R.fps.p99}ms`);
    log(`  采样 ${R.fps.durationSec}s / ${R.fps.frames} 帧 / missed vsync ${R.fps.missedVsync}`);
    if (ACCEL.toLowerCase().includes('tcg') || ACCEL.toLowerCase().includes('software')) {
      log('  [!!] 当前是软件 CPU 加速，这个数字不代表真实性能，仅证明渲染链路是通的');
    }
  }
}

// ---------------------------------------------------------- 多 display
log('');
log('-- multi-display ----------------------------------------------');

const countDisplays = () => {
  const d = adbSafe(['shell', 'dumpsys', 'display'], 60000);
  return (d.match(/DisplayDeviceInfo\{/g) || []).length;
};

// Launching an Activity into a secondary display requires root on Android 14:
// shell uid 2000 gets SecurityException: launchDisplayId=1. Play images are
// user builds (adbd cannot run as root), so multi-display only works on the
// userdebug AOSP image. Detect it instead of assuming.
const rootOut = adbSafe(['root'], 20000);
await sleep(3000);
adbSafe(['wait-for-device'], 30000);
const isRoot = /uid=0/.test(adbSafe(['shell', 'id'], 15000));
R.display.root = isRoot;
if (!isRoot) {
  const why = rootOut.trim().split('\n').filter(Boolean)[0] || 'unknown';
  log(`  [!!] 无 root —— ${why}`);
  log('       影响：无法向第二块屏启动 Activity（仅 x86 AOSP 运行时支持多窗口）');
}

const before = countDisplays();
R.display.before = before;

adbSafe(['shell', 'settings', 'put', 'global', 'overlay_display_devices', '1280x720/320']);
await sleep(4000);

const after = countDisplays();
R.display.after = after;
R.display.created = after > before;

let launchOk = false;
let launchMsg = '';
if (R.display.created && isRoot) {
  const r = adbSafe(['shell', 'am', 'start', '--display', '1', '-n', 'com.android.settings/.Settings'], 45000);
  launchOk = /Starting:/.test(r) && !/Exception|Error/i.test(r);
  launchMsg = r.trim().split('\n').slice(0, 4).join(' | ');
} else if (R.display.created) {
  launchMsg = '第二块屏已建出，但无 root 无法向其启动 Activity';
} else {
  launchMsg = 'display 1 未出现，跳过启动测试';
}
R.display.launchOnSecondary = launchOk;
R.display.launchMsg = launchMsg;

adbSafe(['shell', 'settings', 'put', 'global', 'overlay_display_devices', 'null']);

log(`  display 数量  ${before} -> ${after}`);
if (R.display.created) {
  log(`  [OK] 成功开出第二个 display`);
  log(`  display 1 启动应用: ${launchOk ? 'ok' : 'failed'}  ${launchOk ? '' : launchMsg}`);
} else {
  log(`  [XX] 没能开出第二个 display（overlay_display_devices 被拒或该镜像不支持）`);
  log('       影响：多窗口要退回「单窗口 + 切换应用」方案');
}

// ------------------------------------------------------------- 判定
log('');
log('-- verdict -----------------------------------------------------');
const gpuOk = R.gpu.backend === 'host-forwarded';
const dispOk = R.display.created && R.display.launchOnSecondary;
const hwAccel = !/tcg|software/i.test(ACCEL);

if (gpuOk && dispOk) {
  R.verdict.level = 'GREEN';
  R.verdict.text = 'GPU 转发与多显示均成立，可以按设计文档建项目';
} else if (gpuOk && !dispOk) {
  R.verdict.level = 'AMBER';
  R.verdict.text = 'GPU 可用，但多显示不可用；多窗口方案需改为单窗口切换';
} else if (!gpuOk) {
  R.verdict.level = 'RED';
  R.verdict.text = 'GPU 未转发（软件渲染），先排查 -gpu host / 驱动 / ANGLE';
} else {
  R.verdict.level = 'UNKNOWN';
  R.verdict.text = '数据不足';
}
R.verdict.hardwareAccel = hwAccel;
R.verdict.generatedAt = new Date().toISOString();

log(`  [${R.verdict.level}] ${R.verdict.text}`);
if (!hwAccel) {
  log('  [!!] 本次为软件 CPU 加速，只证明链路通；性能数字需在 AEHD 下重测');
}

writeFileSync(OUT, JSON.stringify(R, null, 2), 'utf8');
log('');
log(`  报告已写入 ${OUT}`);
