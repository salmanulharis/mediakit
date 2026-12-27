import { Check, ChevronDown, ChevronRight, CircleHelp, Ellipsis, Search, X, type LucideIcon } from "lucide-react";
import { isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ask, dismiss, set, useStore } from "../lib/store";

export const cx = (...c: (string | false | undefined | null)[]) => c.filter(Boolean).join(" ");

/* Buttons. A disabled button stays focusable and explains itself. */
type BtnProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> & { kind?: "primary" | "plain" | "quiet" | "danger"; big?: boolean; off?: string | false };
export function Button({ kind = "plain", big, off, className, onClick, ...p }: BtnProps) {
  return <button type="button" {...p} aria-disabled={!!off || undefined} data-tip={off || p.title} title={undefined} aria-description={off || undefined} onClick={off ? undefined : onClick}
    className={cx("inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-semibold whitespace-nowrap transition-colors duration-100", big ? "h-9 px-4 text-base" : "h-8 px-3 text-sm",
      off ? "bg-hover text-faint" : kind === "primary" ? "bg-accent text-on-accent hover:bg-accent-hover" : kind === "danger" ? "border border-line-strong bg-raised text-bad hover:bg-bad-tint" : kind === "plain" ? "border border-line-strong bg-raised hover:bg-hover active:bg-pressed" : "text-muted hover:bg-hover hover:text-fg active:bg-pressed", className)} />;
}
export function IconButton({ label, off, className, onClick, children, tip, ...p }: { label: string; off?: string; tip?: string } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled">) {
  return <button type="button" {...p} aria-label={label} data-tip={off ?? tip ?? label} aria-disabled={!!off || undefined} aria-description={off} onClick={off ? undefined : onClick}
    className={cx("inline-flex size-8 shrink-0 items-center justify-center rounded-md transition-colors duration-100 aria-expanded:bg-pressed", off ? "text-faint opacity-60" : "text-muted hover:bg-hover hover:text-fg active:bg-pressed", className)}>{children}</button>;
}

/* One tooltip layer for anything with data-tip. */
export function Tooltips() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; up: boolean }>();
  useEffect(() => {
    let t = 0, cur: Element | null = null;
    const hide = () => { clearTimeout(t); cur = null; setTip(undefined); };
    const show = (e: Event) => {
      const el = (e.target as Element).closest?.("[data-tip]") ?? null;
      if (el === cur) return;
      hide(); cur = el;
      if (!el || (e.type === "focusin" && !el.matches(":focus-visible"))) return;
      t = window.setTimeout(() => {
        const text = el.getAttribute("data-tip"); if (!text || !el.isConnected) return;
        const r = el.getBoundingClientRect(), up = r.bottom + 70 > innerHeight;
        setTip({ text, x: Math.min(innerWidth - 136, Math.max(136, r.left + r.width / 2)), y: up ? r.top - 6 : r.bottom + 6, up });
      }, 350);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && hide();
    document.addEventListener("pointerover", show); document.addEventListener("focusin", show); document.addEventListener("pointerdown", hide); document.addEventListener("focusout", hide); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerover", show); document.removeEventListener("focusin", show); document.removeEventListener("pointerdown", hide); document.removeEventListener("focusout", hide); document.removeEventListener("keydown", key); };
  }, []);
  if (!tip) return null;
  return createPortal(<div role="tooltip" className="pointer-events-none fixed z-50 flex w-64 justify-center" style={{ left: tip.x - 128, top: tip.y, transform: tip.up ? "translateY(-100%)" : undefined }}>
    <div className="pop w-fit rounded-md bg-fg px-2.5 py-1.5 text-xs whitespace-pre-line text-canvas">{tip.text}</div></div>, document.body);
}
export const Help = ({ text }: { text: string }) => <button type="button" aria-label={`Help: ${text}`} data-tip={text} className="inline-flex size-5 items-center justify-center rounded-sm align-middle text-faint hover:text-fg"><CircleHelp size={14} aria-hidden /></button>;

/* Popover, anchored with fixed coordinates so scroll containers never clip it. */
function usePlace(anchor: RefObject<HTMLElement | null>, open: boolean, height: number, width?: number, right?: boolean) {
  const [st, setSt] = useState<{ left: number; top?: number; bottom?: number; width?: number; maxHeight: number }>();
  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const r = anchor.current.getBoundingClientRect(), below = innerHeight - r.bottom - 12, up = below < Math.min(height, 260) && r.top > below, w = width ?? r.width;
    setSt({ left: Math.max(8, Math.min(innerWidth - w - 8, right ? r.right - w : r.left)), ...(up ? { bottom: innerHeight - r.top + 4 } : { top: r.bottom + 4 }), width: w, maxHeight: Math.min(380, up ? r.top - 12 : below) });
  }, [open]);
  return st;
}
function useDismiss(refs: RefObject<HTMLElement | null>[], open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const down = (e: Event) => { if (!refs.some((r) => r.current?.contains(e.target as Node))) close(); };
    document.addEventListener("pointerdown", down); addEventListener("resize", close); document.addEventListener("scroll", down, true);
    return () => { document.removeEventListener("pointerdown", down); removeEventListener("resize", close); document.removeEventListener("scroll", down, true); };
  }, [open]);
}

export interface Option { value: string; label: string; hint?: string; off?: string }
export function Select({ value, options, onChange, label, id, className }: { value: string; options: Option[]; onChange: (v: string) => void; label: string; id?: string; className?: string }) {
  const [open, setOpen] = useState(false), [at, setAt] = useState(0);
  const btn = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null), uid = useId(), typed = useRef({ s: "", t: 0 });
  const cur = options.find((o) => o.value === value);
  const st = usePlace(btn, open, options.length * 44);
  useDismiss([btn, list], open, () => setOpen(false));
  useEffect(() => { if (open) list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" }); }, [at, open, st]);
  const show = () => { setAt(Math.max(0, options.findIndex((o) => o.value === value))); setOpen(true); };
  const choose = (i: number) => { const o = options[i]; if (!o || o.off) return; onChange(o.value); setOpen(false); btn.current?.focus(); };
  const move = (d: number) => setAt((i) => { let n = i; do n += d; while (options[n]?.off); return options[n] ? n : i; });
  const key = (e: React.KeyboardEvent) => {
    if (!open) { if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); if (!e.ctrlKey) show(); } return; }
    if (e.key === "Tab") { setOpen(false); return; }
    e.stopPropagation();
    if (e.key === "Escape") setOpen(false); else if (e.key === "ArrowDown") move(1); else if (e.key === "ArrowUp") move(-1); else if (e.key === "Home") setAt(0); else if (e.key === "End") setAt(options.length - 1);
    else if (e.key === "Enter" || e.key === " ") choose(at);
    else if (e.key.length === 1) { const n = Date.now(); typed.current = { s: n - typed.current.t < 700 ? typed.current.s + e.key : e.key, t: n }; const i = options.findIndex((o) => !o.off && o.label.toLowerCase().startsWith(typed.current.s.toLowerCase())); if (i >= 0) setAt(i); }
    else return;
    e.preventDefault();
  };
  return <>
    <button ref={btn} id={id} type="button" role="combobox" aria-label={label} aria-expanded={open} aria-haspopup="listbox" aria-controls={open ? uid : undefined} aria-activedescendant={open ? `${uid}-${at}` : undefined}
      onClick={() => (open ? setOpen(false) : show())} onKeyDown={key}
      className={cx("flex h-8 w-full min-w-0 items-center gap-2 rounded-md border border-line-strong bg-raised pr-2 pl-3 text-left transition-colors hover:border-control", className)}>
      <span className="min-w-0 flex-1 truncate">{cur?.label ?? "Choose"}</span><ChevronDown size={15} className="shrink-0 text-faint" aria-hidden />
    </button>
    {open && st && createPortal(<div ref={list} id={uid} role="listbox" aria-label={label} style={st} className="pop fixed z-40 overflow-y-auto rounded-lg border border-line bg-raised p-1 shadow-pop">
      {options.map((o, i) => <div key={o.value} id={`${uid}-${i}`} data-i={i} role="option" aria-selected={o.value === value} aria-disabled={!!o.off || undefined} onPointerMove={() => !o.off && setAt(i)} onClick={() => choose(i)}
        className={cx("flex items-start gap-2 rounded-md px-2 py-1.5", i === at && !o.off && "bg-hover", o.off && "text-faint")}>
        <Check size={15} className={cx("mt-0.5 shrink-0 text-accent", o.value !== value && "invisible")} aria-hidden />
        <span className="min-w-0"><span className="block truncate">{o.label}</span>{(o.off || o.hint) && <span className={cx("block text-xs", o.off ? "text-faint" : "text-muted")}>{o.off || o.hint}</span>}</span>
      </div>)}
    </div>, document.body)}
  </>;
}

export function Popover({ trigger, children, width = 280, label, menu, scroll }: { menu?: boolean; scroll?: boolean; trigger: (p: { ref: RefObject<HTMLButtonElement | null>; onClick: () => void; "aria-expanded": boolean; "aria-haspopup": "dialog" | "menu" }) => ReactNode; children: (close: () => void) => ReactNode; width?: number; label: string }) {
  const [open, setOpen] = useState(false), a = useRef<HTMLButtonElement>(null), b = useRef<HTMLDivElement>(null);
  const st = usePlace(a, open, menu ? 220 : 380, Math.min(width, innerWidth - 16), true);
  const close = () => setOpen(false);
  useDismiss([a, b], open, close);
  useEffect(() => { if (open && st) (b.current?.querySelector<HTMLElement>("button, input") ?? b.current)?.focus({ preventScroll: true }); }, [open, !!st]);
  return <>{trigger({ ref: a, onClick: () => setOpen(!open), "aria-expanded": open, "aria-haspopup": menu ? "menu" : "dialog" })}
    {open && st && createPortal(<div ref={b} role={menu ? "menu" : "dialog"} aria-label={label} tabIndex={-1} style={{ ...st, maxHeight: menu || scroll ? st.maxHeight : undefined }} onKeyDown={(e) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); a.current?.focus(); }
      if (menu && e.key === "Tab") close();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { const els = [...b.current!.querySelectorAll<HTMLElement>("button, input")]; const i = els.indexOf(document.activeElement as HTMLElement); els[(i + (e.key === "ArrowDown" ? 1 : -1) + els.length) % els.length]?.focus(); e.preventDefault(); }
    }} className="pop fixed z-40 overflow-y-auto rounded-lg border border-line bg-raised p-1 shadow-pop">{children(close)}</div>, document.body)}</>;
}

export interface Action { label: string; icon?: LucideIcon; run: () => void; off?: string; danger?: boolean }
/** Actions that aren't needed all the time, behind one button. */
export function Menu({ label, items, width = 220, className }: { label: string; items: Action[]; width?: number; className?: string }) {
  return <Popover menu width={width} label={label} trigger={(p) => <IconButton {...p} label={label} className={className}><Ellipsis size={17} /></IconButton>}>{(close) => items.map((x) =>
    <button key={x.label} type="button" role="menuitem" aria-disabled={!!x.off || undefined} aria-description={x.off} data-tip={x.off} onClick={x.off ? undefined : () => { close(); x.run(); }} className={cx("flex min-h-8 w-full items-center gap-2.5 rounded-md px-2.5 py-1 text-left focus-visible:-outline-offset-2", x.off ? "text-faint" : x.danger ? "text-bad hover:bg-bad-tint" : "hover:bg-hover")}>{x.icon && <x.icon size={16} strokeWidth={1.75} className={cx("shrink-0", !x.danger && "text-muted")} aria-hidden />}{x.label}</button>)}</Popover>;
}
/** Shows which letters of a name a search found. */
export function Mark({ text, q }: { text: string; q: string }) {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length) return <>{text}</>;
  return <>{text.split(new RegExp(`(${words.join("|")})`, "gi")).map((p, i) => (i % 2 ? <mark key={i} className="rounded-xs bg-tint text-accent">{p}</mark> : p))}</>;
}
/** A search box with its icon and a way to empty it. */
export function SearchBox({ value, onChange, label, className, ref, ...p }: { value: string; onChange: (v: string) => void; label: string; className?: string; ref?: RefObject<HTMLInputElement | null> } & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  return <div className={cx("relative min-w-0", className)}><Search size={16} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" aria-hidden />
    <input {...p} ref={ref} aria-label={label} value={value} spellCheck={false} onChange={(e) => onChange(e.target.value)} className="h-9 w-full rounded-md border border-line-strong bg-raised pr-9 pl-9 placeholder:text-faint hover:border-control focus:border-accent focus:outline-1 focus:outline-offset-0" />
    {value && <IconButton label="Clear the search" className="absolute! top-1 right-1 size-7!" onClick={() => onChange("")}><X size={14} /></IconButton>}</div>;
}
/** A native slider. The filled part runs from `from`, so a setting around zero grows from the middle. */
export function Range({ value, min, max, from = min, unset, className, ...p }: { value?: number; min: number; max: number; from?: number; unset?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "min" | "max">) {
  const at = (v: number) => (max > min ? ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * 100 : 0), v = value ?? Number(p.defaultValue ?? min);
  return <input {...p} type="range" min={min} max={max} value={value} data-unset={unset || undefined} className={cx("range", className)} style={{ "--a": `${at(Math.min(from, v))}%`, "--b": `${unset ? 0 : at(Math.max(from, v))}%` } as CSSProperties} />;
}

/* Native inputs underneath, so keyboard and screen readers work for free. */
export function Segmented({ value, options, onChange, label, cols }: { cols?: 4; value: string; options: Option[]; onChange: (v: string) => void; label: string }) {
  const name = useId();
  return <div role="radiogroup" aria-label={label} className={cx("max-w-full rounded-md border border-line-strong bg-well p-0.5", cols ? "grid w-full grid-cols-4" : "inline-flex flex-wrap in-data-transport:flex-nowrap")}>
    {options.map((o) => <label key={o.value} data-tip={o.hint} className={cx("relative inline-flex h-[26px] grow items-center justify-center rounded-sm px-2.5 whitespace-nowrap transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent", o.value === value ? "bg-raised font-semibold text-accent ring-1 ring-line-strong" : "text-muted hover:text-fg")}>
      <input type="radio" name={name} className="absolute inset-0 opacity-0" checked={o.value === value} onChange={() => onChange(o.value)} />{o.label}</label>)}
  </div>;
}
export function Choice({ checked, onChange, title, text, name }: { checked: boolean; onChange: () => void; title: string; text?: string; name: string }) {
  return <label className="flex items-start gap-2.5 py-1"><input type="radio" name={name} checked={checked} onChange={onChange} className="radio mt-0.5" /><span><span className="block">{title}</span>{text && <span className="block text-xs text-muted">{text}</span>}</span></label>;
}
export function Checkbox({ checked, onChange, children, label, off }: { checked: boolean; onChange: (v: boolean) => void; children?: ReactNode; label?: string; off?: boolean }) {
  return <label className="flex min-w-0 items-center gap-2.5"><input type="checkbox" aria-label={label} checked={checked} disabled={off} onChange={(e) => onChange(e.target.checked)} className="check" />{children}</label>;
}
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <label className={cx("relative inline-flex h-5 w-9 shrink-0 rounded-full border transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent", checked ? "border-accent bg-accent" : "border-control bg-raised")}>
    <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} className="absolute inset-0 opacity-0" />
    <span className={cx("absolute top-[3px] size-3 rounded-full transition-[left]", checked ? "left-[19px] bg-on-accent" : "left-[3px] bg-control")} /></label>;
}
export function Field({ label, help, hint, error, children }: { label: string; help?: string; hint?: ReactNode; error?: string; children: ReactNode }) {
  // A lone switch sits beside its label, even in a narrow panel.
  if (isValidElement(children) && children.type === Switch) return <div><div className="flex min-h-8 items-center gap-3 @min-[290px]:grid @min-[290px]:grid-cols-[104px_minmax(0,1fr)] @min-[420px]:grid-cols-[128px_minmax(0,1fr)]"><div className="mr-auto flex items-center gap-1 text-muted">{label}{help && <Help text={help} />}</div>{children}</div>{(error || hint) && <div className={cx("text-xs @min-[290px]:ml-29 @min-[420px]:ml-35", error ? "text-bad" : "text-muted")}>{error ?? hint}</div>}</div>;
  return <div className="grid gap-x-3 gap-y-0.5 @min-[290px]:grid-cols-[104px_minmax(0,1fr)] @min-[420px]:grid-cols-[128px_minmax(0,1fr)]">
    <div className="flex min-h-8 items-center gap-1 self-start text-muted">{label}{help && <Help text={help} />}</div>
    <div className="min-w-0"><div className="flex min-h-8 items-center">{children}</div>{error ? <p role="alert" className="mt-1 text-xs text-bad">{error}</p> : hint ? <div className="mt-1 text-xs text-muted">{hint}</div> : null}</div>
  </div>;
}
/** A number box that commits on blur or Enter, so half-typed values never reach the plan. */
export function NumberBox({ value, onChange, label, min = 0, max = 1e9, step = 1, unit, className, blank }: { blank?: string; value: number; onChange: (v: number) => void; label: string; min?: number; max?: number; step?: number; unit?: string; className?: string }) {
  const [text, setText] = useState<string>();
  const done = () => { if (text === undefined) return; const n = parseFloat(text.replace(",", ".")); if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n))); setText(undefined); };
  const nudge = (d: number) => { setText(undefined); onChange(Math.min(max, Math.max(min, +(value + d * step).toFixed(4)))); };
  return <span className={cx("inline-flex h-8 min-w-0 items-center rounded-md border border-line-strong bg-raised pr-2 outline-accent focus-within:border-accent focus-within:outline-1 hover:border-control", className ?? "w-28")}>
    <input inputMode="decimal" aria-label={label} value={text ?? (blank ? "" : String(+value.toFixed(3)))} placeholder={blank} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === "Enter" && !e.ctrlKey) done(); else if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); nudge(e.key === "ArrowUp" ? 1 : -1); } }} className="h-full w-full min-w-0 bg-transparent pl-2.5 tabular-nums outline-none!" />{unit && <span className="shrink-0 pl-1 text-faint">{unit}</span>}</span>;
}
const opened = new Set<string>();
/** With `keep`, it is still open after coming back to the page. */
export function Disclosure({ title, children, summary, bare, keep }: { keep?: string; title: string; summary?: string; bare?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(!!keep && opened.has(keep)), id = useId();
  const flip = () => { if (keep) opened[open ? "delete" : "add"](keep); setOpen(!open); };
  return <div className={bare ? "" : "border-t border-line pt-2"}><button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={flip} className="-ml-1.5 flex h-8 max-w-full items-center gap-1.5 rounded-md pr-2.5 pl-1.5 font-semibold hover:bg-hover">
    <ChevronRight size={15} aria-hidden className={cx("shrink-0 text-faint transition-transform", open && "rotate-90")} />{title}{summary && !open && <span className="truncate pl-1 font-normal text-faint">{summary}</span>}</button>
    {open && <div id={id} className="space-y-3 pt-2 pb-2">{children}</div>}</div>;
}
/** Without a value the length is unknown, so the bar moves instead of claiming a percentage. */
export function Progress({ value, label }: { value: number | null; label: string }) {
  return <div role="progressbar" aria-label={label} aria-valuenow={value === null ? undefined : Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100} className="h-1.5 w-full overflow-hidden rounded-full bg-pressed">
    {value === null ? <div className="sweep h-full w-1/3 rounded-full bg-accent" /> : <div className="h-full rounded-full bg-accent transition-[width] duration-200 ease-linear" style={{ width: `${value * 100}%` }} />}</div>;
}
export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="rounded-sm border border-line-strong bg-well px-1.5 py-0.5 font-sans text-xs text-muted">{children}</kbd>;

/* Dialogs and toasts */
/** Opens a dialog, and gives the focus back to where it was when it closes. The browser's own way misses this, because a field inside has the focus before the dialog opens. */
export function useDialog() {
  const ref = useRef<HTMLDialogElement>(null), [from] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => { ref.current?.showModal(); return () => { if (from?.isConnected && (!document.activeElement || document.activeElement === document.body)) from.focus({ preventScroll: true }); }; }, []);
  return ref;
}
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useDialog(), id = useId();
  return <dialog ref={ref} aria-labelledby={id} onClose={onClose} onKeyDown={(e) => e.stopPropagation()} onClick={(e) => e.target === ref.current && ref.current?.close()} className="pop m-auto w-[420px] max-w-[calc(100vw-32px)] rounded-lg border border-line bg-raised p-0 text-fg shadow-pop">
    <div className="p-5"><h2 id={id} className="text-lg font-semibold">{title}</h2>{children}</div></dialog>;
}
export function Dialogs() {
  const c = useStore((s) => s.confirm), keys = useStore((s) => s.shortcuts);
  return <>
    {c && <Modal title={c.title} onClose={() => ask()}><p className="mt-2 text-muted">{c.text}</p><div className="mt-5 flex flex-wrap justify-end gap-2">
      <Button onClick={() => ask()}>{c.cancel ?? "Go back"}</Button><Button kind={c.danger ? "danger" : "primary"} onClick={() => { ask(); c.run(); }}>{c.confirm}</Button></div></Modal>}
    {keys && <Modal title="Keyboard shortcuts" onClose={() => set({ shortcuts: false })}><dl className="mt-3 grid grid-cols-[1fr_auto] items-center gap-y-2">
      {[["Open files", "Ctrl", "O"], ["Search everything", "Ctrl", "K"], ["Start the current tool", "Ctrl", "Enter"], ["Play or pause", "Space"], ["Previous or next frame", "← →"], ["Back or forward one second", "Shift", "← →"], ["Set start or end of a cut", "I", "O"], ["Split audio at the playhead", "S"], ["Add a subtitle line or chapter", "N"], ["Undo or redo", "Ctrl", "Z", "Y"], ["Zoom a waveform", "Ctrl", "Wheel"], ["Home, Tools, Presets, Queue", "Alt", "1 – 4"], ["Settings", "Ctrl", ","], ["Show or hide the sidebar", "Ctrl", "B"], ["Go back", "Esc"], ["This list", "?"]].map(([n, ...k]) => <div key={n} className="contents"><dt>{n}</dt><dd className="flex gap-1">{k.map((x) => <Kbd key={x}>{x}</Kbd>)}</dd></div>)}</dl>
      <div className="mt-5 flex justify-end"><Button onClick={() => set({ shortcuts: false })}>Close</Button></div></Modal>}
  </>;
}
export function Toasts() {
  const list = useStore((s) => s.toasts);
  return <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-20 z-30 flex w-[340px] max-w-[calc(100vw-32px)] flex-col gap-2">
    {list.map((t) => <div key={t.id} className="pop pointer-events-auto flex items-start gap-2 rounded-lg border border-line bg-raised py-2 pr-1.5 pl-3 shadow-pop">
      <span className={cx("mt-[9px] size-2 shrink-0 rounded-full", t.tone === "ok" ? "bg-ok" : t.tone === "bad" ? "bg-bad" : "bg-accent")} aria-hidden />
      <p className="min-w-0 flex-1 py-1 [overflow-wrap:anywhere]">{t.text}</p>
      {t.action && <Button kind="quiet" className="h-7! px-2! text-accent!" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</Button>}
      <IconButton label="Dismiss" className="size-7!" onClick={() => dismiss(t.id)}><X size={14} /></IconButton></div>)}
  </div>;
}
