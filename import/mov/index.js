// Plays the QuickTime files browsers cannot: every frame is decoded here, in a few shared workers.
import { readMov } from './demux.js';
import { createPictures, decodes, hasAlpha } from './frames.js';

const ROOM = 400e6, WORKERS = 3, REST = 5000, SILENT = 15000, SLACK = 1e-4, OPENING = Symbol('opening');
const movies = new Map(), cache = new Map(), pool = [];
let room = 0, ids = 0;

// What a file holds: { codec, name, width, height, fps, duration, frames, alpha, sound, plays, decodes }, or null when there is no video in it.
export async function describeMov(blob) {
  const mov = await index(blob).catch(() => null);
  return mov && { codec: mov.codec, name: mov.name, width: mov.width, height: mov.height, fps: mov.fps, duration: mov.duration, frames: mov.frames, alpha: mov.alpha, sound: mov.sound, plays: mov.plays, decodes: decodes(mov) };
}
async function index(blob) {
  const mov = await readMov(async (a, b) => new Uint8Array(await blob.slice(a, b).arrayBuffer()), blob.size);
  if (mov) mov.alpha = decodes(mov) && await hasAlpha(blob, mov);
  return mov;
}

const keep = (key, e) => { cache.delete(key); cache.set(key, e); };
// Lets go of the oldest frames once there are too many, except those a layer still shows.
function tidy() {
  if (room <= ROOM) return;
  const now = performance.now();
  for (const [key, e] of cache) {
    if (room <= ROOM) return;
    if (!e.movie.shows(e.stored, now)) drop(key, e);
  }
}
function drop(key, e) { cache.delete(key); room -= e.bytes; e.picture?.close?.(); }

function hire() {
  if (typeof Worker === 'undefined') return null;
  if (pool.length < Math.min(WORKERS, Math.max(1, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1))) {
    let worker;
    try { worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); } catch { return null; }
    const w = { movies: 0, worker };
    worker.onmessage = ({ data }) => { const m = movies.get(data.id); if (m) m.arrived(data.n, data.picture); else data.picture?.close(); };
    worker.onerror = () => fire(w);
    pool.push(w);
  }
  return pool.reduce((a, b) => (b.movies < a.movies ? b : a));
}
// Without its worker a file is decoded on the page.
function fire(w) {
  if (pool.includes(w)) pool.splice(pool.indexOf(w), 1);
  w.worker.terminate();
  for (const m of movies.values()) m.lost(w);
}

// Opens a file, or gives null when the browser can play it itself its codec is not known here (see describeMov), or no frame can be decoded.
// alpha: 'straight', 'premultiplied' or 'ignore' when the project says so. onFrame is called when a frame that was asked for has arrived.
export async function openMov(blob, { alpha, onFrame } = {}) {
  const mov = await index(blob).catch(() => null);
  if (!mov || mov.plays || !decodes(mov)) return null;
  const id = ++ids, { time, sample, frames } = mov, bytes = mov.width * mov.height * 4;
  const uses = new Map(), must = [], waiting = new Map(), known = mov.graphics === 0x100 ? 'straight' : undefined;
  let staff = hire(), local = null, busy = -1, ahead = [], closed = false, silent = null;
  if (staff) { staff.movies++; staff.worker.postMessage({ id, open: { blob, mov, alpha: alpha ?? known } }); } else local = createPictures(blob, mov, alpha ?? known);

  const at = (seconds) => {
    let lo = 0, hi = frames - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (time[mid] <= seconds + SLACK) lo = mid; else hi = mid - 1; }
    return lo;
  };
  const key = (stored) => `${id}/${stored}`, held = (stored) => cache.get(key(stored));
  // Notes what a layer shows, and guesses what it will want next.
  const note = (n, use) => {
    const u = uses.get(use) ?? { n, shown: null }, step = n - u.n;
    if (step) ahead = Math.abs(step) < 4 ? [1, 2, 3].map((k) => n + step * k).filter((k) => k >= 0 && k < frames).slice(0, room < ROOM / 2 ? 3 : 1) : [];
    u.n = n; u.at = performance.now();
    uses.set(use, u);
    return u;
  };
  // The frame to decode now: one that is awaited, one that a layer shows, or one it will show soon.
  function next() {
    if (must.length) return must[0];
    const now = performance.now();
    for (const u of uses.values()) if (now - u.at < REST && !held(sample[u.n])) return u.n;
    while (ahead.length) { const n = ahead.shift(); if (!held(sample[n])) return n; }
    return -1;
  }
  function pump() {
    if (closed || busy >= 0 || (busy = next()) < 0) return;
    const stored = sample[busy];
    if (staff) { silent = setTimeout(fire, SILENT, staff); staff.worker.postMessage({ id, n: stored }); } else local(stored).catch(() => null).then((p) => self.arrived(stored, p));
  }
  const self = {
    shows: (stored, now) => [...uses.values()].some((u) => now - u.at < REST && (sample[u.n] === stored || u.shown === key(stored))),
    arrived(stored, picture) {
      if (closed || busy < 0 || stored !== sample[busy]) { picture?.close?.(); return; }
      clearTimeout(silent);
      const n = busy;
      busy = -1;
      const size = picture ? bytes : 0;
      room += size;
      cache.set(key(stored), { movie: self, stored, picture, bytes: size });
      // A frame that comes late still shows until the right one is there.
      if (picture) for (const u of uses.values()) if (!cache.has(u.shown) || Math.abs(u.n - n) < Math.abs(u.n - u.last)) { u.shown = key(stored); u.last = n; }
      for (const done of waiting.get(stored) ?? []) done(picture);
      waiting.delete(stored);
      const asked = must.findIndex((k) => sample[k] === stored);
      if (asked >= 0) must.splice(asked, 1);
      tidy(); pump(); onFrame?.();
    },
    lost(w) {
      if (staff !== w) return;
      clearTimeout(silent);
      staff = null; busy = -1;
      try { local = createPictures(blob, mov, alpha ?? known); } catch { local = async () => null; }
      pump();
    },
  };
  movies.set(id, self);

  const movie = {
    codec: mov.codec, name: mov.name, width: mov.width, height: mov.height, fps: mov.fps, duration: mov.duration, frames, alpha: mov.alpha,
    // The frame for exactly this moment.
    frameAt(seconds, use = '') {
      const n = at(seconds), stored = sample[n], e = held(stored);
      if (closed) return Promise.resolve(null);
      const u = note(n, use);
      if (e) { keep(key(stored), e); if (e.picture) { u.shown = key(stored); u.last = n; } pump(); return Promise.resolve(e.picture); }
      return new Promise((ok) => { if (!waiting.has(stored)) { waiting.set(stored, []); must.push(n); } waiting.get(stored).push(ok); pump(); });
    },
    // What can be shown right now: the frame itself, or the last one this layer had while the frame is on its way.
    peek(seconds, use = '', still = false) {
      const n = at(seconds), stored = sample[n], e = held(stored), u = still ? uses.get(use) : note(n, use);
      if (still) return cache.get(u?.shown)?.picture ?? e?.picture ?? null;
      if (e?.picture) { keep(key(stored), e); u.shown = key(stored); u.last = n; }
      pump();
      return cache.get(u.shown)?.picture ?? null;
    },
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(silent);
      movies.delete(id);
      for (const [k, e] of [...cache]) if (k.startsWith(`${id}/`)) drop(k, e);
      for (const list of waiting.values()) for (const done of list) done(null);
      if (!staff) return;
      staff.worker.postMessage({ id, close: true });
      staff.movies--;
      if (!movies.size) for (const w of pool.splice(0)) w.worker.terminate();
    },
  };
  for (const t of [0, mov.duration / 2, mov.duration]) if (await movie.frameAt(t, OPENING)) { uses.delete(OPENING); return movie; }
  movie.close();
  return null;
}
