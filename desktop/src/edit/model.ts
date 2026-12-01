// The timeline editor's document: an ad's clips (segments of the sources, in source time) and its pictures (beats
// in source time, each tied to one clip), with the pure functions that lay them out in the ad's own time, move
// and trim them the way a magnetic timeline does, and compute the preview's motion. The engine's timeline.py
// validates the same rules on save; map_beats.py uses the same frame-snapped offsets at build.
import type { TimelineData, TimelineSave, TLLayout, TLSource } from "../api";

export const FPS = 30;
export const F = 1 / FPS;
/** map_beats.py: a picture sits this far inside its clip, and this far before its end. */
export const IN_PAD = 0.2;
export const OUT_PAD = 0.25;
/** the shortest picture the editor keeps, and the length of a new one */
export const MIN_PIC = 0.5;
export const PIC_LEN = 2.5;

export type Role = "hook" | "body" | "cta";
export type Side = "C" | "L" | "R";
/** One clip: a span of a source. `pics` = it carries pictures (a body clip in the mix's `body` list; the hook only
 *  when it is lifted from a body; the CTA only when body and CTA are one take). */
export type Seg = { uid: string; src: string; a0: number; a1: number; v0: number | null; v1: number | null; role: Role; pics: boolean };
/** One picture: a library id shown from `in` to `out` (source time of its clip), with its key moments. */
export type Beat = {
  uid: string;
  lib: string;
  side: Side;
  seg: string;
  in: number;
  out: number;
  keys: number[];
  breathe: number[];
  shake: number[];
  bottom: number | null;
  size: number | null;
  x: number | null;
  mirror: boolean;
};
export type Doc = { segs: Seg[]; beats: Beat[] };

let counter = 0;
export const uid = (prefix: string) => `${prefix}${(++counter).toString(36)}${Date.now().toString(36).slice(-4)}`;
export const snapF = (t: number) => Math.round(t * FPS) / FPS;
export const r3 = (t: number) => Math.round(t * 1000) / 1000;
export const r4 = (t: number) => Math.round(t * 10000) / 10000;
export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** A clip laid out in the ad: its offset, frame-snapped bounds and length (map_beats.timeline). */
export type Placed = { seg: Seg; i: number; off: number; a0: number; a1: number; len: number; carrying: boolean };
export type Layout = { items: Placed[]; dur: number; tBody: number; tCta: number | null; jumps: number[] };
export const EMPTY_LAYOUT: Layout = { items: [], dur: 0, tBody: 0, tCta: null, jumps: [] };

export const carries = (doc: Doc, i: number) => {
  const s = doc.segs[i];
  return s.role === "hook" ? i === 0 && s.pics : s.pics;
};

export function layoutOf(doc: Doc): Layout {
  let t = 0;
  const items: Placed[] = doc.segs.map((seg, i) => {
    const a0 = snapF(seg.a0);
    const a1 = snapF(seg.a1);
    const len = Math.max(0, a1 - a0);
    const it = { seg, i, off: t, a0, a1, len, carrying: carries(doc, i) };
    t += len;
    return it;
  });
  const firstBody = items.findIndex((x) => x.seg.role !== "hook");
  const last = items.length - 1;
  const ctaIdx = last >= 0 && items[last].seg.role === "cta" ? last : null;
  return {
    items,
    dur: t,
    tBody: firstBody >= 0 ? items[firstBody].off : t,
    tCta: ctaIdx != null ? items[ctaIdx].off : null,
    jumps: items.filter((x) => x.i > 0 && x.i !== firstBody && x.i !== ctaIdx).map((x) => x.off),
  };
}

export const itemOf = (lay: Layout, segUid: string) => lay.items.find((x) => x.seg.uid === segUid) ?? null;
export function indexAt(lay: Layout, r: number) {
  for (const it of lay.items) if (r < it.off + it.len) return it.i;
  return lay.items.length - 1;
}
export const itemAt = (lay: Layout, r: number): Placed | null => lay.items[indexAt(lay, r)] ?? null;
/** source time of a clip -> the ad's time, and back */
export const toRemix = (it: Placed, s: number) => it.off + (s - it.a0);
export const fromRemix = (it: Placed, r: number) => it.a0 + (r - it.off);
/** where a picture may sit in a clip, in source time */
export const picRange = (it: Placed): [number, number] => [it.a0 + IN_PAD, it.a1 - OUT_PAD];

// ------------------------------------------------------------------ the engine's shape <-> the document

export function fromServer(d: TimelineData): Doc {
  const n = d.segs.length;
  const firstBody = d.body.length ? Math.max(1, Math.min(...d.body)) : Math.min(1, Math.max(0, n - 1));
  const ctaIdx = d.cta != null && d.cta === n - 1 && d.cta >= firstBody ? d.cta : null;
  const segs: Seg[] = d.segs.map((s, i) => {
    const role: Role = i < firstBody ? "hook" : i === ctaIdx ? "cta" : "body";
    const pics = role === "hook" ? i === 0 && d.hook_beats : d.body.includes(i);
    return { uid: uid("s"), src: s.src, a0: s.a0, a1: s.a1, v0: s.v0 ?? null, v1: s.v1 ?? null, role, pics };
  });
  const beats: Beat[] = d.beats
    .filter((b) => segs[b.seg])
    .map((b) => ({
      uid: uid("b"),
      lib: b.lib,
      side: (b.side as Side) || "C",
      seg: segs[b.seg].uid,
      in: b.in,
      out: b.out,
      keys: [...(b.keys ?? [])],
      breathe: [...(b.breathe ?? [])],
      shake: [...(b.shake ?? [])],
      bottom: b.bottom ?? null,
      size: b.size ?? null,
      x: b.x ?? null,
      mirror: !!b.mirror,
    }));
  return { segs, beats };
}

export function toServer(doc: Doc): TimelineSave {
  const idx = new Map(doc.segs.map((s, i) => [s.uid, i] as const));
  const cta = doc.segs.findIndex((s) => s.role === "cta");
  return {
    segs: doc.segs.map(({ src, a0, a1, v0, v1 }) => ({ src, a0: r4(a0), a1: r4(a1), v0, v1 })),
    body: doc.segs.map((s, i) => (s.role !== "hook" && s.pics ? i : -1)).filter((i) => i >= 0),
    cta: cta >= 0 ? cta : null,
    hook_beats: doc.segs[0]?.role === "hook" && !!doc.segs[0]?.pics,
    beats: doc.beats
      .filter((b) => idx.has(b.seg))
      .map((b) => ({
        lib: b.lib,
        side: b.side,
        seg: idx.get(b.seg)!,
        in: r3(b.in),
        out: r3(b.out),
        keys: b.keys.map(r3),
        breathe: b.breathe.map(r3),
        shake: b.shake.map(r3),
        bottom: b.bottom,
        size: b.size,
        x: b.x,
        mirror: b.mirror,
      })),
  };
}

/** What stops a save, in the user's words (the engine checks the same). */
export function problems(doc: Doc, sources: Record<string, TLSource>): string[] {
  const out: string[] = [];
  const n = doc.segs.length;
  if (n < 2) out.push("An ad needs at least two clips: a hook and a body.");
  if (n && doc.segs[0].role !== "hook") out.push("The first clip is the hook.");
  const firstNon = doc.segs.findIndex((s) => s.role !== "hook");
  if (firstNon >= 0 && doc.segs.slice(firstNon).some((s) => s.role === "hook")) out.push("Hook clips come first, before the body.");
  const ctas = doc.segs.filter((s) => s.role === "cta").length;
  if (ctas > 1 || (ctas === 1 && doc.segs[n - 1].role !== "cta")) out.push("The CTA is one clip, the last one.");
  if (n && !doc.segs.some((s) => s.role !== "hook" && s.pics)) out.push("At least one body clip carries the pictures (switch Pictures on in its inspector).");
  const lay = layoutOf(doc);
  const byClip = new Map<string, Beat[]>();
  for (const b of doc.beats) {
    const it = itemOf(lay, b.seg);
    if (!it) continue;
    if (!it.carrying) out.push(`The picture ${b.lib} sits on clip ${it.i + 1}, which carries no pictures.`);
    byClip.set(b.seg, [...(byClip.get(b.seg) ?? []), b]);
  }
  for (const [segUid, bs] of byClip) {
    const it = itemOf(lay, segUid)!;
    const s = [...bs].sort((a, b) => a.in - b.in);
    for (let k = 1; k < s.length; k++) if (s[k].in < s[k - 1].out - 1e-6) out.push(`Two pictures overlap in clip ${it.i + 1} (${s[k - 1].lib}, ${s[k].lib}): one picture at a time.`);
  }
  doc.segs.forEach((s, i) => {
    const d = sources[s.src]?.duration;
    if (d != null && s.a1 > d + 0.04) out.push(`Clip ${i + 1} ends after the end of ${sources[s.src]?.label ?? s.src}.`);
    if (s.a1 - s.a0 < F - 1e-6) out.push(`Clip ${i + 1} is shorter than a frame.`);
  });
  return out;
}

// ------------------------------------------------------------------ clips

/** After a clip changed: every picture inside its clip's range (shifted, then shortened), gone when its clip is
 *  gone or the room is shorter than MIN_PIC; key moments that fell outside go too. */
export function normalizeBeats(doc: Doc): Doc {
  const lay = layoutOf(doc);
  const beats: Beat[] = [];
  for (const b of doc.beats) {
    const it = itemOf(lay, b.seg);
    if (!it) continue;
    const [lo, hi] = picRange(it);
    if (hi - lo < MIN_PIC) continue;
    const len = Math.min(b.out - b.in, hi - lo);
    const tin = clamp(b.in, lo, hi - len);
    const tout = tin + len;
    if (tout - tin < MIN_PIC - 1e-6) continue;
    const inside = (k: number) => k >= tin - 1e-6 && k <= tout + 1e-6;
    beats.push({ ...b, in: r3(tin), out: r3(tout), keys: b.keys.filter(inside), breathe: b.breathe.filter(inside), shake: b.shake.filter(inside) });
  }
  return { ...doc, beats };
}

/** Only the first clip may carry pictures as a hook (map_beats' hook pass is segment 0). */
const fixHooks = (doc: Doc): Doc => ({ ...doc, segs: doc.segs.map((s, i) => (s.role === "hook" && i > 0 && s.pics ? { ...s, pics: false } : s)) });

export function trimSeg(doc: Doc, segUid: string, edge: "a0" | "a1", t: number, srcDur: number | null | undefined): Doc {
  const segs = doc.segs.map((s) => {
    if (s.uid !== segUid) return s;
    if (edge === "a0") {
      const a0 = clamp(snapF(t), 0, snapF(s.a1) - F);
      return { ...s, a0, v0: s.v0 != null && s.v0 < a0 ? null : s.v0 };
    }
    const hi = srcDur != null ? snapF(srcDur) : Infinity;
    const a1 = clamp(snapF(t), snapF(s.a0) + F, hi);
    return { ...s, a1, v1: s.v1 != null && s.v1 > a1 ? null : s.v1 };
  });
  return normalizeBeats({ ...doc, segs });
}

export function patchSeg(doc: Doc, segUid: string, p: Partial<Pick<Seg, "a0" | "a1" | "v0" | "v1" | "pics">>): Doc {
  return normalizeBeats(fixHooks({ ...doc, segs: doc.segs.map((s) => (s.uid === segUid ? { ...s, ...p } : s)) }));
}

/** Move a clip to another place among the clips of its role (hooks stay first, the CTA last). */
export function moveSeg(doc: Doc, segUid: string, to: number): Doc {
  const i = doc.segs.findIndex((s) => s.uid === segUid);
  if (i < 0) return doc;
  const role = doc.segs[i].role;
  const g0 = doc.segs.findIndex((s) => s.role === role);
  let g1 = g0;
  while (g1 + 1 < doc.segs.length && doc.segs[g1 + 1].role === role) g1++;
  to = clamp(to, g0, g1);
  if (to === i) return doc;
  const segs = [...doc.segs];
  const [s] = segs.splice(i, 1);
  segs.splice(to, 0, s);
  return fixHooks({ ...doc, segs });
}

/** Give a clip another role: it moves to that role's place (hooks first, body, the CTA last; an earlier CTA
 *  becomes body). */
export function setRole(doc: Doc, segUid: string, role: Role): Doc {
  const cur = doc.segs.find((s) => s.uid === segUid);
  if (!cur || cur.role === role) return doc;
  let segs = doc.segs.filter((s) => s.uid !== segUid);
  const s: Seg = { ...cur, role, pics: role === "body" };
  if (role === "cta") {
    segs = segs.map((x) => (x.role === "cta" ? { ...x, role: "body" as Role, pics: true } : x));
    segs.push(s);
  } else if (role === "hook") {
    const k = segs.findIndex((x) => x.role !== "hook");
    segs.splice(k < 0 ? segs.length : k, 0, s);
  } else {
    const k = segs.findIndex((x) => x.role === "cta");
    segs.splice(k < 0 ? segs.length : k, 0, s);
  }
  return normalizeBeats(fixHooks({ ...doc, segs }));
}

/** Cut the clip under the ad's time r in two. The CTA's first half becomes body; a hook's second half carries
 *  nothing (only clip 1 may). Pictures stay with the half that holds their start. */
export function splitSeg(doc: Doc, r: number): Doc | null {
  const lay = layoutOf(doc);
  const it = itemAt(lay, r);
  if (!it) return null;
  const ts = snapF(fromRemix(it, r));
  if (ts - it.a0 < F - 1e-6 || it.a1 - ts < F - 1e-6) return null;
  const s = it.seg;
  const bUid = uid("s");
  const A: Seg = { ...s, a1: ts, v1: s.v1 != null && s.v1 <= ts ? s.v1 : null, role: s.role === "cta" ? "body" : s.role, pics: s.role === "cta" ? false : s.pics };
  const B: Seg = { ...s, uid: bUid, a0: ts, v0: s.v0 != null && s.v0 >= ts ? s.v0 : null, pics: s.role === "hook" ? false : s.pics };
  const segs = doc.segs.flatMap((x) => (x.uid === s.uid ? [A, B] : [x]));
  const beats = doc.beats.map((b) => (b.seg === s.uid && b.in >= ts ? { ...b, seg: bUid } : b));
  return normalizeBeats({ ...doc, segs, beats });
}

/** Take the stretch a..b of the ad out (the CapCut cut: mark in, mark out, remove). Clips inside it go, clips
 *  it crosses are trimmed, a clip it sits in is cut in two; the pictures keep their clips or go with the stretch.
 *  null when nothing would change. */
export function removeRange(doc: Doc, a: number, b: number): Doc | null {
  const lay = layoutOf(doc);
  a = Math.max(0, a);
  b = Math.min(lay.dur, b);
  if (b - a < F - 1e-6) return null;
  const segs: Seg[] = [];
  const cut = new Map<string, { sa: number; sb: number; head: string | null; tail: string | null }>();
  for (const it of lay.items) {
    const s = it.seg;
    const end = it.off + it.len;
    if (b <= it.off + 1e-6 || a >= end - 1e-6) {
      segs.push(s);
      continue;
    }
    const sa = snapF(fromRemix(it, Math.max(a, it.off)));
    const sb = snapF(fromRemix(it, Math.min(b, end)));
    const head = sa - it.a0 >= F - 1e-6;
    const tail = it.a1 - sb >= F - 1e-6;
    if (head && tail) {
      const bUid = uid("s");
      segs.push({ ...s, a1: sa, v1: s.v1 != null && s.v1 <= sa ? s.v1 : null, role: s.role === "cta" ? "body" : s.role, pics: s.role === "cta" ? false : s.pics });
      segs.push({ ...s, uid: bUid, a0: sb, v0: s.v0 != null && s.v0 >= sb ? s.v0 : null, pics: s.role === "hook" ? false : s.pics });
      cut.set(s.uid, { sa, sb, head: s.uid, tail: bUid });
    } else if (head) {
      segs.push({ ...s, a1: sa, v1: s.v1 != null && s.v1 <= sa ? s.v1 : null });
      cut.set(s.uid, { sa, sb, head: s.uid, tail: null });
    } else if (tail) {
      segs.push({ ...s, a0: sb, v0: s.v0 != null && s.v0 >= sb ? s.v0 : null });
      cut.set(s.uid, { sa, sb, head: null, tail: s.uid });
    } else cut.set(s.uid, { sa, sb, head: null, tail: null });
  }
  const beats: Beat[] = [];
  for (const bt of doc.beats) {
    const c = cut.get(bt.seg);
    if (!c) {
      beats.push(bt);
      continue;
    }
    if (bt.in < c.sa && c.head) beats.push({ ...bt, seg: c.head });
    else if (bt.in >= c.sb && c.tail) beats.push({ ...bt, seg: c.tail });
  }
  if (segs.length && segs[0].role !== "hook") segs[0] = { ...segs[0], role: "hook", pics: false };
  return normalizeBeats(fixHooks({ segs, beats }));
}

export function deleteSeg(doc: Doc, segUid: string): Doc {
  const segs = doc.segs.filter((s) => s.uid !== segUid);
  if (segs.length && segs[0].role !== "hook") segs[0] = { ...segs[0], role: "hook", pics: false };
  return normalizeBeats(fixHooks({ ...doc, segs, beats: doc.beats.filter((b) => b.seg !== segUid) }));
}

/** A clip from the bin: hooks join the hooks, a body clip goes before the CTA, a CTA goes last. Returns the new
 *  clip's uid. */
export function addSeg(doc: Doc, clip: { src: string; a0: number; a1: number; v0?: number | null; v1?: number | null; role: Role }): { doc: Doc; uid: string } {
  const id = uid("s");
  const s: Seg = { uid: id, src: clip.src, a0: snapF(clip.a0), a1: snapF(clip.a1), v0: clip.v0 ?? null, v1: clip.v1 ?? null, role: clip.role, pics: clip.role === "body" };
  let segs = [...doc.segs];
  if (s.role === "cta") {
    segs = segs.map((x) => (x.role === "cta" ? { ...x, role: "body" as Role, pics: true } : x));
    segs.push(s);
  } else if (s.role === "hook") {
    const k = segs.findIndex((x) => x.role !== "hook");
    segs.splice(k < 0 ? segs.length : k, 0, s);
  } else {
    const k = segs.findIndex((x) => x.role === "cta");
    segs.splice(k < 0 ? segs.length : k, 0, s);
  }
  return { doc: fixHooks({ ...doc, segs }), uid: id };
}

// ------------------------------------------------------------------ pictures

/** A picture at the ad's time r (or in the nearest clip that carries pictures), PIC_LEN long, after any picture
 *  already there. `motion` = the library's key move for it (breathe / shake, else a pop). */
export function addBeat(doc: Doc, r: number, lib: string, motion = ""): { doc: Doc; uid: string } | null {
  const lay = layoutOf(doc);
  let it = itemAt(lay, r);
  if (!it || !it.carrying) {
    const c = lay.items.filter((x) => x.carrying);
    if (!c.length) return null;
    it = c.reduce((best, x) => (Math.abs(x.off - r) < Math.abs(best.off - r) ? x : best), c[0]);
    r = clamp(r, it.off + IN_PAD, it.off + it.len - OUT_PAD);
  }
  const [lo, hi] = picRange(it);
  if (hi - lo < MIN_PIC) return null;
  const len = Math.min(PIC_LEN, hi - lo);
  let tin = clamp(fromRemix(it, r), lo, hi - len);
  const others = doc.beats.filter((b) => b.seg === it!.seg.uid).sort((a, b) => a.in - b.in);
  const hit = others.find((b) => tin < b.out && tin + len > b.in);
  if (hit) {
    tin = hit.out;
    for (const b of others) if (b.in >= tin - 1e-6 && b.in < tin + len) tin = b.out;
    if (tin + len > hi) {
      const first = others[0];
      tin = Math.max(lo, first.in - len);
      if (tin + len > first.in + 1e-6) tin = clamp(fromRemix(it, r), lo, hi - len);
    }
  }
  const key = r3(tin + 0.3);
  const id = uid("b");
  const b: Beat = {
    uid: id,
    lib,
    side: "C",
    seg: it.seg.uid,
    in: r3(tin),
    out: r3(tin + len),
    keys: motion === "breathe" || motion === "shake" ? [] : [key],
    breathe: motion === "breathe" ? [key] : [],
    shake: motion === "shake" ? [key] : [],
    bottom: null,
    size: null,
    x: null,
    mirror: false,
  };
  return { doc: { ...doc, beats: [...doc.beats, b] }, uid: id };
}

/** Move a picture so that it starts at the ad's time rIn, keeping its length; it may change clip (its centre
 *  decides), but never leaves a clip that carries pictures for one that does not. */
export function moveBeat(doc: Doc, beatUid: string, rIn: number): Doc {
  const lay = layoutOf(doc);
  const b = doc.beats.find((x) => x.uid === beatUid);
  if (!b) return doc;
  const from = itemOf(lay, b.seg);
  if (!from) return doc;
  const len = b.out - b.in;
  let it = itemAt(lay, rIn + len / 2) ?? from;
  if (!it.carrying || picRange(it)[1] - picRange(it)[0] < len) it = from;
  const [lo, hi] = picRange(it);
  const tin = clamp(fromRemix(it, rIn), lo, hi - len);
  const mv = (k: number) => r3(k - b.in + tin);
  return { ...doc, beats: doc.beats.map((x) => (x.uid !== beatUid ? x : { ...x, seg: it.seg.uid, in: r3(tin), out: r3(tin + len), keys: x.keys.map(mv), breathe: x.breathe.map(mv), shake: x.shake.map(mv) })) };
}

export function trimBeat(doc: Doc, beatUid: string, edge: "in" | "out", r: number): Doc {
  const lay = layoutOf(doc);
  const b = doc.beats.find((x) => x.uid === beatUid);
  const it = b && itemOf(lay, b.seg);
  if (!b || !it) return doc;
  const [lo, hi] = picRange(it);
  const ts = fromRemix(it, r);
  const tin = edge === "in" ? clamp(ts, lo, b.out - MIN_PIC) : b.in;
  const tout = edge === "out" ? clamp(ts, b.in + MIN_PIC, hi) : b.out;
  const inside = (k: number) => k >= tin - 1e-6 && k <= tout + 1e-6;
  return { ...doc, beats: doc.beats.map((x) => (x.uid !== beatUid ? x : { ...x, in: r3(tin), out: r3(tout), keys: x.keys.filter(inside), breathe: x.breathe.filter(inside), shake: x.shake.filter(inside) })) };
}

export const patchBeat = (doc: Doc, beatUid: string, p: Partial<Beat>): Doc => ({ ...doc, beats: doc.beats.map((b) => (b.uid === beatUid ? { ...b, ...p } : b)) });
export const deleteBeat = (doc: Doc, beatUid: string): Doc => ({ ...doc, beats: doc.beats.filter((b) => b.uid !== beatUid) });

/** The nearest candidate within tol, else x itself. */
export function snapNear(x: number, cands: number[], tol: number) {
  let best = x;
  let d = tol;
  for (const c of cands) {
    const e = Math.abs(c - x);
    if (e < d) {
      d = e;
      best = c;
    }
  }
  return best;
}

/** Places to cut inside one source: word edges, the edges of its silences, the editor's own cuts (source time). */
export function cutPoints(src: TLSource | undefined): number[] {
  if (!src) return [];
  const out: number[] = [];
  for (const seg of src.words) for (const w of seg.words) out.push(w.s, w.e);
  for (const [a, b] of src.silences) out.push(a, b, (a + b) / 2);
  out.push(...src.cuts);
  return out;
}

export type RWord = { w: string; s: number; e: number; p: number; i: number };
/** Every spoken word of the ad, in the ad's own time. */
export function remixWords(lay: Layout, sources: Record<string, TLSource>): RWord[] {
  const out: RWord[] = [];
  for (const it of lay.items) {
    const src = sources[it.seg.src];
    if (!src) continue;
    for (const seg of src.words)
      for (const w of seg.words) {
        if (w.e <= it.a0 || w.s >= it.a1) continue;
        out.push({ w: w.w, s: clamp(toRemix(it, w.s), it.off, it.off + it.len), e: clamp(toRemix(it, w.e), it.off, it.off + it.len), p: w.p, i: it.i });
      }
  }
  return out;
}

// ------------------------------------------------------------------ where a picture sits (asset_lib.py layout)

export function picBox(w0: number, h0: number, b: Pick<Beat, "side" | "bottom" | "size" | "x">, L: TLLayout) {
  const box = b.size ?? L.box;
  const s = Math.min(box / w0, box / h0);
  const w = Math.max(1, Math.round(w0 * s));
  const h = Math.max(1, Math.round(h0 * s));
  const x = b.x ?? Math.round(clamp((L.side_cx[b.side] ?? 540) - w / 2, L.edge, 1080 - L.edge - w));
  const bottom = b.bottom ?? L.bottom;
  return { w, h, x, top: Math.round(bottom - h) };
}

// ------------------------------------------------------------------ motion, as a function of time (asset_motion.js and the remix template)

const backOut = (s: number) => (p: number) => {
  p -= 1;
  return p * p * ((s + 1) * p + s) + 1;
};
const power2In = (p: number) => p * p;
const power2Out = (p: number) => 1 - (1 - p) * (1 - p);
const expoOut = (p: number) => (p >= 1 ? 1 : 1 - Math.pow(2, -10 * p));
const sineInOut = (p: number) => -(Math.cos(Math.PI * p) - 1) / 2;
/** a yoyo tween's progress after u iterations (0 -> 1 -> 0 -> 1 ...) */
const yoyo = (u: number) => {
  const i = Math.floor(u);
  const f = u - i;
  return i % 2 === 0 ? f : 1 - f;
};

export type PicMotion = { show: boolean; opacity: number; scale: number; y: number; rot: number; blur: number; pScale: number; pX: number; pRot: number };

/** The picture's state at the ad's time t: grows out of the caption (0.52 s, back.out), floats, pops / swells /
 *  shudders on its key moments, shrinks away over the last 0.30 s. Times in the ad's own time. */
export function picMotion(inR: number, outR: number, keys: number[], breathe: number[], shake: number[], t: number): PicMotion {
  const m: PicMotion = { show: true, opacity: 1, scale: 1, y: 0, rot: 0, blur: 0, pScale: 1, pX: 0, pRot: 0 };
  const tOut = outR - 0.3;
  if (t < inR || t > outR) return { ...m, show: false };
  if (t < inR + 0.52) {
    const e = backOut(1.6)(clamp((t - inR) / 0.52, 0, 1));
    m.opacity = clamp(e, 0, 1);
    m.scale = 0.32 + 0.68 * e;
    m.y = 80 * (1 - e);
    m.rot = -7 * (1 - e);
    m.blur = Math.max(0, 10 * (1 - e));
  }
  const hold = tOut - (inR + 0.5);
  const period = 1.5;
  if (hold > 0.6 && t >= inR + 0.5) {
    const d = Math.min(period, hold);
    const reps = Math.max(0, Math.floor(hold / period) - 1);
    const q = sineInOut(yoyo(Math.min((t - (inR + 0.5)) / d, reps + 1)));
    m.y += -12 * q;
    m.rot += 1.8 * q;
  }
  if (t >= tOut) {
    const e = power2In(clamp((t - tOut) / 0.3, 0, 1));
    m.opacity = 1 - e;
    m.scale = 1 - 0.4 * e;
    m.y = 36 * e;
    m.rot = 0;
    m.blur = 8 * e;
  }
  for (const k of keys) if (t >= k && t <= k + 0.28) m.pScale *= 1 + 0.08 * power2Out(yoyo((t - k) / 0.14));
  for (const k of breathe) if (t >= k && t <= k + 1.2) m.pScale *= 1 + 0.07 * sineInOut(yoyo((t - k) / 0.6));
  for (const k of shake)
    if (t >= k && t <= k + 0.3) {
      m.pX += 8 * sineInOut(yoyo((t - k) / 0.05));
      m.pRot += -3 * power2Out(yoyo((t - k) / 0.15));
    }
  return m;
}

/** The footage at the ad's time t: the camel whip into each join (zoom + blur, a warm flash), the alternating
 *  cut-zoom on jump cuts. */
export function camera(t: number, lay: Layout): { scale: number; blur: number; flash: number } {
  const sections = [0, lay.tBody, ...(lay.tCta != null ? [lay.tCta] : [])].filter((x) => x <= t);
  const s0 = sections.length ? Math.max(...sections) : 0;
  const k = lay.jumps.filter((j) => j > s0 && j <= t).length;
  const out = { scale: k % 2 ? 1.06 : 1, blur: 0, flash: 0 };
  const joins: [number, number, number][] = [[lay.tBody, 0.46, 0.42]];
  if (lay.tCta != null) joins.push([lay.tCta, 0.5, 0.5]);
  for (const [T, settle, peak] of joins) {
    if (T <= 0) continue;
    if (t >= T - 0.2 && t < T) {
      const e = power2In((t - (T - 0.2)) / 0.2);
      out.scale = 1 + 0.09 * e;
      out.blur = 7 * e;
    } else if (t >= T && t < T + settle) {
      const e = expoOut((t - T) / settle);
      out.scale = 1.09 - 0.09 * e;
      out.blur = 7 * (1 - e);
    }
    if (t >= T - 0.04 && t < T + 0.02) out.flash = (peak * (t - (T - 0.04))) / 0.06;
    else if (t >= T + 0.02 && t < T + 0.32) out.flash = peak * (1 - power2Out((t - T - 0.02) / 0.3));
  }
  return out;
}
