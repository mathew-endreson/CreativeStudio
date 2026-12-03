"""Start the engine.

    python -m bluxtech_engine                       dev: workspace = the SH-101126 project root, http://127.0.0.1:8766
    python -m bluxtech_engine --open                ... and open the UI (through its boot link) in the browser
    python -m bluxtech_engine --resources <dir> --workspace <dir> --port 0
                                                    installed: what the desktop shell runs; it reads the first stdout
                                                    line, `BLUXTECH_READY {json}`, for the port and the boot token
    python -m bluxtech_engine usage [project] [--workspace <dir>]
                                                    where the Claude money went, per stage and per model (read only)
"""
import argparse
import json
import socket
import sys
import webbrowser


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def watch_parent(pid):
    """Exit with the desktop shell that started us. The shell stops the engine itself on a normal quit; this covers
    the updater (which ends the shell's process without that step) and a crash, so no engine of ours ever outlives
    the app and keeps files open while an installer replaces them."""
    import os
    import threading
    if os.name != "nt":
        return
    import ctypes
    k32 = ctypes.windll.kernel32
    handle = k32.OpenProcess(0x00100000, False, int(pid))              # SYNCHRONIZE
    if not handle:
        return

    def wait():
        k32.WaitForSingleObject(handle, 0xFFFFFFFF)                       # INFINITE: returns when the parent ends
        os._exit(0)

    threading.Thread(target=wait, name="parent-watchdog", daemon=True).start()


def usage_report(argv):
    """The Claude runs every project logged (the studio.json files in the workspace's _hyperframes), per stage and
    per model. "own $" is the list cost each run added; "CLI $" is what the CLI reported, which on a resumed session
    counts the session's earlier runs again (store.own_share)."""
    ap = argparse.ArgumentParser(prog="bluxtech_engine usage", description=usage_report.__doc__)
    ap.add_argument("project", nargs="?", help="one project: a product slug or a fresh edit's folder name")
    ap.add_argument("--workspace", help="default: the project root in dev (the installed app's is Documents\\CreativeStudio)")
    a = ap.parse_args(argv)
    from . import config
    config.init(workspace=a.workspace)
    from . import store
    files = sorted(config.HF.glob("*/studio.json"))
    if a.project:
        files = [f for f in files if f.parent.name in (a.project, f"{a.project}_src")]
    runs, projects = [], 0
    for f in files:
        got = (store.jload(f, {}) or {}).get("runs") or []
        projects += bool(got)
        runs += got                                         # sessions never span projects: one list keeps the order
    if not runs:
        sys.exit(f"no Claude runs logged under {config.HF}" + (f" for {a.project}" if a.project else ""))
    parts = store.breakdown(runs)
    k = lambda n: "-" if not n else f"{n:,}" if n < 10000 else f"{n / 1000:,.0f}k"
    print(f"{len(runs)} Claude runs in {projects} project(s) under {config.HF}\n")
    rows = sorted(parts["by_stage"].items(), key=lambda x: -x[1]["cost_usd"])
    print(f"{'stage':<12}{'runs':>5}{'turns':>7}{'own $':>9}{'CLI $':>9}{'ctx/turn':>10}{'cache read':>12}{'cache write':>12}{'output':>9}")
    for name, s in rows:
        print(f"{name:<12}{s['runs']:>5}{s['turns']:>7}{s['cost_usd']:>9.2f}{s['reported_cost_usd']:>9.2f}"
              f"{k(s['ctx_per_turn'] or 0):>10}{k(s['cache_read']):>12}{k(s['cache_write']):>12}{k(s['output']):>9}")
    own = sum(s["cost_usd"] for _, s in rows)
    told = sum(s["reported_cost_usd"] for _, s in rows)
    print(f"{'total':<12}{len(runs):>5}{sum(s['turns'] for _, s in rows):>7}{own:>9.2f}{told:>9.2f}\n")
    print(f"{'model':<26}{'runs':>5}{'own $':>9}{'input':>9}{'cache read':>12}{'cache write':>12}{'output':>9}")
    for name, m in sorted(parts["by_model"].items(), key=lambda x: -x[1]["cost_usd"]):
        print(f"{name:<26}{m['runs']:>5}{m['cost_usd']:>9.2f}{k(m['input']):>9}{k(m['cache_read']):>12}"
              f"{k(m['cache_write']):>12}{k(m['output']):>9}")
    fast = sum(r.get("fast_mode") == "on" for r in runs)
    with_mu = sum(bool(r.get("model_usage")) for r in runs)
    fixes = [(n, s) for n, s in rows if s["fixes"]]
    print(f"\nresumed sessions: the CLI reported ${told - own:.2f} that earlier runs of the same session had already cost"
          + "".join(f"\n{n}: {s['fixes']} fix attempt(s), ${s['fixes_cost_usd']:.2f} of its own $" for n, s in fixes)
          + (f"\nfast mode on in {fast} run(s)" if fast else "")
          + ("" if with_mu == len(runs) else f"\n{len(runs) - with_mu} run(s) were logged before modelUsage was "
                                            "recorded: listed under the model their init event named"))


def main():
    if sys.argv[1:2] == ["usage"]:
        return usage_report(sys.argv[2:])
    ap = argparse.ArgumentParser(prog="bluxtech_engine", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--workspace", help="folder with .claude/skills/bluxstudio-skill and _hyperframes (default: the project root in dev)")
    ap.add_argument("--resources", help="the desktop app's resources folder (switches to installed mode)")
    ap.add_argument("--data", help="where the engine keeps its database (default: %%LOCALAPPDATA%%\\BluxTech Studio)")
    ap.add_argument("--port", type=int, default=None, help="0 = any free port (default 8766)")
    ap.add_argument("--no-auth", action="store_true", help="dev only: no boot token on /api and /media")
    ap.add_argument("--open", action="store_true", help="open the UI in the default browser")
    a = ap.parse_args()

    import os
    if os.environ.get("BLUXTECH_PARENT_PID", "").isdigit():
        watch_parent(os.environ["BLUXTECH_PARENT_PID"])
    from . import config
    config.init(workspace=a.workspace, resources=a.resources, port=a.port, auth=not a.no_auth, data=a.data)
    from . import environment
    environment.init_workspace()
    environment.link_root_node_modules()     # both modes: npx hyperframes resolves to the bundled version
    if config.PORT == 0:
        config.PORT = free_port()
    from . import security
    from .app import app
    import uvicorn

    print("BLUXTECH_READY " + json.dumps({"port": config.PORT, "token": security.TOKEN, "mode": config.MODE,
                                          "workspace": str(config.ROOT), "version": config.VERSION}), flush=True)
    if a.open:
        webbrowser.open(security.boot_url())
    uvicorn.run(app, host=config.HOST, port=config.PORT, log_level="warning")


if __name__ == "__main__":
    main()
