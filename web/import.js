import { h, $, $$, icon, calm, clock, debounce, say } from './dom.js';
import { button, byKeyboard, menuItem, popover, sheet, toast, wordmark } from './ui.js';
import { glass } from './glass.js';
import { instance, forget, isImport } from './host.js';
import { supply, uploadOf, urlOf } from './store.js';
import { ambient } from './ambient.js';
import { measure } from './fields.js';
import { offers, plural, seconds, strip, timeline } from './pipeline.js';
import { conversion, live } from './stages.js';
import { compare, example } from './compare.js';
import { PROJECT, SAMPLES, fieldsOf, inspect, sampleUrl, fromDrop, fromInput, hasSample, holdsFiles, keep, mediaRefs, open as openSaved, remove, runImport, runRebuild, takeSample } from './importer.js';

const ACCEPT = '.aep,.aet,.prproj,.mogrt,.zip', MEDIA = 'image/*,video/*,audio/*,.ttf,.otf,.woff,.woff2,.psd,.ai';
const FONT_FILES = '.ttf,.otf,.woff,.woff2';
const sentence = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const hexOf = (v) => (/^#[\da-f]{6}/i.test(v) ? String(v).slice(0, 7) : null);

// Lets a file be dropped anywhere on the page. Places that take one kind of file stop the event before it gets here.
export function dropAnywhere(text, take, signal) {
  const veil = glass(h('div', { class: 'veil', hidden: true, 'aria-hidden': 'true' }, icon('upload'), h('strong', {}, text)), 12);
  document.body.append(veil); signal.addEventListener('abort', () => veil.remove());
  const on = (t, f) => document.addEventListener(t, f, { signal }); let gone = 0;
  const hide = () => { clearTimeout(gone); veil.hidden = true; };
  on('dragover', (e) => { if (!holdsFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (!$('dialog[open]')) veil.hidden = false; clearTimeout(gone); gone = setTimeout(hide, 220); });
  on('drop', async (e) => { if (!holdsFiles(e)) return; e.preventDefault(); hide(); if ($('dialog[open]')) return; const files = await fromDrop(e.dataTransfer); if (files.length) take(files); });
}

const card = (art, title, kids) => glass(h('li', { class: 'stop' }, h('span', { class: 'orb', 'aria-hidden': 'true' }, icon(art)), h('h3', {}, title), kids), 8);
const lines = (list) => h('ul', {}, list.map((t) => h('li', {}, t)));
function journeyFigure() {
  const kinds = [['After Effects', '.aep .aet'], ['Premiere Pro', '.prproj'], ['Motion graphics', '.mogrt'], ['With its media', '.zip or a folder']];
  return h('ol', { class: 'flow' },
    card('file', 'Your file', h('dl', {}, kinds.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))),
    card('layers', 'What we read', lines(['Scenes and layers', 'Movement and timing', 'Words, fonts and colours', 'Pictures, video and sound'])),
    card('sliders', 'What you can change', lines(['The words', 'Pictures and logos', 'Colours and sound', 'Sizes and switches'])),
    card('play', 'Your video', lines(['An MP4 to download', 'Landscape, square, vertical', 'One for each brand'])));
}
function limits() {
  const s = sheet('What works, and what does not', { cls: 'limits' }), row = (ic, title, text) => h('li', {}, icon(ic), h('span', {}, h('strong', {}, title), h('small', {}, text)));
  s.body.append(h('ul', { class: 'terms' },
    row('image', 'Bring the pictures and video too', 'A project only points to its media. Drop the folder or a .zip, or add the missing files after.'),
    row('type', 'Fonts come from you', 'A font that is not on this computer is replaced with a close one until you add its file.'),
    row('sliders', 'Some effects look different', 'Paid plug-ins and a few effects cannot run here. You get a list of anything left out.'),
    row('compare', 'Other shapes keep the whole picture', 'The original shape stays exact. The others place it on a soft backdrop.'),
    row('download', 'You get a video, not a project', 'Exports are MP4, up to 1920 pixels on the long side. Nothing is written back to your project.'),
    row('lock', 'It stays with you', 'Your file is read inside this browser. Nothing is uploaded, and you can delete it at any time.')));
}

// ctx: { id, files, go(hash, canvas) }
export async function importer(ctx) {
  const off = new AbortController(), on = (t, e, f) => t.addEventListener(e, f, { signal: off.signal }), pops = [];
  let alive = true, pkg = null, job = null, show = null, tab = 'edit', last = null, dirty = false, heading = '', view = null, reference = {};
  const paced = () => localStorage.getItem('restage.steps') !== 'off';
  const el = h('div', { class: 'importer' });
  const pickFile = h('input', { type: 'file', class: 'sr', tabIndex: -1, multiple: true, accept: `${ACCEPT},${MEDIA}`, 'aria-label': 'Choose a file', onchange: () => took(pickFile) });
  const pickFolder = h('input', { type: 'file', class: 'sr', tabIndex: -1, webkitdirectory: true, 'aria-label': 'Choose a folder', onchange: () => took(pickFolder) });
  const took = (input) => { const f = fromInput(input.files); input.value = ''; if (f.length) begin(f); };
  const back = () => glass(h('div', { class: 'cap round' }, h('a', { href: '#/', class: 'btn only', 'aria-label': 'All templates', title: 'All templates', onclick: (e) => { e.preventDefault(); ctx.go('#/'); } }, icon('back'))), 3);
  const put = (state, ...kids) => { el.dataset.state = state; document.body.dataset.stage = state; el.replaceChildren(...kids.flat().filter(Boolean), pickFile, pickFolder); };
  const title = (name) => { heading = name; document.title = `${name} · Restage`; };

  /* Before a file */
  function start() {
    halt(); pkg = null; title('Upload your own');
    const samples = h('ul', { class: 'samples' }), shelf = h('section', { class: 'shelf' }, h('h2', {}, 'No file at hand? Try one of these'), samples);
    const drop = glass(h('div', { class: 'dropper' },
      h('div', { class: 'fan', 'aria-hidden': 'true' }, [['.aep', 'layers'], ['.mogrt', 'sliders'], ['.prproj', 'project']].map(([t, a]) => h('span', {}, icon(a), h('b', {}, t)))),
      h('strong', {}, 'Drop your project here'),
      h('div', { class: 'actions' }, button('Choose a file', { kind: 'primary', onclick: () => pickFile.click() }), button('Choose a folder', { ic: 'folder', onclick: () => pickFolder.click() })),
      h('p', {}, 'Add its pictures, video, sound and fonts too, if you have them.')), 9);
    drop.addEventListener('click', (e) => { if (!e.target.closest('button')) pickFile.click(); });
    const pace = h('input', { type: 'checkbox', class: 'tick', checked: paced(), onchange: () => localStorage.setItem('restage.steps', pace.checked ? 'on' : 'off') });
    put('start', h('header', { class: 'bar' }, back(), wordmark(), h('label', { class: 'pace' }, pace, 'Show each step')),
      h('div', { class: 'hero' },
        h('div', { class: 'pitch' }, h('h1', {}, 'Bring your own project.'), h('p', { class: 'lead' }, 'After Effects, Premiere Pro or a motion graphics template. It opens here, ready to edit.'), h('p', { class: 'safe' }, icon('lock'), 'Nothing leaves your computer.'), shelf),
        drop),
      h('section', { class: 'path', 'aria-label': 'How it works' }, journeyFigure(), h('p', { class: 'path-foot' }, button('What works, and what does not', { kind: 'text', onclick: limits }))));
    samples.append(...SAMPLES.map((s) => {
      const b = h('button', { type: 'button', class: 'sample', onclick: () => open() }, h('span', { class: 'orb', 'aria-hidden': 'true' }, icon(s.art)), h('span', { class: 'grow' }, s.name, h('small', {}, s.app)), icon('arrow')), label = `Download the original ${s.name} project`, li = h('li', {}, b, h('a', { class: 'btn only quiet', href: sampleUrl(s).href, download: s.file, 'aria-label': label, title: label }, icon('download')));
      const open = async (tour) => { b.disabled = true; try { const files = await takeSample(s); if (alive) return begin(files, s.name, undefined, tour); } catch (e) { b.disabled = false; toast(e.message); } };
      if (s === SAMPLES[0]) live.sample = () => open(true);
      hasSample(s).then((yes) => { if (!yes) { li.remove(); shelf.hidden = !samples.childElementCount; } });
      return li;
    }));
  }

  /* While it is read. Steps are shown as they happen, slowed only enough to be read. */
  async function begin(files, name, choose, tour) {
    halt(); last = [files, name, choose]; tab = 'edit'; reference = { shot: SAMPLES.find((x) => x.name === name) };
    const steady = tour || paced();
    const mine = job = new AbortController(), project = files.find((f) => (choose ? f.path === choose : PROJECT.test(f.name))), label = name ?? project?.name ?? plural(files.length, 'file');
    const stages = steady ? conversion({ auto: !tour }) : null, line = stages?.line ?? strip(), now = h('p', { class: 'now' }, 'Opening the file'), screen = frameFor(16 / 9);
    if (stages) { view = live.view = stages; }
    screen.stage.append(h('div', { class: 'loading-card' }, h('span', { class: 'ring', 'aria-hidden': 'true' }), now, h('small', {}, label), button('Cancel', { onclick: () => { mine.abort(); start(); } })));
    title(label);
    put('run', h('header', { class: 'bar' }, h('div', { class: 'left' }, back(), h('div', { class: 'title' }, h('strong', {}, label), h('small', {}, 'Reading your file')))),
      ...(stages ? stagePage(stages) : [h('div', { class: 'work' }, screen.wrap, glass(h('div', { class: 'strip-box' }, line.el), 6)),
        glass(h('aside', { class: 'panel waiting', 'aria-hidden': 'true' }, h('div', { class: 'bones' }, Array.from({ length: 7 }, () => h('i', {})))), 9)]));
    if (!stages) screen.watch(); say(`Reading ${label}`);

    let stored = null, spare = calm() || stages ? 0 : 1300, tail = Promise.resolve(), at = 0;
    const steps = new Map(), onStep = (s) => {
      if (!s?.id) return;
      steps.set(s.id, { ...s });
      tail = tail.then(async () => {
        if (mine.signal.aborted) return;
        const over = s.state !== 'run';
        if (over) { const wait = Math.max(0, Math.min(spare, 190 - (performance.now() - at))); if (wait) { spare -= wait; await new Promise((r) => setTimeout(r, wait)); } } else { at = performance.now(); now.textContent = s.label ?? ''; }
        if (mine.signal.aborted) return;
        line.set({ ...s, detail: s.state === 'fail' ? '' : s.detail });
        if (over && s.state !== 'fail' && !stages) say(`${s.label ?? ''}${s.detail ? `. ${s.detail}` : ''}`);
      });
    };
    try {
      const onInspect = stages ? async (id, found) => { await tail; if (!mine.signal.aborted) await stages.checkpoint(id, found, steps.get(id)); } : undefined;
      const next = await runImport(files, { onInspect, onStep: (s) => { if (s.id !== 'preview') onStep(s); }, choose, signal: mine.signal });
      if (mine.signal.aborted) return;
      if (name) { next.name = name; if (next.manifest) next.manifest.name = name; }
      onStep({ id: 'preview', state: 'run', label: 'Playing the video' });
      stored = next.id; const T = await firstLook(next, mine.signal); if (!T) return;
      onStep(next.report.steps.at(-1)); await tail;
      if (mine.signal.aborted) return;
      stored = null; pkg = next; history.replaceState(null, '', `#/import/${next.id}`);
      if (stages && !stages.over) { stages.add('preview', { T, scene: next.scene, time: next.manifest.posterTime ?? T.duration / 2 }, steps.get('preview')); stages.start('preview'); await stages.done; if (mine.signal.aborted) return; }
      job = null; result(T);
      say(`${pkg.name} is ready. ${offers(pkg.manifest).join(', ') || 'Nothing in it can be edited'}.`);
    } catch (e) {
      await tail; if (mine.signal.aborted) return;
      job = null; for (const s of steps.values()) if (s.state === 'run') line.set({ id: s.id, state: 'fail' });
      failed(e, line, label);
    } finally { if (view === stages) { stages?.destroy(); view = live.view = null; } if (stored) { forget(stored); remove(stored).catch(() => {}); } }
  }
  const stagePage = (v) => [h('div', { class: 'work' }, glass(v.el, 9), v.nav, glass(h('div', { class: 'strip-box' }, v.line.el), 6)), glass(v.panel, 9)];
  // Goes through the stages again for a project that is already open.
  async function review(T, step = 'open') {
    show?.stop(); show = null; const mine = job = new AbortController(), v = view = live.view = conversion({ auto: false });
    put('run', h('header', { class: 'bar' }, h('div', { class: 'left' }, back(), h('div', { class: 'title' }, h('strong', {}, pkg.name), h('small', {}, 'How it was read')))), ...stagePage(v));
    for (const s of pkg.report.steps) v.add(s.id, s.id === 'preview' ? { T, scene: pkg.scene, time: pkg.manifest.posterTime ?? T.duration / 2 } : await inspect(s.id, pkg), s);
    if (mine.signal.aborted) return; v.start(step); await v.done; if (mine.signal.aborted || !alive) return;
    v.destroy(); view = live.view = null; job = null; result(T);
  }
  const lengthOf = (T) => `${seconds(T.duration)}, ${T.canvas.width} x ${T.canvas.height}`;
  // Stores the project, because its picture is drawn from what is stored, and keeps a small picture of it.
  async function firstLook(next, signal) {
    await keep(next);
    const { T } = await instance(next.id); if (signal?.aborted) return null;
    await still(T, next);
    next.report.steps = [...(next.report.steps ?? []).filter((s) => s.id !== 'preview'), { id: 'preview', state: 'done', label: 'Ready', detail: lengthOf(T) }];
    await keep(next); return T;
  }
  async function still(T, next) {
    const t = next.manifest.posterTime ?? T.duration / 2; T.seek(t); await T.ready?.(t); T.seek(t);
    const c = h('canvas', { width: 480, height: 270 }), x = c.getContext('2d');
    const lay = (fit) => { const k = Math[fit](480 / T.canvas.width, 270 / T.canvas.height), w = T.canvas.width * k, hh = T.canvas.height * k; x.drawImage(T.canvas, (480 - w) / 2, (270 - hh) / 2, w, hh); };
    x.fillStyle = '#14181c'; x.fillRect(0, 0, 480, 270); x.filter = 'blur(18px) brightness(.8)'; lay('max'); x.filter = 'none'; lay('min');
    next.thumb = c.toDataURL('image/jpeg', 0.8);
  }

  function failed(e, line, label) {
    const known = e?.name === 'ImportError', text = known ? e.message : 'Something in this file could not be read.';
    const words = h('h1', { tabIndex: -1 }, 'That file did not open');
    title('That file did not open');
    put('failed', h('header', { class: 'bar' }, back(), wordmark()),
      h('div', { class: 'sorry', role: 'alert' }, words, h('p', { class: 'lead' }, text), h('p', {}, (known && e.hint) || (known ? 'Try another project, or start from one of the samples.' : 'Open it in the app it came from, save a new copy, and try that one.')), label && h('p', { class: 'which' }, icon('file'), label),
        h('div', { class: 'actions' }, button('Choose another file', { kind: 'primary', onclick: () => pickFile.click() }), last && button('Try again', { onclick: () => begin(...last) }), button('Try a sample', { onclick: () => start() }))),
      line && glass(h('div', { class: 'strip-box' }, line.el), 6));
    if (!known) console.warn(e);
    words.focus();
  }

  /* The stage, sized to the picture */
  function frameFor(r) {
    const stage = h('div', { class: 'stage' }), wrap = h('div', { class: 'stage-wrap' }, stage);
    const api = { stage, wrap, ratio: r, transport: null, fit() { const a = wrap.getBoundingClientRect(), w = Math.floor(Math.min(a.width, a.height * api.ratio)); if (!w) return; stage.style.width = `${w}px`; stage.style.height = `${Math.round(w / api.ratio)}px`; api.transport?.style.setProperty('--slack', getComputedStyle(wrap).position === 'sticky' ? '0px' : `${Math.max(0, Math.floor((a.height - w / api.ratio) / 2))}px`); }, watch() { sizer.disconnect(); sizer.observe(wrap); sized = api; api.fit(); } };
    return api;
  }
  let sized = null; const sizer = new ResizeObserver(() => sized?.fit());

  /* The result */
  function result(T) {
    show?.stop(); supply(mediaRefs(pkg));
    const m = () => pkg.manifest;
    const canvas = h('canvas', { class: 'screen', role: 'img', 'aria-label': `${pkg.name}, preview`, width: T.canvas.width, height: T.canvas.height }), ctx2 = canvas.getContext('2d'), screen = frameFor(T.canvas.width / T.canvas.height);
    const spot = h('div', { class: 'spot', 'aria-hidden': 'true', hidden: true }, h('span', {}));
    screen.stage.append(canvas, spot);
    const scrub = h('input', { type: 'range', class: 'scrub', min: 0, max: T.duration, step: 1 / 30, 'aria-label': 'Position', oninput: () => { hold(); glide = null; time = Number(scrub.value); draw(); } }), stamp = h('span', { class: 'stamp' });
    const run = button('Play', { ic: 'play', kind: 'only', hint: 'Play (Space)', onclick: () => toggle() });
    const music = m().slots.find((s) => s.type === 'audio' && s.default), audio = new Audio(); audio.loop = true; audio.volume = 0.8;
    const loud = button('Turn sound on', { ic: 'mute', kind: 'only', onclick: () => { sound = !sound; face(loud, sound ? 'sound' : 'mute', sound ? 'Turn sound off' : 'Turn sound on'); if (sound) { audio.src ||= new URL(urlOf(music.default), T.canvas.ownerDocument.baseURI).href; if (playing) hear(); } else audio.pause(); } });
    const face = (b, art, label) => { b.replaceChildren(icon(art)); b.setAttribute('aria-label', label); b.title = label; };
    const layersBtn = button('Show the layers', { ic: 'layers', kind: 'only', hint: 'Show the layers', onclick: () => fold() });
    const transport = glass(h('div', { class: 'transport' }, run, h('div', { class: 'track' }, scrub), stamp, music && loud, layersBtn), 2.5);
    screen.transport = transport;
    let time = 0, playing = false, going = true, raf = 0, before = 0, glide = null, sound = false, lanes = null, dirtyFrame = true;

    const hear = () => { audio.currentTime = time % (audio.duration || 1e9); audio.play().catch(() => {}); };
    const draw = () => { dirtyFrame = true; raf ||= requestAnimationFrame(frame); };
    function paint() {
      if (canvas.width !== T.canvas.width || canvas.height !== T.canvas.height) { canvas.width = T.canvas.width; canvas.height = T.canvas.height; screen.ratio = canvas.width / canvas.height; screen.fit(); }
      ctx2.clearRect(0, 0, canvas.width, canvas.height); ctx2.drawImage(T.canvas, 0, 0); ambient(canvas);
    }
    function frame(now) {
      raf = 0; if (!going) return;
      const dt = Math.min(0.25, Math.max(0, now - before) / 1000); before = now;
      if (glide) { const k = Math.min(1, (now - glide.at) / 380); time = glide.from + (glide.to - glide.from) * (1 - (1 - k) ** 3); if (k === 1) glide = null; dirtyFrame = true; } else if (playing) { time += dt; if (time >= T.duration) { time = 0; if (sound) hear(); } dirtyFrame = true; }
      if (dirtyFrame) {
        dirtyFrame = false; T.seek(time); paint(); lanes?.time(time); if (drawnShort() !== shorts) { shorts = drawnShort(); count(); if (tab === 'notes') pick('notes'); }
        scrub.value = time; scrub.style.setProperty('--p', `${(time / T.duration) * 100}%`); stamp.textContent = `${clock(time)} / ${clock(T.duration)}`; scrub.setAttribute('aria-valuetext', `${time.toFixed(1)} of ${T.duration.toFixed(1)} seconds`);
        if (T.ready && !playing && !glide) { const t = time; T.ready(t).then(() => { if (going && !playing && t === time) { T.seek(t); paint(); } }).catch(() => {}); }
      }
      if (playing || glide) raf = requestAnimationFrame(frame);
    }
    const start_ = () => { playing = true; glide = null; before = performance.now(); unspot(); face(run, 'pause', 'Pause'); if (sound) hear(); draw(); };
    const hold = () => { if (!playing) return; playing = false; audio.pause(); face(run, 'play', 'Play'); };
    const toggle = () => (playing ? hold() : start_());
    function goTo(t) { if (t == null) return; hold(); t = Math.max(0, Math.min(T.duration - 0.01, t)); if (Math.abs(t - time) < 0.02) return; if (calm()) time = t; else glide = { from: time, to: t, at: performance.now() }; draw(); }
    canvas.addEventListener('click', toggle);

    /* Where a field shows: the part of the picture that changes when the field does */
    const boxes = new Map(); let wanted = null;
    const unspot = () => { wanted = null; spot.hidden = true; lanes?.mark([]); };
    const timeOf = (s) => s.time ?? m().groups.find((g) => g.label === s.group)?.time;
    function point(s) {
      if (wanted === s.id) return; unspot(); wanted = s.id; goTo(timeOf(s)); lanes?.mark(s.target?.refs);
      box(s).then((b) => { if (!going || wanted !== s.id || !b) return; spot.firstChild.textContent = s.label; for (const [k, v] of Object.entries(b)) spot.style[k] = `${v}%`; spot.classList.toggle('low', b.top < 9); spot.hidden = false; }).catch(() => {});
    }
    let queue = Promise.resolve();
    function box(s) {
      if (!boxes.has(s.id)) boxes.set(s.id, queue = queue.catch(() => {}).then(async () => {
        if (!going || wanted !== s.id) { boxes.delete(s.id); return null; }
        const other = { text: '', color: (hexOf(s.default) ?? '#000000') === '#ff00ff' ? '#00ff00' : '#ff00ff', image: '' }[s.type]; if (other === undefined || other === s.default) return null;
        const B = (await instance(pkg.id, 'bench')).T, t = timeOf(s) ?? 0, W = 240, H = Math.max(2, Math.round((W * T.canvas.height) / T.canvas.width)), c = h('canvas', { width: W, height: H }), x = c.getContext('2d', { willReadFrequently: true });
        const look = async (v) => { await B.apply(v, { format: m().formats?.[0] }); B.seek(t); await B.ready?.(t); B.seek(t); x.clearRect(0, 0, W, H); x.drawImage(B.canvas, 0, 0, W, H); return x.getImageData(0, 0, W, H).data; };
        const a = await look({}), b = await look({ [s.id]: other }); let l = W, r = -1, u = H, d = -1;
        for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]) > 36) { const p = i / 4, px = p % W, py = (p / W) | 0; if (px < l) l = px; if (px > r) r = px; if (py < u) u = py; if (py > d) d = py; }
        if (r < 0) return null;
        const pad = 2.5; l = Math.max(0, l - pad); u = Math.max(0, u - pad); r = Math.min(W, r + 1 + pad); d = Math.min(H, d + 1 + pad);
        return { left: (l / W) * 100, top: (u / H) * 100, width: ((r - l) / W) * 100, height: ((d - u) / H) * 100 };
      }));
      return boxes.get(s.id);
    }

    /* Layers */
    const line = strip({ open: { label: 'How the file was opened', run: () => review(T, 'open') }, read: { label: 'What is in the project', run: () => review(T, 'read') }, layers: { label: 'Show the layers', run: () => fold() }, fields: { label: 'What you can edit', run: () => pick('edit', true) }, media: { label: 'Files', run: () => pick('files', true) }, fonts: { label: 'Fonts', run: () => pick('fonts', true) }, preview: { label: 'Play from the start', run: () => { time = 0; start_(); } } });
    line.fill(pkg.report.steps);
    const drawer = h('div', { class: 'drawer', hidden: true });
    function fold(open = drawer.hidden) {
      drawer.hidden = !open; el.classList.toggle('deep', open); face(layersBtn, 'layers', open ? 'Hide the layers' : 'Show the layers'); layersBtn.setAttribute('aria-expanded', String(open)); line.pressed('layers', open);
      if (open && !lanes) { lanes = timeline(pkg.scene, { duration: T.duration, seek: (t) => goTo(t) }); drawer.replaceChildren(glass(h('div', { class: 'drawer-in' }, lanes.el), 9)); lanes.time(time); }
    }
    layersBtn.setAttribute('aria-expanded', 'false');

    /* The side panel */
    const TABS = [['edit', 'Edit', () => fields()], ['files', 'Files', () => files()], ['fonts', 'Fonts', () => fonts()], ['notes', 'Notes', () => notes()]];
    const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'About this project' }, TABS.map(([id, label]) => h('button', { type: 'button', role: 'tab', id: `tab-${id}`, 'aria-controls': 'tab-body', data: { id }, onclick: () => pick(id) }, label, h('small', {}))));
    tabs.addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; const l = $$('[role=tab]', tabs), n = l[(l.findIndex((b) => b.dataset.id === tab) + d + l.length) % l.length]; e.preventDefault(); pick(n.dataset.id); n.focus(); });
    const body = h('div', { class: 'tab-body', id: 'tab-body', role: 'tabpanel', tabIndex: -1 });
    // What the reader reported, then what the picture had to leave out on the frames drawn so far. Missing files have their own list.
    const drawnShort = () => T.scene?.skipped?.length ?? 0; let shorts = 0;
    const issues = () => {
      const out = [...(pkg.report.issues ?? [])];
      for (const i of T.scene?.skipped ?? []) {
        if (/^missing-/.test(i.code)) continue;
        const message = String(i.message).replace(/ \(.*\)$/, ''), effect = /"(.+)"/.exec(message)?.[1], same = out.find((o) => o.message === message);
        if (same) { if (same.drawn) same.count++; } else if (!effect || !out.some((o) => o.message.includes(`"${effect}"`))) out.push({ level: i.level, message, count: 1, drawn: true });
      }
      return out;
    };
    const missing = () => pkg.report.needs ?? [], stand = () => (pkg.report.fonts ?? []).filter((f) => f.status === 'substitute');
    function count() {
      const n = { edit: every.filter(ticked).length, files: missing().length, fonts: stand().length, notes: issues().length };
      for (const b of tabs.children) { const id = b.dataset.id, c = n[id]; b.lastChild.textContent = c || ''; b.toggleAttribute('data-warn', !!c && (id === 'files' || id === 'fonts')); b.setAttribute('aria-selected', String(id === tab)); b.tabIndex = id === tab ? 0 : -1; b.setAttribute('aria-label', `${TABS.find((t) => t[0] === id)[1]}${c ? `, ${{ edit: plural(c, 'field'), files: `${plural(c, 'file')} missing`, fonts: `${plural(c, 'font')} replaced`, notes: plural(c, 'note') }[id]}` : ''}`); }
    }
    function pick(id, focus) { tab = id; count(); unspot(); body.setAttribute('aria-labelledby', `tab-${id}`); body.replaceChildren(...[TABS.find((t) => t[0] === id)[2]()].flat(2).filter(Boolean)); body.scrollTop = 0; if (focus) { body.focus({ preventScroll: true }); body.closest('.panel').scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' }); } }

    const every = fieldsOf(pkg), ticked = (s) => s.included;
    const sampleOf = (s) => {
      if (s.type === 'color') { const i = h('i', { class: 'chip' }); i.style.setProperty('--c', hexOf(s.default) ?? 'transparent'); return i; }
      if (s.type === 'image') { const u = uploadOf(s.default), src = u ? (u.kind === 'image' ? u.url : null) : /^\.\.\//.test(s.default) ? new URL(s.default, T.canvas.ownerDocument.baseURI).href : null; return src ? h('img', { src, alt: '' }) : icon('image'); }
      return icon(s.type === 'audio' ? 'music' : s.type === 'text' ? 'type' : 'sliders');
    };
    const wordsOf = (s) => (s.type === 'text' ? String(s.default ?? '').replace(/\s+/g, ' ') : s.type === 'color' ? hexOf(s.default) ?? '' : s.type === 'number' ? (s.toggle ? (Number(s.default) > 0 ? 'On' : 'Off') : measure(s, s.default)) : uploadOf(s.default)?.name ?? (String(s.default).startsWith('media:') ? 'Missing file' : s.default ? 'In the file' : 'Nothing yet'));
    // Drops the group name from a label shown under that group's heading.
    const short = (s) => { const g = s.group, r = g && s.label.toLowerCase().startsWith(`${g.toLowerCase()} `) ? s.label.slice(g.length + 1) : s.label; return sentence(r); };
    function fields() {
      const list = every;
      if (!list.length) return [h('h2', {}, 'Nothing to edit here'), h('p', { class: 'hint' }, (pkg.report.comps ?? []).length > 1 ? 'No words, pictures or colours show in this composition. Pick another one at the top.' : 'No words, pictures or colours show in this video. You can still change its shape and export it.')];
      const groups = [...new Set(list.map((s) => s.group))].map((label) => [{ label, time: m().groups.find((g) => g.label === label)?.time }, list.filter((s) => s.group === label)]);
      return [h('h2', {}, 'What you can edit'), h('p', { class: 'hint' }, 'Choose one to see where it is. Untick what should stay as it is.'), groups.map(([g, some]) => {
        const all = h('input', { type: 'checkbox', class: 'tick', 'aria-label': `Everything in ${g.label}`, onchange: () => { for (const s of some) s.included = all.checked; for (const r of rows) r(); state(); change(); } });
        const state = () => { const n = some.filter(ticked).length; all.checked = n === some.length; all.indeterminate = n > 0 && n < some.length; count(); };
        const rows = [], items = some.map((s) => {
          const tick = h('input', { type: 'checkbox', class: 'tick', 'aria-label': `${s.label} can be edited`, onchange: () => { s.included = tick.checked; sync(); state(); change(); } });
          const name = h('input', { type: 'text', class: 'rename', value: short(s), maxLength: 60, spellcheck: false, autocomplete: 'off', 'aria-label': `Name of ${s.label}`, onkeydown: (e) => { if (e.key === 'Enter') name.blur(); if (e.key === 'Escape') { name.value = short(s); name.blur(); } }, onblur: () => { const v = name.value.trim(); if (!v || v === short(s)) { name.value = short(s); return; } s.label = v; names[s.id] = v; tick.setAttribute('aria-label', `${v} can be edited`); change(); } });
          const li = h('li', { class: 'field', data: { slot: s.id } }, tick, h('span', { class: 'pic' }, sampleOf(s)), h('span', { class: 'grow' }, name, h('small', { dir: 'auto' }, wordsOf(s))));
          const sync = () => { tick.checked = ticked(s); li.classList.toggle('off', !ticked(s)); }; sync(); rows.push(sync);
          let soon = 0;
          li.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') soon = setTimeout(() => point(s), 130); }); li.addEventListener('pointerleave', () => clearTimeout(soon));
          li.addEventListener('click', (e) => { if (!e.target.closest('.tick')) point(s); }); li.addEventListener('focusin', () => point(s));
          return li;
        });
        const sec = h('section', { class: 'cluster' }, h('header', {}, all, h('h3', {}, g.label), g.time != null && groups.length > 1 && h('button', { type: 'button', class: 'at', 'aria-label': `Go to ${clock(g.time)}`, onclick: () => { unspot(); goTo(g.time); } }, clock(g.time))), h('ul', {}, items));
        state(); return sec;
      })];
    }

    const taker = (item, words, accept, use, multiple = false) => {
      const file = h('input', { type: 'file', class: 'sr', tabIndex: -1, accept, multiple, 'aria-label': `${words} for ${item}`, onchange: () => { const f = fromInput(file.files); file.value = ''; if (f.length) use(f); } });
      const box = h('div', { class: 'taker' }, button(words, { ic: 'upload', onclick: () => file.click() }), file);
      return { box, arm: (li) => { li.addEventListener('dragover', (e) => { if (holdsFiles(e)) { e.preventDefault(); e.stopPropagation(); li.classList.add('over'); } }); li.addEventListener('dragleave', () => li.classList.remove('over')); li.addEventListener('drop', async (e) => { e.preventDefault(); e.stopPropagation(); li.classList.remove('over'); const f = await fromDrop(e.dataTransfer); if (f.length) use(f); }); return li; } };
    };
    const KIND = { image: ['image', 'Picture'], video: ['play', 'Video'], audio: ['music', 'Sound'], sequence: ['image', 'Picture sequence'], psd: ['image', 'Photoshop file'], ai: ['image', 'Illustrator file'] };
    function files() {
      const need = missing(), whyOf = (n) => (n.why ? sentence([n.why, n.hint].filter(Boolean).join('. ')) : ''), shared = [...new Set(need.map(whyOf))].filter((w) => w && need.filter((n) => whyOf(n) === w).length > 1), got = Object.values(pkg.media ?? {}).filter((x) => x?.name);
      return [h('h2', {}, need.length ? 'Needs a file from you' : 'Every file is here'), h('p', { class: 'hint' }, need.length ? `${need.every((n) => n.why) ? 'These came with the project, but cannot be shown.' : 'The project points to these but they did not come with it.'} A soft placeholder stands in until you add them.` : got.length ? 'These came with the project.' : 'This project uses no pictures, video or sound from outside.'),
        shared.map((w) => h('p', { class: 'hint' }, w)), need.length > 1 && taker('all of them', 'Add several files at once', MEDIA, add, true).box,
        need.length > 0 && h('ul', { class: 'asks' }, need.map((n) => { const [art, word] = KIND[n.kind] ?? ['file', 'File'], t = taker(n.file, 'Add', n.kind === 'video' ? 'video/*' : n.kind === 'audio' ? 'audio/*' : 'image/*,.psd,.ai', (f) => add(f.map((x) => ({ ...x, asset: n.asset, for: n.file })))); return t.arm(h('li', {}, h('span', { class: 'pic' }, icon(art)), h('span', { class: 'grow' }, h('span', { class: 'name', title: n.file }, n.file), h('small', {}, n.why ? (shared.includes(whyOf(n)) ? word : whyOf(n)) : n.label && n.label !== word ? `${word}, shown as ${n.label}` : word)), t.box)); })),
        got.length > 0 && [need.length > 0 && h('h3', {}, 'Already here'), h('ul', { class: 'asks quiet' }, got.slice(0, 60).map((x) => h('li', {}, h('span', { class: 'pic' }, icon(/^video/.test(x.type) ? 'play' : /^audio/.test(x.type) ? 'music' : 'image')), h('span', { class: 'grow' }, h('span', { class: 'name', title: x.name }, x.name), h('small', {}, x.width ? `${x.width} x ${x.height}` : x.duration ? seconds(x.duration) : '')))))]];
    }
    const FONT = { exact: 'The same font', local: 'Found on this computer', supplied: 'Added by you' };
    function fonts() {
      const all = Array.isArray(pkg.report.fonts) ? pkg.report.fonts : [];
      return [h('h2', {}, all.length ? stand().length ? 'Some fonts were replaced' : 'Every font is here' : 'No fonts used'), h('p', { class: 'hint' }, stand().length ? 'Add the font file and the words will look as they did.' : all.length ? 'The words look as the designer set them.' : 'There are no words in this composition.'),
        h('ul', { class: 'asks' }, all.map((f) => { const poor = f.status === 'substitute', t = poor && taker(f.family, 'Add the font file', FONT_FILES, (x) => add(x.map((y) => ({ ...y, font: f.postscript })))), li = h('li', { class: poor ? 'tall' : '' }, h('span', { class: 'pic' }, icon('type')), h('span', { class: 'grow' }, h('span', { class: 'name', title: f.postscript }, all.some((o) => o !== f && o.family === f.family) ? `${f.family} ${f.style ?? ''}` : f.family), h('small', {}, poor ? `Shown in ${f.use}` : FONT[f.status] ?? '')), t ? t.box : icon('check')); return t ? t.arm(li) : li; }))];
    }
    const LEVEL = { missing: 'Left out', unsupported: 'Left out', approx: 'Looks a little different', info: 'Good to know' };
    function notes() {
      const all = issues(), by = ['Left out', 'Looks a little different', 'Good to know'].map((t) => [t, all.filter((i) => (LEVEL[i.level] ?? 'Good to know') === t)]).filter((x) => x[1].length);
      return [h('h2', {}, all.length ? 'What looks different' : 'Nothing was left out'), h('p', { class: 'hint' }, all.length ? 'Compared with playing the project in the app it came from.' : 'Everything found in the file is in the video.'),
        by.map(([t, l]) => h('section', { class: 'cluster' }, h('header', {}, h('h3', {}, t)), h('ul', { class: 'said' }, l.slice(0, 80).map((i) => h('li', {}, h('span', { class: 'grow' }, i.message), i.count > 1 && h('small', {}, `${i.count} times`))))))];
    }

    /* Changes. Each one is rebuilt and stored in turn, so the editor always opens the latest. */
    const names = { ...pkg.state?.labels }; let line_ = Promise.resolve(), working = 0;
    const busy = (d) => { working += d; el.classList.toggle('busy', working > 0); };
    const settings = () => ({ include: Object.fromEntries(every.map((s) => [s.id, ticked(s)])), labels: { ...names } });
    const later = debounce(() => apply({}), 350);
    const change = () => { pending = true; later(); };
    let pending = false;
    function apply(patch, { redraw = false } = {}) {
      later.cancel(); pending = false;
      const want = { ...settings(), ...patch }; busy(1);
      return line_ = line_.catch(() => {}).then(async () => {
        const next = await runRebuild(pkg, want); if (!alive) return;
        dirty = true; await keep(next);
        if (!redraw) { pkg = next; const now = new Map(next.manifest.slots.map((s) => [s.id, s])); for (const s of every) { const n = now.get(s.id); if (n) { s.target = n.target; s.time = n.time; } } count(); return; }
        await forget(next.id); dirty = false; const T2 = await firstLook(next); if (!T2 || !alive) return;
        pkg = next; result(T2);
      }).finally(() => busy(-1));
    }
    const sorry = (e) => { if (alive) toast(e?.name === 'ImportError' ? [e.message, e.hint].filter(Boolean).join(' ') : 'That change did not work. Try again.'); if (e?.name !== 'ImportError') console.warn(e); };
    async function add(list) {
      const had = missing().length + stand().length;
      try { await apply({ addFiles: list }, { redraw: true }); const now = (pkg.report.needs ?? []).length + (pkg.report.fonts ?? []).filter((f) => f.status === 'substitute').length; toast(now < had ? `${plural(had - now, 'file')} added` : 'That file is not one this project uses'); } catch (e) { sorry(e); }
    }

    /* Header */
    const comps_ = pkg.report.comps ?? [], current = comps_.find((c) => c.main) ?? comps_[0], comps = current ? [current, ...comps_.filter((c) => c !== current)] : [], others = last ? (pkg.report.choices ?? []).filter((c) => !c.used) : [];
    const compBtn = button(current?.name ?? '', { kind: 'pick' }); compBtn.append(icon('down')); compBtn.setAttribute('aria-label', `Composition: ${current?.name ?? ''}`);
    if (comps.length > 1 || others.length) pops.push(popover(compBtn, (p) => [...comps.slice(0, 200).map((c) => menuItem(c.name, { on: c === current, note: `${c.width} x ${c.height}, ${seconds(c.duration)}, ${plural(c.layers, 'layer')}`, pick: () => { p.close(); if (c !== current) apply({ main: c.id, include: undefined, labels: undefined }, { redraw: true }).catch(sorry); } })), others.length && h('h4', { role: 'none' }, 'Other projects in this upload'), ...others.slice(0, 40).map((c) => menuItem(c.name, { note: c.app, pick: () => { p.close(); begin(last[0], undefined, c.path); } }))].filter(Boolean), { label: 'Composition', menu: true, cls: 'comps' }));
    const openBtn = button('Open in the editor', { kind: 'primary go', onclick: async () => {
      openBtn.disabled = true;
      try { if (pending) await apply({}); else await line_; if (dirty) { await forget(pkg.id); dirty = false; } if (alive) ctx.go(`#/${pkg.id}`, canvas); } catch (e) { openBtn.disabled = false; sorry(e); }
    } });
    title(pkg.name); live.review = (step) => review(T, step); live.id = pkg.id; live.example = (ready) => { hold(); return example(() => compare(pkg, T, reference), ready); };
    put('result', h('header', { class: 'bar' },
      h('div', { class: 'left' }, back(), h('div', { class: 'title' }, h('strong', {}, pkg.name), h('small', {}, `${pkg.app === 'MOGRT' ? 'Motion graphics template (MOGRT)' : pkg.app}, ${T.canvas.width} x ${T.canvas.height}`))),
      comps.length > 1 || others.length ? glass(h('div', { class: 'cap choose' }, compBtn), 3) : h('span', {}),
      h('div', { class: 'right' }, button('Compare', { ic: 'compare', kind: 'again vs', hint: 'Compare with the original', onclick: () => { hold(); compare(pkg, T, reference); } }), button('Another file', { ic: 'upload', kind: 'again', onclick: start }), openBtn)),
      h('div', { class: 'work' }, screen.wrap, transport, glass(h('div', { class: 'strip-box' }, line.el), 6), drawer),
      glass(h('aside', { class: 'panel', 'aria-label': 'About this project' }, tabs, body), 9));
    screen.watch(); pick(tab);
    body.addEventListener('pointerleave', unspot);
    show = { canvas, toggle, hold, take: (list) => (list.some((f) => PROJECT.test(f.name)) ? begin(list) : add(list)), stop() { going = false; hold(); audio.removeAttribute('src'); cancelAnimationFrame(raf); later.cancel(); pops.splice(0).forEach((p) => p.remove()); } };
    time = 0; draw(); if (!calm()) start_(); else goTo(m().posterTime ?? 0);
    if (byKeyboard()) openBtn.focus({ preventScroll: true });
  }

  function halt() { job?.abort(); job = null; view?.destroy(); view = live.view = null; live.review = live.sample = live.example = null; show?.stop(); show = null; }
  dropAnywhere('Drop it anywhere', (files) => (show ? show.take(files) : begin(files)), off.signal);
  on(document, 'keydown', (e) => { if (e.key !== ' ' || !show || $('dialog[open]') || $(':popover-open') || e.target.closest('input:not([type=range]),button,a,[role=treeitem]')) return; e.preventDefault(); show.toggle(); });
  on(document, 'visibilitychange', () => { if (document.hidden) show?.hold(); });

  if (ctx.files) begin(ctx.files);
  else if (isImport(ctx.id ?? '')) {
    const found = await openSaved(ctx.id).catch(() => null);
    if (!found) { start(); toast('That upload is no longer in this browser.'); history.replaceState(null, '', '#/import'); } else try { const { T } = await instance(found.id); pkg = found; result(T); } catch (e) { failed(e, null, found.name); }
  } else start();
  return { el, get title() { return heading; }, get canvas() { return show?.canvas; }, destroy() { alive = false; halt(); off.abort(); sizer.disconnect(); delete document.body.dataset.stage; } };
}
