// The import pipeline in Node, on the project's own samples and on files that are damaged, empty, renamed or not projects at all.
// The expected words, sizes and times are the ones tools/make_samples.py writes.
import test, { before, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { runImport } from './import-run.mjs';

const SAMPLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../samples'), at = (n) => path.join(SAMPLES, n), read = (n) => fs.readFileSync(at(n));
const sample = (n, name = n) => ({ name, file: at(n) }), bytes = (name, b, p) => ({ name, bytes: b, ...(p ? { path: p } : {}) });
const good = async (files, o) => { const r = await runImport(files, o); assert.ok(r.pkg, `no result: ${JSON.stringify(r.error ?? r).slice(0, 1200)}`); assert.deepEqual(r.loose, [], 'an error escaped'); return r; };
const slots = (pkg, type) => pkg.manifest.slots.filter((s) => (!type || s.type === type) && !s.id.endsWith('.scale') && s.target?.kind !== 'backdrop'), values = (pkg, type) => slots(pkg, type).map((s) => s.default);
const same = (a, b, what) => assert.deepEqual([...a].sort(), [...b].sort(), what);
const comp = (pkg, name) => Object.values(pkg.scene.comps).find((c) => c.name === name), layer = (c, name) => { const l = c.layers.find((x) => x.name === name); assert.ok(l, `no layer ${name} in ${c.name}`); return l; };
const near = (a, b, e = 0.01) => [].concat(a).every((v, i) => Math.abs(v - [].concat(b)[i]) <= e);
// A refusal a person can read: no stack, no code words.
const refused = (r, what) => {
  assert.ok(!r.hang, `${what}: never ends`); assert.ok(!r.crash, `${what}: the process died, ${r.crash}`); assert.ok(r.error, `${what}: was accepted`);
  assert.equal(r.error.name, 'ImportError', `${what}: ${r.error.stack}`); assert.ok(r.error.message.length > 10 && r.error.message.length < 300, `${what}: ${r.error.message}`);
  assert.doesNotMatch(`${r.error.message} ${r.error.hint}`, /undefined|\bnull\b|NaN|\[object|TypeError|RangeError|DataView|offset|\bat .+:\d+/i, what); assert.deepEqual(r.loose, [], what);
};
// Damaged files may be refused or opened in part, but must end and must not throw anything else.
const survives = (r, what) => (r.pkg ? assert.deepEqual(r.loose, [], what) : refused(r, what));

// Reads and writes zips without the code under test.
function unzip(b) {
  const out = []; let end = b.length - 22; while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--;
  for (let i = 0, p = b.readUInt32LE(end + 16); i < b.readUInt16LE(end + 10); i++) {
    const method = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), n = b.readUInt16LE(p + 28), local = b.readUInt32LE(p + 42), name = b.toString('utf8', p + 46, p + 46 + n);
    const from = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28), raw = b.subarray(from, from + size); out.push([name, method ? zlib.inflateRawSync(raw) : raw]);
    p += 46 + n + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}
export function zip(entries) {
  const local = [], index = []; let pos = 0;
  for (const [name, body, claim] of entries) {
    const n = Buffer.from(name), raw = Buffer.from(body), packed = zlib.deflateRawSync(raw), head = Buffer.alloc(30), dir = Buffer.alloc(46), size = claim ?? raw.length;
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x800, 6); head.writeUInt16LE(8, 8); head.writeUInt32LE(zlib.crc32(raw), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(size, 22); head.writeUInt16LE(n.length, 26);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); head.copy(dir, 6, 4, 30); dir.writeUInt32LE(pos, 42);
    local.push(head, n, packed); index.push(dir, n); pos += 30 + n.length + packed.length;
  }
  const dir = Buffer.concat(index), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(pos, 16);
  return Buffer.concat([...local, dir, end]);
}
const premiere = (change) => zlib.gzipSync(change(zlib.gunzipSync(read('product-launch.prproj')).toString('utf8')));

describe('After Effects sample', () => {
  let r, pkg; before(async () => { r = await good([sample('event-promo.zip')]); pkg = r.pkg; });
  test('reads the project and its main composition', () => {
    assert.equal(pkg.app, 'After Effects'); assert.equal(pkg.scene.version, 2); const c = pkg.scene.comps[pkg.scene.main];
    assert.deepEqual([c.name, c.width, c.height, c.fps, c.duration, c.layers.length], ['Event Promo', 1920, 1080, 30, 10, 13]);
    same(Object.values(pkg.scene.comps).map((x) => [x.name, x.width, x.height, x.layers.length].join()), ['Event Promo,1920,1080,13', 'Photo,1080,1080,2', 'Date Card,900,190,6']); assert.equal(pkg.manifest.duration, 10);
  });
  test('keeps parent, matte, animator, expressions and easing', () => {
    const c = comp(pkg, 'Event Promo'), rig = layer(c, 'Card rig'), keys = rig.transform.position.k;
    assert.equal(layer(c, 'Date card').parent, rig.id); assert.deepEqual(layer(c, 'Photo in circle').matte, { layer: layer(c, 'Circle matte').id, type: 'alpha' }); assert.equal(layer(c, 'Circle matte').enabled, false);
    assert.deepEqual(keys.map((k) => +k.t.toFixed(3)), [2, 3, 8.9, 9.6]); assert.ok(near(keys[1].v.slice(0, 2), [150, 838])); assert.ok(near([].concat(keys[0].o)[0], 60) && near([].concat(keys[1].i)[0], 75), JSON.stringify(keys.slice(0, 2)));
    const title = layer(c, 'Title'); assert.match(title.transform.scale.expr, /effect\("Title size"\)/); assert.equal(title.text.animators.length, 1);
    const shapes = JSON.stringify(layer(c, 'Accent disc').shapes); assert.match(shapes, /effect\(\\"Accent\\"\)/); assert.match(JSON.stringify(layer(c, 'Ring').shapes), /"trim"/); assert.match(JSON.stringify(layer(c, 'Dot grid').shapes), /"repeater"/);
  });
  test('offers every line of text, the picture, the colours and the size control', () => {
    same(values(pkg, 'text'), ['NIGHT\nSIGNALS', 'OPEN AIR WEEKEND', 'Three nights of light, sound and sea air', '12–14', 'JUNE', 'Harbour Hall, Pier 4', 'Doors open at 7 pm']);
    assert.equal(slots(pkg, 'image').length, 1); const colours = values(pkg, 'color').map((c) => c.toLowerCase()); for (const c of ['#101534', '#ff5a3c', '#29c4b0', '#fff1dc']) assert.ok(colours.includes(c), `${c} is not offered: ${colours}`);
    assert.ok(slots(pkg, 'number').some((s) => /title size/i.test(s.label) && s.default === 100)); assert.ok(slots(pkg).every((s) => s.target?.kind), 'a field without a target');
    assert.equal(new Set(pkg.manifest.slots.map((s) => s.id)).size, pkg.manifest.slots.length); const groups = new Set(pkg.manifest.groups.map((g) => g.id)); assert.ok(pkg.manifest.slots.every((s) => groups.has(s.group)));
    assert.ok(slots(pkg, 'text').every((s) => pkg.manifest.slots.some((x) => x.id === `${s.id}.scale`)), 'a text without a size');
  });
  test('offers each colour once, and calls a text by its layer name', () => {
    const colours = values(pkg, 'color'); assert.equal(new Set(colours).size, colours.length, `a colour is offered twice: ${colours}`); assert.match(slots(pkg, 'text').find((s) => s.default === 'Doors open at 7 pm').label, /doors/i);
  });
  test('finds the picture and the fonts, so nothing is asked for', () => {
    assert.deepEqual(pkg.report.needs, []); const m = Object.values(pkg.media).find((x) => x.name === 'night-city.jpg'), original = unzip(read('event-promo.zip')).find(([n]) => n.endsWith('.jpg'))[1]; assert.equal(m?.size, original.length);
    same(Object.keys(pkg.fonts), ['BebasNeue-Regular', 'Lato-Black', 'Lato-Regular']); assert.ok(Object.values(pkg.fonts).every((f) => f.status === 'exact'), JSON.stringify(pkg.fonts));
  });
  test('reports true numbers, and each step as it happens', () => {
    const s = pkg.report.stats; assert.deepEqual([s.comps, s.layers], [3, 21]); assert.deepEqual([s.keyframes, s.expressions], [42, 4]);
    const kind = { text: 'text', image: 'image', color: 'color', number: 'number' }; for (const [k, t] of Object.entries(kind)) assert.equal(pkg.report.editable[k], slots(pkg, t).length, k);
    const ids = ['open', 'read', 'layers', 'fields', 'media', 'fonts'], done = r.steps.filter((x) => x.state !== 'run').map((x) => x.id); assert.deepEqual(done.filter((x) => ids.includes(x)), ids);
    for (const id of ids) { const own = r.steps.filter((x) => x.id === id); assert.equal(own[0].state, 'run', id); assert.equal(own.at(-1).state, 'done', id); assert.ok(own.at(-1).label); }
    assert.equal(pkg.report.issues.filter((i) => i.level === 'unsupported' || i.level === 'missing').length, 0, JSON.stringify(pkg.report.issues));
  });
  test('says which picture is missing, and takes it afterwards', async () => {
    const jpg = unzip(read('event-promo.zip')).find(([n]) => n.endsWith('.jpg'))[1], x = await good([sample('event-promo.aep')], { then: { addFiles: [{ name: 'night-city.jpg', base64: jpg.toString('base64') }] } });
    assert.deepEqual(x.pkg.report.needs.map((n) => [n.file, n.kind]), [['night-city.jpg', 'image']]); assert.equal(x.pkg.report.steps.find((s) => s.id === 'media').state, 'warn'); assert.deepEqual(x.next.report.needs, []); assert.equal(Object.values(x.next.media).find((m) => m.name === 'night-city.jpg').size, jpg.length);
  });
  test('hides and renames fields', async () => {
    const [a, b] = slots(pkg, 'text'), x = await good([sample('event-promo.zip')], { then: { include: { [a.id]: false }, labels: { [b.id]: 'My words' } } });
    assert.ok(!x.next.manifest.slots.some((s) => s.id === a.id && !s.hidden)); assert.equal(x.next.manifest.slots.find((s) => s.id === b.id).label, 'My words'); assert.equal(slots(x.next, 'color').length, slots(pkg, 'color').length);
  });
  test('takes another composition as the main one', async () => {
    const card = comp(pkg, 'Date Card'), y = await good([sample('event-promo.zip')], { then: { main: card.id } }); assert.equal(y.next.scene.main, card.id, 'the scene still names the old one'); same(values(y.next, 'text'), ['12–14', 'JUNE', 'Harbour Hall, Pier 4', 'Doors open at 7 pm']);
  });
});

describe('Premiere Pro sample', () => {
  let pkg; before(async () => { pkg = (await good([sample('product-launch.zip')])).pkg; });
  test('reads the sequences, nested and trimmed', () => {
    assert.equal(pkg.app, 'Premiere Pro'); const c = pkg.scene.comps[pkg.scene.main]; assert.deepEqual([c.name, c.width, c.height, c.fps, +c.duration.toFixed(2)], ['Product Launch', 1920, 1080, 25, 12]);
    for (const [i, start] of [[1, 0], [2, 3.5], [3, 7.5]]) { const l = layer(c, `Scene ${i}`); assert.equal(pkg.scene.comps[l.comp].name, `Scene ${i}`); assert.ok(near(l.start, start), `Scene ${i} starts at ${l.start}`); }
  });
  test('lists the sequences and nothing else as compositions', () => same(pkg.report.comps.map((c) => c.name), ['Product Launch', 'Scene 1', 'Scene 2', 'Scene 3']));
  test('offers the text, pictures and music', () => {
    same(values(pkg, 'text'), ['HEAR THE QUIET', 'Headphones that switch the city off', '40 HOURS', 'One charge, a whole working week', 'VELQUIST ONE', 'In stores 4 September', 'From 249, with a two-year warranty']);
    assert.equal(slots(pkg, 'image').length, 5); assert.equal(slots(pkg, 'audio').length, 1); assert.deepEqual(pkg.report.needs, []); assert.ok(Object.values(pkg.media).some((m) => m.name === 'drive.m4a')); assert.ok(values(pkg, 'color').some((c) => c.toLowerCase() === '#ffb03a'));
  });
  test('keeps font, size, colour, movement and fades', () => {
    const c = comp(pkg, 'Scene 1'), wordsIn = (l) => { const t = l.text ?? pkg.scene.comps[l.comp]?.layers.find((x) => x.text)?.text; return t?.doc.k ? t.doc.k[0].v : t?.doc; }, l = c.layers.find((x) => wordsIn(x)?.text === 'HEAR THE QUIET'), doc = wordsIn(l); assert.deepEqual([doc.text, doc.font, doc.size, doc.fill.toLowerCase()], ['HEAR THE QUIET', 'BebasNeue-Regular', 190, '#ffffff']);
    const fade = l.transform.opacity.k; assert.deepEqual(fade.map((k) => [+k.t.toFixed(2), k.v]), [[0.8, 0], [1.3, 100]]); const phones = layer(c, 'headphones.png').transform.position, x = (phones.x?.k ?? phones.k).map((k) => (Array.isArray(k.v) ? k.v[0] : k.v)); assert.ok(near(x, [2400, 1382.4, 1363.2], 0.6), String(x)); assert.ok(near(layer(c, 'tower.jpg').transform.opacity, 45));
  });
  // How much of each scene is seen at a moment, however the reader has nested them.
  const seen = (t, id = pkg.scene.main) => {
    const out = {}, level = (p) => { const k = p?.k; if (!k) return p ?? 100; const i = k.findIndex((x) => x.t >= t); return i < 0 ? k.at(-1).v : i === 0 ? k[0].v : k[i - 1].v + (k[i].v - k[i - 1].v) * ((t - k[i - 1].t) / (k[i].t - k[i - 1].t)); };
    for (const l of pkg.scene.comps[id].layers.toReversed()) { if (l.type !== 'comp' || t < l.in || t >= l.out) continue; const c = pkg.scene.comps[l.comp], o = level(l.transform?.opacity) / 100, own = /^Scene \d$/.test(c.name) ? { [c.name]: 1 } : seen(t - (l.start ?? 0), c.id); if (l.blend !== 'lighter') for (const k in out) out[k] *= 1 - o; for (const k in own) out[k] = (out[k] ?? 0) + own[k] * o; }
    return out;
  };
  test('one scene dissolves into the next, and the middle is not darker', () => {
    for (const [t, want] of [[1, [1, 0, 0]], [3.5, [1, 0, 0]], [3.8, [0.75, 0.25, 0]], [4, [0.5, 0.5, 0]], [4.2, [0.25, 0.75, 0]], [6, [0, 1, 0]], [8, [0, 0.5, 0.5]], [11, [0, 0, 1]]]) { const s = seen(t), got = [1, 2, 3].map((n) => s[`Scene ${n}`] ?? 0); assert.ok(near(got, want, 0.02), `at ${t} s: ${got.map((v) => v.toFixed(2))}, not ${want}`); }
  });
});

describe('Motion Graphics Template sample', () => {
  let pkg; before(async () => { pkg = (await good([sample('name-title.mogrt')])).pkg; });
  test('the published controls come first, in the designer\'s order', () => {
    const names = ['Name', 'Role', 'Accent colour', 'Text colour', 'Panel colour', 'Size', 'Show accent bar'], own = slots(pkg).filter((s) => names.includes(s.label)); assert.equal(pkg.app, 'MOGRT');
    assert.deepEqual(own.map((s) => s.label), names); assert.deepEqual(own.map((s) => (typeof s.default === 'string' ? s.default.toLowerCase() : s.default)), ['juno hale', 'lead sound designer', '#c6f24e', '#ffffff', '#16202e', 100, 1]);
    assert.deepEqual([own[5].min, own[5].max, own[6].target.kind], [50, 150, 'toggle']); assert.equal(pkg.manifest.duration, 6); assert.deepEqual(pkg.report.needs, []);
  });
  test('each control reaches the layers it drives', () => {
    const c = pkg.scene.comps[pkg.scene.main]; assert.match(JSON.stringify(layer(c, 'Panel').shapes), /sourceRectAtTime/); assert.match(layer(c, 'Accent bar').transform.opacity.expr, /Show accent bar/); assert.match(JSON.stringify(layer(c, 'Name').effects), /ADBE Fill/);
    for (const n of ['Panel', 'Accent bar', 'Name', 'Role']) assert.equal(layer(c, n).parent, layer(c, 'Controls').id);
  });
});

describe('files with another name, folder or neighbour', () => {
  const inside = unzip(read('event-promo.zip'));
  for (const name of ['promo (1).AEP', 'promo.aet', 'ünï côdé 試作.aep']) test(`opens as ${name}`, async () => { const { pkg } = await good([sample('event-promo.aep', name)]); assert.equal(pkg.app, 'After Effects'); assert.equal(slots(pkg, 'text').length, 7); });
  test('goes by the content when the ending is wrong', async () => {
    for (const [from, name, app] of [['event-promo.aep', 'a.prproj', 'After Effects'], ['product-launch.prproj', 'b.aep', 'Premiere Pro'], ['name-title.mogrt', 'c.zip', 'MOGRT'], ['event-promo.zip', 'd.aep', 'After Effects']]) { const r = await runImport([sample(from, name)]); if (r.pkg) assert.equal(r.pkg.app, app, name); else refused(r, name); }
  });
  test('a dropped folder, loose files, and a zip inside a zip', async () => {
    const files = inside.map(([n, b]) => bytes(path.basename(n), b, n)); for (const set of [files, files.toReversed(), [bytes('outer.zip', zip([['event-promo.zip', read('event-promo.zip')]]))]]) { const { pkg } = await good(set); assert.deepEqual(pkg.report.needs, []); assert.equal(slots(pkg, 'text').length, 7); }
  });
  test('takes the best of several projects and lists the rest', async () => {
    const { pkg } = await good([bytes('all.zip', zip([['__MACOSX/._event-promo.aep', Buffer.from('junk')], ['.DS_Store', Buffer.from('junk')], ...inside, ['other/launch.prproj', read('product-launch.prproj')], ['readme.txt', Buffer.from('hello')]]))]);
    assert.ok(pkg.report.choices.length >= 1, 'the other project is not mentioned'); assert.doesNotMatch(JSON.stringify(pkg.report.choices), /MACOSX/); assert.deepEqual(pkg.report.needs.filter((n) => pkg.app === 'After Effects'), []);
  });
  test('a path that climbs out of the zip is not used', async () => {
    const up = inside.map(([n, b]) => [n.endsWith('.jpg') ? '../../night-city.jpg' : n, b]), { pkg } = await good([bytes('x.zip', zip(up))]); assert.deepEqual(pkg.report.needs.map((n) => n.file), ['night-city.jpg']);
  });
  test('names in a zip cannot reach outside it', async () => { const { pkg } = await good([bytes('x.zip', zip([['../../../etc/evil.jpg', Buffer.from('x')], ...inside]))]); assert.doesNotMatch(JSON.stringify(pkg.media), /\.\.\//); });
});

describe('files that cannot be opened', () => {
  const nothing = { 'no files at all': [], 'an empty project': [bytes('a.aep', Buffer.alloc(0))], 'an empty Premiere project': [bytes('a.prproj', Buffer.alloc(0))], 'an empty template': [bytes('a.mogrt', Buffer.alloc(0))], 'an empty zip': [bytes('a.zip', zip([]))], 'a zip without a project': [bytes('a.zip', zip([['notes.txt', 'hi']]))], 'text called .aep': [bytes('a.aep', 'hello world, not a project')], 'text called .prproj': [bytes('a.prproj', 'hello world')], 'other XML called .prproj': [bytes('a.prproj', zlib.gzipSync('<?xml version="1.0"?><html><body/></html>'))], 'a picture called .aep': [bytes('a.aep', unzip(read('event-promo.zip')).find(([n]) => n.endsWith('.jpg'))[1])], 'only a picture': [bytes('a.jpg', unzip(read('event-promo.zip')).find(([n]) => n.endsWith('.jpg'))[1])], 'a header and nothing else': [bytes('a.aep', read('event-promo.aep').subarray(0, 12))], 'a template without its graphic': [bytes('a.mogrt', zip([['definition.json', '{}']]))], 'a template with a broken list': [bytes('a.mogrt', zip([['definition.json', '{oops'], ['project.aegraphic', 'junk']]))] };
  for (const [what, files] of Object.entries(nothing)) test(what, async () => refused(await runImport(files), what));
  const cut = (n, name) => [0.02, 0.3, 0.7, 0.97].map((k) => [`${name} cut at ${k * 100}%`, [bytes(name, read(n).subarray(0, Math.floor(fs.statSync(at(n)).size * k)))]]);
  // The same damage every run.
  const hurt = (n, name) => [1, 2, 3].map((seed) => { const b = Buffer.from(read(n)); let x = seed * 7919; for (let i = 0; i < 200; i++) { x = (x * 1103515245 + 12345) % 2147483648; b[64 + (x % (b.length - 64))] = x >> 8 & 255; } return [`${name} with 200 wrong bytes, ${seed}`, [bytes(name, b)]]; });
  for (const [what, files] of [...cut('event-promo.aep', 'a.aep'), ...cut('product-launch.prproj', 'a.prproj'), ...cut('name-title.mogrt', 'a.mogrt'), ...cut('event-promo.zip', 'a.zip'), ...hurt('event-promo.aep', 'a.aep'), ...hurt('product-launch.prproj', 'a.prproj'), ...hurt('name-title.mogrt', 'a.mogrt')]) test(what, async () => survives(await runImport(files), what));
  test('a project changed inside its zip', async () => {
    const whole = zip([['a.aep', read('event-promo.aep')]]); assert.ok((await runImport([bytes('a.zip', whole)])).pkg);
    for (const at of [14, whole.indexOf('PK\x01\x02') + 16]) whole[at] ^= 0xff; refused(await runImport([bytes('a.zip', whole)]), 'wrong checksum');
  });
  test('a length that points past the end', async () => { const b = Buffer.from(read('event-promo.aep')); for (const [i, v] of [[4, 0xffffffff], [4, 8], [16, 0x7fffffff], [16, 0]]) { const c = Buffer.from(b); c.writeUInt32BE(v, i); survives(await runImport([bytes('a.aep', c)]), `${v} at ${i}`); } });
});

describe('files made to do harm', () => {
  test('a sequence inside itself', async () => {
    const b = premiere((s) => { const ids = [...s.matchAll(/<Sequence ObjectUID="([^"]+)"[\s\S]*?<\/Sequence>/g)].map((m) => [m[1], /<Name>(Scene 1|Product Launch)<\/Name>/.exec(m[0])?.[1]]).filter((m) => m[1]), inner = ids.find((m) => m[1] === 'Scene 1')?.[0], outer = ids.find((m) => m[1] === 'Product Launch')?.[0]; assert.ok(inner && outer); return s.replaceAll(`<Sequence ObjectURef="${inner}"/>`, `<Sequence ObjectURef="${outer}"/>`); });
    survives(await runImport([bytes('loop.prproj', b)]), 'loop');
  });
  test('XML that grows when read, and XML nested without end', async () => {
    const laugh = `<?xml version="1.0"?><!DOCTYPE a [<!ENTITY a "${'x'.repeat(1000)}">${Array.from({ length: 9 }, (_, i) => `<!ENTITY ${String.fromCharCode(98 + i)} "${`&${String.fromCharCode(97 + i)};`.repeat(10)}">`).join('')}]><PremiereData Version="3">&j;</PremiereData>`;
    refused(await runImport([bytes('a.prproj', zlib.gzipSync(laugh))]), 'entities'); survives(await runImport([bytes('a.prproj', zlib.gzipSync(`<?xml version="1.0"?><PremiereData Version="3">${'<a>'.repeat(300000)}${'</a>'.repeat(300000)}</PremiereData>`))]), 'depth');
  });
  test('a zip that claims less than it holds', async () => { const x = await runImport([bytes('a.zip', zip([['a.aep', Buffer.alloc(80e6), 1000]]))]); refused(x, 'bomb'); assert.equal(x.error.code, 'zip-bomb'); });
  test('markup and script in text stay text', async () => {
    const evil = '&lt;img src=x onerror="globalThis.hit=1"&gt;', b = premiere((s) => s.replaceAll('<Name>Scene 1</Name>', `<Name>${evil}</Name>`)); const { pkg } = await good([bytes('evil.prproj', b)]); assert.ok(JSON.stringify(pkg.report.comps).includes('<img src=x'), 'the name was changed or lost');
  });
  test('names that are also JavaScript words', async () => { for (const n of ['__proto__', 'constructor', 'toString']) { const { pkg } = await good([bytes('a.prproj', premiere((s) => s.replaceAll('<Name>Scene 1</Name>', `<Name>${n}</Name>`).replaceAll('headphones.png', n)))]); assert.ok(pkg.report.comps.some((c) => c.name === n), n); same(values(pkg, 'text').slice(0, 1), ['HEAR THE QUIET']); } });
});

test('the Lottie project opens on the scene its authors published a video of', async () => {
  const { pkg } = await good([sample('lottie-logo.zip')]), main = pkg.scene.comps[pkg.scene.main]; assert.equal(main.name, 'LottieLogo1'); assert.deepEqual([main.width, main.height], [375, 667]); assert.ok(Math.abs(main.duration - 5.97) < 0.02);
});

// Unpacks a sample completely and looks for traces of the computer it was made on.
const TRACES = /(?:\/|\\)Users(?:\/|\\)|\/home\/[a-z]|\/private\/|\/var\/folders|\/tmp\/|\/Volumes\/|[A-Z]:\\(?!\\*(?:event-promo|product-launch)\\)/i;
function traces(name, b, depth = 0) {
  assert.ok(depth < 6); const out = []; if (b[0] === 0x1f && b[1] === 0x8b) out.push(...traces(`${name}!`, zlib.gunzipSync(b), depth + 1)); else if (b.toString('latin1', 0, 4) === 'PK\x03\x04') for (const [n, x] of unzip(b)) out.push(...traces(`${name}!${n}`, x, depth + 1));
  if (/\.(jpg|png|m4a|zip|mogrt|aegraphic|prproj)$/.test(name)) return out;
  const s = b.toString('latin1'), found = TRACES.exec(s) ?? TRACES.exec(s.replaceAll('\0', '')); if (found) out.push(`${name}: ${found.input.slice(Math.max(0, found.index - 20), found.index + 60)}`); return out;
}
test('the samples hold no path or name from the computer they were made on', () => {
  // The Lottie project is kept exactly as its authors published it.
  const list = fs.readdirSync(SAMPLES).filter((n) => /\.(aep|prproj|mogrt|zip)$/.test(n) && n !== 'lottie-logo.zip'); same(list, ['event-promo.aep', 'event-promo.zip', 'product-launch.prproj', 'product-launch.zip', 'name-title.mogrt']);
  for (const n of list) assert.deepEqual(traces(n, read(n)), [], n); assert.ok(list.reduce((s, n) => s + fs.statSync(at(n)).size, 0) < 5e6);
  const bad = ['C:', 'Users', 'pat', 'x.aep'].join('\\'); for (const b of [Buffer.from(bad), Buffer.from(bad, 'utf16le'), zlib.gzipSync(bad), zip([['a/b.aep', bad]])]) assert.equal(traces('x', b).length, 1, 'the check itself misses a path');
});
