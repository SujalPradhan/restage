const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = (b) => { let c = -1; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };

// Stores files without compression; video does not get smaller.
export async function zip(files) {
  const parts = [], index = [];
  let at = 0;
  for (const { name, blob } of files) {
    const data = new Uint8Array(await blob.arrayBuffer()), title = new TextEncoder().encode(name), sum = crc(data);
    const fields = (v, central) => {
      v.setUint16(0, 20, true); v.setUint16(2, 0x800, true); v.setUint16(4, 0, true); v.setUint16(6, 0, true); v.setUint16(8, 0x21, true);
      v.setUint32(10, sum, true); v.setUint32(14, data.length, true); v.setUint32(18, data.length, true); v.setUint16(22, title.length, true);
      if (central) v.setUint32(38 - 2, at, true);
    };
    const local = new DataView(new ArrayBuffer(30)); local.setUint32(0, 0x04034b50, true); fields(new DataView(local.buffer, 4));
    const entry = new DataView(new ArrayBuffer(46)); entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); fields(new DataView(entry.buffer, 6), true);
    parts.push(local.buffer, title, blob); index.push(entry.buffer, title); at += 30 + title.length + data.length;
  }
  const length = index.reduce((n, b) => n + b.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, length, true); end.setUint32(16, at, true);
  return new Blob([...parts, ...index, end.buffer], { type: 'application/zip' });
}
