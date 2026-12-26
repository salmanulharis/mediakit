import { Captions, Film, Music, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { isVideo, of, resolution, size, time } from "../lib/format";
import { SAMPLES } from "../lib/fixtures";
import { loadSample } from "../lib/store";
import type { Kind, Lane, MediaFile, Plan } from "../lib/types";
import { Button, cx, Popover } from "./kit";

export const KindIcon = ({ kind, size: s = 16 }: { kind: Kind; size?: number }) => { const I = kind === "video" ? Film : kind === "audio" ? Music : Captions; return <I size={s} strokeWidth={1.75} aria-hidden className="shrink-0" />; };

export function Thumb({ file, className }: { file: MediaFile; className?: string }) {
  const box = cx("flex aspect-video shrink-0 items-center justify-center overflow-hidden rounded-md", className);
  if (file.error) return <div className={cx(box, "bg-bad-tint text-bad")}><TriangleAlert size={18} aria-hidden /></div>;
  if (file.thumb) return <img src={file.thumb} alt="" draggable={false} className={cx(box, "object-cover")} />;
  if (isVideo(file)) return <div className={cx(box, "bg-hover text-faint")}><Film size={20} aria-hidden /></div>;
  let seed = file.name.length * 7;
  const bars = Array.from({ length: 26 }, (_, i) => { seed = (seed * 73 + 41) % 997; return 10 + (seed / 997) * 44 * (0.45 + 0.55 * Math.sin((i / 25) * Math.PI)); });
  return <div className={cx(box, "bg-tint text-accent")}><svg viewBox="0 0 128 72" className="h-full w-full" aria-hidden>{bars.map((h, i) => <rect key={i} x={12 + i * 4} y={36 - h / 2} width="2" height={h} rx="1" fill="currentColor" />)}</svg></div>;
}
export function Facts({ file, className }: { file: MediaFile; className?: string }) {
  const v = of(file, "video")[0];
  const f = [file.duration ? time(file.duration) : "", size(file.size), resolution(v)].filter(Boolean);
  return <div className={cx("flex flex-wrap gap-x-4 text-muted tabular-nums", className)}>{f.map((x) => <span key={x}>{x}</span>)}</div>;
}
export function Samples({ children, kind = "plain" }: { children: ReactNode; kind?: "plain" | "quiet" }) {
  return <Popover label="Sample files" trigger={(p) => <Button {...p} kind={kind}>{children}</Button>}>{(close) => <SampleList done={close} />}</Popover>;
}
export function SampleList({ done }: { done: () => void }) {
  return <>{SAMPLES.map((s) => <button key={s.id} type="button" onClick={() => { loadSample(s.id); done(); }} className="flex w-full items-center gap-3 rounded-md p-1.5 text-left hover:bg-hover">
    <Thumb file={s.files[0]!} className="w-14 rounded-sm!" /><span className="min-w-0"><span className="block">{s.label}</span><span className="block text-xs text-muted">{s.hint}</span></span></button>)}</>;
}

const WORD: Record<Lane["outcome"], string> = { copy: "Copied", convert: "Converted", remove: "Left out", add: "Added", blocked: "Doesn't fit" };
/** The signature view: every track in the file, and what happens to it. */
export function Lanes({ plan, timed, total }: { plan: Plan; timed?: boolean; total: number }) {
  return <div>
    <ul className="space-y-2.5">{plan.lanes.map((l) => <li key={l.id} data-outcome={l.outcome}>
      <div className="flex items-center gap-2"><span className={l.outcome === "remove" ? "text-faint" : "text-muted"}><KindIcon kind={l.kind} size={15} /></span>
        <span className={cx("min-w-0 truncate", l.outcome === "remove" && "text-faint")}>{l.label}</span><span className="min-w-0 shrink-[99] truncate text-xs text-faint">{l.detail}</span>
        <span className={cx("ml-auto shrink-0 pl-2 text-xs", l.outcome === "blocked" ? "font-semibold text-bad" : l.outcome === "remove" ? "text-faint" : "text-muted")}>{l.word ?? WORD[l.outcome]}</span></div>
      <div className={cx("relative", l.outcome === "remove" ? "h-1.5" : "mt-1.5 h-2.5")} aria-hidden><div className={`lane lane-${l.outcome} transition-[left,right] duration-150`} style={{ left: `${(l.from ?? 0) * 100}%`, right: `${(1 - (l.to ?? 1)) * 100}%`, minWidth: 3 }} /></div>
      {l.note && <p className={cx("mt-1 text-xs", l.outcome === "blocked" ? "text-bad" : "text-muted")}>{l.note}</p>}
    </li>)}</ul>
    {timed && <div className="mt-2 flex justify-between text-xs text-faint tabular-nums" aria-hidden><span>0:00</span><span>{time(total / 2)}</span><span>{time(total)}</span></div>}
  </div>;
}
