// QuickTime files browsers cannot play. The inputs are made with ffmpeg in a temporary folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { inspectMedia } from '../import/media.js';
import { describeMov, openMov } from '../import/mov/index.js';
import { createFootage } from '../render/footage.js';

const ffmpeg = (...args) => spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args], { maxBuffer: 1e9 });
const skip = ffmpeg('-version').status === 0 ? false : 'ffmpeg is not installed';
const dir = skip ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'mov-'));
if (dir) process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const W = 160, H = 96, N = 30;
const make = (name, ...codec) => {
  const file = path.join(dir, `${name}.mov`), run = ffmpeg('-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=25`, '-frames:v', String(N), '-vf', 'format=rgba,colorchannelmixer=aa=0.6', ...codec, file);
  assert.equal(run.status, 0, String(run.stderr));
  return { file, blob: new Blob([fs.readFileSync(file)]) };
};
const truth = (file, pix = 'rgba') => { const all = ffmpeg('-i', file, '-f', 'rawvideo', '-pix_fmt', pix, '-').stdout, size = all.length / N; return (n) => all.subarray(n * size, (n + 1) * size); };
const worst = (a, b) => { let max = a.length === b.length ? 0 : 999; for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i])); return max; };

for (const [name, pix, alpha] of [['16 bit', 'rgb555be', false], ['24 bit', 'rgb24', false], ['32 bit', 'argb', true]]) test(`Animation ${name}: every frame is exact, in order and after jumps`, { skip }, async () => {
  const { file, blob } = make(pix, '-c:v', 'qtrle', '-g', '12', '-pix_fmt', pix), right = truth(file), m = await openMov(blob, { alpha: 'straight' });
  assert.deepEqual([m.name, m.width, m.height, m.fps, m.frames, m.alpha], ['Animation', W, H, 25, N, alpha]);
  for (const n of [...Array(N).keys(), 17, 3, 29, 0, 11]) assert.equal(worst((await m.frameAt(n / 25)).data, right(n)), 0, `frame ${n}`);
  assert.notEqual(worst((await m.frameAt(0)).data, right(9)), 0);
  m.close();
});

test('ProRes 422 and 4444 come out within the rounding of ffmpeg', { skip }, async () => {
  for (const [profile, pix, name, alpha] of [['3', 'yuv422p10le', 'ProRes 422 HQ', false], ['4', 'yuva444p10le', 'ProRes 4444', true]]) {
    const { file, blob } = make(name, '-c:v', 'prores_ks', '-profile:v', profile, '-pix_fmt', pix), { decodeProres } = await import('../import/mov/prores.js'), { readMov } = await import('../import/mov/demux.js');
    const mov = await readMov(async (a, b) => new Uint8Array(await blob.slice(a, b).arrayBuffer()), blob.size), raw = truth(file, alpha ? 'yuva444p12le' : pix)(7), bits = alpha ? 12 : 10;
    const f = decodeProres(new Uint8Array(await blob.slice(mov.at[7], mov.at[7] + mov.size[7]).arrayBuffer()), bits), want = new Uint16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
    let max = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) max = Math.max(max, Math.abs(Math.min(2 ** bits - 5, Math.max(4, f.y[y * f.stride + x])) - want[y * W + x]));
    assert.ok(max <= 1, `${name} is off by ${max}`);
    const m = await openMov(blob); assert.deepEqual([m.name, m.alpha, m.frames], [name, alpha, N]); m.close();
  }
});

test('an upload with a readable codec is accepted, any other is named', { skip }, async () => {
  const given = async (name, ...codec) => inspectMedia(make(name, ...codec).blob, `${name}.mov`);
  for (const [name, ...codec] of [['a', '-c:v', 'qtrle', '-pix_fmt', 'argb'], ['b', '-c:v', 'png', '-pix_fmt', 'rgba'], ['c', '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p'], ['d', '-c:v', 'prores_ks']]) {
    const got = await given(name, ...codec);
    assert.deepEqual([got.ok, got.decoder, got.width, got.height, got.duration], [true, 'mov', W, H, N / 25], name);
  }
  const other = await given('e', '-c:v', 'v210', '-pix_fmt', 'yuv422p10le');
  assert.equal(other.ok, false); assert.match(other.why, /uncompressed/);
});

test('a file that cannot be decoded counts as missing and never holds up an export', { skip }, async () => {
  const { blob } = make('damage', '-c:v', 'prores_ks'), bytes = new Uint8Array(await blob.arrayBuffer()), info = await describeMov(blob);
  assert.ok(info.decodes);
  const end = Buffer.from(bytes).lastIndexOf('moov') - 4, bad = bytes.slice(); bad.fill(0, 48, end);
  const footage = createFootage({}, { good: { blob, decoder: 'mov' }, bad: { blob: new Blob([bad]), decoder: 'mov' }, cut: { blob: blob.slice(0, 900), decoder: 'mov' } });
  for (const id of ['good', 'bad', 'cut']) { await footage.ready(id, 0.4, 'a'); assert.equal(footage.broken.has(id), id !== 'good', id); assert.equal(!!footage.picture(id, 0.4, 'a'), id === 'good', id); }
  footage.close();
});
