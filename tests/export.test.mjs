// Exports with the engine directly and inspects the files with ffprobe and ffmpeg.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, ROOT, serve, TMP } from './lib/browser.mjs';
import { canvasBytes, distance, frame, inspect, loudness, sides } from './lib/media.mjs';

let site, browser, page, dir;
before(async () => { dir = fs.mkdtempSync(path.join(TMP, 'export-')); site = await serve({ mounts: { 'templates/probe/': fileURLToPath(new URL('./fixtures/probe/', import.meta.url)) } }); browser = await launch(); page = await browser.page({ width: 480, height: 270 }); });
after(async () => { await browser?.close(); await site?.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const open = async (id) => { page.reset(); await page.goto(site.url(`templates/${id}/template.html`)); await page.evalFor(20_000, async () => { window.T = await window.Template; window.X = await import('../../engine/export.js'); }); };
async function make(values, o = {}, audio) {
  const r = await page.evalFor(115_000, async (values, o, audio) => {
    await T.apply(values, o); const seen = [], r = await X.exportVideo(T, { audioUrl: audio && new URL(audio, location).href, onProgress: (p) => seen.push(p) });
    const b = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
    return { data: btoa(s), frames: r.frames, seconds: r.seconds, mime: r.mime, ext: r.ext, seen, duration: T.duration };
  }, values, o, audio);
  const file = path.join(dir, `${Math.random()}.mp4`); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); return { ...r, file, ...{ data: undefined }, info: inspect(file) };
}
const fits = (r, w, h) => {
  const { info: i } = r; assert.equal(r.mime, 'video/mp4'); assert.equal(i.codec, 'h264'); assert.equal(i.pixels, 'yuv420p'); assert.deepEqual([i.width, i.height], [w, h]);
  assert.equal(i.frames, r.frames); assert.equal(i.declared, r.frames); assert.ok(Math.abs(i.seconds - r.duration) < 0.05, `${i.seconds}s for a ${r.duration}s clip`);
  assert.ok(r.seen.every((p, n) => p >= 0 && p <= 1 && (!n || p >= r.seen[n - 1])) && r.seen.at(-1) === 1, 'progress runs from 0 to 1 without going back');
};

test('the browser can export', async () => { await open('probe'); assert.deepEqual(await page.eval(() => X.canExport()), { ok: true, reason: '' }); });
test('each frame of the file is the frame the template draws', async () => {
  await open('probe'); const r = await make({ title: 'Exported words', accent: '#0b7a4b' }, { format: '1x1' }); fits(r, 1080, 1080); assert.equal(r.frames, 120); assert.equal(r.info.audio, undefined);
  for (const n of [0, 1, 20, 21, 60, 119]) {
    await page.eval((t) => T.seek(t), n / 30); const want = await canvasBytes(page, 'T.canvas', 360, 360), got = frame(r.file, n, 360, 360); assert.ok(distance(got, want) < 4, `frame ${n} is ${distance(got, want).toFixed(1)} away`);
    if (n === 20) { await page.eval((t) => T.seek(t), (n + 2) / 30); assert.ok(distance(got, await canvasBytes(page, 'T.canvas', 360, 360)) > distance(got, want) * 1.3, 'a neighbouring frame should not match as well'); }
  }
});
test('a new length gives a new frame count, longer and then shorter', async () => {
  await open('probe'); const counts = []; for (const hold of [5, 0.5, 1]) { const r = await make({ hold }); fits(r, 1920, 1080); counts.push(r.frames); } assert.deepEqual(counts, [240, 105, 120]);
});
test('lower-third: "hold" sets the length of the file', async () => {
  await open('lower-third'); const base = await page.eval(() => T.duration), fps = await page.eval(() => T.fps);
  for (const [hold, format, w, h] of [[4, '16x9', 1920, 1080], [1, '9x16', 1080, 1920]]) { const r = await make({ hold }, { format }); fits(r, w, h); assert.equal(r.frames, Math.round((base + hold - 1) * fps)); }
});
test('sound is included, and is as long as the picture', async () => {
  await open('probe'); const r = await make({ hold: 3 }, {}, '../../library/audio/calm.m4a'); fits(r, 1920, 1080);
  assert.ok(['aac', 'opus'].includes(r.info.audio.codec)); assert.ok(Math.abs(r.info.audio.seconds - r.info.seconds) < 0.12, `${r.info.audio.seconds} vs ${r.info.seconds}`); assert.ok(loudness(r.file) > 0.003, 'the sound is silent');
});
test('bad sound and cancelling fail cleanly', async () => {
  await open('probe');
  assert.match(await page.evalFor(40_000, () => X.exportVideo(T, { audioUrl: 'nope.m4a' }).then(() => 'made a file', (e) => e.message)), /soundtrack/i);
  const [name, time] = await page.evalFor(40_000, async () => { await T.apply({}); T.seek(1.5); const c = new AbortController(); const p = X.exportVideo(T, { signal: c.signal, onProgress: (v) => { if (v > 0.1) c.abort(); } }).then(() => 'made a file', (e) => e.name); return [await p, T.time]; });
  assert.equal(name, 'AbortError'); assert.equal(time, 1.5);
  fits(await make({}), 1920, 1080);
});
