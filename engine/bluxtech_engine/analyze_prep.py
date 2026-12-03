"""The analyze stage's evidence, prepared in Python before the Claude session starts (the stage's `before`).

In the four analyze runs logged in Nov 2026, 64% of the tool calls were Claude making frame strips with
`batch.py frames` and reading them, mostly at points the scan already names (the hook-flash candidates, the CTA, the
caption band), plus inline scripts reading curves_<k>.json around them: each one a turn that re-sends the whole
context. This module makes those strips and numbers first, and analyze_context lists them under each source in the
prompt (the analyze.md template is unchanged):

    <src>/work/look/prepared.json   {"version": 1, "made": ..., "sources": {k: {
        "hook_flashes": [{f0, f1, t0, t1, peak_f, peak_luma, white, range, strip,
                          frames: [[frame, time, luma, diff], ...]      3 frames before the flash to 4 after it
                          before: {words, end}, over, after: {words, start}   the transcript on either side
                          quietest: {t, db}, silence: {a, b, quietest} | null}],   the audio cut's best spot
        "cta": {t, cue, words, silences, cuts, range, every, strip} | null,      from the order line's words
        "captions": {range, every, crop, strip},                                 the caption band, a few lines
        "inputs": {file: [size, mtime_ns]}, "errors": [...]} | {"error": ...}}}

It only reads what the skill's prepare / transcribe / scan steps wrote (scan_<k>.json, curves_<k>.json,
<k>_words.json, prepare.json) and makes the pictures with the skill's own `batch.py frames`: no ffmpeg logic here.
Nothing in it decides a cut: Claude still judges, and makes any other strip it needs. Offline and quick (three
`frames` calls per source, sources in parallel, a source whose inputs did not change is kept); a source that fails
records its error and the others go on; the hook never stops the stage.
"""
import bisect
import re
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import config, store

F = 30                                      # batch.py's frame rate: every source copy is 30 fps
CAPTION_BAND = (0, 1000, 1080, 520)         # x, y, w, h of a 1080x1920 frame: analyze.md's example caption crop
CAPTION_TILES = 6
CTA_BEFORE, CTA_AFTER, CTA_EVERY = 3.0, 1.0, 4      # the CTA strip: from 3 s before the cue to 1 s after, 1 frame in 4
CTA_LOOKBACK = 6.0                                  # silences and editor's cuts listed before the cue
# The order line of these ads as Whisper writes it (matched after norm()): "ما عليك غير تضغط في الزر أسفل الفيديو",
# "للطلب", "طلبية" (and Whisper's "طالبية"), "اضغط على الرابط", the delivery ("التوصيل", "نوصلوهالك", "تلحقك حتى
# لباب الدار"). On the 23 analysed sources of Dec 2026 the CTA start Claude chose fell inside the strip in 22, and
# the two sources without a CTA got no candidate.
CTA_CUES = re.compile(r"ما ?علي(?:ك|كم|ه|كي|كو) ?غير|ضغط|طلب|طالبي|الزر|الرابط|اسفل الفيديو|توصيل|نوصل|يوصل|تلحق|"
                      r"لباب الدار|commande|livraison|cliqu", re.I)
_NORM = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ة": "ه", "ى": "ي", "ـ": None})
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def norm(s):
    """Arabic as the cue patterns spell it: no diacritics or tatweel, one alef, ة -> ه, ى -> ي."""
    return re.sub(r"[ً-ْ]", "", str(s)).translate(_NORM)


def tt(f):
    return round(f / F, 4)


def fr(t):
    return int(round(t * F))


def one_line(s, n=300):
    s = " ".join(str(s).split())
    return s if len(s) <= n else s[:n] + " ..."


def said(words):
    return " ".join(str(w["w"]).strip() for w in words)


def words_of(d, k):
    segs = store.jload(Path(d) / "work" / f"{k}_words.json") or []
    return sorted((w for s in segs for w in s.get("words") or [] if w.get("s") is not None and w.get("e") is not None),
                  key=lambda w: w["s"])


def quietest(curves, lo, hi):
    """The quietest 20 ms of [lo, hi] (curves_<k>.json rms_db): where an audio cut goes."""
    db, hop = curves.get("rms_db") or [], curves.get("rms_hop") or 0.02
    i0, i1 = max(0, int(lo / hop)), min(len(db), int(hi / hop) + 1)
    if i1 <= i0:
        return None
    i = min(range(i0, i1), key=lambda j: db[j])
    return {"t": round(i * hop + hop / 2, 2), "db": db[i]}


def hook_flashes(scan, curves, W, n):
    """The scan's hook-flash candidates (first 10 s, kind flash), each with the frames from 3 before it to 4 after
    it, the words on either side, and the quietest point between them."""
    luma, diff = curves.get("luma") or [], curves.get("diff") or []
    out = []
    for fl in scan.get("flashes") or []:
        if not (fl.get("in_hook_window") and fl.get("kind") == "flash"):
            continue
        f0, f1, t0, t1 = fl["f0"], fl["f1"], fl["t0"], fl["t1"]
        a, b = max(0, f0 - 3), min(n - 1, f1 + 4)
        before = [w for w in W if w["e"] <= t0 + 0.02][-3:]
        over = [w for w in W if w["s"] < t1 - 0.02 and w["e"] > t0 + 0.02]
        after = [w for w in W if w["s"] >= t1 - 0.02][:3]
        lo = before[-1]["e"] if before else max(0.0, t0 - 0.5)
        hi = after[0]["s"] if after else t1 + 0.5
        if hi - lo < 0.04:                                  # speech runs through the flash: look around it
            lo, hi = max(0.0, t0 - 0.2), t1 + 0.2
        sil = next((s for s in scan.get("silences") or [] if s["b"] >= lo and s["a"] <= hi), None)
        out.append({"f0": f0, "f1": f1, "t0": t0, "t1": t1, "peak_f": fl.get("peak_f"),
                    "peak_luma": fl.get("peak_luma"), "white": bool(fl.get("white")),
                    "frames": [[i, tt(i), luma[i], diff[i]] for i in range(a, b + 1) if i < min(len(luma), len(diff))],
                    "before": {"words": said(before), "end": before[-1]["e"] if before else None},
                    "over": said(over),
                    "after": {"words": said(after), "start": after[0]["s"] if after else None},
                    "quietest": quietest(curves, lo, hi),
                    "silence": {k: sil[k] for k in ("a", "b", "quietest")} if sil else None,
                    "range": f"{a}-{b}", "strip": None})
    return out


def cta_candidate(scan, W, n):
    """Where the order line starts, from its words in the second half: the first cue that has another within 6 s
    ("ما عليك غير تضغط في الزر" stacks them), else the first cue. With the silences and editor's cuts before it,
    and the range of a strip around it. None when no cue is said."""
    duration = scan.get("duration") or n / F
    text, starts = "", []
    for w in W:
        starts.append(len(text))
        text += norm(w["w"]) + " "
    hits = []
    for m in CTA_CUES.finditer(text):
        w = W[bisect.bisect_right(starts, m.start()) - 1]
        if w["s"] >= duration / 2:
            hits.append((w["s"], m.group(0)))
    if not hits:
        return None
    t, cue = next((h for i, h in enumerate(hits) if any(0 < h2[0] - h[0] <= 6 for h2 in hits[i + 1:])), hits[0])
    a, b = max(0, fr(t - CTA_BEFORE)), min(n - 1, fr(t + CTA_AFTER))
    return {"t": round(t, 2), "cue": cue, "words": said([w for w in W if t - CTA_BEFORE <= w["s"] < t + 2.5]),
            "silences": [{k: s[k] for k in ("a", "b", "quietest", "db")} for s in scan.get("silences") or []
                         if s["b"] >= t - CTA_LOOKBACK and s["a"] <= t + 0.3],
            "cuts": [{"f": c["f"], "t": c["t"]} for c in scan.get("cuts") or [] if t - CTA_LOOKBACK <= c["t"] <= t + 1.0],
            "range": f"{a}-{b}", "every": CTA_EVERY, "strip": None}


def caption_band(W, n, width, height):
    """A few lines' burned-in captions in one strip: the caption band of 6 frames spread over the speech."""
    f_a, f_b = (fr(W[0]["s"]), min(n - 1, fr(W[-1]["e"]))) if W else (0, n - 1)
    every = max(1, (f_b - f_a) // (CAPTION_TILES - 1))
    x, y, w, h = CAPTION_BAND
    sx, sy = width / 1080, height / 1920
    return {"range": f"{f_a}-{f_b}", "every": every,
            "crop": f"{round(x * sx)}:{round(y * sy)}:{round(w * sx)}:{round(h * sy)}", "strip": None}


def run_frames(d, k, ranges, every=1, width=270, crop=None):
    """The skill's `batch.py frames` (with the engine's PATH: bundled ffmpeg when installed). One strip per range,
    named as batch.py names it. Returns {range: path relative to the batch folder}."""
    cmd = [config.skill_python(), str(config.BATCH), "frames", str(d), k, *ranges, "--every", str(every),
           "--width", str(width), *(["--crop", crop] if crop else [])]
    p = subprocess.run(cmd, cwd=str(config.ROOT), env=config.child_env(), capture_output=True, text=True,
                       encoding="utf-8", errors="replace", timeout=180, creationflags=NO_WINDOW)
    if p.returncode != 0:
        raise RuntimeError(one_line((p.stderr or p.stdout or f"exit {p.returncode}").strip().splitlines()[-1]))
    out = {}
    for r in ranges:
        f0, _, f1 = r.partition("-")
        rel = f"work/look/{k}_f{f0}-{f1 or f0}{'_crop' if crop else ''}.jpg"
        if not (Path(d) / rel).is_file():
            raise RuntimeError(f"batch.py frames wrote no {rel}")
        out[r] = rel
    return out


def inputs(d, P, k):
    files = [store.B.copy_path(d, P, k), d / "work" / f"scan_{k}.json", d / "work" / f"curves_{k}.json",
             d / "work" / f"{k}_words.json"]
    return {f.name: [f.stat().st_size, f.stat().st_mtime_ns] if f.is_file() else None for f in files}


def strips(entry):
    items = [*(entry.get("hook_flashes") or []), entry.get("cta") or {}, entry.get("captions") or {}]
    return [x["strip"] for x in items if x.get("strip")]


def source(d, P, k):
    """One source's evidence. Each part that fails is listed in "errors"; the rest stands."""
    scan = store.jload(d / "work" / f"scan_{k}.json")
    if not scan:
        return {"error": f"no work/scan_{k}.json: run the scan step first"}
    curves = store.jload(d / "work" / f"curves_{k}.json") or {}
    W = words_of(d, k)
    n = scan.get("frames") or len(curves.get("luma") or [])
    size = (store.jload(d / "work" / "prepare.json", {}) or {}).get(k) or {}
    e = {"hook_flashes": hook_flashes(scan, curves, W, n), "cta": cta_candidate(scan, W, n),
         "captions": caption_band(W, n, size.get("w") or 1080, size.get("h") or 1920), "errors": []}
    if not curves:
        e["errors"].append(f"no work/curves_{k}.json: no per-frame numbers")
    if not W:
        e["errors"].append(f"no transcript in work/{k}_words.json: no words around the flashes, no CTA candidate")
    video = store.B.copy_path(d, P, k)
    if not video.is_file():
        e["errors"].append(f"no {video.name}: run the prepare step first (the numbers stand, no pictures)")
    calls = [] if not video.is_file() else [
        ("hook flash strips", e["hook_flashes"], {}),
        ("CTA strip", [e["cta"]] if e["cta"] else [], {"every": CTA_EVERY, "width": 216}),
        ("caption strip", [e["captions"]], {"every": e["captions"]["every"], "width": 540, "crop": e["captions"]["crop"]})]
    for name, items, kw in calls:
        if not items:
            continue
        try:
            got = run_frames(d, k, [x["range"] for x in items], **kw)
            for x in items:
                x["strip"] = got[x["range"]]
        except Exception as ex:  # noqa: BLE001 - one picture that fails must not cost the rest
            e["errors"].append(f"{name}: {one_line(ex)}")
    return e


def prepare(d, args=None):
    """The analyze stage's `before`: write work/look/prepared.json. Never raises: without it the stage runs as
    before, with Claude making the strips itself."""
    d = Path(d)
    look = d / "work" / "look"
    try:
        P = store.jload(d / "product.json") or {}
        keys = store.source_keys(P) if P.get("sources") else []
        old = load(d).get("sources") or {}

        def one(k):
            try:
                sig = inputs(d, P, k)
                prev = old.get(k)
                if (prev and prev.get("inputs") == sig and not prev.get("error") and not prev.get("errors")
                        and all((d / s).is_file() for s in strips(prev))):
                    return k, prev                          # the same copy, scan and transcript: the same evidence
                return k, {**source(d, P, k), "inputs": sig}
            except Exception as ex:  # noqa: BLE001
                return k, {"error": one_line(ex)}

        with ThreadPoolExecutor(max_workers=max(1, min(4, len(keys)))) as pool:
            got = dict(pool.map(one, keys))
        look.mkdir(parents=True, exist_ok=True)
        store.jdump(look / "prepared.json", {"version": 1, "made": time.strftime("%Y-%m-%dT%H:%M:%S"),
                                            "sources": {k: got[k] for k in keys}})
    except Exception as ex:  # noqa: BLE001 - the stage runs without the evidence rather than not at all
        try:
            look.mkdir(parents=True, exist_ok=True)
            store.jdump(look / "prepared.json", {"version": 1, "error": one_line(ex), "sources": {}})
        except OSError:
            pass


def load(d):
    try:
        return store.jload(Path(d) / "work" / "look" / "prepared.json", {}) or {}
    except ValueError:
        return {}


def at(t):
    return "-" if t is None else f"{t:.2f} s"


def text(prep, src, k):
    """Source k's prepared evidence as lines under its row in analyze's {{sources}}; "" when there is none."""
    e = (prep.get("sources") or {}).get(k)
    if not e:
        return ""
    if e.get("error"):
        return f"\n  Prepared by the app: nothing for this source ({e['error']})"
    path = lambda rel: f"`{src}/{rel}`"
    lines = []
    for x in e.get("hook_flashes") or []:
        nums = " · ".join(f"f{f} {lu:.0f}/{di:.0f}" for f, _, lu, di in x["frames"])
        q, s = x.get("quietest"), x.get("silence")
        lines.append(f"hook flash f{x['f0']}-{x['f1']} ({x['t0']:.3f}-{x['t1']:.3f} s, peak f{x['peak_f']} luma "
                     f"{x['peak_luma']:.0f}{', white' if x['white'] else ''}): before «{x['before']['words'] or '-'}» "
                     f"ends {at(x['before']['end'])}" + (f", under the flash «{x['over']}»" if x["over"] else "")
                     + f", after «{x['after']['words'] or '-'}» from {at(x['after']['start'])}"
                     + (f"; quietest {q['t']:.2f} s ({q['db']} dB)" if q else "")
                     + (f", silence {s['a']:.2f}-{s['b']:.2f}" if s else "")
                     + (f"; strip f{x['range']} {path(x['strip'])}" if x.get("strip") else "")
                     + (f"; luma/diff {nums}" if nums else ""))
    if not e.get("hook_flashes"):
        lines.append("hook flash: the scan has no candidate in the first 10 s")
    c = e.get("cta")
    if c:
        lines.append(f"CTA candidate {c['t']:.2f} s, order line «{c['words']}»: silences before it "
                     + (", ".join(f"{x['a']:.2f}-{x['b']:.2f} (quietest {x['quietest']:.2f})" for x in c["silences"]) or "none")
                     + "; editor's cuts " + (", ".join(f"f{x['f']} ({x['t']:.3f} s)" for x in c["cuts"]) or "none")
                     + (f"; strip f{c['range']}, 1 frame in {c['every']}, {path(c['strip'])}" if c.get("strip") else ""))
    else:
        lines.append("CTA candidate: no order-line words in the second half (no CTA, or Whisper missed it)")
    cap = e.get("captions") or {}
    if cap.get("strip"):
        lines.append(f"caption band (crop {cap['crop']}, 1 frame in {cap['every']} over the speech): {path(cap['strip'])}")
    lines += [f"not prepared: {err}" for err in e.get("errors") or []]
    return ("\n  Prepared by the app (these pictures already exist: read them rather than making them again):"
            + "".join(f"\n  - {line}" for line in lines))
