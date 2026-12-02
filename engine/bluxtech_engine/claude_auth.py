"""The customer's own Claude Code sign-in (their Claude plan), the way Anthropic's rules allow it: the unmodified
Claude Code binary signs the user in through its own flow (`claude auth login`, in a window of its own) and keeps
the credentials itself; the engine only asks it whether a sign-in exists (`claude auth status --json`) and never
reads, stores or forwards a token. The `cli` runner then runs that same binary headless (`claude -p`) on the
plan's own limits. The binary is the user's own install when there is one, else the copy the Agent SDK bundles."""
import json
import os
import pathlib
import subprocess
import threading
import time

from . import config

_lock = threading.Lock()
_cache = {"at": 0.0, "status": None}
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
CACHE_S = 20


def config_dir():
    """Claude Code's own config directory: its CLAUDE_CONFIG_DIR, else ~/.claude."""
    return pathlib.Path(os.environ.get("CLAUDE_CONFIG_DIR") or (pathlib.Path.home() / ".claude"))


def signed_in():
    """The quick check the runner choice makes at every start: Claude Code's credential store is there. (Only its
    presence is looked at.)"""
    p = config_dir() / ".credentials.json"
    try:
        return p.is_file() and p.stat().st_size > 0
    except OSError:
        return False


def own_install():
    exe, bundled = config.claude_bin(), config.bundled_claude()
    return bool(exe) and (not bundled or os.path.normcase(exe) != os.path.normcase(bundled))


def quick():
    """For /api/app at startup: the quick check plus what Claude Code itself wrote about the account (display
    fields of its .claude.json, nothing secret)."""
    st = {"signed_in": signed_in(), "binary": bool(config.claude_bin()), "own_install": own_install(),
          "email": None, "organization": None, "plan": None, "checked": "files"}
    for cfg in (config_dir() / ".claude.json", pathlib.Path.home() / ".claude.json"):
        try:
            oa = (json.loads(cfg.read_text(encoding="utf-8")) or {}).get("oauthAccount") or {}
        except (OSError, ValueError):
            continue
        if oa:
            st["email"], st["organization"] = oa.get("emailAddress"), oa.get("organizationName")
            break
    return st


def status(fresh=False):
    """What Claude Code says (`claude auth status --json` from the binary the cli runner uses), cached a little:
    signed_in, email, organization, plan, expires, binary, own_install."""
    with _lock:
        if not fresh and _cache["status"] and time.time() - _cache["at"] < CACHE_S:
            return _cache["status"]
    st = quick()
    exe = config.claude_bin()
    if exe:
        try:
            r = subprocess.run([exe, "auth", "status", "--json"], capture_output=True, text=True, encoding="utf-8",
                               errors="replace", timeout=30, env=config.child_env(), creationflags=NO_WINDOW)
            out = r.stdout.strip()
            j = json.loads(out[out.index("{"):]) if "{" in out else {}
            if j:
                st.update(signed_in=bool(j.get("loggedIn")), email=j.get("email") or st["email"],
                          organization=j.get("orgName") or st["organization"],
                          plan=j.get("planTier") or j.get("subscriptionType"), method=j.get("authMethod"),
                          expires=j.get("loginExpiresAt"), checked="claude auth status")
        except Exception as e:                           # a slow or odd binary: the files decide
            st["note"] = f"claude auth status: {str(e)[:120]}"
    with _lock:
        _cache.update(at=time.time(), status=st)
    return st


def forget():
    with _lock:
        _cache["status"] = None


def login():
    """Open Anthropic's own sign-in (Claude Code's `auth login`) in a console window of its own. The browser opens
    from there; the engine never sees the result: Claude Code keeps it."""
    exe = config.claude_bin()
    if not exe:
        raise ValueError("Claude Code is not on this PC: reinstall the app")
    flags = getattr(subprocess, "CREATE_NEW_CONSOLE", 0)
    subprocess.Popen([exe, "auth", "login"], env=config.child_env(), creationflags=flags, cwd=str(config.ROOT))
    forget()
    return {"opened": True, "own_install": own_install()}
