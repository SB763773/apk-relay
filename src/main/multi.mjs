// Multi-window parallel launcher (M3): one virtual display + one scrcpy window per APK.
import fs from 'node:fs';
import path from 'node:path';
import { inspectApk } from './apk/inspector.mjs';
import { prepareApk, openWindow } from './pipeline.mjs';
import { DisplayAllocator } from './display/manager.mjs';
import { waitForExit } from './scrcpy/launcher.mjs';
import { Adb } from './adb/client.mjs';
import { ADB_BIN, RUNTIMES } from './runtime/host.mjs';

export async function launchMany(apkPaths, opts = {}) {
  const {
    log = console.log,
    maxSize = 1280,
    runtime: forcedRuntime = null,
    shutdown = false,
    noShortcut = false,
    wait = true,
  } = opts;

  const resolved = apkPaths.map((p) => path.resolve(p));
  for (const p of resolved) {
    if (!fs.existsSync(p)) throw new Error(`APK 不存在: ${p}`);
  }
  const inspected = resolved.map((p) => ({ apkPath: p, info: inspectApk(p) }));

  const groups = new Map();
  for (const item of inspected) {
    const rt = forcedRuntime || item.info.runtime;
    if (!RUNTIMES[rt]) throw new Error(`未知运行时: ${rt}`);
    if (!groups.has(rt)) groups.set(rt, []);
    groups.get(rt).push(item);
  }
  if (groups.size > 1) {
    log(`[multi] 检测到 ${groups.size} 种运行时，将按运行时分组依次开启（同组窗口并行）`);
  }

  const windows = [];
  const serials = new Set();
  const allocator = new DisplayAllocator();
  const adb = new Adb(ADB_BIN);

  for (const [runtimeName, items] of groups) {
    const slotCount = Math.min(items.length, 4);
    log(`\n[multi] 运行时 ${runtimeName}：${items.length} 个应用，预分配 ${slotCount} 个 display`);
    for (const item of items) {
      const prepared = await prepareApk(item.apkPath, {
        log, runtime: runtimeName, autoDisplay: true, slotCount,
        allocator, noShortcut,
      });
      serials.add(prepared.serial);
      const opened = openWindow(prepared, { log, maxSize });
      windows.push({ ...prepared, ...opened, child: opened.child });
    }
  }

  log(`\n[multi] 已打开 ${windows.length} 个独立窗口`);
  if (!wait) return { windows, serials: [...serials] };

  await Promise.all(windows.map((w) => waitForExit(w.child, log)));
  log('[multi] 所有应用窗口已关闭');
  if (shutdown) {
    for (const serial of serials) adb.emuKill(serial);
    log('[runtime] 已关闭');
  } else {
    log(`[runtime] 保持常驻 (${[...serials].join(', ')})`);
  }
  return { windows, serials: [...serials] };
}
