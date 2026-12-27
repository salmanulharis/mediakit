import { Clock3, Copy, Eye, EyeOff, GripVertical, ImagePlus, Trash2, Type } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { fileName } from "../lib/format";
import { attempt } from "../lib/store";
import type { Overlay } from "../lib/types";
import { FilePick } from "../ui/controls";
import { Button, cx, Field, IconButton } from "../ui/kit";
import { fit, useBox } from "../ui/player";
import { PanelTitle, Slider, swap, useSort } from "../ui/shell";
import { Position, STYLE, StyleFields } from "./Burn";
import { Span } from "./Filters";

export const newOverlay = (kind: Overlay["kind"], p: Partial<Overlay> = {}): Overlay => ({ kind, on: true, path: "", text: kind === "text" ? "Your text" : "", anchor: kind === "time" ? 7 : 3, x: 3, y: 3, width: 15, opacity: 100, start: 0, end: 0, style: { ...STYLE, size: 6, outline: 4 }, ...p });
const nameOf = (o: Overlay) => (o.kind === "image" ? (o.path ? fileName(o.path) : "Picture") : o.kind === "time" ? "Running clock" : o.text.trim().split("\n")[0] || "Text");
type Props = { items: Overlay[]; active: number; onSelect: (i: number) => void; onChange: (o: Overlay[], tag?: string) => void; at?: () => number; length?: number; dragging?: boolean };

export function OverlayPanel({ items, active, onSelect, onChange, at, length, dragging }: Props) {
  const i = Math.min(active, items.length - 1), cur = items[i], sort = useSort(items.length, (a, b) => { onChange(swap(items, a, b)); onSelect(b); });
  const put = (p: Partial<Overlay>, tag?: string) => onChange(items.map((o, j) => (j === i ? { ...o, ...p } : o)), tag && `${i}${tag}`), full = items.length >= 20 && "Use at most 20 overlays.";
  const add = (o: Overlay) => { onChange([...items, o]); onSelect(items.length); };
  const picture = async () => { const f = (await attempt(api.pick("overlay")))?.[0]; if (f) add(newOverlay("image", { path: f })); };
  return <><PanelTitle text="Overlays" reset={() => onChange([])} off={!items.length} />
    {!items.length && <p className="text-muted">Put a logo, a line of text or a running clock on the picture.</p>}
    <div className="flex flex-wrap gap-1.5"><Button off={full} onClick={() => void picture()}><ImagePlus size={14} aria-hidden />Picture</Button><Button off={full} onClick={() => add(newOverlay("text"))}><Type size={14} aria-hidden />Text</Button><Button off={full} onClick={() => add(newOverlay("time"))}><Clock3 size={14} aria-hidden />Clock</Button></div>
    {items.length > 0 && <ol ref={sort.list} aria-label="Overlays, from back to front" className="border-t border-line">{items.map((o, j) => { const r = sort.row(j), name = nameOf(o); return <li key={j} style={r.style} className={cx(r.className, "flex h-10 items-center gap-0.5", j === i && "bg-tint!")}>
      <button type="button" aria-label={`Move ${name}. Use the up and down arrow keys.`} onPointerDown={sort.grab(j)} onKeyDown={(e) => { const to = j + (e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0); if (to !== j && to >= 0 && to < items.length) { e.preventDefault(); e.stopPropagation(); onChange(swap(items, j, to)); onSelect(to); } }} className="flex h-8 w-6 shrink-0 cursor-grab touch-none items-center justify-center text-faint"><GripVertical size={14} aria-hidden /></button>
      <button type="button" aria-pressed={j === i} onClick={() => onSelect(j)} className={cx("min-w-0 flex-1 truncate rounded-sm text-left", j === i && "font-semibold", !o.on && "text-faint line-through")}>{name}</button>{!o.on && <span className="px-1 text-xs text-faint">Hidden</span>}
      <IconButton label={o.on ? `Hide ${name}` : `Show ${name}`} className="size-7!" onClick={() => onChange(items.map((x, k) => (k === j ? { ...x, on: !x.on } : x)))}>{o.on ? <Eye size={15} /> : <EyeOff size={15} />}</IconButton></li>; })}</ol>}
    {cur && <section aria-label={`Settings of ${nameOf(cur)}`} className="space-y-3 border-t border-line pt-3">
      <div className="flex items-center"><h3 className="mr-auto min-w-0 truncate font-semibold">{nameOf(cur)}</h3><IconButton label="Duplicate this overlay" off={full || undefined} onClick={() => add({ ...cur, x: cur.x + 2, y: cur.y + 2 })}><Copy size={14} /></IconButton><IconButton label="Remove this overlay" onClick={() => { onChange(items.filter((_, j) => j !== i)); onSelect(Math.max(0, i - 1)); }}><Trash2 size={15} /></IconButton></div>
      {cur.kind === "image" && <><Field label="Picture"><FilePick label="picture" kind="overlay" value={cur.path} onChange={(path) => put({ path })} /></Field><Slider label="Width" value={cur.width} neutral={15} min={0.5} max={100} step={0.5} unit="%" onChange={(width) => put({ width }, "width")} help="Compared with the width of the video." /><Slider label="Opacity" value={cur.opacity} neutral={100} min={0} max={100} unit="%" onChange={(opacity) => put({ opacity }, "opacity")} /></>}
      {cur.kind === "text" && <textarea aria-label="Text of the overlay" value={cur.text} maxLength={2000} rows={2} onChange={(e) => put({ text: e.target.value }, "text")} className="block w-full resize-y rounded-md border border-line-strong bg-raised px-3 py-1.5 hover:border-control focus:border-accent focus:outline-1 focus:outline-offset-0" />}
      {cur.kind === "time" && <p className="text-xs text-muted">Shows hours, minutes and seconds of the original video.</p>}
      <Field label="Stick to" hint={dragging ? "Or drag it on the picture." : undefined}><Position value={cur.anchor} onChange={(anchor) => put({ anchor, x: anchor % 3 === 2 ? 0 : 3, y: anchor >= 4 && anchor <= 6 ? 0 : 3 })} /></Field>
      <Slider label={cur.anchor % 3 === 2 ? "Right of centre" : "From the side"} value={cur.x} neutral={cur.anchor % 3 === 2 ? 0 : 3} min={-100} max={100} step={0.5} unit="%" onChange={(x) => put({ x }, "x")} /><Slider label={cur.anchor > 6 ? "From the top" : cur.anchor > 3 ? "Below the middle" : "From the bottom"} value={cur.y} neutral={cur.anchor > 3 && cur.anchor < 7 ? 0 : 3} min={-100} max={100} step={0.5} unit="%" onChange={(y) => put({ y }, "y")} />
      {cur.kind !== "image" && <><StyleFields style={cur.style} put={(p) => put({ style: { ...cur.style, ...p } }, Object.keys(p).join())} text={cur.kind === "text" ? cur.text : "0123456789:"} base={6} /><Slider label="Opacity" value={cur.opacity} neutral={100} min={0} max={100} unit="%" onChange={(opacity) => put({ opacity }, "opacity")} /></>}
      <Span start={cur.start} end={cur.end} at={at} length={length} onChange={(start, end) => put({ start, end }, "span")} /></section>}</>;
}

const sizes = new Map<string, Promise<[number, number]>>();
/** Height compared with width, once for each picture file. */
function useShape(path: string) {
  const [k, setK] = useState(0.5);
  useEffect(() => { if (!path) return; let live = true; if (!sizes.has(path)) { if (sizes.size > 50) sizes.clear(); sizes.set(path, api.pictureSize(path)); } sizes.get(path)!.then(([w, h]) => live && setK(h / w), () => sizes.delete(path)); return () => { live = false; }; }, [path]);
  return k;
}
type Room = [number, number, number, number];
const rooms = new Map<string, Room>();
/** Where the drawn letters are around the anchor point, measured from what the engine draws. Until that is known, an estimate. */
function useRoom(o: Overlay, out: { w: number; h: number }): Room {
  const { size, ...look } = o.style, text = o.kind !== "image", key = JSON.stringify([o.kind, o.text, o.anchor, look, out.w, out.h]), full = `${key}|${size}`, [, seen] = useState(0), last = useRef<{ key: string; size: number; room: Room }>(undefined);
  useEffect(() => {
    if (!text || rooms.has(full)) return;
    let live = true;
    const t = setTimeout(() => void api.textBox({ ...o, start: 0, end: 0 }, out.w, out.h).then((r) => { if (!r) return; if (rooms.size > 200) rooms.clear(); rooms.set(full, r); if (live) seen((n) => n + 1); }, () => {}), 90);
    return () => { live = false; clearTimeout(t); };
  }, [full, text]);
  const exact = rooms.get(full);
  if (exact) last.current = { key, size, room: exact };
  if (exact || !text) return exact ?? [0, 0, 0, 0];
  // While the size is dragged, the last measurement grows with it.
  const was = last.current;
  if (was?.key === key) return was.room.map((n) => (n * size) / was.size) as Room;
  const [w, h] = textSize(o, out.w, out.h).map((n, i) => n / (i ? out.h : out.w)) as [number, number], col = (o.anchor - 1) % 3, row = Math.floor((o.anchor - 1) / 3), l = [0, -w / 2, -w][col]!, t = [-h, -h / 2, 0][row]!;
  return [l, t, l + w, t + h];
}
let pen: CanvasRenderingContext2D | null = null;
function textSize(o: Overlay, W: number, H: number): [number, number] {
  pen ??= document.createElement("canvas").getContext("2d");
  const px = (Math.min(W, H) * o.style.size) / 100, lines = (o.kind === "time" ? "00:00:00" : o.text || " ").split("\n");
  if (!pen) return [px * 5, px];
  pen.font = `${o.style.bold ? "bold " : ""}${px}px "${o.style.font}"`;
  return [Math.max(px, ...lines.map((l) => pen!.measureText(l).width)) * 0.76, px * lines.length];
}
/** Handles over the drawn picture. FFmpeg draws the overlays themselves, so what shows is what is saved. */
export function OverlayStage({ items, active, onSelect, onChange, out, now }: Omit<Props, "at" | "length"> & { out: { w: number; h: number }; now: number }) {
  const [ref, box] = useBox(), pic = box.w ? fit(out.w, out.h, box) : { w: 0, h: 0 };
  return <div ref={ref} className="pointer-events-none absolute inset-0 flex items-center justify-center">{pic.w > 0 && <div className="relative" style={{ width: pic.w, height: pic.h }}>
    {items.map((o, i) => (o.on && (o.kind !== "image" || o.path) && now >= o.start - 0.001 && (!o.end || now < o.end) ? <Box key={i} o={o} on={i === active} pic={pic} out={out} onSelect={() => onSelect(i)} onChange={(p, tag) => onChange(items.map((x, j) => (j === i ? { ...x, ...p } : x)), tag + i)} /> : null))}</div>}</div>;
}
function Box({ o, on, pic, out, onSelect, onChange }: { out: { w: number; h: number }; o: Overlay; on: boolean; pic: { w: number; h: number }; onSelect: () => void; onChange: (p: Partial<Overlay>, tag: string) => void }) {
  const shape = useShape(o.kind === "image" ? o.path : ""), room = useRoom(o, out), { w: W, h: H } = pic, [w, h] = o.kind === "image" ? [(W * o.width) / 100, ((W * o.width) / 100) * shape] : [Math.max(4, (room[2] - room[0]) * W), Math.max(4, (room[3] - room[1]) * H)];
  const col = (o.anchor - 1) % 3, row = Math.floor((o.anchor - 1) / 3), dx = (W * o.x) / 100, dy = (H * o.y) / 100;
  // Where the box would be at zero. Letters rarely fill their line exactly, so for text this comes from the measurement.
  const [ox, oy] = o.kind === "image" ? [[0, (W - w) / 2, W - w][col]!, [H - h, (H - h) / 2, 0][row]!] : [[0, W / 2, W][col]! + room[0] * W, [H, H / 2, 0][row]! + room[1] * H];
  const left = ox + (col === 2 ? -dx : dx), top = oy + (row === 0 ? -dy : dy);
  const place = (l: number, t: number) => { l = Math.min(Math.max(l, Math.min(0, W - w)), Math.max(0, W - w)); t = Math.min(Math.max(t, Math.min(0, H - h)), Math.max(0, H - h)); const x = col === 2 ? ox - l : l - ox, y = row === 0 ? oy - t : t - oy; onChange({ x: +((x / W) * 100).toFixed(2), y: +((y / H) * 100).toFixed(2) }, "move"); };
  const scale = (k: number) => (o.kind === "image" ? onChange({ width: +Math.min(100, Math.max(1, o.width * k)).toFixed(1) }, "size") : onChange({ style: { ...o.style, size: +Math.min(20, Math.max(2, o.style.size * k)).toFixed(1) } }, "size"));
  const drag = (grow: boolean) => (e: React.PointerEvent) => {
    if (e.button) return;
    e.preventDefault(); e.stopPropagation(); onSelect();
    const el = e.currentTarget as HTMLElement, x0 = e.clientX, y0 = e.clientY, r = el.closest("[data-overlay]")!.getBoundingClientRect(), cx0 = col === 2 ? r.right : col === 1 ? r.left + r.width / 2 : r.left, cy0 = row === 0 ? r.bottom : row === 1 ? r.top + r.height / 2 : r.top, d0 = Math.max(8, Math.hypot(x0 - cx0, y0 - cy0));
    el.setPointerCapture(e.pointerId); el.focus({ preventScroll: true });
    const move = (m: PointerEvent) => (grow ? scale(Math.hypot(m.clientX - cx0, m.clientY - cy0) / d0) : place(left + m.clientX - x0, top + m.clientY - y0));
    const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  };
  const keys = (grow: boolean) => (e: React.KeyboardEvent) => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); const n = e.shiftKey ? 10 : 1; if (grow) scale(1 + ((d[0]! - d[1]!) * n) / 50); else place(left + d[0]! * n, top + d[1]! * n); };
  // The handle sits away from the corner the overlay sticks to.
  const hx = col === 2 ? 0 : 100, hy = row === 0 ? 0 : 100;
  return <div data-overlay className="pointer-events-auto absolute" style={{ left, top, width: w, height: h }}><div tabIndex={0} role="group" aria-label={`${nameOf(o)}. Arrow keys move it.`} onPointerDown={drag(false)} onKeyDown={keys(false)} onFocus={onSelect} className={cx("absolute inset-0 cursor-move touch-none border outline-white!", on ? "border-white shadow-[0_0_0_1px_rgb(0_0_0/.5)]" : "border-transparent hover:border-white/60")} />
    {on && <button type="button" aria-label="Resize the overlay" onPointerDown={drag(true)} onKeyDown={keys(true)} className="absolute flex size-6 -translate-1/2 touch-none items-center justify-center" style={{ left: `${hx}%`, top: `${hy}%`, cursor: (hx === 0) === (hy === 0) ? "nwse-resize" : "nesw-resize" }}><i className="size-2.5 bg-white shadow-[0_0_0_1px_rgb(0_0_0/.45)]" /></button>}</div>;
}
