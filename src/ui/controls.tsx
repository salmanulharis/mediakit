import { FolderOpen, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { fileName } from "../lib/format";
import { attempt, useStore } from "../lib/store";
import type { Def, Opt, Param, Registry, Value } from "../lib/types";
import { Button, Checkbox, cx, Field, IconButton, NumberBox, Range, SearchBox, Select, Switch } from "./kit";
import { Slider } from "./shell";

/** Why a control can't be used with the installed FFmpeg, if it can't. */
export const useHas = () => { const e = useStore((s) => s.engine); return (...names: string[]) => (!e || names.every((n) => e.filters.includes(n)) ? undefined : "Your FFmpeg doesn't include this. Choose another build in Settings."); };
export const Color = ({ label, value, onChange, unset }: { unset?: string; label: string; value: string; onChange: (v: string) => void }) => <label className="flex items-center gap-2 text-muted"><input type="color" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="h-7 w-9 rounded-sm border border-line-strong bg-raised p-0.5" />{unset ?? value}</label>;

/* MediaKit's own filters -------------------------------------------------- */
export const standard = (p: Param): Value => (p.kind === "choice" ? (p.options[p.value]?.[0] ?? "") : p.kind === "switch" ? p.value > 0 : p.kind === "number" ? p.value : p.text);
export const valueOf = (p: Param, values: Record<string, Value>): Value => values[p.id] ?? standard(p);
/** A filter works on one area only when that's switched on, so its position is hidden until then. */
const AREA = ["x", "y", "w", "h"];
export function ParamFields({ def, values, onChange }: { def: Def; values: Record<string, Value>; onChange: (v: Record<string, Value>, tag: string) => void }) {
  const area = def.params.find((p) => p.id === "area"), shown = def.params.filter((p) => !area || !AREA.includes(p.id) || valueOf(area, values) === true);
  const put = (p: Param, v: Value) => { const n = { ...values }; if (v === standard(p)) delete n[p.id]; else n[p.id] = v; onChange(n, p.id); };
  return <>{shown.map((p) => <ParamField key={p.id} p={p} value={valueOf(p, values)} onChange={(v) => put(p, v)} />)}</>;
}
function ParamField({ p, value, onChange }: { p: Param; value: Value; onChange: (v: Value) => void }) {
  const expert = useStore((s) => s.settings.expert), tech = expert ? <span className="font-mono text-faint">{p.tech}</span> : undefined;
  if (p.kind === "number") return <Slider label={p.name} value={value as number} neutral={p.value} min={p.min} max={p.max} step={p.step} unit={p.unit} help={p.help || undefined} hint={tech} onChange={onChange} />;
  return <Field label={p.name} help={p.help || undefined} hint={tech}>{
    p.kind === "choice" ? <Select label={p.name} value={String(value)} onChange={onChange} options={p.options.map(([value, label]) => ({ value, label }))} />
      : p.kind === "switch" ? <Switch label={p.name} checked={value === true} onChange={onChange} />
      : p.kind === "color" ? <Color label={p.name} value={String(value)} onChange={onChange} />
      : <FilePick value={String(value)} kind="lut" label={p.name} onChange={onChange} />}</Field>;
}
export function FilePick({ value, kind, label, onChange }: { value: string; kind: "lut" | "overlay" | "subtitle"; label: string; onChange: (v: string) => void }) {
  return <div className="flex min-w-0 flex-1 items-center gap-2"><Button onClick={async () => { const f = (await attempt(api.pick(kind)))?.[0]; if (f) onChange(f); }}><FolderOpen size={14} aria-hidden />{value ? "Change" : "Choose"}<span className="sr-only"> {label}</span></Button><span className={cx("min-w-0 truncate", value ? "text-muted" : "text-warn")} data-tip={value || undefined}>{value ? fileName(value) : "No file yet"}</span></div>;
}

/* Settings FFmpeg describes itself ----------------------------------------- */
let known: { engine: string; list: Promise<Registry> } | undefined;
/** The capability list, read once for each engine and only when something shows it. */
export function useRegistry(want = true) {
  const engine = useStore((s) => s.engine?.ffmpeg && s.engine.ffmpeg + s.engine.version), [r, setR] = useState<Registry>(), [error, setError] = useState<string>();
  useEffect(() => {
    if (!want || !engine) return;
    let live = true;
    if (known?.engine !== engine) known = { engine, list: api.capabilities() };
    known.list.then((x) => live && setR(x), (e) => { known = undefined; if (live) setError(String(e?.message ?? e)); });
    return () => { live = false; };
  }, [want, engine]);
  return { r, error };
}
const NAMES: Record<string, string> = { g: "Keyframe distance", bf: "B-frames", refs: "Reference frames" };
/** What a setting does, only where that's the same in every encoder that has it. FFmpeg's own words follow. */
const PLAINLY: Record<string, string> = {
  g: "The most frames between two complete pictures. Lower makes seeking quicker, higher saves space.", keyint_min: "The fewest frames between two complete pictures.",
  bf: "The most B-frames in a row. They save space and take a little more work to play.", refs: "How many other pictures a frame may refer to. More can save space, but some older players allow only a few.",
  sc_threshold: "How easily a change of scene starts a new complete picture.", threads: "How many processor threads to use. The default suits most computers.",
  maxrate: "The highest bitrate allowed. It only works together with a buffer size.", bufsize: "How long the bitrate may stay above its limit. Used together with the highest bitrate.",
  qmin: "The best quality step the encoder may use. A lower number is better quality.", qmax: "The worst quality step the encoder may use. A lower number is better quality.",
  tune: "Adjusts the encoder to one kind of picture, such as film or animation.",
};
const human = (n: string) => { if (NAMES[n]) return NAMES[n]; const t = n.replace(/[_-]+/g, " ").trim(); return t[0]!.toUpperCase() + t.slice(1); };
const sane = (n: number | null) => n !== null && Math.abs(n) < 1e6;
const shown = (n: number) => String(+n.toPrecision(6));
export const range = (o: Opt) => (o.min === null && o.max === null ? "" : o.min !== null && o.max !== null && sane(o.min) && sane(o.max) ? `${shown(o.min)} to ${shown(o.max)}` : sane(o.min) ? `${shown(o.min!)} or more` : sane(o.max) ? `${shown(o.max!)} or less` : "");
const TYPE: Record<string, string> = { boolean: "on or off", int: "whole number", int64: "whole number", uint64: "whole number", unsigned: "whole number", float: "number", double: "number", flags: "several values", duration: "seconds", color: "colour", image_size: "width × height", video_rate: "frames per second", rational: "ratio", pix_fmt: "pixel format", sample_fmt: "sample format", channel_layout: "channel layout" };
export const typeName = (o: Opt) => (o.choices.length && o.kind !== "flags" ? "list" : (TYPE[o.kind] ?? o.kind));

/** One control, chosen by the type FFmpeg reports. An untouched setting has no value and isn't sent. */
export function OptField({ o, value, onChange }: { o: Opt; value: Value | undefined; onChange: (v: Value | undefined) => void }) {
  const set = value !== undefined, limits = [typeName(o), range(o), o.default && `default ${o.default}`].filter(Boolean).join(", ");
  return <div className={cx("rounded-md px-2.5 py-2", set && "bg-tint/60")}>
    <div className="flex items-center gap-2"><span className="min-w-0 truncate font-semibold">{human(o.name)}</span><code className="min-w-0 truncate font-mono text-xs text-faint">{o.name}</code>{set && <IconButton label={`Reset ${o.name}`} tip="Back to the default" className="ml-auto size-6!" onClick={() => onChange(undefined)}><RotateCcw size={13} /></IconButton>}</div>
    {PLAINLY[o.name] && <p className="text-xs">{PLAINLY[o.name]}</p>}
    {o.text && <p className="text-xs text-muted [overflow-wrap:anywhere]">{o.text[0]!.toUpperCase() + o.text.slice(1)}</p>}
    <p className="text-xs text-faint [overflow-wrap:anywhere]">{limits}</p>
    {o.usable ? <div className="mt-1.5 flex min-h-8 items-center"><OptInput o={o} value={value} onChange={onChange} /></div> : <p className="mt-0.5 text-xs text-muted">Not adjustable here. {o.why}</p>}</div>;
}
function OptInput({ o, value, onChange }: { o: Opt; value: Value | undefined; onChange: (v: Value | undefined) => void }) {
  const lists = ["pix_fmt", "sample_fmt", "channel_layout"].includes(o.kind), { r } = useRegistry(lists), none = { value: "", label: o.default ? `Default (${o.default})` : "Default" };
  const list = (options: { value: string; label: string; hint?: string }[]) => <Select label={o.name} value={value === undefined ? "" : String(value)} onChange={(v) => onChange(v === "" ? undefined : v)} options={[none, ...options]} />;
  if (o.kind === "boolean") return <Select label={o.name} value={value === undefined ? "" : value === "auto" ? "auto" : value ? "on" : "off"} onChange={(v) => onChange(v === "" ? undefined : v === "auto" ? "auto" : v === "on")} options={[none, { value: "on", label: "On" }, { value: "off", label: "Off" }, ...(o.default === "auto" ? [{ value: "auto", label: "Automatic" }] : [])]} />;
  if (o.kind === "flags") { const on = Array.isArray(value) ? value : []; return <div className="grid w-full gap-1">{o.choices.map((c) => <Checkbox key={c.name} checked={on.includes(c.name)} onChange={(v) => { const n = v ? [...on, c.name] : on.filter((x) => x !== c.name); onChange(n.length ? n : undefined); }}><span className="min-w-0 truncate">{c.name}{c.text && <span className="text-xs text-faint"> {c.text}</span>}</span></Checkbox>)}</div>; }
  if (o.choices.length) return list(o.choices.map((c) => ({ value: c.name, label: c.name, hint: c.text || undefined })));
  if (lists) return list(((o.kind === "pix_fmt" ? r?.pixFmts : o.kind === "sample_fmt" ? r?.sampleFmts : r?.layouts) ?? []).map((x) => ({ value: x, label: x })));
  if (o.kind === "color") return <Color label={o.name} unset={value === undefined ? "Default" : undefined} value={typeof value === "string" ? value : "#000000"} onChange={onChange} />;
  if (o.kind === "image_size" || o.kind === "rational" || o.kind === "video_rate") return <Pair o={o} value={value} onChange={onChange} />;
  const whole = !["float", "double", "duration"].includes(o.kind), d = parseFloat(o.default), now = typeof value === "number" ? value : Number.isFinite(d) ? d : Math.min(Math.max(0, o.min ?? 0), o.max ?? 0), a = o.kind === "duration" ? 0 : (o.min ?? -1e9), b = o.kind === "duration" ? 1e6 : (o.max ?? 1e9);
  const step = whole ? 1 : b - a <= 2 ? 0.01 : b - a <= 20 ? 0.1 : 1, put = (v: number) => onChange(whole ? Math.round(v) : v);
  return <div className="flex w-full items-center gap-3"><NumberBox className="w-30" blank={value !== undefined ? undefined : o.default === "auto" ? "Automatic" : Number.isFinite(d) && String(d).length < 7 ? `Default (${d})` : "Default"} label={o.name} value={now} min={a} max={b} step={step} unit={o.kind === "duration" ? "s" : undefined} onChange={put} />{b - a <= 1000 && <Range aria-label={`${o.name} slider`} unset={value === undefined} aria-valuetext={value === undefined ? "Default" : undefined} min={a} max={b} step={step} value={now} onChange={(e) => put(+e.target.value)} className="flex-1" />}</div>;
}
/** Two numbers: a size, a ratio or a rate as a fraction. */
function Pair({ o, value, onChange }: { o: Opt; value: Value | undefined; onChange: (v: Value | undefined) => void }) {
  const sep = o.kind === "image_size" ? "x" : "/", [a, b] = String(value ?? (o.default || "")).split(/[x/:]/).map((x) => parseFloat(x)), x = Number.isFinite(a) ? a! : o.kind === "image_size" ? 1280 : 1, y = Number.isFinite(b) ? b! : o.kind === "image_size" ? 720 : 1, least = o.kind === "image_size" ? 1 : 0;
  return <div className="flex items-center gap-2"><NumberBox className="w-24" blank={value === undefined ? "Default" : undefined} label={`${o.name}, first number`} value={x} min={least} max={1e5} onChange={(v) => onChange(`${Math.round(v)}${sep}${y}`)} /><span className="text-muted">{o.kind === "image_size" ? "×" : "/"}</span><NumberBox className="w-24" blank={value === undefined ? "Default" : undefined} label={`${o.name}, second number`} value={y} min={1} max={1e5} onChange={(v) => onChange(`${x}${sep}${Math.round(v)}`)} /></div>;
}
/** Every setting of one component, with search, changed only, and reset. */
export function OptList({ options, values, onChange, empty }: { options: Opt[]; values: Record<string, Value>; onChange: (v: Record<string, Value>) => void; empty?: ReactNode }) {
  const [q, setQ] = useState(""), [mine, setMine] = useState(false), [all, setAll] = useState(false), changed = Object.keys(values).length;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), hits = options.filter((o) => (all || o.usable) && (!mine || values[o.name] !== undefined) && words.every((w) => `${o.name} ${o.text} ${o.aliases.join(" ")}`.toLowerCase().includes(w)));
  const locked = options.filter((o) => !o.usable).length, [most, setMost] = useState(30);
  if (!options.length) return <p className="text-muted">{empty ?? "This has no settings."}</p>;
  return <div className="space-y-2"><div className="flex items-center gap-2"><SearchBox className="flex-1" label="Search settings" value={q} onChange={setQ} placeholder={`Search ${options.length} settings`} /><Button kind="quiet" off={!changed && "Nothing was changed."} onClick={() => onChange({})}>Reset all</Button></div>
    <div className="flex flex-wrap gap-x-4 gap-y-1"><Checkbox checked={mine} onChange={setMine}>Changed only{changed ? ` (${changed})` : ""}</Checkbox>{locked > 0 && <Checkbox checked={all} onChange={setAll}>Show {locked} that can't be adjusted</Checkbox>}</div>
    <div className="space-y-1">{hits.slice(0, most).map((o) => <OptField key={o.name} o={o} value={values[o.name]} onChange={(v) => { const n = { ...values }; if (v === undefined) delete n[o.name]; else n[o.name] = v; onChange(n); }} />)}</div>
    {!hits.length && <p className="text-muted">{mine ? "Nothing was changed yet." : "No setting matches."}</p>}{hits.length > most && <Button kind="quiet" onClick={() => setMost(most + 60)}>Show more ({hits.length - most})</Button>}</div>;
}

/** Draws only the rows in view, so long lists stay quick. */
export function Virtual<T>({ items, height, row, className, label, keep }: { items: T[]; height: number; row: (x: T, i: number) => ReactNode; className?: string; label: string; keep?: string }) {
  const ref = useRef<HTMLDivElement>(null), [v, setV] = useState({ top: 0, h: 600 });
  useEffect(() => { const el = ref.current!, f = () => setV({ top: el.scrollTop, h: el.clientHeight }), o = new ResizeObserver(f); o.observe(el); el.addEventListener("scroll", f, { passive: true }); return () => { o.disconnect(); el.removeEventListener("scroll", f); }; }, []);
  const a = Math.max(0, Math.floor(v.top / height) - 4), b = Math.min(items.length, Math.ceil((v.top + v.h) / height) + 4);
  return <div ref={ref} role="list" data-keep={keep} aria-label={label} className={cx("overflow-y-auto", className)}><div className="relative" style={{ height: items.length * height }}>{items.slice(a, b).map((x, i) => <div key={a + i} role="listitem" aria-setsize={items.length} aria-posinset={a + i + 1} className="absolute inset-x-0" style={{ top: (a + i) * height, height }}>{row(x, a + i)}</div>)}</div></div>;
}
