import { spawn, spawnSync } from 'node:child_process';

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

  // M5: verbose ART compilation with optional live progress feedback.
  // `-v` prints one DexContainerFileDexoptResult per DEX container plus Final Status.
  // The compile command itself blocks until completion, so we emit a heartbeat tick
  // (elapsed seconds + dex2oat process presence) while stdout is pending.
  forceAot(pkg, serial, { onProgress = null, timeout = 360000 } = {}) {
    const start = Date.now();
    const cmd = ['shell', `cmd package compile -m speed -f -v ${pkg}`];
    const finish = (code, stdout, stderr) => {
      const text = (stdout + stderr).trim();
      const wallMatch = /dex2oatWallTimeMillis=(\d+)/.exec(text);
      const cpuMatch = /dex2oatCpuTimeMillis=(\d+)/.exec(text);
      const sizeMatch = /sizeBytes=(\d+)/.exec(text);
      const statusMatch = /Final Status:\s*(\w+)/.exec(text);
      const dexContainers = (text.match(/DexContainerFileDexoptResult\{/g) || []).length;
      return {
        code, stdout, stderr, text,
        elapsedSec: Number(((Date.now() - start) / 1000).toFixed(2)),
        dex2oatWallMs: wallMatch ? Number(wallMatch[1]) : null,
        dex2oatCpuMs: cpuMatch ? Number(cpuMatch[1]) : null,
        odexBytes: sizeMatch ? Number(sizeMatch[1]) : null,
        status: statusMatch ? statusMatch[1] : null,
        dexContainers,
      };
    };

    if (!onProgress) {
      const r = this.run(cmd, { serial, timeout });
      return finish(r.code, r.stdout, r.stderr);
    }

    return new Promise((resolve) => {
      const child = spawn(this.bin, [...(serial ? ['-s', serial] : []), ...cmd], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let done = false;
      const timer = setInterval(() => {
        if (done) return;
        const sec = Math.floor((Date.now() - start) / 1000);
        if (sec >= 1) onProgress(`  [AOT] 编译中 ${sec}s · dex2oat (${pkg})`);
      }, 1000);
      const killTimer = setTimeout(() => {
        if (!done) { done = true; try { child.kill(); } catch {} }
      }, timeout);

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
        for (const line of chunk.split(/\r?\n/)) {
          if (/DexContainerFileDexoptResult|Final Status|Job running/i.test(line)) {
            onProgress(`  [AOT] ${line.trim()}`);
          }
        }
      });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      child.on('error', (err) => {
        if (done) return;
        done = true;
        clearInterval(timer); clearTimeout(killTimer);
        resolve(finish(-1, stdout, stderr + String(err.message)));
      });
      child.on('close', (code) => {
        if (done) return;
        done = true;
        clearInterval(timer); clearTimeout(killTimer);
        resolve(finish(code === null ? -1 : code, stdout, stderr));
      });
    });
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
