import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const SDK = 'D:\\android-sdk';
export const SCRCPY = 'D:\\2026-12-06-16-08-01\\.tools\\scrcpy\\scrcpy-win64-v5.2\\scrcpy.exe';
export const EMULATOR = path.join(SDK, 'emulator', 'emulator.exe');
export const ADB_BIN = path.join(SDK, 'platform-tools', 'adb.exe');
export const LOG_DIR = path.join(SDK, 'relay-logs');

export const RUNTIMES = {
  relay: {
    avd: 'relay', adbPort: 5555, root: true,
    label: 'relay-x86 (AOSP · root · 多窗口)',
    description: '原生 x86_64 / 纯 Java 应用',
  },
  'relay-gapps': {
    avd: 'relay-gapps', adbPort: 5557, root: false,
    label: 'relay-arm (Play · ARM 转译 · 单窗口)',
    description: '纯 arm64 商业应用',
  },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pidAlive(pid) {
  if (!pid) return false;
  const r = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], {
    encoding: 'utf8', windowsHide: true,
  });
  return (r.stdout || '').includes(String(pid));
}

// Start emulator via PowerShell Start-Process: detaches cleanly on Windows.
// Direct Node spawn with inherited stdio handles makes emulator.exe exit early.
function startEmulatorDetached(avd, adbPort, logFile, errFile) {
  const argLine = `-avd ${avd} -no-window -no-audio -no-snapshot -no-boot-anim -gpu host -accel on -port ${adbPort} -verbose`;
  const cmd = `$p = Start-Process -FilePath '${EMULATOR}' -ArgumentList '${argLine}' -PassThru -WindowStyle Hidden -RedirectStandardOutput '${logFile}' -RedirectStandardError '${errFile}'; Write-Output $p.Id`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], {
    encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
  const pid = Number((r.stdout || '').trim().split(/\r?\n/).pop());
  if (!Number.isFinite(pid) || pid <= 0) {
    throw new Error(`无法启动 emulator: ${r.stderr || r.stdout || '(无输出)'}`);
  }
  return pid;
}

export class RuntimeHost {
  constructor(adb) {
    this.adb = adb;
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }

  serialOf(name) {
    return `emulator-${RUNTIMES[name].adbPort}`;
  }

  isOnline(serial) {
    return this.adb.devices().some((d) => d.serial === serial && d.state === 'device');
  }

  async ensure(name, { bootTimeoutSec = 480, log = console.log } = {}) {
    const cfg = RUNTIMES[name];
    if (!cfg) throw new Error(`Unknown runtime: ${name}`);
    const serial = this.serialOf(name);

    // Keep memory bounded: shut down the other runtime if it is running.
    for (const other of Object.keys(RUNTIMES)) {
      if (other === name) continue;
      const otherSerial = this.serialOf(other);
      if (this.isOnline(otherSerial)) {
        log(`[runtime] 关闭另一运行时 ${other} 以释放内存...`);
        this.adb.emuKill(otherSerial);
        for (let i = 0; i < 20 && this.isOnline(otherSerial); i++) await sleep(500);
      }
    }

    if (this.isOnline(serial) && this.adb.getprop('sys.boot_completed', serial) === '1') {
      log(`[runtime] 复用已就绪的 ${cfg.label} (${serial})`);
    } else {
      log(`[runtime] 启动 ${cfg.label} ...`);
      const logFile = path.join(LOG_DIR, `${name}.log`);
      const errFile = path.join(LOG_DIR, `${name}.err.log`);
      const pid = startEmulatorDetached(cfg.avd, cfg.adbPort, logFile, errFile);
      log(`[runtime] pid=${pid}  日志: ${logFile}`);

      const startedAt = Date.now();
      const deadline = startedAt + bootTimeoutSec * 1000;
      let lastNotice = 0;
      while (Date.now() < deadline) {
        if (!pidAlive(pid)) {
          throw new Error(`emulator 进程提前退出，查看 ${logFile} / ${errFile}`);
        }
        if (this.isOnline(serial)) {
          const bc = this.adb.getprop('sys.boot_completed', serial);
          if (bc === '1') break;
        }
        const sec = Math.floor((Date.now() - startedAt) / 1000);
        if (sec - lastNotice >= 30) {
          log(`[runtime] 等待启动... ${sec}s`);
          lastNotice = sec;
        }
        await sleep(3000);
      }
      if (this.adb.getprop('sys.boot_completed', serial) !== '1') {
        throw new Error(`启动超时 (${bootTimeoutSec}s)，查看 ${logFile}`);
      }
      log(`[runtime] 启动完成 (${serial})`);
    }

    // Wake and dismiss keyguard so SurfaceFlinger produces real frames.
    this.adb.shell('input keyevent KEYCODE_WAKEUP', { serial });
    this.adb.shell('wm dismiss-keyguard', { serial });
    await sleep(600);

    if (cfg.root) {
      const id = this.adb.shell('id', { serial }).stdout;
      if (!id.includes('uid=0')) {
        this.adb.run(['root'], { serial, timeout: 30000 });
        await sleep(2500);
        const id2 = this.adb.shell('id', { serial }).stdout;
        log(`[runtime] root: ${id2.includes('uid=0') ? '已获取' : '不可用（多 display 将受限）'}`);
      }
    }
    return serial;
  }

  shutdown(serial) {
    if (serial && /^emulator-\d+$/.test(serial)) {
      this.adb.emuKill(serial);
      return true;
    }
    return false;
  }
}
