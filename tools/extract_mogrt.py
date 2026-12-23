"""Read a Motion Graphics Template (.mogrt) made in After Effects.

  python tools/extract_mogrt.py title.mogrt [-o scene.json] [--id lower-third]

Writes scene.json (comps, layers, keyframes, expressions, text styles) and
prints a draft manifest whose slots are the controls the designer published.
Needs py_aep.
"""
import argparse
import io
import json
import re
import sys
import tempfile
import zipfile
from pathlib import Path

CHECKBOX, SLIDER, COLOR, TEXT = 1, 2, 4, 6
CONTROL = re.compile(r"^ADBE (Color|Slider|Checkbox|Angle|Point|Layer|Dropdown) Control-0001$")
TEXT_KEYS = ("text", "font", "font_size", "tracking", "leading", "baseline_shift", "all_caps",
             "horizontal_scale", "vertical_scale", "box_text", "box_text_pos", "box_text_size")


class NotSupported(Exception):
    pass


def localized(entry):
    rows = (entry or {}).get("strDB") or []
    pick = next((r for r in rows if r.get("localeString") == "en_US"), rows[0] if rows else {})
    return pick.get("str", "")


def tidy(value):
    if isinstance(value, bool) or value is None or isinstance(value, str):
        return value
    if isinstance(value, (int, float)):
        rounded = round(float(value), 6)
        return int(rounded) if rounded.is_integer() else rounded
    if isinstance(value, (list, tuple)):
        return [tidy(v) for v in value]
    if hasattr(value, "vertices"):
        return {"vertices": tidy(value.vertices), "in": tidy(value.in_tangents),
                "out": tidy(value.out_tangents), "closed": bool(value.closed)}
    return None


def to_hex(rgba):
    return "#" + "".join(f"{round(max(0, min(1, c)) * 255):02x}" for c in rgba[:3])


def slug(name):
    words = re.findall(r"[A-Za-z0-9]+", name) or ["control"]
    return words[0].lower() + "".join(w[:1].upper() + w[1:] for w in words[1:])


def ease(items):
    pairs = [[tidy(e.influence), tidy(e.speed)] for e in items or []]
    return pairs[0] if len(pairs) == 1 else pairs


def keyframes(prop):
    keys = []
    for k in getattr(prop, "keyframes", None) or []:
        value = tidy(k.value)
        if value is None:
            return []
        key = {"t": tidy(k.time), "v": value,
               "i": ease(k.in_temporal_ease), "o": ease(k.out_temporal_ease)}
        leaves, arrives = k.out_interpolation_type.name, k.in_interpolation_type.name
        if leaves == "HOLD":
            key["hold"] = True
        elif leaves == arrives == "LINEAR":
            key["linear"] = True
        keys.append(key)
    return keys


def properties(group, path="", out=None):
    out = {} if out is None else out
    for prop in group:
        name = f"{path}{prop.name}"
        if not hasattr(prop, "value"):
            if getattr(prop, "enabled", True) and prop.name not in ("Layer Styles", "Compositing Options"):
                properties(prop, name + "/", out)
            continue
        keys = keyframes(prop)
        expression = prop.expression if getattr(prop, "expression_enabled", False) else ""
        wanted = keys or expression or prop.is_modified or path == "Transform/" or CONTROL.match(prop.match_name or "")
        value = tidy(prop.value)
        if not wanted or (value is None and not keys):
            continue
        entry = {"v": value}
        if keys:
            entry["keys"] = keys
        if expression:
            entry["expression"] = expression.replace("\r\n", "\n").strip()
        unique, n = name, 2
        while unique in out:
            unique, n = f"{name} #{n}", n + 1
        out[unique] = entry
    return out


def text_style(layer):
    try:
        doc = layer.text.source_text.value
    except AttributeError:
        return None
    style = {k: tidy(getattr(doc, k, None)) for k in TEXT_KEYS}
    style["justification"] = doc.justification.name
    return style


def read_layer(layer):
    info = {"index": layer.index, "name": layer.name, "type": type(layer).__name__,
            "in": tidy(layer.in_point), "out": tidy(layer.out_point), "enabled": bool(layer.enabled)}
    if getattr(layer, "parent", None):
        info["parent"] = layer.parent.name
    if getattr(layer, "track_matte_layer", None):
        info["matte"] = {"layer": layer.track_matte_layer.name, "type": layer.track_matte_type.name}
    for flag in ("adjustment_layer", "null_layer"):
        if getattr(layer, flag, False):
            info[flag] = True
    if getattr(layer, "source", None):
        info["source"] = layer.source.name
    style = text_style(layer) if "Text" in type(layer).__name__ else None
    if style:
        info["text"] = style
    info["props"] = properties(layer)
    return info


def read_mogrt(path):
    """Return (definition, scene). The template is only read, never executed."""
    import py_aep

    try:
        outer = zipfile.ZipFile(path)
    except zipfile.BadZipFile:
        raise NotSupported("not a .mogrt file (it should be a zip archive)")
    with outer:
        names = outer.namelist()
        if "definition.json" not in names:
            raise NotSupported("definition.json is missing, so there are no published controls to read")
        definition = json.loads(outer.read("definition.json"))
        packed = next((n for n in names if n.endswith(".aegraphic")), None)
        if not packed:
            raise NotSupported("this template was authored in Premiere Pro; only After Effects templates hold a project to read")
        with zipfile.ZipFile(io.BytesIO(outer.read(packed))) as inner:
            project = next((n for n in inner.namelist() if n.lower().endswith(".aep")), None)
            if not project:
                raise NotSupported("no After Effects project inside the template")
            data = inner.read(project)

    with tempfile.TemporaryDirectory() as folder:
        aep = Path(folder) / "project.aep"
        aep.write_bytes(data)
        project = py_aep.parse(str(aep)).project
        comps = [{"name": c.name, "width": c.width, "height": c.height, "fps": tidy(c.frame_rate),
                  "duration": tidy(c.duration), "layers": [read_layer(l) for l in c.layers]}
                 for c in project.compositions]

    controls = [{"name": localized(c.get("uiName")), "type": c.get("type"),
                 "value": localized(c["value"]) if isinstance(c.get("value"), dict) else tidy(c.get("value")),
                 **({"min": tidy(c["min"]), "max": tidy(c["max"])} if "min" in c else {})}
                for c in definition.get("clientControls", [])]
    return definition, {"name": definition.get("capsuleName", Path(path).stem), "file": Path(path).name,
                        "controls": controls, "comps": comps}


def draft_manifest(definition, scene, template_id):
    names = definition.get("sourceInfoLocalized", {})
    main = next(iter(names.values()), {}).get("name") if names else None
    comp = next((c for c in scene["comps"] if c["name"] == main), scene["comps"][0])
    slots, unmapped, used = [], [], set()
    for control in scene["controls"]:
        kind, base = control["type"], slug(control["name"])
        slot = {"id": base, "label": " ".join(control["name"].split()), "control": control["name"]}
        if kind == TEXT:
            slot |= {"group": "text", "type": "text", "default": control["value"], "maxLines": 1, "scale": True}
        elif kind == COLOR:
            slot |= {"group": "colours", "type": "color", "default": to_hex(control["value"])}
        elif kind == CHECKBOX:
            slot |= {"group": "layout", "type": "number", "default": int(bool(control["value"])),
                     "min": 0, "max": 1, "step": 1, "toggle": True}
        elif kind == SLIDER:
            slot |= {"group": "layout", "type": "number", "default": control["value"],
                     "min": control.get("min"), "max": control.get("max"), "step": 1}
        else:
            unmapped.append({"control": control["name"], "type": kind})
            continue
        if slot["id"] in used:
            slot["id"] = base + ("On" if kind == CHECKBOX else "")
        n = 2
        while slot["id"] in used:
            slot["id"], n = f"{base}{n}", n + 1
        used.add(slot["id"])
        slots.append(slot)
        if kind == TEXT:
            slots.append({"id": slot["id"] + ".scale", "group": "text", "label": f"{slot['label']} size",
                          "type": "number", "default": 100, "min": 60, "max": 130, "step": 5,
                          "unit": "%", "for": slot["id"]})
            used.add(slot["id"] + ".scale")
    fonts = sorted({f for row in definition.get("usedFontsLocalized", {}).values() for f in row})
    groups = [{"id": g, "label": g.capitalize(), "time": round(comp["duration"] / 2, 2)}
              for g in ("text", "colours", "layout") if any(s["group"] == g for s in slots)]
    manifest = {"id": template_id, "name": scene["name"], "tagline": "",
                "source": {"app": "After Effects (Motion Graphics Template)", "file": scene["file"],
                           "credit": "", "creditUrl": "", "fonts": fonts, "substitutions": [], "notes": []},
                "duration": comp["duration"], "fps": comp["fps"], "posterTime": round(comp["duration"] / 2, 2),
                "formats": ["16x9", "1x1", "9x16"], "groups": groups, "slots": slots}
    if unmapped:
        manifest["unmapped"] = unmapped
    return manifest


def main():
    parser = argparse.ArgumentParser(description="Read an After Effects .mogrt into scene.json and a draft manifest.")
    parser.add_argument("mogrt", type=Path)
    parser.add_argument("-o", "--out", type=Path, default=Path("scene.json"))
    parser.add_argument("--id", default="new-template")
    args = parser.parse_args()
    if not args.mogrt.is_file():
        sys.exit(f"{args.mogrt.name}: file not found")
    try:
        definition, scene = read_mogrt(args.mogrt)
    except NotSupported as problem:
        sys.exit(f"{args.mogrt.name}: {problem}")
    args.out.write_text(json.dumps(scene, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps(draft_manifest(definition, scene, args.id), ensure_ascii=False, indent=2))
    layers = sum(len(c["layers"]) for c in scene["comps"])
    print(f"{args.out.name}: {len(scene['comps'])} comps, {layers} layers, {len(scene['controls'])} controls", file=sys.stderr)


if __name__ == "__main__":
    main()
