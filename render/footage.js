// Pictures, picture sequences and video for the renderer. Video follows the clock while playing and is exact after `ready`.
import { openMov } from '../import/mov/index.js';

const LONGEST = 2560, PLAYERS = 12, WAIT = 4000;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function decode(blob) {
  if (/svg/.test(blob.type)) return byElement(blob);
  try {
    const full = await createImageBitmap(blob), long = Math.max(full.width, full.height);
    if (long <= LONGEST) return full;
    const k = LONGEST / long, small = await createImageBitmap(full, { resizeWidth: Math.max(1, Math.round(full.width * k)), resizeHeight: Math.max(1, Math.round(full.height * k)), resizeQuality: 'high' });
    full.close(); return small;
  } catch { return byElement(blob); }
}
async function byElement(blob) {
  const url = URL.createObjectURL(blob), im = new Image();
  try { im.src = url; await im.decode(); return im; } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
export const sizeOf = (p) => [p.videoWidth || p.naturalWidth || p.width || 1, p.videoHeight || p.naturalHeight || p.height || 1];

// media: { [asset id]: { blob, type, frames? } }. onFrame is called when a frame that was asked for has arrived.
export function createFootage(assets, media, onFrame) {
  const stills = new Map(), frames = new Map(), players = new Map(), films = new Map(), broken = new Set();
  let resting = null;
  const typeOf = (id) => { const m = media?.[id]; return !m ? null : m.frames?.length ? 'sequence' : m.decoder === 'mov' ? 'film' : /^video\//.test(m.type || m.blob?.type || '') ? 'video' : 'still'; };

  function still(id) {
    if (!stills.has(id)) {
      const e = { picture: null };
      e.done = decode(media[id].blob).then((p) => { e.picture = p; onFrame?.(); }, () => { broken.add(id); onFrame?.(); });
      stills.set(id, e);
    }
    return stills.get(id);
  }
  const rate = (id) => assets?.[id]?.fps || media[id].fps || 25;
  function sequence(id, time) {
    const list = media[id].frames, n = Math.min(list.length - 1, Math.max(0, Math.floor(time * rate(id) + 1e-4))), key = `${id}/${n}`;
    if (!frames.has(key)) {
      const e = { picture: null };
      e.done = decode(list[n]).then((p) => { e.picture = p; onFrame?.(); }, () => { e.bad = true; });
      frames.set(key, e);
      if (frames.size > 60) { const [k, old] = frames.entries().next().value; frames.delete(k); old.done.then(() => old.picture?.close?.()); }
    }
    return frames.get(key);
  }
  function player(id, use) {
    const key = `${id}|${use}`;
    let p = players.get(key);
    if (p) { players.delete(key); players.set(key, p); return p; }
    const video = document.createElement('video');
    Object.assign(video, { muted: true, playsInline: true, preload: 'auto' });
    p = { id, video, url: URL.createObjectURL(media[id].blob), want: 0, seen: 0, fresh: false };
    p.loaded = new Promise((ok) => { video.addEventListener('loadeddata', () => ok(true), { once: true }); video.addEventListener('error', () => { broken.add(id); ok(false); onFrame?.(); }, { once: true }); });
    video.addEventListener('seeked', () => { p.fresh = true; if (!p.exact) onFrame?.(); });
    video.src = p.url;
    p.loaded.then((ok) => ok && onFrame?.());
    players.set(key, p);
    if (players.size > PLAYERS) { const [k, old] = players.entries().next().value; players.delete(k); drop(old); }
    return p;
  }
  function drop(p) { p.video.pause(); p.video.removeAttribute('src'); p.video.load(); URL.revokeObjectURL(p.url); }
  // Video the browser cannot play, decoded frame by frame.
  function film(id) {
    if (!films.has(id)) {
      const e = { movie: null };
      e.done = openMov(media[id].blob, { alpha: assets?.[id]?.alphaMode, onFrame }).catch(() => null).then((m) => { if (films.get(id) !== e) return m?.close(); if (!m) broken.add(id); e.movie = m; return onFrame?.(); });
      films.set(id, e);
    }
    return films.get(id);
  }
  // Time in the file itself: a project may play footage at another rate and repeat it.
  function filmTime(id, movie, time) {
    const { fps, loop } = assets?.[id] ?? {}, k = fps && Math.abs(fps / movie.fps - 1) > 0.002 ? fps / movie.fps : 1, at = time * k;
    return loop > 1 && at < loop * movie.duration - 1e-4 ? (at + 1e-4) % movie.duration : at;
  }
  const limit = (p, time) => Math.min(Math.max(0, time), Math.max(0, (p.video.duration || 1e9) - 0.04));
  // Stops running videos soon after nobody asks for new frames.
  function settle() {
    clearTimeout(resting);
    resting = setTimeout(() => { for (const p of players.values()) if (!p.video.paused) { p.video.pause(); if (Math.abs(p.video.currentTime - p.want) > 0.02) p.video.currentTime = p.want; } }, 180);
  }

  return {
    typeOf, broken,
    // While true, videos show the frame they are on.
    frozen: false,
    // The picture for a moment, or null while it is not there.
    picture(id, time, use = '') {
      const type = typeOf(id);
      if (!type || broken.has(id)) return null;
      if (type === 'still') return still(id).picture;
      if (type === 'sequence') return sequence(id, time).picture;
      if (type === 'film') { const { movie } = film(id); return movie?.peek(filmTime(id, movie, time), use, this.frozen) ?? null; }
      const p = player(id, use), { video } = p, now = performance.now(), want = limit(p, time), step = want - p.want, gap = (now - p.seen) / 1000;
      if (video.readyState < 1) { p.want = want; p.seen = now; return null; }
      if (this.frozen) return video.readyState >= 2 ? video : null;
      if (!p.exact && want !== p.want) {
        const running = step > 0 && step < 0.4 && gap < 0.4;
        if (running && !p.still) {
          if (video.paused) { video.playbackRate = Math.min(4, Math.max(0.25, step / Math.max(gap, 0.008))) || 1; video.playbackRate = Math.abs(video.playbackRate - 1) < 0.35 ? 1 : video.playbackRate; video.play().catch(() => { p.still = true; }); }
          if (Math.abs(video.currentTime - want) > 0.15 && !video.seeking) video.currentTime = want;
        } else if (!video.seeking || Math.abs(step) > 0.2) { if (!video.paused) video.pause(); video.currentTime = want; }
        settle();
      }
      p.want = want; p.seen = now;
      return video.readyState >= 2 ? video : null;
    },
    // Resolves when the picture for exactly this moment is decoded.
    async ready(id, time, use = '') {
      const type = typeOf(id);
      if (!type || broken.has(id)) return;
      if (type === 'still') return still(id).done;
      if (type === 'sequence') return sequence(id, time).done;
      if (type === 'film') { await film(id).done; const m = films.get(id)?.movie; if (m) await m.frameAt(filmTime(id, m, time), use); return; }
      const p = player(id, use);
      if (!(await Promise.race([p.loaded, pause(WAIT)]))) return;
      const want = limit(p, time) + 0.001, { video } = p;
      p.exact = true;
      try {
        if (!video.paused) video.pause();
        if (Math.abs(video.currentTime - want) > 0.0005 || video.readyState < 2) {
          const there = new Promise((ok) => video.addEventListener('seeked', ok, { once: true }));
          video.currentTime = want;
          await Promise.race([there, pause(WAIT)]);
          for (let n = 0; video.readyState < 2 && n < 100; n++) await pause(10);
        }
        p.want = limit(p, time);
      } finally { p.exact = false; }
    },
    warm(ids) { return Promise.all(ids.map((id) => (typeOf(id) === 'still' ? still(id).done : typeOf(id) === 'video' ? Promise.race([player(id, '').loaded, pause(WAIT)]) : typeOf(id) === 'sequence' ? sequence(id, 0).done : typeOf(id) === 'film' ? film(id).done : null))); },
    close() { clearTimeout(resting); for (const p of players.values()) drop(p); players.clear(); for (const e of films.values()) e.movie?.close(); films.clear(); for (const e of [...stills.values(), ...frames.values()]) e.picture?.close?.(); stills.clear(); frames.clear(); },
  };
}

// Fills a box with a picture, cutting off what sticks out.
export function cover(ctx, picture, w, h) {
  const [pw, ph] = sizeOf(picture), k = Math.max(w / pw, h / ph), sw = Math.min(pw, w / k), sh = Math.min(ph, h / k);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, (pw - sw) / 2, (ph - sh) / 2, sw, sh, 0, 0, w, h);
}
// Stands in for a file that is not here: a soft gradient with the file's name.
export function placeholder(ctx, w, h, label) {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#8d99ae'); g.addColorStop(0.55, '#6b7690'); g.addColorStop(1, '#4b546c');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  const side = Math.min(w, h), size = Math.max(6, Math.min(side * 0.07, w * 0.05));
  if (side < 24 || !label) return;
  ctx.strokeStyle = 'rgba(255,255,255,.3)'; ctx.lineWidth = Math.max(1, side * 0.004); ctx.setLineDash([]);
  const cx = w / 2, cy = h / 2 - size, r = size * 1.3;
  ctx.beginPath(); ctx.rect(cx - r, cy - r * 0.8, r * 2, r * 1.6); ctx.moveTo(cx - r, cy + r * 0.45); ctx.lineTo(cx - r * 0.35, cy - r * 0.1); ctx.lineTo(cx + r * 0.15, cy + r * 0.35); ctx.lineTo(cx + r * 0.5, cy); ctx.lineTo(cx + r, cy + r * 0.45); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.font = `${size}px Lato, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.letterSpacing = '0px'; ctx.direction = 'ltr';
  let name = label;
  while (name.length > 4 && ctx.measureText(name).width > w * 0.86) name = `${name.slice(0, -4).trimEnd()}…`;
  ctx.fillText(name, cx, cy + r + size * 1.2);
}
