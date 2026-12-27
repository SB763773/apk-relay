// Minimal binary resources.arsc parser — zero dependencies.
// Maps resource IDs (0x7f0e0002) to type/name and configured values
// so obfuscated resource paths (res/-A.png) can be resolved reliably.
import { parseStringPool } from './stringpool.mjs';

const RES_STRING_POOL_TYPE = 0x0001;
const RES_TABLE_TYPE = 0x0002;
const RES_TABLE_PACKAGE_TYPE = 0x0200;
const RES_TABLE_TYPE_SPEC_TYPE = 0x0202;
const RES_TABLE_TYPE_TYPE = 0x0201;

const TYPE_NULL = 0x00;
const TYPE_REFERENCE = 0x01;
const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;
const TYPE_INT_BOOLEAN = 0x12;
const TYPE_INT_COLOR_ARGB8 = 0x1c;
const TYPE_INT_COLOR_RGB8 = 0x1d;
const TYPE_INT_COLOR_ARGB4 = 0x1e;
const TYPE_INT_COLOR_RGB4 = 0x1f;

export function refToId(ref) {
  if (typeof ref === 'number') return ref >>> 0;
  if (typeof ref === 'string') {
    const m = /^@?(?:0x)?([0-9a-f]{8})$/i.exec(ref.trim());
    if (m) return parseInt(m[1], 16) >>> 0;
  }
  return null;
}

function decodeValue(strings, dataType, data) {
  switch (dataType) {
    case TYPE_STRING: return strings[data] ?? null;
    case TYPE_REFERENCE: return '@0x' + (data >>> 0).toString(16);
    case TYPE_NULL: return null;
    case TYPE_INT_BOOLEAN: return data !== 0;
    case TYPE_INT_DEC: return String(data >>> 0);
    case TYPE_INT_HEX: return '0x' + (data >>> 0).toString(16);
    case TYPE_INT_COLOR_ARGB8: return '#' + (data >>> 0).toString(16).padStart(8, '0');
    case TYPE_INT_COLOR_RGB8: return '#' + (data & 0xffffff).toString(16).padStart(6, '0');
    case TYPE_INT_COLOR_ARGB4:
      return '#' + [...(data >>> 0).toString(16).padStart(4, '0')].map((c) => c + c).join('');
    case TYPE_INT_COLOR_RGB4:
      return '#' + [...(data & 0xfff).toString(16).padStart(3, '0')].map((c) => c + c).join('');
    default: return null;
  }
}

export function parseArsc(buf) {
  if (buf.readUInt16LE(0) !== RES_TABLE_TYPE) throw new Error('Not a binary resources.arsc');
  const total = Math.min(buf.length, buf.readUInt32LE(4));
  let globalStrings = [];
  const resources = new Map();

  let pos = buf.readUInt16LE(2); // headerSize of ResTable_header
  while (pos + 8 <= total) {
    const type = buf.readUInt16LE(pos);
    const headerSize = buf.readUInt16LE(pos + 2);
    const size = buf.readUInt32LE(pos + 4);
    if (size < 8 || pos + size > total) break;

    if (type === RES_STRING_POOL_TYPE) {
      globalStrings = parseStringPool(buf, pos, size);
    } else if (type === RES_TABLE_PACKAGE_TYPE) {
      const pkgId = buf.readUInt32LE(pos + 8);
      const typeStringsOff = buf.readUInt32LE(pos + 268);
      const keyStringsOff = buf.readUInt32LE(pos + 276);
      const typeStrings = parseStringPool(buf, pos + typeStringsOff, buf.readUInt32LE(pos + typeStringsOff + 4));
      const keyStrings = parseStringPool(buf, pos + keyStringsOff, buf.readUInt32LE(pos + keyStringsOff + 4));

      let q = pos + headerSize;
      const pkgEnd = pos + size;
      let currentTypeId = 0;
      let typeName = '';
      while (q + 8 <= pkgEnd) {
        const ct = buf.readUInt16LE(q);
        const ch = buf.readUInt16LE(q + 2);
        const cs = buf.readUInt32LE(q + 4);
        if (cs < 8 || q + cs > pkgEnd) break;
        if (ct === RES_TABLE_TYPE_SPEC_TYPE) {
          currentTypeId = buf.readUInt8(q + 8);
          typeName = typeStrings[currentTypeId - 1] || '';
        } else if (ct === RES_TABLE_TYPE_TYPE) {
          const typeId = buf.readUInt8(q + 8);
          currentTypeId = typeId;
          typeName = typeStrings[typeId - 1] || '';
          const entryCount = buf.readUInt32LE(q + 12);
          const entriesStart = buf.readUInt32LE(q + 16);
          const density = ch >= 34 ? buf.readUInt16LE(q + 20 + 14) : 0;
          const offsetsBase = q + ch;
          const entriesBase = q + entriesStart;
          const maxEntries = Math.min(entryCount, Math.max(0, Math.floor((q + cs - offsetsBase) / 4)));
          for (let i = 0; i < maxEntries; i++) {
            const off = buf.readUInt32LE(offsetsBase + i * 4);
            if (off === 0xffffffff || entriesBase + off + 8 > q + cs) continue;
            const ep = entriesBase + off;
            const entrySize = buf.readUInt16LE(ep);
            const flags = buf.readUInt16LE(ep + 2);
            if (flags & 0x01) continue; // complex / map entry, skip
            const keyIdx = buf.readUInt32LE(ep + 4);
            const name = keyStrings[keyIdx] ?? null;
            const vp = ep + entrySize;
            if (vp + 8 > pkgEnd) continue;
            const dataType = buf.readUInt8(vp + 3);
            const data = buf.readUInt32LE(vp + 4);
            const id = ((pkgId << 24) | (typeId << 16) | i) >>> 0;
            const rec = resources.get(id) || { id, pkgId, typeId, typeName, entryId: i, name, configs: [] };
            rec.configs.push({ density, dataType, data, value: decodeValue(globalStrings, dataType, data) });
            resources.set(id, rec);
          }
        }
        q += cs;
      }
    }
    pos += size;
  }

  return {
    globalStrings,
    resources,
    resolve(ref) {
      const id = refToId(ref);
      return id === null ? null : resources.get(id) || null;
    },
    stringOf(ref, depth = 0) {
      const rec = this.resolve(ref);
      if (!rec || depth > 3) return null;
      const s = rec.configs.find((c) => c.dataType === TYPE_STRING && typeof c.value === 'string');
      if (s) return s.value;
      const alias = rec.configs.find((c) => c.dataType === TYPE_REFERENCE && c.value);
      return alias ? this.stringOf(alias.value, depth + 1) : null;
    },
    imageCandidates(ref) {
      const rec = this.resolve(ref);
      if (!rec) return [];
      return rec.configs
        .filter((c) => c.dataType === TYPE_STRING && /\.(png|webp|xml)$/i.test(c.value || ''))
        .sort((a, b) => (b.density || 160) - (a.density || 160));
    },
  };
}
