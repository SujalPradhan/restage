"""Read a Premiere Pro project and write its scene graph as compact JSON.
Muted tracks are left out.

    python extract_premiere.py project.prproj scene.json [--main "Sequence name"]

Needs the py_premiere package. Values it does not decode (graphic text styles,
legacy titles, colour mattes) are read from the project XML it holds in memory.

Every time in the output is in seconds on the timeline of the sequence that
holds the clip. A parameter is either a value or a list of keyframes:
{ t, v, o: [influence %, speed], i: [influence %, speed], linear, hold }.
Positions and anchors are fractions of the frame; colours are #rrggbb.
"""
import argparse
import base64
import json
import re
import sys
import xml.etree.ElementTree as ET
import zlib
from pathlib import Path

import py_premiere

TICKS = 254016000000
BLEND = {0: 'normal', 10: 'screen'}
MOTION = {'Position': 'position', 'Scale': 'scale', 'Scale Width': 'scaleWidth', 'Rotation': 'rotation', 'Anchor Point': 'anchor'}
MOTION_DEFAULT = {'position': [0.5, 0.5], 'scale': 100, 'scaleWidth': 100, 'rotation': 0, 'anchor': [0.5, 0.5]}
CROP = {'Left': 'left', 'Top': 'top', 'Right': 'right', 'Bottom': 'bottom', 'Edge Feather': 'feather'}
ALIGN = {0: 'left', 1: 'right', 2: 'center'}
PRIMITIVE = {'1': 'rect', '7': 'pill'}
GRADE = ('Temperature', 'Tint', 'Exposure', 'Contrast', 'Highlights', 'Shadows', 'Whites', 'Blacks', 'Saturation', 'Faded Film')


def tidy(v, digits=5):
    if isinstance(v, bool) or v is None or isinstance(v, str):
        return v
    if isinstance(v, (list, tuple)):
        return [tidy(x, digits) for x in v]
    v = round(float(v), digits)
    return int(v) if v == int(v) else v


def rgb(c):
    return f'#{c.red:02x}{c.green:02x}{c.blue:02x}'


def value(field):
    if field in ('true', 'false'):
        return field == 'true'
    return [float(x) for x in field.split(':')] if ':' in field else float(field)


def param(p, clip):
    """A static value, or keyframes moved onto the sequence timeline."""
    raw = p._element.findtext('Keyframes') if p.is_time_varying else None
    if not raw:
        return rgb(p.color) if p.color else tidy(p.value)
    keys, rate = [], clip.speed or 1
    for entry in filter(None, raw.split(';')):
        f = entry.split(',')
        seconds = int(f[0]) / TICKS / rate - clip.in_point.seconds + clip.start.seconds
        kind = int(f[2])
        key = {'t': tidy(seconds, 4), 'v': tidy(value(f[1]))}
        if kind == 0:
            key['linear'] = True
        elif kind == 4:
            key['hold'] = True
        else:
            key['i'] = [tidy(float(f[5]) * 100, 3), tidy(float(f[4]) * rate, 4)]
            key['o'] = [tidy(float(f[7]) * 100, 3), tidy(float(f[6]) * rate, 4)]
        keys.append(key)
    return keys


def graphic_text(p):
    raw = p._payload()
    if not raw:
        return None
    if raw[8:12] == b'\x44\x33\x22\x11':
        return {'text': p.text, 'font': p.font_family}
    doc = json.loads(raw[8:].decode('utf-16-le').rstrip('\0'))['mTextParam']
    style = doc['mStyleSheet']
    first = lambda k: style[k]['mParamValues'][0][1]
    fill = int(first('mFillColor'))
    return {'text': style['mText'].replace('\r', '\n'), 'font': first('mFontName'), 'size': tidy(first('mFontSize'), 3),
            'tracking': tidy(first('mTracking')), 'leading': tidy(doc['mLeading']), 'align': ALIGN.get(doc['mAlignment'], 'left'),
            'fill': f'#{fill:06x}'}


def legacy_title(raw):
    """Shapes of a pre-Essential-Graphics title: a zlib XML blob."""
    at = raw.find(b'CompressedTitle')
    if at < 0:
        return None
    body = zlib.decompress(raw[at + 16:])
    root = ET.fromstring(re.sub(r'^<\?xml[^>]*>', '', body.decode('utf-16').rstrip('\0')))
    shapes = []
    for obj in root.iter('DrawObject'):
        number = lambda tag: tidy(float(obj.findtext(f'.//{tag}')), 3)
        code = obj.findtext('.//gPrimitive')
        style = next((s for s in root.iter('Style') if s.get('ID') == obj.findtext('.//styleRef')), None)
        stroke = max([float(f.findtext('size')) for f in style.iter('Fragment') if f.findtext('fragmentOff') == 'false'] if style is not None else [], default=0)
        shapes.append({'type': PRIMITIVE.get(code, f'primitive {code}'), 'x': number('gCrsrX'), 'y': number('gCrsrY'),
                       'w': number('gSizeX'), 'h': number('gSizeY'), **({'stroke': tidy(stroke)} if stroke else {'fill': True})})
    return shapes


def media_facts(clip):
    media = clip.project_item._media_element() if clip.project_item is not None else None
    if media is None:
        return {}
    path = media.findtext('ActualMediaFilePath') or media.findtext('FilePath') or ''
    prefs = media.find('ImporterPrefs')
    raw = base64.b64decode(prefs.text) if prefs is not None and prefs.text else b''
    if '/' in path or '\\' in path:
        file = re.split(r'[/\\]', path)[-1]
        return {'kind': 'still' if re.search(r'\.(jpe?g|png|psd|tiff?)$', file, re.I) else 'video', 'file': file}
    shapes = legacy_title(raw)
    if shapes:
        return {'kind': 'title', 'shapes': shapes}
    if len(raw) == 8 and int.from_bytes(raw[4:], 'little') == 0 or 'matte' in clip.name.lower():
        return {'kind': 'matte', 'color': '#' + raw[:3].hex()}
    return {'kind': 'generated'}


def read_clip(clip, track):
    item = {'name': clip.name, 'track': track, 'start': tidy(clip.start.seconds, 4), 'end': tidy(clip.end.seconds, 4)}
    source = clip.project_item
    if source is not None and source.is_sequence:
        item['kind'], item['ref'] = 'sequence', source.name
    elif clip.name == 'Adjustment Layer':
        item['kind'] = 'adjustment'
    else:
        item['kind'] = 'graphic'
        item.update(media_facts(clip))
    if item['kind'] in ('sequence', 'video'):
        item['in'] = tidy(clip.in_point.seconds * (clip.speed or 1), 4)
    if clip.speed not in (1, None):
        item['speed'] = tidy(clip.speed)
    if clip.is_disabled:
        item['disabled'] = True
    mode = int(clip.blend_mode)
    if mode:
        item['blend'] = BLEND.get(mode, mode)
    for comp in clip.components:
        params = {p.display_name.strip(': '): p for p in comp.properties if p.display_name.strip()}
        name = comp.display_name
        if name == 'Opacity':
            level = param(params['Opacity'], clip)
            if level != 100:
                item['opacity'] = level
        elif name == 'Motion':
            motion = {out: param(params[k], clip) for k, out in MOTION.items() if k in params}
            motion = {k: v for k, v in motion.items() if v != MOTION_DEFAULT[k]}
            if motion:
                item['motion'] = motion
        elif name == 'Crop':
            item['crop'] = {out: v for k, out in CROP.items() if k in params and (v := param(params[k], clip)) != 0}
        elif name == 'Ramp':
            item.setdefault('ramps', []).append({'from': param(params['Start of Ramp'], clip), 'fromColor': param(params['Start Color'], clip),
                            'to': param(params['End of Ramp'], clip), 'toColor': param(params['End Color'], clip)})
        elif name == 'Linear Wipe':
            item['wipe'] = {'completion': param(params['Transition Completion'], clip), 'angle': param(params['Wipe Angle'], clip),
                            'feather': param(params['Feather'], clip)}
        elif name == 'Track Matte Key':
            item['trackMatte'] = {'track': int(params['Matte'].value), 'using': 'luma' if params['Composite Using'].value else 'alpha',
                                  'reverse': bool(params['Reverse'].value)}
        elif name == 'Text':
            text = graphic_text(params['Source Text'])
            if text:
                text['position'] = param(params['Position'], clip)
                if params['Scale'].value != 100:
                    text['scale'] = param(params['Scale'], clip)
                item['text'] = text
        elif name == 'Lumetri Color':
            first = {}
            for p in comp.properties:
                if p.display_name in GRADE and p.value is not None:
                    first.setdefault(p.display_name, tidy(p.value, 1))
            item['grade'] = first
        else:
            item.setdefault('otherEffects', []).append(name)
    return item


def extract(path, main=None):
    project = py_premiere.parse(path).project
    out = {}
    for seq in project.sequences:
        w, h = seq.frame_size
        clips = [read_clip(c, i + 1) for i, t in enumerate(seq.video_tracks) if not t.is_muted for c in t.clips]
        out[seq.name] = {'size': [w, h], 'fps': tidy(TICKS / int(seq.timebase), 3), 'end': max((c['end'] for c in clips), default=0), 'clips': clips}
    used = {c['ref'] for s in out.values() for c in s['clips'] if c['kind'] == 'sequence'}
    root = main or max((n for n in out if n not in used), key=lambda n: out[n]['end'], default=None)
    if root not in out:
        sys.exit(f'No sequence named {root!r}')
    order, queue = [], [root]
    while queue:
        n = queue.pop(0)
        if n in order:
            continue
        order.append(n)
        queue += [c['ref'] for c in out[n]['clips'] if c['kind'] == 'sequence']
    return {'app': 'Premiere Pro', 'file': Path(path).name, 'main': root, 'sequences': {n: out[n] for n in order}}


def dump(scene):
    """One clip per line, so the file stays small and diffs stay readable."""
    j = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))
    seqs = []
    for name, s in scene['sequences'].items():
        head = {k: v for k, v in s.items() if k != 'clips'}
        rows = ',\n  '.join(j(c) for c in s['clips'])
        seqs.append(f' {j(name)}:{j(head)[:-1]},"clips":[\n  {rows}\n ]}}' if rows else f' {j(name)}:{j(head)[:-1]},"clips":[]}}')
    top = {k: v for k, v in scene.items() if k != 'sequences'}
    return j(top)[:-1] + ',"sequences":{\n' + ',\n'.join(seqs) + '\n}}\n'


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('project')
    ap.add_argument('out')
    ap.add_argument('--main')
    a = ap.parse_args()
    text = dump(extract(a.project, a.main))
    json.loads(text)
    Path(a.out).write_text(text, encoding='utf-8')
    print(f'{a.out}: {len(text) // 1024} KB')
