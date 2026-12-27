// Virtual display allocation for one-app-one-window parallelism (M3).
// Android's OverlayDisplayAdapter assigns non-contiguous display ids (e.g. 5, 6, 7),
// and rewriting overlay_display_devices recreates ALL overlays. Therefore:
//   1. pre-allocate the full slot count once (never grow while windows are alive);
//   2. map stable slot numbers (1..N, uniqueId='overlay:K') to real display ids
//      by parsing dumpsys display on every launch.
import { DISPLAYS_FILE, readJson, writeJson } from '../shell/paths.mjs';

export const DEFAULT_SPEC = '1280x720/320';
export const MAX_OVERLAYS = 4;
const SETTING_KEY = 'overlay_display_devices';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function parseSpecs(raw) {
  return String(raw || '').split(';').map((s) => s.trim()).filter(Boolean);
}

export function currentSpecs(adb, serial) {
  return parseSpecs(adb.shell(`settings get global ${SETTING_KEY}`, { serial }).stdout.trim());
}

export function setSpecs(adb, serial, specs) {
  const value = specs.filter(Boolean).join(';');
  return adb.shell(`settings put global ${SETTING_KEY} '${value}'`, { serial, timeout: 30000 });
}

export function clearOverlays(adb, serial) {
  return setSpecs(adb, serial, []);
}

// Parse "displayId=5, uniqueId='overlay:1'" from dumpsys display viewports.
export function displaySlotMap(adb, serial) {
  const out = adb.shell('dumpsys display', { serial, timeout: 30000 }).stdout;
  const map = {};
  for (const m of out.matchAll(/displayId=(\d+),\s*uniqueId='overlay:(\d+)'/g)) {
    map[Number(m[2])] = Number(m[1]);
  }
  const internal = out.match(/displayId=(\d+),\s*uniqueId='local:/);
  return { slots: map, primary: internal ? Number(internal[1]) : 0 };
}

export async function waitForSlots(adb, serial, count, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { slots } = displaySlotMap(adb, serial);
    if (Array.from({ length: count }, (_, i) => i + 1).every((s) => slots[s] !== undefined)) {
      return slots;
    }
    await sleep(300);
  }
  return displaySlotMap(adb, serial).slots;
}

// Pre-allocate at least `count` overlays. If already enough, do nothing so
// existing scrcpy windows keep their display ids.
export async function ensureOverlays(adb, serial, count, spec = DEFAULT_SPEC) {
  const target = Math.max(0, Math.min(MAX_OVERLAYS, count));
  let specs = currentSpecs(adb, serial);
  if (specs.length < target) {
    specs = [...specs, ...Array(target - specs.length).fill(spec)];
    setSpecs(adb, serial, specs);
  }
  const slots = await waitForSlots(adb, serial, specs.length);
  return { specs, slots };
}

export class DisplayAllocator {
  constructor() {
    this.state = readJson(DISPLAYS_FILE, { runtimes: {} });
    if (!this.state.runtimes || typeof this.state.runtimes !== 'object') {
      this.state.runtimes = {};
    }
  }

  save() {
    writeJson(DISPLAYS_FILE, this.state);
  }

  runtimeState(serial) {
    if (!this.state.runtimes[serial]) {
      this.state.runtimes[serial] = { apps: {} };
    }
    return this.state.runtimes[serial];
  }

  // Stable slot per package, LRU eviction when all slots are occupied.
  slotFor(serial, pkg, slotCount) {
    const rt = this.runtimeState(serial);
    const now = Date.now();
    const existing = rt.apps[pkg];
    if (existing && existing.slot >= 1 && existing.slot <= slotCount) {
      existing.lastUsed = now;
      this.save();
      return existing.slot;
    }
    const used = new Set(Object.values(rt.apps).map((a) => a.slot));
    let slot = 0;
    for (let i = 1; i <= slotCount; i++) {
      if (!used.has(i)) { slot = i; break; }
    }
    if (!slot) {
      const oldest = Object.entries(rt.apps)
        .filter(([, a]) => a.slot >= 1 && a.slot <= slotCount)
        .sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
      if (oldest) slot = oldest[1].slot;
    }
    if (!slot) slot = 1;
    rt.apps[pkg] = { slot, lastUsed: now, title: null, displayId: null };
    this.save();
    return slot;
  }

  bind(serial, pkg, { slot, title, displayId, spec }) {
    const rt = this.runtimeState(serial);
    rt.apps[pkg] = { slot, title, displayId, spec, lastUsed: Date.now() };
    this.save();
  }

  release(serial, pkg) {
    const rt = this.runtimeState(serial);
    if (rt.apps[pkg]) { delete rt.apps[pkg]; this.save(); }
  }

  pkgByTitle(serial, title) {
    const rt = this.runtimeState(serial);
    for (const [pkg, a] of Object.entries(rt.apps)) {
      if (a.title === title) return pkg;
    }
    return null;
  }

  allPkgs(serial) {
    return Object.keys(this.runtimeState(serial).apps);
  }

  reset(serial) {
    delete this.state.runtimes[serial];
    this.save();
  }
}
