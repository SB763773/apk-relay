// Shared local state paths for apk-relay (M3).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const LOCAL_DIR = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'apk-relay');
export const ROAMING_DIR = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'apk-relay');
export const ICON_DIR = path.join(LOCAL_DIR, 'icons');
export const BRIDGE_DIR = path.join(LOCAL_DIR, 'bridge');
export const INBOX_DIR = path.join(BRIDGE_DIR, 'inbox');
export const OUTBOX_DIR = path.join(BRIDGE_DIR, 'outbox');
export const DEVICE_BRIDGE_DIR = '/sdcard/Download/apk-relay';
export const DEVICE_INBOX_DIR = `${DEVICE_BRIDGE_DIR}/inbox`;
export const DEVICE_OUTBOX_DIR = `${DEVICE_BRIDGE_DIR}/outbox`;
export const LOG_FILE = path.join(LOCAL_DIR, 'last-run.log');
export const WINDOWS_FILE = path.join(LOCAL_DIR, 'windows.json');
export const DISPLAYS_FILE = path.join(LOCAL_DIR, 'displays.json');
export const REAPER_FILE = path.join(LOCAL_DIR, 'reaper.json');
export const SETTINGS_FILE = path.join(LOCAL_DIR, 'settings.json');
export const LAUNCH_LOCK_FILE = path.join(LOCAL_DIR, 'launch-lock.json');

export function ensureDirs() {
  for (const d of [LOCAL_DIR, ROAMING_DIR, ICON_DIR, BRIDGE_DIR, INBOX_DIR, OUTBOX_DIR]) {
    fs.mkdirSync(d, { recursive: true });
  }
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}
