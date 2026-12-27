// Bidirectional file bridge between the Windows host and the Android runtime (M3).
// Host -> Device: drop files into %LOCALAPPDATA%\apk-relay\bridge\inbox
// Device -> Host: apps / adb shell place files into /sdcard/Download/apk-relay/outbox
// scrcpy drag & drop targets DEVICE_INBOX_DIR directly.
import fs from 'node:fs';
import path from 'node:path';
import {
  INBOX_DIR, OUTBOX_DIR, DEVICE_BRIDGE_DIR, DEVICE_INBOX_DIR, DEVICE_OUTBOX_DIR,
  ensureDirs,
} from '../shell/paths.mjs';

const isTransferable = (name) => !!name && !name.startsWith('.') && !name.endsWith('.tmp') && !name.endsWith('.part');

export function bridgeDirs() {
  ensureDirs();
  return { inbox: INBOX_DIR, outbox: OUTBOX_DIR, deviceInbox: DEVICE_INBOX_DIR, deviceOutbox: DEVICE_OUTBOX_DIR };
}

export function initDeviceBridge(adb, serial) {
  adb.shell(`mkdir -p '${DEVICE_INBOX_DIR}' '${DEVICE_OUTBOX_DIR}'`, { serial, timeout: 20000 });
}

function deviceFiles(adb, serial, dir) {
  const r = adb.shell(`for f in '${dir}'/*; do [ -f "$f" ] && printf '%s\\n' "$f"; done`, { serial, timeout: 20000 });
  return r.stdout.split(/\r?\n/).map((s) => s.trim()).filter((p) => p.startsWith(dir + '/') && isTransferable(path.basename(p)));
}

export function syncBridge(adb, serial, { log = console.log } = {}) {
  const dirs = bridgeDirs();
  initDeviceBridge(adb, serial);
  const result = { pushed: [], pulled: [], errors: [] };

  // Host inbox -> Device inbox (move on success to prevent repeated pushes).
  for (const name of fs.readdirSync(INBOX_DIR)) {
    if (!isTransferable(name)) continue;
    const src = path.join(INBOX_DIR, name);
    let st;
    try { st = fs.statSync(src); } catch { continue; }
    if (!st.isFile()) continue;
    const r = adb.run(['push', src, `${DEVICE_INBOX_DIR}/`], { serial, timeout: 180000 });
    if (r.code === 0 && /1 file pushed|files? pushed/.test(r.text)) {
      fs.unlinkSync(src);
      result.pushed.push(name);
      log(`[bridge] → 设备: ${name} (${(st.size / 1024).toFixed(1)} KB)`);
    } else {
      result.errors.push(`push ${name}: ${r.text.slice(0, 200)}`);
      log(`[bridge] [warn] 推送失败 ${name}: ${r.text.split(/\r?\n/)[0]}`);
    }
  }

  // Device outbox -> Host outbox (delete remote on success).
  for (const remote of deviceFiles(adb, serial, DEVICE_OUTBOX_DIR)) {
    const name = path.basename(remote);
    const dst = path.join(OUTBOX_DIR, name);
    const r = adb.run(['pull', remote, dst], { serial, timeout: 180000 });
    if (r.code === 0 && /1 file pulled|files? pulled/.test(r.text)) {
      adb.shell(`rm -f '${remote.replace(/'/g, "'\\''")}'`, { serial, timeout: 20000 });
      result.pulled.push(name);
      log(`[bridge] ← 宿主: ${name}`);
    } else {
      result.errors.push(`pull ${name}: ${r.text.slice(0, 200)}`);
      log(`[bridge] [warn] 拉取失败 ${name}: ${r.text.split(/\r?\n/)[0]}`);
    }
  }

  return result;
}

export function bridgeStatus(adb, serial) {
  bridgeDirs();
  if (!adb.devices().some((d) => d.serial === serial && d.state === 'device')) {
    return { online: false, inbox: 0, outbox: 0, deviceInbox: 0, deviceOutbox: 0 };
  }
  initDeviceBridge(adb, serial);
  return {
    online: true,
    inbox: fs.readdirSync(INBOX_DIR).filter(isTransferable).length,
    outbox: fs.readdirSync(OUTBOX_DIR).filter(isTransferable).length,
    deviceInbox: deviceFiles(adb, serial, DEVICE_INBOX_DIR).length,
    deviceOutbox: deviceFiles(adb, serial, DEVICE_OUTBOX_DIR).length,
    inboxDir: INBOX_DIR,
    outboxDir: OUTBOX_DIR,
    deviceDir: DEVICE_BRIDGE_DIR,
  };
}
