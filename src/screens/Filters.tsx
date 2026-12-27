import { ArrowLeft, Copy, Eye, EyeOff, GripVertical, Library, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { count } from "../lib/format";
import { attempt, loadPresets, toast, useDefs, usePresets, useStore } from "../lib/store";
import type { Def, Detail, Preset, Step } from "../lib/types";
import { OptList, ParamFields, useHas, useRegistry } from "../ui/controls";
import { Button, cx, Field, IconButton, Mark, Popover, SearchBox, Switch } from "../ui/kit";
import { PanelTitle, swap, TextBox, TimeBox, useSort } from "../ui/shell";

export const RAW = "ffmpeg:";
export const newStep = (id: string, values: Step["values"] = {}): Step => ({ id, on: true, values, start: 0, end: 0 });
const nameOf = (s: Step, defs?: Def[]) => defs?.find((d) => d.id === s.id)?.name ?? s.id.replace(RAW, "");
const GROUPS = { video: ["Colour", "Improve", "Creative"], audio: ["Level", "Tone", "Repair", "Stereo", "Effects"] };

interface Props { kind: "video" | "audio"; steps: Step[]; onChange: (s: Step[], tag?: string) => void; at?: () => number; length?: number; hide?: string[]; title?: string; note?: string }
/** An ordered list of filters, with the settings of the chosen one below. */
export function ChainEditor({ kind, steps, onChange, at, length, hide = [], title, note }: Props) {
  const defs = useDefs(), has = useHas(), [open, setOpen] = useState(0), [adding, setAdding] = useState(false), before = useRef<boolean[]>([]), i = Math.min(open, steps.length - 1), cur = steps[i];
  const sort = useSort(steps.length, (a, b) => { onChange(swap(steps, a, b)); setOpen(b); }), off = steps.length > 0 && steps.every((s) => !s.on);
  const put = (p: Partial<Step>, tag?: string) => onChange(steps.map((s, j) => (j === i ? { ...s, ...p } : s)), tag && `${i}${tag}`);
  if (adding) return <Picker kind={kind} hide={hide} onClose={() => setAdding(false)} onPick={(id) => { onChange([...steps, newStep(id)]); setOpen(steps.length); setAdding(false); }} />;
  const def = cur && defs?.find((d) => d.id === cur.id), missing = def && has(...def.uses);
  return <><PanelTitle text={title ?? (kind === "video" ? "Picture filters" : "Sound filters")} reset={() => onChange([])} off={!steps.length} />
    {!steps.length && <p className="text-muted">{kind === "video" ? "Correct colours, sharpen, reduce noise, blur and more. Filters run from top to bottom." : "Shape the sound step by step. Filters run from top to bottom."}</p>}
    {steps.length > 0 && <div className="flex h-8 items-center"><span className="mr-auto text-muted" role="status">{off ? "All filters are off" : `${count(steps.length, "filter")}${steps.some((s) => !s.on) ? `, ${steps.filter((s) => !s.on).length} off` : ""}`}</span>
      <Button kind="quiet" aria-pressed={off} title={off ? undefined : "Turns every filter off, in the export too"} onClick={() => { if (off) onChange(steps.map((s, j) => ({ ...s, on: before.current[j] ?? true }))); else { before.current = steps.map((s) => s.on); onChange(steps.map((s) => ({ ...s, on: false }))); } }}>{off ? "Turn back on" : "Bypass all"}</Button></div>}
    {off && <p className="rounded-md bg-warn-tint px-3 py-2 text-xs">The export leaves them out too.{kind === "video" && at ? " To compare without changing the export, use Before and After under the preview." : ""}</p>}
    {steps.length > 0 && <ol ref={sort.list} aria-label="Filter chain" className="border-t border-line">{steps.map((s, j) => { const r = sort.row(j), name = nameOf(s, defs); return <li key={j} style={r.style} className={cx(r.className, "flex h-10 items-center gap-0.5", j === i && "bg-tint!")}>
      <button type="button" aria-label={`Move ${name}. Use the up and down arrow keys.`} onPointerDown={sort.grab(j)} onKeyDown={(e) => { const to = j + (e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0); if (to !== j && to >= 0 && to < steps.length) { e.preventDefault(); e.stopPropagation(); onChange(swap(steps, j, to)); setOpen(to); (sort.list.current?.children[to]?.firstElementChild as HTMLElement | null)?.focus(); } }} className="flex h-8 w-6 shrink-0 cursor-grab touch-none items-center justify-center text-faint"><GripVertical size={14} aria-hidden /></button>
      <button type="button" aria-pressed={j === i} onClick={() => setOpen(j)} className={cx("min-w-0 flex-1 truncate rounded-sm text-left", j === i && "font-semibold", !s.on && "text-faint line-through")}>{name}</button>{!s.on ? <span className="px-1 text-xs text-faint">Off</span> : Object.keys(s.values).length > 0 && <span className="mx-1 size-1.5 shrink-0 rounded-full bg-accent" data-tip="Changed from its defaults"><span className="sr-only">Changed</span></span>}
      <IconButton label={s.on ? `Turn off ${name}` : `Turn on ${name}`} className="size-7!" onClick={() => onChange(steps.map((x, k) => (k === j ? { ...x, on: !x.on } : x)))}>{s.on ? <Eye size={15} /> : <EyeOff size={15} />}</IconButton></li>; })}</ol>}
    <div className="flex flex-wrap items-center gap-1"><Button onClick={() => setAdding(true)} off={steps.length >= 40 && "A chain can hold 40 filters."}><Plus size={14} aria-hidden />Add filter</Button><Chains kind={kind} steps={steps} hide={hide} onLoad={(l) => { onChange(l); setOpen(0); }} /></div>
    {note && <p className="text-xs text-muted">{note}</p>}
    {cur && <section aria-label={`Settings of ${nameOf(cur, defs)}`} className="space-y-3 border-t border-line pt-3">
      <div className="flex items-center"><h3 className="mr-auto min-w-0 truncate font-semibold">{nameOf(cur, defs)}</h3><IconButton label="Reset this filter" off={Object.keys(cur.values).length ? undefined : "Nothing was changed."} onClick={() => put({ values: {} })}><RotateCcw size={14} /></IconButton><IconButton label="Duplicate this filter" onClick={() => { onChange([...steps.slice(0, i + 1), { ...cur, values: { ...cur.values } }, ...steps.slice(i + 1)]); setOpen(i + 1); }}><Copy size={14} /></IconButton><IconButton label="Remove this filter" onClick={() => { onChange(steps.filter((_, j) => j !== i)); setOpen(Math.max(0, i - 1)); }}><Trash2 size={15} /></IconButton></div>
      {missing && <p role="alert" className="text-warn">{missing}</p>}
      {def ? <><p className="text-xs text-muted">{def.help}{def.cost === 2 ? " Slow to process." : ""}{def.last ? " Always runs after the other filters." : ""}</p><ParamFields def={def} values={cur.values} onChange={(values, tag) => put({ values }, tag)} /></>
        : cur.id.startsWith(RAW) && <RawFields name={cur.id.slice(RAW.length)} step={cur} onChange={(values) => put({ values })} />}
      {def?.timed && kind === "video" && <Span start={cur.start} end={cur.end} at={at} length={length} onChange={(start, end) => put({ start, end }, "time")} />}</section>}</>;
}

/** Limits something to a stretch of the video. */
export function Span({ start, end, at, length, onChange, what = "Only for a while" }: { start: number; end: number; at?: () => number; length?: number; onChange: (start: number, end: number) => void; what?: string }) {
  const on = start > 0 || end > 0, last = length ?? 10, now = at ? at() : 0;
  return <><Field label={what}><Switch label={what} checked={on} onChange={(v) => { if (!v) return onChange(0, 0); const a = Math.min(now, Math.max(0, last - 0.5)); onChange(a, Math.min(last, a + 5)); }} /></Field>
    {on && <><div className="flex items-center gap-2"><TimeBox label="From" value={start} onChange={(v) => onChange(Math.max(0, v), end)} /><span className="text-muted">to</span><TimeBox label="Until" value={end || last} onChange={(v) => onChange(start, v)} /></div>
      {at && <div className="flex gap-1"><Button kind="quiet" className="-ml-3" onClick={() => onChange(at(), end && end <= at() ? 0 : end)}>Start at playhead</Button><Button kind="quiet" onClick={() => onChange(start >= at() ? 0 : start, at())}>End at playhead</Button></div>}
      {end > 0 && end <= start && <p role="alert" className="text-xs text-bad">The end must be after the start.</p>}</>}</>;
}

function RawFields({ name, step, onChange }: { name: string; step: Step; onChange: (v: Step["values"]) => void }) {
  const [d, setD] = useState<Detail>(), [error, setError] = useState<string>();
  useEffect(() => { let live = true; setD(undefined); setError(undefined); api.capability("filter", name).then((x) => live && setD(x), (e) => live && setError(String(e?.message ?? e))); return () => { live = false; }; }, [name]);
  if (error) return <p role="alert" className="text-bad">{error}</p>;
  if (!d) return <p className="text-muted">Reading the settings.</p>;
  return <><p className="text-xs text-muted">{d.text}. A technical FFmpeg filter. MediaKit checks each value's type and range, but not whether the result looks or sounds right.</p><OptList options={d.options} values={step.values} onChange={onChange} /></>;
}

function Picker({ kind, hide, onPick, onClose }: { kind: "video" | "audio"; hide: string[]; onPick: (id: string) => void; onClose: () => void }) {
  const defs = useDefs(), has = useHas(), expert = useStore((s) => s.settings.expert), [q, setQ] = useState(""), [tech, setTech] = useState(expert), { r, error } = useRegistry(tech), input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), fits = (t: string) => words.every((w) => t.toLowerCase().includes(w));
  const list = (defs ?? []).filter((d) => d.kind === kind && !hide.includes(d.id) && fits(`${d.name} ${d.help} ${d.words} ${d.group} ${d.uses.join(" ")}`)), raw = (tech && r?.filters.filter((f) => f.status === "controls" && f.io === (kind === "video" ? "V->V" : "A->A") && fits(`${f.name} ${f.text}`))) || [];
  const item = (id: string, name: string, text: string, off?: string) => <li key={id}><button type="button" aria-disabled={!!off || undefined} data-tip={off} onClick={() => !off && onPick(id)} className={cx("w-full rounded-md px-2.5 py-1.5 text-left", off ? "text-faint" : "hover:bg-hover active:bg-pressed")}><span className="block font-semibold"><Mark text={name} q={q} /></span><span className={cx("block text-xs", !off && "text-muted")}>{off ?? text}</span></button></li>;
  return <div onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}><div className="flex items-center gap-1"><IconButton label="Back to the chain" className="-ml-2" onClick={onClose}><ArrowLeft size={16} /></IconButton><h2 className="text-lg font-semibold">Add filter</h2></div>
    <SearchBox className="mt-2" ref={input} label="Search filters" value={q} onChange={setQ} onKeyDown={(e) => { if (e.key === "Enter" && !e.ctrlKey) { const f = list.find((d) => !has(...d.uses)); if (f) onPick(f.id); else if (raw[0]) onPick(RAW + raw[0].name); } }} placeholder="Search filters" />
    {[...GROUPS[kind], ...new Set(list.map((d) => d.group).filter((g) => !GROUPS[kind].includes(g)))].map((g) => { const l = list.filter((d) => d.group === g); return l.length ? <section key={g} aria-label={g} className="mt-3"><h3 className="px-2.5 text-xs font-semibold text-faint">{g}</h3><ul>{l.map((d) => item(d.id, d.name, d.help, has(...d.uses)))}</ul></section> : null; })}
    <div className="mt-3 border-t border-line pt-3"><Field label="Technical filters" help="Filters from your FFmpeg that MediaKit has no page of its own for. Their controls are made from what FFmpeg reports."><Switch label="Show technical filters" checked={tech} onChange={setTech} /></Field>
      {tech && (error ? <p className="text-bad">{error}</p> : !r ? <p className="text-muted">Reading what your FFmpeg offers.</p> : <ul className="mt-1">{raw.map((f) => item(RAW + f.name, f.name, f.text))}{!raw.length && <li className="text-muted">No technical filter matches.</li>}</ul>)}
      {!list.length && !raw.length && !tech && <p className="mt-2 text-muted">No filter matches. Technical filters may have one.</p>}</div></div>;
}

/** Whether a preset holds nothing but filters of one kind. */
export const chainOf = (p: Preset, kind: "video" | "audio"): Step[] | undefined => (p.stages.length && p.stages.every((s) => s.do === (kind === "video" ? "filters" : "audio")) ? p.stages.flatMap((s) => (s.do === "filters" || s.do === "audio" ? s.steps : [])) : undefined);
function Chains({ kind, steps, hide, onLoad }: { kind: "video" | "audio"; steps: Step[]; hide: string[]; onLoad: (s: Step[]) => void }) {
  const presets = usePresets(), mine = (presets ?? []).filter((p) => chainOf(p, kind)), [name, setName] = useState("");
  const save = async (close: () => void) => { const n = name.trim(); if (!n) return; const old = mine.find((p) => p.name === n && !p.builtin); if (await attempt(api.putPreset({ id: old?.id ?? "", name: n, text: "", category: kind === "video" ? "Picture filters" : "Sound filters", favourite: old?.favourite ?? false, builtin: false, template: "", stages: [kind === "video" ? { do: "filters", steps } : { do: "audio", steps }] }))) { await loadPresets(); toast(`${n} saved.`, "ok"); setName(""); close(); } };
  return <Popover label="Saved chains" width={260} trigger={(t) => <Button kind="quiet" {...t}><Library size={14} aria-hidden />Saved chains</Button>}>{(close) => <div className="max-h-80 overflow-y-auto">
    {mine.map((p) => <div key={p.id} className="flex items-center"><button type="button" className="min-w-0 flex-1 truncate rounded-md px-2.5 py-1.5 text-left hover:bg-hover" onClick={() => { onLoad(chainOf(p, kind)!.filter((s) => !hide.includes(s.id))); close(); }}>{p.name}</button><IconButton label={`Delete ${p.name}`} className="size-7!" onClick={() => void attempt(api.deletePreset(p.id)).then(loadPresets)}><Trash2 size={13} /></IconButton></div>)}
    {!mine.length && <p className="px-2.5 py-1.5 text-muted">No saved chains yet.</p>}
    <form className="mt-1 flex gap-1 border-t border-line p-1.5 pt-2" onSubmit={(e) => { e.preventDefault(); void save(close); }}><TextBox label="Name of the chain" placeholder={steps.length ? "Save this chain as" : "Add filters first"} value={name} onChange={(v) => setName(v.slice(0, 80))} /><Button off={!steps.length ? "Add filters first." : !name.trim() && "Enter a name."} onClick={() => void save(close)}>Save</Button></form></div>}</Popover>;
}
