// Turns the extracted scene plus the current values into a scene for one format and reading direction.
import { layoutText, fontStack, isRTL, scriptFont, LOCALES } from '../../engine/core.js';
import { IDENTITY, multiply, apply, transformMatrix, layerMatrix } from './renderer.js';
import { look, picture, logoArt } from './images.js';

const COMP_W = 1920, COMP_H = 1080, SETTLED = 1e3;
const FLIP = [-1, 0, 0, 1, COMP_W, 0];
// Lato's typographic ascent, which places the first baseline in a paragraph box.
const ASCENT = 0.745;
const CAP = 0.7;

// Portrait and square turn the side-by-side split on its side. The original swaps text and product between
// left and right on every item, so these swap between bottom and top: `low` holds the text in the lower panel,
// `high` in the upper one. The slanted edge keeps its angle. x is measured from the side the text aligns to.
const FORMATS = {
  '16x9': {
    safe: [96, 54, 96, 54], picture: [740, 660], tagSpots: [[1640, 420], [1660, 240], [1215, 240]], legal: { size: 24, y: 1012 }, cornerLogo: { area: 16400, w: 270, h: 96, y: 85.45 },
    endLogo: { area: 52000, w: 560, h: 230 }, endLegal: 1000,
  },
  '1x1': {
    safe: [54, 54, 54, 54], stretch: 0.66, x: 72, title: 86, subtitle: 37, body: 30, legal: { size: 22 },
    low: { edge: 496, top: 590, picture: [510, 400, 592, 250], tag: [196, 270, 134], legal: 1018 },
    high: { edge: 672, top: 150, picture: [500, 380, 592, 846], tag: [196, 878, 130] },
    cornerLogo: { area: 11000, w: 210, h: 72, y: 84 }, endLogo: { area: 60000, w: 600, h: 250 }, endLegal: 1000,
  },
  '9x16': {
    safe: [54, 120, 54, 200], stretch: 1.06, x: 80, title: 118, subtitle: 50, body: 41, legal: { size: 27 },
    low: { edge: 900, top: 1056, picture: [720, 640, 600, 524], tag: [250, 640, 176], legal: 1712 },
    high: { edge: 1090, top: 286, picture: [720, 650, 600, 1404], tag: [250, 1532, 176] },
    cornerLogo: { area: 17000, w: 280, h: 104, y: 178 }, endLogo: { area: 90000, w: 720, h: 320 }, endLegal: 1690,
  },
};

const clone = (x) => structuredClone(x);
const mapKeys = (p, f) => (p?.k ? { ...p, k: p.k.map((k) => ({ ...k, v: f(k.v) })) } : f(p));
const settled = (p) => (p?.k ? p.k.at(-1).v : p);
const linkOf = (layer) => layer.effects?.find((e) => e.type === 'Fill')?.color?.link?.[1];
const directionOf = (text) => (isRTL(text) ? 'rtl' : 'ltr');

function script(text) {
  const font = scriptFont(text);
  if (font === 'Noto Sans JP') return { size: 0.88, leading: 1.14 };
  if (font) return { size: 0.86, leading: 1.26 };
  // Accented capitals need a little more room between lines set solid.
  return { size: 1, leading: /[À-ÖØ-ÝŐŰ]/.test(String(text).normalize('NFC')) ? 1.08 : 1 };
}

const ruler = document.createElement('canvas').getContext('2d');
function short(r, family, weight) {
  ruler.font = fontStack(family, weight, r.size);
  return ruler.measureText(r.lines.at(-1)).width < r.width * 0.42;
}

// Shrinks to minScale first. Text that still does not fit is cut to the space and flagged.
function fit({ text, family = 'Lato', weight, size, leading, tracking, maxWidth, maxLines, minScale, locale }) {
  const s = script(text), clean = String(text ?? '').trim();
  const lead = (leading / size) * s.leading;
  const base = { text: clean, family, weight, leading: lead, tracking, maxWidth, maxLines, minScale, locale };
  let r = layoutText({ ...base, size: size * s.size });
  const { clipped } = r;
  if (r.width > maxWidth + 0.5) r = layoutText({ ...base, size: Math.max(6, (r.size * maxWidth) / r.width), minScale: 0.7 });
  // Narrows the measure slightly when the last line would be a leftover word.
  for (let w = maxWidth * 0.96, n = r.lines.length; n > 1 && w > maxWidth * 0.7; w -= maxWidth * 0.04) {
    if (!short(r, family, weight)) break;
    const next = layoutText({ ...base, size: r.size, maxWidth: w, maxLines: Infinity });
    if (next.lines.length !== n || next.width > w + 0.5) break;
    r = { ...r, lines: next.lines, width: next.width };
  }
  if (r.lines.length > maxLines) {
    r.lines = r.lines.slice(0, maxLines);
    r.lines[maxLines - 1] = `${r.lines[maxLines - 1].replace(/[\s\p{P}]+$/u, '')}…`;
  }
  return { ...r, lines: clean ? r.lines : [], leading: r.size * lead, spacing: (tracking / 1000) * r.size, font: fontStack(family, weight, r.size), clipped };
}

const blockLines = (r, x, y) => r.lines.map((text, n) => ({ text, x, y: y + n * r.leading }));
const blockRect = (r, x, y, align) => {
  const left = align === 'left' ? x : align === 'right' ? x - r.width : x - r.width / 2;
  return [left, y - r.size * CAP, left + r.width, y + (r.lines.length - 1) * r.leading + r.size * 0.22];
};

function readText(layer) {
  const { doc, transform: tf } = layer, [bx, by, bw] = doc.box;
  const x = tf.position[0] - tf.anchor[0] + bx + (doc.justify === 'right' ? bw : 0);
  const first = tf.position[1] - tf.anchor[1] + by + ASCENT * doc.size - doc.baselineShift;
  return { ...doc, layer, x, first, last: first + (doc.text.split('\n').length - 1) * doc.leading };
}

function readItem(scene, name) {
  const comp = clone(scene.comps[name]);
  const nested = (suffix) => comp.layers.find((l) => l.type === 'comp' && l.comp.endsWith(suffix));
  const [title, subtitle, body] = comp.layers.filter((l) => l.type === 'text').map(readText).sort((a, b) => b.size - a.size);
  const panel = comp.layers.find((l) => linkOf(l) === 'Background Color 2');
  const slant = panel.effects.find((e) => e.type === 'CC Slant').slant / 100;
  const rect = panel.shapes[0].items.find((s) => s.type === 'rect');
  const left = title.justify === 'left';
  const local = multiply(layerMatrix(comp, panel, SETTLED), transformMatrix(panel.shapes[0].transform, 0));
  const foot = apply(local, [rect.position[0] + (left ? 1 : -1) * rect.size[0] / 2, 0])[0];
  // The slanted edge of the text panel, as if the text were always on the left.
  const edgeAt = (y) => (left ? foot : COMP_W - foot) + (left ? slant : -slant) * (COMP_H - y);
  return { comp, title, subtitle, body, left, edgeAt, tag: nested('_Tag'), picture: nested('_Placeholder') };
}

function readTag(scene, layer) {
  const comp = clone(scene.comps[layer.comp]);
  const shape = comp.layers.find((l) => l.type === 'shape' && l.shapes.some((s) => s.name === 'Main Color'));
  const main = shape.shapes.find((s) => s.name === 'Main Color');
  const pts = main.items[0].path.v, xs = pts.map((p) => p[0]), radius = (Math.max(...xs) - Math.min(...xs)) / 2;
  const centre = [(Math.max(...xs) + Math.min(...xs)) / 2, Math.min(...pts.map((p) => p[1])) + radius];
  const m = multiply(layerMatrix(comp, shape, SETTLED), transformMatrix(main.transform, 0));
  const tip = pts.reduce((a, p) => (p[1] > a[1] ? p : a));
  return { comp, centre: apply(m, centre), inner: transformMatrix(main.transform, 0), middle: centre, radius: radius * m[0], local: radius, tailRight: tip[0] > centre[0] };
}

function priceBlock(layer, value, room, flipped, locale) {
  const { doc } = layer, family = doc.font;
  ruler.font = fontStack(family, doc.weight, doc.size);
  ruler.letterSpacing = '0px';
  ruler.fontKerning = doc.kerning ? 'auto' : 'none';
  const width = ruler.measureText(doc.text).width, middle = -doc.baselineShift - (doc.size * CAP) / 2;
  const r = fit({ text: value.replace(/\s+/g, '\u00a0'), family, weight: doc.weight, size: doc.size, leading: doc.leading, tracking: doc.tracking, maxWidth: room, maxLines: 1, minScale: 0.5, locale });
  const y = middle + (r.size * CAP) / 2, x = width / 2;
  layer.block = { ...r, lines: [{ text: r.lines[0] ?? '', x, y }], align: 'center', dir: directionOf(value), kerning: doc.kerning, mirror: flipped };
  return { x, middle, grow: [r.width / width, r.size / doc.size], clipped: r.clipped };
}

function buildTag(tag, values, id, flipped, locale) {
  const price = String(values[`${id}.price`] ?? '').trim(), old = String(values[`${id}.oldPrice`] ?? '').trim();
  const scale = (values[`${id}.price.scale`] ?? 100) / 100, { layers } = tag.comp;
  const texts = layers.filter((l) => l.type === 'text'), before = texts.find((l) => l.parent !== undefined), after = texts.find((l) => l.parent === undefined);
  const line = layers.find((l) => l.type === 'shape' && l.parent === before.id);
  if (!price && !old) return null;
  const swap = price && old, diameter = tag.local * 2, clipped = [];
  const first = priceBlock(before, old || price, (diameter * 0.86) / scale, flipped, locale);
  if (first.clipped) clipped.push(swap ? `${id}.oldPrice` : `${id}.price`);
  if (swap) {
    const growth = settled(after.transform.scale)[0] / 100;
    if (priceBlock(after, price, (tag.radius * 2 * 0.86) / growth / scale, flipped, locale).clipped) clipped.push(`${id}.price`);
    const [px, py] = line.transform.position, path = line.shapes[0].items.find((s) => s.type === 'path').path;
    path.v = path.v.map(([x, y]) => [
      first.x + (flipped ? -1 : 1) * first.grow[0] * (px + x - first.x) - px,
      first.middle + first.grow[1] * (py + y - first.middle) - py,
    ]);
  } else {
    tag.comp.layers = layers.filter((l) => l !== line && l !== after);
    for (const key of ['position', 'scale']) before.transform[key] = before.transform[key].k[0].v;
  }
  // Both prices shrink together around the middle of the tag. They grow inwards from the old price, which sits by the rim.
  if (scale !== 1) {
    const dx = scale > 1 ? (tag.tailRight ? -0.8 : 0.8) : 0, dy = scale > 1 ? 0.35 : 0;
    const zoom = (id, at, parent) => ({ id, type: 'null', parent, in: 0, out: 0, transform: { anchor: at, position: at, scale: [100 * scale, 100 * scale] } });
    tag.comp.layers.push(
      zoom('zoom', [tag.centre[0] + dx * tag.radius, tag.centre[1] + dy * tag.radius]),
      zoom('zoom-tag', apply(tag.inner, [tag.middle[0] + dx * tag.local, tag.middle[1] + dy * tag.local]), before.parent),
    );
    after.parent = 'zoom';
    before.parent = 'zoom-tag';
  }
  return { clipped };
}

// Parts of library pictures the price tag must not cover, as fractions of the visible area.
const KEEP_CLEAR = { inhaler: [0.11, 0.33, 0.3, 0.58], 'monitor-patch': [0.33, 0.13, 0.76, 0.58] };
function covers([x, y], R, tail, [a, b, c, d]) {
  const near = (px, py, r) => Math.hypot(px - Math.min(c, Math.max(a, px)), py - Math.min(d, Math.max(b, py))) < r;
  return near(x, y, R + 14) || near(x + tail * 0.45 * R, y + 1.15 * R, 0.25 * R);
}

function buildItem(scene, name, index, env, corner) {
  const { values: v, format, locale, w: W, h: H } = env, F = FORMATS[format], id = `product${index}`;
  const item = readItem(scene, name), { comp } = item, wide = !F.low, S = wide ? F : item.left ? F.low : F.high, up = item.left ? 1 : -1;
  const lean = F.stretch * (item.edgeAt(COMP_H) - item.edgeAt(COMP_H / 2));
  // Height of the slanted edge at a distance from the side the text aligns to.
  const slope = (x) => S.edge - up * lean * (1 - (2 * x) / W);
  const toLeft = item.left !== env.rtl, align = toLeft ? 'left' : 'right';
  const place = (x) => (toLeft ? x : W - x);
  const boxes = [], clipped = [], size = (key) => (v[`${id}.${key}.scale`] ?? 100) / 100;

  const turn = wide ? (env.rtl ? FLIP : IDENTITY) : multiply(
    [0, -up * F.stretch, (toLeft ? -W : W) / COMP_H, 0, toLeft ? W : 0, S.edge + up * item.edgeAt(COMP_H / 2) * F.stretch],
    item.left ? IDENTITY : FLIP,
  );
  for (const l of comp.layers) if (l.type === 'shape') l.warp = turn;

  const tag = readTag(scene, item.tag);
  const home = apply(layerMatrix(item.comp, item.tag, 0), tag.centre), homeScale = item.tag.transform.scale[0] / 100;
  const spot = wide ? { x: item.left ? home[0] : W - home[0], y: home[1], scale: homeScale, tailRight: tag.tailRight !== env.rtl }
    : { x: S.tag[0], y: S.tag[1], scale: S.tag[2] / tag.radius, tailRight: toLeft };
  const flipped = spot.tailRight !== tag.tailRight, R = tag.radius * spot.scale;

  let photoBox, pic, at;
  const photo = env.images[`${id}.image`], end = settled(item.picture.transform.position);
  if (photo) {
    const [bw, bh, bx, by] = S.picture, k = size('image');
    at = wide ? [env.rtl ? W - end[0] : end[0], end[1]] : [place(bx), by];
    pic = picture(photo, bw * k, bh * k);
    photoBox = [at[0] - pic.w / 2, at[1] - pic.h / 2, at[0] + pic.w / 2, at[1] + pic.h / 2];
    const keep = KEEP_CLEAR[/library\/products\/([\w-]+)\.png$/.exec(v[`${id}.image`])?.[1]];
    if (keep && F.tagSpots) {
      const area = keep.map((f, n) => photoBox[n % 2] + f * (n % 2 ? pic.h : pic.w));
      const [x, y] = [[spot.x, spot.y], ...F.tagSpots].find(([x, y]) => !covers([place(x), y], R, spot.tailRight ? 1 : -1, area)) ?? [spot.x, spot.y];
      Object.assign(spot, { x, y });
    }
  }
  const priced = buildTag(tag, v, id, flipped, locale);
  if (priced) {
    item.tag.content = tag.comp;
    item.tag.transform = { position: [place(spot.x), spot.y], anchor: tag.centre, scale: [(flipped ? -100 : 100) * spot.scale, 100 * spot.scale] };
    clipped.push(...priced.clipped);
    boxes.push({ slot: `${id}.price`, rect: [place(spot.x) - R, spot.y - R, place(spot.x) + R, spot.y + R] });
  } else comp.layers = comp.layers.filter((l) => l !== item.tag);

  if (photo) {
    item.picture.type = 'image';
    item.picture.image = pic.canvas;
    item.picture.size = [pic.w, pic.h];
    item.picture.transform = {
      anchor: [pic.w / 2, pic.h / 2],
      position: mapKeys(item.picture.transform.position, (p) => {
        const dx = p[0] - end[0];
        return wide ? [at[0] + (env.rtl ? -dx : dx), at[1]] : [at[0], at[1] - dx * F.stretch];
      }),
    };
  } else comp.layers = comp.layers.filter((l) => l !== item.picture);

  // Right-hand limit for left-aligned text between two heights: the slanted edge, then the price tag.
  const x0 = wide ? (item.left ? item.title.x : W - item.title.x) : F.x;
  const limit = (y0, y1) => {
    if (!wide) return W - 2 * F.x;
    let x = item.edgeAt(y0) - 44;
    if (priced && y1 > spot.y - R && y0 < spot.y + R) {
      const dy = y0 > spot.y ? y0 - spot.y : y1 < spot.y ? spot.y - y1 : 0;
      x = Math.min(x, spot.x - Math.sqrt(R * R - dy * dy) - 26);
    }
    return Math.max(240, x - x0);
  };

  const legal = fit({ text: v.legal, weight: 400, size: F.legal.size, leading: F.legal.size * 1.35, tracking: 0, maxWidth: wide ? item.edgeAt(F.legal.y - 60) - 60 - x0 : W - 2 * F.x, maxLines: 2, minScale: 0.8, locale });
  const legalY = wide ? F.legal.y : S.legal ?? slope(F.x + legal.width) - 28;
  const legalFirst = legalY - Math.max(0, legal.lines.length - 1) * legal.leading, floor = legalFirst - legal.size - 26;

  const roles = {};
  const write = (key, doc, layoutSize, maxLines, minScale, y0, y1) => {
    const px = layoutSize * size(key), r = fit({ text: v[`${id}.${key}`], weight: doc.weight, size: px, leading: (doc.leading / doc.size) * px, tracking: doc.tracking, maxWidth: limit(y0, y1), maxLines, minScale, locale });
    roles[key] = { doc, r, ratio: layoutSize / doc.size };
    if (r.clipped) clipped.push(`${id}.${key}`);
    return r;
  };
  const { title: T, subtitle: U, body: B } = item;
  const title = write('title', T, wide ? T.size : F.title, 2, 0.55, T.first - T.size, T.last);
  let y;
  if (wide) y = T.last - Math.max(0, title.lines.length - 1) * title.leading;
  else {
    const edge = item.left ? slope(F.x + title.width) : 0;
    y = Math.max(S.top, edge + 34) + title.size * CAP;
  }
  roles.title.y = y;
  const lastTitle = title.lines.length ? y + (title.lines.length - 1) * title.leading : wide ? T.last : y - T.size;
  const sub = write('subtitle', U, wide ? U.size : F.subtitle, 2, 0.7, U.first - U.size, U.first + 20);
  roles.subtitle.y = lastTitle + (U.first - T.last) * roles.subtitle.ratio * Math.max(1, script(v[`${id}.subtitle`] ?? '').leading * 0.94);
  const lastSub = sub.lines.length ? roles.subtitle.y + (sub.lines.length - 1) * sub.leading : lastTitle;
  const bodySize = wide ? B.size : F.body, bodyRatio = bodySize / B.size;
  const bodyFirst = lastSub + (B.first - U.first) * bodyRatio * (wide ? 1 : 0.82);
  const bodyLead = (B.leading / B.size) * bodySize * size('body') * script(v[`${id}.body`] ?? '').leading * script(v[`${id}.body`] ?? '').size;
  const rows = Math.max(1, Math.floor((floor - bodyFirst) / bodyLead) + 1);
  const body = (() => {
    const px = bodySize * size('body');
    const r = fit({ text: v[`${id}.body`], weight: B.weight, size: px, leading: (B.leading / B.size) * px, tracking: B.tracking, maxWidth: Math.min(wide ? 700 : Infinity, limit(bodyFirst - B.size, floor)), maxLines: Math.min(rows, 6), minScale: 0.78, locale });
    roles.body = { doc: B, r, ratio: bodyRatio, y: bodyFirst };
    if (r.clipped) clipped.push(`${id}.body`);
    return r;
  })();
  if (body.lines.length && bodyFirst + (body.lines.length - 1) * body.leading > floor + 1) {
    clipped.push(`${id}.body`);
    if (legal.lines.length) body.lines = [];
  }

  for (const [key, { doc, r, ratio, y: top }] of Object.entries(roles)) {
    const { layer } = doc;
    const maskFoot = layer.masks && Math.max(...layer.masks[0].path.v.map((p) => p[1])) + layer.transform.position[1] - layer.transform.anchor[1] - doc.last;
    layer.transform = {};
    delete layer.masks;
    if (!r.lines.length) { layer.enabled = false; continue; }
    const last = top + (r.lines.length - 1) * r.leading;
    // Text that rises from below the legal line stays hidden until it is above it.
    const travel = doc.animators.reduce((sum, a) => sum + Math.max(0, a.props.position?.[1] ?? 0), 0) * ratio, lowest = legalFirst - legal.size - 8;
    let foot = maskFoot ? last + maskFoot * ratio : Infinity;
    if (legal.lines.length && last + travel + r.size * 0.3 > lowest) foot = Math.min(foot, lowest);
    if (foot < Infinity) layer.masks = [{ path: { v: [[-W, -H], [2 * W, -H], [2 * W, foot], [-W, foot]], closed: true } }];
    // An upward offset taken line by line would push the second line into the first, so it moves the block as one.
    const animators = doc.animators.map((a) => ({ ...a, whole: a.props.position?.[1] < 0, props: { ...a.props, position: a.props.position?.map((d) => d * ratio) } }));
    layer.block = { ...r, lines: blockLines(r, place(x0), top), align, dir: directionOf(v[`${id}.${key}`]), kerning: true, animators };
    boxes.push({ slot: `${id}.${key}`, rect: blockRect(r, place(x0), top, align) });
  }
  if (legal.lines.length) {
    comp.layers.push({
      id: 'legal', type: 'text', in: 1, out: SETTLED, transform: { opacity: { k: [{ t: 1, v: 0 }, { t: 1.6, v: 85 }] } },
      effects: [{ type: 'Fill', color: { link: ['CONTROLS', 'Text Color 2'] } }],
      block: { ...legal, lines: blockLines(legal, place(x0), legalFirst), align, dir: directionOf(v.legal), kerning: true },
    });
    comp.layers.unshift(comp.layers.pop());
    boxes.push({ slot: 'legal', rect: blockRect(legal, place(x0), legalFirst, align) });
    if (legal.clipped) clipped.push('legal');
  }
  // The logo is drawn inside each item, on the panel it sits over, so it changes colour with the wipe.
  if (corner) {
    const name = item.left ? 'Background Color 1' : 'Background Color 2', ground = v[item.left ? 'background1' : 'background2'];
    const logo = logoArt(env.images.logo, F.cornerLogo, corner.scale, contrast('#ffffff', ground) < 1.6 ? 'dark' : 'light');
    const x = W - F.safe[2] - logo.w / 2, y = Math.max(F.cornerLogo.y, F.safe[1] + logo.h / 2), at = (px, py) => [env.rtl ? W - px : px, py];
    const path = corner.position, end = settled(path), travel = path.k[0].v[0] - end[0], first = index === 1;
    comp.layers.unshift({
      id: 'logo', type: 'image', in: first ? path.k[0].t : 0, out: SETTLED, image: logo.canvas, size: [logo.w, logo.h],
      matte: { layer: comp.layers.find((l) => l.enabled !== false && linkOf(l) === name).id, type: 'alpha' },
      transform: { anchor: [logo.w / 2, logo.h / 2], position: first ? mapKeys(path, ([px, py]) => at(x + ((px - end[0]) / travel) * (F.safe[2] + logo.w + 46), y + py - end[1])) : at(x, y) },
    });
    const [cx] = at(x, y);
    boxes.push({ slot: 'logo', rect: [cx - logo.w / 2, y - logo.h / 2, cx + logo.w / 2, y + logo.h / 2] });
  }
  return { comp, boxes, clipped, photoBox };
}

// Sizes outside the limits in the manifest are brought back to them. Anything that is not a number uses the default.
function withinLimits(values, slots) {
  const out = { ...values };
  for (const { id, type, min, max, default: usual } of slots) {
    if (type !== 'number') continue;
    const n = values[id] === '' || values[id] === null ? NaN : Number(values[id]);
    out[id] = Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : usual;
  }
  return out;
}

export function compose(scene, env) {
  env.values = withinLimits(env.values, env.manifest.slots);
  const { values: v, format, locale, w: W, h: H } = env, F = FORMATS[format];
  env.rtl = LOCALES[locale]?.dir === 'rtl' || [1, 2, 3, 4].filter((n) => isRTL(String(v[`product${n}.title`] ?? ''))).length > 2;
  const main = clone(scene.comps[scene.main]), report = [];
  const items = main.layers.filter((l) => l.type === 'comp' && /_Product_Item$/.test(l.comp)).sort((a, b) => a.in - b.in);
  const [corner, end] = main.layers.filter((l) => l.comp === 'Your Logo').sort((a, b) => b.in - a.in);
  const scale = (v['logo.scale'] ?? 100) / 100, { logo } = env.images;
  items.forEach((l, n) => {
    const { comp, boxes, clipped, photoBox } = buildItem(scene, l.comp, n + 1, env, logo && { scale, position: corner.transform.position });
    l.content = comp;
    l.transform = {};
    report.push({ time: Math.round((l.in + 4.95) * 100) / 100, boxes, clipped, photoBox, id: `product${n + 1}` });
  });

  const controls = main.layers.find((l) => l.name === 'CONTROLS'), backdrop = main.layers.find((l) => l.type === 'solid' && l !== controls);
  Object.assign(backdrop, { size: [W, H], transform: {}, color: { link: ['', 'endBackground'] } });
  if (logo) {
    const big = logoArt(logo, F.endLogo, scale, 'dark');
    Object.assign(end, { type: 'image', image: big.canvas, size: [big.w, big.h], effects: [], transform: { anchor: [big.w / 2, big.h / 2], position: [W / 2, H / 2] } });
  }
  main.layers = main.layers.filter((l) => l !== controls && l !== corner && (logo || l !== end));

  const endBoxes = [];
  const small = fit({ text: v.legal, weight: 400, size: F.legal.size, leading: F.legal.size * 1.35, tracking: 0, maxWidth: W - 2 * (F.x ?? 300), maxLines: 2, minScale: 0.8, locale });
  if (small.lines.length) {
    const y = F.endLegal - (small.lines.length - 1) * small.leading, at = main.layers.indexOf(backdrop);
    main.layers.splice(at, 0, {
      id: 'end-legal', type: 'text', in: items.at(-1).out, out: SETTLED, transform: {}, effects: [{ type: 'Fill', color: '#4a4a4a' }],
      block: { ...small, lines: blockLines(small, W / 2, y), align: 'center', dir: directionOf(v.legal), kerning: true },
    });
    endBoxes.push({ slot: 'legal', rect: blockRect(small, W / 2, y, 'center') });
  }
  report.push({ time: 24, boxes: endBoxes, clipped: small.clipped ? ['legal'] : [] });
  return {
    main, report, safe: [F.safe[0], F.safe[1], W - F.safe[2], H - F.safe[3]],
    links: {
      'Text Color 1': v.text1, 'Text Color 2': v.text2, 'Text Color 3': v.text3, 'Price Tag Color 1': v.tag1, 'Price Tag Color 2': v.tag2,
      'Background Color 1': v.background1, 'Background Color 2': v.background2, endBackground: v.endBackground,
    },
  };
}

const luminance = (hex) => {
  const m = /^#?([\da-f]{6})$/i.exec(hex ?? '');
  if (!m) return null;
  const [r, g, b] = [0, 2, 4].map((n) => parseInt(m[1].slice(n, n + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)];
  return x === null || y === null ? 21 : (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

export function inspect(composed, env) {
  const issues = [], seen = new Set(), label = (id) => env.manifest.slots.find((s) => s.id === id)?.label ?? id;
  const add = (slot, level, type, message, time) => {
    if (seen.has(slot + type)) return;
    seen.add(slot + type);
    issues.push({ slot, level, type, message, time });
  };
  const [x0, y0, x1, y1] = composed.safe, v = env.values;
  for (const { id, time, boxes, clipped, photoBox: p } of composed.report) {
    for (const slot of clipped) add(slot, 'error', 'overflow', `${label(slot)} is too long for its space`, time);
    for (const { slot, rect: [a, b, c, d] } of boxes) {
      if (a < x0 - 1 || b < y0 - 1 || c > x1 + 1 || d > y1 + 1) add(slot, 'warning', 'safe-area', `${label(slot)} is outside the safe area`, time);
      if (p && !slot.endsWith('.price') && Math.min(c, p[2]) - Math.max(a, p[0]) > 8 && Math.min(d, p[3]) - Math.max(b, p[1]) > 8) add(slot, 'warning', 'overlap', `${label(slot)} runs over the picture of ${label(`${id}.image`).replace(/ picture$/, '').toLowerCase()}`, time);
    }
  }
  composed.report.forEach(({ id, time }) => {
    if (id && !v[`${id}.image`]) add(`${id}.image`, 'warning', 'missing', `${label(`${id}.image`)} is empty`, time);
  });
  for (const [slot, image] of Object.entries(env.images)) {
    if (image && look(image).blank) add(slot, 'warning', 'missing', `${label(slot)} has nothing visible in it`, composed.report.find((r) => slot.startsWith(`${r.id}.`))?.time ?? 24);
  }
  for (const [slot, on, least, name] of [
    ['text1', 'background2', 3, 'Title'], ['text2', 'background2', 4.5, 'Subtitle and legal line'], ['text3', 'background2', 4.5, 'Body text'], ['tag2', 'tag1', 3, 'Price'],
  ]) {
    const ratio = contrast(v[slot], v[on]);
    if (ratio < least) add(slot, 'warning', 'contrast', `${name} is hard to read on its background (${ratio.toFixed(1)}:1)`, 5);
  }
  return issues;
}
