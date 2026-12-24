// Reads the object table of a Premiere Pro project into sequences, tracks and clips.
// Times stay in Premiere ticks and parameter values stay as stored.
import { ImportError } from '../errors.js';
import { indexXml, textByAttribute, base64, inflate, toUtf8 } from '../xml.js';

export const TICKS = 254016000000;
const MAX_CLIPS = 60000, MAX_KEYS = 200000;
const notPremiere = () => new ImportError('This is not a Premiere Pro project.', { code: 'not-premiere', hint: 'Choose the .prproj file that Premiere Pro saves.' });

const finite = (v, or = 0) => { const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v); return Math.abs(n) < 1e18 ? n : or; };
const pair = (s) => { const [a, b] = String(s ?? '').split(','); const r = finite(a, 1) / finite(b, 1); return r > 0.05 && r < 20 ? r : 1; };
const rect = (s) => { const p = String(s ?? '').split(',').map(Number); return p.length === 4 && p[2] > 0 && p[3] > 0 && p[2] <= 65536 && p[3] <= 65536 ? [p[2], p[3]] : null; };

class Table {
  constructor(index) {
    this.index = index; this.ids = new Map(); this.uids = new Map(); this.cache = new Map(); this.shared = null; this.broken = 0;
    for (const o of index.objects) {
      const id = o.attrs?.ObjectID, uid = o.attrs?.ObjectUID;
      if (id !== undefined && !this.ids.has(id)) this.ids.set(id, o);
      if (uid !== undefined && !this.uids.has(uid)) this.uids.set(uid, o);
    }
  }
  open(object) {
    let n = this.cache.get(object);
    if (!n) this.cache.set(object, n = this.index.node(object));
    return n;
  }
  // The object a reference points at, or undefined.
  follow(ref) {
    if (!ref?.attrs) return undefined;
    const { ObjectRef, ObjectURef } = ref.attrs;
    const o = ObjectRef !== undefined ? this.ids.get(ObjectRef) : ObjectURef !== undefined ? this.uids.get(ObjectURef) : undefined;
    if (!o) { if (ObjectRef !== undefined || ObjectURef !== undefined) this.broken++; return undefined; }
    return this.open(o);
  }
  // Binary data is written once; every other copy only carries its hash.
  payload(node) {
    if (!node) return null;
    if (!node.kids.length && node.to > node.from) { const own = base64(node.bytes, node.from, node.to); if (own?.length) return own; }
    const hash = node.attr('BinaryHash');
    if (!hash) return null;
    this.shared ??= textByAttribute(this.index.bytes, 'BinaryHash');
    const at = this.shared.get(hash);
    return at ? base64(this.index.bytes, at[0], at[1]) : null;
  }
}

const COLOR = '0fde4e9f', BOOL = 'cc12343e', POINT = 'ca81d347', LAYER = '2f2eb0a3', CHOICE = '6e02e8bb', ARB = '313e54d4';
export function color(field) {
  if (!/^-?\d{1,20}$/.test(field)) return null;
  const n = BigInt.asUintN(64, BigInt(field)), part = (s) => Number((n >> BigInt(s)) & 255n);
  return { r: part(40), g: part(24), b: part(8), a: part(56) };
}
function decode(field, kind) {
  if (field === undefined) return null;
  if (field === 'true') return true;
  if (field === 'false') return false;
  if (kind === 'color') return color(field);
  if (field.includes(':')) { const p = field.split(':').map(Number); return p.every(Number.isFinite) ? p : null; }
  const n = finite(field, NaN);
  return Number.isNaN(n) ? (kind === 'data' ? field : null) : n;
}
const KIND = { [COLOR]: 'color', [BOOL]: 'bool', [POINT]: 'point', [LAYER]: 'layer', [CHOICE]: 'choice', [ARB]: 'data' };

function readKeys(text, kind) {
  const keys = [];
  let at = 0;
  while (at < text.length && keys.length < MAX_KEYS) {
    let end = text.indexOf(';', at);
    if (end < 0) end = text.length;
    const f = text.slice(at, end).split(',');
    at = end + 1;
    if (f.length < 3) continue;
    const ticks = finite(f[0], NaN), v = decode(f[1].trim(), kind);
    if (Number.isNaN(ticks) || v === null) continue;
    const key = { ticks, v, in: finite(f[2]), out: finite(f[3]), inSlope: finite(f[4]), inInfluence: finite(f[5]), outSlope: finite(f[6]), outInfluence: finite(f[7]) };
    if (f.length >= 14) key.path = f.slice(10, 14).map((x) => finite(x));
    keys.push(key);
  }
  for (let i = 1; i < keys.length; i++) if (keys[i].ticks < keys[i - 1].ticks) { keys.sort((a, b) => a.ticks - b.ticks); break; }
  return keys.filter((k, i) => !i || k.ticks > keys[i - 1].ticks);
}

export function readParam(table, node) {
  const kind = node.name === 'PointComponentParam' ? 'point' : KIND[String(node.attr('ClassID') ?? '').slice(0, 8)] ?? 'number';
  const start = node.value('StartKeyframe'), keyText = node.value('Keyframes');
  const p = { id: node.value('ParameterID'), name: node.kid('Name')?.text ?? '', kind, control: finite(node.value('ParameterControlType'), 0), value: null, keys: [] };
  if (start) p.value = decode(start.split(',')[1]?.trim(), kind);
  if (p.value === null && start === undefined && node.value('CurrentValue')) p.value = decode(node.value('CurrentValue'), kind);
  if (keyText && node.value('IsTimeVarying') !== 'false') p.keys = readKeys(keyText, kind);
  const upper = node.value('UpperBound');
  if (upper) p.upper = finite(upper, undefined);
  if (kind === 'data') {
    p.data = table.payload(node.kid('StartKeyframeValue')) ?? (typeof p.value === 'string' && p.value ? base64(new TextEncoder().encode(p.value)) : null);
    p.value = null;
    const stored = node.kids.filter((k) => /Keyframe.*Value/.test(k.name) && k.name !== 'StartKeyframeValue').flatMap((k) => (k.kids.length ? k.kids : [k]));
    p.keys = p.keys.map((k, i) => ({ ...k, data: stored[i] ? table.payload(stored[i]) : typeof k.v === 'string' ? base64(new TextEncoder().encode(k.v)) : null, v: null })).filter((k) => k.data?.length);
  }
  return p;
}

function readComponent(table, node, depth = 0) {
  const inner = node.kid('Component') ?? node.get('AudioComponent/Component');
  const c = { match: node.value('MatchName') || node.value('FilterMatchName') || '', name: inner?.value('DisplayName') || '', label: inner?.kid('InstanceName')?.text || '', off: inner?.value('Bypass') === 'true', params: [], subs: [] };
  for (const ref of inner?.all('Params/Param') ?? []) { const p = table.follow(ref); if (p) c.params.push(readParam(table, p)); }
  if (depth < 4) for (const ref of node.all('SubComponents/SubComponent')) { const s = table.follow(ref); if (s) c.subs.push(readComponent(table, s, depth + 1)); }
  return c;
}
function readChain(table, ref) {
  const chain = table.follow(ref);
  return chain ? chain.all('ComponentChain/Components/Component').map((r) => table.follow(r)).filter(Boolean).map((n) => readComponent(table, n)) : [];
}

function readMarkers(table, owner) {
  const list = table.follow(owner?.get('MarkerOwner/Markers')), out = [];
  for (const m of list?.all('Markers/Marker/Second') ?? []) {
    const node = table.follow(m);
    if (!node || out.length > 5000) continue;
    const raw = node.value('DVAMarker');
    try { const d = JSON.parse(raw).DVAMarker ?? {}; out.push({ ticks: finite(d.mStartTime?.ticks), length: finite(d.mDuration?.ticks), name: String(d.mName ?? ''), note: String(d.mComment ?? ''), type: String(d.mType ?? '') }); } catch { /* a marker that cannot be read is left out */ }
  }
  return out.sort((a, b) => a.ticks - b.ticks);
}

function readMedia(table, node, uid) {
  const video = table.follow(node.kid('VideoStream')), audio = table.follow(node.kid('AudioStream'));
  const path = node.value('FilePath') || node.value('ActualMediaFilePath') || '', shown = path;
  const code = /^\d{6,10}$/.test(shown) ? finite(shown) : /^\d{6,10}$/.test(path) ? finite(path) : 0;
  const par = video?.value('IsPAROverridden') === 'true' ? video.value('OverriddenPAR') : video?.value('OriginalPAR');
  const rate = finite(video?.value('IsFrameRateOverridden') === 'true' ? video.value('OveriddenFrameRate') : video?.value('FrameRate'));
  return {
    uid, title: node.kid('Title')?.text ?? '', path: code ? '' : path, code: code ? String.fromCharCode(code >>> 24, (code >>> 16) & 255, (code >>> 8) & 255, code & 255) : '',
    endless: node.value('Infinite') === 'true', offline: !!node.kid('OfflineReason'), size: rect(video?.value('FrameRect')), par: par ? pair(par) : 1,
    still: video?.value('IsStill') === 'true', rate, ticks: finite(video?.value('Duration')), hasVideo: !!video, hasAudio: !!audio, data: table.payload(node.kid('ImporterPrefs')),
  };
}

function readItems(table) {
  const byMaster = new Map(), seen = new Set();
  const project = table.index.objects.find((o) => o.name === 'RootProjectItem');
  const queue = project ? [[table.open(project), '']] : [];
  while (queue.length) {
    const [node, folder] = queue.shift();
    const holder = node.kid('ProjectItemContainer') ?? node.get('*/ProjectItemContainer');
    for (const ref of holder?.all('Items/Item') ?? []) {
      const item = table.follow(ref);
      if (!item || seen.has(item) || seen.size > MAX_CLIPS) continue;
      seen.add(item);
      const name = (item.kid('ProjectItem') ?? item.get('*/ProjectItem'))?.kid('Name')?.text ?? '';
      const master = item.kid('MasterClip')?.attr('ObjectURef');
      if (master) byMaster.set(master, { name, folder });
      else queue.push([item, folder ? `${folder}/${name}` : name]);
    }
  }
  return byMaster;
}

// bytes: a .prproj, gzipped or plain.
export async function openProject(bytes) {
  if (!(bytes?.length > 8)) throw notPremiere();
  let xml = bytes;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const r = await inflate(bytes, 'gzip');
    xml = r.bytes;
    if (r.failed && !new TextDecoder().decode(xml.subarray(-200)).includes('</PremiereData>')) throw new ImportError('This project file is cut short or damaged.', { code: 'damaged', hint: 'Copy it again from where it came from, or open it in Premiere Pro and save it under a new name.' });
  }
  xml = toUtf8(xml);
  let i = xml[0] === 0xef ? 3 : 0;
  while (i < 64 && xml[i] <= 32) i++;
  if (xml[i] !== 60) throw notPremiere();
  const index = indexXml(xml);
  if (index.root.name !== 'PremiereData') throw notPremiere();
  return new Table(index);
}

export function readModel(table) {
  const { objects } = table.index, items = readItems(table), media = new Map(), masters = new Map();
  let clips = 0;

  const mediaOf = (ref) => {
    const uid = ref?.attr('ObjectURef') ?? ref?.attr('ObjectRef');
    if (uid === undefined) return null;
    if (!media.has(uid)) { const node = table.follow(ref); media.set(uid, node ? readMedia(table, node, uid) : null); }
    return media.get(uid);
  };
  const masterOf = (ref) => {
    const uid = ref?.attr('ObjectURef');
    if (uid === undefined) return null;
    if (!masters.has(uid)) {
      const node = table.follow(ref);
      masters.set(uid, node ? { uid, name: node.kid('Name')?.text || items.get(uid)?.name || '', folder: items.get(uid)?.folder ?? '', adjustment: node.value('IsAdjustmentLayer') === 'true', template: !!node.kid('BlueprintVideoComponentChain'), multicam: node.value('Node/Properties/Source.Monitor.Multicam.Enabled') === 'true' } : null);
    }
    return masters.get(uid);
  };

  function readClip(node, type) {
    const core = node.kid('ClipTrackItem');
    const sub = table.follow(core?.kid('SubClip')), clip = table.follow(sub?.kid('Clip'));
    if (!clip) return null;
    const inner = clip.kid('Clip') ?? clip.get('*/Clip');
    const source = table.follow(inner?.kid('Source'));
    const media = source?.get('MediaSource/Media'), sequence = source?.get('SequenceSource/Sequence');
    const remap = table.follow(table.follow(inner?.kid('TimeRemapping'))?.kid('Keyframes'));
    const c = {
      type, name: sub.kid('Name')?.text ?? '', start: finite(core.value('TrackItem/Start')), end: finite(core.value('TrackItem/End')),
      in: finite(inner?.value('InPoint')), out: finite(inner?.value('OutPoint')), speed: finite(inner?.value('PlaybackSpeed'), 1) || 1, reversed: inner?.value('PlayBackwards') === 'true',
      off: core.value('IsMuted') === 'true', adjustment: clip.value('AdjustmentLayer') === 'true', fit: clip.value('ScaleToFramePolicy') === '1',
      hold: clip.kid('FrameHold') ? { mode: finite(clip.value('FrameHold')), ticks: finite(clip.value('FrameHoldStart')) } : null,
      media: mediaOf(media), sequence: sequence?.attr('ObjectURef') ?? sequence?.attr('ObjectRef') ?? null, length: finite(source?.value('OriginalDuration')),
      master: masterOf(sub.kid('MasterClip')), remap: remap ? readParam(table, remap) : null, gain: finite(clip.value('Gain') ?? inner?.value('Gain'), 1),
      components: readChain(table, core.get('ComponentOwner/Components')), masks: readChain(table, node.kid('SelectionComponents')), markers: readMarkers(table, inner),
    };
    if (c.master?.adjustment) c.adjustment = true;
    if (!(c.speed > 0)) { c.reversed ||= c.speed < 0; c.speed = Math.abs(c.speed) || 1; }
    return c;
  }
  function readTransition(node) {
    const t = node.kid('TransitionTrackItem'), effect = table.follow(node.kid('VideoFilterComponent') ?? node.kid('AudioFilterComponent'));
    return {
      name: t?.value('DisplayName') ?? '', match: t?.value('MatchName') ?? '', start: finite(t?.value('TrackItem/Start')), end: finite(t?.value('TrackItem/End')), cut: finite(t?.value('Alignment')),
      into: t?.value('HasIncomingClip') === 'true', from: t?.value('HasOutgoingClip') === 'true', reverse: node.value('Reverse') === 'true', direction: finite(node.value('Direction')),
      from0: finite(node.value('StartPercent'), 0), to1: finite(node.value('EndPercent'), 100), border: finite(node.value('BorderWidth')), borderColor: node.value('BorderColor') ?? '',
      effect: effect ? readComponent(table, effect) : null,
    };
  }
  // An audio track is muted on its fader, not on the track.
  function silenced(node) {
    const chain = table.follow(node.get('AudioTrack/ComponentOwner/Components'));
    for (const ref of chain?.all('ComponentChain/Components/Component') ?? []) for (const q of table.follow(ref)?.all('AudioComponent/Component/Params/Param') ?? []) {
      const p = table.follow(q);
      if (p?.value('Name') === 'Mute') return (p.value('StartKeyframe')?.split(',')[1] ?? p.value('CurrentValue')) === 'true';
    }
    return false;
  }
  function readTrack(node, type, at) {
    const inner = node.get('ClipTrack/Track'), track = { type, index: finite(inner?.value('Index'), at), id: finite(inner?.value('ID')), name: inner?.kid('Name')?.text ?? '', muted: inner?.value('IsMuted') === 'true', clips: [], transitions: [] };
    if (type === 'audio') track.muted = silenced(node);
    for (const ref of node.all('ClipTrack/ClipItems/TrackItems/TrackItem')) {
      if (++clips > MAX_CLIPS) break;
      const item = table.follow(ref), clip = item && readClip(item, type);
      if (clip && clip.end > clip.start) track.clips.push(clip);
    }
    for (const ref of node.all('ClipTrack/TransitionItems/TrackItems/TrackItem')) { const t = table.follow(ref); if (t) track.transitions.push(readTransition(t)); }
    track.clips.sort((a, b) => a.start - b.start);
    return track;
  }
  function readCaptions(group) {
    const tracks = [];
    for (const ref of group.all('TrackGroup/Tracks/Track')) {
      const node = table.follow(ref);
      if (!node) continue;
      const inner = node.get('DataClipTrack/ClipTrack/Track') ?? node.get('*/ClipTrack/Track');
      const track = { muted: inner?.value('IsMuted') === 'true', captions: [] };
      for (const r of node.all('DataClipTrack/ClipTrack/ClipItems/TrackItems/TrackItem')) {
        const item = table.follow(r), core = item?.get('DataClipTrackItem/ClipTrackItem');
        if (!core || ++clips > MAX_CLIPS) continue;
        const blocks = item.all('BlockVector/BlockVectorItem').map((b) => table.payload(table.follow(b)?.kid('FormattedTextData'))).filter(Boolean);
        track.captions.push({ start: finite(core.value('TrackItem/Start')), end: finite(core.value('TrackItem/End')), off: core.value('IsMuted') === 'true', blocks });
      }
      tracks.push(track);
    }
    return tracks;
  }

  const sequences = [];
  for (const o of objects) {
    if (o.name !== 'Sequence') continue;
    const node = table.open(o), bag = node.get('Node/Properties');
    const s = { uid: o.attrs?.ObjectUID ?? o.attrs?.ObjectID ?? `s${sequences.length}`, name: node.kid('Name')?.text ?? '', size: null, par: 1, rate: 0, audioRate: 0, work: null, video: [], audio: [], captions: [], markers: readMarkers(table, node), merged: bag?.value('BE.Sequence.IsMergedClip') === 'true' };
    const a = bag?.value('MZ.WorkInPoint'), b = bag?.value('MZ.WorkOutPoint');
    if (b !== undefined) s.work = [finite(a), finite(b)];
    const i = bag?.value('MZ.InPoint'), e = bag?.value('MZ.OutPoint');
    if (i !== undefined || e !== undefined) s.marked = [finite(i, NaN), finite(e, NaN)];
    for (const ref of node.all('TrackGroups/TrackGroup/Second')) {
      const group = table.follow(ref);
      if (!group) continue;
      if (group.name === 'VideoTrackGroup') {
        s.size = rect(group.value('FrameRect')); s.rate = finite(group.value('TrackGroup/FrameRate')); s.par = pair(group.value('PixelAspectRatio') ?? '1,1');
        s.video = group.all('TrackGroup/Tracks/Track').map((r) => table.follow(r)).filter(Boolean).map((t, n) => readTrack(t, 'video', n));
      } else if (group.name === 'AudioTrackGroup') {
        s.audioRate = finite(group.value('TrackGroup/FrameRate'));
        s.audio = group.all('TrackGroup/Tracks/Track').map((r) => table.follow(r)).filter(Boolean).map((t, n) => readTrack(t, 'audio', n));
      } else if (group.name === 'DataTrackGroup') s.captions = readCaptions(group);
    }
    sequences.push(s);
  }

  const project = objects.find((o) => o.name === 'Project' && o.attrs?.ObjectRef === undefined && o.attrs?.ObjectURef === undefined);
  const props = project && table.open(project).get('Node/Properties');
  let active = null, best = -1;
  for (const k of props?.kids ?? []) {
    const m = /^MZ\.PrefixKey\.OpenSequenceGuidList\.(\d+)$/.exec(k.name);
    if (m && k.text && Number(m[1]) > best) { best = Number(m[1]); active = k.text.trim(); }
  }
  const version = /^[\d.]+/.exec(props?.value('MZ.BuildVersion.Modified') ?? props?.value('MZ.BuildVersion.Created') ?? '')?.[0];
  return { sequences, media: [...media.values()].filter(Boolean), active, version, broken: table.broken };
}
