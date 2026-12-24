#!/usr/bin/env python3
"""Make the three sample projects in samples/.

Usage: make_samples.py [--out DIR] [--only event-promo|product-launch|name-title] [--premiere-base FILE.prproj]

Needs the py_aep, py_premiere, fonttools and pillow packages.
The Premiere project starts from an empty project file: --premiere-base names it.
Pictures and music come from library/ and sit beside the project in each .zip.
The run fails when a finished file holds a path, a user name or a machine name, or does not read back as it was written.
"""
import argparse
import base64
import getpass
import gzip
import io
import json
import os
import re
import socket
import struct
import sys
import tempfile
import uuid
import zipfile
from pathlib import Path

import py_aep
from fontTools.ttLib import TTFont
from py_aep import ImportOptions, KeyframeEase, KeyframeInterpolationType, ParagraphJustification, TrackMatteType

ROOT = Path(__file__).resolve().parent.parent
FPS = 30.0
AE_VERSION = "24.0x55"


def rgb(h):
    return [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]


def rgba(h):
    return rgb(h) + [1.0]


# Leaks

def words():
    host = socket.gethostname()
    folders = {*ROOT.parts, *Path(tempfile.gettempdir()).parts} - {"/", "Users", "Library", "library", "home", "private", "restage"}
    return sorted({w.lower() for w in {getpass.getuser(), host, host.split(".")[0], *folders} if len(w) > 3})


PATHS = re.compile(rb"/Users/|/home/|/private/|/var/folders|/tmp/|\\Users\\|:\\+Users|/Volumes/", re.I)
PACKED_PATHS = re.compile(rb"[A-Za-z0-9+/=\s]{80,}")


def leaks(name, data, depth=0):
    """Every place in a file, and in the archives inside it, that names this machine or a home folder."""
    if depth > 6:
        raise ValueError(f"{name}: nested too deeply")
    out = []
    if data[:2] == b"\x1f\x8b":
        out += leaks(f"{name}!gz", gzip.decompress(data), depth + 1)
        header = data[3]
        if header & 0x18:
            out.append(f"{name}: file name in the gzip header")
    elif data[:4] == b"PK\x03\x04":
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            for i in z.infolist():
                out += leaks(f"{name}!{i.filename}", z.read(i), depth + 1)
    views = {"utf-8": data, "utf-16": data.replace(b"\0", b"")}
    for blob in PACKED_PATHS.findall(data):
        try:
            raw = base64.b64decode(re.sub(rb"\s", b"", blob))
        except ValueError:
            continue
        views[f"base64 {len(views)}"] = raw + b"\n" + raw.replace(b"\0", b"")
    for kind, view in views.items():
        low = view.lower()
        out += [f"{name}: {w!r} as {kind}" for w in words() if w.encode() in low]
        hit = PATHS.search(view)
        if hit:
            out.append(f"{name}: path as {kind}: {view[max(0, hit.start() - 20):hit.end() + 40]!r}")
    return out


def check_leaks(path):
    found = leaks(path.name, path.read_bytes())
    if found:
        sys.exit("\n".join(found))


def pack(path, files):
    """A .zip with a fixed date, so the same content gives the same file."""
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for name, data in files:
            info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
            info.external_attr = 0o644 << 16
            info.compress_type = zipfile.ZIP_STORED if name.endswith((".jpg", ".png", ".m4a")) else zipfile.ZIP_DEFLATED
            z.writestr(info, data)


# After Effects helpers

def width_of(font, text, size):
    f = TTFont(ROOT / "fonts" / font)
    cmap, hmtx, upm = f.getBestCmap(), f["hmtx"], f["head"].unitsPerEm
    return sum(hmtx[cmap[ord(c)]][0] for c in text) * size / upm


def ease_keys(prop, keys, out=60, into=75):
    """Keyframes that leave and arrive at rest."""
    prop.set_values_at_times([t for t, _ in keys], [v for _, v in keys])
    for k in prop.keyframes:
        k.in_interpolation_type = KeyframeInterpolationType.BEZIER
        k.out_interpolation_type = KeyframeInterpolationType.BEZIER
        k.in_temporal_ease = [KeyframeEase(0, into) for _ in k.in_temporal_ease]
        k.out_temporal_ease = [KeyframeEase(0, out) for _ in k.out_temporal_ease]


def shape_layer(comp, name, at):
    layer = comp.add_shape()
    layer.name = name
    layer.transform.property("ADBE Position").value = [*at, 0]
    return layer


def group(layer, name):
    g = layer.property("ADBE Root Vectors Group").add_property("ADBE Vector Group")
    g.name = name
    return g


def add(g, kind, **values):
    """add(g, "Shape - Rect", **{"Rect Size": [10, 10]})"""
    item = g.property("ADBE Vectors Group").add_property("ADBE Vector " + kind)
    for key, value in values.items():
        item.property("ADBE Vector " + key).value = value
    return item


def link(prop, control, kind="Color", layer="Controls"):
    prop.expression = f'thisComp.layer("{layer}").effect("{control}")("{kind}")'


def control(layer, kind, name, value):
    e = layer.effects.add_property(f"ADBE {kind} Control")
    e.name = name
    e.property(f"ADBE {kind} Control-0001").value = value
    return e.property(f"ADBE {kind} Control-0001")


def text_layer(comp, name, text, font, size, color, at, tracking=0, leading=None, justify=ParagraphJustification.LEFT_JUSTIFY):
    layer = comp.add_text(text.replace("\n", "\r"))
    layer.name = name
    doc = layer.text.property("ADBE Text Document").value
    doc.font, doc.font_size, doc.apply_fill, doc.fill_color = font, size, True, rgb(color)
    doc.tracking, doc.justification = tracking, justify
    if leading:
        doc.leading = leading
    layer.transform.property("ADBE Position").value = [*at, 0]
    return layer


def reveal(layer, keys, rise):
    """Letters rise into place and fade in, one after another."""
    animator = layer.text.property("ADBE Text Animators").add_property("ADBE Text Animator")
    animator.name = "Letters in"
    props = animator.property("ADBE Text Animator Properties")
    props.add_property("ADBE Text Position 3D").value = [0, rise, 0]
    props.add_property("ADBE Text Opacity").value = 0
    selector = animator.property("ADBE Text Selectors").add_property("ADBE Text Selector")
    ease_keys(selector.property("ADBE Text Percent Start"), keys, 33, 60)


def stage_picture(source, folder, size=None, quality=86):
    """A copy of a library picture, resized to what the sample shows."""
    from PIL import Image
    picture = Image.open(ROOT / "library" / source)
    if size:
        picture = picture.resize(size, Image.LANCZOS)
    target = Path(folder) / Path(source).name
    if target.suffix == ".jpg":
        picture.convert("RGB").save(target, quality=quality, optimize=True)
    else:
        picture.save(target, optimize=True)
    return target


def neutral_paths(project, folder):
    """Footage paths become <drive>/<folder>/<file>, found next to the project by their relative counts."""
    from py_aep.binary.utils import dump_alas, recursive_find
    for chunk in recursive_find(project._rifx.chunks, chunk_type="alas"):
        data = json.loads(chunk.value)
        name = re.split(r"[\\/]", data["fullpath"])[-1]
        data.update(fullpath=f"C:\\{folder}\\{name}", ascendcount_base=1, ascendcount_target=1)
        chunk.value = dump_alas(data)


def new_project():
    return py_aep.new(AE_VERSION, platform="windows").project


# After Effects sample

NAVY, CORAL, CREAM, TEAL, INK = "#101534", "#ff5a3c", "#fff1dc", "#29c4b0", "#0a0d24"


def event_promo(out):
    with tempfile.TemporaryDirectory() as tmp:
        picture = stage_picture("scenes/night-city.jpg", tmp)
        p = new_project()
        root = p.root_folder
        main = root.add_comp("Event Promo", 1920, 1080, 1.0, 10.0, FPS)
        photo = root.add_comp("Photo", 1080, 1080, 1.0, 10.0, FPS)
        card = root.add_comp("Date Card", 900, 190, 1.0, 10.0, FPS)

        footage = p.import_file(ImportOptions(picture))
        shot = photo.add(footage)
        shot.transform.property("ADBE Position").value = [540, 540, 0]
        ease_keys(shot.transform.property("ADBE Scale"), [(0, [128, 128, 100]), (10, [104, 104, 100])], 10, 40)
        tint = photo.add_solid(rgb(NAVY), "Night tint", 1080, 1080)
        tint.transform.property("ADBE Opacity").value = 18

        panel = shape_layer(card, "Card panel", [450, 95])
        g = group(panel, "Panel")
        add(g, "Shape - Rect", **{"Rect Size": [900, 190], "Rect Roundness": 26})
        add(g, "Graphic - Fill", **{"Fill Color": rgba(CREAM)})
        block = shape_layer(card, "Date block", [150, 95])
        g = group(block, "Block")
        add(g, "Shape - Rect", **{"Rect Size": [260, 150], "Rect Roundness": 16})
        add(g, "Graphic - Fill", **{"Fill Color": rgba(NAVY)})
        center = ParagraphJustification.CENTER_JUSTIFY
        text_layer(card, "Date", "12–14", "BebasNeue-Regular", 92, CREAM, [150, 100], 10, justify=center)
        text_layer(card, "Month", "JUNE", "Lato-Black", 30, CORAL, [150, 144], 160, justify=center)
        text_layer(card, "Place", "Harbour Hall, Pier 4", "Lato-Black", 46, NAVY, [320, 90])
        text_layer(card, "Doors", "Doors open at 7 pm", "Lato-Regular", 34, NAVY, [320, 142])

        main.add_solid(rgb(NAVY), "Background")
        dots = shape_layer(main, "Dot grid", [1610, 120])
        g = group(dots, "Dots")
        add(g, "Shape - Ellipse", **{"Ellipse Size": [8, 8]})
        for step in ([34, 0], [0, 34]):
            r = add(g, "Filter - Repeater", **{"Repeater Copies": 8 if step[0] else 5})
            r.property("ADBE Vector Repeater Transform").property("ADBE Vector Repeater Position").value = step
        add(g, "Graphic - Fill", **{"Fill Color": rgba(CREAM)})
        ease_keys(dots.transform.property("ADBE Opacity"), [(0.6, 0), (1.4, 35), (9.2, 35), (9.6, 0)])

        disc = shape_layer(main, "Accent disc", [1500, 600])
        g = group(disc, "Disc")
        add(g, "Shape - Ellipse", **{"Ellipse Size": [860, 860]})
        fill = add(g, "Graphic - Fill", **{"Fill Color": rgba(CORAL)})
        zero, full = [0, 0, 100], [100, 100, 100]
        ease_keys(disc.transform.property("ADBE Scale"), [(0.1, zero), (1.1, full), (9.1, full), (9.7, zero)])

        inside = main.add(photo)
        inside.name = "Photo in circle"
        inside.transform.property("ADBE Position").value = [1420, 540, 0]
        matte = shape_layer(main, "Circle matte", [1420, 540])
        g = group(matte, "Circle")
        add(g, "Shape - Ellipse", **{"Ellipse Size": [860, 860]})
        add(g, "Graphic - Fill", **{"Fill Color": rgba("#ffffff")})
        ease_keys(matte.transform.property("ADBE Scale"), [(0.35, zero), (1.45, full), (8.95, full), (9.55, zero)])
        inside.set_track_matte(matte, TrackMatteType.ALPHA)

        ring = shape_layer(main, "Ring", [1420, 540])
        g = group(ring, "Ring")
        add(g, "Shape - Ellipse", **{"Ellipse Size": [950, 950]})
        trim = add(g, "Filter - Trim")
        ease_keys(trim.property("ADBE Vector Trim End"), [(0.7, 0), (2.4, 72), (8.9, 72), (9.5, 0)])
        stroke = add(g, "Graphic - Stroke", **{"Stroke Color": rgba(TEAL), "Stroke Width": 6, "Stroke Line Cap": 2})
        ring_turn = ring.transform.property("ADBE Rotate Z")
        ring_turn.set_values_at_times([0, 10], [-140, -40])

        pill = shape_layer(main, "Label pill", [150, 142])
        g = group(pill, "Pill")
        label, label_size, spread = "OPEN AIR WEEKEND", 28, 140
        wide = round(width_of("Lato-Black.ttf", label, label_size) + len(label) * spread * label_size / 1000 + 56)
        add(g, "Shape - Rect", **{"Rect Size": [wide, 60], "Rect Position": [wide / 2, 0], "Rect Roundness": 30})
        pill_fill = add(g, "Graphic - Fill", **{"Fill Color": rgba(TEAL)})
        ease_keys(pill.transform.property("ADBE Scale"), [(0.5, [0, 100, 100]), (1.2, full), (9.1, full), (9.5, [0, 100, 100])])
        text = text_layer(main, "Label", label, "Lato-Black", label_size, INK, [180, 152], spread)
        ease_keys(text.transform.property("ADBE Opacity"), [(0.9, 0), (1.3, 100), (9.0, 100), (9.2, 0)])

        title = text_layer(main, "Title", "NIGHT\nSIGNALS", "BebasNeue-Regular", 310, CREAM, [140, 446], 0, 272)
        reveal(title, [(0.7, 0), (2.0, 100)], 120)
        ease_keys(title.transform.property("ADBE Opacity"), [(9.1, 100), (9.5, 0)])
        size = title.transform.property("ADBE Scale")
        size.expression = 's = thisComp.layer("Controls").effect("Title size")("Slider");\n[s, s]'
        line = text_layer(main, "Tagline", "Three nights of light, sound and sea air", "Lato-Regular", 42, CREAM, [150, 792])
        ease_keys(line.transform.property("ADBE Opacity"), [(1.8, 0), (2.4, 100), (9.0, 100), (9.4, 0)])
        ease_keys(line.transform.property("ADBE Position"), [(1.8, [150, 822, 0]), (2.6, [150, 792, 0])])

        dates = main.add(card)
        dates.name = "Date card"
        rig = main.add_null()
        rig.name = "Card rig"
        rig.transform.property("ADBE Position").value = [150, 1240, 0]
        dates.transform.property("ADBE Position").value = [600, 1335, 0]
        dates.parent = rig
        ease_keys(rig.transform.property("ADBE Position"), [(2.0, [150, 1240, 0]), (3.0, [150, 838, 0]), (8.9, [150, 838, 0]), (9.6, [150, 1240, 0])])

        controls = main.add_null()
        controls.name = "Controls"
        control(controls, "Color", "Accent", rgba(CORAL))
        control(controls, "Color", "Second accent", rgba(TEAL))
        control(controls, "Slider", "Title size", 100)
        link(fill.property("ADBE Vector Fill Color"), "Accent")
        link(stroke.property("ADBE Vector Stroke Color"), "Second accent")
        link(pill_fill.property("ADBE Vector Fill Color"), "Second accent")

        neutral_paths(p, "event-promo")
        target = out / "event-promo.aep"
        target.unlink(missing_ok=True)
        p.save(target)
        pack(out / "event-promo.zip", [("event-promo/event-promo.aep", target.read_bytes()), (f"event-promo/{picture.name}", picture.read_bytes())])


def read_back_event(path):
    p = py_aep.parse(path).project
    comps = {c.name: c for c in p.compositions}
    main = comps["Event Promo"]
    layer = {x.name: x for x in main.layers}
    assert (main.width, main.height, main.frame_rate, main.duration) == (1920, 1080, 30, 10)
    assert layer["Title"].text.property("ADBE Text Document").value.text == "NIGHT\nSIGNALS"
    assert layer["Date card"].parent.name == "Card rig" and layer["Date card"].source.name == "Date Card"
    assert layer["Photo in circle"].track_matte_layer.name == "Circle matte" and layer["Photo in circle"].track_matte_type == TrackMatteType.ALPHA
    animator = layer["Title"].text.property("ADBE Text Animators").properties[0]
    assert len(animator.property("ADBE Text Selectors").properties[0].property("ADBE Text Percent Start").keyframes) == 2
    disc = layer["Accent disc"].property("ADBE Root Vectors Group").properties[0].property("ADBE Vectors Group")
    assert 'effect("Accent")' in disc.properties[1].property("ADBE Vector Fill Color").expression
    move = layer["Card rig"].transform.property("ADBE Position").keyframes
    assert [round(k.time, 3) for k in move] == [2, 3, 8.9, 9.6] and abs(move[1].in_temporal_ease[0].influence - 75) < 0.01
    assert [f.file.rsplit("\\", 1)[-1] for f in p.footages if getattr(f, "file", None)] == ["night-city.jpg"]
    return {c.name: len(c.layers) for c in p.compositions}


# Premiere Pro sample

TICKS = 254016000000
SCALAR, SWITCH, POINT, MENU = "fe47129e-6c94-4fc0-95d5-c056a517aaf3", "cc12343e-f113-4d3b-ae05-b287db77d461", "ca81d347-309b-44d2-acc7-1c572efb973c", "6e02e8bb-2569-46b2-8ab1-4ab11c43e9c8"
DEEP, WHITE, AMBER = "#0b1220", "#ffffff", "#ffb03a"


def at(seconds):
    from py_premiere.models.time import Time
    return Time(round(seconds * TICKS))


def on_frame(seconds):
    return round(seconds * 25) / 25


def put(track, item, start, length, trim=0.0):
    """Place an item from `start` for `length` seconds, starting `trim` seconds into it."""
    clip = track.add_clip(item, at(start))
    begin = clip.in_point.ticks + at(trim).ticks
    clip.in_point = at(begin / TICKS)
    clip.out_point = at(begin / TICKS + length)
    clip._element.find("ClipTrackItem/TrackItem/End").text = str(at(start + length).ticks)
    return clip


def key_text(clip, keys):
    """[(seconds into the clip, value)] as eased keys, in the clip's own media time."""
    out, base = [], clip.in_point.ticks
    for i, (t, v) in enumerate(keys):
        point = isinstance(v, tuple)
        value = f"{v[0]!r}:{v[1]!r}" if point else f"{float(v)!r}".removesuffix("0")
        into, away = (0.75 if i else 1 / 6), (0.5 if i < len(keys) - 1 else 1 / 6)
        out.append(f"{base + at(t).ticks},{value},5,0,0,{into!r},0,{away!r}" + (",5,4,0,0,0,0" if point else ""))
    return ";".join(out) + ";"


def intrinsic(clip, position=None, scale=None, opacity=None):
    """Give a clip its Motion and Opacity controls. A value is a constant or a list of keys."""
    import xml.etree.ElementTree as ET
    document, start = clip.track.sequence.project._document, "-91445760000000000"

    def param(number, name, value, low=None, high=None, kind=SCALAR, control=None):
        point = isinstance(value, tuple) or isinstance(value, list) and isinstance(value[0][1], tuple)
        e = ET.Element("PointComponentParam" if point else "VideoComponentParam", {"ClassID": POINT if point else kind, "Version": "4" if point else "10"})
        first = value[0][1] if isinstance(value, list) else value
        text = f"{first[0]!r}:{first[1]!r}" if point else "true" if first is True else str(first) if control == "10" else f"{float(first)!r}".removesuffix("0")
        rows = [("Name", name), ("ParameterControlType", control), ("IsTimeVarying", "true" if isinstance(value, list) else None), ("ParameterID", str(number)),
                ("StartKeyframe", f"{start},{text},0,0,0,0,0,0" + (",5,4,0,0,0,0" if point else "")), ("Keyframes", key_text(clip, value) if isinstance(value, list) else None), ("LowerBound", low), ("UpperBound", high)]
        for tag, body in rows:
            if body is not None:
                ET.SubElement(e, tag).text = body
        return document.add_object(e)

    def component(number, name, params, private=None):
        e = ET.Element("VideoFilterComponent", {"ClassID": "d10da199-beea-4dd1-b941-ed3a78766d50", "Version": "9"})
        core = ET.SubElement(e, "Component", {"Version": "7"})
        listed = ET.SubElement(core, "Params", {"Version": "1"})
        for i, p in enumerate(params):
            ET.SubElement(listed, "Param", {"Index": str(i), "ObjectRef": p})
        for tag, body in (("ID", str(number)), ("DisplayName", name), ("Intrinsic", "true")):
            ET.SubElement(core, tag).text = body
        ET.SubElement(e, "MatchName").text = f"AE.ADBE {name}"
        ET.SubElement(e, "VideoFilterType").text = "2"
        return document.add_object(e)

    made = []
    if opacity is not None:
        made.append(component(2, "Opacity", [param(1, "Opacity", opacity, "0", "100"), param(2, "Blend Mode", 18, "0", "27", MENU, "10"), param(3, "Blend Mode", 0, "0", "31", MENU, "10")]))
    if position is not None or scale is not None:
        middle = (0.5, 0.5)
        made.append(component(1, "Motion", [
            param(1, "Position", position or middle), param(2, "Scale", 100 if scale is None else scale, "0", "10000"), param(3, "Scale Width", 100, "0", "10000"),
            param(4, " ", True, kind=SWITCH), param(5, "Rotation", 0, "-32768", "32767", control="3"), param(6, "Anchor Point", middle),
            param(7, "Anti-flicker Filter", 0, "0", "1", "a4ff2d6e-7ac2-44f8-9d52-17d9ca50e542"), *[param(8 + i, f"Crop {side}", 0, "0", "100") for i, side in enumerate(("Left", "Top", "Right", "Bottom"))]]))
    chain = document.resolve(clip._element.find("ClipTrackItem/ComponentOwner/Components"))
    for tag, on in (("Motion", position is not None or scale is not None), ("Opacity", opacity is not None)):
        for name in (f"Default{tag}", f"Default{tag}ComponentID"):
            old = chain.find(name)
            if on and old is not None:
                chain.remove(old)
    inner = chain.find("ComponentChain")
    listed = inner.find("Components")
    if listed is None:
        listed = ET.SubElement(inner, "Components", {"Version": "1"})
    for i, ref in enumerate([*made, *[c.get("ObjectRef") for c in listed]]):
        if i < len(listed):
            listed[i].set("ObjectRef", ref)
        else:
            ET.SubElement(listed, "Component", {"Index": str(i), "ObjectRef": ref})


def fill_text(payload, color):
    """Add a fill colour, a table of three bytes, to the style of a text that has none."""
    from py_premiere.models import caption as c
    table = struct.pack("<5H2x", 10, 8, 4, 5, 6) + struct.pack("<i4B", 12, *[round(v * 255) for v in rgb(color)], 0)
    grown = c._splice_bytes(payload, len(payload), len(payload), table)
    grown = bytearray(c._add_table_field(grown, c._style_table(grown), 2, struct.pack("<I", 0)))
    field = c._field_offset(bytes(grown), c._style_table(bytes(grown)), 2)
    struct.pack_into("<I", grown, field, len(grown) - 8 - field)
    return bytes(grown)


def words_on(track, text, font, size, color, place, start, length, name):
    """An Essential Graphics text whose first baseline starts at `place` in pixels."""
    from py_premiere.models import caption
    clip = track.add_graphic(text, at(start), at(length), name, (place[0] / 1920, place[1] / 1080))
    source = clip.components[0].properties[0]
    raw, element = source._styled_text_payload()
    raw = caption.write_font_family(raw, font)
    raw = fill_text(raw, color)
    caption.write_payload_element(clip.track.sequence.project._document, element, caption.write_font_size(raw, float(size)))
    return clip


FADE = [(0, 0), (0.5, 100)]


def product_launch(out, base):
    import py_premiere
    if not base:
        sys.exit("--premiere-base is needed for product-launch")
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp) / "product-launch"
        folder.mkdir()
        files = [stage_picture("scenes/tower.jpg", folder), stage_picture("scenes/night-city.jpg", folder), stage_picture("scenes/skyline.jpg", folder), stage_picture("products/headphones.png", folder, (900, 900)), stage_picture("products/watch.png", folder, (900, 900))]
        music = folder / "drive.m4a"
        music.write_bytes((ROOT / "library/audio/drive.m4a").read_bytes())
        p = py_premiere.parse(base).project
        p._path = folder / "product-launch.prproj"
        media = p.root_item.add_bin("Media")
        tower, night, skyline, phones, watch, song = p.import_files([*files, music], media)

        def scene(name, back, dim):
            q = p.add_sequence(name, "1080p25", 5)
            intrinsic(put(q.video_tracks[0], back, 0, 5), scale=[(0, 100), (5, 110)], opacity=dim)
            return q

        def line(q, track, text, font, size, color, x, y, start, name):
            start = on_frame(start)
            clip = words_on(q.video_tracks[track], text, font, size, color, (x, y), start, on_frame(5 - start) + 0.001, name)
            intrinsic(clip, position=[(0, (0.47, 0.5)), (0.7, (0.5, 0.5))], opacity=FADE)

        one = scene("Scene 1", tower, 45)
        intrinsic(put(one.video_tracks[1], phones, 0.6, 4.4), position=[(0, (1.25, 0.52)), (1.0, (0.72, 0.52)), (4.4, (0.71, 0.52))], scale=[(0, 90), (4.4, 104)])
        line(one, 2, "HEAR THE QUIET", "BebasNeue-Regular", 190, WHITE, 130, 560, 0.8, "Headline")
        line(one, 3, "Headphones that switch the city off", "Lato-Regular", 44, WHITE, 136, 650, 1.1, "Subline")
        two = scene("Scene 2", night, 55)
        intrinsic(put(two.video_tracks[1], watch, 0.6, 4.4), position=[(0, (-0.25, 0.52)), (1.0, (0.27, 0.52)), (4.4, (0.28, 0.52))], scale=[(0, 90), (4.4, 104)])
        line(two, 2, "40 HOURS", "BebasNeue-Regular", 260, AMBER, 930, 560, 0.8, "Headline")
        line(two, 3, "One charge, a whole working week", "Lato-Regular", 44, WHITE, 940, 650, 1.1, "Subline")
        three = scene("Scene 3", skyline, 40)
        line(three, 2, "VELQUIST ONE", "BebasNeue-Regular", 250, WHITE, 130, 500, 0.7, "Headline")
        line(three, 3, "In stores 4 September", "Lato-Black", 56, AMBER, 138, 600, 1.0, "Date")
        line(three, 4, "From 249, with a two-year warranty", "Lato-Regular", 38, WHITE, 138, 670, 1.2, "Price")

        main = p.add_sequence("Product Launch", "1080p25")
        items = {i.name: i for i in p.root_item.walk()}
        for n in range(3):
            put(main.video_tracks[0], items[f"Scene {n + 1}"], 4 * n, 4, 0.0 if n == 0 else 0.5)
        put(main.audio_tracks[0], song, 0, 12)
        cut = folder / "cut.prproj"
        p.save(cut)

        # A saved project knows how long each scene is, which a transition needs.
        p = py_premiere.parse(cut).project
        main = next(q for q in p.sequences if q.name == "Product Launch")
        for clip in main.video_tracks[0].clips[1:]:
            main.video_tracks[0].add_transition(clip, "ADBE Additive Dissolve", True, at(0.8))
        main.audio_tracks[0].add_transition(main.audio_tracks[0].clips[0], "Constant Power", False, at(1.2))
        draft = folder / "draft.prproj"
        p.save(draft)

        xml = gzip.decompress(draft.read_bytes()).decode("utf-8")
        for tail in (str(folder.resolve()), str(folder)):
            xml = xml.replace(tail, "C:\\product-launch")
        xml = re.sub(r"(C:\\product-launch)/", r"\1\\", xml)
        # The empty project remembers where it was last saved.
        xml = re.sub(r"[ \t]*<([\w.]*projectpath)>[^<]*</\1>\n?", "", xml, flags=re.I)
        data = gzip.compress(xml.encode("utf-8"), 9, mtime=0)
        (out / "product-launch.prproj").write_bytes(data)
        pack(out / "product-launch.zip", [("product-launch/product-launch.prproj", data), *[(f"product-launch/{f.name}", f.read_bytes()) for f in [*files, music]]])


def read_back_launch(path):
    import py_premiere
    from py_premiere.models import caption
    p = py_premiere.parse(path).project
    q = {s.name: s for s in p.sequences}
    main = q["Product Launch"]
    assert main.frame_size == (1920, 1080) and main.end.seconds == 12
    assert [c.name for c in main.video_tracks[0].clips] == ["Scene 1", "Scene 2", "Scene 3"]
    assert [(round(t.start.seconds, 2), round(t.end.seconds, 2)) for t in main.video_tracks[0].transitions] == [(3.6, 4.4), (7.6, 8.4)]
    assert main.audio_tracks[0].clips[0].name == "drive.m4a" and len(main.audio_tracks[0].transitions) == 1
    head = next(c for c in q["Scene 1"].video_tracks[2].clips)
    source = head.components[-1].properties[0]
    assert [c.match_name for c in head.components] == ["AE.ADBE Opacity", "AE.ADBE Motion", "AE.ADBE Text"]
    raw = source._payload()
    assert (source.text, source.font_family, caption.read_font_size(raw), tuple(caption.read_style_color(raw, 2))[:3]) == ("HEAR THE QUIET", "BebasNeue-Regular", 190, (255, 255, 255))
    assert [len(x.keys) for x in head.components[1].properties][:2] == [2, 0]
    return {s.name: sum(len(t.clips) for t in [*s.video_tracks, *s.audio_tracks]) for s in p.sequences}


# Motion Graphics Template sample

SLATE, PAPER, LIME = "#16202e", "#ffffff", "#c6f24e"
NAME, ROLE = "Juno Hale", "Lead Sound Designer"


def template_thumb(wide):
    from PIL import Image, ImageDraw, ImageFont
    image = Image.new("RGB", (1920, 1080), "#8b93a1")
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((140, 810, 140 + wide, 980), 18, SLATE)
    draw.rounded_rectangle((140, 810, 154, 980), 7, LIME)
    draw.text((192, 890), NAME, PAPER, ImageFont.truetype(ROOT / "fonts/Lato-Black.ttf", 76), "ls")
    draw.text((194, 946), ROLE, LIME, ImageFont.truetype(ROOT / "fonts/Lato-Regular.ttf", 40), "ls")
    out = io.BytesIO()
    image.resize((640, 360), Image.LANCZOS).save(out, "PNG", optimize=True)
    return out.getvalue()


def localized(text):
    return {"strDB": [{"localeString": "en_US", "str": text}] if text else []}


def definition(comp, controls):
    """The control list Premiere shows for a template, in the designer's order."""
    client, params = [], []
    for c in controls:
        font = c.get("font") and {
            "capPropFontEdit": True, "capPropFontFauxStyleEdit": False, "capPropFontSizeEdit": True, "fontEditValue": c["font"], "fontFSAllCapsValue": False,
            "fontFSBoldValue": False, "fontFSItalicValue": False, "fontFSSmallCapsValue": False, "fontSizeEditValue": c["size"]}
        limits = {"min": c["min"], "max": c["max"]} if "min" in c else {}
        client.append({"canAnimate": True, **({"fonteditinfo": font} if font else {}), "id": c["id"], **limits, "type": c["type"], "uiName": localized(c["name"]), "uiSuffix": localized(""),
                       "uiToolTip": localized(""), "value": localized(c["value"]) if c["type"] == 6 else c["value"]})
        kind = {6: 0, 2: 1, 1: 2, 4: 3}[c["type"]]
        params.append({"capPropAnimatable": False, **({"capPropDecimals": 0, "capPropMax": c["max"], "capPropMin": c["min"]} if "min" in c else {}), "capPropDefault": c["value"],
                       **({"capPropFontEditInfo": font} if font else {}), "capPropMatchName": c["id"], "capPropType": kind, "capPropUIName": c["name"]})
    return {
        "aelibCompliantVersion": "201710", "apiVersion": "1.4", "authorApp": "aefx", "authorID": "", "capsuleID": str(uuid.uuid4()), "capsuleName": comp.name, "capsuleNameLocalized": localized(comp.name),
        "capsuleTags": [], "clientControls": client, "description": "", "internalEffectsOnlyVersion": "0", "mobileCompatibilityVersion": "201810", "platformSupport": ["ppro"], "responsiveDesignVersion": "0",
        "sourceInfoLocalized": {"en_US": {
            "alphachanneltype": 1, "capsuleparams": {"capParams": params}, "duration": {"scale": 1, "value": int(comp.duration)}, "fieldtype": 4, "framerate": {"ticksperframe": round(TICKS / comp.frame_rate)},
            "framesize": {"size": {"x": comp.width, "y": comp.height}, "topleft": {"x": 0, "y": 0}}, "hasaudio": False, "hasvideo": True, "ismedia": False, "name": comp.name, "parentprojectfile": "",
            "pixelaspectratio": {"denominator": 1, "numerator": 1}, "starttime": {"scale": 1, "value": 0}, "workinpoint": {"scale": 1, "value": 0}, "workoutpoint": {"scale": 1, "value": int(comp.duration)}}},
        "typekitOnlyVersion": "201710", "usedCompRenderers": [comp.renderer], "usedEffects": ["ADBE Checkbox Control", "ADBE Color Control", "ADBE Slider Control"], "usedFileTypes": [],
        "usedFontsLocalized": {"en_US": ["Lato-Black", "Lato-Regular"]}}


def name_title(out):
    p = new_project()
    comp = p.root_folder.add_comp("Name Title", 1920, 1080, 1.0, 6.0, FPS)
    wide = width_of("Lato-Regular.ttf", ROLE, 40) if len(ROLE) * 40 > len(NAME) * 76 else 0
    wide = round(max(wide, width_of("Lato-Black.ttf", NAME, 76)) + 100)
    zero, full = [0, 100, 100], [100, 100, 100]

    panel = shape_layer(comp, "Panel", [140, 895])
    g = group(panel, "Panel")
    rect = add(g, "Shape - Rect", **{"Rect Size": [wide, 170], "Rect Position": [wide / 2, 0], "Rect Roundness": 18})
    rect.property("ADBE Vector Rect Size").expression = (
        'a = thisComp.layer("Name").sourceRectAtTime(time, false).width;\nb = thisComp.layer("Role").sourceRectAtTime(time, false).width;\n[Math.max(a, b) + 100, 170]')
    rect.property("ADBE Vector Rect Position").expression = '[content("Panel").content("Rectangle Path 1").size[0] / 2, 0]'
    panel_fill = add(g, "Graphic - Fill", **{"Fill Color": rgba(SLATE)})
    ease_keys(panel.transform.property("ADBE Scale"), [(0.2, zero), (0.95, full), (5.15, full), (5.8, zero)], 45, 80)

    bar = shape_layer(comp, "Accent bar", [147, 895])
    g = group(bar, "Bar")
    add(g, "Shape - Rect", **{"Rect Size": [14, 170], "Rect Roundness": 7})
    bar_fill = add(g, "Graphic - Fill", **{"Fill Color": rgba(LIME)})
    ease_keys(bar.transform.property("ADBE Scale"), [(0, [100, 0, 100]), (0.45, full), (5.5, full), (5.95, [100, 0, 100])])

    name = text_layer(comp, "Name", NAME, "Lato-Black", 76, PAPER, [192, 890])
    role = text_layer(comp, "Role", ROLE, "Lato-Regular", 40, LIME, [194, 946])
    reveal(name, [(0.6, 0), (1.3, 100)], 40)
    ease_keys(role.transform.property("ADBE Position"), [(0.85, [234, 946, 0]), (1.5, [194, 946, 0])])
    ease_keys(role.transform.property("ADBE Opacity"), [(0.85, 0), (1.4, 100), (4.95, 100), (5.25, 0)])
    ease_keys(name.transform.property("ADBE Opacity"), [(5.0, 100), (5.3, 0)])

    controls = comp.add_null()
    controls.name = "Controls"
    controls.transform.property("ADBE Position").value = [140, 980, 0]
    parts = {
        "Accent colour": control(controls, "Color", "Accent colour", rgba(LIME)), "Text colour": control(controls, "Color", "Text colour", rgba(PAPER)),
        "Panel colour": control(controls, "Color", "Panel colour", rgba(SLATE)), "Size": control(controls, "Slider", "Size", 100), "Show accent bar": control(controls, "Checkbox", "Show accent bar", 1)}
    controls.transform.property("ADBE Scale").expression = 's = effect("Size")("Slider");\n[s, s]'
    link(panel_fill.property("ADBE Vector Fill Color"), "Panel colour")
    link(bar_fill.property("ADBE Vector Fill Color"), "Accent colour")
    bar.transform.property("ADBE Opacity").expression = 'thisComp.layer("Controls").effect("Show accent bar")("Checkbox") * 100'
    for layer, source in ((name, "Text colour"), (role, "Accent colour")):
        tint = layer.effects.add_property("ADBE Fill")
        prop = next(x for x in tint.properties if x.name == "Color")
        prop.value = rgba(PAPER if layer is name else LIME)
        link(prop, source)
    for layer in (panel, bar, name, role):
        at_first = {"Panel": [140, 895, 0], "Accent bar": [147, 895, 0], "Name": [192, 890, 0]}.get(layer.name)
        layer.parent = controls
        if at_first:
            moved = layer.transform.property("ADBE Position").value
            assert [round(v) for v in moved][:2] == [at_first[0] - 140, at_first[1] - 980]

    parts["Size"]._slider_min, parts["Size"]._slider_max = 50.0, 150.0
    comp.motion_graphics_template_name = "Name Title"
    listed = []
    for shown, prop, kind, extra in (
        ("Name", name.text.property("ADBE Text Document"), 6, {"value": NAME, "font": "Lato-Black", "size": 76}), ("Role", role.text.property("ADBE Text Document"), 6, {"value": ROLE, "font": "Lato-Regular", "size": 40}),
        ("Accent colour", parts["Accent colour"], 4, {"value": rgba(LIME)}), ("Text colour", parts["Text colour"], 4, {"value": rgba(PAPER)}), ("Panel colour", parts["Panel colour"], 4, {"value": rgba(SLATE)}),
        ("Size", parts["Size"], 2, {"value": 100, "min": 50, "max": 150}), ("Show accent bar", parts["Show accent bar"], 1, {"value": True})):
        if not prop.add_to_motion_graphics_template_as(comp, shown):
            raise ValueError(f"{shown} cannot be published")
        listed.append({"name": shown, "id": comp.motion_graphics_controllers[-1].uuid, "type": kind, **extra})

    with tempfile.TemporaryDirectory() as tmp:
        inner = Path(tmp) / "name-title.aep"
        p.save(inner)
        graphic = Path(tmp) / "project.aegraphic"
        pack(graphic, [("name-title.aep", inner.read_bytes())])
        pack(out / "name-title.mogrt", [("definition.json", json.dumps(definition(comp, listed), indent=1).encode()), ("project.aegraphic", graphic.read_bytes()), ("thumb.png", template_thumb(wide))])


def read_back_title(path):
    with zipfile.ZipFile(path) as z, tempfile.TemporaryDirectory() as tmp:
        d = json.loads(z.read("definition.json"))
        with zipfile.ZipFile(io.BytesIO(z.read("project.aegraphic"))) as inner:
            aep = Path(inner.extract("name-title.aep", tmp))
        comp = py_aep.parse(aep).project.compositions[0]
        shown = [(c["uiName"]["strDB"][0]["str"], c["id"]) for c in d["clientControls"]]
        assert shown == [(c.name, c.uuid) for c in comp.motion_graphics_controllers] and len(shown) == 7
        layer = {x.name: x for x in comp.layers}
        for c in comp.motion_graphics_controllers:
            assert c.source_layer_id in [x.id for x in comp.layers]
        fill = layer["Panel"].property("ADBE Root Vectors Group").properties[0].property("ADBE Vectors Group")
        assert 'effect("Panel colour")' in fill.properties[1].property("ADBE Vector Fill Color").expression
        assert "sourceRectAtTime" in fill.properties[0].property("ADBE Vector Rect Size").expression
        assert all(layer[n].parent.name == "Controls" for n in ("Panel", "Accent bar", "Name", "Role"))
        assert 'effect("Size")' in layer["Controls"].transform.property("ADBE Scale").expression
        return {comp.name: len(comp.layers), "controls": len(shown)}


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--out", type=Path, default=ROOT / "samples")
    a.add_argument("--only")
    a.add_argument("--premiere-base", type=Path)
    o = a.parse_args()
    o.out.mkdir(parents=True, exist_ok=True)
    made = {
        "event-promo": (event_promo, read_back_event, "aep", ["zip"]),
        "product-launch": (lambda out: product_launch(out, o.premiere_base), read_back_launch, "prproj", ["zip"]),
        "name-title": (name_title, read_back_title, "mogrt", []),
    }
    for name, (make, read_back, ext, extra) in made.items():
        if o.only and o.only != name:
            continue
        make(o.out)
        for e in [ext, *extra]:
            check_leaks(o.out / f"{name}.{e}")
        print(name, read_back(o.out / f"{name}.{ext}"), {e: (o.out / f"{name}.{e}").stat().st_size for e in [ext, *extra]})


if __name__ == "__main__":
    main()
