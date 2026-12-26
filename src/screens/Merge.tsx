import { ChevronDown, ChevronUp, GripVertical, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { count, of, resolution, size, streamDetail, time } from "../lib/format";
import { closeFile, pickFiles } from "../lib/store";
import type { MediaFile } from "../lib/types";
import { Button, cx, Disclosure, Field, IconButton, Select } from "../ui/kit";
import { Thumb } from "../ui/media";
import { AdvancedFields, ENCODE, MB, Review, skippedNote, SOUND, TargetFields, usePreset, type Target } from "./Export";
import { CommandPreview, Footer, Head, useDraft, useExport } from "./Operation";

interface Draft extends Target { order: string[]; frame: string }

export function Merge({ targets, skipped }: { targets: MediaFile[]; skipped: MediaFile[] }) {
  const [d, on] = useDraft<Draft>("merge", () => ({ order: [], frame: "first", container: "mp4", preset: "original", encode: usePreset({ ...ENCODE, target: 100 * MB }, "original"), sound: SOUND }));
  // Files added later go to the end. The chosen order survives closing and adding others.
  const rank = (f: MediaFile) => { const i = d.order.indexOf(f.path); return i < 0 ? 1e6 : i; }, files = [...targets].sort((a, b) => rank(a) - rank(b)), first = files[0]!;
  const sizes = [...new Map(files.map((f) => { const s = of(f, "video")[0]!; return [`${s.viewWidth}x${s.viewHeight}`, `${s.viewWidth} × ${s.viewHeight}`]; }))], frame = sizes.some((s) => s[0] === d.frame) ? d.frame : "first", [w, h] = frame === "first" ? [0, 0] : frame.split("x").map(Number);
  const x = useExport("merge:" + first.path, [{ f: first, operation: { op: "merge", others: files.slice(1).map((f) => f.path), container: d.container, encode: d.encode, sound: d.sound, width: w!, height: h! } }]), plan = x.first;
  const move = (from: number, to: number) => { if (to < 0 || to >= files.length) return; const l = files.map((f) => f.path); l.splice(to, 0, ...l.splice(from, 1)); on({ order: l }); };
  return <div className="flex h-full flex-col"><div className="flex min-h-0 flex-1 flex-col @min-[600px]:flex-row">
    <div className="@container min-w-0 flex-1 overflow-y-auto p-6"><Head title="Join videos" text="They play one after another, from top to bottom." />
      <div className="mt-4 mb-2 flex items-center"><p className="mr-auto text-muted tabular-nums">{count(files.length, "video")}, {time(files.reduce((n, f) => n + (f.duration ?? 0), 0))} in total</p><Button onClick={() => void pickFiles()}><Plus size={15} aria-hidden />Add videos</Button></div>
      <Rows files={files} move={move} />{skipped.length > 0 && <p className="mt-2 text-xs text-muted">{skippedNote(skipped.length)}</p>}
      <div className="mt-6">{files.length < 2 ? <p className="text-muted">Add at least one more video to join.</p> : <Review plan={plan} files={files} problem={x.answers?.[0]?.error?.message} />}</div></div>
    <aside aria-label="Settings" className="@container max-h-[50%] shrink-0 space-y-3 overflow-y-auto border-line p-4 @max-[599px]:border-t @min-[600px]:max-h-none @min-[600px]:w-[260px] @min-[600px]:border-l @min-[760px]:w-[340px]">
      <TargetFields d={d} on={on} view={plan?.video} files={files} join />
      {sizes.length > 1 && <Field label="Picture size" hint="Videos with another shape get black bars."><Select label="Picture size" value={frame} onChange={(v) => on({ frame: v })} options={[{ value: "first", label: "Same as the first video", hint: resolution(of(first, "video")[0]) }, ...sizes.map(([value, label]) => ({ value: value!, label: label! }))]} /></Field>}
      <div className="space-y-3 border-t border-line pt-3">{x.save}</div>
      <Disclosure title="Advanced" summary="Encoder, bitrate and audio"><AdvancedFields d={d} on={on} view={plan?.video} files={files} join />{plan && <CommandPreview text={plan.command} />}</Disclosure></aside></div>
    <Footer op="merge" {...x} n={1} plan={plan} /></div>;
}

/** Pointer dragging, because Windows hands browser drag and drop to the file handler. */
function Rows({ files, move }: { files: MediaFile[]; move: (from: number, to: number) => void }) {
  const list = useRef<HTMLOListElement>(null), [drag, setDrag] = useState<{ from: number; to: number; dy: number }>();
  const grab = (from: number) => (e: React.PointerEvent) => {
    if (e.button) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement, y0 = e.clientY, row = list.current!.children[from]!.getBoundingClientRect().height;
    let to = from;
    el.setPointerCapture(e.pointerId);
    const on = (m: PointerEvent) => { to = Math.min(files.length - 1, Math.max(0, from + Math.round((m.clientY - y0) / row))); setDrag({ from, to, dy: m.clientY - y0 }); };
    const end = (m: PointerEvent) => { el.removeEventListener("pointermove", on); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); setDrag(undefined); if (m.type === "pointerup" && to !== from) move(from, to); };
    el.addEventListener("pointermove", on); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
  };
  const shift = (i: number) => (!drag ? undefined : i === drag.from ? `translateY(${drag.dy}px)` : i > drag.from && i <= drag.to ? "translateY(-100%)" : i < drag.from && i >= drag.to ? "translateY(100%)" : undefined);
  return <ol ref={list} aria-label="Order" className="border-t border-line">{files.map((f, i) => { const v = of(f, "video")[0]!; return <li key={f.path} style={{ transform: shift(i) }} className={cx("flex items-center gap-3 border-b border-line bg-canvas py-1.5 pr-1", drag?.from === i ? "relative z-10 rounded-md shadow-pop" : drag && "transition-transform")}>
    <span onPointerDown={grab(i)} data-tip="Drag to reorder" className="flex h-9 w-6 cursor-grab touch-none items-center justify-center text-faint active:cursor-grabbing"><GripVertical size={16} aria-hidden /></span><span className="w-4 text-right text-muted tabular-nums">{i + 1}</span><Thumb file={f} className="w-14 rounded-sm!" />
    <div className="min-w-0 flex-1"><p className="truncate">{f.name}</p><p className="truncate text-xs text-muted">{streamDetail(v)}{of(f, "audio").length ? "" : ", no sound"}</p></div><span className="text-right text-muted tabular-nums">{f.duration ? time(f.duration) : ""}</span><span className="hidden w-16 text-right text-muted tabular-nums @min-[520px]:inline">{size(f.size)}</span>
    <div className="flex"><IconButton label={`Move ${f.name} up`} off={i ? undefined : "Already first."} className="size-7!" onClick={() => move(i, i - 1)}><ChevronUp size={15} /></IconButton><IconButton label={`Move ${f.name} down`} off={i < files.length - 1 ? undefined : "Already last."} className="size-7!" onClick={() => move(i, i + 1)}><ChevronDown size={15} /></IconButton><IconButton label={`Remove ${f.name}`} className="size-7!" onClick={() => closeFile(f.path)}><X size={14} /></IconButton></div></li>; })}</ol>;
}
