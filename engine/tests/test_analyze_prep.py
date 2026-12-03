"""The analyze stage's `before` (analyze_prep.prepare) on a short sample, without Claude: a 4-second fixture video
made with ffmpeg in a temp folder (a white flash at frames 60-62, a tone with two silences), the skill's real
`batch.py scan` on it, a transcript written here (a hook, then the order line), then the hook. Checks the shape of
work/look/prepared.json, that its strips exist, what analyze_context puts in the prompt, that a source which fails is
recorded while the others go on, and that unchanged inputs are kept.

    .venv\\Scripts\\python tests\\test_analyze_prep.py
"""
import json
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ENGINE))
TMP = Path(tempfile.mkdtemp(prefix="bluxtech-prep-"))

from bluxtech_engine import config  # noqa: E402

config.init(data=TMP / "data")
from bluxtech_engine import analyze_prep, settings, stages  # noqa: E402

results = []


def check(name, cond, info=""):
    results.append((name, bool(cond), info))


def words(*items):
    """Whisper's shape: segments of {w, s, e, p} words."""
    ws = [{"w": w, "s": s, "e": e, "p": 0.9} for w, s, e in items]
    return [{"start": ws[0]["s"], "end": ws[-1]["e"], "text": " ".join(w["w"] for w in ws), "raw": "", "words": ws}]


def fixture():
    """<TMP>/fixture_src: product.json, prepare.json, v1.mp4 and its transcript; the scan comes from batch.py."""
    d = TMP / "fixture_src"
    (d / "work").mkdir(parents=True)
    ff = shutil.which("ffmpeg")
    if not ff:
        sys.exit("ffmpeg is not on PATH: the test makes its video with it")
    tone = "0.1*sin(2*PI*440*t)*not(between(t,1.8,2.3))*not(between(t,2.75,2.95))"
    subprocess.run([ff, "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=gray:s=270x480:r=30:d=4",
                    "-f", "lavfi", "-i", f"aevalsrc='{tone}':s=48000:d=4",
                    "-vf", "drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='between(n,60,62)'",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(d / "v1.mp4")], check=True)
    (d / "product.json").write_text(json.dumps({"slug": "fixture", "name": "Fixture", "sources": {
        "v1": {"file": "v1.mp4"}, "v2": {"file": "v2.mp4"}}}), encoding="utf-8")
    (d / "work" / "prepare.json").write_text(json.dumps({k: {"w": 270, "h": 480, "fps": 30.0, "frames": 120,
                                                             "duration": 4.0} for k in ("v1", "v2")}), encoding="utf-8")
    hook = words(("هذا", 0.3, 0.8), ("المنتج", 0.9, 1.7))
    body = words(("صنع", 2.4, 2.7))
    cta = words(("ما", 3.0, 3.1), ("عليك", 3.1, 3.3), ("غير", 3.3, 3.45), ("تضغط", 3.5, 3.7), ("في", 3.7, 3.75),
                ("الزر", 3.75, 3.95))
    (d / "work" / "v1_words.json").write_text(json.dumps(hook + body + cta, ensure_ascii=False), encoding="utf-8")
    p = subprocess.run([config.skill_python(), str(config.BATCH), "scan", str(d), "v1"], cwd=str(config.ROOT),
                       env=config.child_env(), capture_output=True, text=True, encoding="utf-8", errors="replace")
    if p.returncode != 0:
        sys.exit(f"batch.py scan failed: {p.stderr or p.stdout}")
    # v2: a scan and a transcript but no video, so its pictures cannot be made
    for f in ("scan_{}.json", "curves_{}.json", "{}_words.json"):
        shutil.copy2(d / "work" / f.format("v1"), d / "work" / f.format("v2"))
    return d


def main():
    d = fixture()
    t0 = time.time()
    analyze_prep.prepare(d)
    took = time.time() - t0
    out = d / "work" / "look" / "prepared.json"
    check("prepared.json written", out.is_file(), out)
    prep = analyze_prep.load(d)
    check("its shape", prep.get("version") == 1 and set(prep.get("sources", {})) == {"v1", "v2"}, list(prep))
    e = prep["sources"]["v1"]
    check("v1: nothing failed", e.get("errors") == [] and not e.get("error"), e.get("errors") or e.get("error"))
    check("v1: its keys", {"hook_flashes", "cta", "captions", "inputs", "errors"} <= set(e), sorted(e))

    # the hook flash: the scan's candidate, 3 frames before it to 4 after, the words on either side, the quietest spot
    fl = e["hook_flashes"]
    check("one hook-flash candidate at frame 60", len(fl) == 1 and fl[0]["f0"] == 60 and 62 <= fl[0]["f1"] <= 63,
          [(x["f0"], x["f1"]) for x in fl])
    if fl:
        x = fl[0]
        check("its frames: 3 before to 4 after, [frame, time, luma, diff]",
              [r[0] for r in x["frames"]] == list(range(x["f0"] - 3, x["f1"] + 5)) and all(len(r) == 4 for r in x["frames"]),
              x["frames"][:2])
        check("the white frames are bright", all(r[2] > 200 for r in x["frames"] if 60 <= r[0] <= 62), x["frames"])
        check("the words on either side", x["before"] == {"words": "هذا المنتج", "end": 1.7}
              and x["after"]["words"].startswith("صنع") and x["after"]["start"] == 2.4 and x["over"] == "",
              (x["before"], x["after"], x["over"]))
        check("the quietest point is in the silence", x["quietest"] and 1.8 <= x["quietest"]["t"] <= 2.32
              and x["silence"] and x["silence"]["a"] <= 1.85 and x["silence"]["b"] >= 2.25, (x["quietest"], x["silence"]))

    # the CTA, from the order line's words
    c = e["cta"]
    check("the CTA candidate is the order line", c and c["t"] == 3.0 and c["words"].endswith("في الزر"), c and (c["t"], c["words"]))
    if c:
        check("the silence before it is listed", any(2.7 <= s["a"] <= 2.8 and 2.9 <= s["b"] <= 3.0 for s in c["silences"]),
              c["silences"])

    # the caption band, cropped in the source's own pixels (270x480 here)
    check("the caption crop follows the frame size", e["captions"]["crop"] == "0:250:270:130", e["captions"]["crop"])

    strips = analyze_prep.strips(e)
    check("three strips (hook flash, CTA, captions)", len(strips) == 3, strips)
    check("the strips exist and are JPEG",
          all((d / s).is_file() and (d / s).read_bytes()[:2] == b"\xff\xd8" for s in strips), strips)

    # a source whose pictures fail: its error is recorded, its numbers stay, v1 above is unaffected
    v2 = prep["sources"]["v2"]
    check("v2 (no video): the failure is recorded", v2.get("errors") == ["no v2.mp4: run the prepare step first "
                                                                         "(the numbers stand, no pictures)"], v2.get("errors"))
    check("v2: its numbers are still there", v2.get("hook_flashes") and v2.get("cta"), sorted(v2))

    # what analyze_context puts in the prompt
    row = analyze_prep.text(prep, "SRC", "v1")
    check("the prompt lines name the evidence",
          all(s in row for s in ("Prepared by the app", "hook flash f60-", "CTA candidate 3.00 s", "caption band",
                                 f"`SRC/{strips[0]}`" if strips else "?")), row)
    check("a source without evidence adds nothing", analyze_prep.text(prep, "SRC", "v9") == "")
    check("analyze runs the hook first", stages.STAGES["analyze"].before is analyze_prep.prepare)

    # unchanged inputs: the same evidence, kept without running batch.py again
    t0 = time.time()
    analyze_prep.prepare(d)
    again = time.time() - t0
    check("unchanged inputs are kept", analyze_prep.load(d)["sources"]["v1"] == e and again < 2, f"{again:.2f} s")
    print(f"prepare: {took:.1f} s, again: {again:.2f} s")

    if settings._db is not None:                            # Windows keeps an open database file
        settings._db.close()
    shutil.rmtree(TMP, ignore_errors=True)
    bad = [r for r in results if not r[1]]
    for name, ok, info in results:
        print(f"{'PASS' if ok else 'FAIL'}  {name}" + ("" if ok else f"  ({info})"))
    print(f"{len(results) - len(bad)}/{len(results)} passed")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
