import { spawnSync } from 'node:child_process';

export class Adb {
  constructor(bin) {
    this.bin = bin;
  }

  run(args, { serial = null, timeout = 60000 } = {}) {
    const full = [...(serial ? ['-s', serial] : []), ...args];
    const r = spawnSync(this.bin, full, {
      encoding: 'utf8',
      timeout,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
    });
    const stdout = r.stdout || '';
    const stderr = r.stderr || '';
    return {
      code: r.status === null ? -1 : r.status,
      stdout,
      stderr,
      text: (stdout + stderr).trim(),
    };
  }

  devices() {
    const r = this.run(['devices', '-l']);
    const out = [];
    for (const line of r.stdout.split(/\r?\n/).slice(1)) {
      const m = /^(\S+)\s+(device|offline|unauthorized)/.exec(line.trim());
      if (m) out.push({ serial: m[1], state: m[2], line: line.trim() });
    }
    return out;
  }

  shell(cmd, opts = {}) {
    return this.run(['shell', cmd], opts);
  }

  getprop(key, serial) {
    const r = this.shell(`getprop ${key}`, { serial });
    return r.stdout.trim();
  }

  install(apkPath, serial) {
    return this.run(['install', '-r', '-g', apkPath], { serial, timeout: 240000 });
  }

  forceAot(pkg, serial) {
    return this.shell(`cmd package compile -m speed -f ${pkg}`, { serial, timeout: 360000 });
  }

  resolveLauncher(pkg, serial) {
    const r = this.shell(`cmd package resolve-activity --brief ${pkg}`, { serial });
    const lines = r.stdout.split(/\r?\n/).map((s) => s.trim()).filter((s) => s.includes('/'));
    return lines.length ? lines[lines.length - 1] : null;
  }

  emuKill(serial) {
    return this.run(['-s', serial, 'emu', 'kill'], { timeout: 20000 });
  }
}
