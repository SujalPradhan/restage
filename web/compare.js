import { h, clock, icon } from './dom.js';
import { button, sheet, toast } from './ui.js';
import { forget, instance } from './host.js';
import { SAMPLES, keep, originalOf, remove, runImport, sampleUrl, takeSample } from './importer.js';
import { timeline } from './pipeline.js';

const TYPES = 'image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime';

// The original beside the browser's version, at the same moment. `kept` remembers what was added while the project is open. `back` returns from the example.
export function compare(pkg, T, kept, { back, onclose } = {}) {
  let alive = true, url = null, video = null;
  const app = pkg.app === 'MOGRT' ? 'Premiere Pro' : pkg.app, moment = h('span', {}), when = h('span', {}), real = kept.shot?.original ? kept.shot : null, badge = h('span', { class: 'badge' });
  const box = sheet(back ? `A real example: ${pkg.name} by ${real.by}` : 'Compare with the original', { cls: 'wide versus', onclose: () => { alive = false; clear(); onclose?.(); } });
  const canvas = h('canvas', { width: T.canvas.width, height: T.canvas.height, role: 'img', 'aria-label': 'Drawn in the browser' }), ctx = canvas.getContext('2d'), frame = h('div', { class: 'original' }), note = h('p', { class: 'versus-note', role: 'status' });
  const time = h('input', { type: 'range', class: 'scrub', min: 0, max: Math.max(0, T.duration - 0.001), step: 'any', value: kept.time ?? pkg.manifest.posterTime ?? T.duration / 2, 'aria-label': 'Moment', oninput: () => draw() }), lanes = timeline(pkg.scene, { duration: T.duration, seek: (t) => { time.value = t; draw(); }, numbers: true }), stamp = h('span', { class: 'stamp' });
  const file = h('input', { type: 'file', accept: TYPES, class: 'sr', tabIndex: -1, 'aria-label': 'The original', onchange: () => { const f = file.files[0]; file.value = ''; if (f) take(f); } });
  const pair = h('div', { class: `pair${T.canvas.height > T.canvas.width ? ' tall' : ''}${real?.close ? ' close' : ''}` }, h('figure', {}, h('figcaption', {}, 'Original', badge), frame), h('figure', {}, h('figcaption', {}, 'In the browser'), canvas));
  const large = button('Enlarge the original', { hidden: true, onclick: () => { const on = pair.classList.toggle('one'); large.lastChild.textContent = on ? 'Side by side' : 'Enlarge the original'; } });
  // Until there is an original, its place shows what to capture, with the project's own layers.
  const how = h('p', { class: 'versus-how' }, `Open the project in ${app}, go to `, when, ' and take a screenshot of the whole window. Then add it here. It stays on this computer.');
  const guide = h('div', { class: 'example' }, h('div', { class: 'example-view' }, icon('image'), h('strong', {}, `Your ${app} screenshot goes here`), h('small', {}, 'The same moment, ', moment, ', with these layers in view')), lanes.el);
  const credit = real && h('p', { class: 'versus-how' }, `${real.by} made this in After Effects and published the project with this video. Both sides show the same moment, zoomed in, so move the slider to check. `, h('a', { href: real.from, target: '_blank', rel: 'noopener' }, 'See where it comes from'));
  const other = back ? button('Back to your project', { ic: 'back', onclick: () => { box.close(); back(); } }) : !real && button('See a real example', { ic: 'play', onclick: async () => { other.disabled = true; try { await example(() => compare(pkg, T, kept), () => { const wanted = alive; box.close(); return wanted; }); } catch { other.disabled = false; toast('The example could not be opened. Try again.'); } } });
  const empty = () => { frame.replaceChildren(guide); badge.textContent = 'Example, not a screenshot'; badge.hidden = how.hidden = false; };
  function clear() { if (url) URL.revokeObjectURL(url); if (video) { video.removeAttribute('src'); video.load(); } url = video = null; }
  function sync() { if (!video?.readyState) return; const t = Number(time.value); video.currentTime = Math.min(t, video.duration); note.textContent = t > video.duration + 0.1 ? 'The original ends before this moment.' : ''; }
  function draw() {
    const t = kept.time = Number(time.value); stamp.textContent = `${clock(t)} / ${clock(T.duration)}`; moment.textContent = when.textContent = clock(t); lanes.time(t); time.style.setProperty('--p', `${(t / Number(time.max || 1)) * 100}%`); sync();
    const paint = () => { if (!alive || kept.time !== t) return; T.seek(t); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(T.canvas, 0, 0); };
    paint(); T.ready?.(t).then(paint).catch(() => {});
  }
  function take(blob) {
    clear(); note.textContent = ''; url = URL.createObjectURL(blob);
    const moving = blob.type.startsWith('video/') || /\.(mp4|mov|webm)$/i.test(blob.name ?? ''), el = moving ? h('video', { muted: true, playsInline: true, preload: 'auto', onloadeddata: sync }) : h('img', { alt: 'The original' });
    el.addEventListener('error', () => { if (!alive || !frame.contains(el)) return; clear(); kept.blob = null; empty(); large.hidden = true; note.textContent = 'That file could not be shown. Try a PNG, JPEG or MP4.'; });
    if (moving) video = el; kept.blob = blob; frame.replaceChildren(el); how.hidden = true; badge.hidden = !real; badge.textContent = real ? `${real.by}'s own video` : ''; large.hidden = false; el.src = url;
  }
  box.body.append(pair, h('div', { class: 'versus-time' }, time, stamp), h('div', { class: 'versus-tools' }, other, !real && button('Add the original', { ic: 'upload', onclick: () => file.click() }), kept.shot && h('a', { class: 'btn', href: sampleUrl(kept.shot).href, download: kept.shot.file }, icon('download'), h('span', {}, 'Download the project')), file, large, note), credit || how);
  if (!real) empty(); draw();
  const own = kept.blob ?? pkg.media.preview?.blob;
  if (own) take(own); else if (kept.shot) originalOf(kept.shot).then((b) => { if (alive && b && !kept.blob) take(b); else if (alive && real && !b) note.textContent = 'The original could not be loaded. Check the connection and try again.'; });
}

// A project published with its designer's own video, opened beside it. Nothing of it stays in the visitor's uploads.
export async function example(back = () => {}, ready = () => true) {
  const s = SAMPLES.find((x) => x.original), [pkg, blob] = await Promise.all([takeSample(s).then((files) => runImport(files, {})), originalOf(s)]), done = () => forget(pkg.id); pkg.name = s.name;
  try { await keep(pkg); const { T } = await instance(pkg.id); if (ready()) return compare(pkg, T, { shot: s, blob }, { back, onclose: done }); } catch (e) { done(); throw e; } finally { await remove(pkg.id).catch(() => {}); }
  return done();
}
