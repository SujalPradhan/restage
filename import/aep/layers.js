import { child, prop, reader, sparse, point, plain, hex, round, path, same } from './values.js';
import { readShapes, gradientStops, canvasBlend, BLEND_MENU } from './shapes.js';
import { listParams, TYPE } from './params.js';
import { textStyle } from './text.js';
import { CHILDREN, DEFAULTS, NAMES } from './tables.js';

const BLENDS = ['normal', '', 'normal', 'dissolve', 'add', 'multiply', 'screen', 'overlay', 'softLight', 'hardLight', 'darken', 'lighten', 'classicDifference', 'hue', 'saturation', 'color', 'luminosity', 'stencilAlpha', 'stencilLuma', 'silhouetteAlpha', 'silhouetteLuma', 'luminescentPremul', 'alphaAdd', 'classicColorDodge', 'classicColorBurn', 'exclusion', 'difference', 'colorDodge', 'colorBurn', 'linearDodge', 'linearBurn', 'linearLight', 'vividLight', 'pinLight', 'hardMix', 'lighterColor', 'darkerColor', 'subtract', 'divide'];
const MATTES = ['', 'alpha', 'alphaInverted', 'luma', 'lumaInverted'];
const MASK_MODES = ['none', 'add', 'subtract', 'intersect', 'lighten', 'darken', 'difference'];
const LIGHTS = ['parallel', 'spot', 'point', 'ambient', 'environment'];
const STYLES = { dropShadow: 'dropShadow', innerShadow: 'innerShadow', outerGlow: 'outerGlow', innerGlow: 'innerGlow', bevelEmboss: 'bevel', chromeFX: 'satin', solidFill: 'colorOverlay', gradientFill: 'gradientOverlay', patternFill: 'patternOverlay', frameFX: 'stroke' };
const BY = ['characters', 'charactersNoSpaces', 'words', 'lines'], SHAPES = ['square', 'rampUp', 'rampDown', 'triangle', 'round', 'smooth'];
const MODES = ['add', 'subtract', 'intersect', 'min', 'max', 'difference'];
const camel = s => s.replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).map((w, i) => (i ? w[0].toUpperCase() : w[0].toLowerCase()) + w.slice(1)).join('');
const LENS = 0.72;

function transform(layer, comp, factor) {
  const group = child(layer.root, 'ADBE Transform Group'), get = reader(group, factor), dims = layer.threeD ? 3 : 2;
  const seen = layer.type === 'camera' || layer.type === 'light', zoom = comp.width * comp.par / LENS, middle = [comp.width / 2, comp.height / 2, 0];
  const cameraZoom = () => { const z = child(child(layer.root, 'ADBE Camera Options Group'), 'ADBE Camera Zoom'); return z?.keys?.[0]?.v ?? z?.value ?? zoom; };
  const home = layer.type === 'camera' ? [middle[0], middle[1], -cameraZoom()] : layer.type === 'light' ? [middle[0] + 0.03 * zoom, middle[1] - 0.03 * zoom, -zoom / 4] : middle;
  const centre = seen ? middle : layer.size && !layer.isNull && layer.type !== 'model' ? [layer.size[0] / 2, layer.size[1] / 2, 0] : [0, 0, 0];
  const at = child(group, 'ADBE Position');
  const axis = (n) => { const p = child(group, `ADBE Position_${n}`); return p ? prop(p, plain, 1, factor) : round(home[n]); };
  const values = {
    anchor: get.vec('ADBE Anchor Point', dims) ?? centre.slice(0, dims).map(round),
    position: at?.split ? { x: axis(0), y: axis(1), ...(dims === 3 ? { z: axis(2) } : {}) } : get.vec('ADBE Position', dims) ?? home.slice(0, dims).map(round),
    scale: get.vec('ADBE Scale', dims) ?? [100, 100, 100].slice(0, dims),
    rotation: get('ADBE Rotate Z') ?? 0,
    opacity: layer.isNull ? undefined : get('ADBE Opacity') ?? 100,
  };
  if (dims === 3) Object.assign(values, { rotationX: get('ADBE Rotate X') ?? 0, rotationY: get('ADBE Rotate Y') ?? 0, orientation: get.vec('ADBE Orientation', 3) ?? [0, 0, 0] });
  const none = [0, 0, 0].slice(0, dims);
  return sparse(values, { anchor: none, position: none, scale: [100, 100, 100].slice(0, dims), rotation: 0, opacity: 100, rotationX: 0, rotationY: 0, orientation: none });
}

const TYPES = { [TYPE.layer]: 'layer', [TYPE.integer]: 'number', [TYPE.scalar]: 'number', [TYPE.slider]: 'number', [TYPE.angle]: 'angle', [TYPE.bool]: 'bool', [TYPE.color]: 'color', [TYPE.point]: 'point', [TYPE.point3]: 'point', [TYPE.popup]: 'choice' };
const EMPTY = new Set([TYPE.none, TYPE.groupStart, TYPE.groupEnd, TYPE.button]);
const put = (target, key, value) => Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });

function guess(node) {
  if (node.kind === 'curve') return 'curve';
  if (node.color) return 'color';
  if (node.dims > 1) return 'point';
  return node.kind || node.still || node.value === null ? 'other' : 'number';
}

function nested(group, factor) {
  const out = {};
  for (const [n, p] of group.props.entries()) {
    const key = Object.hasOwn(out, p.match) ? `${p.match}#${n}` : p.match;
    put(out, key, p.props ? { name: p.name, type: 'other', params: nested(p, factor) } : { name: p.name, type: guess(p), ...stored(p, guess(p), factor) });
  }
  return out;
}

function stored(node, type, factor) {
  if (node.kind === 'path') return { value: prop(node, path, 1, factor) };
  if (type === 'color') return { value: prop(node, hex, 1, factor) };
  if (type === 'curve') return { value: prop(node, v => v || [], 1, factor) };
  if (type === 'point') return { value: prop(node, plain, node.keys?.[0]?.ei.length === 1 ? 1 : node.dims, factor) };
  if (type === 'other' && (node.still || node.value === null)) return {};
  return { value: prop(node, plain, 0, factor) };
}

export function effects(layer, factor) {
  return (child(layer.root, 'ADBE Effect Parade')?.props || []).filter(p => p.params).map(node => {
    const params = {};
    for (const p of listParams(node, layer.pointSize)) {
      const kind = TYPES[p.type] ?? (p.prop && !p.prop.props && p.type === undefined ? guess(p.prop) : p.prop?.kind === 'curve' || p.match === 'ADBE CurvesCustom-0001' ? 'curve' : 'other');
      const item = { name: p.name, type: kind };
      if (p.prop?.props) Object.assign(item, { params: nested(p.prop, factor) });
      else if (EMPTY.has(p.type)) { /* headings and buttons carry no value */ }
      else if (kind === 'layer') {
        const id = p.prop ? p.prop.ref ?? 0 : p.value;
        item.value = id === -1 ? layer.id : id || null;
      } else if (p.type === TYPE.mask) { if (p.prop?.ref) item.value = p.prop.ref; }
      else if (p.prop && (p.prop.value !== null || p.prop.keys || p.prop.expr)) Object.assign(item, stored(p.prop, kind, factor));
      else if (p.value !== null && p.value !== undefined) item.value = kind === 'color' ? hex(p.value) : kind === 'curve' ? p.value : plain(p.value);
      if (p.options) item.options = p.options;
      if (p.prop && !p.prop.on) item.enabled = false;
      put(params, p.match, item);
    }
    const out = { match: node.match, name: node.name, params };
    if (!node.on || !layer.effectsOn) out.enabled = false;
    return out;
  });
}

export function masks(layer, factor) {
  return (child(layer.root, 'ADBE Mask Parade')?.props || []).filter(p => p.props).map((node, n) => {
    const get = reader(node, factor), shape = child(node, 'ADBE Mask Shape'), [w, h] = layer.source ? layer.size || [0, 0] : [0, 0];
    const out = {
      name: node.own ? node.name : `Mask ${n + 1}`, mode: MASK_MODES[node.mask?.mode ?? 1] || 'add', inverted: !!node.mask?.inverted,
      path: prop(shape?.value ? shape : null, path, 1, factor) ?? { v: [[0, 0], [0, h], [w, h], [w, 0]], closed: true },
      feather: get.vec('ADBE Mask Feather'), opacity: get('ADBE Mask Opacity'), expansion: get('ADBE Mask Offset'),
    };
    if (node.mask) out.id = node.mask.id;
    if (!node.on) out.enabled = false;
    return out;
  });
}

function styles(layer, factor) {
  const group = child(layer.root, 'ADBE Layer Styles');
  if (!group?.props) return [];
  return group.props.filter(p => p.props && p.on && p.match.includes('/')).map(node => {
    const kind = node.match.slice(0, node.match.indexOf('/')), get = reader(node, factor), params = {};
    for (const match of CHILDREN[node.match] || node.props.map(p => p.match)) {
      const key = match.slice(match.indexOf('/') + 1), usual = DEFAULTS[match], leaf = child(node, match);
      const name = key === 'mode2' ? 'mode' : key;
      if (key === 'gradient') params.stops = prop(leaf, g => gradientStops(g, hex), 1, factor) ?? gradientStops(null, hex);
      else if (/mode/i.test(key) && usual !== undefined) { const m = BLEND_MENU[get.number(match) - 1]; params[name] = canvasBlend(m || 'normal'); }
      else if (Array.isArray(usual) && usual.length === 4) params[name] = get.color(match);
      else if (Array.isArray(usual)) params[name] = get.vec(match);
      else params[name] = get(match);
    }
    return { type: STYLES[kind] || kind, name: NAMES[node.match] || kind, params };
  });
}

const PROPS = {
  'ADBE Text Anchor Point 3D': ['anchor', 3], 'ADBE Text Position 3D': ['position', 3], 'ADBE Text Scale 3D': ['scale', 3], 'ADBE Text Skew': ['skew'], 'ADBE Text Skew Axis': ['skewAxis'],
  'ADBE Text Rotation X': ['rotationX'], 'ADBE Text Rotation Y': ['rotationY'], 'ADBE Text Rotation': ['rotation'], 'ADBE Text Opacity': ['opacity'], 'ADBE Text Fill Opacity': ['fillOpacity'], 'ADBE Text Stroke Opacity': ['strokeOpacity'],
  'ADBE Text Fill Color': ['fill', 'color'], 'ADBE Text Stroke Color': ['stroke', 'color'], 'ADBE Text Fill Hue': ['fillHue'], 'ADBE Text Stroke Hue': ['strokeHue'], 'ADBE Text Fill Saturation': ['fillSaturation'], 'ADBE Text Stroke Saturation': ['strokeSaturation'],
  'ADBE Text Fill Brightness': ['fillBrightness'], 'ADBE Text Stroke Brightness': ['strokeBrightness'], 'ADBE Text Stroke Width': ['strokeWidth'], 'ADBE Text Line Anchor': ['lineAnchor'], 'ADBE Text Track Type': ['trackingType'], 'ADBE Text Tracking Amount': ['tracking'],
  'ADBE Text Character Change Type': ['charAlignment'], 'ADBE Text Character Range': ['charRange'], 'ADBE Text Character Replace': ['charValue'], 'ADBE Text Character Offset': ['charOffset'], 'ADBE Text Line Spacing': ['lineSpacing', 2], 'ADBE Text Blur': ['blur', 2],
};

function selector(node, factor) {
  const get = reader(node, factor), more = reader(child(node, 'ADBE Text Range Advanced'), factor);
  let out;
  if (node.match === 'ADBE Text Expressible Selector') out = { type: 'amount', by: get.choice('ADBE Text Range Type2', BY), amount: get('ADBE Text Expressible Amount', plain, 3) };
  else if (node.match === 'ADBE Text Wiggly Selector') {
    out = {
      type: 'wiggly', by: get.choice('ADBE Text Range Type2', BY), mode: get.choice('ADBE Text Selector Mode', MODES), max: get('ADBE Text Wiggly Max Amount'), min: get('ADBE Text Wiggly Min Amount'),
      wigglesPerSecond: get('ADBE Text Temporal Freq'), correlation: get('ADBE Text Character Correlation'), temporalPhase: get('ADBE Text Temporal Phase'), spatialPhase: get('ADBE Text Spatial Phase'),
      lockDimensions: get.number('ADBE Text Wiggly Lock Dim') === 1, seed: get('ADBE Text Wiggly Random Seed'),
    };
  } else if (node.match === 'ADBE Text Selector') {
    const index = more.number('ADBE Text Range Units') === 2, unit = index ? 'Index' : 'Percent';
    out = {
      type: 'range', by: more.choice('ADBE Text Range Type2', BY), start: get(`ADBE Text ${unit} Start`), end: get(`ADBE Text ${unit} End`), offset: get(`ADBE Text ${unit} Offset`),
      shape: more.choice('ADBE Text Range Shape', SHAPES), smoothness: more('ADBE Text Selector Smoothness'),
      ...sparse({
        units: index ? 'index' : 'percent', mode: more.choice('ADBE Text Selector Mode', MODES), amount: more('ADBE Text Selector Max Amount'), easeHigh: more('ADBE Text Levels Max Ease'), easeLow: more('ADBE Text Levels Min Ease'),
        randomize: more.number('ADBE Text Randomize Order') === 1, seed: more('ADBE Text Random Seed'),
      }, { units: 'percent', mode: 'add', amount: 100, easeHigh: 0, easeLow: 0, randomize: false, seed: 0 }),
    };
  } else out = { type: 'other', match: node.match };
  out.name = node.name;
  if (!node.on) out.enabled = false;
  return out;
}

function animator(node, dims, factor, note) {
  const props = {};
  for (const p of child(node, 'ADBE Text Animator Properties')?.props || []) {
    if (p.props) continue;
    const [key, kind = 1] = PROPS[p.match] || [];
    if (!key) {
      if (p.match.startsWith('ADBE Text VF Axis')) note('font-axis', 'approx', 'Animated font axes (variable fonts) are not reproduced');
      else if (!/3DText/.test(p.match)) props[camel(p.match.replace(/^ADBE Text /, ''))] = prop(p, plain, 0, factor);
      continue;
    }
    const value = kind === 'color' ? prop(p, hex, 1, factor) : kind > 1 ? prop(p, point(kind === 3 ? dims : 2), kind === 3 ? dims : 2, factor) : prop(p, plain, 0, factor);
    const usual = DEFAULTS[p.match], still = Array.isArray(usual) && kind !== 'color' ? usual.slice(0, kind === 3 ? dims : 2) : usual;
    if (kind === 'color' || !same(value, still)) props[key] = value;
  }
  const out = { name: node.name, props, selectors: (child(node, 'ADBE Text Selectors')?.props || []).filter(p => p.props).map(p => selector(p, factor)) };
  if (!node.on) out.enabled = false;
  return out;
}

function text(layer, factor, note) {
  const group = child(layer.root, 'ADBE Text Properties'), source = child(group, 'ADBE Text Document');
  const style = doc => doc ? textStyle(doc, hex, round) : { text: '', font: '', family: '', style: 'Regular', weight: 400, size: 12, leading: null, tracking: 0, justify: 'left', baselineShift: 0 };
  let doc = source ? prop(source, style, 1, factor) : style(null);
  if (doc.k) for (const k of doc.k) { delete k.i; delete k.o; delete k.linear; k.hold = true; }
  const out = { doc }, animators = (child(group, 'ADBE Text Animators')?.props || []).filter(p => p.props).map(p => animator(p, layer.perChar3D ? 3 : 2, factor, note));
  if (animators.length) out.animators = animators;
  const road = child(group, 'ADBE Text Path Options'), get = reader(road, factor), mask = child(road, 'ADBE Text Path');
  const id = mask ? mask.ref ?? mask.value : 0;
  if (id > 0) out.path = { mask: id, reverse: get('ADBE Text Reverse Path'), perpendicular: get('ADBE Text Perpendicular To Path'), force: get('ADBE Text Force Align Path'), first: get('ADBE Text First Margin'), last: get('ADBE Text Last Margin') };
  const more = child(group, 'ADBE Text More Options'), g = reader(more, factor);
  if (more) {
    const extra = sparse({
      group: g.choice('ADBE Text Anchor Point Option', ['character', 'word', 'line', 'all']), align: g.vec('ADBE Text Anchor Point Align'),
      order: g.choice('ADBE Text Render Order', ['perCharacter', 'fillsOverStrokes', 'strokesOverFills']), blend: canvasBlend(BLEND_MENU[g.number('ADBE Text Character Blend Mode') - 1] || 'normal'),
    }, { group: 'character', align: [0, 0], order: 'perCharacter', blend: 'normal' });
    if (Object.keys(extra).length) out.more = extra;
  }
  if (layer.perChar3D) out.perCharacter3D = true;
  return out;
}

function options(group, prefix, factor) {
  const out = {};
  for (const p of group?.props || []) {
    if (p.props) continue;
    const key = camel(p.match.replace(prefix, '').replace(/^ADBE /, '').replace(' Feather 2', ' Feather'));
    out[key] = p.ref !== undefined && p.value === null ? p.ref : prop(p, p.color ? hex : plain, p.color ? 1 : 0, factor);
  }
  return out;
}

export function markers(node) {
  return (node?.keys || []).filter(k => k.v).map(k => {
    const m = { t: round(k.t), label: k.v.comment };
    if (k.v.duration) m.duration = round(k.v.duration);
    for (const key of ['chapter', 'url', 'cue']) if (k.v[key]) m[key] = k.v[key];
    if (Object.keys(k.v.params).length) m.params = k.v.params;
    return m;
  }).sort((a, b) => a.t - b.t);
}

const kindOf = layer => {
  if (layer.type === 'light' || layer.type === 'camera') return layer.type;
  if (layer.isNull) return 'null';
  if (layer.adjustment) return 'adjustment';
  if (layer.type === 'text' || layer.type === 'shape') return layer.type;
  const source = layer.source;
  if (!source) return 'null';
  if (source.type === 'comp') return 'comp';
  if (source.type !== 'footage') return 'null';
  if (source.source.kind === 'solid') return 'solid';
  return !source.width && source.source.sound ? 'audio' : 'footage';
};

// The stretch of the timeline a layer is on. After Effects keeps the in point of a reversed layer at its later end.
export function span(layer) {
  const [from, to] = layer.stretch < 0 ? [layer.out, layer.in] : [layer.in, layer.out];
  return { in: round(from), out: Math.max(round(from), round(to)) };
}

export function sceneLayer(layer, comp, above, note) {
  const type = kindOf(layer), factor = layer.factor, source = layer.source;
  const out = { id: layer.id, name: layer.name.trim(), type, ...span(layer), start: round(layer.start) };
  if (layer.stretch !== 100) out.stretch = round(layer.stretch);
  const remap = child(layer.root, 'ADBE Time Remapping');
  if (remap && (remap.keys || remap.expr)) out.remap = prop(remap, plain, 1, factor);
  if (!layer.enabled) out.enabled = false;
  if (source && !layer.audio && (source.type === 'comp' || source.source?.sound)) out.audio = false;
  if (layer.solo) out.solo = true;
  if (layer.guide) out.guide = true;
  if (layer.parent) out.parent = layer.parent;
  if (layer.matteType && MATTES[layer.matteType]) {
    const id = layer.matteId && comp.ids.has(layer.matteId) ? layer.matteId : above && above.type !== 'camera' && above.type !== 'light' ? above.id : undefined;
    if (id !== undefined) out.matte = { layer: id, type: MATTES[layer.matteType] };
  }
  const blend = layer.blendMode === 3 && layer.dissolve ? 'dancingDissolve' : BLENDS[layer.blendMode] || 'normal';
  if (blend !== 'normal') out.blend = canvasBlend(blend);
  if (layer.keepAlpha) out.keepAlpha = true;
  if (layer.collapse) out.collapse = true;
  if (layer.motionBlur && comp.blurOn) out.motionBlur = true;
  if (layer.frameBlend && comp.blendOn) out.frameBlend = layer.pixelMotion ? 'pixelMotion' : 'mix';
  if (layer.threeD) out.threeD = true;
  if (layer.quality !== 2) out.quality = layer.quality === 1 ? 'draft' : layer.quality === 0 ? 'wireframe' : 'best';
  if (layer.pathOrient) out.autoOrient = 'path';
  else if (layer.cameraOrient) out.autoOrient = 'camera';
  else if (layer.poiOrient && (type === 'camera' || type === 'light')) out.autoOrient = 'target';
  if (type !== 'null' && source) {
    if (source.type === 'comp') out.comp = `c${source.id}`;
    else if (source.type === 'footage' && source.source.kind === 'solid') out.color = hex(source.source.color);
    else if (source.type === 'footage' && source.source.kind !== 'none') out.asset = `a${source.id}`;
  }
  if (type === 'adjustment' && !source) out.size = [comp.width, comp.height];
  else if (layer.size) out.size = [...layer.size];
  out.transform = transform(layer, comp, factor);
  if (layer.type === 'text') out.text = text(layer, factor, note);
  if (layer.type === 'shape') out.shapes = readShapes(child(layer.root, 'ADBE Root Vectors Group'), factor, hex);
  const m = masks(layer, factor), e = effects(layer, factor), s = styles(layer, factor);
  if (m.length) out.masks = m;
  if (e.length) out.effects = e;
  if (s.length) out.styles = s;
  const blending = child(child(child(layer.root, 'ADBE Layer Styles'), 'ADBE Blend Options Group'), 'ADBE Adv Blend Group'), fill = child(blending, 'ADBE Layer Fill Opacity2');
  if (fill) { const v = prop(fill, plain, 0, factor); if (v !== 100) out.fillOpacity = v; }
  const levels = child(child(layer.root, 'ADBE Audio Group'), 'ADBE Audio Levels');
  if (levels && !same(prop(levels), [0, 0])) out.audioLevels = prop(levels, plain, 2, factor);
  if (type === 'camera') {
    out.camera = options(child(layer.root, 'ADBE Camera Options Group'), /^ADBE Camera /, factor);
    if (out.camera.zoom === undefined) out.camera.zoom = round(comp.width * comp.par / LENS);
  }
  if (type === 'light') {
    out.light = { kind: LIGHTS[layer.lightType] || 'point', intensity: 100, color: '#ffffff', ...(layer.lightType === 1 ? { coneAngle: 90, coneFeather: 50 } : {}), ...options(child(layer.root, 'ADBE Light Options Group'), /^ADBE Light /, factor) };
  }
  if (layer.threeD && (type === 'text' || type === 'shape' || layer.size)) {
    const material = options(child(layer.root, 'ADBE Material Options Group'), /^ADBE /, factor);
    if (Object.keys(material).length) out.material = material;
  }
  const marks = markers(child(layer.root, 'ADBE Marker'));
  if (marks.length) out.markers = marks;
  return out;
}
