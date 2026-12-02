#!/usr/bin/env python3
"""Edit an ad of CreativeStudio from the command line, through the running app: the moves of its timeline editor
(trim, split, cut out, the pictures), checked and saved by the app itself, so a revision made here follows the
same rules as one made by hand in the editor. For Claude's revise / fix stages and for scripts. Nothing is
rendered here: `build` queues the app's build (and render) of the ad.

    S=.claude/skills/bluxstudio-skill/scripts
    python $S/studio_edit.py <product> <ad> show [--words CLIP] [--json]
    python $S/studio_edit.py <product> <ad> trim <clip> [--start T] [--end T] [--ad]
    python $S/studio_edit.py <product> <ad> split <T>
    python $S/studio_edit.py <product> <ad> cut-out <A> <B>
    python $S/studio_edit.py <product> <ad> delete-clip <clip>
    python $S/studio_edit.py <product> <ad> move-clip <clip> <to>
    python $S/studio_edit.py <product> <ad> set-role <clip> hook|body|cta
    python $S/studio_edit.py <product> <ad> set-pictures <clip> on|off
    python $S/studio_edit.py <product> <ad> hold <clip> [--from T|none] [--until T|none]
    python $S/studio_edit.py <product> <ad> add-clip <source> <a0> <a1> [--role hook|body|cta]
    python $S/studio_edit.py <product> <ad> add-picture <lib> --at T [--len S] [--side C|L|R] [--motion pop|breathe|shake]
                                                        [--bottom PX] [--size PX] [--mirror]
    python $S/studio_edit.py <product> <ad> set-picture <n> [--start T] [--end T] [--lib ID] [--side C|L|R]
                                                        [--bottom PX|none] [--size PX|none] [--x PX|none] [--mirror on|off]
                                                        [--pop T,T] [--swell T,T] [--shudder T,T]
    python $S/studio_edit.py <product> <ad> move-picture <n> --at T
    python $S/studio_edit.py <product> <ad> remove-picture <n>
    python $S/studio_edit.py <product> <ad> build [--no-render]

<product> is the batch's slug (power), <ad> the mix's or the idea's id (power-m13-h3-b5). Clips count from 1 in
playing order; pictures from 1 in the ad's order, as `show` prints them. Times are seconds: a clip's --start /
--end and `hold` are in the clip's SOURCE time (its own video) unless --ad; everything else is in the AD's own
time. The app snaps times to frames, keeps a picture 0.20 s inside its clip and 0.25 s before its end, one
picture at a time, and refuses what it cannot build (the message says why: nothing is changed then).

The app is found through <workspace>/.bluxtech/engine.json (the running engine writes it) or BLUXTECH_API and
BLUXTECH_TOKEN. Exit code 1 with the app's message when a command is refused.
"""
import argparse
import json
import os
import pathlib
import sys
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[4]          # the workspace: <root>/.claude/skills/<skill>/scripts


def engine():
    api, token = os.environ.get("BLUXTECH_API"), os.environ.get("BLUXTECH_TOKEN")
    if api and token:
        return api.rstrip("/"), token
    p = ROOT / ".bluxtech" / "engine.json"
    if not p.exists():
        raise SystemExit(f"the app is not running (no {p}); start CreativeStudio, or set BLUXTECH_API and BLUXTECH_TOKEN")
    d = json.loads(p.read_text(encoding="utf-8"))
    return d["api"].rstrip("/"), d["token"]


def call(method, path, body=None):
    api, token = engine()
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(api + path, data=data, method=method,
                                 headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json",
                                          "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            detail = json.load(e)["detail"]
        except Exception:
            detail = e.reason
        raise SystemExit(f"refused ({e.code}): {detail}")
    except urllib.error.URLError as e:
        raise SystemExit(f"the app did not answer ({e.reason}): is CreativeStudio running?")


def q(s):
    return urllib.request.quote(str(s), safe="")


def tc(t):
    f = int(round(float(t) * 30))
    s, ff = divmod(f, 30)
    m, s = divmod(s, 60)
    return f"{m:02d}:{s:02d}.{ff:02d}"


def short(text, n=64):
    text = " ".join((text or "").split())
    return text if len(text) <= n else text[: n - 1] + "…"


def show(doc, words_of=None, as_json=False):
    if as_json:
        print(json.dumps(doc, ensure_ascii=False, indent=1))
        return
    st = doc.get("state") or {}
    state = ("idea, not built" if doc["kind"] == "proposal" else
             "rendered" if st.get("ad") else "built, not rendered" if st.get("built") else "not built")
    pics = f"your own ({doc['id']})" if doc.get("own_pictures") else f"the plan ({doc.get('plan_file')})"
    print(f"{doc['id']}  {doc['name']}  ·  {doc['dur']:.2f} s  ·  {state}  ·  pictures follow {pics}")
    sec = doc.get("sections") or {}
    print(f"sections: body at {sec.get('t_body')} s" + (f", CTA at {sec.get('t_cta')} s" if sec.get("t_cta") is not None else "")
          + (f", jump cuts at {', '.join(str(j) for j in sec['jumps'])}" if sec.get("jumps") else ""))
    print("clips  (n role source   ad time          = source time          pictures   what he says)")
    for c in doc["clips"]:
        hold = ""
        if c.get("v0") is not None:
            hold += f" picture from {c['v0']}"
        if c.get("v1") is not None:
            hold += f" until {c['v1']}"
        print(f" {c['n']:>2} {c['role']:<4} {c['label']:<6} {tc(c['start'])}-{tc(c['end'])}  = {c['src']} "
              f"{c['a0']:.4f}-{c['a1']:.4f}{hold}  {'pictures' if c['carrying'] else '-':<8}  \"{short(c['text'])}\"")
    if doc["pictures"]:
        print("pictures  (n picture   ad time          clip = source time   side  key moments)")
        for p in doc["pictures"]:
            keys = " ".join([f"pop {t}" for t in p["pop"]] + [f"swell {t}" for t in p["swell"]] + [f"shudder {t}" for t in p["shudder"]])
            extra = "".join(f" {k} {p[k]}" for k in ("bottom", "size", "x") if p.get(k) is not None) + (" mirror" if p.get("mirror") else "")
            print(f" {p['n']:>2} {p['lib']:<22} {tc(p['start'])}-{tc(p['end'])}  clip {p['clip']} = {p['in']:.3f}-{p['out']:.3f}   {p['side']}   {keys}{extra}")
    else:
        print("pictures: none")
    lib = doc.get("library") or []
    if lib:
        print("library: " + ", ".join(f"{x['id']}{' (' + x['motion'] + ')' if x.get('motion') else ''}{' NOT USABLE' if x.get('problem') else ''}" for x in lib))
    if words_of:
        c = next((c for c in doc["clips"] if c["n"] == words_of), None)
        if not c:
            raise SystemExit(f"there is no clip {words_of}")
        src = call("GET", f"/api/products/{q(SLUG)}/sources/{q(c['src'])}")
        print(f"words of clip {c['n']} ({c['src']} {c['a0']:.3f}-{c['a1']:.3f} s), source time = ad time:")
        for seg in src.get("words") or []:
            for w in seg.get("words") or []:
                if w["e"] > c["a0"] and w["s"] < c["a1"]:
                    ad0 = c["start"] + (w["s"] - c["a0"])
                    print(f"  {w['s']:7.3f}-{w['e']:7.3f} = {ad0:7.3f}  {w['w']}{'  (unsure)' if w.get('p', 1) < 0.5 else ''}")
        sil = []
        for s in (src.get("scan") or {}).get("silences", []) or []:
            a, b = (s["a"], s["b"]) if isinstance(s, dict) else (s[0], s[1])
            if b > c["a0"] and a < c["a1"]:
                sil.append((a, b))
        if sil:
            print("  silences (source time, places to cut): " + ", ".join(f"{a:.2f}-{b:.2f}" for a, b in sil))


def num_or_none(v, what):
    if v is None:
        return None
    if str(v).lower() == "none":
        return "none"
    try:
        return float(v)
    except ValueError:
        raise SystemExit(f"{what} must be a number (or none)")


def times(v):
    return [float(x) for x in str(v).split(",") if x.strip()] if v is not None else None


def main():
    global SLUG
    ap = argparse.ArgumentParser(prog="studio_edit.py", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("product")
    ap.add_argument("ad")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("show"); s.add_argument("--words", type=int, metavar="CLIP"); s.add_argument("--json", action="store_true")
    s = sub.add_parser("trim"); s.add_argument("clip", type=int); s.add_argument("--start"); s.add_argument("--end"); s.add_argument("--ad", dest="ad_time", action="store_true", help="--start / --end are in the ad's own time")
    s = sub.add_parser("split"); s.add_argument("at", type=float)
    s = sub.add_parser("cut-out"); s.add_argument("a", type=float); s.add_argument("b", type=float)
    s = sub.add_parser("delete-clip"); s.add_argument("clip", type=int)
    s = sub.add_parser("move-clip"); s.add_argument("clip", type=int); s.add_argument("to", type=int)
    s = sub.add_parser("set-role"); s.add_argument("clip", type=int); s.add_argument("role", choices=["hook", "body", "cta"])
    s = sub.add_parser("set-pictures"); s.add_argument("clip", type=int); s.add_argument("on", choices=["on", "off"])
    s = sub.add_parser("hold"); s.add_argument("clip", type=int); s.add_argument("--from", dest="v0"); s.add_argument("--until", dest="v1")
    s = sub.add_parser("add-clip"); s.add_argument("src"); s.add_argument("a0", type=float); s.add_argument("a1", type=float); s.add_argument("--role", default="body", choices=["hook", "body", "cta"])
    s = sub.add_parser("add-picture"); s.add_argument("lib"); s.add_argument("--at", type=float, required=True); s.add_argument("--len", type=float); s.add_argument("--side", choices=["C", "L", "R"]); s.add_argument("--motion", choices=["pop", "breathe", "shake"]); s.add_argument("--bottom", type=int); s.add_argument("--size", type=int); s.add_argument("--mirror", action="store_true")
    s = sub.add_parser("set-picture"); s.add_argument("n", type=int); s.add_argument("--start", type=float); s.add_argument("--end", type=float); s.add_argument("--lib"); s.add_argument("--side", choices=["C", "L", "R"]); s.add_argument("--bottom"); s.add_argument("--size"); s.add_argument("--x"); s.add_argument("--mirror", choices=["on", "off"]); s.add_argument("--pop"); s.add_argument("--swell"); s.add_argument("--shudder")
    s = sub.add_parser("move-picture"); s.add_argument("n", type=int); s.add_argument("--at", type=float, required=True)
    s = sub.add_parser("remove-picture"); s.add_argument("n", type=int)
    s = sub.add_parser("build"); s.add_argument("--no-render", action="store_true")
    a = ap.parse_args()
    SLUG = a.product
    base = f"/api/products/{q(a.product)}/mixes/{q(a.ad)}"

    if a.cmd == "show":
        show(call("GET", base + "/project"), a.words, a.json)
        return
    if a.cmd == "build":
        doc = call("GET", base + "/project")
        if doc["kind"] == "proposal":
            r = call("POST", f"/api/products/{q(a.product)}/build", {"ids": [a.ad], "render": not a.no_render, "draw_missing": False, "force": False})
        else:
            r = call("POST", base + "/rebuild", {"render": not a.no_render})
        for j in r.get("jobs", []):
            print(f"queued job {j['id']}: {j['title']}")
        return

    cmd = None
    if a.cmd == "trim":
        cmd = {"op": "trim", "clip": a.clip, "ad_time": a.ad_time}
        if a.start is not None:
            cmd["start"] = float(a.start)
        if a.end is not None:
            cmd["end"] = float(a.end)
    elif a.cmd == "split":
        cmd = {"op": "split", "at": a.at}
    elif a.cmd == "cut-out":
        cmd = {"op": "cut_out", "a": a.a, "b": a.b}
    elif a.cmd == "delete-clip":
        cmd = {"op": "delete_clip", "clip": a.clip}
    elif a.cmd == "move-clip":
        cmd = {"op": "move_clip", "clip": a.clip, "to": a.to}
    elif a.cmd == "set-role":
        cmd = {"op": "set_role", "clip": a.clip, "role": a.role}
    elif a.cmd == "set-pictures":
        cmd = {"op": "set_pictures", "clip": a.clip, "on": a.on == "on"}
    elif a.cmd == "hold":
        cmd = {"op": "hold", "clip": a.clip}
        for k in ("v0", "v1"):
            v = num_or_none(getattr(a, k), k)
            if v is not None:
                cmd[k] = None if v == "none" else v
    elif a.cmd == "add-clip":
        cmd = {"op": "add_clip", "src": a.src, "a0": a.a0, "a1": a.a1, "role": a.role}
    elif a.cmd == "add-picture":
        cmd = {"op": "add_picture", "lib": a.lib, "at": a.at}
        for k in ("len", "side", "motion", "bottom", "size"):
            if getattr(a, k) is not None:
                cmd["length" if k == "len" else k] = getattr(a, k)
        if a.mirror:
            cmd["mirror"] = True
    elif a.cmd == "set-picture":
        cmd = {"op": "set_picture", "picture": a.n}
        for k in ("start", "end", "lib", "side"):
            if getattr(a, k) is not None:
                cmd[k] = getattr(a, k)
        for k in ("bottom", "size", "x"):
            v = num_or_none(getattr(a, k), k)
            if v is not None:
                cmd[k] = None if v == "none" else v
        if a.mirror is not None:
            cmd["mirror"] = a.mirror == "on"
        for k in ("pop", "swell", "shudder"):
            if getattr(a, k) is not None:
                cmd[k] = times(getattr(a, k))
    elif a.cmd == "move-picture":
        cmd = {"op": "move_picture", "picture": a.n, "at": a.at}
    elif a.cmd == "remove-picture":
        cmd = {"op": "remove_picture", "picture": a.n}
    r = call("POST", base + "/edit", {"commands": [cmd]})
    for line in r.get("log", []):
        print(line)
    show(r["document"])


if __name__ == "__main__":
    main()
