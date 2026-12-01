// The timeline: a ruler, the Video track (the clips, with a strip of frames, trimmed by their edges and dragged
// to reorder), the Pictures track (the beats: dragged, trimmed, dropped from the bin), the words he says and the
// voice, under one white playhead. Everything a pointer does here goes through the pure functions of model.ts;
// the editor keeps the document and the history.
import { useMemo, useRef, type DragEvent, type PointerEvent as RPointerEvent, type ReactNode, type RefObject } from "react";
import type { TimelineData } from "../api";
import { cx, tc } from "../ui";
import {
  clamp,
  cutPoints,
  F,
  indexAt,
  itemOf,
  layoutOf,
  moveBeat,
  moveSeg,
  remixWords,
  snapF,
  snapNear,
  toRemix,
  trimBeat,
  trimSeg,
  type Doc,
  type Layout,
} from "./model";

export type Sel = { kind: "seg" | "beat"; uid: string } | null;

type Drag =
  | { kind: "scrub" }
  | { kind: "seg-trim"; uid: string; edge: "a0" | "a1"; x0: number; doc0: Doc; t0: number }
  | { kind: "seg-move"; uid: string; x0: number; doc0: Doc; moved: boolean }
  | { kind: "beat-move"; uid: string; x0: number; doc0: Doc; in0: number; len: number; moved: boolean }
  | { kind: "beat-trim"; uid: string; edge: "in" | "out"; x0: number; doc0: Doc; t0: number };

export const GUTTER = 64;
const H = { ruler: 22, video: 72, pics: 48, words: 26, voice: 36 };
export const TRACKS_HEIGHT = H.ruler + H.video + H.pics + H.words + H.voice + 4 * 4 + 12;
const SLACK = 160;
const THUMB_W = 26;
const short = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

function Lane({ label, h, children }: { label: string; h: number; children: ReactNode }) {
  return (
    <>
      <div className="flex items-center justify-end pr-2.5 text-[10.5px] font-medium text-ink-3" style={{ height: h }}>
        {label}
      </div>
      <div className="relative" style={{ height: h }}>
        {children}
      </div>
    </>
  );
}

const roleBg = { hook: "bg-hook", body: "bg-body", cta: "bg-cta" } as const;
const roleName = { hook: "Hook", body: "Body", cta: "CTA" } as const;

export function Tracks({
  slug,
  doc,
  lay,
  data,
  t,
  pps,
  sel,
  magnet,
  marks,
  scrollRef,
  onSeek,
  onSelect,
  onChange,
  onDropPicture,
}: {
  slug: string;
  doc: Doc;
  lay: Layout;
  data: TimelineData;
  t: number;
  pps: number;
  sel: Sel;
  magnet: boolean;
  /** the in / out marks of a stretch to cut out, in the ad's time */
  marks: { in: number | null; out: number | null };
  scrollRef: RefObject<HTMLDivElement | null>;
  onSeek: (r: number) => void;
  onSelect: (s: Sel) => void;
  onChange: (doc: Doc, commit: boolean) => void;
  onDropPicture: (lib: string, r: number) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const skim = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const live = useRef<Doc>(doc);
  live.current = doc;
  const width = Math.max(lay.dur, 1) * pps + SLACK;
  const x = (r: number) => r * pps;
  const timeAt = (clientX: number) => {
    const r = area.current!.getBoundingClientRect();
    return clamp((clientX - r.left) / pps, 0, 1e6);
  };
  const tol = 8 / pps;
  const words = useMemo(() => remixWords(lay, data.sources), [lay, data.sources]);
  const pics = useMemo(() => new Map(data.pictures.map((p) => [p.id, p])), [data.pictures]);
  const cands = useMemo(() => {
    const c = [0, lay.dur];
    for (const it of lay.items) c.push(it.off, it.off + it.len);
    for (const w of words) c.push(w.s, w.e);
    return c;
  }, [lay, words]);

  // the ruler's steps follow the zoom: labels at least 64 px apart
  const step = [0.5, 1, 2, 5, 10, 15, 30, 60].find((s) => s * pps >= 64) ?? 60;
  const ticks: number[] = [];
  for (let s = 0; s <= lay.dur + SLACK / pps; s += step) ticks.push(Math.round(s * 1000) / 1000);
  const minor = step * pps >= 110 ? step / 2 : null;

  const begin = (e: RPointerEvent<HTMLElement>, d: Drag) => {
    e.stopPropagation();
    drag.current = d;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: RPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (skim.current && area.current) {
      const r = area.current.getBoundingClientRect();
      skim.current.style.left = `${e.clientX - r.left}px`;
      skim.current.style.opacity = "1";
    }
    if (!d) return;
    if (d.kind === "scrub") {
      onSeek(snapF(timeAt(e.clientX)));
      return;
    }
    const dx = e.clientX - d.x0 || 0;
    if (d.kind === "seg-trim") {
      const seg = d.doc0.segs.find((s) => s.uid === d.uid);
      if (!seg) return;
      let v = d.t0 + dx / pps;
      if (magnet) v = snapNear(v, cutPoints(data.sources[seg.src]), tol);
      const next = trimSeg(d.doc0, d.uid, d.edge, v, data.sources[seg.src]?.duration);
      onChange(next, false);
      const it = itemOf(layoutOf(next), d.uid);
      if (it) onSeek(d.edge === "a0" ? it.off : Math.max(0, it.off + it.len - F));
      return;
    }
    if (d.kind === "seg-move") {
      if (Math.abs(dx) > 4) d.moved = true;
      if (!d.moved) return;
      const cur = live.current;
      const to = indexAt(layoutOf(cur), timeAt(e.clientX));
      const from = cur.segs.findIndex((s) => s.uid === d.uid);
      if (to >= 0 && to !== from) onChange(moveSeg(cur, d.uid, to), false);
      return;
    }
    if (d.kind === "beat-move") {
      if (Math.abs(dx) > 3) d.moved = true;
      if (!d.moved) return;
      let rIn = d.in0 + dx / pps;
      if (magnet) {
        const a = snapNear(rIn, [...cands, t], tol);
        const b = snapNear(rIn + d.len, [...cands, t], tol) - d.len;
        rIn = Math.abs(a - rIn) <= Math.abs(b - rIn) ? a : b;
      }
      onChange(moveBeat(d.doc0, d.uid, rIn), false);
      return;
    }
    if (d.kind === "beat-trim") {
      let r = d.t0 + dx / pps;
      if (magnet) r = snapNear(r, [...cands, t], tol);
      onChange(trimBeat(d.doc0, d.uid, d.edge, r), false);
    }
  };
  const end = (e: RPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* the capture may be on a child */
    }
    if (d.kind === "scrub") return;
    if ((d.kind === "seg-move" || d.kind === "beat-move") && !d.moved) return;
    onChange(live.current, true);
  };

  const handle = (side: "left" | "right", on: (e: RPointerEvent<HTMLDivElement>) => void, title: string) => (
    <div
      role="slider"
      aria-label={title}
      tabIndex={-1}
      title={title}
      className={cx("absolute inset-y-0 z-20 w-[9px] cursor-ew-resize touch-none", side === "left" ? "left-0" : "right-0")}
      onPointerDown={on}
    >
      <div className={cx("absolute inset-y-[6px] w-[3px] rounded-full bg-white/70", side === "left" ? "left-[3px]" : "right-[3px]")} />
    </div>
  );

  // frame strips: one frame every THUMB_W px, quantised so a zoom change hits the same cached frames
  const q = pps > 120 ? 0.25 : pps > 60 ? 0.5 : 1;
  const thumbs = (src: string, a0: number, a1: number, n: number) =>
    Array.from({ length: n }, (_, i) => {
      const time = Math.round((a0 + ((i + 0.5) * (a1 - a0)) / n) / q) * q;
      const f = Math.max(0, Math.round(time * 30));
      return <img key={i} src={`/media/${slug}/frame/${src}/${f}.jpg?w=96`} alt="" draggable={false} loading="lazy" className="h-full shrink-0 object-cover" style={{ width: THUMB_W }} />;
    });

  return (
    <div className="select-none" style={{ height: TRACKS_HEIGHT + 12 }}>
      <div className="relative flex h-full rounded-[16px] bg-well">
        <div className="shrink-0" style={{ width: GUTTER }}>
          <div className="grid gap-y-[4px] py-1.5" style={{ gridTemplateColumns: `${GUTTER}px 0px` }}>
            {(["", "Video", "Pictures", "Words", "Voice"] as const).map((l, i) => (
              <Lane key={i} label={l} h={[H.ruler, H.video, H.pics, H.words, H.voice][i]}>
                {null}
              </Lane>
            ))}
          </div>
        </div>
        <div
          ref={scrollRef}
          className="relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden rounded-r-[16px]"
          onDragOver={(e: DragEvent) => {
            if (e.dataTransfer.types.includes("text/x-pic")) e.preventDefault();
          }}
          onDrop={(e: DragEvent) => {
            const lib = e.dataTransfer.getData("text/x-pic");
            if (lib) {
              e.preventDefault();
              onDropPicture(lib, timeAt(e.clientX));
            }
          }}
        >
          <div
            ref={area}
            className="relative grid cursor-default gap-y-[4px] py-1.5"
            style={{ width, gridTemplateColumns: "minmax(0,1fr)" }}
            onPointerDown={(e) => {
              onSelect(null);
              begin(e, { kind: "scrub" });
              onSeek(snapF(timeAt(e.clientX)));
            }}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onPointerLeave={() => skim.current && (skim.current.style.opacity = "0")}
          >
            {/* the skimmer and the playhead lie over every lane */}
            <div ref={skim} className="pointer-events-none absolute inset-y-0 z-30 w-px bg-skim opacity-0" />
            <div className="pointer-events-none absolute inset-y-0 z-30 -ml-px w-[2px] bg-playhead shadow-[0_0_0_1px_rgb(0_0_0/0.3)]" style={{ left: x(t) }}>
              <div className="absolute -top-px left-1/2 h-0 w-0 -translate-x-1/2 border-x-[6px] border-t-[8px] border-x-transparent border-t-playhead" />
            </div>
            {/* the stretch marked to cut out */}
            {marks.in != null && marks.out != null && marks.out > marks.in && <div className="pointer-events-none absolute inset-y-0 z-[6] border-x border-skim/80 bg-skim/15" style={{ left: x(marks.in), width: (marks.out - marks.in) * pps }} />}
            {marks.in != null && (
              <div className="pointer-events-none absolute inset-y-0 z-[7] w-px bg-skim" style={{ left: x(marks.in) }}>
                <span className="tc absolute top-[3px] left-[2px] rounded-[3px] bg-skim px-1 text-[9px] leading-[13px] font-bold text-white">I</span>
              </div>
            )}
            {marks.out != null && (
              <div className="pointer-events-none absolute inset-y-0 z-[7] w-px bg-skim" style={{ left: x(marks.out) }}>
                <span className="tc absolute top-[3px] right-[2px] rounded-[3px] bg-skim px-1 text-[9px] leading-[13px] font-bold text-white">O</span>
              </div>
            )}
            {lay.tBody > 0 && <div className="pointer-events-none absolute inset-y-0 z-[5] w-px bg-hook/70" style={{ left: x(lay.tBody) }} title="hook → body: the first transition" />}
            {lay.tCta != null && <div className="pointer-events-none absolute inset-y-0 z-[5] w-px bg-cta/70" style={{ left: x(lay.tCta) }} title="body → CTA: the second transition" />}

            {/* ruler */}
            <div className="relative border-b border-line" style={{ height: H.ruler }}>
              {ticks.map((s) => (
                <div key={s} className="absolute bottom-0" style={{ left: x(s) }}>
                  <div className="h-[7px] w-px bg-ink-3" />
                  <div className="tc absolute bottom-[8px] left-[3px] text-[9.5px] text-ink-3">{step < 1 ? s.toFixed(1) : short(s)}</div>
                </div>
              ))}
              {minor && ticks.map((s) => <div key={`m${s}`} className="absolute bottom-0 h-[3px] w-px bg-ink-4" style={{ left: x(s + minor) }} />)}
            </div>

            {/* video */}
            <div className="relative" style={{ height: H.video }}>
              {lay.items.map((it) => {
                const left = x(it.off);
                const w = Math.max(2, it.len * pps);
                const chosen = sel?.kind === "seg" && sel.uid === it.seg.uid;
                const n = Math.min(80, Math.max(1, Math.floor(w / THUMB_W)));
                const src = data.sources[it.seg.src];
                return (
                  <div
                    key={it.seg.uid}
                    className={cx("clip absolute inset-y-[4px] cursor-grab overflow-hidden bg-surface-2 ring-2", chosen ? "ring-sel" : "ring-black/40")}
                    style={{ left, width: w }}
                    title={`${roleName[it.seg.role]} · ${src?.label ?? it.seg.src} ${it.a0.toFixed(2)}–${it.a1.toFixed(2)} s · ${it.len.toFixed(2)} s. Drag to reorder, drag an edge to trim.`}
                    onPointerDown={(e) => {
                      onSelect({ kind: "seg", uid: it.seg.uid });
                      begin(e, { kind: "seg-move", uid: it.seg.uid, x0: e.clientX, doc0: live.current, moved: false });
                    }}
                  >
                    <div className={cx("absolute inset-x-0 top-0 flex h-[18px] items-center gap-1.5 overflow-hidden px-2 text-[10.5px] font-semibold whitespace-nowrap text-black/80", roleBg[it.seg.role])}>
                      <span>{roleName[it.seg.role]}</span>
                      <span className="opacity-70">{src?.label ?? it.seg.src}</span>
                      <span className="num ml-auto opacity-70">{it.len.toFixed(1)} s</span>
                      {it.carrying && it.seg.role !== "body" && <span className="opacity-70">pictures</span>}
                    </div>
                    <div className="absolute inset-x-0 top-[18px] bottom-0 flex overflow-hidden bg-black">{w >= THUMB_W && thumbs(it.seg.src, it.a0, it.a1, n)}</div>
                    {handle("left", (e) => begin(e, { kind: "seg-trim", uid: it.seg.uid, edge: "a0", x0: e.clientX, doc0: live.current, t0: it.seg.a0 }), "Trim the start")}
                    {handle("right", (e) => begin(e, { kind: "seg-trim", uid: it.seg.uid, edge: "a1", x0: e.clientX, doc0: live.current, t0: it.seg.a1 }), "Trim the end")}
                  </div>
                );
              })}
              {!lay.items.length && <div className="absolute inset-y-[4px] left-0 flex items-center px-3 text-[12px] text-ink-4">no clips: add some from the Clips bin</div>}
            </div>

            {/* pictures */}
            <div className="relative" style={{ height: H.pics }}>
              {lay.items.map((it) => it.carrying && <div key={it.seg.uid} className="absolute inset-y-[3px] rounded-[6px] bg-white/[0.035]" style={{ left: x(it.off), width: Math.max(0, it.len * pps) }} />)}
              {doc.beats.map((b) => {
                const it = itemOf(lay, b.seg);
                if (!it) return null;
                const inR = toRemix(it, b.in);
                const outR = toRemix(it, b.out);
                const left = x(inR);
                const w = Math.max(8, (outR - inR) * pps);
                const pic = pics.get(b.lib);
                const chosen = sel?.kind === "beat" && sel.uid === b.uid;
                const bad = !it.carrying;
                return (
                  <div
                    key={b.uid}
                    className={cx("clip absolute inset-y-[5px] flex cursor-grab items-center gap-1.5 overflow-hidden px-2 text-[11px] ring-2", bad ? "bg-bad/25" : "bg-accent-soft", chosen ? "ring-sel" : bad ? "ring-bad/70" : "ring-black/40")}
                    style={{ left, width: w }}
                    title={`${b.lib} ${inR.toFixed(2)}–${outR.toFixed(2)} s${bad ? " · this clip carries no pictures" : ""}. Drag to move, drag an edge to trim.`}
                    onPointerDown={(e) => {
                      onSelect({ kind: "beat", uid: b.uid });
                      begin(e, { kind: "beat-move", uid: b.uid, x0: e.clientX, doc0: live.current, in0: inR, len: outR - inR, moved: false });
                    }}
                  >
                    {pic && !pic.problem && <img src={pic.url} alt="" draggable={false} className="h-[30px] w-[30px] shrink-0 object-contain" />}
                    <span className="truncate font-mono text-ink-2">{b.lib}</span>
                    {b.keys.map((k, i) => (
                      <i key={`k${i}`} className="absolute bottom-[3px] h-[6px] w-[6px] rotate-45 bg-accent-text" style={{ left: (toRemix(it, k) - inR) * pps - 3 }} title={`pop at ${toRemix(it, k).toFixed(2)} s`} />
                    ))}
                    {b.breathe.map((k, i) => (
                      <i key={`b${i}`} className="absolute bottom-[3px] h-[6px] w-[6px] rounded-full bg-info" style={{ left: (toRemix(it, k) - inR) * pps - 3 }} title={`swell at ${toRemix(it, k).toFixed(2)} s`} />
                    ))}
                    {b.shake.map((k, i) => (
                      <i key={`s${i}`} className="absolute bottom-[3px] h-[6px] w-[6px] bg-warn" style={{ left: (toRemix(it, k) - inR) * pps - 3 }} title={`shudder at ${toRemix(it, k).toFixed(2)} s`} />
                    ))}
                    {handle("left", (e) => begin(e, { kind: "beat-trim", uid: b.uid, edge: "in", x0: e.clientX, doc0: live.current, t0: inR }), "Picture start")}
                    {handle("right", (e) => begin(e, { kind: "beat-trim", uid: b.uid, edge: "out", x0: e.clientX, doc0: live.current, t0: outR }), "Picture end")}
                  </div>
                );
              })}
              {!doc.beats.length && <div className="pointer-events-none absolute inset-y-[5px] left-0 flex items-center px-3 text-[11.5px] text-ink-4">drop a picture here, or click one in the bin to add it at the playhead</div>}
            </div>

            {/* words */}
            <div className="relative" style={{ height: H.words }}>
              {words.map((w, i) => {
                const left = x(w.s);
                const ww = Math.max(1, (w.e - w.s) * pps);
                return (
                  <button
                    key={i}
                    type="button"
                    dir="rtl"
                    title={`${w.w} · ${tc(w.s)}${w.p < 0.5 ? " · unsure" : ""}`}
                    className={cx("absolute inset-y-[3px] overflow-hidden rounded-[4px] px-[3px] text-[11px] leading-[20px] whitespace-nowrap text-ink-2 hover:bg-white/[0.22]", w.p < 0.5 ? "bg-white/[0.07]" : "bg-white/[0.13]")}
                    style={{ left, width: ww }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onSelect(null);
                      onSeek(snapF(w.s));
                    }}
                  >
                    {ww > 16 ? w.w : ""}
                  </button>
                );
              })}
              {!words.length && <div className="absolute inset-y-[3px] left-0 flex items-center px-3 text-[11px] text-ink-4">the words appear once the sources are transcribed</div>}
            </div>

            {/* voice */}
            <div className="relative" style={{ height: H.voice }}>
              {lay.items.map((it) => {
                const src = data.sources[it.seg.src];
                const c = src?.rms;
                const left = x(it.off);
                const w = Math.max(0, it.len * pps);
                let path: string | null = null;
                let n = 0;
                if (c) {
                  const i0 = Math.max(0, Math.floor(it.a0 / c.hop));
                  const i1 = Math.min(c.db.length, Math.ceil(it.a1 / c.hop));
                  n = Math.max(1, i1 - i0);
                  const stride = Math.max(1, Math.floor(n / Math.max(1, w / 2)));
                  const top: string[] = [];
                  const bot: string[] = [];
                  for (let i = i0; i < i1; i += stride) {
                    let m = -90;
                    for (let k = i; k < Math.min(i1, i + stride); k++) m = Math.max(m, c.db[k]);
                    const hh = clamp((m + 60) / 60, 0, 1) * 48;
                    top.push(`L${i - i0} ${(50 - hh).toFixed(1)}`);
                    bot.unshift(`L${i - i0} ${(50 + hh).toFixed(1)}`);
                  }
                  path = `M0 50 ${top.join(" ")} L${n} 50 ${bot.join(" ")} Z`;
                }
                return (
                  <div key={it.seg.uid} className="clip absolute inset-y-[3px] overflow-hidden bg-audio" style={{ left, width: w }}>
                    {src?.silences
                      .filter(([a, b]) => b > it.a0 && a < it.a1)
                      .map(([a, b], i) => (
                        <div key={i} className="absolute inset-y-0 bg-black/35" style={{ left: (clamp(a, it.a0, it.a1) - it.a0) * pps, width: Math.max(1, (clamp(b, it.a0, it.a1) - clamp(a, it.a0, it.a1)) * pps) }} title={`silence ${a.toFixed(2)}–${b.toFixed(2)} s in ${src.label}: a place to cut`} />
                      ))}
                    {path && (
                      <svg viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full text-audio-wave">
                        <path d={path} fill="currentColor" opacity="0.9" />
                      </svg>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
