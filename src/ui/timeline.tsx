import { clock as showClock } from "../lib/format";
import type { Segment } from "../lib/types";
import { cx } from "./kit";
import type { Player } from "./player";
import { follow, Surface, type Zoom } from "./wave";

/** Pictures along the video, the parts to keep, and the playhead. What is left out is dimmed. */
export function Timeline({ player: p, zoom: z, strip, segments, active, onSelect, onChange }: { player: Player; zoom: Zoom; strip?: string | null; segments: Segment[]; active: number; onSelect?: (i: number) => void; onChange?: (s: Segment) => void }) {
  const cur = segments[active], least = 1 / p.fps;
  const at = (el: Element, x: number) => { const r = el.closest("[data-strip]")!.getBoundingClientRect(); return Math.min(p.length, Math.max(0, z.from + Math.min(1, Math.max(0, (x - r.left) / r.width)) * z.span)); };
  const put = (side: "start" | "end", t: number) => { if (!cur || !onChange) return; const s = side === "start" ? { ...cur, start: Math.min(t, cur.end - least) } : { ...cur, end: Math.max(t, cur.start + least) }; s.start = Math.max(0, s.start); s.end = Math.min(p.length, s.end); onChange(s); p.seek(side === "start" ? s.start : s.end - least); };
  // Called, not rendered as a component: a new component each time would drop the pointer in the middle of a drag.
  const handle = (side: "start" | "end") => { const t = cur![side]; return t < z.from - 1e-6 || t > z.to + 1e-6 ? null : <button type="button" role="slider" aria-label={side === "start" ? "Start of the part" : "End of the part"} aria-valuemin={0} aria-valuemax={p.length} aria-valuenow={t} aria-valuetext={showClock(t)}
    onPointerDown={(e) => { if (e.button) return; e.stopPropagation(); const el = e.currentTarget; follow(e, (m) => put(side, at(el, m.clientX))); }} onKeyDown={(e) => { const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (d) { e.preventDefault(); e.stopPropagation(); put(side, t + d * (e.shiftKey ? 1 : least)); } }}
    className={cx("absolute inset-y-0 z-10 flex w-3 cursor-ew-resize touch-none items-center justify-center bg-accent text-on-accent", side === "start" ? "-translate-x-full rounded-l-sm" : "rounded-r-sm")} style={{ left: z.pct(t) }}><i className="h-4 w-0.5 rounded-full bg-current opacity-80" /></button>; };
  return <div className="shrink-0 px-3"><Surface deck={p} zoom={z}><div data-strip onPointerDown={(e) => { if (e.button) return; if (p.playing) p.pause(); const el = e.currentTarget; p.seek(at(el, e.clientX)); follow(e, (m) => p.seek(at(el, m.clientX))); }} className="relative h-12 touch-none @min-[560px]:h-14">
    <div className={cx("absolute inset-0 overflow-hidden rounded-sm bg-pressed", strip === undefined && "animate-pulse")}>{strip && <img src={strip} alt="" draggable={false} className="absolute inset-y-0 h-full max-w-none object-fill" style={{ left: z.pct(0), width: z.wide(p.length) }} />}
      {segments.length > 0 && <>{dim(segments, p.length).map(([a, b]) => <div key={a} data-left-out className="absolute inset-y-0 bg-canvas/80" style={{ left: z.pct(a), width: z.wide(b - a) }} />)}
        {segments.map((s, i) => <div key={i} onPointerDown={() => onSelect?.(i)} className={cx("absolute inset-y-0", i === active ? "border-y-2 border-accent" : "border border-control")} style={{ left: z.pct(s.start), width: z.wide(s.end - s.start) }}>{segments.length > 1 && <span className={cx("absolute top-0.5 left-1 rounded-sm px-1 text-xs", i === active ? "bg-accent text-on-accent" : "bg-canvas/90 text-fg")}>{i + 1}</span>}</div>)}</>}</div>
    {strip === undefined && <span className="absolute inset-0 flex items-center justify-center text-xs text-muted">Reading pictures</span>}
    {cur && onChange && <>{handle("start")}{handle("end")}</>}</div></Surface></div>;
}
/** The stretches no part covers. */
function dim(list: Segment[], length: number): [number, number][] {
  const out: [number, number][] = [];
  let at = 0;
  for (const s of [...list].sort((a, b) => a.start - b.start)) { if (s.start > at) out.push([at, s.start]); at = Math.max(at, s.end); }
  if (at < length) out.push([at, length]);
  return out;
}
