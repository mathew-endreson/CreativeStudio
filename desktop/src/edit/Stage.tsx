// The editor's preview: the sources played back to back as the ad cuts them, the pictures animated in front of the
// speaker as asset_motion.js does, the camel whip at the joins. An approximation of the render (no picture holds,
// no light sweep, no sound accents), live for every change: the render stays the truth.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { TimelineData } from "../api";
import { Icon } from "../icons";
import { cx, tc } from "../ui";
import { camera, clamp, FPS, fromRemix, indexAt, itemOf, picBox, picMotion, snapF, toRemix, type Doc, type Layout } from "./model";

export type Player = ReturnType<typeof usePlayer>;

/** The ad's clock over several source videos: one <video> per source, the one under the playhead plays, the next
 *  one is pre-seeked; at a cut the clock jumps to the next clip. */
export function usePlayer(lay: Layout) {
  const vids = useRef<Record<string, HTMLVideoElement | null>>({});
  const st = useRef({ t: 0, idx: 0, playing: false, lay });
  st.current.lay = lay;
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const bind = useCallback(
    (k: string) => (el: HTMLVideoElement | null) => {
      vids.current[k] = el;
    },
    [],
  );
  const hush = (except: string | null) => {
    for (const [k, v] of Object.entries(vids.current)) {
      if (!v || k === except) continue;
      if (!v.paused) v.pause();
      v.muted = true;
    }
  };
  const seek = useCallback((r: number) => {
    const s = st.current;
    const r2 = clamp(r, 0, Math.max(0, s.lay.dur));
    const idx = indexAt(s.lay, r2);
    s.t = r2;
    s.idx = idx;
    setT(r2);
    const it = s.lay.items[idx];
    if (!it) return;
    const v = vids.current[it.seg.src];
    hush(it.seg.src);
    if (!v) return;
    v.muted = false;
    const want = fromRemix(it, r2) + 0.001;
    if (Math.abs(v.currentTime - want) > 0.02) v.currentTime = want;
    if (s.playing && v.paused) void v.play().catch(() => {});
  }, []);
  const pause = useCallback(() => {
    const s = st.current;
    s.playing = false;
    setPlaying(false);
    hush(null);
  }, []);
  const play = useCallback(() => {
    const s = st.current;
    if (!s.lay.items.length) return;
    if (s.t >= s.lay.dur - 0.02) seek(0);
    s.playing = true;
    setPlaying(true);
    const it = s.lay.items[s.idx];
    const v = it && vids.current[it.seg.src];
    if (v) {
      v.muted = false;
      void v.play().catch(() => {});
    }
  }, [seek]);
  const toggle = useCallback(() => (st.current.playing ? pause() : play()), [pause, play]);
  const step = useCallback(
    (n: number) => {
      pause();
      seek(snapF(st.current.t + n / FPS));
    },
    [pause, seek],
  );
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const s = st.current;
      if (s.playing) {
        const it = s.lay.items[s.idx];
        const v = it && vids.current[it.seg.src];
        if (it && v) {
          if (v.currentTime >= it.a1 - 0.015 || v.ended) {
            const nx = s.lay.items[s.idx + 1];
            if (nx) seek(nx.off);
            else {
              s.playing = false;
              v.pause();
              setPlaying(false);
              s.t = s.lay.dur;
              setT(s.t);
            }
          } else {
            s.t = it.off + (v.currentTime - it.a0);
            setT(s.t);
            const nx = s.lay.items[s.idx + 1];
            if (nx && nx.seg.src !== it.seg.src) {
              const nv = vids.current[nx.seg.src];
              if (nv && nv.readyState >= 1 && !nv.seeking && Math.abs(nv.currentTime - nx.a0) > 0.05) nv.currentTime = nx.a0 + 0.001;
            }
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [seek]);
  return { t, playing, seek, play, pause, toggle, step, bind };
}

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

type Drag = { uid: string; x0: number; y0: number; x: number; bottom: number; w: number; h: number };

/** The 1080x1920 world scaled into its box; the pictures can be dragged to move them (x and bottom edge). */
export function Stage({
  slug,
  doc,
  lay,
  data,
  player,
  sel,
  onSelect,
  onMovePic,
  onCommit,
  className,
}: {
  slug: string;
  doc: Doc;
  lay: Layout;
  data: TimelineData;
  player: Player;
  sel: string | null;
  onSelect: (uid: string | null) => void;
  onMovePic: (uid: string, x: number, bottom: number) => void;
  onCommit: () => void;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(box);
  const s = Math.max(0.01, Math.min(w / 1080, h / 1920));
  const t = player.t;
  const srcs = [...new Set(doc.segs.map((x) => x.src))];
  const active = lay.items[indexAt(lay, t)]?.seg.src;
  const cam = camera(t, lay);
  const pics = new Map(data.pictures.map((p) => [p.id, p]));
  const drag = useRef<Drag | null>(null);
  const L = data.layout;

  return (
    <section className={cx("viewer relative flex min-h-0 flex-col overflow-hidden rounded-[28px]", className)}>
      <div ref={box} className="relative min-h-0 flex-1" onPointerDown={() => onSelect(null)}>
        <div className="absolute top-1/2 left-1/2 overflow-hidden bg-black" style={{ width: 1080, height: 1920, transform: `translate(-50%,-50%) scale(${s})` }}>
          <div className="absolute inset-0" style={{ transform: `scale(${cam.scale})`, transformOrigin: "50% 32%", filter: cam.blur > 0.05 ? `blur(${cam.blur}px)` : undefined }} onClick={player.toggle}>
            {srcs.map((k) => (
              <video key={k} ref={player.bind(k)} src={`/media/${slug}/src/${k}`} preload="auto" playsInline muted className="absolute inset-0 h-full w-full object-cover" style={{ visibility: k === active ? "visible" : "hidden" }} />
            ))}
            {!lay.items.length && <div className="absolute inset-0 grid place-items-center text-[40px] text-white/40">no clips</div>}
          </div>
          <div className="absolute inset-0" dir="ltr">
            {doc.beats.map((b) => {
              const it = itemOf(lay, b.seg);
              const pic = pics.get(b.lib);
              if (!it || !pic || !pic.w0 || !pic.h0) return null;
              const inR = toRemix(it, b.in);
              const outR = toRemix(it, b.out);
              const mv = (k: number) => toRemix(it, k);
              const m = picMotion(inR, outR, b.keys.map(mv), b.breathe.map(mv), b.shake.map(mv), t);
              const chosen = sel === b.uid;
              if (!m.show && !chosen) return null;
              const g = picBox(pic.w0, pic.h0, b, L);
              return (
                <div
                  key={b.uid}
                  role="button"
                  aria-label={`picture ${b.lib}: drag to move it`}
                  tabIndex={-1}
                  className="absolute touch-none"
                  style={{
                    left: g.x,
                    top: g.top,
                    width: g.w,
                    height: g.h,
                    opacity: m.show ? m.opacity : 0.35,
                    transform: `translateY(${m.y}px) rotate(${m.rot}deg) scale(${m.scale})`,
                    transformOrigin: "50% 88%",
                    filter: m.blur > 0.2 ? `blur(${m.blur}px)` : undefined,
                    cursor: "move",
                    borderRadius: 8,
                    boxShadow: chosen ? "0 0 0 6px var(--sel)" : undefined,
                  }}
                  onPointerDown={(e: RPointerEvent<HTMLDivElement>) => {
                    e.stopPropagation();
                    onSelect(b.uid);
                    drag.current = { uid: b.uid, x0: e.clientX, y0: e.clientY, x: g.x, bottom: g.top + g.h, w: g.w, h: g.h };
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    const d = drag.current;
                    if (!d || d.uid !== b.uid) return;
                    const x = clamp(Math.round(d.x + (e.clientX - d.x0) / s), L.edge - 100, 1080 - d.w - L.edge + 100);
                    const bottom = clamp(Math.round(d.bottom + (e.clientY - d.y0) / s), d.h + 40, 1900);
                    onMovePic(b.uid, x, bottom);
                  }}
                  onPointerUp={(e) => {
                    if (drag.current?.uid !== b.uid) return;
                    drag.current = null;
                    e.currentTarget.releasePointerCapture(e.pointerId);
                    onCommit();
                  }}
                >
                  <img
                    src={pic.url}
                    alt=""
                    draggable={false}
                    className="h-full w-full object-contain"
                    style={{
                      transform: `translateX(${m.pX}px) rotate(${m.pRot}deg) scale(${m.pScale})${b.mirror ? " scaleX(-1)" : ""}`,
                      transformOrigin: "50% 62%",
                      filter: "drop-shadow(0 20px 24px rgba(0,0,0,0.34)) drop-shadow(0 3px 6px rgba(0,0,0,0.22))",
                    }}
                  />
                </div>
              );
            })}
          </div>
          <div className="pointer-events-none absolute inset-0" style={{ opacity: cam.flash, mixBlendMode: "screen", background: "radial-gradient(85% 60% at 50% 38%, rgb(255,240,205) 0%, rgb(255,205,120) 75%)" }} />
        </div>
      </div>
      <Transport player={player} dur={lay.dur} />
    </section>
  );
}

function Transport({ player, dur }: { player: Player; dur: number }) {
  const { t, playing, seek, toggle, step } = player;
  const bar = useRef<HTMLDivElement>(null);
  const down = useRef(false);
  const at = (x: number) => {
    const r = bar.current!.getBoundingClientRect();
    return snapF(clamp((x - r.left) / r.width, 0, 1) * dur);
  };
  const ctl = "press grid h-[34px] w-[34px] place-items-center rounded-full text-white/85 hover:bg-white/[0.12] hover:text-white";
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-3">
      <div className="player-bar pointer-events-auto flex items-center gap-1 py-1 pr-3 pl-3">
        <span className="tc w-[82px] text-[11px] text-white/70" title={`${t.toFixed(3)} s · frame ${Math.round(t * FPS)}`}>
          {tc(t, FPS)}
        </span>
        <button type="button" onClick={() => step(-1)} title="One frame back (←)" aria-label="One frame back" className={ctl}>
          <Icon name="stepBack" size={14} />
        </button>
        <button type="button" onClick={toggle} title="Play / pause (Space)" aria-label={playing ? "Pause" : "Play"} className={cx(ctl, "text-white")}>
          <Icon name={playing ? "pause" : "play"} size={16} />
        </button>
        <button type="button" onClick={() => step(1)} title="One frame forward (→)" aria-label="One frame forward" className={ctl}>
          <Icon name="stepFwd" size={14} />
        </button>
        <div
          ref={bar}
          role="slider"
          aria-label="Position"
          aria-valuemin={0}
          aria-valuemax={Math.round(dur)}
          aria-valuenow={Math.round(t)}
          className="relative mx-2 h-[6px] w-[120px] cursor-pointer rounded-full bg-white/[0.18]"
          onPointerDown={(e) => {
            down.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            seek(at(e.clientX));
          }}
          onPointerMove={(e) => down.current && seek(at(e.clientX))}
          onPointerUp={() => (down.current = false)}
        >
          <div className="absolute inset-y-0 left-0 rounded-full bg-white/85" style={{ width: `${dur ? Math.min(100, (t / dur) * 100) : 0}%` }} />
        </div>
        <span className="tc w-[82px] text-right text-[11px] text-white/50">{tc(dur, FPS)}</span>
      </div>
    </div>
  );
}
