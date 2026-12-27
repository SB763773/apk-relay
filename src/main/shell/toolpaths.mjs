// Relocatable tool path resolution (M4).
// Dev layout:  <repo>/src/{main,electron} + <repo>/.tools/*
// Setup layout: %LOCALAPPDATA%/apk-relay/app/{main,electron} + %LOCALAPPDATA%/apk-relay/vendor/*
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCAL_DIR, readJson } from './paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CODE_ROOT = path.resolve(HERE, '..', '..');            // <repo>/src  or  <LOCAL_DIR>/app
export const APP_ROOT = path.resolve(CODE_ROOT, '..');             // <repo>      or  <LOCAL_DIR>
export const ROOT = APP_ROOT;                                      // legacy alias used by shortcuts
export const IS_INSTALLED = path.basename(CODE_ROOT).toLowerCase() === 'app';

export const VENDOR_DIR = path.join(LOCAL_DIR, 'vendor');
export const DEFAULT_SDK_DIR = path.join(LOCAL_DIR, 'android-sdk');
export const SCRCPY_REL = path.join('scrcpy', 'scrcpy-win64-v5.2', 'scrcpy.exe');
export const ELECTRON_REL = path.join('electron', 'electron.exe');

function pathOverrides() {
  return readJson(path.join(LOCAL_DIR, 'settings.json'), {}).paths || {};
}

function firstExisting(candidates, fallback) {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return fallback;
}

export function resolveSdkRoot(overrides = pathOverrides()) {
  const candidates = [
    overrides.sdkRoot,
    process.env.ANDROID_SDK_ROOT,
    process.env.ANDROID_HOME,
    DEFAULT_SDK_DIR,
    'D:\\android-sdk',                 // legacy dev-machine location, kept for compatibility
    path.join(APP_ROOT, 'android-sdk'),
  ];
  // Prefer a directory that actually has platform-tools/adb.exe, unless explicitly overridden.
  if (overrides.sdkRoot) return path.resolve(overrides.sdkRoot);
  return firstExisting(
    candidates.filter(Boolean).map((p) => path.resolve(p))
      .filter((p) => fs.existsSync(path.join(p, 'platform-tools', 'adb.exe')) || fs.existsSync(path.join(p, 'cmdline-tools'))),
    DEFAULT_SDK_DIR,
  );
}

export function resolveScrcpyBin(overrides = pathOverrides()) {
  if (overrides.scrcpyBin) return path.resolve(overrides.scrcpyBin);
  return firstExisting([
    path.join(VENDOR_DIR, SCRCPY_REL),
    path.join(APP_ROOT, '.tools', SCRCPY_REL),
  ], path.join(VENDOR_DIR, SCRCPY_REL));
}

export function resolveElectronExe(overrides = pathOverrides()) {
  if (overrides.electronExe) return path.resolve(overrides.electronExe);
  return firstExisting([
    path.join(VENDOR_DIR, ELECTRON_REL),
    path.join(APP_ROOT, '.tools', 'electron-app', 'node_modules', 'electron', 'dist', 'electron.exe'),
  ], path.join(VENDOR_DIR, ELECTRON_REL));
}

export function resolveElectronMain() {
  return path.join(CODE_ROOT, 'electron', 'main.cjs');
}

export function resolveBridgeMain() {
  return path.join(CODE_ROOT, 'main', 'bridge.mjs');
}

export function resolveNodeExe(overrides = pathOverrides()) {
  if (overrides.nodeExe) return path.resolve(overrides.nodeExe);
  return firstExisting([
    path.join(VENDOR_DIR, 'node', 'node.exe'),
    path.join(VENDOR_DIR, 'node', 'node-v22.14.0-win-x64', 'node.exe'),
  ], process.execPath);
}

export function toolStatus() {
  const SDK = resolveSdkRoot();
  return {
    installed: IS_INSTALLED,
    appRoot: APP_ROOT,
    codeRoot: CODE_ROOT,
    sdkRoot: SDK,
    adb: path.join(SDK, 'platform-tools', 'adb.exe'),
    emulator: path.join(SDK, 'emulator', 'emulator.exe'),
    avdManager: path.join(SDK, 'cmdline-tools', 'latest', 'bin', 'avdmanager.bat'),
    sdkManager: path.join(SDK, 'cmdline-tools', 'latest', 'bin', 'sdkmanager.bat'),
    jdkDir: path.join(SDK, 'jdk'),
    scrcpy: resolveScrcpyBin(),
    electron: resolveElectronExe(),
    electronMain: resolveElectronMain(),
    bridgeMain: resolveBridgeMain(),
    logDir: path.join(SDK, 'relay-logs'),
    vendorDir: VENDOR_DIR,
  };
}
