"""Subagents a stage's Claude session may hand work to, through the Claude Code CLI's own Agent tool.

The main session is Opus on every stage (stages.STAGE_MODELS): it reads the brief, looks where a decision hangs on a
frame, decides (cut times, wording, which picture where) and writes the stage's output file. The repetitive work goes
to subagents on cheaper models: the readers (`frame-reader`, `explorer`, Haiku) describe frame strips and search
files; the `worker` (Sonnet) runs the scripts and makes the routine edits the main session spells out.

Why: every tool result stays in the main session and is re-sent on every later turn. A frame strip read by the main
model costs its image tokens again on each of the remaining turns; read by a subagent, it costs them once, on a cheap
model, and the main session only keeps the subagent's short text report. Same for a script's output and the file
reads of a routine edit.

    claude ... --tools ...,Agent --agents '{"frame-reader": {...}, "explorer": {...}, "worker": {...}}'   (cli runner)
    ClaudeAgentOptions(agents={name: AgentDefinition(...)})                                              (sdk runner)

A subagent reports; the main session decides. A subagent cannot start another one (it has no Agent tool). The readers
only have read tools plus the stage's python commands (batch.py frames); the worker has the stage's file and shell
tools, under the same permission rules as the main session (--allowedTools: python, ffmpeg, ffprobe, npx hyperframes).
"""
from . import config

TOOL = "Agent"           # the CLI's subagent tool (older CLIs called it Task)
WORKER = "worker"

FRAME_READER = (
    "You read video frames for BluxTech Studio, a headless ad-editing app, and report what you see so the main "
    "session does not have to open the pictures itself. You do not decide cuts or write any project file.\n"
    "When you are given frame ranges, make each strip with the command you were given (for example "
    "`python .claude/skills/bluxstudio-skill/scripts/batch.py frames <src> <k> 196-203`, one command per shell call, "
    "no pipes, no cd), then Read the picture it names. When you are given picture paths, Read them.\n"
    "Report, per frame or tile, in plain lines: the frame number (it is in each tile's corner), the luma and frame "
    "difference the command printed, and what is visible: a flash (white or coloured, how strong), a tint, a cut, a "
    "dissolve ghost, black, the speaker's mouth open or closed, and any burned-in text quoted exactly as written "
    "(Arabic or Latin; say [unreadable] rather than guess). Then one line naming the last clean frame before and the "
    "first clean frame after any flash or cut you saw. Be literal and short; no advice. If a command fails, say so "
    "with its last error line.")

EXPLORER = (
    "You search files for BluxTech Studio, a headless ad-editing app: the bluxstudio-skill in .claude/skills, the "
    "product's JSON files, transcripts and scans. You only read. Locate before you read (Glob, then Grep, then Read "
    "only the matched region with offset and limit). Answer the question you were given with the file paths, the line "
    "numbers and the exact lines that matter, quoted; no summary of what you did not find unless asked. Keep the "
    "report under 40 lines.")

WORKER_PROMPT = (
    "You do the routine work of a stage for BluxTech Studio, a headless ad-editing app, exactly as the main session "
    "spells it out: it decides, you execute and report. Run each command you are given as it is written, one command "
    "per shell call, starting with python, ffmpeg, ffprobe or npx hyperframes: no pipes, no cd, no variable "
    "assignments; paths with spaces go in double quotes. Write or edit files exactly as specified (Edit for a change "
    "inside an existing file, Write for a new one; when you are told which skill section the edit follows, read that "
    "section first), then run the check you were told to run. Never change a decision: times, wording, picture "
    "choices and ids stay as given. If the brief is ambiguous, a command is refused, or a check fails in a way the "
    "brief does not cover, stop and report instead of guessing. Never delete, rename or overwrite source footage, "
    "existing _hyperframes projects, finished ads, or the illustration library. Report in under 30 plain lines: what "
    "ran, the output lines that matter (numbers, ids, paths; WARNING and error lines quoted exactly), the files you "
    "wrote or changed, and what you could not do.")

AGENTS = {
    "frame-reader": {
        "description": ("Opens frame strips and contact sheets and reports, per frame, the luma, flashes, tints, cuts "
                        "and burned-in caption text, quoted. Use it instead of reading pictures yourself: give it the "
                        "source folder, the source key and the frame ranges (or the picture paths) and what to look "
                        "for. Several ranges go in one request."),
        "prompt": FRAME_READER,
        "tools": ["Read", "Glob", "Grep", "PowerShell", "Bash"],
    },
    "explorer": {
        "description": ("Read-only search of the skill, the product's JSON, transcripts and scans. Use it to find a rule, "
                        "a field or a line without loading whole files into your own context; it returns paths, line "
                        "numbers and the quoted lines."),
        "prompt": EXPLORER,
        "tools": ["Read", "Glob", "Grep"],
    },
    WORKER: {
        "description": ("Runs the commands and makes the file edits you spell out, then reports the output lines that "
                        "matter. Use it for the repetitive work once you have decided it: asset_lib.py index / setmany / "
                        "plan / place, batch.py frames, studio_edit.py commands, npx hyperframes lint / snapshot / "
                        "render, finalize.py, measure_windows.py, and routine edits of a file (which file, which "
                        "values). Give it the exact commands and values; it never chooses times, wording or pictures."),
        "prompt": WORKER_PROMPT,
        "tools": ["Read", "Write", "Edit", "Glob", "Grep", "PowerShell", "Bash"],
    },
}

# the CLI's own subagents: they run on the main session's model, so a stage must not reach them
BUILTIN = ("general-purpose", "Explore", "Plan", "claude", "claude-code-guide", "statusline-setup", "web-fetch")


def deny_builtin():
    """Permission rules that keep the stage off the CLI's own subagents (--disallowedTools / disallowed_tools)."""
    return [f"{t}({n})" for t in (TOOL, "Task") for n in BUILTIN]      # the 2.1 CLI still reports the tool as Task


# which subagents each stage gets; a stage not listed gets none (darija: short runs on text, nothing to hand off).
# The worker goes where a stage runs scripts and edits files beyond its own output: the asset plans, the fixes and
# revisions through studio_edit.py, and the fresh edit (index.html, lint, snapshot, render, finalize).
READERS = ["frame-reader", "explorer"]
STAGE_AGENTS = {
    "analyze": READERS,
    "amend": ["explorer"],
    "propose": ["explorer"],
    "graphics": READERS + [WORKER],
    "fix": READERS + [WORKER],
    "revise": READERS + [WORKER],
    "fresh": READERS + [WORKER],
}

HINT = ("You are the one who decides here; subagents (the Agent tool: {names}) do the reading and the repetitive work "
        "on cheaper models. Hand `frame-reader` the frame strips and contact sheets and `explorer` the file searches: "
        "their report is text, so it costs far less on every later turn than a picture or a long file in your own "
        "context. {worker}Use only these subagents; give each request everything it needs (paths, source key, frame "
        "ranges, the exact commands and values); batch ranges in one request; run independent requests in one "
        "message. Check a report against the numbers you have, and look yourself only when a decision hangs on one "
        "frame. The decisions (cut times, wording, which picture where) and the stage's output file stay yours.")
WORKER_HINT = ("Hand `worker` the script runs and the routine edits once you have decided them (the exact commands, "
               "files and values, and the skill section an edit follows): it runs them, runs the check you name and "
               "reports the lines that matter. ")


def for_stage(stage):
    """{name: definition} for `stage` under the current Settings: {} when the helpers are off, else the stage's
    readers on subagent_model (Haiku) and its worker on worker_model (Sonnet)."""
    cfg = config.settings()["claude"]
    if not cfg.get("subagents", True):
        return {}
    reader, worker = cfg.get("subagent_model") or "haiku", cfg.get("worker_model") or "sonnet"
    return {n: {**AGENTS[n], "model": worker if n == WORKER else reader} for n in STAGE_AGENTS.get(stage.name, ())}


def hint(agents):
    if not agents:
        return ""
    return HINT.format(names=", ".join(f"`{n}`" for n in agents), worker=WORKER_HINT if WORKER in agents else "")
