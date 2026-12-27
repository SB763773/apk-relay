// apk-relay M2 Electron shell — launcher window + .apk command-line entry.
// CommonJS entry so Electron's built-in 'electron' module resolves correctly;
// shared M1/M2 ESM modules are loaded via dynamic import().
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const HERE = __dirname;
const RENDERER = path.join(HERE, 'renderer.html');
const PRELOAD = path.join(HERE, 'preload.cjs');
const DATA_DIR = path.join(os.homedir(), 'AppData', 'Roaming', 'apk-relay');
const LOG_FILE = path.join(os.homedir(), 'AppData', 'Local', 'apk-relay', 'last-run.log');

let win = null;
let busy = false;
let modulesPromise = null;

function loadModules() {
  if (!modulesPromise) {
    modulesPromise = Promise.all([
      import('../main/pipeline.mjs'),
      import('../main/shell/assoc.mjs'),
      import('../main/shell/shortcuts.mjs'),
      import('../main/apk/icon.mjs'),
      import('../main/shell/launcher.mjs'),
      import('../main/shell/brand-icon.mjs'),
    ]).then(([pipeline, assoc, shortcuts, icon, launcher, brand]) => ({
      ...brand,
      ...pipeline, ...assoc, ...shortcuts, ...icon, ...launcher,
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

function createWindow(iconPath) {
  win = new BrowserWindow({
    width: 720,
    height: 560,
    minWidth: 560,
    minHeight: 420,
    icon: iconPath,
    title: 'apk-relay · APK 中转站',
    backgroundColor: '#f6f8fb',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, preload: PRELOAD },
  });
  win.loadFile(RENDERER);
}

async function openApk(apkPath) {
  if (busy) { send('log', '[busy] 已有 APK 正在处理，请稍候'); return { ok: false, reason: 'busy' }; }
  if (!apkPath || !fs.existsSync(apkPath)) {
    send('log', `[error] APK 不存在: ${apkPath}`);
    return { ok: false, reason: 'not-found' };
  }
  busy = true;
  send('busy', true);
  let quitAfter = false;
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.writeFileSync(LOG_FILE, '');
    const { runApk } = await loadModules();
    const result = await runApk(apkPath, { log });
    send('done', { ok: true, appName: result.info.package, title: result.started });
    // Hide launcher while the scrcpy app window is up; exit the shell when it closes.
    // The Android runtime stays resident for fast subsequent launches.
    if (result.scrcpyChild) { win?.hide(); quitAfter = true; }
    return { ok: true };
  } catch (err) {
    log(`[FAIL] ${err.stack || err.message}`);
    send('done', { ok: false, error: err.message || String(err) });
    return { ok: false, error: err.message };
  } finally {
    busy = false;
    send('busy', false);
    if (quitAfter) app.quit();
  }
}

async function status() {
  const { currentAssoc, listShortcuts } = await loadModules();
  return {
    assoc: currentAssoc() || '(未注册)',
    shortcuts: listShortcuts().length,
    logFile: LOG_FILE,
    dataDir: DATA_DIR,
    version: app.getVersion(),
  };
}

app.whenReady().then(async () => {
  const { ensureBrandIcon } = await loadModules();
  createWindow(ensureBrandIcon());
  ipcMain.handle('open-apk', (_, p) => openApk(p));
  ipcMain.handle('pick-apk', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: '选择 APK 文件', filters: [{ name: 'Android APK', extensions: ['apk'] }], properties: ['openFile'],
    });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('register-assoc', async () => {
    const { registerAssoc, ensureBrandIcon } = await loadModules();
    return registerAssoc({ icoPath: ensureBrandIcon() });
  });
  ipcMain.handle('unregister-assoc', async () => {
    const { unregisterAssoc } = await loadModules();
    return unregisterAssoc();
  });
  ipcMain.handle('get-status', () => status());
  ipcMain.handle('open-log', () => shell.openPath(LOG_FILE));
  ipcMain.handle('quit', () => app.quit());

  const apkArg = process.argv.slice(1).find((a) => a.toLowerCase().endsWith('.apk') && fs.existsSync(a));
  if (apkArg) openApk(apkArg);
});

app.on('window-all-closed', () => app.quit());
