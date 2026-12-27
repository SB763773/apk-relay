// Binary AndroidManifest.xml (AXML) parser — zero dependencies.
// Handles string pool (UTF-16LE + UTF-8), namespaces, attributes, typed values.
import { parseStringPool } from './stringpool.mjs';

const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_TYPE = 0x0003;
const RES_XML_START_NAMESPACE_TYPE = 0x0100;
const RES_XML_END_NAMESPACE_TYPE = 0x0101;
const RES_XML_START_ELEMENT_TYPE = 0x0102;
const RES_XML_END_ELEMENT_TYPE = 0x0103;

const TYPE_REFERENCE = 0x01;
const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;
const TYPE_INT_BOOLEAN = 0x12;

function attrValue(strings, attr) {
  const raw = attr.rawValue;
  if (raw !== 0xffffffff) return strings[raw] ?? null;
  const dataType = attr.dataType;
  const data = attr.data;
  if (dataType === TYPE_STRING) return strings[data] ?? null;
  if (dataType === TYPE_REFERENCE) return '@0x' + (data >>> 0).toString(16);
  if (dataType === TYPE_INT_BOOLEAN) return data !== 0;
  if (dataType === TYPE_INT_DEC) return String(data >>> 0);
  if (dataType === TYPE_INT_HEX) return '0x' + (data >>> 0).toString(16);
  return null;
}

export function parseAXML(buf) {
  if (buf.readUInt16LE(0) !== RES_XML_TYPE) throw new Error('Not a binary AXML document');
  let strings = [];
  const result = { package: null, versionCode: null, versionName: null,
                   minSdk: null, targetSdk: null, launchers: [], activities: [],
                   appIcon: null, appRoundIcon: null, appLabel: null, appTheme: null,
                   adaptiveForeground: null, adaptiveBackground: null };

  const stack = [];
  let pendingActivity = null;
  let filterActions = [];
  let filterCategories = [];
  let inFilter = 0;

  const topSize = buf.readUInt32LE(4);
  const end = Math.min(buf.length, topSize);
  let pos = buf.readUInt16LE(2); // skip RES_XML_TYPE header, walk child chunks
  while (pos + 8 <= end) {
    const type = buf.readUInt16LE(pos);
    const headerSize = buf.readUInt16LE(pos + 2);
    const size = buf.readUInt32LE(pos + 4);
    if (size < 8 || pos + size > end) break;

    if (type === RES_STRING_POOL_TYPE) {
      strings = parseStringPool(buf, pos, size);
    } else if (type === RES_XML_START_ELEMENT_TYPE) {
      const nodeExt = pos + headerSize;
      const nameIdx = buf.readUInt32LE(nodeExt + 4);
      const tag = strings[nameIdx] ?? '';
      const attrStart = buf.readUInt16LE(nodeExt + 8);
      const attrCount = buf.readUInt16LE(nodeExt + 12);
      const attrs = {};
      const androidAttrs = {};
      const aBase = nodeExt + attrStart;
      for (let i = 0; i < attrCount; i++) {
        const p = aBase + i * 20;
        const ns = buf.readUInt32LE(p);
        const aName = strings[buf.readUInt32LE(p + 4)] ?? '';
        const rawValue = buf.readUInt32LE(p + 8);
        const dataType = buf.readUInt8(p + 15);
        const data = buf.readUInt32LE(p + 16);
        const val = attrValue(strings, { rawValue, dataType, data });
        if (ns === 0xffffffff) attrs[aName] = val;
        else androidAttrs[aName] = val;
      }
      stack.push(tag);

      if (tag === 'manifest' && !result.package) {
        result.package = attrs.package;
        result.versionCode = androidAttrs.versionCode;
        result.versionName = androidAttrs.versionName;
      } else if (tag === 'foreground' && stack.includes('adaptive-icon')) {
        result.adaptiveForeground = androidAttrs.drawable || attrs.drawable || null;
      } else if (tag === 'background' && stack.includes('adaptive-icon')) {
        result.adaptiveBackground = androidAttrs.drawable || attrs.drawable || null;
      } else if (tag === 'application') {
        result.appIcon = androidAttrs.icon || attrs.icon || null;
        result.appRoundIcon = androidAttrs.roundIcon || attrs.roundIcon || null;
        result.appLabel = androidAttrs.label || attrs.label || null;
        result.appTheme = androidAttrs.theme || attrs.theme || null;
      } else if (tag === 'uses-sdk' && result.minSdk === null) {
        result.minSdk = Number(androidAttrs.minSdkVersion || 0);
        result.targetSdk = Number(androidAttrs.targetSdkVersion || 0);
      } else if (tag === 'activity' || tag === 'activity-alias') {
        pendingActivity = { name: androidAttrs.name || attrs.name, exported: androidAttrs.exported };
        if (pendingActivity.name) result.activities.push(pendingActivity.name);
      } else if (tag === 'intent-filter' && pendingActivity) {
        inFilter++;
        filterActions = [];
        filterCategories = [];
      } else if (tag === 'action' && inFilter) {
        filterActions.push(androidAttrs.name || attrs.name);
      } else if (tag === 'category' && inFilter) {
        filterCategories.push(androidAttrs.name || attrs.name);
      }
    } else if (type === RES_XML_END_ELEMENT_TYPE) {
      const nameIdx = buf.readUInt32LE(pos + headerSize + 4);
      const tag = strings[nameIdx] ?? '';
      if (tag === 'intent-filter' && inFilter) {
        inFilter--;
        if (pendingActivity && filterActions.includes('android.intent.action.MAIN')
            && filterCategories.includes('android.intent.category.LAUNCHER')) {
          if (!result.launchers.includes(pendingActivity.name)) result.launchers.push(pendingActivity.name);
        }
      } else if ((tag === 'activity' || tag === 'activity-alias') && stack[stack.length - 1] === tag) {
        pendingActivity = null;
      }
      if (stack.length) stack.pop();
    }
    pos += size;
  }

  // Resolve relative activity names (.Foo -> pkg.Foo)
  result.launchers = result.launchers.map((n) => {
    if (n && n.startsWith('.') && result.package) return result.package + n;
    if (n && !n.includes('.') && result.package) return result.package + '.' + n;
    return n;
  }).filter(Boolean);
  return result;
}
