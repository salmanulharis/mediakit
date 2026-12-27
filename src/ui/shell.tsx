import { ArrowLeft, Redo2, RotateCcw, TriangleAlert, Undo2, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { clock, parseClock } from "../lib/format";
import { back, get, set, useStore } from "../lib/store";
import { Button, cx, Help, IconButton, NumberBox, Popover, Range } from "./kit";

/** Unfinished choices survive navigation, keyed by tool and files. */
export function useDraft<T extends object>(key: string, init: () => T): [T, (p: Partial<T>) => void] {
  const saved = useStore((s) => s.drafts[key]) as T | undefined;
  const v = saved ?? init();
  return [v, (p) => set((s) => ({ drafts: { ...s.drafts, [key]: { ...((s.drafts[key] as T | undefined) ?? v), ...p } } }))];
}

interface Past<T> { now: T; past: T[]; next: T[] }
export interface History<T> { v: T; put: (p: Partial<T>, tag?: string) => void; look: (p: Partial<T>) => void; undo?: () => void; redo?: () => void }
/** A draft with undo. `look` changes what is shown, such as the open page, without a step to undo. Changes with the same tag in quick succession, such as dragging a slider, count as one. */
export function useHistory<T extends object>(key: string, init: () => T): History<T> {
  const [h, setH] = useDraft<Past<T>>(key, () => ({ now: init(), past: [], next: [] })), last = useRef({ tag: "", at: 0 });
  const undo = h.past.length ? () => { last.current.tag = ""; setH({ now: h.past[h.past.length - 1]!, past: h.past.slice(0, -1), next: [h.now, ...h.next] }); } : undefined;
  const redo = h.next.length ? () => { last.current.tag = ""; setH({ now: h.next[0]!, past: [...h.past, h.now], next: h.next.slice(1) }); } : undefined;
  const keys = useRef({ undo, redo });
  keys.current = { undo, redo };
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (!e.ctrlKey || e.altKey || (k !== "z" && k !== "y") || document.querySelector("dialog[open]") || (e.target as Element).matches("textarea, input:not([type=range]):not([type=radio]):not([type=checkbox])")) return;
      e.preventDefault();
      (k === "y" || e.shiftKey ? keys.current.redo : keys.current.undo)?.();
    };
    addEventListener("keydown", f);
    return () => removeEventListener("keydown", f);
  }, []);
  return { v: h.now, undo, redo, look: (p) => { const cur = (get().drafts[key] as Past<T> | undefined) ?? h; setH({ now: { ...cur.now, ...p }, past: cur.past, next: cur.next }); }, put: (p, tag = "") => {
    const t = Date.now(), same = tag !== "" && last.current.tag === tag && t - last.current.at < 900, cur = ((get().drafts[key] as Past<T> | undefined) ?? h);
    last.current = { tag, at: t };
    setH({ now: { ...cur.now, ...p }, past: same ? cur.past : [...cur.past, cur.now].slice(-100), next: [] });
  } };
}
export const UndoButtons = ({ h }: { h: Pick<History<object>, "undo" | "redo"> }) => <div className="flex"><IconButton label="Undo" tip="Undo (Ctrl+Z)" off={h.undo ? undefined : "Nothing to undo."} onClick={h.undo}><Undo2 size={16} /></IconButton><IconButton label="Redo" tip="Redo (Ctrl+Y)" off={h.redo ? undefined : "Nothing to redo."} onClick={h.redo}><Redo2 size={16} /></IconButton></div>;

export interface Tab<S extends string> { id: S; name: string; icon: LucideIcon; changed?: boolean }
export function Bar<S extends string>({ title, detail, tabs, at, onTab, children }: { title: string; detail?: string; tabs: Tab<S>[]; at: S; onTab: (s: S) => void; children?: ReactNode }) {
  // With many tabs, a narrow window shows icons and the name of the open one.
  const dense = tabs.length > 5;
  return <div className="flex shrink-0 items-center gap-x-3 border-b border-line px-4 py-2">
    <IconButton label="Back" tip="Back (Esc)" className="-mr-1 -ml-1" onClick={back}><ArrowLeft size={17} /></IconButton>
    <div className="mr-auto flex min-w-0 items-baseline gap-3"><h1 className="truncate font-semibold" data-tip={title}>{title}</h1><span className={cx("shrink-0 text-xs text-faint tabular-nums", dense ? "@max-[1239px]:hidden" : "@max-[779px]:hidden")}>{detail}</span></div>{children}
    <div role="tablist" aria-label="Edits" className="flex shrink-0">{tabs.map((t) => <button key={t.id} type="button" role="tab" aria-selected={at === t.id} data-tip={t.name} onKeyDown={(e) => { const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (d) { e.preventDefault(); e.stopPropagation(); const all = e.currentTarget.parentElement!.children; (all[(tabs.indexOf(t) + d + all.length) % all.length] as HTMLElement).focus(); } }} onClick={() => onTab(t.id)} className={cx("relative flex h-8 items-center gap-1.5 rounded-md px-2.5 transition-colors", at === t.id ? "bg-tint font-semibold text-accent" : "text-muted hover:bg-hover hover:text-fg")}><t.icon size={16} strokeWidth={1.75} aria-hidden /><span className={cx(dense && at !== t.id && "@max-[979px]:sr-only")}>{t.name}</span>{t.changed && <span className="absolute top-1 right-1 size-1.5 rounded-full bg-accent"><span className="sr-only">, changed</span></span>}</button>)}</div></div>;
}
/** The settings column beside a working area, or below it in a narrow window. */
export const SIDE = "@container gutter max-h-[45%] shrink-0 border-line @max-[599px]:border-t @min-[600px]:max-h-none @min-[600px]:w-[272px] @min-[600px]:border-l @min-[760px]:w-[340px]";
/** The working area on the left, the settings for the open tab on the right. */
export function Split({ label, main, children }: { label: string; main: ReactNode; children: ReactNode }) {
  return <div className="flex min-h-0 flex-1 flex-col @min-[600px]:flex-row">{main}
    <aside key={label} aria-label={label} className={cx(SIDE, "space-y-3 p-4 pr-1.5")}>{children}</aside></div>;
}
export function PanelTitle({ text, reset, off }: { text: string; reset?: () => void; off?: boolean }) { return <div className="flex h-8 items-center"><h2 className="mr-auto text-lg font-semibold">{text}</h2>{reset && !off && <Button kind="quiet" onClick={reset}>Reset</Button>}</div>; }

/** The one footer every tool shares, so its buttons stay in the same place from the first step to the last. */
export function ActionBar({ children, actions, wide }: { children?: ReactNode; actions: ReactNode; wide?: boolean }) {
  return <div role="group" aria-label="Summary and actions" className={cx("@container shrink-0 border-t border-line", !wide && "overflow-hidden [scrollbar-gutter:stable]")}><div className={cx("mx-auto flex min-h-[68px] w-full items-center gap-6 py-2.5", wide ? "px-4" : "max-w-[1160px] px-6 @min-[900px]:px-8")}><div className="min-w-0 flex-1">{children}</div><div className="flex shrink-0 items-center gap-2">{actions}</div></div></div>;
}
export interface Note { text: string; warn?: boolean }
/** Warnings get a line of their own, so they can be read. Otherwise as many notes as fit in one line. The rest is counted, and the button opens the whole list. */
export function Notes({ list, title = "What happens", lead }: { list: Note[]; title?: string; lead?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(900), sorted = [...list].sort((a, b) => +!!b.warn - +!!a.warn);
  useEffect(() => { const o = new ResizeObserver(([e]) => setW(e!.contentRect.width)); o.observe(box.current!); return () => o.disconnect(); }, []);
  const warns = sorted.filter((x) => x.warn), n = warns.length ? Math.min(warns.length, 2) : Math.min(list.length, w < 380 ? 1 : w < 620 ? 2 : 3), more = list.length - n;
  return <div ref={box} className="flex min-h-5 min-w-0 flex-1 items-center gap-x-3 text-xs">{lead}
    <ul className={cx("flex min-w-0 text-muted", warns.length ? "flex-col gap-y-0.5" : "items-center gap-x-3")}>{sorted.slice(0, n).map((x) => <li key={x.text} data-tip={x.text} className={cx("flex min-w-0 gap-1.5", x.warn ? "items-start text-warn" : "items-center")}>{x.warn ? <TriangleAlert size={14} className="mt-px shrink-0" aria-label="Warning" /> : <span className="size-1 shrink-0 rounded-full bg-faint" aria-hidden />}<span className={x.warn ? (n > 1 ? "line-clamp-1" : "line-clamp-2") : "truncate"}>{x.text}</span></li>)}</ul>
    {list.length > 0 && <Popover scroll width={380} label={title} trigger={(p) => <button {...p} type="button" className="-my-0.5 h-5 shrink-0 rounded-sm px-1.5 font-semibold whitespace-nowrap text-fg underline decoration-line-strong underline-offset-2 hover:bg-hover">{more ? `+${more} more` : "Details"}</button>}>{() => <div className="p-3"><h2 className="font-semibold">{title}</h2><ul className="mt-1.5 space-y-1.5">{sorted.map((x) => <li key={x.text} className={cx("flex gap-2 [overflow-wrap:anywhere]", x.warn ? "text-warn" : "text-muted")}>{x.warn ? <TriangleAlert size={14} className="mt-[3px] shrink-0" aria-label="Note" /> : <span className="mt-2 size-1 shrink-0 rounded-full bg-faint" aria-hidden />}{x.text}</li>)}</ul></div>}</Popover>}
  </div>;
}

export function TimeBox({ value, onChange, label, className }: { value: number; onChange: (v: number) => void; label: string; className?: string }) {
  const [text, setText] = useState<string>(), n = text === undefined ? value : parseClock(text), bad = n === undefined;
  const done = () => { if (text !== undefined && n !== undefined) onChange(n); setText(undefined); };
  return <input aria-label={label} aria-invalid={bad} value={text ?? clock(value)} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === "Enter" && !e.ctrlKey) done(); if (e.key === "Escape" && text !== undefined) { e.stopPropagation(); setText(undefined); } }} className={cx("h-8 min-w-0 rounded-md border bg-raised px-2.5 tabular-nums focus:outline-1 focus:outline-offset-0", className ?? "w-full", bad ? "border-bad outline-bad" : "border-line-strong hover:border-control focus:border-accent")} />;
}
export function TextBox({ value, onChange, label, placeholder, className }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; className?: string }) {
  return <input aria-label={label} value={value} maxLength={500} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={cx("h-8 min-w-0 rounded-md border border-line-strong bg-raised px-3 placeholder:text-faint hover:border-control focus:border-accent focus:outline-1 focus:outline-offset-0", className ?? "w-full")} />;
}
/** A slider with an exact value beside it. `zero` names the resting state, such as Off, so it never looks like a chosen value. The reset arrow appears once it was moved. */
export function Slider({ label, value, onChange, min, max, step = 1, unit, neutral = 0, help, hint, off, zero }: { zero?: string; label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; unit?: string; neutral?: number; help?: string; hint?: ReactNode; off?: string }) {
  const n = (v: number) => onChange(+v.toFixed(3)), rest = !!zero && value === neutral;
  if (off) return <div className="text-faint"><span className="flex h-7 items-center gap-1">{label}{help && <Help text={help} />}</span><p className="text-xs">{off}</p></div>;
  return <div><div className="flex h-8 items-center gap-1"><span className="mr-auto text-muted">{label}{help && <Help text={help} />}</span>{value !== neutral && <IconButton label={`Reset ${label.toLowerCase()}`} className="size-7!" onClick={() => onChange(neutral)}><RotateCcw size={13} /></IconButton>}<NumberBox className="w-24" blank={rest ? zero : undefined} label={label} value={value} min={min} max={max} step={step} unit={unit} onChange={n} /></div>
    <Range aria-label={`${label} slider`} min={min} max={max} step={step} unset={rest} aria-valuetext={rest ? zero : undefined} from={max === 0 && zero ? 0 : min < 0 && max > 0 ? 0 : min} value={Math.min(max, Math.max(min, value))} onChange={(e) => n(+e.target.value)} className="block w-full" />{hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}</div>;
}

/** Pointer dragging for lists, because Windows hands browser drag and drop to the file handler. */
export function useSort(count: number, move: (from: number, to: number) => void) {
  const list = useRef<HTMLOListElement>(null), [drag, setDrag] = useState<{ from: number; to: number; dy: number }>();
  const grab = (from: number) => (e: React.PointerEvent) => {
    if (e.button) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement, y0 = e.clientY, row = list.current!.children[from]!.getBoundingClientRect().height;
    let to = from;
    el.setPointerCapture(e.pointerId);
    const on = (m: PointerEvent) => { to = Math.min(count - 1, Math.max(0, from + Math.round((m.clientY - y0) / row))); setDrag({ from, to, dy: m.clientY - y0 }); };
    const end = (m: PointerEvent) => { el.removeEventListener("pointermove", on); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); setDrag(undefined); if (m.type === "pointerup" && to !== from) move(from, to); };
    el.addEventListener("pointermove", on); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
  };
  const shift = (i: number) => (!drag ? undefined : i === drag.from ? `translateY(${drag.dy}px)` : i > drag.from && i <= drag.to ? "translateY(-100%)" : i < drag.from && i >= drag.to ? "translateY(100%)" : undefined);
  const row = (i: number) => ({ style: { transform: shift(i) }, className: cx("border-b border-line bg-canvas", drag?.from === i ? "relative z-10 rounded-md shadow-pop" : drag && "transition-transform") });
  return { list, grab, row };
}
export const swap = <T,>(l: T[], from: number, to: number) => { const n = [...l]; n.splice(to, 0, ...n.splice(from, 1)); return n; };
