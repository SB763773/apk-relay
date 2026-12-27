// Resolve the GUI-less launch command used by shortcuts and .apk file association.
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT, CODE_ROOT, IS_INSTALLED,
  resolveElectronExe, resolveElectronMain, resolveBridgeMain,
} from './toolpaths.mjs';

export { ROOT, CODE_ROOT, IS_INSTALLED };
export const ELECTRON_EXE = resolveElectronExe();
export const ELECTRON_MAIN = resolveElectronMain();
export const BRIDGE_MAIN = resolveBridgeMain();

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
