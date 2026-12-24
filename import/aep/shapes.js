import { child, reader, sparse, path, prop, round } from './values.js';
import { NAMES } from './tables.js';

// Blend menu as effects and layer styles number it. Shapes have no Dissolve entry.
export const BLEND_MENU = ['normal', 'dissolve', '', 'darken', 'multiply', 'colorBurn', 'linearBurn', 'darkerColor', '', 'lighten', 'screen', 'colorDodge', 'linearDodge', 'lighterColor', '', 'overlay', 'softLight', 'hardLight', 'linearLight', 'vividLight', 'pinLight', 'hardMix', '', 'difference', 'exclusion', '', 'hue', 'saturation', 'color', 'luminosity'];
const SHAPE_BLEND = BLEND_MENU.filter(name => name !== 'dissolve');
const CANVAS = { colorBurn: 'color-burn', colorDodge: 'color-dodge', linearDodge: 'lighter', add: 'lighter', softLight: 'soft-light', hardLight: 'hard-light' };
const TITLES = { Rectangle: 'Rectangle Path', Ellipse: 'Ellipse Path', Polystar: 'Polystar Path' };
const JOINS = ['miter', 'round', 'bevel'], CAPS = ['butt', 'round', 'square'], CORNERS = ['corner', 'smooth'];
export const canvasBlend = name => CANVAS[name] || name;

const lerp = (a, b, t) => a + (b - a) * t;
function sample(stops, at, key) {
  let n = stops.findIndex(s => s.at >= at);
  if (n < 0) return stops[stops.length - 1][key];
  if (n === 0) return stops[0][key];
  const a = stops[n - 1], b = stops[n], span = b.at - a.at;
  let t = span > 0 ? (at - a.at) / span : 1;
  const mid = Math.max(0.001, Math.min(0.999, a.mid));
  t = t < mid ? t / mid / 2 : 0.5 + (t - mid) / (1 - mid) / 2;
  return Array.isArray(a[key]) ? a[key].map((x, i) => lerp(x, b[key][i], t)) : lerp(a[key], b[key], t);
}

// Colour and opacity stops joined into one list, with an extra stop wherever a midpoint is off centre.
export function gradientStops(g, hex) {
  const order = list => [...list].sort((a, b) => a.at - b.at);
  const colors = order(g?.colors?.length ? g.colors : [{ at: 0, mid: 0.5, color: [1, 1, 1] }, { at: 1, mid: 0.5, color: [0, 0, 0] }]);
  const alphas = order(g?.alphas?.length ? g.alphas : [{ at: 0, mid: 0.5, alpha: 1 }]);
  const at = new Set();
  for (const list of [colors, alphas]) {
    list.forEach((s, i) => {
      at.add(s.at);
      if (list[i + 1] && Math.abs(s.mid - 0.5) > 0.005) at.add(lerp(s.at, list[i + 1].at, s.mid));
    });
  }
  return [...at].sort((a, b) => a - b).map(x => ({ at: round(x), color: hex(sample(colors, x, 'color')), opacity: round(sample(alphas, x, 'alpha')) }));
}

function transform(group, factor) {
  const get = reader(group, factor);
  return sparse({
    anchor: get.vec('ADBE Vector Anchor'), position: get.vec('ADBE Vector Position'), scale: get.vec('ADBE Vector Scale'), rotation: get('ADBE Vector Rotation'),
    opacity: get('ADBE Vector Group Opacity'), skew: get('ADBE Vector Skew'), skewAxis: get('ADBE Vector Skew Axis'),
  }, { anchor: [0, 0], position: [0, 0], scale: [100, 100], rotation: 0, opacity: 100, skew: 0, skewAxis: 0 });
}

function gradient(get, group, hex, factor) {
  const type = get.number('ADBE Vector Grad Type');
  const out = {
    kind: type === 2 ? 'radial' : 'linear', from: get.vec('ADBE Vector Grad Start Pt'), to: get.vec('ADBE Vector Grad End Pt'),
    stops: prop(child(group, 'ADBE Vector Grad Colors'), g => gradientStops(g, hex), 1, factor) ?? gradientStops(null, hex),
  };
  if (type === 2) Object.assign(out, sparse({ highlight: get('ADBE Vector Grad HiLite Length'), highlightAngle: get('ADBE Vector Grad HiLite Angle') }, { highlight: 0, highlightAngle: 0 }));
  return out;
}

function pen(get, group, factor) {
  const out = { width: get('ADBE Vector Stroke Width'), cap: get.choice('ADBE Vector Stroke Line Cap', CAPS), join: get.choice('ADBE Vector Stroke Line Join', JOINS) };
  if (out.join === 'miter') out.miter = get('ADBE Vector Stroke Miter Limit');
  const dashes = child(group, 'ADBE Vector Stroke Dashes');
  if (dashes?.props.length) {
    const list = [];
    for (let n = 1; n <= 3; n++) {
      const dash = child(dashes, `ADBE Vector Stroke Dash ${n}`), gap = child(dashes, `ADBE Vector Stroke Gap ${n}`);
      if (dash) list.push(prop(dash, undefined, 0, factor), prop(gap || dash, undefined, 0, factor));
    }
    if (list.length) {
      out.dashes = list;
      const offset = child(dashes, 'ADBE Vector Stroke Offset');
      if (offset) out.dashOffset = prop(offset, undefined, 0, factor);
    }
  }
  const t = child(group, 'ADBE Vector Stroke Taper'), w = child(group, 'ADBE Vector Stroke Wave');
  if (t?.props.length) {
    const g = reader(t, factor), taper = sparse({
      startLength: g('ADBE Vector Taper Start Length'), endLength: g('ADBE Vector Taper End Length'), startWidth: g('ADBE Vector Taper Start Width'), endWidth: g('ADBE Vector Taper End Width'),
      startEase: g('ADBE Vector Taper Start Ease'), endEase: g('ADBE Vector Taper End Ease'),
    }, { startLength: 0, endLength: 0 });
    if (taper.startLength !== undefined || taper.endLength !== undefined) out.taper = { ...taper, units: g.choice('ADBE Vector Taper Length Units', ['percent', 'pixels']) };
  }
  if (w?.props.length) {
    const g = reader(w, factor), amount = g('ADBE Vector Taper Wave Amount');
    if (amount !== 0) out.wave = { amount, units: g.choice('ADBE Vector Taper Wave Units', ['pixels', 'cycles']), length: g('ADBE Vector Taper Wavelength'), cycles: g('ADBE Vector Taper Wave Cycles'), phase: g('ADBE Vector Taper Wave Phase') };
  }
  return out;
}

const wild = get => ({
  correlation: get('ADBE Vector Correlation'), temporalPhase: get('ADBE Vector Temporal Phase'), spatialPhase: get('ADBE Vector Spatial Phase'), seed: get('ADBE Vector Random Seed'),
});

function read(node, get, factor, hex) {
  switch (node.match) {
    case 'ADBE Vector Group': {
      const t = transform(child(node, 'ADBE Vector Transform Group'), factor);
      return { type: 'group', items: readShapes(child(node, 'ADBE Vectors Group'), factor, hex), ...(Object.keys(t).length ? { transform: t } : {}) };
    }
    case 'ADBE Vector Shape - Group': return { type: 'path', path: prop(child(node, 'ADBE Vector Shape'), path, 1, factor) ?? path(null) };
    case 'ADBE Vector Shape - Rect': return { type: 'rect', size: get.vec('ADBE Vector Rect Size'), position: get.vec('ADBE Vector Rect Position'), roundness: get('ADBE Vector Rect Roundness') };
    case 'ADBE Vector Shape - Ellipse': return { type: 'ellipse', size: get.vec('ADBE Vector Ellipse Size'), position: get.vec('ADBE Vector Ellipse Position') };
    case 'ADBE Vector Shape - Star': return {
      type: 'star', kind: get.choice('ADBE Vector Star Type', ['star', 'polygon']), points: get('ADBE Vector Star Points'), position: get.vec('ADBE Vector Star Position'), rotation: get('ADBE Vector Star Rotation'),
      innerRadius: get('ADBE Vector Star Inner Radius'), outerRadius: get('ADBE Vector Star Outer Radius'), innerRoundness: get('ADBE Vector Star Inner Roundess'), outerRoundness: get('ADBE Vector Star Outer Roundess'),
    };
    case 'ADBE Vector Graphic - Fill': return { type: 'fill', color: get.color('ADBE Vector Fill Color'), opacity: get('ADBE Vector Fill Opacity'), rule: get.choice('ADBE Vector Fill Rule', ['nonzero', 'evenodd']) };
    case 'ADBE Vector Graphic - G-Fill': return { type: 'gradientFill', ...gradient(get, node, hex, factor), opacity: get('ADBE Vector Fill Opacity'), rule: get.choice('ADBE Vector Fill Rule', ['nonzero', 'evenodd']) };
    case 'ADBE Vector Graphic - Stroke': return { type: 'stroke', color: get.color('ADBE Vector Stroke Color'), opacity: get('ADBE Vector Stroke Opacity'), ...pen(get, node, factor) };
    case 'ADBE Vector Graphic - G-Stroke': return { type: 'gradientStroke', ...gradient(get, node, hex, factor), opacity: get('ADBE Vector Stroke Opacity'), ...pen(get, node, factor) };
    case 'ADBE Vector Filter - Trim': return { type: 'trim', start: get('ADBE Vector Trim Start'), end: get('ADBE Vector Trim End'), offset: get('ADBE Vector Trim Offset'), mode: get.choice('ADBE Vector Trim Type', ['simultaneously', 'individually']) };
    case 'ADBE Vector Filter - Merge': return { type: 'merge', mode: get.choice('ADBE Vector Merge Type', ['merge', 'add', 'subtract', 'intersect', 'exclude']) };
    case 'ADBE Vector Filter - RC': return { type: 'round', radius: get('ADBE Vector RoundCorner Radius') };
    case 'ADBE Vector Filter - PB': return { type: 'pucker', amount: get('ADBE Vector PuckerBloat Amount') };
    case 'ADBE Vector Filter - Twist': return { type: 'twist', angle: get('ADBE Vector Twist Angle'), center: get.vec('ADBE Vector Twist Center') };
    case 'ADBE Vector Filter - Zigzag': return { type: 'zigzag', size: get('ADBE Vector Zigzag Size'), ridges: get('ADBE Vector Zigzag Detail'), points: get.choice('ADBE Vector Zigzag Points', CORNERS) };
    case 'ADBE Vector Filter - Offset': return { type: 'offset', amount: get('ADBE Vector Offset Amount'), join: get.choice('ADBE Vector Offset Line Join', JOINS), miter: get('ADBE Vector Offset Miter Limit'), copies: get('ADBE Vector Offset Copies'), copyOffset: get('ADBE Vector Offset Copy Offset') };
    case 'ADBE Vector Filter - Roughen': return { type: 'wiggle', size: get('ADBE Vector Roughen Size'), detail: get('ADBE Vector Roughen Detail'), points: get.choice('ADBE Vector Roughen Points', CORNERS), wigglesPerSecond: get('ADBE Vector Temporal Freq'), ...wild(get) };
    case 'ADBE Vector Filter - Wiggler': {
      const t = reader(child(node, 'ADBE Vector Wiggler Transform'), factor);
      return { type: 'wiggleTransform', wigglesPerSecond: get('ADBE Vector Xform Temporal Freq'), ...wild(get), anchor: t.vec('ADBE Vector Wiggler Anchor'), position: t.vec('ADBE Vector Wiggler Position'), scale: t.vec('ADBE Vector Wiggler Scale'), rotation: t('ADBE Vector Wiggler Rotation') };
    }
    case 'ADBE Vector Filter - Repeater': {
      const t = reader(child(node, 'ADBE Vector Repeater Transform'), factor);
      return {
        type: 'repeater', copies: get('ADBE Vector Repeater Copies'), offset: get('ADBE Vector Repeater Offset'), composite: get.choice('ADBE Vector Repeater Order', ['below', 'above']),
        transform: { anchor: t.vec('ADBE Vector Repeater Anchor'), position: t.vec('ADBE Vector Repeater Position'), scale: t.vec('ADBE Vector Repeater Scale'), rotation: t('ADBE Vector Repeater Rotation'), startOpacity: t('ADBE Vector Repeater Opacity 1'), endOpacity: t('ADBE Vector Repeater Opacity 2') },
      };
    }
    default: return { type: 'other', match: node.match };
  }
}

// Contents of a shape layer or group. Hidden items stay in the list so positions match the file.
export function readShapes(group, factor, hex) {
  const count = {};
  return (group?.props || []).filter(p => p.props).map(node => {
    const get = reader(node, factor), { type, ...rest } = read(node, get, factor, hex);
    const title = TITLES[NAMES[node.match]] || NAMES[node.match] || node.match, n = count[title] = (count[title] || 0) + 1;
    const item = { type, name: node.own ? node.name.trim() : `${title} ${n}`, ...rest };
    if (!node.on) item.enabled = false;
    const blend = SHAPE_BLEND[get.number('ADBE Vector Blend Mode') - 1];
    if (blend && blend !== 'normal') item.blend = canvasBlend(blend);
    if (/^(rect|ellipse|star|path)$/.test(type) && get.number('ADBE Vector Shape Direction') === 3) item.reversed = true;
    if (/ill$|troke$/.test(type) && get.number('ADBE Vector Composite Order') === 2) item.above = true;
    return item;
  });
}
