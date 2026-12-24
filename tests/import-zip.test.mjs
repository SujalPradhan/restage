// The zip reader, on archives built here byte by byte.
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { inflate, isJunk, openZip, safePath } from '../import/zip.js';

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; }, u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; }, u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
// Each entry: { name, body, store, utf8, late (sizes after the data), wide (zip64), locked, method, claim, sum }
function build(entries, { wide = false, before = Buffer.alloc(0), comment = '' } = {}) {
  const parts = [before], index = []; let at = before.length;
  for (const e of entries) {
    const name = Buffer.isBuffer(e.name) ? e.name : Buffer.from(e.name), raw = Buffer.from(e.body ?? ''), data = e.store ? raw : zlib.deflateRawSync(raw), method = e.method ?? (e.store ? 0 : 8), sum = e.sum ?? zlib.crc32(raw), size = e.claim ?? raw.length;
    const flags = (e.utf8 ? 0x800 : 0) | (e.late ? 8 : 0) | (e.locked ? 1 : 0), local = Buffer.concat([u32(0x04034b50), u16(20), u16(flags), u16(method), u32(0), u32(e.late ? 0 : sum), u32(e.late ? 0 : data.length), u32(e.late ? 0 : size), u16(name.length), u16(0), name]);
    const tail = e.late ? Buffer.concat([u32(0x08074b50), u32(sum), u32(data.length), u32(size)]) : Buffer.alloc(0), extra = e.wide ? Buffer.concat([u16(1), u16(24), u64(size), u64(data.length), u64(at)]) : Buffer.alloc(0), w = (n) => u32(e.wide ? 0xffffffff : n);
    index.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(flags), u16(method), u32(0), u32(sum), w(data.length), w(size), u16(name.length), u16(extra.length), u16(0), u16(0), u16(0), u32(0), w(at), name, extra]));
    parts.push(local, data, tail); at += local.length + data.length + tail.length;
  }
  const dir = Buffer.concat(index), n = entries.length;
  if (wide) parts.push(dir, u32(0x06064b50), u64(44), u16(45), u16(45), u32(0), u32(0), u64(n), u64(n), u64(dir.length), u64(at), u32(0x07064b50), u32(0), u64(at + dir.length), u32(1), u32(0x06054b50), u16(0), u16(0), u16(0xffff), u16(0xffff), u32(0xffffffff), u32(0xffffffff), u16(0));
  else parts.push(dir, u32(0x06054b50), u16(0), u16(0), u16(n), u16(n), u32(dir.length), u32(at), u16(comment.length), Buffer.from(comment));
  return Buffer.concat(parts);
}
const text = (b) => Buffer.from(b).toString(), fails = (p, code) => assert.rejects(p, (e) => e.name === 'ImportError' && e.code === code);

test('reads stored, packed, late-sized and zip64 entries, from bytes and from a Blob', async () => {
  const long = 'words '.repeat(5000), z = build([{ name: 'a/one.txt', body: 'one', store: true }, { name: 'two.txt', body: long }, { name: 'three.txt', body: 'three', late: true }, { name: 'four.txt', body: 'four', wide: true }], { wide: true });
  for (const source of [new Uint8Array(z), new Blob([z])]) {
    const { entries } = await openZip(source);
    assert.deepEqual(entries.map((e) => [e.path, e.name, e.size]), [['a/one.txt', 'one.txt', 3], ['two.txt', 'two.txt', long.length], ['three.txt', 'three.txt', 5], ['four.txt', 'four.txt', 4]]);
    assert.deepEqual((await Promise.all(entries.map((e) => e.read()))).map(text), ['one', long, 'three', 'four']);
    assert.equal(await (await entries[1].blob('text/plain')).text(), long);
  }
});
test('finds the index behind a comment and after leading bytes', async () => {
  const { entries } = await openZip(new Uint8Array(build([{ name: 'a.txt', body: 'x' }], { comment: 'made by hand' }))); assert.equal(text(await entries[0].read()), 'x');
  const inner = build([{ name: 'a.txt', body: 'x' }]), late = Buffer.concat([Buffer.from('stub'), inner]); assert.equal(text(await (await openZip(new Uint8Array(late))).entries[0].read()), 'x');
});
test('reads names in UTF-8 and in the old DOS code page', async () => {
  const { entries } = await openZip(new Uint8Array(build([{ name: 'Título/写真.png', utf8: true }, { name: Buffer.from([0x54, 0x81, 0x72, 0x2e, 0x74, 0x78, 0x74]) }])));
  assert.deepEqual(entries.map((e) => e.path), ['Título/写真.png'.normalize('NFC'), 'Tür.txt']);
});
test('never lets a path climb out, and leaves system files behind', async () => {
  const { entries, skipped } = await openZip(new Uint8Array(build(['../../up.txt', 'a/../../b.txt', '/root/abs.txt', 'C:\\win\\file.txt', '__MACOSX/a/._x.png', 'a/.DS_Store', 'Thumbs.db', 'folder/', 'keep.txt'].map((name) => ({ name, body: 'x' })))));
  assert.deepEqual(entries.map((e) => e.path), ['root/abs.txt', 'win/file.txt', 'keep.txt']); assert.equal(skipped, 5);
  assert.equal(safePath('..'), null); assert.equal(safePath('a\u202e/b\u0000.txt'), 'a/b.txt'); assert.ok(isJunk('x/.git/config')); assert.ok(!isJunk('x/file.v2.png'));
});
test('stops a file that unpacks to more than it claims', async () => {
  const { entries } = await openZip(new Uint8Array(build([{ name: 'bomb.bin', body: Buffer.alloc(3e6), claim: 10 }]))); await fails(entries[0].read(), 'zip-bomb');
  await fails(inflate(new Uint8Array(zlib.deflateRawSync(Buffer.alloc(3e6))), { limit: 1000 }), 'zip-bomb');
});
test('holds to its limits', async () => {
  const z = new Uint8Array(build([{ name: 'a', body: 'aaaa' }, { name: 'b', body: 'bbbb' }]));
  await fails(openZip(z, { limits: { entries: 1 } }), 'zip-too-many'); await fails(openZip(z, { limits: { entry: 3 } }), 'zip-too-big'); await fails(openZip(z, { limits: { total: 6 } }), 'zip-too-big');
});
test('says what is wrong with a damaged, locked or oddly packed file', async () => {
  const z = build([{ name: 'a.txt', body: 'hello hello hello' }]);
  for (const cut of [0, 10, z.length - 30, z.length - 1]) await fails(openZip(new Uint8Array(z.subarray(0, cut))), 'zip-damaged');
  await fails((await openZip(new Uint8Array(build([{ name: 'a', body: 'x', sum: 1 }])))).entries[0].read(), 'zip-damaged');
  await fails((await openZip(new Uint8Array(build([{ name: 'a', body: 'x', locked: true }])))).entries[0].read(), 'zip-locked');
  await fails((await openZip(new Uint8Array(build([{ name: 'a', body: 'x', method: 14 }])))).entries[0].read(), 'zip-method');
});
