// The timeline editor: one ad edited by hand, like a cut in CapCut, without Claude. A bin of the product's
// pictures and the sources' lines on the left, the live preview in the middle, an inspector on the right, the
// tracks below. Save writes the clips to mixes.json and the pictures to the mix's own beats file; Render builds
// and renders the ad again under the same file name (the mechanical steps only).
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { api, errText, fmt, type Job, type Settings, type TimelineData, type TLPicture, type TLSource } from "../api";
import { Icon } from "../icons";
import { ActiveJobs, isActive, useJobs, useOnJobEnd } from "../Jobs";
import { Button, cx, dirOf, ErrorNote, field, Glass, IconButton, Label, Loading, Segmented, Status, tc, Toggle, Toolbar } from "../ui";
import {
  addBeat,
  addSeg,
  deleteBeat,
  deleteSeg,
  EMPTY_LAYOUT,
  F,
  fromServer,
  itemOf,
  layoutOf,
  patchBeat,
  patchSeg,
  problems,
  r3,
  removeRange,
  setRole,
  snapF,
  splitSeg,
  toRemix,
  toServer,
  type Beat,
  type Doc,
  type Layout,
  type Role,
  type Seg,
} from "./model";
import { Stage, usePlayer } from "./Stage";
import { Tracks, type Sel } from "./Tracks";

const checker: CSSProperties = {
  backgroundImage: "conic-gradient(rgb(128 128 128 / 0.2) 25%, transparent 0 50%, rgb(128 128 128 / 0.2) 0 75%, transparent 0)",
  backgroundSize: "14px 14px",
};
const typing = (el: EventTarget | null) => {
  const e = el as HTMLElement | null;
  return !!e && (/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) || e.isContentEditable);
};
const ROLES: { id: Role; label: string }[] = [
  { id: "hook", label: "Hook" },
  { id: "body", label: "Body" },
  { id: "cta", label: "CTA" },
];
const SIDES = [
  { id: "C" as const, label: "Centre" },
  { id: "L" as const, label: "Left" },
  { id: "R" as const, label: "Right" },
];

function Num({ value, onChange, step = F, min, max, width = 92, label, placeholder }: { value: number | null; onChange: (v: number | null) => void; step?: number; min?: number; max?: number; width?: number; label: string; placeholder?: string }) {
  const [text, setText] = useState(value == null ? "" : String(value));
  useEffect(() => setText(value == null ? "" : String(value)), [value]);
  const commit = () => {
    if (text.trim() === "") return onChange(null);
    const v = parseFloat(text);
    if (Number.isNaN(v)) return setText(value == null ? "" : String(value));
    onChange(v);
  };
  return (
    <input
      type="number"
      step={step}
      min={min}
      max={max}
      value={text}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
      className={cx(field, "num min-h-[30px] text-[12.5px]")}
      style={{ width }}
    />
  );
}

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 py-[5px]">
      <div className="w-[88px] shrink-0 text-[12px] text-ink-3">{label}</div>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

/** The product's pictures (click: at the playhead; drag: onto the Pictures track) and the sources' lines. */
function Bin({ data, tab, onTab, onPicture, onClip }: { data: TimelineData; tab: "pictures" | "clips"; onTab: (t: "pictures" | "clips") => void; onPicture: (p: TLPicture) => void; onClip: (src: TLSource, a0: number, a1: number, v0: number | null, v1: number | null, role: Role) => void }) {
  const srcs = Object.values(data.sources);
  return (
    <Glass className="flex min-h-0 flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
        <Segmented
          small
          value={tab}
          onChange={onTab}
          options={[
            { id: "pictures", label: `Pictures${data.pictures.length ? ` ${data.pictures.length}` : ""}` },
            { id: "clips", label: "Clips" },
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-3 pb-3">
        {tab === "pictures" ? (
          data.pictures.length ? (
            <div className="grid grid-cols-2 gap-2">
              {data.pictures.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={!!p.problem}
                  draggable={!p.problem}
                  onDragStart={(e) => {
                    e.dataTransfer.setData("text/x-pic", p.id);
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  onClick={() => onPicture(p)}
                  title={p.problem || `${p.id}: click to add it at the playhead, or drag it onto the Pictures track`}
                  className="press rounded-[12px] border border-line bg-surface p-1.5 text-left disabled:opacity-40"
                >
                  <div className="grid aspect-square place-items-center overflow-hidden rounded-[9px]" style={checker}>
                    {!p.problem && <img src={p.url} alt={p.id} draggable={false} className="max-h-full max-w-full object-contain drop-shadow-[0_6px_8px_rgb(0_0_0/0.35)]" loading="lazy" />}
                  </div>
                  <div className="mt-1 truncate font-mono text-[10.5px] text-ink-2" title={p.id}>
                    {p.id}
                  </div>
                  {p.motion && <div className="text-[10.5px] text-ink-4">{p.motion}</div>}
                </button>
              ))}
            </div>
          ) : (
            <div className="text-[12px] text-ink-4">
              No pictures yet: add them in the project's <span className="text-ink-2">Pictures</span> tab.
            </div>
          )
        ) : (
          <div className="space-y-3">
            {srcs.map((s) => (
              <div key={s.key}>
                <div className="mb-1 flex items-baseline justify-between text-[12px]">
                  <span className="font-semibold text-ink">{s.label}</span>
                  <span className="num text-ink-4">{s.duration != null ? `${fmt(s.duration, 1)} s` : ""}</span>
                </div>
                {s.lines.length ? (
                  <div className="space-y-1">
                    {s.lines.map((l, i) => (
                      <div key={i} className={cx("flex items-start gap-2 rounded-[10px] border-l-[3px] bg-well py-1.5 pr-1.5 pl-2", l.role === "hook" ? "border-hook" : l.role === "cta" ? "border-cta" : "border-body")}>
                        <div className="min-w-0 flex-1">
                          <div className="num text-[10.5px] text-ink-4">
                            {l.role} · {fmt(l.a0)}–{fmt(l.a1)} s
                          </div>
                          <div dir="auto" className="line-clamp-2 text-[12px] leading-snug text-ink-2">
                            {l.said || l.text}
                          </div>
                        </div>
                        <button type="button" className="press grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full text-ink-2 hover:bg-hover hover:text-ink" title={`Add this ${l.role} line as a clip`} aria-label="Add as a clip" onClick={() => onClip(s, l.a0, l.a1, l.v0, l.v1, l.role)}>
                          <Icon name="plus" size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-[11.5px] text-ink-4">
                    not analysed: add
                    <Button small variant="ghost" onClick={() => onClip(s, 0, Math.min(5, s.duration ?? 5), null, null, "body")}>
                      5 s from the start
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Glass>
  );
}

function SegInspector({ doc, lay, seg, data, t, onChange, onDelete, onSplit }: { doc: Doc; lay: Layout; seg: Seg; data: TimelineData; t: number; onChange: (d: Doc) => void; onDelete: () => void; onSplit: () => void }) {
  const it = itemOf(lay, seg.uid);
  const src = data.sources[seg.src];
  const i = doc.segs.findIndex((s) => s.uid === seg.uid);
  const picsLabel = seg.role === "hook" ? "A hook keeps its pictures only when it is lifted from a body (no burned-in title)" : seg.role === "cta" ? "Only when body and CTA are one take" : "The body carries the pictures";
  const canPics = seg.role !== "hook" || i === 0;
  const said = useMemo(() => {
    const ws = src?.words.flatMap((x) => x.words).filter((w) => w.e > seg.a0 && w.s < seg.a1) ?? [];
    return ws.map((w) => w.w).join(" ");
  }, [src, seg.a0, seg.a1]);
  const trim = (edge: "a0" | "a1", v: number | null) => {
    if (v == null) return;
    const a0 = edge === "a0" ? Math.max(0, Math.min(snapF(v), seg.a1 - F)) : seg.a0;
    const a1 = edge === "a1" ? Math.max(snapF(v), seg.a0 + F) : seg.a1;
    onChange(patchSeg(doc, seg.uid, { a0, a1, v0: seg.v0 != null && seg.v0 < a0 ? null : seg.v0, v1: seg.v1 != null && seg.v1 > a1 ? null : seg.v1 }));
  };
  return (
    <div className="px-4 py-3">
      <div className="mb-2 flex items-center gap-2">
        <Status tone={seg.role}>{`clip ${i + 1} · ${src?.label ?? seg.src}`}</Status>
        <span className="num ml-auto text-[12px] text-ink-3">{it ? `${it.len.toFixed(2)} s` : ""}</span>
      </div>
      <Row label="Role">
        <Segmented small value={seg.role} options={ROLES} onChange={(r) => onChange(setRole(doc, seg.uid, r))} />
      </Row>
      <Row label="Start">
        <Num value={seg.a0} onChange={(v) => trim("a0", v)} min={0} label="start in the source, seconds" />
        <Button small variant="ghost" onClick={() => trim("a0", seg.a0 - F)} title="One frame earlier">
          −1f
        </Button>
        <Button small variant="ghost" onClick={() => trim("a0", seg.a0 + F)} title="One frame later">
          +1f
        </Button>
      </Row>
      <Row label="End">
        <Num value={seg.a1} onChange={(v) => trim("a1", v)} min={0} max={src?.duration ?? undefined} label="end in the source, seconds" />
        <Button small variant="ghost" onClick={() => trim("a1", seg.a1 - F)} title="One frame earlier">
          −1f
        </Button>
        <Button small variant="ghost" onClick={() => trim("a1", seg.a1 + F)} title="One frame later">
          +1f
        </Button>
      </Row>
      <Row label={<span title="The first clean picture frame: the picture is held from it back to the start (hides a flash or the previous caption)">Picture from</span>}>
        <Num value={seg.v0} onChange={(v) => onChange(patchSeg(doc, seg.uid, { v0: v == null ? null : snapF(v) }))} placeholder="start" label="first clean picture time" />
        <span className="text-[12px] text-ink-4">until</span>
        <Num value={seg.v1} onChange={(v) => onChange(patchSeg(doc, seg.uid, { v1: v == null ? null : snapF(v) }))} placeholder="end" label="last clean picture time" />
      </Row>
      <Row label="Pictures">
        <Toggle on={seg.pics} disabled={!canPics} label="This clip carries pictures" onChange={(v) => onChange(patchSeg(doc, seg.uid, { pics: v }))} />
        <span className="text-[11.5px] leading-snug text-ink-4">{canPics ? picsLabel : "Only the first hook clip can carry pictures"}</span>
      </Row>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button small icon="scissors" onClick={onSplit} disabled={!it || t <= it.off + F / 2 || t >= it.off + it.len - F / 2} title="Cut this clip at the playhead (S)">
          Split at playhead
        </Button>
        <Button small variant="danger" icon="trash" onClick={onDelete} title="Remove this clip (Delete)">
          Remove
        </Button>
      </div>
      {said && (
        <div dir="auto" className="mt-3 rounded-[12px] bg-well px-3 py-2 text-[13px] leading-relaxed text-ink-2">
          {said}
        </div>
      )}
    </div>
  );
}

function BeatInspector({ doc, lay, b, data, t, onChange, onDelete }: { doc: Doc; lay: Layout; b: Beat; data: TimelineData; t: number; onChange: (d: Doc) => void; onDelete: () => void }) {
  const it = itemOf(lay, b.seg);
  const pic = data.pictures.find((p) => p.id === b.lib);
  const inR = it ? toRemix(it, b.in) : 0;
  const outR = it ? toRemix(it, b.out) : 0;
  const atPlayhead = it && t >= inR && t <= outR ? r3(b.in + (t - inR)) : null;
  const motion = (k: "keys" | "breathe" | "shake") => (
    <Row key={k} label={k === "keys" ? "Pop on" : k === "breathe" ? "Swell on" : "Shudder on"}>
      {b[k].map((x, i) => (
        <span key={i} className="num inline-flex items-center gap-1 rounded-full bg-well px-2 py-0.5 text-[11.5px]">
          {it ? toRemix(it, x).toFixed(2) : x}
          <button type="button" className="text-ink-4 hover:text-bad" aria-label="remove" onClick={() => onChange(patchBeat(doc, b.uid, { [k]: b[k].filter((_, j) => j !== i) }))}>
            <Icon name="x" size={10} />
          </button>
        </span>
      ))}
      <Button small variant="ghost" disabled={atPlayhead == null} title={atPlayhead == null ? "Put the playhead inside the picture first" : "At the playhead"} onClick={() => atPlayhead != null && onChange(patchBeat(doc, b.uid, { [k]: [...b[k], atPlayhead].sort((a, c) => a - c) }))}>
        + playhead
      </Button>
    </Row>
  );
  return (
    <div className="px-4 py-3">
      <div className="mb-2 flex items-center gap-2">
        <Status tone={it?.carrying ? "accent" : "bad"}>{it?.carrying ? `picture · clip ${it.i + 1}` : "on a clip with no pictures"}</Status>
        <span className="num ml-auto text-[12px] text-ink-3">{(b.out - b.in).toFixed(2)} s</span>
      </div>
      <div className="mb-2 flex gap-3">
        <div className="grid h-[84px] w-[84px] shrink-0 place-items-center overflow-hidden rounded-[12px]" style={checker}>
          {pic && !pic.problem ? <img src={pic.url} alt={pic.id} className="max-h-full max-w-full object-contain" style={{ transform: b.mirror ? "scaleX(-1)" : undefined }} /> : <Icon name="alert" className="text-bad" />}
        </div>
        <div className="min-w-0 flex-1">
          <select value={b.lib} onChange={(e) => onChange(patchBeat(doc, b.uid, { lib: e.target.value }))} className={cx(field, "w-full min-h-[30px] text-[12.5px]")} aria-label="Which picture">
            {!pic && <option value={b.lib}>{b.lib} (not in the library)</option>}
            {data.pictures.map((p) => (
              <option key={p.id} value={p.id} disabled={!!p.problem}>
                {p.id}
              </option>
            ))}
          </select>
          <div className="mt-1.5 text-[11.5px] leading-snug text-ink-4">Drag the picture in the preview to move it. It grows out of the caption and shrinks away by itself.</div>
        </div>
      </div>
      <Row label="Shown">
        <span className="num text-[12.5px] text-ink-2">
          {tc(inR)} → {tc(outR)}
        </span>
      </Row>
      <Row label="Side">
        <Segmented small value={b.side} options={SIDES} onChange={(side) => onChange(patchBeat(doc, b.uid, { side, x: null }))} />
      </Row>
      <Row label="Size">
        <Num value={b.size} onChange={(v) => onChange(patchBeat(doc, b.uid, { size: v == null ? null : Math.round(Math.min(900, Math.max(80, v))) }))} step={10} min={80} max={900} placeholder={String(data.layout.box)} label="largest side in px" />
        <span className="text-[11.5px] text-ink-4">px</span>
      </Row>
      <Row label="Bottom edge">
        <Num value={b.bottom} onChange={(v) => onChange(patchBeat(doc, b.uid, { bottom: v == null ? null : Math.round(Math.min(1900, Math.max(600, v))) }))} step={10} min={600} max={1900} placeholder={String(data.layout.bottom)} label="bottom edge in px" />
        <span className="text-[11.5px] text-ink-4">px from the top (above the burned-in caption)</span>
      </Row>
      <Row label="Left edge">
        <Num value={b.x} onChange={(v) => onChange(patchBeat(doc, b.uid, { x: v == null ? null : Math.round(v) }))} step={10} placeholder="by side" label="left edge in px" />
        <span className="text-[11.5px] text-ink-4">px</span>
      </Row>
      <Row label="Mirror">
        <Toggle on={b.mirror} label="Flip the picture left to right" onChange={(v) => onChange(patchBeat(doc, b.uid, { mirror: v }))} />
      </Row>
      {motion("keys")}
      {motion("breathe")}
      {motion("shake")}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button small variant="danger" icon="trash" onClick={onDelete} title="Remove this picture (Delete)">
          Remove
        </Button>
      </div>
    </div>
  );
}

function AdInspector({ doc, lay, data, issues }: { doc: Doc; lay: Layout; data: TimelineData; issues: string[] }) {
  return (
    <div className="px-4 py-3 text-[12.5px]">
      <div className="num grid grid-cols-3 gap-2">
        {[
          ["Length", `${lay.dur.toFixed(1)} s`],
          ["Clips", String(doc.segs.length)],
          ["Pictures", String(doc.beats.length)],
        ].map(([l, v]) => (
          <div key={l} className="rounded-[12px] bg-well px-3 py-2">
            <div className="text-[11px] text-ink-4">{l}</div>
            <div className="text-[13.5px] font-semibold">{v}</div>
          </div>
        ))}
      </div>
      {issues.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-4 text-warn">
          {issues.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}
      <div className="mt-3 space-y-1.5 text-ink-3">
        <div>{data.own_beats ? "The pictures of this ad are yours: set by hand here." : `The pictures follow Claude's plan (${data.plan_file}) until you change one.`}</div>
        <div>Click a clip or a picture to edit it. Drag edges to trim, drag a clip to reorder it, drag a picture to move it in time, and drag it in the preview to place it.</div>
        <div>To take a piece out: put the playhead where it starts and press I, where it ends and press O, then Cut out. The rest closes up.</div>
        <div className="text-ink-4">Space play · ← → one frame (Shift: ten) · S split at the playhead · I / O mark, Shift+X cut out, X clear · Delete remove · Ctrl+Z undo · Ctrl+S save · Ctrl+wheel zoom</div>
      </div>
    </div>
  );
}

export default function Editor({ slug, mid, openJob }: { slug: string; mid: string; openJob: (id: number) => void }) {
  const [data, setData] = useState<TimelineData | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const docRef = useRef<Doc | null>(null);
  docRef.current = doc;
  const saved = useRef("");
  const hist = useRef<{ past: Doc[]; future: Doc[] }>({ past: [], future: [] });
  const base = useRef<Doc | null>(null);
  const [, bump] = useState(0);
  const [sel, setSel] = useState<Sel>(null);
  const [pps, setPps] = useState(40);
  const [magnet, setMagnet] = useState(true);
  const [mode, setMode] = useState<"preview" | "rendered">("preview");
  const [bin, setBin] = useState<"pictures" | "clips">("pictures");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "render" | null>(null);
  /** the stretch marked to cut out (I / O), in the ad's time */
  const [marks, setMarks] = useState<{ in: number | null; out: number | null }>({ in: null, out: null });
  const [settings, setSettings] = useState<Settings | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fitted = useRef(false);
  const jobs = useJobs(slug);
  // this ad's jobs, and the steps that come before its build (the pictures indexed, the assets planned)
  const mine = useMemo(() => jobs.filter((j: Job) => isActive(j) && ((j.title ?? "").includes(mid) || j.kind === "pictures" || j.kind === "graphics")), [jobs, mid]);
  const lay = useMemo(() => (doc ? layoutOf(doc) : EMPTY_LAYOUT), [doc]);
  const player = usePlayer(lay);
  const { t, seek } = player;

  const load = useCallback(
    (keepDoc: boolean) =>
      api
        .timeline(slug, mid)
        .then((d) => {
          setData(d);
          if (!keepDoc || !docRef.current) {
            const d0 = fromServer(d);
            setDoc(d0);
            docRef.current = d0;
            saved.current = JSON.stringify(toServer(d0));
            hist.current = { past: [], future: [] };
          }
        })
        .catch((e) => setErr(errText(e))),
    [slug, mid],
  );
  useEffect(() => {
    load(false);
    api.settings().then(setSettings).catch(() => {});
  }, [load]);
  useOnJobEnd(jobs, () => load(true));

  // the first layout fits the whole ad into the tracks
  useEffect(() => {
    if (fitted.current || !lay.dur || !scrollRef.current) return;
    fitted.current = true;
    setPps(Math.max(8, Math.min(300, (scrollRef.current.clientWidth - 180) / lay.dur)));
  }, [lay.dur]);

  const change = useCallback((next: Doc, commit: boolean) => {
    const cur = docRef.current;
    if (cur && !base.current) base.current = cur;
    docRef.current = next;
    setDoc(next);
    if (commit) {
      const b = base.current;
      base.current = null;
      if (b && b !== next) {
        hist.current.past.push(b);
        if (hist.current.past.length > 120) hist.current.past.shift();
        hist.current.future = [];
        bump((n) => n + 1);
      }
    }
  }, []);
  const edit = useCallback((next: Doc) => change(next, true), [change]);
  const undo = useCallback(() => {
    const p = hist.current.past.pop();
    const cur = docRef.current;
    if (!p || !cur) return;
    hist.current.future.push(cur);
    docRef.current = p;
    setDoc(p);
    bump((n) => n + 1);
  }, []);
  const redo = useCallback(() => {
    const f = hist.current.future.pop();
    const cur = docRef.current;
    if (!f || !cur) return;
    hist.current.past.push(cur);
    docRef.current = f;
    setDoc(f);
    bump((n) => n + 1);
  }, []);

  const select = useCallback(
    (s: Sel) => {
      setSel(s);
      const d = docRef.current;
      if (!s || s.kind !== "beat" || !d) return;
      const b = d.beats.find((x) => x.uid === s.uid);
      const it = b && itemOf(layoutOf(d), b.seg);
      if (!b || !it) return;
      const inR = toRemix(it, b.in);
      const outR = toRemix(it, b.out);
      if (t < inR || t > outR) seek(snapF(inR + Math.min(0.6, (outR - inR) / 2)));
    },
    [t, seek],
  );
  const del = useCallback(() => {
    const d = docRef.current;
    if (!d || !sel) return;
    edit(sel.kind === "seg" ? deleteSeg(d, sel.uid) : deleteBeat(d, sel.uid));
    setSel(null);
  }, [sel, edit]);
  const split = useCallback(() => {
    const d = docRef.current;
    if (!d) return;
    const next = splitSeg(d, t);
    if (next) edit(next);
  }, [t, edit]);
  const addPicture = useCallback(
    (p: TLPicture, r?: number) => {
      const d = docRef.current;
      if (!d || p.problem) return;
      const got = addBeat(d, r ?? t, p.id, p.motion);
      if (!got) return setErr("No clip carries pictures yet: switch Pictures on for a body clip first.");
      edit(got.doc);
      setSel({ kind: "beat", uid: got.uid });
    },
    [t, edit],
  );
  const addClip = useCallback(
    (src: TLSource, a0: number, a1: number, v0: number | null, v1: number | null, role: Role) => {
      const d = docRef.current;
      if (!d) return;
      const got = addSeg(d, { src: src.key, a0, a1, v0, v1, role });
      edit(got.doc);
      setSel({ kind: "seg", uid: got.uid });
    },
    [edit],
  );

  const markIn = useCallback(() => setMarks((m) => ({ in: snapF(t), out: m.out != null && m.out <= snapF(t) ? null : m.out })), [t]);
  const markOut = useCallback(() => setMarks((m) => ({ in: m.in != null && m.in >= snapF(t) ? null : m.in, out: snapF(t) })), [t]);
  const clearMarks = useCallback(() => setMarks({ in: null, out: null }), []);
  const canCut = marks.in != null && marks.out != null && marks.out - marks.in >= F;
  /** the CapCut cut: everything between the marks goes, the rest closes up */
  const cutOut = useCallback(() => {
    const d = docRef.current;
    if (!d || marks.in == null || marks.out == null || marks.out - marks.in < F) return;
    const next = removeRange(d, marks.in, marks.out);
    if (!next) return;
    edit(next);
    setSel(null);
    setMarks({ in: null, out: null });
    seek(marks.in);
  }, [marks, edit, seek]);

  const issues = useMemo(() => (doc && data ? problems(doc, data.sources) : []), [doc, data]);
  const dirty = !!doc && JSON.stringify(toServer(doc)) !== saved.current;

  const save = useCallback(async () => {
    const d = docRef.current;
    if (!d) return false;
    if (issues.length) {
      setErr(issues.join(" "));
      return false;
    }
    setBusy("save");
    setErr(null);
    try {
      const res = await api.saveTimeline(slug, mid, toServer(d));
      setData(res);
      saved.current = JSON.stringify(toServer(d));
      return true;
    } catch (e) {
      setErr(errText(e));
      return false;
    } finally {
      setBusy(null);
    }
  }, [issues, slug, mid]);
  const render = useCallback(async () => {
    if (!(await save())) return;
    setBusy("render");
    try {
      const r = await api.rebuild(slug, mid, true);
      setMode("preview");
      if (r.jobs[0]) load(true);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  }, [save, slug, mid, load]);
  /** An idea becomes an ad: the Build screen's chain (pictures indexed, assets planned only when none are set by
   *  hand, build, check, render when Settings say so). */
  const buildIdea = useCallback(async () => {
    if (!(await save())) return;
    setBusy("render");
    try {
      const r = await api.build(slug, [mid], settings?.auto_render ?? false, false, false);
      if (r.jobs[0]) load(true);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  }, [save, slug, mid, settings, load]);
  const reset = useCallback(() => {
    if (!confirm("Put the pictures of this ad back to the plan? Your picture changes on this ad are dropped; the clips stay.")) return;
    api
      .resetTimelinePictures(slug, mid)
      .then(() => load(false))
      .catch((e) => setErr(errText(e)));
  }, [slug, mid, load]);
  const isIdea = data?.kind === "proposal";
  const back = useCallback(() => {
    if (dirty && !confirm("Leave without saving? Your changes on this ad are lost.")) return;
    location.hash = `#/p/${slug}/${isIdea ? "possible" : "build"}`;
  }, [dirty, slug, isIdea]);

  // zoom, keeping the time under the pointer (or the playhead) where it is
  const zoom = useCallback(
    (factor: number, clientX?: number) => {
      const el = scrollRef.current;
      setPps((p) => {
        const np = Math.max(6, Math.min(400, p * factor));
        if (el) {
          const r = el.getBoundingClientRect();
          const px = clientX != null ? clientX - r.left : r.width * 0.3;
          const time = clientX != null ? (el.scrollLeft + px) / p : t;
          requestAnimationFrame(() => {
            el.scrollLeft = Math.max(0, time * np - px);
          });
        }
        return np;
      });
    },
    [t],
  );
  const fit = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !lay.dur) return;
    setPps(Math.max(6, Math.min(400, (el.clientWidth - 180) / lay.dur)));
    el.scrollLeft = 0;
  }, [lay.dur]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const on = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX);
    };
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, [zoom, data]);
  // the tracks follow the playhead while playing
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !player.playing) return;
    const px = t * pps;
    if (px < el.scrollLeft || px > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = Math.max(0, px - el.clientWidth * 0.3);
  }, [t, pps, player.playing]);
  // after a committed change the preview shows the same ad time again
  useEffect(() => {
    if (!player.playing) seek(Math.min(t, lay.dur));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lay]);

  // keys
  const actions = useRef({ undo, redo, del, split, save, player, markIn, markOut, clearMarks, cutOut });
  actions.current = { undo, redo, del, split, save, player, markIn, markOut, clearMarks, cutOut };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (typing(e.target) || e.defaultPrevented) return;
      const a = actions.current;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? a.redo() : a.undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        a.redo();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void a.save();
      } else if (mod) return;
      else if (e.key === " ") {
        e.preventDefault();
        a.player.toggle();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        a.player.step((e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 1));
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        a.del();
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        a.split();
      } else if (e.key.toLowerCase() === "i") {
        e.preventDefault();
        a.markIn();
      } else if (e.key.toLowerCase() === "o") {
        e.preventDefault();
        a.markOut();
      } else if (e.key.toLowerCase() === "x") {
        e.preventDefault();
        e.shiftKey ? a.cutOut() : a.clearMarks();
      } else if (e.key === "Home") {
        e.preventDefault();
        a.player.seek(0);
      } else if (e.key === "End") {
        e.preventDefault();
        a.player.pause();
        a.player.seek(1e9);
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  if (err && !data) return <ErrorNote>{err}</ErrorNote>;
  if (!data || !doc) return <Loading>Loading the ad…</Loading>;
  const st = data.state;
  const selSeg = sel?.kind === "seg" ? doc.segs.find((s) => s.uid === sel.uid) : undefined;
  const selBeat = sel?.kind === "beat" ? doc.beats.find((b) => b.uid === sel.uid) : undefined;
  const working = mine.length > 0 || busy != null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toolbar>
        <button type="button" onClick={back} className="press grid h-[36px] w-[36px] shrink-0 place-items-center rounded-full text-ink-2 hover:bg-hover hover:text-ink" aria-label="Back to the results" title="Back to the results">
          <Icon name="chevronLeft" size={18} />
        </button>
        <div className="mr-auto min-w-0">
          <h1 className="truncate text-[17px] leading-tight font-semibold tracking-tight" dir={dirOf(data.name)}>
            {data.name}
          </h1>
          <div className="num mt-0.5 flex flex-wrap items-center gap-x-3 text-[12px] text-ink-3">
            <span className="font-mono">{mid}</span>
            <span>{lay.dur.toFixed(1)} s</span>
            <Status tone={st.ad ? "ok" : st.built ? "info" : "neutral"}>{isIdea ? "idea, not built yet" : st.ad ? `rendered ${st.rendered_at?.replace("T", " ") ?? ""}` : st.built ? "built, not rendered" : "not built yet"}</Status>
            {dirty && <Status tone="warn">unsaved</Status>}
            {issues.length > 0 && (
              <Status tone="bad" title={issues.join("\n")}>
                {issues.length} thing{issues.length > 1 ? "s" : ""} to fix
              </Status>
            )}
          </div>
        </div>
        <IconButton icon="undo" label="Undo (Ctrl+Z)" onClick={undo} disabled={!hist.current.past.length} className="disabled:opacity-30" />
        <IconButton icon="redo" label="Redo (Ctrl+Shift+Z)" onClick={redo} disabled={!hist.current.future.length} className="disabled:opacity-30" />
        <IconButton icon="magnet" label={magnet ? "Snapping on: edges land on words, cuts and silences" : "Snapping off"} on={magnet} onClick={() => setMagnet((m) => !m)} />
        <IconButton icon="zoomOut" label="Zoom out" onClick={() => zoom(1 / 1.3)} />
        <IconButton icon="zoomIn" label="Zoom in" onClick={() => zoom(1.3)} />
        <Button small variant="ghost" onClick={fit} title="Fit the whole ad">
          Fit
        </Button>
        {data.own_beats && (
          <Button small variant="ghost" onClick={reset} title="Drop your picture changes on this ad and follow the plan again">
            Back to the plan
          </Button>
        )}
        <Button icon="check" onClick={save} disabled={!dirty || working} title="Save the clips and pictures (Ctrl+S): nothing is rendered">
          {busy === "save" ? "Saving…" : "Save"}
        </Button>
        {isIdea ? (
          <Button variant="primary" icon="render" onClick={buildIdea} disabled={working || issues.length > 0} title={`Save, then build this ad from these clips${settings?.auto_render ? " and render it" : ""}. Claude plans the pictures only when you set none.`}>
            {busy === "render" ? "Starting…" : mine.length ? "Building…" : settings?.auto_render ? "Build and render" : "Build this ad"}
          </Button>
        ) : (
          <Button variant="primary" icon="render" onClick={render} disabled={working || issues.length > 0} title="Save, then build and render this ad again under the same file name">
            {busy === "render" ? "Starting…" : mine.length ? "Rendering…" : "Render"}
          </Button>
        )}
      </Toolbar>
      {err && (
        <div className="mb-[10px]">
          <ErrorNote>
            <div className="flex items-start gap-2">
              <span className="min-w-0 flex-1">{err}</span>
              <button type="button" className="shrink-0 text-ink-3 hover:text-ink" aria-label="Dismiss" onClick={() => setErr(null)}>
                <Icon name="x" size={14} />
              </button>
            </div>
          </ErrorNote>
        </div>
      )}
      {mine.length > 0 && <ActiveJobs jobs={mine} openJob={openJob} />}
      {st.warnings.length > 0 && (
        <div className="mb-[10px] px-1 text-[12px] text-warn">
          Last build: {st.warnings.length} placement warning{st.warnings.length > 1 ? "s" : ""} · {st.warnings.join(" · ")}
        </div>
      )}

      <div className="grid min-h-[380px] flex-1 grid-cols-[minmax(200px,250px)_minmax(0,1fr)_minmax(270px,330px)] gap-[10px]">
        <Bin data={data} tab={bin} onTab={setBin} onPicture={(p) => addPicture(p)} onClip={addClip} />
        <div className="relative flex min-h-0 flex-col">
          {st.ad && (
            <div className="absolute top-3 left-1/2 z-20 -translate-x-1/2">
              <Segmented
                small
                value={mode}
                onChange={(m) => {
                  if (m === "rendered") player.pause();
                  setMode(m);
                }}
                options={[
                  { id: "preview", label: "Preview" },
                  { id: "rendered", label: "Rendered ad" },
                ]}
              />
            </div>
          )}
          {mode === "rendered" && st.ad ? (
            <section className="viewer relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[28px]">
              <video key={st.rendered_at ?? ""} src={`/media/${slug}/ad/${mid}?v=${encodeURIComponent(st.rendered_at ?? "")}`} controls playsInline preload="metadata" className="h-full max-h-full object-contain" />
            </section>
          ) : (
            <Stage slug={slug} doc={doc} lay={lay} data={data} player={player} sel={selBeat?.uid ?? null} onSelect={(uid) => select(uid ? { kind: "beat", uid } : null)} onMovePic={(uid, x, bottom) => change(patchBeat(doc, uid, { x, bottom }), false)} onCommit={() => change(docRef.current!, true)} className="min-h-0 flex-1" />
          )}
          {mode === "preview" && <div className="pointer-events-none absolute top-3 right-3 z-10 rounded-full bg-black/45 px-2.5 py-1 text-[10.5px] text-white/70">preview · the render is the truth</div>}
        </div>
        <Glass className="flex min-h-0 flex-col overflow-hidden">
          <div className="flex items-center gap-2 px-4 pt-4 pb-1">
            <Label>{selSeg ? "Clip" : selBeat ? "Picture" : "This ad"}</Label>
            {(selSeg || selBeat) && (
              <button type="button" className="ml-auto text-[11.5px] text-ink-3 hover:text-ink" onClick={() => setSel(null)}>
                the ad
              </button>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {selSeg ? (
              <SegInspector doc={doc} lay={lay} seg={selSeg} data={data} t={t} onChange={edit} onDelete={del} onSplit={split} />
            ) : selBeat ? (
              <BeatInspector doc={doc} lay={lay} b={selBeat} data={data} t={t} onChange={edit} onDelete={del} />
            ) : (
              <AdInspector doc={doc} lay={lay} data={data} issues={issues} />
            )}
          </div>
        </Glass>
      </div>

      <div className="mt-[10px] shrink-0 rounded-[22px] border border-line bg-surface p-2.5">
        <div className="mb-1.5 flex items-center justify-between px-1 text-[12px]">
          <div className="flex items-center gap-3">
            <span className="font-semibold">Timeline</span>
            <Button small variant="ghost" icon="scissors" onClick={split} disabled={!lay.items.length} title="Cut the clip under the playhead (S)">
              Split
            </Button>
            <Button small variant="ghost" icon="trash" onClick={del} disabled={!sel} title="Remove the selected clip or picture (Delete)">
              Remove
            </Button>
            <span className="mx-1 h-4 w-px bg-line-strong" />
            <Button small variant="ghost" onClick={markIn} title="Mark the start of a stretch to cut out, at the playhead (I)">
              Mark in
            </Button>
            <Button small variant="ghost" onClick={markOut} title="Mark the end of the stretch, at the playhead (O)">
              Mark out
            </Button>
            <Button small variant={canCut ? "default" : "ghost"} icon="scissors" onClick={cutOut} disabled={!canCut} title="Take out everything between the marks; the rest closes up (Shift+X)">
              Cut out
            </Button>
            {(marks.in != null || marks.out != null) && (
              <button type="button" className="tc text-[11.5px] text-skim hover:text-ink" onClick={clearMarks} title="Clear the marks (X)">
                {marks.in != null ? tc(marks.in) : "…"} → {marks.out != null ? tc(marks.out) : "…"} ✕
              </button>
            )}
          </div>
          <div className="tc text-[11.5px] text-ink-3">
            {tc(t)} / {tc(lay.dur)}
          </div>
        </div>
        <Tracks slug={slug} doc={doc} lay={lay} data={data} t={t} pps={pps} sel={sel} magnet={magnet} marks={marks} scrollRef={scrollRef} onSeek={seek} onSelect={select} onChange={change} onDropPicture={(lib, r) => addPicture(data.pictures.find((p) => p.id === lib) ?? { id: lib, file: "", url: "", w0: null, h0: null, problem: "", tagged: false, motion: "", keywords: {} }, r)} />
      </div>
    </div>
  );
}
