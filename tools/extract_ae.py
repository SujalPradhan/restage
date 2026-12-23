#!/usr/bin/env python3
"""Convert an After Effects project (.aep) into a compact scene.json.

Usage: extract_ae.py project.aep scene.json [--main COMP] [--skip-comp COMP ...]

Needs the py_aep package. Times are seconds in the containing composition,
angles are degrees, colours are hex. A property is one of:
  value                              constant
  {"k": [{t, v, o, i, hold|linear}]} keyframes, o/i = [influence %, speed] or one pair per dimension
  {"k": [...], "fn": "outElastic", "period": s, "amplitude": n}   easing expression over keyframes
  {"link": ["layer", "control"]}     expression reading a colour control
  {"expr": "...", "v": value}        any other expression, kept as text and listed in "unsupported"
Composition contents of --skip-comp are left out (logos and other third-party artwork).
"""
import argparse
import json
import re
import sys

import py_aep

BEZIER, LINEAR, HOLD = 6613, 6612, 6614
LINK = re.compile(r'layer\("([^"]+)"\)\.effect\("([^"]+)"\)')
WIZZ = re.compile(r'easeandwizz_(\w+)')

unsupported = []


def num(x):
    if isinstance(x, bool):
        return x
    r = round(float(x), 4)
    return int(r) if r == int(r) else r


def hexcolor(c):
    return '#' + ''.join(f'{round(max(0, min(1, x)) * 255):02x}' for x in c[:3])


def enum_name(x):
    return getattr(x, 'name', str(x)).lower()


def is_group(p):
    return hasattr(p, '__iter__') and not hasattr(p, 'value')


def child(group, match):
    return next((p for p in group if getattr(p, 'match_name', '') == match), None)


def plain(v, dims=None, color=False):
    if hasattr(v, 'vertices'):
        path = {'v': [[num(a) for a in p] for p in v.vertices], 'closed': bool(v.closed)}
        tangents = {'i': v.in_tangents, 'o': v.out_tangents}
        for key, pts in tangents.items():
            pts = [[num(a) for a in p] for p in pts]
            if any(any(p) for p in pts):
                path[key] = pts
        return path
    if color:
        return hexcolor(v)
    if isinstance(v, (list, tuple)):
        return [num(x) for x in v[:dims]]
    return num(v)


def straight(a, b):
    """True when the spatial path between two keys is the straight segment."""
    d = [q - p for p, q in zip(a.value, b.value)]
    for tangent in (a.out_spatial_tangent, b.in_spatial_tangent):
        if tangent and any(abs(tangent[i] * d[j] - tangent[j] * d[i]) > 0.01 for i in range(len(d)) for j in range(i)):
            return False
    return True


def keyframes(p, dims, color):
    keys, out = list(p.keyframes), []
    spatial = getattr(p, 'is_spatial', False)
    for n, k in enumerate(keys):
        item = {'t': num(k.time), 'v': plain(k.value, dims, color)}
        for key, name in (('i', 'in_temporal_ease'), ('o', 'out_temporal_ease')):
            pairs = [[num(e.influence), num(e.speed)] for e in getattr(k, name) or []][:dims]
            if pairs:
                item[key] = pairs[0] if len(pairs) == 1 or all(q == pairs[0] for q in pairs) and not any(q[1] for q in pairs) else pairs
        if int(k.out_interpolation_type) == HOLD:
            item['hold'] = True
        elif int(k.out_interpolation_type) == LINEAR and int(k.in_interpolation_type) == LINEAR:
            item['linear'] = True
        if spatial and n + 1 < len(keys) and not straight(k, keys[n + 1]):
            item['so'] = plain(k.out_spatial_tangent, dims)
            item['si'] = plain(keys[n + 1].in_spatial_tangent, dims)
        out.append(item)
    return out


def prop(p, where, dims=None, color=False):
    expr = p.expression if getattr(p, 'expression_enabled', False) else ''
    keys = keyframes(p, dims, color) if getattr(p, 'keyframes', None) else None
    base = {'k': keys} if keys else plain(p.value, dims, color)
    if not expr:
        return base
    link, wizz = LINK.search(expr), WIZZ.search(expr)
    if link:
        return {'link': list(link.groups())}
    if wizz and keys:
        def const(name):
            m = re.search(rf'var {name} = ([\d.]+)', expr)
            return float(m[1]) if m else None
        return {**base, 'fn': wizz[1], 'period': const('p'), 'amplitude': const('a')}
    unsupported.append(f'{where}: expression')
    return {'expr': expr, 'v': base}


def transform(group, where, vector=False, sized=False):
    names = {
        'ADBE Vector Anchor': 'anchor', 'ADBE Vector Position': 'position', 'ADBE Vector Scale': 'scale',
        'ADBE Vector Rotation': 'rotation', 'ADBE Vector Group Opacity': 'opacity',
        'ADBE Vector Skew': 'skew', 'ADBE Vector Skew Axis': 'skewAxis',
    } if vector else {
        'ADBE Anchor Point': 'anchor', 'ADBE Position': 'position', 'ADBE Scale': 'scale',
        'ADBE Rotate Z': 'rotation', 'ADBE Opacity': 'opacity',
    }
    rest = {'anchor': [0, 0], 'scale': [100, 100], 'rotation': 0, 'opacity': 100, 'skew': 0, 'skewAxis': 0}
    if vector:
        rest['position'] = [0, 0]
    if sized:
        del rest['anchor']
    out = {}
    for p in group or []:
        key = names.get(getattr(p, 'match_name', ''))
        if key:
            value = prop(p, f'{where}/{key}', 2)
            if key == 'opacity' and not vector and not isinstance(value, dict):
                value = num(value * 100) if value <= 1 else value
            if value != rest.get(key):
                out[key] = value
    return out


def shapes(group, where):
    out = []
    for p in group:
        if not is_group(p) or not getattr(p, 'enabled', True):
            continue
        kind, at = p.match_name, f'{where}/{p.name.strip()}'
        get = lambda name, dims=None, color=False: prop(child(p, name), at, dims, color)
        if kind == 'ADBE Vector Group':
            item = {'type': 'group', 'name': p.name.strip(), 'items': shapes(child(p, 'ADBE Vectors Group'), at)}
            item.update({k: v for k, v in [('transform', transform(child(p, 'ADBE Vector Transform Group'), at, True))] if v})
        elif kind == 'ADBE Vector Shape - Group':
            item = {'type': 'path', 'path': get('ADBE Vector Shape')}
        elif kind == 'ADBE Vector Shape - Rect':
            item = {'type': 'rect', 'size': get('ADBE Vector Rect Size', 2), 'position': get('ADBE Vector Rect Position', 2),
                    'roundness': get('ADBE Vector Rect Roundness')}
        elif kind == 'ADBE Vector Shape - Ellipse':
            item = {'type': 'ellipse', 'size': get('ADBE Vector Ellipse Size', 2), 'position': get('ADBE Vector Ellipse Position', 2)}
        elif kind == 'ADBE Vector Graphic - Fill':
            item = {'type': 'fill', 'color': get('ADBE Vector Fill Color', 3, True), 'opacity': get('ADBE Vector Fill Opacity')}
        elif kind == 'ADBE Vector Graphic - Stroke':
            item = {'type': 'stroke', 'color': get('ADBE Vector Stroke Color', 3, True), 'opacity': get('ADBE Vector Stroke Opacity'),
                    'width': get('ADBE Vector Stroke Width'),
                    'cap': ['butt', 'round', 'square'][int(child(p, 'ADBE Vector Stroke Line Cap').value) - 1],
                    'join': ['miter', 'round', 'bevel'][int(child(p, 'ADBE Vector Stroke Line Join').value) - 1]}
        elif kind == 'ADBE Vector Filter - Trim':
            item = {'type': 'trim', 'start': get('ADBE Vector Trim Start'), 'end': get('ADBE Vector Trim End'),
                    'offset': get('ADBE Vector Trim Offset')}
        elif kind == 'ADBE Vector Filter - Merge':
            mode = ['merge', 'add', 'subtract', 'intersect', 'exclude'][int(child(p, 'ADBE Vector Merge Type').value) - 1]
            item = {'type': 'merge', 'mode': mode}
        else:
            if kind != 'ADBE Vector Materials Group':
                unsupported.append(f'{at}: {kind}')
            continue
        out.append(item)
    return out


FONT_WEIGHTS = {'Thin': 100, 'Light': 300, 'Regular': 400, 'Medium': 500, 'SemiBold': 600, 'Bold': 700, 'Heavy': 800, 'Black': 900}


def text(layer, where):
    d = layer.text.source_text.value
    family, _, style = d.font.partition('-')
    doc = {
        'text': d.text, 'font': re.sub(r'(?<=[a-z])(?=[A-Z])', ' ', family), 'weight': FONT_WEIGHTS.get(style, 400),
        'size': num(d.font_size), 'leading': None if d.auto_leading else num(d.leading), 'tracking': num(d.tracking),
        'justify': enum_name(d.justification).split('_')[0], 'baselineShift': num(d.baseline_shift),
        'kerning': enum_name(d.auto_kern_type) != 'no_auto_kern',
    }
    if d.box_text:
        doc['box'] = [num(x) for x in [*d.box_text_pos, *d.box_text_size]]
    group = child(layer, 'ADBE Text Properties')
    animators = []
    for a in child(group, 'ADBE Text Animators') or []:
        at, anim = f'{where}/{a.name}', {'props': {}, 'selectors': []}
        for p in child(a, 'ADBE Text Animator Properties') or []:
            if getattr(p, 'is_modified', False) or getattr(p, 'keyframes', None):
                key = {'ADBE Text Position 3D': 'position', 'ADBE Text Opacity': 'opacity', 'ADBE Text Scale 3D': 'scale',
                       'ADBE Text Rotation': 'rotation', 'ADBE Text Anchor Point 3D': 'anchor'}.get(p.match_name)
                if key:
                    anim['props'][key] = prop(p, at, 2)
                else:
                    unsupported.append(f'{at}: {p.match_name}')
        for s in child(a, 'ADBE Text Selectors') or []:
            based = lambda g: ['characters', 'charactersNoSpaces', 'words', 'lines'][int(child(g, 'ADBE Text Range Type2').value) - 1]
            if s.match_name == 'ADBE Text Expressible Selector':
                anim['selectors'].append({'type': 'amount', 'by': based(s), 'amount': prop(child(s, 'ADBE Text Expressible Amount'), at)})
            elif s.match_name == 'ADBE Text Selector':
                adv = child(s, 'ADBE Text Range Advanced')
                anim['selectors'].append({
                    'type': 'range', 'by': based(adv), 'start': prop(child(s, 'ADBE Text Percent Start'), at),
                    'end': prop(child(s, 'ADBE Text Percent End'), at), 'offset': prop(child(s, 'ADBE Text Percent Offset'), at),
                    'shape': ['square', 'rampUp', 'rampDown', 'triangle', 'round', 'smooth'][int(child(adv, 'ADBE Text Range Shape').value) - 1],
                    'smoothness': num(child(adv, 'ADBE Text Selector Smoothness').value)})
            else:
                unsupported.append(f'{at}: {s.match_name}')
        animators.append(anim)
    if animators:
        doc['animators'] = animators
    return doc


EFFECT_PARAMS = {
    'ADBE Fill': {'color': ('ADBE Fill-0002', True), 'opacity': ('ADBE Fill-0005', False)},
    'ADBE Color Control': {'color': ('ADBE Color Control-0001', True)},
    'CC Slant': {'slant': ('CC Slant-0001', False), 'height': ('CC Slant-0003', False), 'floor': ('CC Slant-0004', False)},
}


def effects(layer, where):
    out = []
    for e in child(layer, 'ADBE Effect Parade') or []:
        if not getattr(e, 'enabled', True):
            continue
        params = EFFECT_PARAMS.get(e.match_name)
        if params is None:
            unsupported.append(f'{where}: effect {e.match_name}')
            continue
        item = {'type': e.match_name.replace('ADBE ', ''), 'name': e.name}
        item.update({k: prop(child(e, m), f'{where}/{e.name}', 3 if c else None, c) for k, (m, c) in params.items()})
        out.append(item)
    return out


def masks(layer, where):
    return [{'mode': enum_name(m.mask_mode), 'inverted': bool(m.inverted), 'path': prop(child(m, 'ADBE Mask Shape'), where)}
            for m in child(layer, 'ADBE Mask Parade') or []]


def convert_layer(layer, order, where):
    kind = type(layer).__name__
    source = getattr(layer, 'source', None)
    out = {'id': order[layer.id], 'name': layer.name.strip(), 'type': {'TextLayer': 'text', 'ShapeLayer': 'shape'}.get(kind, 'comp'),
           'in': num(layer.in_point), 'out': num(layer.out_point)}
    if layer.start_time:
        out['start'] = num(layer.start_time)
    if layer.stretch != 100:
        unsupported.append(f'{where}: time stretch')
    if not layer.enabled:
        out['enabled'] = False
    if layer.parent:
        out['parent'] = order[layer.parent.id]
    if getattr(layer, 'track_matte_layer', None):
        out['matte'] = {'layer': order[layer.track_matte_layer.id], 'type': enum_name(layer.track_matte_type)}
    if kind in ('CameraLayer', 'LightLayer') or getattr(layer, 'three_d_layer', False):
        unsupported.append(f'{where}: 3D')
    if getattr(layer, 'motion_blur', False) and layer.containing_comp.motion_blur:
        out['motionBlur'] = True
    if out['type'] == 'comp':
        if getattr(layer, 'null_layer', False):
            out['type'] = 'null'
        elif hasattr(source, 'layers'):
            out['comp'] = source.name
        else:
            color = getattr(getattr(source, 'main_source', None), 'color', None)
            out['type'] = 'solid' if color else 'footage'
            out['size'] = [source.width, source.height]
            if color:
                out['color'] = hexcolor(color)
    out['transform'] = transform(layer.transform, where, sized=hasattr(source, 'width'))
    if out['type'] == 'shape':
        out['shapes'] = shapes(child(layer, 'ADBE Root Vectors Group'), where)
    if out['type'] == 'text':
        out['doc'] = text(layer, where)
    for key, value in (('masks', masks(layer, where)), ('effects', effects(layer, where))):
        if value:
            out[key] = value
    return out


def nested(comp, seen):
    for layer in comp.layers:
        source = getattr(layer, 'source', None)
        if hasattr(source, 'layers') and source.name not in seen:
            seen.add(source.name)
            nested(source, seen)
    return seen


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('project')
    ap.add_argument('output')
    ap.add_argument('--main', help='main composition (default: the one that nests the most others)')
    ap.add_argument('--skip-comp', action='append', default=[], help='keep the composition but drop its contents')
    args = ap.parse_args()
    project = py_aep.parse(args.project).project
    comps = {c.name: c for c in project.compositions}
    for name in [*args.skip_comp, *([args.main] if args.main else [])]:
        if name not in comps:
            sys.exit(f'No composition named {name!r}. Found: {", ".join(comps)}')
    main_comp = args.main or max(comps, key=lambda n: len(nested(comps[n], set())))
    scene = {'version': 1, 'main': main_comp, 'comps': {}}
    for name, c in comps.items():
        order = {l.id: n for n, l in enumerate(c.layers)}
        skip = name in args.skip_comp
        scene['comps'][name] = {
            'width': c.width, 'height': c.height, 'fps': num(c.frame_rate), 'duration': num(c.duration),
            'layers': [] if skip else [convert_layer(l, order, f'{name}/{l.name.strip()[:24]}') for l in c.layers],
            **({'skipped': True} if skip else {}),
        }
    scene['unsupported'] = sorted(set(unsupported))
    with open(args.output, 'w', encoding='utf-8') as f:
        json.dump(scene, f, ensure_ascii=False, separators=(',', ':'))
        f.write('\n')
    layers = sum(len(c['layers']) for c in scene['comps'].values())
    print(f'{main_comp}: {len(comps)} compositions, {layers} layers, {len(scene["unsupported"])} unsupported features')
    for item in scene['unsupported']:
        print('  not converted:', item)


if __name__ == '__main__':
    main()
