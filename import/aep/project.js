import { ImportError } from '../errors.js';
import { readRiff } from '../riff.js';
import { readGroup } from './props.js';
import { Definitions } from './params.js';

const MAX_FOLDERS = 60, MAX_ITEMS = 100000;
const PAGES = { 256: 'macintosh', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5', 874: 'windows-874', 10001: 'shift_jis', 65001: 'utf-8' };
const KINDS = ['av', 'light', 'camera', 'text', 'shape', 'model', 'av', 'mesh'];
const ratio = (c, o, signed = true) => { const d = c.u32(o + 4); return d ? (signed ? c.s32(o) : c.u32(o)) / d : 0; };

// Old names are in the code page of the computer that saved the file, newer ones in UTF-8.
function decoderFor(root) {
  const page = root.find('nnhd')?.u16(26) || 1252;
  let old;
  try { old = new TextDecoder(PAGES[page] || `windows-${page}`); } catch { old = new TextDecoder('windows-1252'); }
  const strict = new TextDecoder('utf-8', { fatal: true });
  return { decode(b) { try { return strict.decode(b); } catch { return old.decode(b); } } };
}

function readHead(root) {
  const c = root.find('head');
  if (!c) return { major: 0, minor: 0, format: 0 };
  const w = c.u32(4);
  return { major: ((w >>> 26) & 31) * 8 + ((w >>> 19) & 7), minor: (w >>> 15) & 15, build: w & 255, format: c.u8(1) };
}

const joinFrame = (folder, name) => {
  if (!folder) return name;
  const slash = folder.includes('\\') ? '\\' : '/';
  return folder.replace(/[\\/]+$/, '') + slash + name;
};

export const baseName = path => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

function readSource(pin, ctx) {
  const s = pin?.find('sspc'), o = pin?.find('opti');
  if (!s) return { kind: 'none', width: 0, height: 0, duration: 0, fps: 0 };
  const native = s.u32(56) + s.u16(60) / 65536, conform = s.u16(148) + s.u16(150) / 65536;
  const loop = s.u32(126), length = ratio(s, 38, false), pulldown = s.u8(147) ? 0.8 : 1;
  const out = {
    kind: 'file', width: s.u16(32), height: s.u16(36), format: s.code(22), still: length === 0,
    fps: (conform || native) * pulldown,
    duration: (conform ? Math.round(length * native) / conform : length) * loop,
    par: ratio(s, 136, false) || 1, alpha: s.u8(73) !== 3, alphaMode: ['straight', 'premultiplied', 'ignore'][s.u8(73)], sound: s.f64(160) > 0, missing: !!(s.u8(115) & 1), loop,
  };
  const type = o?.size >= 4 ? o.code(0) : '';
  if (type === 'Soli') {
    out.kind = 'solid';
    out.color = [o.f32(14), o.f32(18), o.f32(22)];
    out.name = o.text(26, 256, ctx.decoder);
    return out;
  }
  if (type === '\0\0\0\0' && o.u16(4) === 2) {
    out.kind = 'placeholder';
    out.duration = length * loop;
    out.name = o.text(10, 256, ctx.decoder);
    return out;
  }
  let link = {};
  try { link = JSON.parse(pin.sub('Als2')?.find('alas')?.text() || '{}') || {}; } catch { ctx.problems.add('path'); }
  let path = typeof link.fullpath === 'string' ? link.fullpath : '';
  const frames = pin.sub('StVc')?.all('Utf8').map(k => k.text()) || [];
  out.sequence = link.target_is_folder === true;
  let start = s.u32(172), stop = s.u32(176);
  const pad = Math.min(s.u32(180), 20), at = pin.kids.indexOf(o), names = pin.kids.slice(0, at < 0 ? undefined : at).filter(k => k.type === 'Utf8').slice(-2).map(k => k.text());
  const [prefix, suffix] = names.length === 2 ? names : ['', ''];
  if (frames.length) {
    path = joinFrame(path, frames[0]);
    const digits = f => { const m = /(\d+)\D*$/.exec(f.slice(-60)); return m ? Number(m[1]) : 0xffffffff; };
    if (start === 0xffffffff) start = digits(frames[0]);
    if (stop === 0xffffffff) stop = digits(frames[frames.length - 1]);
  } else if (pad > 0 && start !== 0xffffffff && (prefix || suffix)) path = joinFrame(path, `${prefix}${String(start).padStart(pad, '0')}${suffix}`);
  out.path = path;
  out.listed = out.sequence && s.u32(172) === 0xffffffff && frames.length > 0;
  if (out.sequence) {
    out.start = start; out.end = stop; out.frames = frames.length || undefined;
    if (start !== 0xffffffff && stop !== 0xffffffff && (prefix || suffix)) out.pattern = `${prefix}[${String(start).padStart(pad, '0')}-${String(stop).padStart(pad, '0')}]${suffix}`;
  }
  if (type === '8BPS') out.part = o.text(344, 256);
  else if (type === 'TEXT') out.part = o.text(68, 256);
  return out;
}

function readComp(list, item) {
  const c = list.find('cdta');
  item.type = 'comp';
  if (!c) { item.width = item.height = item.duration = 0; item.fps = 30; item.layerLists = []; return; }
  Object.assign(item, {
    width: c.u16(140), height: c.u16(142), fps: c.u16(156) + c.u16(158) / 65536, duration: ratio(c, 44, false),
    background: [c.u8(52) / 255, c.u8(53) / 255, c.u8(54) / 255], par: ratio(c, 144, false) || 1,
    ticks: c.u32(8) || 1, hideShy: !!(c.u8(139) & 1), blurOn: !!(c.u8(139) & 8), blendOn: !!(c.u8(139) & 16),
    shutterAngle: c.u16(174), shutterPhase: c.s32(180), displayStart: ratio(c, 164),
  });
  const from = ratio(c, 28);
  item.workArea = [from, c.u32(36) === 0xffffffff ? item.duration : ratio(c, 36, false)];
  item.layerLists = list.subs('Layr');
  item.markerList = list.sub('SecL');
  item.panel = list.sub('CIF3') || list.sub('CIF2') || list.sub('CIFO');
}

function readItems(folder, parent, project, depth) {
  for (const list of folder.subs('Item')) {
    const c = list.find('idta');
    if (!c || project.items.size >= MAX_ITEMS) continue;
    const item = { id: c.u32(16), type: '', name: list.find('Utf8')?.text() || '', label: c.u8(58), parent };
    const type = c.u16(0);
    if (type === 1) {
      item.type = 'folder';
      const inside = list.sub('Sfdr');
      project.items.set(item.id, item);
      if (inside && depth < MAX_FOLDERS) readItems(inside, item.id, project, depth + 1);
      continue;
    }
    if (type === 4) readComp(list, item);
    else if (type === 7) {
      item.type = 'footage';
      const source = item.source = readSource(list.sub('Pin '), project.ctx);
      item.width = source.width; item.height = source.height; item.duration = source.duration; item.fps = source.fps;
      if (source.kind !== 'file') item.name = source.name || item.name;
      else if (!item.name) {
        const base = source.listed ? baseName(source.path.slice(0, -baseName(source.path).length - 1)) : source.sequence && source.duration && source.pattern || baseName(source.path);
        item.name = source.part && base !== source.pattern ? `${source.part}/${base}` : base;
      }
    } else { project.problems.add('item'); continue; }
    project.items.set(item.id, item);
  }
}

export const timeBase = (ticks, factor) => {
  const fixed = Math.round(Math.abs(factor) * 65536);
  return fixed <= 65536 ? ticks : Math.min(Math.floor(ticks * fixed / 65536), 115200);
};

function readLayer(list, comp, project) {
  const c = list.find('ldta');
  if (!c) return null;
  const f0 = c.u8(37), f1 = c.u8(38), f2 = c.u8(39), type = KINDS[c.u8(131)] || 'av';
  const divisor = c.u32(108), stretch = divisor ? c.s32(8) * 100 / divisor : 0, factor = stretch / 100 || 1;
  const start = ratio(c, 12), origin = factor < 0 ? start + factor / 3000 : start;
  const source = type === 'av' || type === 'model' ? project.items.get(c.u32(40)) || null : null;
  const layer = {
    id: c.u32(0), type, start, stretch, factor, origin, source, sourceId: c.u32(40), label: c.u8(61),
    in: origin + ratio(c, 20) * factor, out: origin + ratio(c, 28) * factor,
    quality: c.u16(4), blendMode: c.u8(99), matteType: c.u8(107), matteId: c.u32(160), parent: c.u32(132), lightType: c.u8(139),
    guide: !!(f0 & 2), pixelMotion: !!(f0 & 4), perChar3D: !!(f0 & 8), environment: !!(f0 & 32),
    isNull: !!(f1 & 128), poiOrient: !!(f1 & 64), cameraOrient: !!(f1 & 32), solo: !!(f1 & 8), threeD: !!(f1 & 4) || type === 'camera' || type === 'light', adjustment: !!(f1 & 2), pathOrient: !!(f1 & 1),
    collapse: !!(f2 & 128), shy: !!(f2 & 64), locked: !!(f2 & 32), frameBlend: !!(f2 & 16), motionBlur: !!(f2 & 8), effectsOn: !!(f2 & 4), audio: !!(f2 & 2), enabled: !!(f2 & 1),
    keepAlpha: !!(c.u8(103) & 1), dissolve: !!(c.u8(103) & 2),
  };
  layer.name = list.find('Utf8')?.text() || c.text(64, 32, project.ctx.decoder) || '';
  layer.ownName = !!layer.name;
  if (!layer.name && source) layer.name = source.name;
  const size = source?.width && source?.height ? [source.width, source.height] : null, whole = [comp.width, comp.height];
  const ctx = {
    ...project.ctx, threeD: layer.threeD, size, maskSize: source ? [source.width, source.height] : [1, 1],
    pointSize: layer.adjustment ? whole : size || (source || type === 'camera' || type === 'light' ? null : whole),
    time: { base: timeBase(comp.ticks, factor), factor, origin },
  };
  layer.size = size;
  layer.pointSize = ctx.pointSize || whole;
  layer.root = readGroup(list.sub('tdgp') || { kids: [], find: () => null }, 'ADBE Layer', ctx);
  if (source && source.duration > 0 && !(source.type === 'footage' && source.source.still) && stretch >= 0) {
    const remap = layer.root.props.find(p => p.match === 'ADBE Time Remapping');
    if (!remap?.keys) {
      layer.in = Math.max(layer.in, start);
      layer.out = Math.min(layer.out, start + source.duration * factor);
    }
  }
  return layer;
}

function readControllers(panel) {
  const nameOf = list => (list.sub('CpS2') || list.sub('CapS'))?.find('Utf8')?.text() || '';
  return {
    name: nameOf(panel),
    controllers: panel.subs('CCtl').map(list => {
      const path = [], target = list.sub('CPrp');
      try {
        const nodes = JSON.parse(target?.find('Utf8')?.text() || '{}') || {};
        for (const key of Object.keys(nodes).sort((a, b) => a - b).slice(0, 100)) {
          const { index, matchName } = nodes[key] || {};
          path.push({ match: String(matchName ?? ''), index: Number.isInteger(index) && index !== 0xffffffff ? index : null });
        }
      } catch { /* a damaged path leaves the control without a target */ }
      const type = list.find('CTyp')?.u32(0) ?? 0;
      return { uuid: list.find('Utf8')?.text() || '', name: nameOf(list), type, comp: target?.find('CCId')?.u32(0) ?? null, layer: target?.find('CLId')?.u32(0) ?? null, path };
    }),
  };
}

// Clears a parent link wherever following parents would come back to the same layer.
function breakLoops(layers) {
  const by = new Map(layers.map(l => [l.id, l])), done = new Set();
  for (const l of layers) {
    const seen = new Set();
    let at = l, last = null;
    while (at && !done.has(at)) {
      if (seen.has(at)) { last.parent = 0; break; }
      seen.add(at); last = at; at = by.get(at.parent);
    }
    for (const x of seen) done.add(x);
  }
}

// Clears the source of any layer that would nest a composition inside itself.
function breakNesting(comps, problems) {
  const state = new Map();
  for (const root of comps) {
    if (state.has(root)) continue;
    const stack = [[root, 0]];
    state.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1], layer = top[0].layers[top[1]++];
      if (!layer) { state.set(top[0], 2); stack.pop(); continue; }
      if (layer.source?.type !== 'comp') continue;
      const seen = state.get(layer.source);
      if (seen === 1) { layer.source = null; problems.add('nest'); } else if (!seen) { state.set(layer.source, 1); stack.push([layer.source, 0]); }
    }
  }
}

// Reads a project into plain items, layers and property trees, before any mapping to the scene format.
export function readProject(bytes, onStep = () => {}) {
  const { root, problems } = readRiff(bytes);
  const fold = root.sub('Fold');
  if (!fold) throw new ImportError('This project is damaged: its list of compositions is missing.', { code: 'damaged', hint: 'Open it in After Effects, save a copy, and try that.' });
  const version = readHead(root), ctx = { decoder: decoderFor(root), problems };
  ctx.defs = new Definitions(root, ctx);
  const project = { version, items: new Map(), problems, ctx, active: root.find('fcid')?.u32(0) ?? null };
  readItems(fold, 0, project, 0);
  const comps = [...project.items.values()].filter(i => i.type === 'comp');
  onStep(comps);
  let spare = 2 ** 32;
  for (const comp of comps) {
    comp.layers = comp.layerLists.map(l => readLayer(l, comp, project)).filter(Boolean);
    if (comp.markerList) comp.markers = readLayer(comp.markerList, comp, project)?.root.props.find(p => p.match === 'ADBE Marker') || null;
    if (comp.panel) Object.assign(comp, { panelInfo: readControllers(comp.panel) });
    comp.ids = new Set();
    for (const l of comp.layers) {
      if (comp.ids.has(l.id)) l.id = ++spare;
      comp.ids.add(l.id);
    }
    for (const l of comp.layers) if (!comp.ids.has(l.parent) || l.parent === l.id) l.parent = 0;
    breakLoops(comp.layers);
    delete comp.layerLists; delete comp.markerList; delete comp.panel;
  }
  breakNesting(comps, project.problems);
  return project;
}
