"""Which model and effort each stage asks for, without starting Claude: what claude_runner.command() builds for every
stage under four setups (no Settings, global model and effort, a per-stage override, a fix attempt), that the
sdk runner passes the same model and effort, that every job gets a fresh session (a fix attempt resumes it), and
which subagents each stage gets. config.settings() and config.claude_bin() are stubbed; nothing is written to the
workspace or to the engine's database.

    .venv\\Scripts\\python tests\\test_stage_routing.py
"""
import shutil
import sys
import tempfile
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ENGINE))
TMP = Path(tempfile.mkdtemp(prefix="bluxtech-routing-"))     # the engine's database and the fix loop's files

from bluxtech_engine import config  # noqa: E402

config.init(data=TMP / "data")
import json  # noqa: E402

from bluxtech_engine import agent_runner, claude_runner, settings, stages, subagents  # noqa: E402

# what each stage runs on when Settings leave it to the app (stages.STAGE_MODELS: Opus decides, and each Stage's effort)
DEFAULTS = {"analyze": ("opus", "medium"), "amend": ("opus", "low"), "propose": ("opus", "medium"),
            "graphics": ("opus", "low"), "fix": ("opus", "medium"), "revise": ("opus", "medium"),
            "fresh": ("opus", "medium"), "darija": ("opus", "medium"), "darija_fresh": ("opus", "medium")}
# config.settings()["claude"] with nothing saved (checked against a real empty database in main)
BLANK = {"model": None, "effort": None, "stage_models": {}, "stage_efforts": {}, "fix_model": "sonnet", "fix_effort": "low",
         "subagents": True, "subagent_model": "haiku", "worker_model": "sonnet"}
SID = "11111111-2222-3333-4444-555555555555"
results = []


def check(name, cond, info=""):
    results.append((name, bool(cond), info))


def use(**claude):
    config.settings = lambda: {"claude": {**BLANK, **claude}, "limits": {"heavy": 1, "claude": 2, "light": 3}}


def flag(cmd, name):
    return cmd[cmd.index(name) + 1] if name in cmd else None


class Stop(Exception):
    pass


class Ctx:
    id, cancelled, cancel_hook = 0, False, None

    def log(self, kind, text):
        pass


def sdk_pick(stage, resume, **kw):
    """The model and effort agent_runner.one_run hands the Agent SDK: its options are captured, then the run stops
    before a client exists."""
    got = {}

    def capture(**opts):
        got.update(opts)
        raise Stop

    real = agent_runner.ClaudeAgentOptions
    agent_runner.ClaudeAgentOptions = capture
    try:
        agent_runner.one_run(Ctx(), stage, "prompt", SID, resume, [], **kw)
    except Stop:
        pass
    finally:
        agent_runner.ClaudeAgentOptions = real
    return got


def routes(setup, expected, resume=False, **kw):
    """Every stage under one setup: the CLI command and the sdk options against `expected` {key: (model, effort)}."""
    for key, stage in stages.STAGES.items():
        cmd = claude_runner.command(stage, SID, resume, [], **kw)
        want = expected[key]
        got = (flag(cmd, "--model"), flag(cmd, "--effort"))
        check(f"{setup} cli    {key}", got == want, f"{got} want {want}")
        check(f"{setup} cli    {key} session", flag(cmd, "--resume" if resume else "--session-id") == SID,
              " ".join(cmd[-2:]))
        check(f"{setup} cli    {key} project settings only", flag(cmd, "--setting-sources") == "project",
              flag(cmd, "--setting-sources"))
        opts = sdk_pick(stage, resume, **kw)
        got = (opts.get("model"), opts.get("effort"))
        check(f"{setup} sdk    {key}", got == want, f"{got} want {want}")
        check(f"{setup} sdk    {key} session", opts.get("resume" if resume else "session_id") == SID,
              {k: opts.get(k) for k in ("resume", "session_id")})
        check(f"{setup} sdk    {key} project settings only", opts.get("setting_sources") == ["project"],
              opts.get("setting_sources"))


def fix_loop():
    """run_stage end to end with a stub stage and a fake claude: the job gets a fresh session (a session id an older
    studio.json still holds is not resumed), the first run's file fails the check, the fix attempt resumes the job's
    session on fix_model / fix_effort; both runs are recorded with their model, effort, attempt and own cost (the
    fake CLI reports the session's running total, as the real one does on --resume)."""
    import json
    from pydantic import BaseModel
    from bluxtech_engine import store

    class Out(BaseModel):
        ok: bool

    d = TMP / "product"
    d.mkdir()
    out, cmds = d / "out.json", []
    store.studio_update(d, lambda st: st.update(session_id="old-product-session"))     # what older versions kept

    class RunCtx(Ctx):
        def spawn(self, cmd, cwd=None, stdin_text=None, on_line=None, env=None):
            cmds.append(cmd)
            out.write_text(json.dumps({"ok": len(cmds) > 1}), encoding="utf-8")       # valid from the fix on
            sid = flag(cmd, "--resume") or flag(cmd, "--session-id")
            on_line(json.dumps({"type": "system", "subtype": "init", "session_id": sid, "model": flag(cmd, "--model")}))
            on_line(json.dumps({"type": "result", "session_id": sid, "num_turns": 2, "total_cost_usd": 0.25 * len(cmds),
                                "is_error": False, "usage": {"cache_read_input_tokens": 1000 * len(cmds)}}))
            return 0

    stages.STAGES["_test"] = stages.Stage(
        name="propose", title="test", output=lambda d_, a: out, context=lambda d_, P, a: {}, allowed=[],
        validate=lambda d_, P, obj, a: [] if obj.ok else ["ok must be true"], schema=Out,
        load=lambda slug: (d, {"slug": slug}, {}), effort="medium", model="sonnet")
    use(stage_models={"propose": "opus"})
    try:
        got = claude_runner.run_stage(RunCtx(), {"slug": "x"}, {"stage": "_test"})
    finally:
        del stages.STAGES["_test"]
    first, fix = cmds
    check("fix loop: 2 attempts", got["attempts"] == 2 and len(cmds) == 2, got["attempts"])
    check("fix loop: first run", (flag(first, "--model"), flag(first, "--effort"), "--session-id" in first)
          == ("opus", "medium", True), first[-6:])
    check("fix loop: a fresh session, not the product's old one",
          "--resume" not in first and flag(first, "--session-id") != "old-product-session", first[-2:])
    check("fix loop: fix attempt resumes on fix_model / fix_effort",
          (flag(fix, "--model"), flag(fix, "--effort"), flag(fix, "--resume")) == ("sonnet", "low", flag(first, "--session-id")),
          fix[-6:])
    runs = store.studio(d)["runs"]
    check("fix loop: who did each attempt is recorded",
          [(r["attempt"], r["model"], r["model_arg"], r["effort"], r["resumed"]) for r in runs]
          == [(1, "opus", "opus", "medium", False), (2, "sonnet", "sonnet", "low", True)],
          [(r["attempt"], r["model"], r["effort"]) for r in runs])
    check("fix loop: each run's own cost", [r["run_cost_usd"] for r in runs] == [0.25, 0.25]
          and store.usage(store.studio(d))["by_stage"]["propose"]["fixes"] == 1, [r["run_cost_usd"] for r in runs])


def helpers():
    """Subagents: which stages get which, on which model (readers on subagent_model, the worker on worker_model), in
    both runners; the CLI's own subagents denied; the readers read-only, the worker without an Agent tool; Off = none."""
    readers = ["frame-reader", "explorer"]
    want = {"analyze": readers, "graphics": readers + ["worker"], "fix": readers + ["worker"],
            "revise": readers + ["worker"], "fresh": readers + ["worker"], "propose": ["explorer"], "amend": ["explorer"],
            "darija": [], "darija_fresh": []}
    for model, worker in (("haiku", "sonnet"), ("sonnet", "opus")):
        use(subagent_model=model, worker_model=worker)
        for key, stage in stages.STAGES.items():
            cmd = claude_runner.command(stage, SID, False, [])
            agents = json.loads(flag(cmd, "--agents")) if "--agents" in cmd else {}
            names = sorted(agents)
            check(f"helpers {model} cli {key}", names == sorted(want[key]), names)
            if names:
                check(f"helpers {model} cli {key} model", {n: a["model"] for n, a in agents.items()}
                      == {n: (worker if n == "worker" else model) for n in names})
                check(f"helpers {model} cli {key} tool", subagents.TOOL in flag(cmd, "--tools").split(",")
                      and subagents.TOOL in cmd[cmd.index("--allowedTools"):])
                check(f"helpers {model} cli {key} built-ins denied", "Agent(general-purpose)" in cmd and "Task(Explore)" in cmd)
                hint = flag(cmd, "--append-system-prompt")
                check(f"helpers {model} cli {key} hint", ("frame-reader" in hint or names == ["explorer"])
                      and ("`worker`" in hint) == ("worker" in names), hint[-300:])
                check(f"helpers {model} cli {key} readers read-only", all("Write" not in a["tools"] and "Edit" not in a["tools"]
                                                                           for n, a in agents.items() if n != "worker"))
                check(f"helpers {model} cli {key} no subagent starts another", all(subagents.TOOL not in a["tools"] for a in agents.values()))
            else:
                check(f"helpers {model} cli {key} no tool", subagents.TOOL not in flag(cmd, "--tools"))
            opts = sdk_pick(stage, False)
            sdk = opts.get("agents") or {}
            check(f"helpers {model} sdk {key}", sorted(sdk) == sorted(want[key])
                  and all(a.model == (worker if n == "worker" else model) for n, a in sdk.items())
                  and (subagents.TOOL in opts["tools"]) == bool(want[key]), sorted(sdk))
    use(subagents=False)
    for key, stage in stages.STAGES.items():
        cmd = claude_runner.command(stage, SID, False, [])
        check(f"helpers off cli {key}", "--agents" not in cmd and subagents.TOOL not in flag(cmd, "--tools"))
        check(f"helpers off sdk {key}", not sdk_pick(stage, False).get("agents"))


def main():
    empty = config.settings()["claude"]                     # the real function, on the empty test database
    check("no Settings = the stub's blank", empty == BLANK, f"{empty} vs {BLANK}")
    config.claude_bin = lambda: "claude.exe"
    settings.api_key = lambda: "sk-ant-test"

    check("every stage has a default model and effort", all(s.model and s.effort for s in stages.STAGES.values()),
          {k: (s.model, s.effort) for k, s in stages.STAGES.items()})
    check("one Advanced row per stage name", [x["name"] for x in stages.defaults()] ==
          ["analyze", "amend", "propose", "graphics", "fix", "revise", "fresh", "darija"],
          [x["name"] for x in stages.defaults()])

    # (a) no Settings: each stage's own default; the operator's personal settings never decide
    use()
    routes("(a)", DEFAULTS)

    # (b) a global model and effort: every stage
    use(model="haiku", effort="high")
    routes("(b)", {k: ("haiku", "high") for k in DEFAULTS})

    # (c) a per-stage override beats the global choice, and the stage's own default
    use(model="haiku", effort="high", stage_models={"propose": "opus"}, stage_efforts={"propose": "max", "darija": "low"})
    routes("(c)", {**{k: ("haiku", "high") for k in DEFAULTS}, "propose": ("opus", "max"),
                   "darija": ("haiku", "low"), "darija_fresh": ("haiku", "low")})
    use(stage_models={"analyze": "opus"}, stage_efforts={"graphics": "medium"})
    routes("(c')", {**DEFAULTS, "analyze": ("opus", "medium"), "graphics": ("opus", "medium")})

    # (d) a fix attempt resumes the session with fix_model / fix_effort, whatever else is set
    use()
    routes("(d)", {k: ("sonnet", "low") for k in DEFAULTS}, resume=True, fix=True)
    use(model="opus", effort="high", stage_models={"darija": "opus"}, stage_efforts={"darija": "max"})
    routes("(d')", {k: ("sonnet", "low") for k in DEFAULTS}, resume=True, fix=True)
    use(fix_model=None, fix_effort=None)                    # "Same as the step"
    routes("(d'')", DEFAULTS, resume=True, fix=True)
    use(fix_model="haiku", fix_effort=None)
    routes("(d''')", {k: ("haiku", e) for k, (m, e) in DEFAULTS.items()}, resume=True, fix=True)
    use()
    routes("(d) first run", DEFAULTS, resume=True)          # a resumed run that is no fix attempt keeps the stage's own
    fix_loop()
    helpers()

    if settings._db is not None:                            # Windows keeps an open database file
        settings._db.close()
    shutil.rmtree(TMP, ignore_errors=True)
    bad = [r for r in results if not r[1]]
    for name, ok, info in results:
        if not ok:
            print(f"FAIL  {name}  ({info})")
    print(f"{len(results) - len(bad)}/{len(results)} passed")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
