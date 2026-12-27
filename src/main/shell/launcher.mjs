// Resolve the GUI-less launch command used by shortcuts and .apk file association.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const ELECTRON_EXE = path.join(ROOT, '.tools', 'electron-app', 'node_modules', 'electron', 'dist', 'electron.exe');
export const ELECTRON_MAIN = path.join(ROOT, 'src', 'electron', 'main.cjs');
export const BRIDGE_MAIN = path.join(ROOT, 'src', 'main', 'bridge.mjs');

export function resolveLauncherCommand() {
  if (fs.existsSync(ELECTRON_EXE) && fs.existsSync(ELECTRON_MAIN)) {
    return { bin: ELECTRON_EXE, main: ELECTRON_MAIN, kind: 'electron' };
  }
  return { bin: process.execPath, main: BRIDGE_MAIN, kind: 'node' };
}

export function commandLineForApk(apkPath) {
  const { bin, main } = resolveLauncherCommand();
  return { bin, args: [`"${main}"`, `"${path.resolve(apkPath)}"`] };
}

// When spawning Electron from inside another Electron host (e.g. an IDE agent),
// ELECTRON_RUN_AS_NODE=1 is inherited and forces Node mode. Strip it.
export function electronEnv() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}
