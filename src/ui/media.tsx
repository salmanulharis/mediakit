import { Captions, Check, CircleAlert, File, Film, Image, Minus, Music, Plus, RefreshCw, TriangleAlert, type LucideIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import { isVideo, of, resolution, size, time } from "../lib/format";
import { picture } from "../lib/store";
import type { Kind, Lane, MediaFile, Plan } from "../lib/types";
import { cx } from "./kit";

export const KindIcon = ({ kind, size: s = 16 }: { kind: Kind; size?: number }) => { const I = { video: Film, audio: Music, subtitle: Captions, cover: Image, attachment: File, data: File }[kind]; return <I size={s} strokeWidth={1.75} aria-hidden className="shrink-0" />; };

/** The picture is made when this first scrolls into view, so opening a large folder stays quick. */
export function Thumb({ file, className }: { file: MediaFile; className?: string }) {
  const ref = useRef<HTMLDivElement>(null), wanted = file.state === "ready" && !file.thumb;
  useEffect(() => {
    if (!wanted || !ref.current) return;
    const o = new IntersectionObserver((l) => { if (l.some((e) => e.isIntersecting)) { o.disconnect(); void picture(file); } });
    o.observe(ref.current);
    return () => o.disconnect();
  }, [wanted, file.path]);
  const box = cx("flex aspect-video shrink-0 items-center justify-center overflow-hidden rounded-md", className);
  if (file.state === "error") return <div className={cx(box, "bg-bad-tint text-bad")}><TriangleAlert size={18} aria-hidden /></div>;
  if (file.thumb) return <img src={file.thumb} alt="" draggable={false} className={cx(box, "object-cover")} />;
  if (file.state === "reading") return <div className={cx(box, "animate-pulse bg-hover")} />;
  if (isVideo(file)) return <div ref={ref} className={cx(box, "bg-hover text-faint")}><Film size={20} aria-hidden /></div>;
  let seed = file.name.length * 7;
  const bars = Array.from({ length: 26 }, (_, i) => { seed = (seed * 73 + 41) % 997; return 10 + (seed / 997) * 44 * (0.45 + 0.55 * Math.sin((i / 25) * Math.PI)); });
  return <div ref={ref} className={cx(box, "bg-hover text-muted")}><svg viewBox="0 0 128 72" className="h-full w-full" aria-hidden>{bars.map((h, i) => <rect key={i} x={12 + i * 4} y={36 - h / 2} width="2" height={h} rx="1" fill="currentColor" />)}</svg></div>;
}
export function Facts({ file, className }: { file: MediaFile; className?: string }) {
  const v = of(file, "video")[0];
  const f = [file.duration ? time(file.duration) : "", size(file.size), resolution(v)].filter(Boolean);
  return <div className={cx("flex flex-wrap gap-x-4 text-muted tabular-nums", className)}>{f.map((x) => <span key={x}>{x}</span>)}</div>;
}
const WORD: Record<Lane["outcome"], [string, LucideIcon, string]> = { copy: ["Copied", Check, "text-muted"], convert: ["Converted", RefreshCw, "text-accent"], remove: ["Left out", Minus, "text-faint"], add: ["Added", Plus, "text-accent"], blocked: ["Doesn't fit", CircleAlert, "font-semibold text-bad"] };
/** What happens to a track, in a word, an icon and a colour. */
export function Verdict({ outcome, word }: { outcome: Lane["outcome"]; word?: string | null }) {
  const [name, I, tone] = WORD[outcome];
  return <span className={cx("ml-auto flex shrink-0 items-center gap-1 pl-2 text-xs", tone)}><I size={13} aria-hidden />{word ?? name}</span>;
}
/** The signature view: every track in the file, and what happens to it. */
export function Lanes({ plan, timed, total }: { plan: Plan; timed?: boolean; total: number | null }) {
  return <div>
    <ul className="space-y-2.5">{plan.lanes.map((l) => <li key={l.id} data-outcome={l.outcome}>
      <div className="flex items-center gap-2"><span className={l.outcome === "remove" ? "text-faint" : "text-muted"}><KindIcon kind={l.kind} size={15} /></span>
        <span className={cx("min-w-0 truncate", l.outcome === "remove" && "text-faint")}>{l.label}</span><span className="min-w-0 shrink-[99] truncate text-xs text-faint">{l.detail}</span>
        <Verdict outcome={l.outcome} word={l.word} /></div>
      <div className={cx("relative", l.outcome === "remove" ? "h-1.5" : "mt-1.5 h-2")} aria-hidden><div className={`lane h-2! lane-${l.outcome} transition-[left,right] duration-150`} style={{ left: `${l.from * 100}%`, right: `${(1 - l.to) * 100}%`, minWidth: 3 }} /></div>
      {l.note && <p className={cx("mt-1 text-xs", l.outcome === "blocked" ? "text-bad" : "text-muted")}>{l.note}</p>}
    </li>)}</ul>
    {timed && total && <div className="mt-2 flex justify-between text-xs text-faint tabular-nums" aria-hidden><span>0:00</span><span>{time(total / 2)}</span><span>{time(total)}</span></div>}
  </div>;
}
