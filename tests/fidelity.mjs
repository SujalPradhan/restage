// Compares a template with its original video.
//   RESTAGE_ORIGINALS=/folder node tests/fidelity.mjs [id ...] [--prove] [--samples=40] [--out=folder]
// Cases: tests/fidelity/<id>.json
//   reference   video, relative to RESTAGE_ORIGINALS          format, locale, values   what to render
//   times       extra times to sample, in seconds             range [from, to]         part of the clip to compare
//   shift       reference time minus template time, seconds   backdrop                 colour behind transparent areas
//   masks       [{ box: [x, y, w, h], from, to, why }] areas to ignore, in 1920x1080 pixels
//   only        same shape; nothing outside them is compared, and times without any are skipped
//   limits      overrides of LIMITS below, each with a reason in "notes"
// --prove also renders the same case 6 frames late, with linear easing and 30 px to the right, and requires all three to fail.
// Values may point into the originals with "originals:path".
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch, ROOT, serve, STEADY, TMP } from './lib/browser.mjs';

export const LIMITS = {
  structure: 0.6,   // 10th percentile of structural similarity in the parts of the frame with content
  edges: 0.7,       // 10th percentile of edge agreement, where the template itself moves too little in one frame to break it; faster moments are judged by time error
  frames: 2,        // median time error, in reference frames
  late: 0.1,        // share of moving samples more than 3 frames out
  pixels: 6,        // median position error, in 1920x1080 pixels
};
const W = 640, H = 360, REACH = 10;

// Runs in the page. Luma and colour are compared at 640x360; both sides are scaled the same way.
function install(W, H) {
  const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; return x; };
  const N = W * H;
  const F = window.F = {};
  const full = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); full.canvas.width = W * 3; full.canvas.height = H * 3;
  // Averages 3x3 blocks by hand, because the browser scales pictures and canvases with different filters.
  F.grab = (source, backdrop = '#000', dx = 0) => {
    full.fillStyle = backdrop; full.fillRect(0, 0, W * 3, H * 3); full.drawImage(source, dx, 0, W * 3, H * 3);
    const f = full.getImageData(0, 0, W * 3, H * 3).data, d = new Float32Array(N * 4), y = new Float32Array(N), row = W * 12;
    for (let j = 0, k = 0; j < H; j++) for (let i = 0; i < W; i++, k++) for (let c = 0, o = j * 3 * row + i * 12; c < 3; c++, o++) d[k * 4 + c] = (f[o] + f[o + 4] + f[o + 8] + f[o + row] + f[o + row + 4] + f[o + row + 8] + f[o + 2 * row] + f[o + 2 * row + 4] + f[o + 2 * row + 8]) / 9;
    for (let i = 0; i < N; i++) { y[i] = 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]; d[i * 4 + 3] = 255; }
    return { y, d };
  };
  F.mask = (masks, only) => {
    const m = new Uint8Array(N).fill(only.length ? 0 : 1), box = (b, v) => { const [x, y, w, h] = b.map((n) => n / 3); for (let j = Math.max(0, Math.floor(y)); j < Math.min(H, Math.ceil(y + h)); j++) m.fill(v, j * W + Math.max(0, Math.floor(x)), j * W + Math.min(W, Math.ceil(x + w))); };
    only.forEach((o) => box(o.box, 1)); masks.forEach((o) => box(o.box, 0)); return m;
  };
  // Mean similarity over windows where either picture has detail or the two differ. Flat matching areas do not count.
  F.structure = (a, b, m) => {
    const S = 8, step = 4; let sum = 0, n = 0;
    for (let y = 0; y + S <= H; y += step) for (let x = 0; x + S <= W; x += step) {
      let p = 0, q = 0, pp = 0, qq = 0, pq = 0, ok = true;
      for (let j = 0; j < S && ok; j++) for (let i = 0, k = (y + j) * W + x; i < S; i++, k++) { if (!m[k]) { ok = false; break; } const u = a[k], v = b[k]; p += u; q += v; pp += u * u; qq += v * v; pq += u * v; }
      if (!ok) continue; const c = S * S; p /= c; q /= c; const vp = pp / c - p * p, vq = qq / c - q * q, cv = pq / c - p * q;
      if (vp < 20 && vq < 20 && Math.abs(p - q) < 6) continue;
      sum += ((2 * p * q + 6.5) * (2 * cv + 58.5)) / ((p * p + q * q + 6.5) * (vp + vq + 58.5)); n++;
    }
    return n < 12 ? null : sum / n;
  };
  F.edges = (a, m) => {
    const out = new Uint8Array(N); let n = 0;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const k = y * W + x; if (!m[k] || !m[k - 1] || !m[k + 1] || !m[k - W] || !m[k + W]) continue; const gx = a[k + 1 - W] + 2 * a[k + 1] + a[k + 1 + W] - a[k - 1 - W] - 2 * a[k - 1] - a[k - 1 + W], gy = a[k + W - 1] + 2 * a[k + W] + a[k + W + 1] - a[k - W - 1] - 2 * a[k - W] - a[k - W + 1]; if (gx * gx + gy * gy > 14400) { out[k] = 1; n++; } }
    return { map: out, n };
  };
  const grow = (e) => { const o = new Uint8Array(N); for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const k = y * W + x; if (e[k]) for (let j = -W; j <= W; j += W) { o[k + j - 1] = 1; o[k + j] = 1; o[k + j + 1] = 1; } } return o; };
  // Share of edges in each picture that have a partner within one pixel in the other, as an F score.
  F.agree = (a, b) => { if (a.n < 30 && b.n < 30) return null; if (a.n < 30 || b.n < 30) return 0; const A = grow(a.map), B = grow(b.map); let p = 0, q = 0; for (let k = 0; k < N; k++) { if (a.map[k] && B[k]) p++; if (b.map[k] && A[k]) q++; } p /= a.n; q /= b.n; return p + q ? (2 * p * q) / (p + q) : 0; };
  F.nudge = (a, b) => {
    if (a.n < 200 || b.n < 200) return null; const R = 14, pts = []; for (let k = 0; k < N; k++) if (a.map[k]) pts.push(k); const use = pts.filter((_, i) => i % Math.ceil(pts.length / 4000) === 0), B = b.map; let best = -1, at = [0, 0], zero = 0;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { let s = 0; for (const k of use) { const x = (k % W) + dx, y = ((k / W) | 0) + dy; if (x >= 0 && x < W && y >= 0 && y < H && B[y * W + x]) s++; } if (!dx && !dy) zero = s; if (s > best) { best = s; at = [dx, dy]; } }
    return best < use.length * 0.15 ? null : best - zero < use.length * 0.02 ? [0, 0] : at.map((v) => v * 3);
  };
  F.colour = (a, b, m) => { let s = 0, n = 0; for (let k = 0; k < N; k += 3) if (m[k]) { const i = k * 4; s += Math.abs(a.d[i] - b.d[i]) + Math.abs(a.d[i + 1] - b.d[i + 1]) + Math.abs(a.d[i + 2] - b.d[i + 2]); n += 3; } return n ? s / n : 0; };
  F.pic = (o) => { const x = mk(); x.putImageData(new ImageData(new Uint8ClampedArray(o.d), W, H), 0, 0); return x.canvas; };
  F.load = async (url) => { const im = new Image(); im.src = url; await im.decode(); return im; };
}

const between = (m, t) => t >= (m.from ?? -1) && t <= (m.to ?? 1e9);
const at = (list, q) => { const s = list.filter((x) => x !== null).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null; };

export function probe(file) {
  const s = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate,nb_frames,width,height,color_space,duration', '-of', 'json', file])).streams[0], [a, b] = s.r_frame_rate.split('/').map(Number);
  return { fps: a / b, frames: +s.nb_frames, width: s.width, height: s.height, tagged: s.color_space && s.color_space !== 'unknown', duration: +s.duration };
}

export function verdict(rows, limits) {
  const L = { ...LIMITS, ...limits }, s = { structure: at(rows.map((r) => r.structure), 0.1), edges: at(rows.map((r) => r.edges), 0.1) };
  const moving = rows.filter((r) => r.offset !== null), still = rows.filter((r) => r.nudge), abs = (r) => Math.abs(r.offset);
  s.frames = moving.length ? at(moving.map((r) => r.offset), 0.5) : 0; s.late = moving.length ? moving.filter((r) => abs(r) > 3).length / moving.length : 0; s.moving = moving.length;
  s.pixels = still.length ? at(still.map((r) => Math.hypot(...r.nudge)), 0.5) : 0; s.colour = at(rows.map((r) => r.colour), 0.5); s.samples = rows.length;
  const fails = [];
  if (rows.filter((r) => r.structure !== null).length < 5) fails.push('fewer than 5 samples have anything to compare');
  if (!(s.structure >= L.structure)) fails.push(`structure ${s.structure?.toFixed(3)} is under ${L.structure}`);
  if (!(s.edges >= L.edges)) fails.push(`edges ${s.edges?.toFixed(3)} is under ${L.edges}`);
  if (Math.abs(s.frames) > L.frames) fails.push(`${Math.abs(s.frames)} frames ${s.frames > 0 ? 'late' : 'early'}`);
  if (s.late > L.late) fails.push(`${Math.round(s.late * 100)}% of moving samples are more than 3 frames out`);
  if (s.pixels > L.pixels) fails.push(`${s.pixels.toFixed(0)} px out of place`);
  return { ...s, fails, pass: !fails.length };
}

// fault: undefined, 'late' (6 frames), 'linear' (every eased move becomes linear) or 'moved' (30 px).
export async function compare(c, { reference, template = c.id, mounts = {}, query = '', samples = 40, out, fault, originals } = {}) {
  const ref = probe(reference), dir = fs.mkdtempSync(path.join(TMP, 'frames-')), rules = [];
  if (fault === 'linear') {
    const src = fs.readFileSync(path.join(ROOT, 'engine/core.js'), 'utf8').replace('export function keyed(', 'function realKeyed(');
    if (!src.includes('realKeyed')) throw new Error('core.js no longer exports keyed() as expected');
    rules.push({ match: /engine\/core\.js$/, type: 'text/javascript', body: `${src}\nexport const keyed = (keys, t) => realKeyed(keys.map((k) => ({ ...k, linear: true })), t);` });
  }
  const site = await serve({ mounts: { ...mounts, '__frames/': dir, ...(originals ? { '__originals/': originals } : {}) }, rules }); let browser;
  try {
    browser = await launch({ args: STEADY }); const page = await browser.page({ width: 480, height: 270 });
    await page.goto(site.url(`templates/${template}/template.html${query}`));
    const info = await page.evalFor(30_000, async () => { window.T = await window.Template; return { duration: T.duration }; });
    const values = JSON.parse(JSON.stringify(c.values ?? {}).replaceAll('"originals:', `"${site.url('__originals/')}`));
    await page.eval(`(${install})(${W},${H})`);
    const issues = await page.evalFor(30_000, async (v, o) => { await T.apply(v, o); return T.check().map((i) => `${i.slot}: ${i.message}`); }, values, { format: c.format ?? '16x9', locale: c.locale ?? 'en-US' });
    const shift = c.shift ?? 0, [from, to] = c.range ?? [0, Math.min(info.duration, ref.duration - shift)];
    const wanted = [...Array.from({ length: samples }, (_, i) => from + ((to - from) * (i + 0.5)) / samples), ...(c.times ?? [])];
    const frames = [...new Set(wanted.map((t) => Math.min(ref.frames - 1, Math.max(0, Math.round((t + shift) * ref.fps)))))].sort((a, b) => a - b), rows = [];
    await page.eval(() => { window.rows = []; });
    for (const n of frames) {
      const file = path.join(dir, `${n}.png`), t = n / ref.fps - shift;
      execFileSync('ffmpeg', ['-v', 'error', '-ss', String(Math.max(0, (n - 0.5) / ref.fps)), '-i', reference, '-frames:v', '1', '-vf', ref.tagged ? 'null' : 'scale=in_color_matrix=bt709:in_range=tv', '-y', file]);
      if (!fs.existsSync(file)) continue;
      const masks = (c.masks ?? []).filter((m) => between(m, t)), only = (c.only ?? []).filter((m) => between(m, t)); if (c.only && !only.length) { fs.unlinkSync(file); continue; }
      const row = await page.evalFor(30_000, async (n, t, step, masks, only, backdrop, late, dx, R) => {
        const r = F.grab(await F.load(`/restage/__frames/${n}.png`)), m = F.mask(masks, only), see = (k) => { T.seek(t + k * step - late); return F.grab(T.canvas, backdrop, dx); };
        const a = see(0), re = F.edges(r.y, m), ae = F.edges(a.y, m), here = F.structure(r.y, a.y, m), scores = []; let still = 1;
        // A positive offset means the template reaches this picture later than the original does.
        for (let k = -R; k <= R; k += Math.abs(k + (k < 0)) >= 6 ? 2 : 1) { const o = k ? see(k) : a, oe = F.edges(o.y, m); if (Math.abs(k) === 1) still = Math.min(still, F.agree(ae, oe) ?? 1); scores.push([k, F.agree(re, oe), F.structure(r.y, o.y, m)]); }
        const total = scores.map(([k, e, s]) => [k, (e ?? 0) + (s ?? 0)]), top = Math.max(...total.map((s) => s[1])), low = Math.min(...total.map((s) => s[1])), zero = total.find((s) => !s[0])[1];
        const near = total.filter((s) => s[1] >= top - 0.004).sort((p, q) => Math.abs(p[0]) - Math.abs(q[0]))[0];
        // One frame of slack: fast wipes cross several pixels per frame and the original was rendered on its own frame grid.
        const best = (i) => scores.filter((s) => Math.abs(s[0]) <= 1 && s[i] !== null).reduce((m, s) => Math.max(m ?? 0, s[i]), null);
        const row = { n, t, structure: here === null ? null : best(2), still, edges: still < 0.8 ? null : best(1), colour: F.colour(r, a, m), offset: here === null || top - low < 0.08 || top < 0.6 ? null : top - zero < 0.02 ? 0 : near[0], nudge: F.nudge(re, ae) };
        window.rows.push({ ...row, r: F.pic(r), a: F.pic(a), m }); return row;
      }, n, t, 1 / ref.fps, masks, only, c.backdrop ?? '#000', fault === 'late' ? 6 / ref.fps : 0, fault === 'moved' ? 30 : 0, REACH);
      rows.push(row); fs.unlinkSync(file);
    }
    const result = { id: c.id, fault: fault ?? null, ...verdict(rows, c.limits), length: info.duration - (ref.duration - shift), issues, rows };
    if (out) {
      fs.mkdirSync(out, { recursive: true }); const tag = fault ? `${c.id}-${fault}` : c.id; fs.writeFileSync(path.join(out, `${tag}.json`), JSON.stringify(result, null, 1));
      for (let s = 0; s * 8 < rows.length; s++) {
        const url = await page.evalFor(30_000, (s) => {
          const list = window.rows.slice(s * 8, s * 8 + 8), w = 560, h = 315, c = document.createElement('canvas'); c.width = w * 3; c.height = (h + 26) * list.length + 26; const x = c.getContext('2d'); x.fillStyle = '#16181d'; x.fillRect(0, 0, c.width, c.height); x.font = '15px sans-serif'; x.fillStyle = '#fff';
          ['Original', 'Template', 'Difference (ignored areas in blue)'].forEach((s, i) => x.fillText(s, i * w + 8, 18));
          list.forEach((r, i) => {
            const y = 26 + i * (h + 26), f = (v) => (v === null ? '-' : v.toFixed(2)); x.drawImage(r.r, 0, y, w, h); x.drawImage(r.a, w, y, w, h);
            const d = document.createElement('canvas'); d.width = r.r.width; d.height = r.r.height; const g = d.getContext('2d'); g.drawImage(r.r, 0, 0); g.globalCompositeOperation = 'difference'; g.drawImage(r.a, 0, 0); const im = g.getImageData(0, 0, d.width, d.height); for (let k = 0; k < r.m.length; k++) if (!r.m[k]) { im.data[k * 4] >>= 2; im.data[k * 4 + 1] >>= 2; im.data[k * 4 + 2] = 110 + (im.data[k * 4 + 2] >> 2); } g.putImageData(im, 0, 0); x.drawImage(d, w * 2, y, w, h);
            x.fillStyle = '#fff'; x.fillText(`${r.t.toFixed(3)}s  structure ${f(r.structure)}  edges ${f(r.edges)}  colour ${r.colour.toFixed(1)}  offset ${r.offset ?? '-'} frames  position ${r.nudge ? r.nudge.join(',') : '-'} px`, 8, y + h + 18);
          }); return c.toDataURL('image/png');
        }, s);
        fs.writeFileSync(path.join(out, `${tag}-${String(s + 1).padStart(2, '0')}.png`), Buffer.from(url.split(',')[1], 'base64'));
      }
    }
    return result;
  } finally { await browser?.close(); await site.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}

export const line = (r) => `${r.pass ? 'pass' : 'FAIL'}  ${(r.id + (r.fault ? ` (${r.fault})` : '')).padEnd(32)} structure ${r.structure?.toFixed(3)}  edges ${r.edges?.toFixed(3)}  offset ${r.frames} frames (${r.moving} moving, ${Math.round(r.late * 100)}% out)  position ${r.pixels.toFixed(0)} px  colour ${r.colour.toFixed(1)}  ${r.fails.join('; ')}`;

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const originals = process.env.RESTAGE_ORIGINALS, args = process.argv.slice(2), opt = (k) => args.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('='), here = path.dirname(fileURLToPath(import.meta.url));
  if (!originals) { console.error('Set RESTAGE_ORIGINALS to the folder with the original videos.'); process.exit(2); }
  const only = args.filter((a) => !a.startsWith('--')), cases = fs.readdirSync(path.join(here, 'fidelity')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(here, 'fidelity', f), 'utf8'))).filter((c) => !only.length || only.includes(c.id));
  if (!cases.length) { console.error('No matching case in tests/fidelity.'); process.exit(2); }
  const out = opt('out') ?? path.join(TMP, 'fidelity'); let bad = 0;
  for (const c of cases) {
    const o = { reference: path.join(originals, c.reference), originals, samples: +(opt('samples') ?? c.samples ?? 40), out };
    const r = await compare(c, o); console.log(line(r)); if (!r.pass) bad++; if (Math.abs(r.length) > 0.1) { console.log(`      length differs by ${r.length.toFixed(2)}s`); if (!c.lengthNote) bad++; } r.issues.forEach((i) => console.log(`      check(): ${i}`));
    if (args.includes('--prove')) for (const fault of ['late', 'linear', 'moved']) { const f = await compare(c, { ...o, fault }); console.log(line(f)); if (f.pass) { bad++; console.log('      this fault was not noticed'); } }
  }
  console.log(`Sheets and scores: ${out}`); process.exit(bad ? 1 : 0);
}
