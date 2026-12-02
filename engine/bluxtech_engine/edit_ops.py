"""Edit operations on an ad's document: the same moves the timeline editor makes (desktop/src/edit/model.ts), for
the engine's edit endpoint and the skill's studio_edit.py, so Claude and the user change an ad through one set of
rules. Pure functions on the document; nothing here touches disk.

The document:
    {"clips":    [{"src", "a0", "a1", "v0", "v1", "role": hook|body|cta, "pictures": bool}],   source time, in order
     "pictures": [{"lib", "side", "in", "out", "keys", "breathe", "shake", "bottom", "size", "x", "mirror",
                   "clip": index}]}                                                            source time of its clip
Clips are numbered 1.. in a command; pictures 1.. in the ad's own order (what `show` prints).
"""
import math

FPS = 30
F = 1 / FPS
IN_PAD, OUT_PAD = 0.20, 0.25            # map_beats.py: a picture sits this far inside its clip / before its end
MIN_PIC, PIC_LEN = 0.5, 2.5
ROLES = ("hook", "body", "cta")
SIDES = ("C", "L", "R")
PIC_FIELDS = ("lib", "side", "in", "out", "keys", "breathe", "shake", "bottom", "size", "x", "mirror")


def snap_f(t):
    return round(round(float(t) * FPS) / FPS, 4)


def r3(t):
    return round(float(t), 3)


def clamp(x, lo, hi):
    return min(hi, max(lo, x))


# ------------------------------------------------------------------ the engine's save shape <-> the document

def from_save(save):
    segs = save.get("segs") or []
    n = len(segs)
    body = sorted({int(i) for i in (save.get("body") or [])})
    cta = save.get("cta")
    first_body = max(1, min(body)) if body else min(1, max(0, n - 1))
    cta_idx = cta if (cta is not None and int(cta) == n - 1 and int(cta) >= first_body) else None
    clips = []
    for i, s in enumerate(segs):
        role = "hook" if i < first_body else "cta" if i == cta_idx else "body"
        pics = (i == 0 and bool(save.get("hook_beats"))) if role == "hook" else (i in body)
        clips.append({"src": s["src"], "a0": float(s["a0"]), "a1": float(s["a1"]), "v0": s.get("v0"), "v1": s.get("v1"),
                      "role": role, "pictures": pics})
    pictures = []
    for b in save.get("beats") or []:
        k = int(b.get("seg", -1))
        if not 0 <= k < n:
            continue
        pictures.append({"lib": b["lib"], "side": b.get("side") or "C", "in": float(b["in"]), "out": float(b["out"]),
                         "keys": [float(t) for t in (b.get("keys") or [])], "breathe": [float(t) for t in (b.get("breathe") or [])],
                         "shake": [float(t) for t in (b.get("shake") or [])], "bottom": b.get("bottom"), "size": b.get("size"),
                         "x": b.get("x"), "mirror": bool(b.get("mirror")), "clip": k})
    return {"clips": clips, "pictures": pictures}


def to_save(doc):
    clips = doc["clips"]
    n = len(clips)
    cta = next((i for i, c in enumerate(clips) if c["role"] == "cta"), None)
    return {"segs": [{"src": c["src"], "a0": round(c["a0"], 4), "a1": round(c["a1"], 4), "v0": c.get("v0"), "v1": c.get("v1")} for c in clips],
            "body": [i for i, c in enumerate(clips) if c["role"] != "hook" and c["pictures"]],
            "cta": cta,
            "hook_beats": bool(clips and clips[0]["role"] == "hook" and clips[0]["pictures"]),
            "beats": [{"lib": p["lib"], "side": p["side"], "seg": p["clip"], "in": r3(p["in"]), "out": r3(p["out"]),
                       "keys": [r3(t) for t in p["keys"]], "breathe": [r3(t) for t in p["breathe"]], "shake": [r3(t) for t in p["shake"]],
                       "bottom": p.get("bottom"), "size": p.get("size"), "x": p.get("x"), "mirror": bool(p.get("mirror"))}
                      for p in doc["pictures"] if 0 <= p["clip"] < n]}


# ------------------------------------------------------------------ layout: the ad's own time

def carries(doc, i):
    c = doc["clips"][i]
    return (i == 0 and c["pictures"]) if c["role"] == "hook" else c["pictures"]


def layout(doc):
    items, t = [], 0.0
    clips = doc["clips"]
    for i, c in enumerate(clips):
        a0, a1 = snap_f(c["a0"]), snap_f(c["a1"])
        ln = max(0.0, a1 - a0)
        items.append({"i": i, "off": t, "a0": a0, "a1": a1, "len": ln, "carrying": carries(doc, i)})
        t += ln
    first_body = next((i for i, c in enumerate(clips) if c["role"] != "hook"), -1)
    last = len(clips) - 1
    cta_idx = last if last >= 0 and clips[last]["role"] == "cta" else None
    return {"items": items, "dur": t,
            "t_body": items[first_body]["off"] if first_body >= 0 else t,
            "t_cta": items[cta_idx]["off"] if cta_idx is not None else None,
            "jumps": [it["off"] for it in items if it["i"] > 0 and it["i"] != first_body and it["i"] != cta_idx]}


def index_at(lay, r):
    for it in lay["items"]:
        if r < it["off"] + it["len"]:
            return it["i"]
    return len(lay["items"]) - 1


def to_ad(it, s):
    return it["off"] + (s - it["a0"])


def to_src(it, r):
    return it["a0"] + (r - it["off"])


def pic_range(it):
    return it["a0"] + IN_PAD, it["a1"] - OUT_PAD


def ordered(doc):
    """The pictures' internal indices in the ad's own order (how `show` numbers them)."""
    lay = layout(doc)
    items = lay["items"]
    keyed = []
    for j, p in enumerate(doc["pictures"]):
        if 0 <= p["clip"] < len(items):
            keyed.append((to_ad(items[p["clip"]], p["in"]), j))
    return [j for _, j in sorted(keyed)]


# ------------------------------------------------------------------ housekeeping after a clip changed

def normalize(doc):
    """Every picture inside its clip's range (shifted, then shortened), gone when its clip is gone or the room is
    shorter than MIN_PIC; key moments that fell outside go too."""
    lay = layout(doc)
    items = lay["items"]
    out = []
    for p in doc["pictures"]:
        if not 0 <= p["clip"] < len(items):
            continue
        lo, hi = pic_range(items[p["clip"]])
        if hi - lo < MIN_PIC:
            continue
        ln = min(p["out"] - p["in"], hi - lo)
        tin = clamp(p["in"], lo, hi - ln)
        tout = tin + ln
        if tout - tin < MIN_PIC - 1e-6:
            continue
        inside = lambda k: tin - 1e-6 <= k <= tout + 1e-6
        out.append({**p, "in": r3(tin), "out": r3(tout), "keys": [k for k in p["keys"] if inside(k)],
                    "breathe": [k for k in p["breathe"] if inside(k)], "shake": [k for k in p["shake"] if inside(k)]})
    return {**doc, "pictures": out}


def fix_hooks(doc):
    """Only the first clip may carry pictures as a hook (map_beats' hook pass is segment 0)."""
    return {**doc, "clips": [{**c, "pictures": False} if c["role"] == "hook" and i > 0 and c["pictures"] else c
                             for i, c in enumerate(doc["clips"])]}


def _reindex(doc, mapping):
    """Pictures follow their clip to its new index; a clip with no new index takes its pictures with it."""
    return {**doc, "pictures": [{**p, "clip": mapping[p["clip"]]} for p in doc["pictures"] if p["clip"] in mapping]}


# ------------------------------------------------------------------ clips

def trim_clip(doc, i, edge, t, src_dur=None):
    c = doc["clips"][i]
    if edge == "a0":
        a0 = clamp(snap_f(t), 0.0, snap_f(c["a1"]) - F)
        nc = {**c, "a0": a0, "v0": None if c.get("v0") is not None and c["v0"] < a0 else c.get("v0")}
    else:
        hi = snap_f(src_dur) if src_dur else math.inf
        a1 = clamp(snap_f(t), snap_f(c["a0"]) + F, hi)
        nc = {**c, "a1": a1, "v1": None if c.get("v1") is not None and c["v1"] > a1 else c.get("v1")}
    clips = list(doc["clips"])
    clips[i] = nc
    return normalize({**doc, "clips": clips})


def patch_clip(doc, i, fields):
    clips = list(doc["clips"])
    clips[i] = {**clips[i], **fields}
    return normalize(fix_hooks({**doc, "clips": clips}))


def move_clip(doc, i, to):
    """Among the clips of its role (hooks stay first, the CTA last)."""
    clips = list(doc["clips"])
    role = clips[i]["role"]
    g0 = next(k for k, c in enumerate(clips) if c["role"] == role)
    g1 = g0
    while g1 + 1 < len(clips) and clips[g1 + 1]["role"] == role:
        g1 += 1
    to = clamp(to, g0, g1)
    if to == i:
        return doc
    order = list(range(len(clips)))
    order.insert(to, order.pop(i))
    mapping = {old: new for new, old in enumerate(order)}
    return fix_hooks(_reindex({**doc, "clips": [clips[k] for k in order]}, mapping))


def set_role(doc, i, role):
    """The clip moves to its role's place (hooks first, body, the CTA last; an earlier CTA becomes body)."""
    clips = list(doc["clips"])
    if clips[i]["role"] == role:
        return doc
    moving = {**clips[i], "role": role, "pictures": role == "body"}
    rest = [(k, c) for k, c in enumerate(clips) if k != i]
    if role == "cta":
        rest = [(k, {**c, "role": "body", "pictures": True} if c["role"] == "cta" else c) for k, c in rest]
        rest.append((i, moving))
    elif role == "hook":
        at = next((n for n, (_, c) in enumerate(rest) if c["role"] != "hook"), len(rest))
        rest.insert(at, (i, moving))
    else:
        at = next((n for n, (_, c) in enumerate(rest) if c["role"] == "cta"), len(rest))
        rest.insert(at, (i, moving))
    mapping = {old: new for new, (old, _) in enumerate(rest)}
    return normalize(fix_hooks(_reindex({**doc, "clips": [c for _, c in rest]}, mapping)))


def split_at(doc, r):
    """Cut the clip under the ad's time r in two. The CTA's first half becomes body; a hook's second half carries
    nothing. Pictures stay with the half that holds their start. None when there is nothing to cut."""
    lay = layout(doc)
    if not lay["items"]:
        return None
    i = index_at(lay, r)
    it = lay["items"][i]
    ts = snap_f(to_src(it, r))
    if ts - it["a0"] < F - 1e-6 or it["a1"] - ts < F - 1e-6:
        return None
    c = doc["clips"][i]
    a = {**c, "a1": ts, "v1": c.get("v1") if c.get("v1") is not None and c["v1"] <= ts else None,
         "role": "body" if c["role"] == "cta" else c["role"], "pictures": False if c["role"] == "cta" else c["pictures"]}
    b = {**c, "a0": ts, "v0": c.get("v0") if c.get("v0") is not None and c["v0"] >= ts else None,
         "pictures": False if c["role"] == "hook" else c["pictures"]}
    clips = doc["clips"][:i] + [a, b] + doc["clips"][i + 1:]
    pictures = []
    for p in doc["pictures"]:
        if p["clip"] < i:
            pictures.append(p)
        elif p["clip"] == i:
            pictures.append({**p, "clip": i + 1 if p["in"] >= ts else i})
        else:
            pictures.append({**p, "clip": p["clip"] + 1})
    return normalize({"clips": clips, "pictures": pictures})


def cut_out(doc, a, b):
    """Take the stretch a..b of the ad out: clips inside it go, clips it crosses are trimmed, a clip it sits in is
    cut in two; the pictures keep their clips or go with the stretch. None when nothing would change."""
    lay = layout(doc)
    a = max(0.0, a)
    b = min(lay["dur"], b)
    if b - a < F - 1e-6:
        return None
    clips, pictures = [], []
    cut = {}                                   # old index -> (sa, sb, head new index | None, tail new index | None)
    keep = {}                                  # old index -> new index, for untouched clips
    for it in lay["items"]:
        i = it["i"]
        c = doc["clips"][i]
        end = it["off"] + it["len"]
        if b <= it["off"] + 1e-6 or a >= end - 1e-6:
            keep[i] = len(clips)
            clips.append(c)
            continue
        sa = snap_f(to_src(it, max(a, it["off"])))
        sb = snap_f(to_src(it, min(b, end)))
        head = sa - it["a0"] >= F - 1e-6
        tail = it["a1"] - sb >= F - 1e-6
        hi = ti = None
        if head:
            hi = len(clips)
            clips.append({**c, "a1": sa, "v1": c.get("v1") if c.get("v1") is not None and c["v1"] <= sa else None,
                          "role": "body" if (tail and c["role"] == "cta") else c["role"],
                          "pictures": False if (tail and c["role"] == "cta") else c["pictures"]})
        if tail:
            ti = len(clips)
            clips.append({**c, "a0": sb, "v0": c.get("v0") if c.get("v0") is not None and c["v0"] >= sb else None,
                          "pictures": False if (head and c["role"] == "hook") else c["pictures"]})
        cut[i] = (sa, sb, hi, ti)
    for p in doc["pictures"]:
        if p["clip"] in keep:
            pictures.append({**p, "clip": keep[p["clip"]]})
        elif p["clip"] in cut:
            sa, sb, hi, ti = cut[p["clip"]]
            if p["in"] < sa and hi is not None:
                pictures.append({**p, "clip": hi})
            elif p["in"] >= sb and ti is not None:
                pictures.append({**p, "clip": ti})
    if clips and clips[0]["role"] != "hook":
        clips[0] = {**clips[0], "role": "hook", "pictures": False}
    return normalize(fix_hooks({"clips": clips, "pictures": pictures}))


def delete_clip(doc, i):
    clips = [c for k, c in enumerate(doc["clips"]) if k != i]
    if clips and clips[0]["role"] != "hook":
        clips[0] = {**clips[0], "role": "hook", "pictures": False}
    mapping = {k: (k if k < i else k - 1) for k in range(len(doc["clips"])) if k != i}
    return normalize(fix_hooks(_reindex({**doc, "clips": clips}, mapping)))


def add_clip(doc, src, a0, a1, role="body", v0=None, v1=None):
    """Hooks join the hooks, a body clip goes before the CTA, a CTA goes last. Returns (doc, new index)."""
    c = {"src": src, "a0": snap_f(a0), "a1": snap_f(a1), "v0": v0, "v1": v1, "role": role, "pictures": role == "body"}
    clips = [(k, x) for k, x in enumerate(doc["clips"])]
    if role == "cta":
        clips = [(k, {**x, "role": "body", "pictures": True} if x["role"] == "cta" else x) for k, x in clips]
        clips.append((None, c))
    elif role == "hook":
        at = next((n for n, (_, x) in enumerate(clips) if x["role"] != "hook"), len(clips))
        clips.insert(at, (None, c))
    else:
        at = next((n for n, (_, x) in enumerate(clips) if x["role"] == "cta"), len(clips))
        clips.insert(at, (None, c))
    mapping = {old: new for new, (old, _) in enumerate(clips) if old is not None}
    new_idx = next(n for n, (old, _) in enumerate(clips) if old is None)
    return fix_hooks(_reindex({**doc, "clips": [x for _, x in clips]}, mapping)), new_idx


# ------------------------------------------------------------------ pictures

def add_picture(doc, r, lib, motion="", length=PIC_LEN, **fields):
    """A picture at the ad's time r (or in the nearest clip that carries pictures), after any picture already
    there. Returns (doc, internal index) or None when no clip carries pictures."""
    lay = layout(doc)
    items = lay["items"]
    if not items:
        return None
    it = items[index_at(lay, r)]
    if not it["carrying"]:
        c = [x for x in items if x["carrying"]]
        if not c:
            return None
        it = min(c, key=lambda x: abs(x["off"] - r))
        r = clamp(r, it["off"] + IN_PAD, it["off"] + it["len"] - OUT_PAD)
    lo, hi = pic_range(it)
    if hi - lo < MIN_PIC:
        return None
    ln = min(length or PIC_LEN, hi - lo)
    want = clamp(to_src(it, r), lo, hi - ln)
    # the free stretches of the clip (one picture at a time): the one under the wanted moment, else the nearest
    others = sorted((p for p in doc["pictures"] if p["clip"] == it["i"]), key=lambda p: p["in"])
    gaps, at = [], lo
    for p in others:
        if p["in"] - at >= MIN_PIC:
            gaps.append((at, p["in"]))
        at = max(at, p["out"])
    if hi - at >= MIN_PIC:
        gaps.append((at, hi))
    if not gaps:
        raise ValueError(f"no room for a picture in clip {it['i'] + 1}: remove or shorten one first")
    gap = next((g for g in gaps if g[0] - 1e-6 <= want <= g[1] + 1e-6), None) \
        or min(gaps, key=lambda g: min(abs(g[0] - want), abs(g[1] - want)))
    ln = min(ln, gap[1] - gap[0])
    tin = clamp(want, gap[0], gap[1] - ln)
    key = r3(tin + 0.3)
    pic = {"lib": lib, "side": fields.get("side") or "C", "in": r3(tin), "out": r3(tin + ln),
           "keys": [] if motion in ("breathe", "shake") else [key], "breathe": [key] if motion == "breathe" else [],
           "shake": [key] if motion == "shake" else [], "bottom": fields.get("bottom"), "size": fields.get("size"),
           "x": fields.get("x"), "mirror": bool(fields.get("mirror")), "clip": it["i"]}
    return {**doc, "pictures": doc["pictures"] + [pic]}, len(doc["pictures"])


def move_picture(doc, j, r_in):
    """Start the picture at the ad's time r_in, same length; it may change clip (its centre decides) but never
    for a clip that carries no pictures."""
    lay = layout(doc)
    items = lay["items"]
    p = doc["pictures"][j]
    src_it = items[p["clip"]]
    ln = p["out"] - p["in"]
    it = items[index_at(lay, r_in + ln / 2)]
    if not it["carrying"] or pic_range(it)[1] - pic_range(it)[0] < ln:
        it = src_it
    lo, hi = pic_range(it)
    tin = clamp(to_src(it, r_in), lo, hi - ln)
    mv = lambda k: r3(k - p["in"] + tin)
    np_ = {**p, "clip": it["i"], "in": r3(tin), "out": r3(tin + ln), "keys": [mv(k) for k in p["keys"]],
           "breathe": [mv(k) for k in p["breathe"]], "shake": [mv(k) for k in p["shake"]]}
    pictures = list(doc["pictures"])
    pictures[j] = np_
    return {**doc, "pictures": pictures}


def trim_picture(doc, j, edge, r):
    lay = layout(doc)
    p = doc["pictures"][j]
    it = lay["items"][p["clip"]]
    lo, hi = pic_range(it)
    ts = to_src(it, r)
    tin = clamp(ts, lo, p["out"] - MIN_PIC) if edge == "in" else p["in"]
    tout = clamp(ts, p["in"] + MIN_PIC, hi) if edge == "out" else p["out"]
    inside = lambda k: tin - 1e-6 <= k <= tout + 1e-6
    pictures = list(doc["pictures"])
    pictures[j] = {**p, "in": r3(tin), "out": r3(tout), "keys": [k for k in p["keys"] if inside(k)],
                   "breathe": [k for k in p["breathe"] if inside(k)], "shake": [k for k in p["shake"] if inside(k)]}
    return {**doc, "pictures": pictures}


def patch_picture(doc, j, fields):
    pictures = list(doc["pictures"])
    pictures[j] = {**pictures[j], **fields}
    return {**doc, "pictures": pictures}


def remove_picture(doc, j):
    return {**doc, "pictures": [p for k, p in enumerate(doc["pictures"]) if k != j]}


# ------------------------------------------------------------------ commands (the edit endpoint, studio_edit.py)

def _num(v, what):
    try:
        x = float(v)
    except (TypeError, ValueError):
        raise ValueError(f"{what} must be a number")
    if x != x:
        raise ValueError(f"{what} must be a number")
    return x


def _clip_index(doc, v):
    try:
        i = int(v) - 1
    except (TypeError, ValueError):
        raise ValueError("clip must be a clip number (1 = the first)")
    if not 0 <= i < len(doc["clips"]):
        raise ValueError(f"there is no clip {v}: the ad has {len(doc['clips'])}")
    return i


def _pic_index(doc, v):
    order = ordered(doc)
    try:
        n = int(v) - 1
    except (TypeError, ValueError):
        raise ValueError("picture must be a picture number (1 = the first, in the ad's order)")
    if not 0 <= n < len(order):
        raise ValueError(f"there is no picture {v}: the ad has {len(order)}")
    return order[n]


def _ad_times(doc, j, times):
    """Key moments given in the ad's time -> source time of the picture's clip."""
    lay = layout(doc)
    it = lay["items"][doc["pictures"][j]["clip"]]
    return sorted(r3(to_src(it, _num(t, "a key moment"))) for t in (times or []))


def apply(doc, commands, src_dur=None, motion_of=None):
    """Run the commands in order. Returns (doc, log lines). A bad command raises ValueError with the reason;
    nothing is applied then (the caller keeps the document it had)."""
    src_dur = src_dur or {}
    motion_of = motion_of or {}
    log = []
    for n, cmd in enumerate(commands, 1):
        if not isinstance(cmd, dict) or not cmd.get("op"):
            raise ValueError(f"command {n}: needs an op")
        op = cmd["op"]
        if op == "trim":
            i = _clip_index(doc, cmd.get("clip"))
            if cmd.get("start") is None and cmd.get("end") is None:
                raise ValueError("trim needs start or end")
            for edge, key in (("a0", "start"), ("a1", "end")):
                if cmd.get(key) is None:
                    continue
                t = _num(cmd[key], key)
                if cmd.get("ad_time"):
                    t = to_src(layout(doc)["items"][i], t)
                doc = trim_clip(doc, i, edge, t, src_dur.get(doc["clips"][i]["src"]))
            c = doc["clips"][i]
            log.append(f"clip {i + 1} is now {c['src']} {c['a0']:.4f}-{c['a1']:.4f} s")
        elif op == "hold":
            i = _clip_index(doc, cmd.get("clip"))
            fields = {}
            for k in ("v0", "v1"):
                if k in cmd:
                    fields[k] = None if cmd[k] is None else snap_f(_num(cmd[k], k))
            doc = patch_clip(doc, i, fields)
            log.append(f"clip {i + 1}: picture from {doc['clips'][i].get('v0')} until {doc['clips'][i].get('v1')}")
        elif op == "split":
            r = _num(cmd.get("at"), "at")
            nd = split_at(doc, r)
            if nd is None:
                raise ValueError(f"nothing to cut at {r} s (on a clip's edge, or an empty ad)")
            doc = nd
            log.append(f"cut at {r:.3f} s: the ad has {len(doc['clips'])} clips")
        elif op == "cut_out":
            a, b = _num(cmd.get("a"), "a"), _num(cmd.get("b"), "b")
            if b <= a:
                raise ValueError("cut_out needs a < b")
            nd = cut_out(doc, a, b)
            if nd is None:
                raise ValueError(f"nothing to cut out between {a} and {b} s")
            doc = nd
            log.append(f"cut out {a:.3f}-{b:.3f} s: the ad is {layout(doc)['dur']:.3f} s with {len(doc['clips'])} clips")
        elif op == "delete_clip":
            i = _clip_index(doc, cmd.get("clip"))
            doc = delete_clip(doc, i)
            log.append(f"clip {i + 1} removed: {len(doc['clips'])} clips left")
        elif op == "move_clip":
            i = _clip_index(doc, cmd.get("clip"))
            to = _clip_index(doc, cmd.get("to"))
            doc = move_clip(doc, i, to)
            log.append(f"clip {i + 1} moved to {to + 1}")
        elif op == "set_role":
            i = _clip_index(doc, cmd.get("clip"))
            role = cmd.get("role")
            if role not in ROLES:
                raise ValueError("role must be hook, body or cta")
            doc = set_role(doc, i, role)
            log.append(f"clip {i + 1} is now the {role}")
        elif op == "set_pictures":
            i = _clip_index(doc, cmd.get("clip"))
            doc = patch_clip(doc, i, {"pictures": bool(cmd.get("on", True))})
            log.append(f"clip {i + 1} {'carries' if doc['clips'][i]['pictures'] else 'carries no'} pictures")
        elif op == "add_clip":
            role = cmd.get("role") or "body"
            if role not in ROLES:
                raise ValueError("role must be hook, body or cta")
            a0, a1 = _num(cmd.get("a0"), "a0"), _num(cmd.get("a1"), "a1")
            if a1 - a0 < F:
                raise ValueError("a clip needs a0 < a1")
            doc, i = add_clip(doc, str(cmd.get("src") or ""), a0, a1, role, cmd.get("v0"), cmd.get("v1"))
            log.append(f"clip {i + 1} added: {doc['clips'][i]['src']} {a0:.3f}-{a1:.3f} s as {role}")
        elif op == "add_picture":
            lib = str(cmd.get("lib") or "").strip()
            if not lib:
                raise ValueError("add_picture needs lib (the picture's id)")
            r = _num(cmd.get("at"), "at")
            fields = {k: cmd[k] for k in ("side", "bottom", "size", "x", "mirror") if k in cmd}
            got = add_picture(doc, r, lib, cmd.get("motion") or motion_of.get(lib, ""), cmd.get("length") or PIC_LEN, **fields)
            if got is None:
                raise ValueError("no clip carries pictures: set_pictures on a body clip first")
            doc, j = got
            n_ = ordered(doc).index(j) + 1
            p = doc["pictures"][j]
            log.append(f"picture {n_} added: {lib} {p['in']:.3f}-{p['out']:.3f} s in clip {p['clip'] + 1}")
        elif op in ("set_picture", "move_picture", "remove_picture"):
            j = _pic_index(doc, cmd.get("picture"))
            n_ = int(cmd.get("picture"))
            if op == "remove_picture":
                doc = remove_picture(doc, j)
                log.append(f"picture {n_} removed")
                continue
            if op == "move_picture":
                doc = move_picture(doc, j, _num(cmd.get("at"), "at"))
            else:
                if cmd.get("start") is not None:
                    doc = trim_picture(doc, j, "in", _num(cmd["start"], "start"))
                if cmd.get("end") is not None:
                    doc = trim_picture(doc, j, "out", _num(cmd["end"], "end"))
                fields = {}
                if cmd.get("lib"):
                    fields["lib"] = str(cmd["lib"])
                if cmd.get("side"):
                    if cmd["side"] not in SIDES:
                        raise ValueError("side must be C, L or R")
                    fields["side"] = cmd["side"]
                    fields["x"] = None
                for k in ("bottom", "size", "x"):
                    if k in cmd:
                        fields[k] = None if cmd[k] is None else int(round(_num(cmd[k], k)))
                if "mirror" in cmd:
                    fields["mirror"] = bool(cmd["mirror"])
                for k, key in (("pop", "keys"), ("swell", "breathe"), ("shudder", "shake")):
                    if k in cmd:
                        fields[key] = _ad_times(doc, j, cmd[k])
                        cur = doc["pictures"][j]
                        it_ = layout(doc)["items"][cur["clip"]]
                        bad = [t for t in fields[key] if t < cur["in"] - 1e-6 or t > cur["out"] + 1e-6]
                        if bad:
                            raise ValueError(f"{k} at {', '.join(f'{to_ad(it_, t):.2f}' for t in bad)} s is outside picture {n_} "
                                             f"({to_ad(it_, cur['in']):.2f}-{to_ad(it_, cur['out']):.2f} s of the ad)")
                doc = patch_picture(doc, j, fields)
            p = doc["pictures"][j]
            it = layout(doc)["items"][p["clip"]]
            log.append(f"picture {n_} is now {p['lib']} {to_ad(it, p['in']):.3f}-{to_ad(it, p['out']):.3f} s of the ad "
                       f"(clip {p['clip'] + 1}, side {p['side']})")
        else:
            raise ValueError(f"unknown op {op!r}")
    return doc, log
