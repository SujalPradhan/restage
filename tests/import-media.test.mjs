// Matching files to footage, reading what the browser can show, and choosing fonts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { encodePng, findFile, inspectMedia, matchMedia, readPsd } from '../import/media.js';
import { describeFont, readFont, readFonts, resolveFonts } from '../import/fonts.js';

const file = (path, body = 'x') => ({ name: path.split('/').at(-1), path, size: body.length ?? body.size, blob: async () => (body instanceof Blob ? body : new Blob([body])) });
const asset = (file, path = file, kind = 'image') => ({ id: file, name: file, file, path, kind });
const png = (w, h) => encodePng(w, h, new Uint8Array(w * h * 4).fill(200));
const pixels = async (blob) => { const b = Buffer.from(await blob.arrayBuffer()), parts = []; for (let i = 8; i < b.length; i += 12 + b.readUInt32BE(i)) if (b.toString('latin1', i + 4, i + 8) === 'IDAT') parts.push(b.subarray(i + 8, i + 8 + b.readUInt32BE(i))); const w = b.readUInt32BE(16), raw = zlib.inflateSync(Buffer.concat(parts)); return (x, y) => [...raw.subarray(y * (w * 4 + 1) + 1 + x * 4, y * (w * 4 + 1) + 5 + x * 4)]; };
const atom = (type, ...data) => { const b = Buffer.concat(data), h = Buffer.alloc(8); h.writeUInt32BE(b.length + 8); h.write(type, 4, 'latin1'); return Buffer.concat([h, b]); };
const movie = (codec) => {
  const mvhd = Buffer.alloc(100); mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(5000, 16); const tkhd = Buffer.alloc(84); tkhd.writeUInt32BE(0x10000, 40); tkhd.writeUInt32BE(1280 * 65536, 76); tkhd.writeUInt32BE(720 * 65536, 80);
  const hdlr = Buffer.alloc(24); hdlr.write('vide', 8, 'latin1'); const stsd = Buffer.alloc(24); stsd.writeUInt32BE(1, 4); stsd.write(codec, 12, 'latin1'); const stts = Buffer.alloc(16); stts.writeUInt32BE(1, 4); stts.writeUInt32BE(150, 8);
  return Buffer.concat([atom('ftyp', Buffer.from('qt  ')), atom('moov', atom('mvhd', mvhd), atom('trak', atom('tkhd', tkhd), atom('mdia', atom('hdlr', hdlr), atom('minf', atom('stbl', atom('stsd', stsd), atom('stts', stts))))))]);
};

test('finds a file by name, letter case, copy suffix and new extension', () => {
  const files = ['a/Hero.PNG', 'a/Logo copy 2.png', 'a/photo.jpg', 'a/clip.mp4', 'a/other.png'].map((p) => file(p)), hit = (a) => findFile(a, files)?.name;
  assert.equal(hit(asset('hero.png')), 'Hero.PNG'); assert.equal(hit(asset('Logo.png')), 'Logo copy 2.png'); assert.equal(hit(asset('photo.psd')), 'photo.jpg'); assert.equal(hit(asset('clip.mov', 'clip.mov', 'video')), 'clip.mp4');
  assert.equal(hit(asset('missing.png')), undefined); assert.equal(hit(asset('hero.wav', 'hero.wav', 'audio')), undefined);
});
test('a targeted replacement may change the name but must fit the media slot', () => {
  const sound = asset('drive.m4a', 'drive.m4a', 'audio'), photo = asset('tower.jpg');
  const wrong = { ...file('tower.jpg'), asset: sound.id }, right = { ...file('replacement.wav'), asset: sound.id };
  assert.equal(findFile(sound, [wrong]), null);
  assert.equal(findFile(photo, [{ ...right, asset: photo.id }]), null);
  assert.equal(findFile(sound, [wrong, file('drive.m4a'), right]), right);
});
test('prefers the file from the same folder when names repeat', () => {
  const files = [file('(Footage)/Scene 1/photo.png'), file('(Footage)/Scene 2/photo.png')]; assert.equal(findFile(asset('photo.png', 'D:\\work\\Scene 2\\photo.png'), files), files[1]);
});
test('gathers a numbered sequence in order and stays out of its neighbours', async () => {
  const p = await png(4, 2), files = [3, 1, 2, 10].map((n) => file(`seq/dots_${String(n).padStart(4, '0')}.png`, p)).concat(file('seq/lines_0001.png', p));
  const r = await matchMedia([asset('dots_0001.png', 'seq/dots_0001.png', 'sequence'), { ...asset('dots_[0001-0002].png', 'seq/x', 'sequence'), id: 'short' }], files);
  assert.equal(r.media['dots_0001.png'].frames.length, 4); assert.equal(r.media.short.frames.length, 2); assert.deepEqual([r.media.short.width, r.media.short.height], [4, 2]); assert.deepEqual(r.unused.map((f) => f.name), ['lines_0001.png']);
});
test('says which files are missing and which a browser cannot show', async () => {
  const r = await matchMedia([asset('gone.png'), asset('a.mov', 'a.mov', 'video'), asset('b.mov', 'b.mov', 'video'), asset('c.ai')], [file('a.mov', movie('apch')), file('b.mov', movie('avc1')), file('c.ai', '%PDF')]);
  assert.deepEqual(r.missing, ['gone.png']); assert.deepEqual(r.blocked.map((b) => [b.name, /ProRes/.test(b.why)]), [['a.mov', true], ['c.ai', false]]);
  const m = r.media['b.mov']; assert.deepEqual([m.width, m.height, m.duration, m.fps], [1280, 720, 5, 30]);
});
test('reads the picture stored in a Photoshop file, plain and packed', async () => {
  const head = Buffer.alloc(26); head.write('8BPS'); head.writeUInt16BE(1, 4); head.writeUInt16BE(3, 12); head.writeUInt32BE(1, 14); head.writeUInt32BE(3, 18); head.writeUInt16BE(8, 22); head.writeUInt16BE(3, 24);
  const raw = Buffer.concat([head, Buffer.alloc(12), Buffer.from([0, 0, 255, 1, 2, 0, 9, 9, 0, 8, 7])]), packed = Buffer.concat([head, Buffer.alloc(12), Buffer.from([0, 1, 0, 2, 0, 2, 0, 4, 254, 255, 254, 7, 2, 1, 2, 3])]);
  assert.deepEqual((await pixels((await readPsd(raw)).blob))(0, 0), [255, 0, 0, 255]); const p = await pixels((await readPsd(packed)).blob); assert.deepEqual([p(0, 0), p(2, 0)], [[255, 7, 1, 255], [255, 7, 3, 255]]);
  assert.equal(await readPsd(raw.subarray(0, 30)), null); assert.equal((await inspectMedia(new Blob([raw.subarray(0, 40)]), 'x.psd')).ok, false);
});
test('refuses empty and damaged files with a reason', async () => {
  for (const [body, name] of [['', 'a.png'], ['nope', 'a.png'], ['nope', 'a.mp4'], ['nope', 'a.xyz'], ['x', 'a.tif']]) { const r = await inspectMedia(new Blob([body]), name); assert.equal(r.ok, false, name); assert.ok(r.why.length > 8, name); }
});

const none = { hasLocal: async () => false };
test('reads family and weight from a font name', () => {
  const look = (n) => { const d = describeFont(n); return [d.family, d.weight, d.italic, d.kind]; };
  assert.deepEqual(look('Poppins-SemiBoldItalic'), ['Poppins', 600, true, 'geometric']); assert.deepEqual(look('OpenSans-Light'), ['Open Sans', 300, false, 'plain']); assert.deepEqual(look('Oswald-Bold'), ['Oswald', 700, false, 'condensed']); assert.equal(describeFont('PlayfairDisplay-Black').kind, 'serif');
});
test('picks supplied, bundled, installed, then the closest font, and says so', async () => {
  const bytes = fs.readFileSync(new URL('../fonts/Lato-Bold.ttf', import.meta.url)), [face] = await readFont(bytes, 'Lato-Bold.ttf'); assert.equal(face.family, 'Lato'); assert.equal(face.postscript, 'Lato-Bold');
  const given = await readFonts([file('Lato-Bold.ttf', bytes), file('broken.ttf', 'oops')]); assert.equal(given.length, 1);
  assert.equal((await resolveFonts({ 'Lato-Bold': {} }, given, none))['Lato-Bold'].status, 'supplied');
  const r = await resolveFonts({ 'Montserrat-Black': {}, 'Poppins-Bold': {}, 'Anton-Regular': {}, 'Impact-Regular': { lower: true }, 'Georgia-Bold': {} }, [], none);
  assert.deepEqual(Object.values(r).map((f) => [f.status, f.use, f.weight]), [['exact', 'Montserrat', 900], ['substitute', 'Montserrat', 700], ['substitute', 'Bebas Neue', 400], ['substitute', 'Lato', 400], ['substitute', 'Georgia', 700]]);
  assert.match(r['Poppins-Bold'].note, /Poppins Bold is not on this computer\. Montserrat is used instead\./);
  assert.equal((await resolveFonts({ 'Poppins-Bold': {} }, [], { hasLocal: async (ps) => ps === 'Poppins-Bold' }))['Poppins-Bold'].status, 'local');
});
