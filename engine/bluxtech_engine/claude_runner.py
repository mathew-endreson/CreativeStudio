"""Headless Claude Code for the judgment steps.

    claude -p --output-format stream-json --verbose            print mode, one JSON event per line
           --permission-mode acceptEdits --permission-prompts none
                                                               file edits inside the working folders are accepted;
                                                               anything else that would ask is refused (no bypass)
           --tools ... --allowedTools ...                      only what the stage needs
           --session-id <uuid> | --resume <uuid>               one session per product, resumed for "make more",
                                                               fixes and revisions
           --add-dir <product / Ads folders outside the root>
           --setting-sources project                           the workspace's .claude only, never ~/.claude
           --model <alias> --effort <level>                    per stage (pick); a fix attempt has its own

The prompt goes in on stdin. It uses the local Claude Code login: no API key. (Flags checked against
`claude --help` of 2.1.332; --json-schema exists there too, but a stage's result is a file, validated here.)
"""
import json
import re
import time
import uuid
from pathlib import Path

from . import config, stages, store, subagents
from .jobs import JobFailed

MAX_FIXES = 2
SYSTEM = ("You are running headless inside BluxTech Studio, a desktop app that drives the bluxstudio-skill. Nobody can "
          "answer a question during this run: decide, and say what you were unsure of in your last message. "
          "Run one command per shell call, starting with python, ffmpeg, ffprobe or npx hyperframes: no pipes, no "
          "cd, no variable assignments (PYTHONIOENCODING is already utf-8). Paths with spaces go in double quotes. "
          "Never delete, rename or overwrite source footage, existing _hyperframes projects, finished ads, or "
          "the illustration library (the folder asset_lib.py reports as its library). "
          # token hygiene, after the claude-code-eco plugin (github.com/sup3x/claude-code-eco): every tool result is
          # re-sent on every later turn, so what is read once must not be read twice
          "Work token-frugally: locate before you read (Grep for the symbol or key, then read only the matched region "
          "with offset and limit); never read a file you will not change or cite; never re-read a file after your "
          "own edit; edit an existing file with Edit, not Write; batch independent tool calls in one message; keep "
          "shell output short (when only the end matters, print only the last lines); look at a contact sheet or "
          "frame strip once and write down what you saw instead of opening it again; think hard only at real "
          "decision points (a cut, a wording, a picture match), not on routine steps. Brevity never beats "
          "correctness: the files you write stay complete.")


def one_line(s, n=400):
    s = " ".join(str(s).split())
    return s if len(s) <= n else s[:n] + " ..."


def tool_line(name, inp):
    if name in ("Read", "Write", "Edit"):
        return f"{name}  {store.rel(inp.get('file_path', ''))}"
    if name in ("PowerShell", "Bash"):
        return f"$ {one_line(inp.get('command', ''), 600)}"
    if name in ("Glob", "Grep"):
        return f"{name}  {inp.get('pattern', '')}" + (f"  in {store.rel(inp['path'])}" if inp.get("path") else "")
    if name == "Skill":
        return f"Skill  {inp.get('skill', '')}"
    if name in ("Agent", "Task"):
        return f"Agent  {inp.get('subagent_type', '')}: {one_line(inp.get('description') or inp.get('prompt', ''), 200)}"
    return f"{name}  {one_line(json.dumps(inp, ensure_ascii=False), 300)}"


def result_text(content):
    if isinstance(content, list):
        return " ".join(c.get("text", f"[{c.get('type')}]") if isinstance(c, dict) else str(c) for c in content)
    return str(content)


def plan_limit(result, state):
    """When a run on the customer's Claude plan ended on the plan's 5-hour limit: the message for the user
    (with the reset time when the CLI reported one), else None."""
    if not result.get("is_error"):
        return None
    text = one_line(result.get("result") or result.get("subtype") or "", 600)
    hit = (state.get("limit") or 0) >= 0.999 or re.search(r"(usage|rate)[ -]?limit|limit (reached|exceeded)|hit your limit|out of (extra )?usage", text, re.I)
    if not hit:
        return None
    when = state.get("resets")
    if isinstance(when, (int, float)) and when > 0:
        when = time.strftime("%H:%M", time.localtime(when / 1000 if when > 1e11 else when))
    return ("Your Claude plan's 5-hour limit is reached" + (f" (it resets at {when})" if when else "")
            + ". The ad is untouched: run it again after the reset, or add an Anthropic API key in Settings.")


def pick(stage, fix=False):
    """The model and effort a run of `stage` asks for, each the first one set of: Settings' choice for this stage
    (Advanced: per stage), Settings' choice for every stage, the stage's own default (stages.STAGE_MODELS,
    Stage.effort). None = the runner's own default, which no stage leaves to it now. A fix attempt (fix=True: the
    same session, resumed with the short list of problems the app's check found) asks Settings' fix_model /
    fix_effort first."""
    cfg = config.settings()["claude"]
    model = (cfg.get("stage_models") or {}).get(stage.name) or cfg.get("model") or stage.model
    effort = (cfg.get("stage_efforts") or {}).get(stage.name) or cfg.get("effort") or stage.effort   # Settings first, else the stage's own default
    if fix:
        model, effort = cfg.get("fix_model") or model, cfg.get("fix_effort") or effort
    return model or None, effort or None


def billing(init, usage, model_usage):
    """What a run's bill is made of beyond its token totals: the result event's modelUsage per model (the main model
    and any other the CLI called, such as its own small Haiku call; on --resume the CLI's figures carry the session's
    earlier runs, see store.own_share), fast mode (the init event's fast_mode_state, and the result's usage.speed:
    "fast" bills a premium rate), the service tier, the cache writes billed at the 1-hour rate (2x the input price;
    the 5-minute rate is 1.25x), and the thinking share of the output, which is what an effort level changes."""
    usage = usage or {}
    mu = {m: {"input": x.get("inputTokens") or 0, "output": x.get("outputTokens") or 0,
              "cache_read": x.get("cacheReadInputTokens") or 0, "cache_write": x.get("cacheCreationInputTokens") or 0,
              "cost_usd": x.get("costUSD") or 0}
          for m, x in (model_usage or {}).items() if isinstance(x, dict)}
    cc = usage.get("cache_creation") if isinstance(usage.get("cache_creation"), dict) else {}
    details = usage.get("output_tokens_details") if isinstance(usage.get("output_tokens_details"), dict) else {}
    return {"model_usage": mu or None, "fast_mode": (init or {}).get("fast_mode_state"), "speed": usage.get("speed"),
            "service_tier": usage.get("service_tier"), "cache_write_1h": cc.get("ephemeral_1h_input_tokens"),
            "thinking_tokens": details.get("thinking_tokens")}


def command(stage, sid, resume, add_dirs, fix=False):
    exe = config.claude_bin()
    if not exe:
        raise JobFailed("the claude CLI was not found. Install Claude Code (https://claude.com/claude-code: on Windows "
                        "`irm https://claude.ai/install.ps1 | iex` in PowerShell), run `claude` once to log in, then "
                        "try again. Or set CAMEL_CLAUDE to the path of claude.exe.")
    # --setting-sources project: the workspace's .claude only (its skills: bluxstudio-skill), as the sdk runner's
    # setting_sources=["project"]. The operator's ~/.claude/settings.json stays out: its model, its per-model
    # effortLevel (modelSettings) and its plugins are for their own sessions, not a headless stage.
    # subagents (subagents.py): the CLI's Agent tool plus --agents; the subagents run on Settings' subagent_model
    agents = subagents.for_stage(stage)
    tools, allowed = (f"{stage.builtin},{subagents.TOOL}", [*stage.allowed, subagents.TOOL]) if agents else (stage.builtin, stage.allowed)
    system = f"{SYSTEM} {subagents.hint(agents)}" if agents else SYSTEM
    cmd = [exe, "-p", "--output-format", "stream-json", "--verbose",
           "--permission-mode", "acceptEdits", "--permission-prompts", "none",
           "--tools", tools, "--allowedTools", *allowed,
           "--strict-mcp-config", "--setting-sources", "project", "--append-system-prompt", system]
    if agents:
        cmd += ["--agents", json.dumps(agents, ensure_ascii=False), "--disallowedTools", *subagents.deny_builtin()]
    for d in add_dirs:
        cmd += ["--add-dir", str(d)]
    model, effort = pick(stage, fix)          # a fix attempt pairs them with --resume ("--model: model for the current session")
    if model:
        cmd += ["--model", model]
    if effort:
        cmd += ["--effort", effort]
    return cmd + (["--resume", sid] if resume else ["--session-id", sid])


def outside_dirs(P):
    out = []
    for key in ("product_dir", "ads_dir", "assets_dir"):        # assets_dir: a fresh edit's pictures
        p = P.get(key)
        if p and Path(p).is_dir():
            try:
                Path(p).resolve().relative_to(config.ROOT)
            except ValueError:
                out.append(Path(p))
    return out


def one_run_cli(ctx, stage, prompt, sid, resume, add_dirs, fix=False):
    """One claude process. Returns its result event (or raises)."""
    state = {"result": None, "init": None, "noise": []}

    def on_line(line):
        try:
            e = json.loads(line)
        except ValueError:
            state["noise"].append(line)
            ctx.log("out", line)
            return
        t = e.get("type")
        if t == "system" and e.get("subtype") == "init":
            state["init"] = e
            ctx.log("sys", f"session {e.get('session_id')}  model {e.get('model')}  tools {', '.join(e.get('tools', []))}"
                           f"  skills {', '.join(e.get('skills') or []) or '-'}"
                           + (f"  fast mode {e['fast_mode_state']}" if e.get("fast_mode_state") not in (None, "off") else ""))
        elif t == "assistant":
            for c in e["message"].get("content", []):
                if c.get("type") == "text" and c.get("text", "").strip():
                    ctx.log("claude", c["text"].strip())
                elif c.get("type") == "tool_use":
                    ctx.log("tool", tool_line(c.get("name"), c.get("input") or {}))
        elif t == "user":
            content = e["message"].get("content")
            for c in content if isinstance(content, list) else []:
                if c.get("type") == "tool_result":
                    ctx.log("error" if c.get("is_error") else "result", one_line(result_text(c.get("content"))))
        elif t == "rate_limit_event":
            w = (e.get("rate_limit_info") or {}).get("unifiedWindows", {}).get("five_hour", {})
            if w.get("utilization") is not None:
                state["limit"] = w["utilization"]
            state["resets"] = w.get("resets_at") or w.get("resetsAt") or w.get("reset_at") or state.get("resets")
        elif t == "result":
            state["result"] = e

    model, effort = pick(stage, fix)
    code = ctx.spawn(command(stage, sid, resume, add_dirs, fix), cwd=config.ROOT, stdin_text=prompt, on_line=on_line)
    r = state["result"]
    if r is None:
        tail = " | ".join(state["noise"][-3:])
        if resume and "No conversation found" in tail:
            return None                                     # the session is gone: the caller starts a new one
        raise JobFailed(f"claude exited with code {code} and no result. {tail}")
    u = r.get("usage") or {}
    # cost_usd: the CLI's total_cost_usd as reported; on a resumed session it includes the session's earlier runs
    # (store.record_run adds run_cost_usd, this run's own share)
    run = {"stage": stage.name, "job": ctx.id, "session_id": r.get("session_id") or sid, "turns": r.get("num_turns"),
           "duration_ms": r.get("duration_ms"), "cost_usd": r.get("total_cost_usd"),
           "model": (state["init"] or {}).get("model"), "is_error": bool(r.get("is_error")),
           "usage": {k: u.get(k) for k in ("input_tokens", "output_tokens", "cache_creation_input_tokens",
                                           "cache_read_input_tokens")},
           "five_hour_utilization": state.get("limit"), "runner": "cli", "plan_limit": plan_limit(r, state),
           "denied": [one_line(json.dumps(x, ensure_ascii=False), 300) for x in r.get("permission_denials") or []],
           "model_arg": model, "effort": effort, "resumed": bool(resume),
           **billing(state["init"], u, r.get("modelUsage"))}
    # the context each turn carried (fresh input + cache writes + cache reads, per turn): the waste meter. A stage
    # resumed on a product's long session read 300k-440k tokens a turn; a fresh session reads 20k-80k.
    tokens_in = sum(v or 0 for k, v in run["usage"].items() if k != "output_tokens")
    run["ctx_per_turn"] = round(tokens_in / run["turns"]) if run.get("turns") else None
    ctx.log("usage", f"{run['turns']} turns, {round((run['duration_ms'] or 0) / 1000)} s, "
                     f"in {tokens_in:,} tok, out {run['usage']['output_tokens'] or 0:,} tok, "
                     f"list price ${run['cost_usd'] or 0:.2f}"
                     + (f", ctx ~{round(run['ctx_per_turn'] / 1000)}k per turn" if run["ctx_per_turn"] else "")
                     + (f", 5-hour limit at {round(run['five_hour_utilization'] * 100)}%"
                        if run.get("five_hour_utilization") is not None else ""))
    for x in run["denied"]:
        ctx.log("error", f"tool call refused (not on this stage's list): {x}")
    return run, r


def run_stage(ctx, job, spec):
    """Prompt -> Claude -> the stage's file -> validate. A file that fails goes back to the same session with
    the problems, at most twice; then the job fails and shows them."""
    stage = stages.STAGES[spec["stage"]]
    d, P, M = (stage.load or store.product)(job["slug"])
    args = spec.get("args") or {}
    if stage.before:                                        # first: a stage's context may describe what it prepares
        stage.before(d, args)
    prompt = stages.render(stage.name, stage.context(d, P, args))
    add_dirs = outside_dirs(P)
    sid = None if stage.own_session else store.studio(d).get("session_id")
    resume = bool(sid)
    sid = sid or str(uuid.uuid4())
    ctx.log("sys", f"stage {stage.name}: {'resuming' if resume else 'new'} session {sid}")
    ctx.log("prompt", prompt)
    runs, probs = [], []
    for attempt in range(MAX_FIXES + 1):
        fix = attempt > 0                                   # Settings' fix_model / fix_effort (pick)
        if fix:
            model, effort = pick(stage, fix)
            ctx.log("sys", f"fix attempt {attempt}: model {model or 'default'}, effort {effort or 'default'}")
        got = one_run(ctx, stage, prompt, sid, resume, add_dirs, fix)
        if got is None:                                     # stale session id: start a fresh one, once
            sid, resume = str(uuid.uuid4()), False
            ctx.log("sys", f"the old session could not be resumed: new session {sid}")
            got = one_run(ctx, stage, prompt, sid, resume, add_dirs, fix)
            if got is None:
                raise JobFailed("claude could not start a session")
        run, result = got
        run["attempt"] = attempt + 1                        # 1 = the stage's run, 2.. = fixes (run["model"]: who did it)
        sid, resume = run["session_id"], True
        if not stage.own_session:
            store.studio_update(d, lambda st: st.update(session_id=sid))
        obj, probs = stages.check(stage, d, P, args)
        run["ok"] = not probs
        runs.append(run)
        store.record_run(d, run)                            # adds run_cost_usd
        if (run.get("cost_usd") or 0) - run["run_cost_usd"] > 0.005:
            ctx.log("usage", f"this run's own share: ${run['run_cost_usd']:.2f} (the CLI's ${run['cost_usd']:.2f} "
                             "also counts this session's earlier runs)")
        if result.get("is_error"):
            raise JobFailed(run.get("plan_limit") or f"claude stopped with an error: {one_line(result.get('result') or result.get('subtype'), 600)}")
        if not probs:
            ctx.log("sys", f"{store.rel(stage.output(d, args))} is valid")
            extra = stage.finish(d, P, M, obj, args) if stage.finish else {}
            if extra:
                ctx.log("sys", "; ".join(f"{k}: {v}" for k, v in extra.items() if v))
            return {"stage": stage.name, "output": store.rel(stage.output(d, args)), "attempts": attempt + 1,
                    "runs": runs, "final": result.get("result"), **extra}
        ctx.log("error", f"validation failed ({len(probs)} problem(s)):\n" + "\n".join(f"- {p}" for p in probs))
        if attempt < MAX_FIXES:
            prompt = (f"The app validated `{store.rel(stage.output(d, args))}` and found these problems:\n\n"
                      + "\n".join(f"- {p}" for p in probs)
                      + "\n\nFix the file in place (keep everything that was right), following the same schema and "
                        "rules as before. Do not render anything.")
            ctx.log("prompt", prompt)
    raise JobFailed(f"{store.rel(stage.output(d, args))} is still invalid after {MAX_FIXES} fixes:\n"
                    + "\n".join(f"- {p}" for p in probs))


def one_run(ctx, stage, prompt, sid, resume, add_dirs, fix=False):
    """The runner the settings choose: `cli` = the local claude.exe and its login (the owner's own machine),
    `sdk` = the Agent SDK with the user's API key (the shipped product). fix: a fix attempt (see pick)."""
    from . import settings
    if settings.runner() == "sdk":
        from . import agent_runner
        return agent_runner.one_run(ctx, stage, prompt, sid, resume, add_dirs, fix)
    return one_run_cli(ctx, stage, prompt, sid, resume, add_dirs, fix)
