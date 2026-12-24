import { h, clock, icon } from './dom.js';
import { button, sheet } from './ui.js';
import { adobeShot } from './importer.js';

const TYPES = 'image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime';

// The original beside the browser's version, at the same moment. `kept` remembers what was added while the project is open.
export function compare(pkg, T, kept) {
  let alive = true, url = null, video = null;
  const box = sheet('Compare with the original', { cls: 'wide versus', onclose: () => { alive = false; clear(); } });
  const canvas = h('canvas', { width: T.canvas.width, height: T.canvas.height, role: 'img', 'aria-label': 'Drawn in the browser' }), ctx = canvas.getContext('2d'), frame = h('div', { class: 'original' }), note = h('p', { class: 'versus-note', role: 'status' });
  const time = h('input', { type: 'range', class: 'scrub', min: 0, max: Math.max(0, T.duration - 0.001), step: 'any', value: kept.time ?? pkg.manifest.posterTime ?? T.duration / 2, 'aria-label': 'Moment', oninput: () => draw() }), stamp = h('span', { class: 'stamp' });
  const file = h('input', { type: 'file', accept: TYPES, class: 'sr', tabIndex: -1, 'aria-label': 'The original', onchange: () => { const f = file.files[0]; file.value = ''; if (f) take(f); } });
  const pair = h('div', { class: 'pair' }, h('figure', {}, h('figcaption', {}, 'Original'), frame), h('figure', {}, h('figcaption', {}, 'In the browser'), canvas));
  const large = button('Enlarge the original', { hidden: true, onclick: () => { const on = pair.classList.toggle('one'); large.lastChild.textContent = on ? 'Side by side' : 'Enlarge the original'; } });
  const empty = () => frame.replaceChildren(h('div', { class: 'blank' }, icon('compare'), h('strong', {}, 'Add a screenshot or video from the Adobe app'), h('small', {}, 'It stays on this computer.')));
  function clear() { if (url) URL.revokeObjectURL(url); if (video) { video.removeAttribute('src'); video.load(); } url = video = null; }
  function sync() { if (!video?.readyState) return; const t = Number(time.value); video.currentTime = Math.min(t, video.duration); note.textContent = t > video.duration + 0.1 ? 'The original ends before this moment.' : ''; }
  function draw() {
    const t = kept.time = Number(time.value); stamp.textContent = `${clock(t)} / ${clock(T.duration)}`; time.style.setProperty('--p', `${(t / Number(time.max || 1)) * 100}%`); sync();
    const paint = () => { if (!alive || kept.time !== t) return; T.seek(t); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(T.canvas, 0, 0); };
    paint(); T.ready?.(t).then(paint).catch(() => {});
  }
  function take(blob) {
    clear(); note.textContent = ''; url = URL.createObjectURL(blob);
    const moving = blob.type.startsWith('video/') || /\.(mp4|mov|webm)$/i.test(blob.name ?? ''), el = moving ? h('video', { muted: true, playsInline: true, preload: 'auto', onloadeddata: sync }) : h('img', { alt: 'The original' });
    el.addEventListener('error', () => { if (!alive || !frame.contains(el)) return; clear(); kept.blob = null; empty(); large.hidden = true; note.textContent = 'That file could not be shown. Try a PNG, JPEG or MP4.'; });
    if (moving) video = el; kept.blob = blob; frame.replaceChildren(el); large.hidden = false; el.src = url;
  }
  box.body.append(pair, h('div', { class: 'versus-time' }, time, stamp), h('div', { class: 'versus-tools' }, button('Add the original', { ic: 'upload', onclick: () => file.click() }), file, large, note));
  empty(); draw();
  const own = kept.blob ?? pkg.media.preview?.blob;
  if (own) take(own); else if (kept.shot) adobeShot(kept.shot).then((b) => { if (alive && b && !kept.blob) take(b); });
}
