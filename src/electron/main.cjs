// apk-relay M3 Electron shell — single-instance launcher, multi-window lifecycle,
// file bridge and .apk command-line entry.
// CommonJS entry so Electron's built-in 'electron' module resolves correctly;
// shared ESM modules are loaded via dynamic import().
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const HERE = __dirname;
const RENDERER = path.join(HERE, 'renderer.html');
const PRELOAD = path.join(HERE, 'preload.cjs');
const DATA_DIR = path.join(process.env.APPDATA || path.join(require('node:os').homedir(), 'AppData', 'Roaming'), 'apk-relay');
const LOCAL_DIR = path.join(process.env.LOCALAPPDATA || path.join(require('node:os').homedir(), 'AppData', 'Local'), 'apk-relay');
const LOG_FILE = path.join(LOCAL_DIR, 'last-run.log');
const M3_SLOTS = 4;

let win = null;
let busy = false;
let modulesPromise = null;
const activeChildren = new Set();

function loadModules() {
  if (!modulesPromise) {
    modulesPromise = Promise.all([
      import('../main/pipeline.mjs'),
      import('../main/multi.mjs'),
      import('../main/shell/assoc.mjs'),
      import('../main/shell/shortcuts.mjs'),
      import('../main/apk/icon.mjs'),
      import('../main/shell/launcher.mjs'),
      import('../main/shell/brand-icon.mjs'),
      import('../main/shell/paths.mjs'),
      import('../main/shell/window-memory.mjs'),
      import('../main/display/manager.mjs'),
      import('../main/filebridge/sync.mjs'),
      import('../main/daemon/reaper.mjs'),
      import('../main/adb/client.mjs'),
      import('../main/runtime/host.mjs'),
    ]).then(([pipeline, multi, assoc, shortcuts, icon, launcher, brand, paths, winmem, display, bridge, reaper, adb, host]) => ({
      ...brand, ...pipeline, ...multi, ...assoc, ...shortcuts, ...icon, ...launcher,
      ...paths, ...winmem, ...display, ...bridge, ...reaper, ...adb, ...host,
    }));
  }
  return modulesPromise;
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}
function log(line) {
  const s = String(line);
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(LOG_FILE, s + '\n');
  } catch {}
  send('log', s);
}

function trackChild(child) {
  if (!child) return;
  activeChildren.add(child);
  child.on('exit', () => {
    activeChildren.delete(child);
    setTimeout(maybeQuit, 600);
  });
}

function maybeQuit() {
  if (busy || activeChildren.size > 0) return;
  if (win && !win.isDestroyed() && win.isVisible()) return;
  app.quit();
}

function createWindow(iconPath) {
  win = new BrowserWindow({
    width: 760,
    height: 620,
    minWidth: 560,
    minHeight: 420,
    icon: iconPath,
    title: 'apk-relay · APK 中转站',
    backgroundColor: '#f6f8fb',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, preload: PRELOAD },
  });
  win.loadFile(RENDERER);
  win.on('close', () => {
    if (activeChildren.size > 0) log(`[shell] 仍有 ${activeChildren.size} 个应用窗口运行，壳层转入后台`);
  });
}

async function openApk(apkPath) {
  if (busy) { send('log', '[busy] 已有 APK 正在处理，请稍候'); return { ok: false, reason: 'busy' }; }
  if (!apkPath || !fs.existsSync(apkPath)) {
    send('log', `[error] APK 不存在: ${apkPath}`);
    return { ok: false, reason: 'not-found' };
  }
  busy = true;
  send('busy', true);
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.writeFileSync(LOG_FILE, '');
    const { launchApkWindow } = await loadModules();
    const result = await launchApkWindow(apkPath, {
      log, autoDisplay: true, slotCount: M3_SLOTS,
    });
    trackChild(result.scrcpyChild);
    send('done', { ok: true, appName: result.info.package, title: result.title, displayId: result.displayId });
    // Hide the shell while app window(s) are up; exit automatically once all close.
    if (result.scrcpyChild) win?.hide();
    return { ok: true, displayId: result.displayId };
  } catch (err) {
    log(`[FAIL] ${err.stack || err.message}`);
    send('done', { ok: false, error: err.message || String(err) });
    return { ok: false, error: err.message };
  } finally {
    busy = false;
    send('busy', false);
  }
}

async function openMany(apkPaths) {
  if (busy || !apkPaths?.length) return { ok: false, reason: 'busy' };
  busy = true;
  send('busy', true);
  try {
    const { launchMany } = await loadModules();
    const { windows } = await launchMany(apkPaths, { log, wait: false });
    for (const w of windows) trackChild(w.child);
    send('done', { ok: true, count: windows.length });
    if (windows.length) win?.hide();
    return { ok: true, count: windows.length };
  } catch (err) {
    log(`[FAIL] ${err.stack || err.message}`);
    send('done', { ok: false, error: err.message || String(err) });
    return { ok: false, error: err.message };
  } finally {
    busy = false;
    send('busy', false);
  }
}

async function status() {
  const m = await loadModules();
  const adb = new m.Adb(m.ADB_BIN);
  const serial = adb.devices().find((d) => d.state === 'device' && /^emulator-\d+$/.test(d.serial))?.serial || null;
  const reaper = m.readJson(m.REAPER_FILE, {});
  const memory = m.readWindowMemory();
  const displays = serial ? m.displaySlotMap(adb, serial) : { slots: {} };
  return {
    assoc: m.currentAssoc() || '(未注册)',
    shortcuts: m.listShortcuts().length,
    logFile: LOG_FILE,
    bridgeDir: m.BRIDGE_DIR,
    dataDir: DATA_DIR,
    version: app.getVersion(),
    runtime: serial || '(未启动)',
    activeWindows: activeChildren.size,
    rememberedWindows: Object.keys(memory.apps || {}).length,
    displaySlots: Object.keys(displays.slots || {}).length,
    reaperAlive: reaper.pid ? String(reaper.pid) : '(未启动)',
    idleMinutes: (m.readJson(m.SETTINGS_FILE, {}) || {}).idleMinutes ?? 10,
    bridge: serial ? m.bridgeStatus(adb, serial) : { online: false },
  };
}

function apkFromArgv(argv) {
  return argv.slice(1).find((a) => a.toLowerCase().endsWith('.apk') && fs.existsSync(a));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_, argv) => {
    const apk = apkFromArgv(argv);
    if (apk) openApk(apk);
    else if (win && !win.isDestroyed()) { win.show(); win.focus(); }
  });

  app.whenReady().then(async () => {
    const { ensureBrandIcon } = await loadModules();
    createWindow(ensureBrandIcon());
    ipcMain.handle('open-apk', (_, p) => openApk(p));
    ipcMain.handle('open-many', (_, ps) => openMany(ps));
    ipcMain.handle('pick-apk', async (_, multi = false) => {
      const r = await dialog.showOpenDialog(win, {
        title: '选择 APK 文件', filters: [{ name: 'Android APK', extensions: ['apk'] }],
        properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
      });
      return r.canceled ? (multi ? [] : null) : (multi ? r.filePaths : r.filePaths[0]);
    });
    ipcMain.handle('register-assoc', async () => {
      const { registerAssoc, ensureBrandIcon } = await loadModules();
      return registerAssoc({ icoPath: ensureBrandIcon() });
    });
    ipcMain.handle('unregister-assoc', async () => {
      const { unregisterAssoc } = await loadModules();
      return unregisterAssoc();
    });
    ipcMain.handle('bridge-sync', async () => {
      const m = await loadModules();
      const adb = new m.Adb(m.ADB_BIN);
      const serial = adb.devices().find((d) => d.state === 'device' && /^emulator-\d+$/.test(d.serial))?.serial;
      if (!serial) return { error: '运行时未在线' };
      return m.syncBridge(adb, serial, { log });
    });
    ipcMain.handle('bridge-open', () => shell.openPath(LOCAL_DIR + '\\bridge'));
    ipcMain.handle('display-reset', async () => {
      const m = await loadModules();
      const adb = new m.Adb(m.ADB_BIN);
      const serial = adb.devices().find((d) => d.state === 'device' && /^emulator-\d+$/.test(d.serial))?.serial;
      if (!serial) return { error: '运行时未在线' };
      m.clearOverlays(adb, serial);
      new m.DisplayAllocator().reset(serial);
      log('[display] 已清理虚拟 display');
      return { ok: true };
    });
    ipcMain.handle('get-status', () => status());
    ipcMain.handle('open-log', () => shell.openPath(LOG_FILE));
    ipcMain.handle('quit', () => app.quit());

    const apkArg = apkFromArgv(process.argv);
    if (apkArg) openApk(apkArg);
  });

  app.on('window-all-closed', (e) => {
    if (activeChildren.size > 0) return;
    app.quit();
  });
}
