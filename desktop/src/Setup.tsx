import { useCallback, useEffect, useState } from "react";
import { api, errText, type EnvCheck, type Job } from "./api";
import { BrandMark, PRODUCT_NAME } from "./brand";
import { useDevMode } from "./devmode";
import { isActive, LogView, useJobs, useOnJobEnd } from "./Jobs";
import { allReady, readiness } from "./readiness";
import { Button, Card, cx, Dot, ErrorNote, field, Loading, Status, Toolbar } from "./ui";

/** The system readiness panel, with the setup job that fetches what a download can fetch. Technical details
 *  (file locations, the raw check) only in developer mode. */
export default function Setup({ onDone, embedded }: { onDone?: () => void; embedded?: boolean }) {
  const [env, setEnv] = useState<EnvCheck | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [dev] = useDevMode();
  const jobs = useJobs("-");
  const load = useCallback(() => api.environment().then(setEnv).catch((e) => setErr(errText(e))), []);
  useEffect(() => {
    load();
  }, [load]);
  useOnJobEnd(jobs, load);
  const live = job ? (jobs.find((j) => j.id === job.id) ?? job) : (jobs.find((j) => j.kind === "setup") ?? null);
  const running = !!live && isActive(live);
  const fixable = env?.items.some((i) => !i.ok && i.fix === "setup");
  const ready = !!env && allReady(env);
  const rows = env ? readiness(env) : [];

  const run = () =>
    api
      .setup()
      .then((r) => setJob(r.jobs[0]))
      .catch((e) => setErr(errText(e)));

  // Claude: the one thing here a download cannot fix. The customer's own Claude plan, through Claude Code's own
  // sign-in (Anthropic's flow, in its own window), or an Anthropic API key instead.
  const [key, setKey] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [useKey, setUseKey] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const claudeMissing = !!env && env.items.some((i) => i.id === "claude" && !i.ok);
  const needsKey = claudeMissing && (env!.runner === "sdk" || useKey);
  const needsLogin = claudeMissing && !needsKey;
  const saveKey = () => {
    setKeyBusy(true);
    api
      .setApiKey(key.trim())
      .then(() => {
        setKey("");
        load();
      })
      .catch((e) => setErr(errText(e)))
      .finally(() => setKeyBusy(false));
  };
  const login = () => {
    setLoginBusy(true);
    api
      .claudeLogin()
      .catch((e) => setErr(errText(e)))
      .finally(() => setLoginBusy(false));
  };

  return (
    <div className={embedded ? "" : "mx-auto min-h-full max-w-[760px] p-[10px]"}>
      {!embedded && (
        <Toolbar title="Set up this PC" sub={`${PRODUCT_NAME} produces the ads on this machine. The first start fetches a few large pieces once; after that only the Claude calls leave this PC.`}>
          <BrandMark size={28} tile />
        </Toolbar>
      )}
      {err && <ErrorNote>{err}</ErrorNote>}
      <Card className="overflow-hidden">
        {!env && <Loading>Checking this PC…</Loading>}
        {rows.map((r) => (
          <div key={r.id} className="flex items-start gap-3 border-b border-line px-5 py-3 last:border-b-0">
            <Dot tone={r.tone} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[13px] font-medium">{r.label}</span>
                <span className={cx("shrink-0 text-[12px]", r.tone === "ok" ? "text-ink-3" : r.tone === "bad" ? "text-bad" : "text-warn")}>{r.status}</span>
              </div>
              {r.hint && <div className="mt-0.5 text-[12px] leading-snug text-ink-3">{r.hint}</div>}
            </div>
          </div>
        ))}
      </Card>
      {needsLogin && (
        <Card className="mt-[10px] p-5">
          <div className="text-[13px] font-medium">Sign in to Claude Code</div>
          <div className="mt-0.5 text-[12.5px] leading-snug text-ink-3">
            The editing steps run on your own Claude plan through Claude Code, the way Anthropic allows it: the sign-in happens in Claude Code's own window, never here, and {PRODUCT_NAME} never sees your password or a token. Click Sign in, finish in the browser, close that window, then Check again.
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={login} disabled={loginBusy || !(env?.claude?.binary ?? true)}>
              {loginBusy ? "Opening…" : "Sign in to Claude Code"}
            </Button>
            <Button onClick={load} icon="refresh">
              Check again
            </Button>
            <button type="button" className="text-[12.5px] text-accent-text underline" onClick={() => setUseKey(true)}>
              Use an Anthropic API key instead
            </button>
          </div>
          {env?.claude && !env.claude.binary && <div className="mt-2 text-[12px] text-bad">Claude Code is missing on this PC: reinstall the app.</div>}
        </Card>
      )}
      {needsKey && (
        <Card className="mt-[10px] p-5">
          <div className="text-[13px] font-medium">Anthropic API key</div>
          <div className="mt-0.5 text-[12.5px] text-ink-3">The editing steps run on Claude through your own key (console.anthropic.com → API keys), billed per run. It is stored encrypted on this computer and never shown again.</div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input type="password" placeholder="sk-ant-…" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && key.trim() && saveKey()} className={cx(field, "w-[360px]")} aria-label="Anthropic API key" />
            <Button variant="primary" onClick={saveKey} disabled={keyBusy || !key.trim()}>
              {keyBusy ? "Saving…" : "Save key"}
            </Button>
            {(env?.claude?.binary ?? false) && (
              <button
                type="button"
                className="text-[12.5px] text-accent-text underline"
                onClick={() => {
                  setUseKey(false);
                  api
                    .saveSettings({ runner: null })
                    .then(load)
                    .catch((e) => setErr(errText(e)));
                }}
              >
                Use my Claude plan instead
              </button>
            )}
          </div>
        </Card>
      )}
      <div className="mt-[10px] flex flex-wrap items-center gap-2">
        <Button onClick={load} icon="refresh">
          Check again
        </Button>
        {fixable && (
          <Button variant={onDone && ready ? "default" : "primary"} onClick={run} disabled={running}>
            {running ? "Setting up…" : "Run setup"}
          </Button>
        )}
        {onDone && (
          <Button variant={ready || !fixable ? "primary" : "default"} onClick={onDone} disabled={!env}>
            {ready ? "Continue" : "Continue anyway"}
          </Button>
        )}
        {env && !fixable && ready && <Status tone="ok">Everything is in place</Status>}
      </div>
      {dev && env && (
        <Card className="mt-[10px] overflow-hidden">
          <div className="border-b border-line px-5 py-2 text-[11px] font-medium text-ink-4">Developer details</div>
          {env.items.map((i) => (
            <div key={i.id} className="flex items-start gap-3 border-b border-line px-5 py-2 last:border-b-0">
              <Dot tone={i.ok ? "ok" : i.required ? "bad" : "warn"} />
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-medium">
                  {i.label} <span className="font-mono text-[11px] text-ink-3">{i.id}</span>
                </div>
                <div className="truncate font-mono text-[11.5px] text-ink-3" title={i.detail}>
                  {i.detail}
                </div>
              </div>
            </div>
          ))}
          <div className="px-5 py-2 font-mono text-[11.5px] text-ink-3">
            workspace {env.workspace} · mode {env.mode} · runner {env.runner}
            {env.resources && <> · resources {env.resources}</>}
          </div>
        </Card>
      )}
      {live && (
        <Card className="mt-[10px] h-[280px] overflow-hidden">
          <div className="flex items-center gap-3 px-5 py-2.5 text-[12.5px]">
            <Status tone={live.status === "done" ? "ok" : live.status === "failed" ? "bad" : "info"} pulse={isActive(live)}>
              {live.status}
            </Status>
            <span className="truncate">{live.title}</span>
            {live.error && <span className="truncate text-bad">{live.error}</span>}
          </div>
          <div className="h-[232px] border-t border-line">
            <LogView job={live} />
          </div>
        </Card>
      )}
    </div>
  );
}
