"""One ad edited by hand on the timeline (the Editor screen): its segments and its pictures, read and written
without Claude.

The segments live in mixes.json, in source time. The pictures are beats in source time too: the product's
beats_<slug>_src.json (Claude's plan) until the user touches them, then the mix's own beats_<mid>.json, which
mixes.json names in `beats_file` and batch.py build reads instead (map_beats -> place -> remix_broll, as before).
Source time is what keeps a picture on its word when a segment is trimmed. The UI works in the ad's own time and
derives it with the same frame-snapped offsets as map_beats.py, so what the editor shows is what the build maps.
"""
import hashlib
import sys
import time
from pathlib import Path

from . import assetlib, config, store
from .store import B, NotFound, jdump, jload

if str(config.SCRIPTS) not in sys.path:
    sys.path.insert(0, str(config.SCRIPTS))
import map_beats as MB  # noqa: E402  (the skill's map_beats.py: stdlib only)

IN_PAD, OUT_PAD = MB.IN_PAD, MB.OUT_PAD          # a picture sits this far inside its segment / before its end
MIN_LEN = 0.5                                    # the shortest picture the editor keeps
BOX, BOTTOM = 380, 1260                          # asset_lib.py: a remix picture's largest side and bottom edge
SIDE_CX = {"C": 540, "L": 330, "R": 750}         # asset_lib.py SIDE_CX
EDGE = 24                                        # asset_lib.py EDGE
BEAT_KEYS = ("lib", "side", "in", "out", "keys", "breathe", "shake", "bottom", "size", "x", "mirror")


def mix(slug, mid):
    d, P, M = store.product(slug)
    if mid not in M:
        raise NotFound(mid)
    return d, P, M


def locate(slug, id_):
    """The ad behind an id: a mix of mixes.json, or, before it is built, a proposal of proposals.json (the Ideas
    screen) seen the way batch.py would see it. (d, P, M, kind, m); a proposal with pictures set by hand already
    names its own beats file, which commit_proposals carries into mixes.json."""
    d, P, M = store.product(slug)
    if id_ in M:
        return d, P, M, "mix", M[id_]
    ad = next((a for a in store.proposals(d)["ads"] if a.get("id") == id_), None)
    if not ad:
        raise NotFound(id_)
    m = {**store.mix_of(ad), "angle": ad.get("angle", "")}
    if (d / f"beats_{id_}.json").exists():
        m["beats_file"] = f"beats_{id_}.json"
    return d, P, M, "proposal", m


def segments(m):
    """[{src, a0, a1, off}] with map_beats' frame-snapped offsets, and the ad's length."""
    return MB.timeline({"segments": m["segs"]})


def carrying(m):
    """The segment indices whose pictures the build keeps: the body (in order), then a lifted hook."""
    out = list(m.get("body") or [])
    if m.get("hook_beats") and 0 not in out:
        out.append(0)
    return out


def inside(b, s):
    return b.get("src") == s["src"] and float(b["in"]) >= s["a0"] + IN_PAD - 1e-6 and float(b["out"]) <= s["a1"] - OUT_PAD + 1e-6


def beats_of(d, P, m):
    """The mix's pictures as the build would map them: each beat of its beats file that sits inside a carrying
    segment, with that segment's index. Source time, sorted in playing order."""
    src, _ = B.load_beats(d, P, m)
    segs, _ = segments(m)
    order = carrying(m)
    out = []
    for b in src.get("beats", []):
        if not isinstance(b, dict) or not b.get("lib") or b.get("kind", "asset") != "asset":
            continue
        k = next((i for i in order if inside(b, segs[i])), None)
        if k is None:
            continue
        out.append({**{key: b.get(key) for key in BEAT_KEYS}, "keys": list(b.get("keys") or []),
                    "breathe": list(b.get("breathe") or []), "shake": list(b.get("shake") or []),
                    "side": b.get("side") or "C", "mirror": bool(b.get("mirror")), "seg": k, "src": segs[k]["src"]})
    out.sort(key=lambda b: (segs[b["seg"]]["off"] - segs[b["seg"]]["a0"] + b["in"]))
    return out


# ------------------------------------------------------------------ the pictures, prepared for the preview

def prepared(entry, lib):
    """The picture as asset_lib.py place shows it (trimmed to its subject, <= 900 px), kept under DATA/thumbs/pics.
    Returns (path, w, h), or None when the picture cannot be shown."""
    f = assetlib.file_of(lib, entry)
    if not f.is_file() or assetlib.unusable(entry):
        return None
    key = hashlib.sha1(f"{f.resolve()}|{f.stat().st_mtime_ns}".encode("utf-8")).hexdigest()[:24]
    out = config.DATA / "thumbs" / "pics" / f"{key}.png"
    try:
        from PIL import Image
        if not out.exists():
            import numpy as np
            out.parent.mkdir(parents=True, exist_ok=True)
            im = Image.open(f).convert("RGBA")
            a = np.asarray(im)[..., 3]
            ys, xs = np.nonzero(a > 12)
            if not len(xs):
                return None
            pad = 6
            im = im.crop((max(0, xs.min() - pad), max(0, ys.min() - pad),
                          min(im.width, xs.max() + pad + 1), min(im.height, ys.max() + pad + 1)))
            s = 900 / max(im.size)
            if s < 1:
                im = im.convert("RGBa").resize((round(im.width * s), round(im.height * s)), Image.LANCZOS).convert("RGBA")
            tmp = out.with_suffix(".tmp.png")
            im.save(tmp, optimize=True)
            tmp.replace(out)
        with Image.open(out) as im:
            w, h = im.size
        return out, w, h
    except Exception:
        return None


def picture_file(slug, pid):
    d, P, _ = store.product(slug)
    lib = assetlib.product_lib(d, P)
    e = assetlib.entries(lib).get(pid)
    if not e:
        raise NotFound(pid)
    got = prepared(e, lib)
    if not got:
        raise NotFound(f"{pid}: the picture cannot be shown")
    return got[0]


def pictures(slug, d, P):
    lib = assetlib.product_lib(d, P)
    out = []
    for e in assetlib.assets(lib):
        if e.get("missing"):
            continue
        got = prepared(e, lib)
        out.append({"id": e["id"], "file": e.get("file"), "url": f"/media/{slug}/pic/{e['id']}",
                    "w0": got[1] if got else None, "h0": got[2] if got else None,
                    "problem": assetlib.unusable(e) or ("" if got else "the picture could not be read"),
                    "tagged": assetlib.tagged(e), "motion": e.get("motion") or "", "keywords": e.get("keywords") or {}})
    return out


# ------------------------------------------------------------------ what the editor loads

def source(d, P, k):
    """One source for the editor: its words, the places to cut (silences, the editor's cuts), its voice curve
    and the analysis lines (the clips bin)."""
    scan = jload(d / "work" / f"scan_{k}.json") or {}
    prep = (jload(d / "work" / "prepare.json", {}) or {}).get(k) or {}
    curves = jload(d / "work" / f"curves_{k}.json") or {}
    ana = ((jload(d / "analysis.json") or {}).get("sources") or {}).get(k) or {}
    rms = curves.get("rms_db") or []
    return {"key": k, "label": P["sources"][k].get("label") or k.upper(),
            "duration": scan.get("duration") or prep.get("duration"), "copy": B.copy_path(d, P, k).exists(),
            "words": jload(d / "work" / f"{k}_words.json", []) or [],
            "silences": [[s["a"], s["b"]] for s in scan.get("silences", [])],
            "cuts": [c["t"] for c in scan.get("cuts", [])],
            "rms": {"hop": curves.get("rms_hop") or 0.02, "db": [round(x) for x in rms]} if rms else None,
            "lines": ana.get("lines") or [], "hook_end": ana.get("hook_end"), "body_start": ana.get("body_start"),
            "cta_start": ana.get("cta_start"), "busy": ana.get("busy") or []}


def payload(slug, mid):
    d, P, M, kind, m = locate(slug, mid)
    segs, dur = segments(m)
    st = B.mix_state(d, P, M, mid) if kind == "mix" else {"ad": False, "ad_path": None, "raw": False, "locked": False}
    proj = config.HF / mid
    build = jload(proj / ".work" / "build.json") or {}
    report = jload(proj / ".work" / "final_report.json") or {}
    return {"id": mid, "kind": kind, "name": m.get("name") or mid, "file_name": m.get("file_name"), "dur": dur,
            "segs": [{k: s.get(k) for k in ("src", "a0", "a1", "v0", "v1", "text")} for s in m["segs"]],
            "offsets": [s["off"] for s in segs],
            "body": list(m.get("body") or []), "cta": m.get("cta"), "hook_beats": bool(m.get("hook_beats")),
            "beats": beats_of(d, P, m), "own_beats": bool(m.get("beats_file")),
            "plan_file": B.beats_path(d, P, {k: v for k, v in m.items() if k != "beats_file"}).name,
            "edited_at": m.get("edited_at"),
            "sources": {k: source(d, P, k) for k in store.source_keys(P)},
            "pictures": pictures(slug, d, P),
            "layout": {"box": BOX, "bottom": P.get("asset_bottom") or BOTTOM, "side_cx": SIDE_CX, "edge": EDGE},
            "state": {"built": (proj / "index.html").exists(), "ad": st["ad"], "ad_path": st["ad_path"], "raw": st["raw"],
                      "locked": st["locked"], "built_at": build.get("built_at"), "rendered_at": report.get("finished_at"),
                      "warnings": list(build.get("place_warnings") or [])}}


# ------------------------------------------------------------------ the ad as one document (project.json, studio_edit.py)

def document(slug, id_):
    """The ad in its own time: clips (with what he says in them), pictures, sections, the pictures it may use.
    What `studio_edit.py show` prints and what <project>/project.json holds once the ad is built."""
    from . import edit_ops as E
    p = payload(slug, id_)
    doc = E.from_save(p)
    lay = E.layout(doc)
    words = {k: [w for seg in s["words"] for w in seg.get("words", [])] for k, s in p["sources"].items()}
    clips = []
    for it in lay["items"]:
        c = doc["clips"][it["i"]]
        ws = [w["w"] for w in words.get(c["src"], []) if w["e"] > it["a0"] and w["s"] < it["a1"]]
        clips.append({"n": it["i"] + 1, "role": c["role"], "src": c["src"], "label": p["sources"].get(c["src"], {}).get("label", c["src"]),
                      "start": round(it["off"], 3), "end": round(it["off"] + it["len"], 3), "len": round(it["len"], 3),
                      "a0": c["a0"], "a1": c["a1"], "v0": c.get("v0"), "v1": c.get("v1"), "pictures": c["pictures"],
                      "carrying": it["carrying"], "text": " ".join(ws)})
    pics = []
    for n, j in enumerate(E.ordered(doc), 1):
        q = doc["pictures"][j]
        it = lay["items"][q["clip"]]
        ad = lambda t, it=it: round(E.to_ad(it, t), 3)
        pics.append({"n": n, "lib": q["lib"], "clip": q["clip"] + 1, "start": ad(q["in"]), "end": ad(q["out"]),
                     "in": q["in"], "out": q["out"], "side": q["side"], "pop": [ad(t) for t in q["keys"]],
                     "swell": [ad(t) for t in q["breathe"]], "shudder": [ad(t) for t in q["shake"]],
                     "bottom": q.get("bottom"), "size": q.get("size"), "x": q.get("x"), "mirror": bool(q.get("mirror"))})
    used = {c["src"] for c in doc["clips"]}
    return {"version": 1, "id": id_, "kind": p["kind"], "name": p["name"], "file_name": p["file_name"],
            "fps": 30, "width": 1080, "height": 1920, "dur": round(lay["dur"], 3),
            "sections": {"t_body": round(lay["t_body"], 4), "t_cta": round(lay["t_cta"], 4) if lay["t_cta"] is not None else None,
                         "jumps": [round(j, 4) for j in lay["jumps"]]},
            "sources": {k: {"label": s["label"], "duration": s["duration"]} for k, s in p["sources"].items() if k in used},
            "clips": clips, "pictures": pics, "captions": [],
            "library": [{"id": x["id"], "motion": x["motion"], "problem": x["problem"]} for x in p["pictures"]],
            "own_pictures": p["own_beats"], "plan_file": p["plan_file"], "layout": p["layout"], "state": p["state"]}


def write_document(slug, id_):
    """<project>/project.json, for a built ad (an idea has no folder yet)."""
    proj = config.HF / id_
    if proj.is_dir():
        jdump(proj / "project.json", document(slug, id_))


def edit(slug, id_, commands):
    """Edit commands (edit_ops.apply) on an ad or an idea, saved with the editor's rules. A bad command changes
    nothing. Returns the log lines and the new document."""
    from . import edit_ops as E
    if not isinstance(commands, list) or not commands:
        raise ValueError("send a list of commands")
    p = payload(slug, id_)
    doc = E.from_save(p)
    src_dur = {k: s["duration"] for k, s in p["sources"].items()}
    motion = {x["id"]: x["motion"] for x in p["pictures"]}
    doc, log = E.apply(doc, commands, src_dur, motion)
    save(slug, id_, E.to_save(doc))
    return {"log": log, "document": document(slug, id_)}


# ------------------------------------------------------------------ what the editor saves

def _num(x, what, allow_none=False):
    if x is None and allow_none:
        return None
    try:
        v = float(x)
    except (TypeError, ValueError):
        raise ValueError(f"{what} is not a number")
    if v != v or v < 0:
        raise ValueError(f"{what} must be a positive number")
    return round(v, 4)


def _times(xs, what):
    return sorted(_num(x, what) for x in (xs or []))


def check_segments(d, P, mid, segs, body, cta, hook_beats):
    """The mix as batch.py checks it, plus the rules the Ideas screen keeps: the hook first, the CTA last and
    alone, every segment inside its source."""
    if len(segs) < 2:
        raise ValueError("an ad needs at least two clips (a hook and a body)")
    if not body:
        raise ValueError("at least one body clip has to carry the pictures")
    if cta is not None and cta != len(segs) - 1:
        raise ValueError("the CTA is the last clip")
    m = {"segs": segs, "body": body, "cta": cta, "hook_beats": hook_beats}
    _, err = store.skill(B.check_mix, mid, m, P)
    if err:
        raise ValueError(err)
    for i, s in enumerate(segs):
        dur = (jload(d / "work" / f"scan_{s['src']}.json") or {}).get("duration") \
            or ((jload(d / "work" / "prepare.json", {}) or {}).get(s["src"]) or {}).get("duration")
        if dur and s["a1"] > dur + 0.04:
            raise ValueError(f"clip {i + 1} ends at {s['a1']} s but {s['src']} is {dur} s long")
        if s["a1"] - s["a0"] < 1 / 30 - 1e-6:
            raise ValueError(f"clip {i + 1} is shorter than a frame")


def check_beats(segs, body, hook_beats, beats):
    """Every picture inside a carrying clip, 0.20 s in and 0.25 s before its end (what map_beats keeps), long
    enough, and not two at once (the skill shows one picture at a time)."""
    okay = set(body) | ({0} if hook_beats else set())
    out = []
    for b in beats:
        try:
            k = int(b["seg"])
            s = segs[k]
        except (KeyError, TypeError, ValueError, IndexError):
            raise ValueError("a picture points at a clip that does not exist")
        if k not in okay:
            raise ValueError(f"clip {k + 1} carries no pictures (a hook keeps them only when it is lifted from a body; "
                             "the CTA only when body and CTA are one take)")
        lib = str(b.get("lib") or "").strip()
        if not lib:
            raise ValueError("a picture has no library id")
        t_in, t_out = _num(b.get("in"), "a picture's start"), _num(b.get("out"), "a picture's end")
        lo, hi = s["a0"] + IN_PAD, s["a1"] - OUT_PAD
        if t_in < lo - 0.011 or t_out > hi + 0.011:
            raise ValueError(f"the picture {lib} at {t_in} s sticks out of clip {k + 1} ({lo:.2f}-{hi:.2f} s in {s['src']})")
        t_in, t_out = max(t_in, lo), min(t_out, hi)
        if t_out - t_in < MIN_LEN - 1e-6:
            raise ValueError(f"the picture {lib} at {t_in} s is shorter than {MIN_LEN} s")
        side = b.get("side") or "C"
        if side not in SIDE_CX:
            raise ValueError(f"side {side!r} is not C, L or R")
        nb = {"src": s["src"], "kind": "asset", "lib": lib, "side": side, "in": round(t_in, 3), "out": round(t_out, 3)}
        for key in ("keys", "breathe", "shake"):
            ts = [t for t in _times(b.get(key), f"a {key} time") if t_in - 0.01 <= t <= t_out + 0.01]
            if ts:
                nb[key] = [round(t, 3) for t in ts]
        for key, lo_v, hi_v in (("bottom", 600, 1900), ("size", 80, 900), ("x", -200, 1080)):
            v = _num(b.get(key), f"a picture's {key}", allow_none=True)
            if v is not None:
                if not lo_v <= v <= hi_v:
                    raise ValueError(f"a picture's {key} must be between {lo_v} and {hi_v} px")
                nb[key] = int(round(v))
        if b.get("mirror"):
            nb["mirror"] = True
        out.append((k, nb))
    # one at a time, per segment, in the ad's own order
    out.sort(key=lambda kb: (kb[0], kb[1]["in"]))
    last = {}
    for k, nb in out:
        prev = last.get(k)
        if prev and nb["in"] < prev["out"] - 1e-6:
            raise ValueError(f"two pictures overlap in clip {k + 1}: {prev['lib']} until {prev['out']} s and "
                             f"{nb['lib']} from {nb['in']} s (one picture at a time)")
        last[k] = nb
    return out


def canon(seg, b):
    """One picture as a comparable tuple: the editor's pictures against what the plan maps into the same clips."""
    def px(v):
        return None if v is None else int(round(float(v)))
    return (int(seg), str(b.get("lib")), b.get("side") or "C", round(float(b["in"]), 3), round(float(b["out"]), 3),
            tuple(round(float(t), 3) for t in sorted(b.get("keys") or [])),
            tuple(round(float(t), 3) for t in sorted(b.get("breathe") or [])),
            tuple(round(float(t), 3) for t in sorted(b.get("shake") or [])),
            px(b.get("bottom")), px(b.get("size")), px(b.get("x")), bool(b.get("mirror")))


def save(slug, mid, body):
    """The editor's state -> the segments (mixes.json for a mix, proposals.json for an idea) and beats_<mid>.json
    (the pictures, source time)."""
    d, P, M, kind, m = locate(slug, mid)
    segs = []
    for i, s in enumerate(body.get("segs") or []):
        src = str(s.get("src") or "")
        if src not in P["sources"]:
            raise ValueError(f"clip {i + 1} uses an unknown source {src!r}")
        a0, a1 = _num(s.get("a0"), f"the start of clip {i + 1}"), _num(s.get("a1"), f"the end of clip {i + 1}")
        v0, v1 = _num(s.get("v0"), "a picture hold", True), _num(s.get("v1"), "a picture hold", True)
        segs.append({"src": src, "a0": a0, "a1": a1, "v0": v0, "v1": v1})
    try:
        bidx = sorted({int(i) for i in (body.get("body") or [])})
        cta = int(body["cta"]) if body.get("cta") is not None else None
    except (TypeError, ValueError):
        raise ValueError("body / cta must be clip indices")
    hook_beats = bool(body.get("hook_beats"))
    check_segments(d, P, mid, segs, bidx, cta, hook_beats)
    pairs = check_beats(segs, bidx, hook_beats, body.get("beats") or [])
    beats = [nb for _, nb in pairs]
    for s in segs:
        s["text"] = B.seg_text(d, s["src"], s["a0"], s["a1"])
    # The pictures follow the plan until the user changes one: when what the editor sends is exactly what the
    # plan maps into these clips, the ad keeps reading the plan (so Claude's later planning still reaches an idea
    # that was only cut). Otherwise the ad gets a beats file of its own, in source time, with the pictures as
    # shown and a pop on each one's entry (prompts/graphics.md: at most 3 per clip, never on a key word; the
    # plan's pops belonged to where its pictures were).
    plan = {k: v for k, v in m.items() if k != "beats_file"}
    plan.update(segs=segs, body=bidx, cta=cta, hook_beats=hook_beats)
    same = sorted(canon(b["seg"], b) for b in beats_of(d, P, plan)) == sorted(canon(k, nb) for k, nb in pairs)
    name = f"beats_{mid}.json"
    if same:
        if (d / name).exists():
            (d / name).unlink()
    else:
        sfx, per_clip = [], {}
        for k, nb in pairs:
            n = per_clip.get(k, 0)
            if n < 3:
                sfx.append({"src": nb["src"], "file": "pop.mp3", "t": nb["in"], "vol": 0.13})
                per_clip[k] = n + 1
        jdump(d / name, {"_note": f"{mid}: pictures set by hand on the timeline (source time, like "
                                  f"beats_{P['slug']}_src.json). batch.py build reads this file for this ad.",
                         "beats": beats, "sfx": sfx})
    if kind == "proposal":
        # the idea keeps its clips in proposals.json (as the Ideas screen's segment editor does); its beats file,
        # when it has one, waits beside it and comes along when the idea is built (commit_proposals)
        store.patch_proposal(slug, mid, {"segs": [{**s, "note": ""} for s in segs], "body": bidx, "cta": cta,
                                         "hook_beats": hook_beats})
        return payload(slug, mid)
    with store._lock:
        d, P, M = mix(slug, mid)
        M[mid].update(segs=segs, body=bidx, cta=cta, hook_beats=hook_beats,
                      edited_at=time.strftime("%Y-%m-%dT%H:%M:%S"))
        if same:
            M[mid].pop("beats_file", None)
        else:
            M[mid]["beats_file"] = name
        jdump(d / "mixes.json", M)
    write_document(slug, mid)
    return payload(slug, mid)


def reset_pictures(slug, mid):
    """Back to the plan: the ad reads the product's beats file again; its own file goes."""
    d, P, M, kind, m = locate(slug, mid)
    own = m.get("beats_file")
    if kind == "mix":
        with store._lock:
            d, P, M = mix(slug, mid)
            own = M[mid].pop("beats_file", None)
            jdump(d / "mixes.json", M)
    if own and Path(own).name == own and (d / own).exists():
        (d / own).unlink()
    return payload(slug, mid)
