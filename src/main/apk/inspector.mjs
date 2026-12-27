import path from 'node:path';
import { openApk, readEntry } from './zip.mjs';
import { parseAXML } from './axml.mjs';

const KNOWN_ABIS = ['x86_64', 'x86', 'arm64-v8a', 'armeabi-v7a', 'armeabi', 'mips64', 'mips'];

export function inspectApk(apkPath) {
  const apk = openApk(apkPath);
  const abis = new Map();
  for (const e of apk.entries) {
    const m = /^lib\/([^/]+)\/[^/]+\.so$/.exec(e.name);
    if (!m) continue;
    const abi = m[1];
    const cur = abis.get(abi) || { count: 0, bytes: 0 };
    cur.count++;
    cur.bytes += e.uncompSize;
    abis.set(abi, cur);
  }

  const manifestBuf = readEntry(apk, 'AndroidManifest.xml');
  if (!manifestBuf) throw new Error('AndroidManifest.xml missing — not an APK');
  const manifest = parseAXML(manifestBuf);

  const abiList = KNOWN_ABIS.filter((a) => abis.has(a));
  let tier, runtime, reason, forceAot = false;
  if (abiList.includes('x86_64') || abiList.includes('x86') || abiList.length === 0) {
    tier = abiList.includes('x86_64') ? 'native64'
         : abiList.includes('x86') ? 'native32' : 'pure-java';
    runtime = 'relay'; // AOSP userdebug: root + multi-display
    reason = tier === 'native64' ? '原生 x86_64 直跑'
           : tier === 'native32' ? '原生 32 位 x86 直跑'
           : '纯 Java/Kotlin，ART 直跑';
  } else {
    tier = 'translated';
    runtime = 'relay-gapps'; // Play: libndk_translation
    forceAot = true;         // 多 W^X / Nterp 崩溃
    reason = '纯 ARM，经 libndk_translation 转译；安装后强制 AOT 编译';
  }

  // App display name from label reference is skipped; use package name as title fallback.
  return {
    file: apkPath,
    baseName: path.basename(apkPath),
    sizeMB: +(apk.buf.length / 1048576).toFixed(2),
    package: manifest.package,
    versionName: manifest.versionName,
    versionCode: manifest.versionCode,
    minSdk: manifest.minSdk,
    targetSdk: manifest.targetSdk,
    launcher: manifest.launchers[0] || null,
    allLaunchers: manifest.launchers,
    abis: abiList,
    abiDetail: Object.fromEntries(abis),
    tier,
    runtime,
    forceAot,
    reason,
  };
}
