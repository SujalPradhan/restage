import { ImportError } from '../errors.js';
import { readProject, baseName } from './project.js';
import { sceneLayer, markers, span } from './layers.js';
import { hex, round } from './values.js';

const EXT = {
  image: /\.(png|jpe?g|gif|bmp|tiff?|webp|svg|heic|avif|tga|exr|hdr|dpx|cin|raw|cr2|nef|dng)$/i, video: /\.(mov|mp4|m4v|avi|webm|mkv|mxf|mpe?g|wmv|mts|m2ts|3gp|flv|prores)$/i,
  audio: /\.(wav|mp3|aiff?|aac|m4a|ogg|flac|wma)$/i, psd: /\.ps[db]$/i, ai: /\.(ai|eps|pdf)$/i,
};

function asset(item) {
  const s = item.source, file = baseName(s.path || ''), out = { id: `a${item.id}`, name: item.name, kind: 'other', file };
  if (s.kind === 'placeholder') { out.kind = s.still ? 'image' : 'video'; out.placeholder = true; out.file = item.name; }
  else if (s.sequence) out.kind = 'sequence';
  else out.kind = Object.keys(EXT).find(k => EXT[k].test(file)) || (!s.width && s.sound ? 'audio' : s.still && s.width ? 'image' : s.width ? 'video' : 'other');
  if (s.path) { out.path = s.path; const cut = s.path.length - file.length - 1; if (cut > 0) out.folder = s.path.slice(0, cut); }
  if (item.width && item.height) { out.width = item.width; out.height = item.height; }
  if (item.duration) { out.duration = round(item.duration); if (item.fps) out.fps = round(item.fps); }
  if (s.par && s.par !== 1) out.par = round(s.par);
  if (s.alpha && out.kind !== 'audio') { out.alpha = true; if (s.alphaMode && out.kind !== 'image') out.alphaMode = s.alphaMode; }
  if (s.sound && out.kind !== 'audio') out.sound = true;
  if (s.part) out.part = s.part;
  if (s.loop > 1) out.loop = s.loop;
  if (s.sequence) Object.assign(out, { first: s.start === 0xffffffff ? undefined : s.start, last: s.end === 0xffffffff ? undefined : s.end });
  return out;
}

// The composition a person most likely calls the video: not used inside another, holding the most, named like a final.
function pickMain(comps, project) {
  const used = new Set(), depth = new Map();
  for (const c of comps) for (const l of c.layers) if (l.source?.type === 'comp' && l.source !== c) used.add(l.source.id);
  const reach = c => {
    if (depth.has(c.id)) return depth.get(c.id);
    const found = new Set(), stack = [c];
    while (stack.length) {
      const at = stack.pop();
      if (found.has(at.id)) continue;
      found.add(at.id);
      for (const l of at.layers) if (l.source?.type === 'comp') stack.push(l.source);
    }
    depth.set(c.id, found.size);
    return found.size;
  };
  let best = null, top = -Infinity;
  for (const c of comps) {
    let score = reach(c) * 10 + Math.min(c.layers.length, 40) / 10;
    if (!used.has(c.id)) score += 1000;
    if (!c.layers.length) score -= 2000;
    if (c.panelInfo?.controllers.length) score += 5000;
    if (/\b(main|final|render|master|output|export)\b/i.test(c.name)) score += 40;
    if (/\b(preview|thumb|help|tutorial|readme|poster|old|backup)\b/i.test(c.name)) score -= 500;
    if (c.id === project.active) score += 5;
    if (score > top) { top = score; best = c; }
  }
  return best;
}

const DAMAGE = {
  cut: ['damaged', 'The file ends early or is damaged. Everything that could be read is here, some of it may be missing'], odd: ['unknown-data', 'Some data in the file was not recognised and was skipped'],
  deep: ['too-deep', 'Some groups are nested too deeply and were skipped'], huge: ['too-large', 'The project is too large to read completely'],
  number: ['bad-number', 'Some values in the file were not valid numbers and were set to 0'], item: ['unknown-item', 'An item of an unknown kind was skipped'], nest: ['nested-loop', 'A composition that contains itself was left out of itself'], path: ['bad-path', 'The path of a linked file could not be read'],
};

// Reads an After Effects project (.aep or .aet) into a scene.
export function readAep(bytes, { onStep } = {}) {
  let at = 0;
  const tell = (id, state, label, detail) => onStep?.({ id, state, label, ...(detail ? { detail } : {}), ms: Math.round(performance.now() - at) });
  const begin = (id, label) => { at = performance.now(); tell(id, 'run', label); };
  try {
    begin('read', 'Reading the project');
    let project, compCount = 0;
    project = readProject(bytes, comps => {
      compCount = comps.length;
      tell('read', 'done', 'Read the project', `${compCount} composition${compCount === 1 ? '' : 's'}`);
      begin('layers', 'Reading layers and animation');
    });
    const items = [...project.items.values()], comps = items.filter(i => i.type === 'comp');
    if (!comps.length) throw new ImportError('This project has no compositions, so there is nothing to show.', { code: 'empty' });
    const issues = new Map();
    const note = (comp, layer) => (code, level, message) => {
      const key = `${code}\n${message}`, hit = issues.get(key);
      if (hit) hit.count++;
      else issues.set(key, { level, code, message, ...(comp ? { comp: `c${comp.id}` } : {}), ...(layer ? { layer: layer.id } : {}), count: 1 });
    };
    for (const p of project.problems) if (DAMAGE[p]) note()(DAMAGE[p][0], p === 'cut' ? 'missing' : 'info', DAMAGE[p][1]);
    const scene = { version: 2, app: 'After Effects', main: '', comps: {}, assets: {}, issues: [] };
    if (project.version.major) scene.appVersion = `${project.version.major}.${project.version.minor}`;
    let layers = 0;
    for (const c of comps) {
      const out = { id: `c${c.id}`, name: c.name, width: c.width, height: c.height, fps: round(c.fps), duration: round(c.duration), background: hex(c.background || [0, 0, 0]) };
      if (c.workArea && (c.workArea[0] > 0 || Math.abs(c.workArea[1] - c.duration) > 1e-4)) out.workArea = c.workArea.map(round);
      if (c.par !== 1) out.par = round(c.par);
      if (c.blurOn) out.shutter = { angle: c.shutterAngle, phase: c.shutterPhase };
      out.layers = c.layers.map((l, i) => {
        const say = note(c, l);
        if (l.type === 'model' || l.type === 'mesh') say('model', 'unsupported', '3D model layers are not drawn');
        if (l.root.props.some(p => p.match === 'ADBE Layer Overrides' && p.props?.length)) say('overrides', 'approx', 'Values changed on a nested composition through Essential Properties are not applied');
        if (l.type === 'light' && l.lightType === 4) say('environment-light', 'unsupported', 'Environment lights are not reproduced');
        try { return sceneLayer(l, c, c.layers[i - 1], say); } catch {
          say('layer', 'missing', 'A layer is damaged and was left empty');
          return { id: l.id, name: l.name, type: 'null', ...span(l), start: round(l.start), transform: {} };
        }
      });
      layers += out.layers.length;
      const marks = markers(c.markers);
      if (marks.length) out.markers = marks;
      if (c.panelInfo?.controllers.length) {
        out.panel = c.panelInfo.name;
        out.controllers = c.panelInfo.controllers.map(k => ({ ...k, comp: k.comp === null ? null : `c${k.comp}` }));
      }
      scene.comps[out.id] = out;
    }
    for (const i of items) if (i.type === 'footage' && i.source.kind !== 'solid' && i.source.kind !== 'none') scene.assets[`a${i.id}`] = asset(i);
    scene.main = `c${pickMain(comps, project).id}`;
    scene.issues = [...issues.values()];
    tell('layers', scene.issues.some(i => i.level === 'missing') ? 'warn' : 'done', 'Read layers and animation', `${layers} layer${layers === 1 ? '' : 's'}`);
    return scene;
  } catch (e) {
    if (e instanceof ImportError) throw e;
    const error = new ImportError('This project could not be read. It may be damaged.', { code: 'damaged', hint: 'Open it in After Effects, save a copy, and try that.' });
    error.cause = e;
    throw error;
  }
}
