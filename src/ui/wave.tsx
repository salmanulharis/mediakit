import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { clock as showClock } from "../lib/format";
import type { WaveView } from "../lib/types";
import { cx, IconButton } from "./kit";
import { useClock, type Deck } from "./player";

/** Follows the pointer until it is let go. */
export function follow(e: React.PointerEvent, move: (m: PointerEvent) => void, up?: (m: PointerEvent) => void) {
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  const end = (m: PointerEvent) => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); up?.(m); };
  el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
}
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null), [w, setW] = useState(0);
  useLayoutEffect(() => { const el = ref.current!, f = () => setW(el.clientWidth), o = new ResizeObserver(f); o.observe(el); f(); return () => o.disconnect(); }, []);
  return [ref, w] as const;
}

/* Zoom -------------------------------------------------------------------- */
export type Zoom = ReturnType<typeof useZoom>;
export function useZoom(length: number, deck: Deck) {
  const [z, setZ] = useState<{ from: number; span: number } | null>(null), span = z ? Math.min(z.span, length) : length, from = z ? Math.min(z.from, Math.max(0, length - span)) : 0, to = from + span;
  const put = (a: number, s: number) => { s = Math.min(length, Math.max(0.04, s)); setZ(s >= length * 0.999 ? null : { from: Math.min(length - s, Math.max(0, a)), span: s }); };
  const now = useRef({ from, to, span, put, playing: deck.playing });
  now.current = { from, to, span, put, playing: deck.playing };
  // The view turns a page when the playhead leaves it.
  useEffect(() => deck.clock.on(() => { const c = now.current, t = deck.clock.t; if (c.playing && (t < c.from || t > c.to)) c.put(t - c.span * 0.04, c.span); }), [deck.clock]);
  const zoom = (k: number, at = deck.clock.t >= from && deck.clock.t <= to ? deck.clock.t : (from + to) / 2) => { const c = now.current, s = Math.min(length, Math.max(0.04, c.span * k)); c.put(at - ((at - c.from) / c.span) * s, s); };
  return { from, to, span, zoomed: !!z, length, zoom, pan: (d: number) => now.current.put(now.current.from + d, now.current.span), full: () => setZ(null), show: (a: number, b: number) => put(a - (b - a) * 0.1, (b - a) * 1.2), pct: (t: number) => `${((t - from) / span) * 100}%`, wide: (d: number) => `${(d / span) * 100}%` };
}
const STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];
/** A ruler, lanes and one playhead. Children place themselves with `zoom.pct`. `left` keeps room for labels beside the lanes. */
export function Surface({ deck, zoom: z, children, left = 0, wheel, className }: { deck: Deck; zoom: Zoom; children: ReactNode; left?: number; wheel?: boolean; className?: string }) {
  const [ref, w] = useWidth<HTMLDivElement>(), live = useRef(z);
  live.current = z;
  const at = (x: number) => { const r = ref.current!.getBoundingClientRect(); return Math.min(z.to, Math.max(z.from, z.from + ((x - r.left) / r.width) * z.span)); };
  useEffect(() => {
    const el = ref.current!.parentElement!, f = (e: WheelEvent) => {
      const c = live.current, d = e.deltaY || e.deltaX;
      if (!e.ctrlKey && !e.shiftKey && !e.deltaX && !wheel) return;
      e.preventDefault();
      if (e.shiftKey || (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY))) { c.pan((d / 800) * c.span); return; }
      const r = ref.current!.getBoundingClientRect();
      c.zoom(Math.exp(d / 500), c.from + (Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))) * c.span);
    };
    el.addEventListener("wheel", f, { passive: false });
    return () => el.removeEventListener("wheel", f);
  }, [wheel]);
  const step = STEPS.find((s) => (s / z.span) * w >= 84) ?? 14400, marks = w ? Array.from({ length: Math.min(60, Math.floor(z.to / step) - Math.ceil(z.from / step) + 1) }, (_, i) => (Math.ceil(z.from / step) + i) * step) : [];
  return <div className={cx("relative select-none", className)}>
    <div className="relative" style={{ marginLeft: left }}><div ref={ref} aria-hidden onPointerDown={(e) => { if (e.button) return; if (deck.playing) deck.pause(); deck.seek(at(e.clientX)); follow(e, (m) => deck.seek(at(m.clientX))); }} className="relative h-5 touch-none overflow-hidden text-xs text-faint tabular-nums">
      {marks.map((t) => <span key={t} className="absolute top-0 bottom-0 border-l border-line-strong pl-1" style={{ left: z.pct(t) }}>{showClock(t, step < 0.1 ? 2 : step < 1 ? 1 : 0)}</span>)}</div></div>
    {children}
    <div className="pointer-events-none absolute inset-y-0 right-0 overflow-hidden" style={{ left }}><Needle deck={deck} z={z} /></div>
    {z.zoomed && <div style={{ marginLeft: left }}><div className="relative mt-1 h-2 rounded-full bg-pressed" aria-hidden><div onPointerDown={(e) => { const x0 = e.clientX, a = z.from; follow(e, (m) => live.current.pan(a + ((m.clientX - x0) / w) * z.length - live.current.from)); }} className="absolute inset-y-0 min-w-4 touch-none rounded-full bg-control" style={{ left: `${(z.from / z.length) * 100}%`, width: `${(z.span / z.length) * 100}%` }} /></div></div>}
  </div>;
}
function Needle({ deck, z }: { deck: Deck; z: Zoom }) {
  const t = useClock(deck.clock);
  return <div role="slider" tabIndex={0} aria-label="Playhead" aria-valuemin={0} aria-valuemax={+z.length.toFixed(2)} aria-valuenow={+t.toFixed(2)} aria-valuetext={showClock(t, 2)} className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-fg shadow-[0_0_0_1px_var(--canvas)]" style={{ left: z.pct(t) }} />;
}
export const ZoomButtons = ({ z }: { z: Zoom }) => <div className="flex"><IconButton label="Zoom out" tip="Zoom out (Ctrl + wheel)" off={z.zoomed ? undefined : "All of it is shown."} onClick={() => z.zoom(2)}><ZoomOut size={16} /></IconButton><IconButton label="Zoom in" tip="Zoom in (Ctrl + wheel)" onClick={() => z.zoom(0.5)}><ZoomIn size={16} /></IconButton><IconButton label="Show all" off={z.zoomed ? undefined : "All of it is shown."} onClick={z.full}><Maximize2 size={15} /></IconButton></div>;

/* Waveform ---------------------------------------------------------------- */
const loudness = Float32Array.from({ length: 256 }, (_, v) => (v ? 10 ** ((v * 0.375 - 95.625) / 20) : 0));
/** Draws one stretch of a track. Only as many levels as there are pixels ever reach the window. */
export function Wave({ path, track, length, from, to, gain = 1, quiet, part: cut, className, fit }: { fit?: boolean | null; path: string; track: number; length: number; from: number; to: number; gain?: number; quiet?: boolean; part?: { start: number; end: number }; className?: string }) {
  const [box, w] = useWidth<HTMLDivElement>(), canvas = useRef<HTMLCanvasElement>(null), [got, setGot] = useState<WaveView & { from: number; to: number }>(), [error, setError] = useState(false);
  const a = Math.max(0, from), b = Math.min(length, to);
  useEffect(() => {
    if (!w || b <= a) return;
    let live = true, t = 0;
    const ask = async () => {
      try {
        const n = Math.max(1, Math.min(4000, Math.round(((b - a) / (to - from)) * w))), v = await api.wave(path, track, a, b, n);
        if (!live) return;
        setGot({ ...v, from: a, to: b }); setError(false);
        if (!v.done) t = window.setTimeout(ask, 350);
      } catch (e) { if (live && (e as { message?: string }).message !== "Cancelled") setError(true); else if (live) t = window.setTimeout(ask, 300); }
    };
    t = window.setTimeout(ask, got ? 60 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [path, track, a, b, w]);
  // A quiet recording is drawn taller, by the loudest moment seen so far. This never touches the sound itself.
  const top = useRef(0), boost = useMemo(() => {
    if (got) for (let i = 0; i < got.data.length; i += 2) top.current = Math.max(top.current, loudness[got.data[i]!]!);
    const t = top.current * Math.max(1, gain);
    return fit === undefined || fit === false || t <= 0 || (fit === null && (t > 0.6 || !got?.done)) ? 1 : Math.min(32, Math.max(1, 0.94 / t));
  }, [got, fit, gain]);
  const draw = useRef(() => {});
  draw.current = () => {
    const c = canvas.current;
    if (!c || !w) return;
    const k = devicePixelRatio || 1, h = c.clientHeight, g = c.getContext("2d")!;
    c.width = w * k; c.height = h * k; g.scale(k, k); g.clearRect(0, 0, w, h);
    g.fillStyle = getComputedStyle(c).color;
    g.globalAlpha = 0.5; g.fillRect(0, h / 2 - 0.5, w, 1);
    if (!got) return;
    const n = got.data.length / 2, per = (to - from) / w, dn = n / (got.to - got.from);
    for (const [i, alpha] of [[0, quiet ? 0.3 : 0.45], [1, quiet ? 0.6 : 1]] as const) {
      g.globalAlpha = alpha;
      for (let x = 0; x < w; x++) {
        const t = from + x * per, j = Math.floor((t - got.from) * dn + 0.001);
        if (j < 0 || j >= n || (cut && (t < cut.start || t > cut.end))) continue;
        const y = Math.min(1, loudness[got.data[2 * j + i]!]! * gain * boost) * (h / 2 - 1);
        if (y > 0.4) g.fillRect(x, h / 2 - y, 1, y * 2);
      }
    }
  };
  useLayoutEffect(() => draw.current(), [got, w, from, to, gain, boost, quiet, cut?.start, cut?.end]);
  useEffect(() => { const o = new MutationObserver(() => draw.current()); o.observe(document.documentElement, { attributeFilter: ["data-theme"] }); return () => o.disconnect(); }, []);
  const part = got && !got.done ? Math.min(1, got.ready / (length || 1)) : undefined;
  return <div ref={box} className={cx("relative overflow-hidden text-wave", className)} data-wave={got?.done ? "ready" : "reading"}><canvas ref={canvas} aria-hidden className="absolute inset-0 h-full w-full" />
    {error ? <p className="absolute inset-0 flex items-center justify-center text-xs text-muted">The waveform can't be shown. Editing still works.</p> : part !== undefined ? <span role="status" className="absolute right-2 bottom-1 rounded-sm bg-canvas/80 px-1 text-xs text-muted">Reading {Math.floor(part * 100)}%</span> : boost > 1.05 && <span className="absolute right-1.5 bottom-1 z-10 rounded-sm bg-canvas/85 px-1 text-xs text-muted tabular-nums">Drawn {boost < 10 ? boost.toFixed(1) : Math.round(boost)}× taller, sound unchanged</span>}</div>;
}
/** A grip on the edge of a block. */
export function Grip({ side, at, label, max, onMove, step = 0.01, dim }: { dim?: boolean; side: "start" | "end"; at: number; label: string; max: number; onMove: (t: number) => void; step?: number }) {
  return <button type="button" role="slider" aria-label={label} aria-valuemin={0} aria-valuemax={+max.toFixed(2)} aria-valuenow={+at.toFixed(3)} aria-valuetext={showClock(at)}
    onKeyDown={(e) => { const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (d) { e.preventDefault(); e.stopPropagation(); onMove(at + d * (e.shiftKey ? 1 : step)); } }}
    onPointerDown={(e) => { if (e.button) return; e.stopPropagation(); const el = (e.currentTarget.closest("[data-lane]") ?? e.currentTarget.parentElement!) as HTMLElement, x0 = e.clientX, w = el.getBoundingClientRect().width, span = +el.dataset.span!; follow(e, (m) => onMove(at + ((m.clientX - x0) / w) * span)); }}
    className={cx("absolute inset-y-0 z-10 flex w-3 cursor-ew-resize touch-none items-center justify-center", dim ? "bg-control text-canvas" : "bg-accent text-on-accent", side === "start" ? "left-0 -translate-x-1/2 rounded-md" : "right-0 translate-x-1/2 rounded-md")}><i className="h-4 w-0.5 rounded-full bg-current opacity-80" /></button>;
}
