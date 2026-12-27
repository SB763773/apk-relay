#!/usr/bin/env node
// Headless Node fallback entry for .apk file association / shortcuts.
// Electron shell (src/electron/main.mjs) is preferred when available.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runApk } from './pipeline.mjs';
import { registerAssoc, unregisterAssoc, currentAssoc } from './shell/assoc.mjs';
import { listShortcuts } from './shell/shortcuts.mjs';

const DATA_DIR = path.join(os.homedir(), 'AppData', 'Local', 'apk-relay');
const LOG_FILE = path.join(DATA_DIR, 'last-run.log');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.writeFileSync(LOG_FILE, '');

const log = (line) => {
  const s = String(line);
  fs.appendFileSync(LOG_FILE, s + '\n');
  console.log(s);
};

function showError(title, message) {
  if (process.env.APK_RELAY_NO_DIALOG === '1') return;
  const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
  const script = `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show(${q(message)}, ${q(title)}, 'OK', 'Error') | Out-Null`;
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
}

async function main() {
  const args = process.argv.slice(2);
  log(`[apk-relay] ${new Date().toISOString()}  args=${JSON.stringify(args)}`);

  if (args.includes('--register-assoc')) {
    const r = registerAssoc();
    log(`[assoc] 已注册 .apk 关联 → ${r.progId} (${r.launcher})`);
    log(`[assoc] 命令: ${r.command}`);
    log(`[assoc] 原关联: ${r.previousProgId || '(无)'}`);
    return;
  }
  if (args.includes('--unregister-assoc')) {
    const r = unregisterAssoc();
    log(`[assoc] 已卸载，恢复原关联: ${r.restoredProgId || '(无)'}`);
    return;
  }
  if (args.includes('--status')) {
    log(`[assoc] 当前: ${currentAssoc() || '(无)'}`);
    log(`[shortcuts] ${listShortcuts().length} 个`);
    log(`[log] ${LOG_FILE}`);
    return;
  }
  const apk = args.find((a) => a.toLowerCase().endsWith('.apk'));
  if (!apk) {
    log('用法: bridge.mjs <app.apk> | --register-assoc | --unregister-assoc | --status');
    return;
  }
  await runApk(path.resolve(apk), { log });
}

main().catch((err) => {
  log(`[FAIL] ${err.stack || err.message}`);
  showError('apk-relay 启动失败', err.message || String(err));
  process.exit(1);
});
