'use strict';

// Just enough zip to make and read song packs. Nothing is compressed: music
// files are already as small as they get.

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

// A fingerprint of the bytes, to notice a damaged file.
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Writes [size in bytes, value] pairs, smallest byte first.
function record(fields) {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [size]) => sum + size, 0)));
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return view.buffer;
}

// files: [{ name, blob }] -> one zip Blob
async function makeZip(files) {
  const body = [];
  const index = [];
  let offset = 0;
  let indexSize = 0;
  for (const { name, blob } of files) {
    const label = new TextEncoder().encode(name);
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    // version, flags (names are UTF-8), not compressed, time, date (1 Jan 2026), crc, sizes, name length, extra
    const shared = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x5c21], [4, crc],
      [4, blob.size], [4, blob.size], [2, label.length], [2, 0]];
    body.push(record([[4, 0x04034b50], ...shared]), label, blob);
    index.push(record([[4, 0x02014b50], [2, 20], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), label);
    offset += 30 + label.length + blob.size;
    indexSize += 46 + label.length;
  }
  const end = record([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length],
    [4, indexSize], [4, offset], [2, 0]]);
  return new Blob([...body, ...index, end], { type: 'application/zip' });
}

// Returns a Map: name -> function(type) that reads that file, checked, as a Blob.
async function readZip(file) {
  const tailStart = Math.max(0, file.size - 65557);
  const tail = new DataView(await file.slice(tailStart).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('not a zip');
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  const index = new DataView(await file.slice(start, start + size).arrayBuffer());

  const files = new Map();
  let at = 0;
  for (let i = 0; i < count; i += 1) {
    const method = index.getUint16(at + 10, true);
    const crc = index.getUint32(at + 16, true);
    const length = index.getUint32(at + 20, true);
    const nameLength = index.getUint16(at + 28, true);
    const skip = index.getUint16(at + 30, true) + index.getUint16(at + 32, true);
    const offset = index.getUint32(at + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(index.buffer, at + 46, nameLength));
    files.set(name, async (type = '') => {
      if (method !== 0) throw new Error('compressed');
      const head = new DataView(await file.slice(offset, offset + 30).arrayBuffer());
      const from = offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
      const bytes = await file.slice(from, from + length).arrayBuffer();
      if (bytes.byteLength !== length || crc32(new Uint8Array(bytes)) !== crc) throw new Error('damaged');
      return new Blob([bytes], { type });
    });
    at += 46 + nameLength + skip;
  }
  return files;
}
