// Binary Android resource string pool (UTF-8 / UTF-16LE) — shared by AXML and ARSC parsers.
const UTF8_FLAG = 0x100;

function decodeLength(buf, pos, extended) {
  let len = buf[pos++];
  if (extended && (len & 0x80)) {
    len = ((len & 0x7f) << 8) | buf[pos++];
  }
  return { len, pos };
}

export function parseStringPool(buf, start, size) {
  const stringCount = buf.readUInt32LE(start + 8);
  const flags = buf.readUInt32LE(start + 16);
  const stringsStart = buf.readUInt32LE(start + 20);
  const base = start + 28;
  const utf8 = (flags & UTF8_FLAG) !== 0;
  const offsets = [];
  for (let i = 0; i < stringCount; i++) offsets.push(buf.readUInt32LE(base + i * 4));

  const strings = new Array(stringCount);
  for (let i = 0; i < stringCount; i++) {
    let p = start + stringsStart + offsets[i];
    if (utf8) {
      let r = decodeLength(buf, p, true); p = r.pos; // utf16 length (unused)
      r = decodeLength(buf, p, true); p = r.pos;     // utf8 byte length
      strings[i] = buf.subarray(p, p + r.len).toString('utf8');
    } else {
      let len = buf.readUInt16LE(p); p += 2;
      if (len & 0x8000) {
        len = ((len & 0x7fff) << 16) | buf.readUInt16LE(p);
        p += 2;
      }
      strings[i] = buf.subarray(p, p + len * 2).toString('utf16le');
    }
  }
  return strings;
}
