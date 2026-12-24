// Which things in a scene become fields, what they are called, and where an edit lands.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyValues, buildFields, contrast, pickMain, rankComps } from '../import/fields.js';
import { isGeneric, roleOf, slug, tidyName } from '../import/names.js';
import { buildPresets, readable } from '../import/brands.js';
import { interpret, suggestions } from '../engine/commands.js';

let next = 1;
const layer = (type, name, x = {}) => ({ id: next++, name, type, in: 0, out: 10, start: 0, transform: { position: [960, 540] }, ...x });
const text = (name, value, x = {}) => { const { size = 100, fill = '#ffffff', y = 540, ...rest } = x; return layer('text', name, { text: { doc: { text: value, font: 'Lato-Bold', family: 'Lato', weight: 700, size, fill, justify: 'center' } }, transform: { position: [960, y] }, ...rest }); };
const solid = (name, color, x = {}) => layer('solid', name, { color, size: [1920, 1080], width: 1920, height: 1080, transform: {}, ...x });
const nest = (name, comp, x = {}) => layer('comp', name, { comp, transform: {}, ...x });
const control = (name, match, value) => ({ match, name, params: { [`${match}-0001`]: { name: 'Value', type: /Color/.test(match) ? 'color' : 'number', value } } });
const scene = (comps, assets = {}) => ({ version: 2, app: 'After Effects', main: Object.keys(comps)[0], assets, comps: Object.fromEntries(Object.entries(comps).map(([id, c]) => [id, { id, name: id, width: 1920, height: 1080, fps: 25, duration: 10, background: '#000000', ...c }])) });
const build = (s, o = {}) => buildFields(s, { main: s.main, ...o }), fields = (r, type) => r.manifest.slots.filter((x) => x.type === type && x.group !== 'sound' && !x.id.endsWith('.scale')), labels = (r, type) => fields(r, type).map((x) => x.label);
const find = (s, comp, id) => s.comps[comp].layers.find((l) => l.id === id);

test('turns layer names into words a person would use', () => {
  assert.equal(tidyName('Text_01_Color copy 3'), 'Text 1 colour'); assert.equal(tidyName('Color Line A'), 'Line A colour'); assert.equal(tidyName('speakerName.psd'), 'Speaker name'); assert.equal(tidyName('constructor'), 'Constructor'); assert.equal(slug('constructor'), 'constructorField');
  for (const n of ['Shape Layer 4', 'Comp 1 copy', '', 'Your text here', '12']) assert.ok(isGeneric(n), n); assert.ok(isGeneric('Night signals', 'NIGHT\nSIGNALS')); assert.ok(!isGeneric('Doors', 'Doors open at 7 pm')); assert.ok(!isGeneric('Speaker name', 'Ann'));
  assert.deepEqual(['$24.99', 'hello@example.com', 'www.site.com', '@studio', '+1 555 010 7788', '20% off', 'Senior Producer', 'Shop now', 'BUSINESS', 'Plain words'].map((s) => roleOf(s)), ['Price', 'Email', 'Web address', 'Social handle', 'Phone number', 'Percentage', 'Role', 'Button', null, null]);
});
test('takes the finished video as the main composition, not its parts or a guide', () => {
  const s = scene({ part: { layers: [text('a', 'One'), text('b', 'Two')] }, final: { name: 'Final render', layers: [nest('part', 'part'), solid('bg', '#112233')] }, help: { name: 'Tutorial', layers: [text('c', 'How to edit')] } }); assert.equal(pickMain(s), 'final'); assert.equal(rankComps(s)[0].id, 'final');
});
test('offers what can be seen and nothing else', () => {
  const s = scene({ main: { layers: [text('t', 'Shown'), text('t', 'Off', { enabled: false }), text('t', 'Guide', { guide: true }), text('t', 'Clear', { transform: { opacity: 0, position: [960, 540] } }), text('t', 'Outside', { transform: { position: [9000, 540] } }), text('t', 'Later', { in: 30, out: 40 }), solid('bg', '#203040'), text('t', 'Buried')] } });
  assert.deepEqual(fields(build(s), 'text').map((f) => f.default), ['Shown']);
});
test('makes one field of a text and its shadow, and one swatch of one colour', () => {
  const a = text('Title', 'Hello'), b = text('Title shadow', 'Hello', { transform: { position: [966, 546], opacity: 60 } }), c = text('Note', 'Small print', { size: 40, y: 800 }), s = scene({ main: { layers: [a, b, c, solid('bg', '#203040')] } }), r = build(s);
  assert.deepEqual(fields(r, 'text').map((f) => [f.default, f.target.refs.length]), [['Hello', 2], ['Small print', 1]]); assert.equal(fields(r, 'color').filter((f) => f.default === '#ffffff').length, 1); assert.equal(fields(r, 'color').find((f) => f.role === 'background').default, '#203040');
  const id = fields(r, 'text')[0].id, out = applyValues(s, r.manifest, { [id]: 'Goodbye' }); assert.deepEqual([a, b, c].map((l) => find(out, 'main', l.id).text.doc.text), ['Goodbye', 'Goodbye', 'Small print']); assert.equal(find(s, 'main', a.id).text.doc.text, 'Hello');
});
test('follows a text that is copied by expression to the layer that holds the words', () => {
  const src = text('Name', 'Ann Lee', { enabled: false }), show = text('Shown', 'Ann Lee', { text: { doc: { expr: 'thisComp.layer("Name").text.sourceText', v: { text: 'Ann Lee', size: 90, fill: '#ffffff' } } } }), s = scene({ main: { layers: [src, show] } }), r = build(s), f = fields(r, 'text');
  assert.equal(f.length, 1); assert.ok(f[0].target.refs.some((x) => x.layer === src.id)); assert.equal(find(applyValues(s, r.manifest, { [f[0].id]: 'Bo' }), 'main', src.id).text.doc.text, 'Bo');
});
test('groups a long video by scene and shows each group when it is fully there', () => {
  const at = (n) => ({ in: n * 3, out: n * 3 + 3, start: n * 3 }), s = scene({ main: { duration: 9, layers: [0, 1, 2].map((n) => nest(`Scene ${n + 1}`, `s${n}`, at(n))) }, ...Object.fromEntries([0, 1, 2].map((n) => [`s${n}`, { duration: 3, layers: [text('x', `Big words ${n}`, { size: 200, transform: { position: [960, 500], opacity: { k: [{ t: 0, v: 0 }, { t: 1, v: 100 }, { t: 2.5, v: 100 }, { t: 3, v: 0 }] } } }), text('y', `small words ${n}`, { size: 50, y: 800 })] }])) }), r = build(s), groups = r.manifest.groups.filter((g) => /scene/.test(g.id));
  assert.equal(groups.length, 3); groups.forEach((g, n) => assert.ok(g.time >= n * 3 + 1 && g.time <= n * 3 + 2.5, `${g.label} at ${g.time}`)); assert.deepEqual(labels(r, 'text').slice(0, 2), ['Title', 'Subtitle']);
});
test('does not name a mixed group after one nested part', () => {
  const s = scene({ main: { layers: [text('Title', 'Night', { size: 200, y: 300 }), nest('Date card', 'card')] }, card: { name: 'Date card', layers: [text('Date', '12 June', { y: 700 }), text('Place', 'Pier 4', { size: 50, y: 850 })] } }), r = build(s);
  assert.equal(fields(r, 'text').length, 3); assert.ok(!r.manifest.groups.some((g) => g.label === 'Date card' && r.manifest.slots.some((x) => x.group === g.id && x.default === 'Night')));
});
test('never files a text under textures', () => {
  const s = scene({ main: { layers: [text('Title', 'Hello', { size: 200 }), text('Small', 'Barely there', { size: 2, y: 900 })] } }), all = build(s).fields, tiny = build(s, { include: Object.fromEntries(all.map((f) => [f.id, true])) }).manifest, x = tiny.slots.find((f) => f.default === 'Barely there');
  assert.ok(x); assert.equal(tiny.groups.find((g) => g.id === x.group).label, 'Hidden or tiny text');
});
test('typed requests use the words shown on the panel', () => {
  const ask = (m, p) => interpret(p, { manifest: m, values: Object.fromEntries(m.slots.map((x) => [x.id, x.default])) }), one = build(scene({ main: { layers: [text('Title', 'Night', { size: 200 }), text('Place', 'Pier 4', { size: 50, y: 850 })] } })).manifest;
  assert.match(ask(one, 'change the title to Sea').reply, /^Title is now/); assert.ok(suggestions(one).includes('Make the title bigger')); assert.ok(!suggestions(one).some((x) => /scene \d|German/i.test(x)));
  const two = { ...one, groups: [{ id: 'scene1', label: 'Opening' }, { id: 'scene2', label: 'Dates' }], slots: ['scene1', 'scene2'].map((g) => ({ id: `${g}.title`, group: g, label: 'Title', type: 'text', default: g })) }, r = ask(two, 'change the title in Dates to June');
  assert.deepEqual(r.values, { 'scene2.title': 'June' }); assert.match(r.reply, /^Dates title is now/); assert.match(ask(two, 'change the title to June').reply, /opening title/i);
});
test('stays in order and easy to scan with sixty texts', () => {
  const s = scene({ main: { duration: 60, layers: Array.from({ length: 60 }, (_, n) => text(`Text ${n}`, `Line number ${n}`, { in: Math.floor(n / 3) * 3, out: Math.floor(n / 3) * 3 + 3, size: [160, 80, 40][n % 3], y: 300 + (n % 3) * 250 })) } }), r = build(s), f = fields(r, 'text');
  assert.equal(f.length, 60); assert.deepEqual(f.map((x) => x.default), Array.from({ length: 60 }, (_, n) => `Line number ${n}`)); assert.ok(r.manifest.groups.length >= 10); assert.equal(new Set(r.manifest.slots.map((x) => x.id)).size, r.manifest.slots.length);
});
test('reads controls through expressions and writes to the control', () => {
  const rig = layer('null', 'Controls', { transform: {}, effects: [control('Accent', 'ADBE Color Control', '#ff0000'), control('Bar width', 'ADBE Slider Control', 40), control('Unused', 'ADBE Slider Control', 5)] }), bar = layer('shape', 'Bar', { shapes: [{ type: 'group', items: [{ type: 'rect', size: [600, 200], position: [0, 0] }, { type: 'fill', color: { expr: 'thisComp.layer("Controls").effect("Accent")("Color")', v: '#ff0000' }, opacity: 100 }] }], transform: { position: [960, 540], scale: { expr: 's = thisComp.layer("Controls").effect("Bar width")("Slider"); [s, 100]', v: [40, 100] } } });
  const s = scene({ main: { layers: [rig, bar, solid('bg', '#0b1020')] } }), r = build(s), color = fields(r, 'color').find((f) => f.default === '#ff0000'), knob = r.manifest.slots.find((f) => f.label === 'Bar width'); assert.ok(color && knob); assert.ok(!r.manifest.slots.some((f) => f.label === 'Unused'));
  const out = applyValues(s, r.manifest, { [color.id]: '#00ff00', [knob.id]: 70 }), fx = find(out, 'main', rig.id).effects; assert.equal(Object.values(fx[0].params)[0].value, '#00ff00'); assert.equal(Object.values(fx[1].params)[0].value, 70); assert.equal(Object.values(fx[2].params)[0].value, 5);
});
test('changes a published setting whose value the file leaves out', () => {
  const t = text('Title', 'Hi'), s = scene({ main: { layers: [t] } }), r = build(s, { controls: [{ kind: 'number', name: 'Title opacity', at: { comp: 'main', layer: t.id, path: [{ match: 'ADBE Transform Group', index: null }, { match: 'ADBE Opacity', index: null }] } }] }), f = r.manifest.slots.find((x) => x.label === 'Title opacity');
  assert.equal(f.default, 100); assert.equal(find(applyValues(s, r.manifest, { [f.id]: 40 }), 'main', t.id).transform.opacity, 40);
});
test('keeps every style of a mixed text', () => {
  const t = text('Title', 'Red car'); t.text.doc.runs = [{ from: 0, to: 3, fill: '#ff0000' }, { from: 3, to: 7, fill: '#ffffff' }]; const s = scene({ main: { layers: [t] } }), r = build(s), doc = find(applyValues(s, r.manifest, { [fields(r, 'text')[0].id]: 'Green van' }), 'main', t.id).text.doc;
  assert.equal(doc.text, 'Green van'); const ink = (i) => doc.runs.find((x) => x.from <= i && i < x.to)?.fill; assert.deepEqual([ink(0), ink(4), ink(6), ink(8)], ['#ff0000', '#ff0000', '#ffffff', '#ffffff']);
});
test('leaves the scene alone when nothing changed or a value makes no sense', () => {
  const s = scene({ main: { layers: [text('Title', 'Hi'), solid('bg', '#203040')] } }), r = build(s), m = r.manifest, before = JSON.stringify(s);
  assert.equal(applyValues(s, m, {}), s); assert.equal(applyValues(s, m, Object.fromEntries(m.slots.map((x) => [x.id, x.default]))), s); assert.equal(applyValues(s, m, { [fields(r, 'color')[0].id]: 'not a colour', nobody: 1, constructor: 'x' }), s);
  applyValues(s, m, Object.fromEntries(fields(r, 'text').map((x) => [x.id, 'New']))); assert.equal(JSON.stringify(s), before);
});
test('offers pictures by what they are and spots the logo', () => {
  const assets = { a: { id: 'a', name: 'city.jpg', file: 'city.jpg', kind: 'image', width: 1920, height: 1080 }, b: { id: 'b', name: 'brand_logo.png', file: 'brand_logo.png', kind: 'image', width: 400, height: 200 } }, pic = (name, asset, size, x) => layer('footage', name, { asset, size, width: size[0], height: size[1], transform: { anchor: [size[0] / 2, size[1] / 2], position: x } });
  const r = build(scene({ main: { layers: [pic('brand_logo.png', 'b', [400, 200], [300, 200]), pic('city.jpg', 'a', [1920, 1080], [960, 540])] } }, assets)), f = fields(r, 'image').filter((x) => x.target.kind === 'image'); assert.equal(f.length, 2); assert.equal(f.find((x) => x.default === 'media:b').id, 'logo'); assert.deepEqual(f.map((x) => x.target.refs.length), [1, 1]);
});
test('survives compositions that contain themselves and layers with nothing in them', () => {
  const s = scene({ main: { layers: [nest('self', 'main'), nest('gone', 'nowhere'), layer('shape', 'empty'), layer('text', 'blank', { text: {} }), layer('footage', 'lost', { asset: 'zz' }), text('Title', 'Still here')] } }); assert.deepEqual(fields(build(s), 'text').map((f) => f.default), ['Still here']);
});
test('brand presets keep text readable on its ground', () => {
  const library = { brands: [['#1020ff', '#ffe000', '#ff0066'], ['#ffffff', '#fafafa', '#f0f0f0'], ['#000000', '#101010', '#202020']].map(([primary, secondary, accent], n) => ({ id: `b${n}`, colors: { primary, secondary, accent }, logo: 'l.svg' })) };
  for (const [ink, ground] of [['#ffffff', '#101010'], ['#111111', '#fafafa'], ['#ffee00', '#2040c0']]) {
    const r = build(scene({ main: { layers: [text('Title', 'Hello', { fill: ink }), solid('bg', ground)] } })), words = fields(r, 'color').find((f) => f.role === 'text'), back = fields(r, 'color').find((f) => f.role === 'background'), { brands } = buildPresets(r.manifest, library);
    assert.equal(Object.keys(brands).length, 3); for (const v of Object.values(brands)) assert.ok(contrast(v[words.id], v[back.id]) >= 4.5, `${v[words.id]} on ${v[back.id]}`);
  }
  assert.equal(readable('#ffffff', ['#fefefe']), '#101114');
});

test('the composition named like the project file is the one that opens', () => {
  const s = scene({ glitch: { name: 'Logo glitch', controllers: [{}], layers: [text('a', 'One'), text('b', 'Two')] }, own: { name: 'LOGO Business (Duration Control)', layers: [text('c', 'Three')] } });
  assert.equal(pickMain(s, undefined, 'Logo_Business.aep'), 'own'); assert.equal(pickMain(s, undefined, 'Other.aep'), 'glitch'); assert.equal(pickMain(s), 'glitch');
});
