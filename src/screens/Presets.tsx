import { ArrowDown, ArrowLeft, ArrowUp, ChevronRight, Copy, Download, EyeOff, FileUp, Pencil, Play, Plus, RotateCcw, SlidersHorizontal, Star, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, asError } from "../lib/api";
import { count, FORMATS, lang, langCode, LANGS } from "../lib/format";
import { ask, attempt, go, loadPresets, openOp, pickFiles, toast, usePresets, useStore } from "../lib/store";
import type { AudioOpts, MediaFile, Overlay, Preset, Stage, Stream } from "../lib/types";
import { Button, Checkbox, cx, Field, IconButton, Mark, Menu, Modal, NumberBox, SearchBox, Segmented, Select, Switch } from "../ui/kit";
import { ActionBar, Slider, swap, TextBox, useDraft } from "../ui/shell";
import { STYLE, StyleFields, Position } from "./Burn";
import { ENCODE, presetOf, SOUND, TargetFields, type Target } from "./Export";
import { ChainEditor } from "./Filters";
import { AUDIO, audioFields, isLossy, useFormats } from "./Operation";
import { OverlayPanel } from "./Overlays";
import { NONE, SizePanel, TurnPanel } from "./Video";

const BLANK: Preset = { id: "", name: "", text: "", category: "Workflow", favourite: false, builtin: false, stages: [], template: "" };
export const STAGE: Record<Stage["do"], string> = { tracks: "Choose sound tracks", crop: "Crop", turn: "Turn", resize: "Resize", speed: "Change speed", filters: "Picture filters", overlays: "Overlays", subtitles: "Subtitles", audio: "Sound filters", export: "Save as video", sound: "Save as sound" };
const fresh: Record<Stage["do"], () => Stage> = {
  tracks: () => ({ do: "tracks", pick: "lang", langs: ["mal"] }), crop: () => ({ do: "crop", bars: true, area: [0, 0, 1, 1] }), turn: () => ({ do: "turn", rotate: 90, flipH: false, flipV: false }),
  resize: () => ({ do: "resize", resize: { kind: "short", value: 720, width: 0, height: 0, mode: "fit", upscale: false } }), speed: () => ({ do: "speed", speed: 1.5 }), filters: () => ({ do: "filters", steps: [] }), overlays: () => ({ do: "overlays", items: [] }),
  subtitles: () => ({ do: "subtitles", mode: "embed", style: STYLE }), audio: () => ({ do: "audio", steps: [] }), sound: () => ({ do: "sound", audio: { ...AUDIO }, timeline: false }),
  export: () => ({ do: "export", container: "mp4", encode: { ...ENCODE, copy: false }, sound: SOUND, subtitles: true, metadata: true, hdr: "", soundOnly: null, gifLoop: true, gifColors: 256 }),
};
const ends = (s: Stage) => s.do === "export" || s.do === "sound";

/** The steps in a few words. */
export function outline(s: Stage): string {
  switch (s.do) {
    case "tracks": return s.pick === "lang" ? `${s.langs.map((l) => lang(l)).join(", ")} sound` : s.pick === "all" ? "all sound tracks" : "the main sound track";
    case "crop": return s.bars ? "remove black bars" : "crop";
    case "turn": return s.rotate ? `turn ${s.rotate}°` : "mirror";
    case "resize": return s.resize.kind === "short" ? `${s.resize.value}p` : s.resize.kind === "percent" ? `${s.resize.value}%` : `${s.resize.width || "auto"} × ${s.resize.height || "auto"}`;
    case "speed": return `${s.speed}× speed`;
    case "filters": return count(s.steps.length, "picture filter");
    case "overlays": return count(s.items.length, "overlay");
    case "subtitles": return s.mode === "burn" ? "burn in subtitles" : "add subtitles";
    case "audio": return count(s.steps.length, "sound filter");
    case "export": return s.encode.copy ? `${s.container === "same" ? "same file type" : s.container.toUpperCase()}, picture copied` : `${s.container === "same" ? "same file type" : s.container.toUpperCase()}${s.container === "gif" ? "" : ` ${({ h264: "H.264", hevc: "H.265", av1: "AV1", vp9: "VP9", prores: "ProRes", mpeg4: "MPEG-4" } as Record<string, string>)[s.encode.family]}`}${s.encode.mode === "size" ? `, ${+(s.encode.target / 1048576).toFixed(1)} MB` : ""}`;
    case "sound": return s.audio.format.startsWith("original") ? "original sound" : (FORMATS[s.audio.format]?.label ?? s.audio.format) + (isLossy(s.audio.format) ? ` ${s.audio.kbps} kbps` : s.audio.depth ? ` ${s.audio.depth}-bit` : "");
  }
}

export default function Presets() {
  const list = usePresets(), [e, setE] = useDraft<{ edit?: Preset }>("preset-editor", () => ({})), [q, setQ] = useState(""), [cat, setCat] = useState("all"), [sel, setSel] = useState<string[]>([]), [picking, setPicking] = useState(false), [news, setNews] = useState<Awaited<ReturnType<typeof api.importPresets>>>();
  const file = useStore((s) => s.files.find((f) => f.path === s.selected && f.state === "ready") ?? s.files.find((f) => f.state === "ready"));
  if (e.edit) return <Editor p={e.edit} onChange={(p) => setE({ edit: { ...e.edit!, ...p } })} close={() => setE({ edit: undefined })} />;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), cats = [...new Set((list ?? []).map((p) => p.category || "Other"))];
  const hits = (list ?? []).filter((p) => (cat === "all" || (cat === "star" ? p.favourite : cat === "mine" ? !p.builtin : (p.category || "Other") === cat)) && words.every((w) => `${p.name} ${p.text} ${p.category} ${p.stages.map(outline).join(" ")}`.toLowerCase().includes(w)));
  const groups = [["Favourites", hits.filter((p) => p.favourite)] as const, ...cats.map((c) => [c, hits.filter((p) => !p.favourite && (p.category || "Other") === c)] as const)];
  const imports = async () => { const f = (await attempt(api.pick("presets")))?.[0]; if (!f) return; const r = await attempt(api.importPresets(f)); if (r) { await loadPresets(); setNews(r); } };
  const exports = async () => { const one = list?.find((p) => p.id === sel[0]); if (await attempt(api.exportPresets(sel, sel.length === 1 ? one!.name : "MediaKit presets"))) { toast(`${count(sel.length, "preset")} exported.`, "ok"); setPicking(false); setSel([]); } };
  return <div className="gutter h-full" data-keep="presets"><div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:p-8"><div className="flex items-start gap-2"><div className="mr-auto min-w-0"><h1 className="text-xl font-semibold">Presets</h1><p className="text-muted">Saved settings and workflows, for one file or a whole folder.</p></div>
    <Button kind="quiet" onClick={() => void imports()}><FileUp size={14} aria-hidden />Import</Button><Button kind="quiet" aria-pressed={picking} onClick={() => { setPicking(!picking); setSel([]); }}><Download size={14} aria-hidden />Export</Button><Button kind="primary" onClick={() => setE({ edit: BLANK })}><Plus size={14} aria-hidden />New</Button></div>
    <div className="mt-4 flex flex-wrap gap-2"><SearchBox label="Search presets" value={q} onChange={setQ} placeholder="Search presets" className="min-w-52 flex-1" />
      <div className="w-48 [&_button]:h-9"><Select label="Category" value={cat} onChange={setCat} options={[{ value: "all", label: "All" }, { value: "star", label: "Favourites" }, { value: "mine", label: "Made by you" }, ...cats.map((c) => ({ value: c, label: c }))]} /></div></div>
    {picking && <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md bg-tint px-3 py-2"><p className="mr-auto">Tick the presets to export. File locations, such as a logo, are left out.</p><Button kind="quiet" onClick={() => setPicking(false)}>Cancel</Button><Button kind="primary" off={!sel.length && "Tick at least one preset."} onClick={() => void exports()}>Export {sel.length || ""}</Button></div>}
    {!list ? <p className="mt-6 text-muted">Reading your presets.</p> : <div className="mt-4">{groups.map(([name, l]) => l.length ? <section key={name} aria-label={name} className="grid gap-x-6 border-t border-line py-3 @min-[760px]:grid-cols-[148px_minmax(0,1fr)]"><h2 className="py-2 text-base font-semibold">{name}</h2><ul>{l.map((p) => <li key={p.id} data-preset={p.id} className="group flex items-center gap-1 rounded-md pr-1 hover:bg-hover">
      {picking && <span className="pl-2"><Checkbox label={`Export ${p.name}`} checked={sel.includes(p.id)} onChange={(v) => setSel(v ? [...sel, p.id] : sel.filter((x) => x !== p.id))} /></span>}
      <button type="button" onClick={() => (picking ? setSel(sel.includes(p.id) ? sel.filter((x) => x !== p.id) : [...sel, p.id]) : go({ name: "run", preset: p.id }))} className="min-w-0 flex-1 rounded-md px-3 py-2 text-left focus-visible:-outline-offset-2"><span className="flex items-baseline gap-2"><span className="min-w-0 truncate text-base font-semibold" data-tip={p.name.length > 40 ? p.name : undefined}><Mark text={p.name} q={q} /></span><span className="shrink-0 text-xs text-faint">{p.builtin ? "Built-in" : p.stages.length > 1 ? "Your workflow" : "Yours"}</span></span>{p.text && <span className="block text-muted">{p.text}</span>}<span className="block truncate text-xs text-faint first-letter:uppercase">{p.stages.map(outline).join(", then ")}</span></button>
      <IconButton label={p.favourite ? `Remove ${p.name} from favourites` : `Add ${p.name} to favourites`} className={cx(p.favourite && "text-accent!")} onClick={() => void attempt(api.favouritePreset(p.id, !p.favourite)).then(loadPresets)}><Star size={15} fill={p.favourite ? "currentColor" : "none"} /></IconButton>
      {p.stages.some(ends) && !picking && <Button aria-label={`Use ${p.name}`} onClick={() => go({ name: "run", preset: p.id })}>Use</Button>}
      <Menu label={`More for ${p.name}`} width={250} items={[...(p.builtin ? [] : [{ label: "Edit", icon: Pencil, run: () => setE({ edit: p }) }]), { label: p.builtin ? "Copy and change" : "Make a copy", icon: Copy, run: () => setE({ edit: { ...p, id: "", builtin: false, favourite: false, name: `${p.name} copy`.slice(0, 80) } }) },
        ...(p.stages.some(ends) ? [{ label: "Open in the editor", icon: SlidersHorizontal, off: file ? undefined : "Open a file first.", run: () => void toEditor(p, file!) }] : []),
        { label: p.builtin ? "Hide" : "Delete", icon: p.builtin ? EyeOff : Trash2, danger: !p.builtin, run: () => ask({ title: `${p.builtin ? "Hide" : "Delete"} ${p.name}?`, text: p.builtin ? "Restore defaults brings it back." : "Jobs that already use it keep their settings.", confirm: p.builtin ? "Hide preset" : "Delete preset", danger: true, run: () => void attempt(api.deletePreset(p.id)).then(loadPresets) }) }]} /></li>)}</ul></section> : null)}
      {!hits.length && <p className="border-t border-line py-10 text-center text-muted">No preset matches.</p>}</div>}
    <Button kind="quiet" className="mt-2 -ml-3" onClick={() => ask({ title: "Restore built-in presets?", text: "Hidden presets come back. Your own presets stay as they are.", confirm: "Restore", run: () => void attempt(api.restorePresets()).then(async () => { await loadPresets(); toast("Built-in presets are back."); }) })}><RotateCcw size={14} aria-hidden />Restore defaults</Button>
    {news && <Modal title={news.added.length ? `${count(news.added.length, "preset")} imported` : "Nothing was imported"} onClose={() => setNews(undefined)}>{news.incomplete.length > 0 && <p className="mt-2 text-muted">Choose a picture or lookup table again in: {news.incomplete.join(", ")}.</p>}{news.refused.length > 0 && <><p className="mt-2">Refused because the settings aren't valid:</p><ul className="selectable mt-1 max-h-48 overflow-y-auto text-muted">{news.refused.map(([n, why], i) => <li key={i} className="[overflow-wrap:anywhere]"><span className="text-fg">{n}.</span> {why}</li>)}</ul></>}<div className="mt-5 flex justify-end"><Button kind="primary" onClick={() => setNews(undefined)}>Close</Button></div></Modal>}
  </div></div>;
}

/** Fills an editor with what the preset means for this file. */
export async function toEditor(p: Preset, f: MediaFile, track?: number) {
  const r = (await attempt(api.applyPreset(p, [{ path: f.path, track }])))?.[0], o = r?.operations[0];
  if (!o) { if (r?.error) toast(r.error.message, "bad"); return; }
  if (o.op === "video") openOp("video", undefined, { op: "video", recipe: o.recipe });
  else if (o.op === "audio") openOp("audio", undefined, { op: "audio", fx: o.fx, audio: o.audio, track: o.track });
  else if (o.op === "extract") openOp("extract", undefined, { op: "sound", track: o.track, audio: { ...o.audio, timeline: o.timeline } as Partial<AudioOpts> });
  else if (o.op === "convert") openOp("convert", undefined, { op: "sound", track: o.track, audio: o.audio });
  else toast("This preset has no editor of its own. Run it instead.");
}

function Editor({ p, onChange, close }: { p: Preset; onChange: (p: Partial<Preset>) => void; close: () => void }) {
  const [open, setOpen] = useState(p.stages.length ? -1 : 0), [error, setError] = useState<string>(), files = useStore((s) => s.files).filter((f) => f.state === "ready"), last = p.stages[p.stages.length - 1], finished = !!last && ends(last), [fit, setFit] = useState<{ name: string; text: string; ok: boolean }[]>();
  const put = (stages: Stage[]) => { setError(undefined); onChange({ stages }); };
  const add = (k: Stage["do"]) => { const s = fresh[k](), at = !ends(s) && finished ? p.stages.length - 1 : p.stages.length; put([...p.stages.slice(0, at), s, ...p.stages.slice(at)]); setOpen(at); };
  const save = async (then?: (p: Preset) => void) => { try { const r = await api.putPreset({ ...p, name: p.name.trim() }); await loadPresets(); toast(`${r.name} saved.`, "ok"); close(); then?.(r); } catch (e) { setError(asError(e).message); } };
  const sig = JSON.stringify([p.stages, files.map((f) => f.path)]);
  useEffect(() => { if (!files.length || !p.stages.length) { setFit(undefined); return; } let live = true; const some = files.slice(0, 5); const t = setTimeout(() => void api.applyPreset({ ...p, name: p.name || "x" }, some.map((f) => ({ path: f.path }))).then(async (r) => { const q = r.map((x, i) => ({ source: some[i]!.path, folder: null, name: null, labelTrack: false, operation: x.operations[0]! })), plans = await api.plan(q.filter((x) => x.operation)); if (!live) return; let n = 0; setFit(r.map((x, i) => { if (!x.operations[0]) return { name: some[i]!.name, ok: false, text: x.error?.message ?? "Doesn't fit." }; const a = plans[n++]!; return { name: some[i]!.name, ok: !a.error && !a.plan?.blocked, text: a.error?.message ?? a.plan?.blocked ?? `${a.plan!.output}. ${a.plan!.changes.join(", ") || a.plan!.quality.title}` }; })); }).catch(() => {}), 300); return () => { live = false; clearTimeout(t); }; }, [sig]);
  const free = (Object.keys(STAGE) as Stage["do"][]).filter((k) => ["filters", "audio", "overlays"].includes(k) || !p.stages.some((s) => s.do === k)).filter((k) => !(finished && (k === "export" || k === "sound")));
  return <div className="flex h-full flex-col"><div className="gutter min-h-0 flex-1"><div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:p-8 [&>*]:max-w-[760px]">
    <div className="flex items-center gap-2"><IconButton label="Back to presets" className="-ml-2" onClick={close}><ArrowLeft size={17} /></IconButton><h1 className="text-xl font-semibold">{p.id ? "Edit preset" : "New preset"}</h1></div>
    <div className="@container mt-5 space-y-3"><Field label="Name"><TextBox label="Name" value={p.name} onChange={(v) => onChange({ name: v.slice(0, 80) })} placeholder="Such as Course videos for the website" /></Field><Field label="Description"><TextBox label="Description" value={p.text} onChange={(text) => onChange({ text })} placeholder="Optional" /></Field>
      <Field label="Category"><TextBox label="Category" value={p.category} onChange={(v) => onChange({ category: v.slice(0, 40) })} /></Field></div>
    <h2 className="mt-6 text-base font-semibold">Steps</h2><p className="text-muted">All steps are combined into one export, so the picture is encoded once at most.</p>
    <ol aria-label="Steps" className="mt-2 border-t border-line">{p.stages.map((s, i) => <li key={i} className="border-b border-line"><div className="flex min-h-11 items-center gap-1"><button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)} className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 pr-2 text-left"><ChevronRight size={15} aria-hidden className={cx("shrink-0 text-faint transition-transform", open === i && "rotate-90")} /><span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-well text-xs text-muted tabular-nums" aria-hidden>{i + 1}</span><span className="shrink-0 font-semibold">{STAGE[s.do]}</span><span className="min-w-0 truncate text-muted">{outline(s)}</span></button>
      <IconButton label={`Move ${STAGE[s.do]} up`} off={i === 0 || ends(s) ? "It can't go further up." : undefined} className="size-7!" onClick={() => { put(swap(p.stages, i, i - 1)); setOpen(-1); }}><ArrowUp size={14} /></IconButton><IconButton label={`Move ${STAGE[s.do]} down`} off={i >= p.stages.length - (finished ? 2 : 1) ? "It can't go further down." : undefined} className="size-7!" onClick={() => { put(swap(p.stages, i, i + 1)); setOpen(-1); }}><ArrowDown size={14} /></IconButton><IconButton label={`Remove ${STAGE[s.do]}`} className="size-7!" onClick={() => { put(p.stages.filter((_, j) => j !== i)); setOpen(-1); }}><Trash2 size={14} /></IconButton></div>
      {open === i && <div className="@container max-w-[560px] space-y-3 pt-1 pb-4 pl-[51px]"><StageFields s={s} onChange={(n) => put(p.stages.map((x, j) => (j === i ? n : x)))} /></div>}</li>)}</ol>
    <div className="mt-3 w-64"><Select label="Add a step" value="" onChange={(v) => add(v as Stage["do"])} options={[{ value: "", label: "Add a step", off: "Choose one below." }, ...free.map((k) => ({ value: k, label: STAGE[k] }))]} /></div>
    {p.stages.length > 0 && !finished && <p className="mt-2 text-xs text-muted">{p.stages.every((s) => s.do === "filters" || s.do === "audio") ? "Without a saving step this is a chain you can load in the editors." : "Add Save as video or Save as sound last, or the original settings are kept."}</p>}
    <div className="@container mt-6 space-y-3"><Field label="File names" hint="Optional. Leave empty for your usual names, or use parts such as {name}, {resolution} and {preset}."><TextBox label="File names" value={p.template} onChange={(template) => onChange({ template })} placeholder="{name} - {preset}" /></Field></div>
    {p.stages.length > 0 && <section aria-label="Check with open files" className="mt-6 border-t border-line pt-3"><h2 className="font-semibold">With your open files</h2>{!files.length ? <p className="text-muted">Open a file to check these steps against it. <Button kind="quiet" onClick={() => void pickFiles()}>Open files</Button></p> : <ul className="mt-1 space-y-1">{(fit ?? []).map((x) => <li key={x.name}><span className="font-semibold">{x.name}</span><span className={cx("block", x.ok ? "text-muted" : "text-warn")}>{x.text}</span></li>)}</ul>}</section>}
  </div></div>
    <ActionBar actions={<><Button big onClick={close}>Cancel</Button><Button big off={!p.name.trim() ? "Enter a name." : !p.stages.length && "Add a step."} onClick={() => void save((r) => go({ name: "run", preset: r.id }))}><Play size={14} aria-hidden />Save and use</Button><Button kind="primary" big data-main off={!p.name.trim() ? "Enter a name." : !p.stages.length && "Add a step."} onClick={() => void save()}>Save preset</Button></>}><p role="alert" className="text-bad">{error}</p></ActionBar></div>;
}

const SOURCE = { bitDepth: null, sampleRate: null, channels: null } as unknown as Stream;
function StageFields({ s, onChange }: { s: Stage; onChange: (s: Stage) => void }) {
  const formats = useFormats(), [layer, setLayer] = useState(0);
  switch (s.do) {
    case "tracks": return <><Field label="Use"><Select label="Sound tracks to use" value={s.pick} onChange={(v) => onChange({ ...s, pick: v as "all" })} options={[{ value: "all", label: "Every track" }, { value: "default", label: "The track that plays first" }, { value: "first", label: "The first track" }, { value: "lang", label: "By language" }]} /></Field>
      {s.pick === "lang" && <Field label="Languages" hint="A file without any of them is skipped, with a note."><div className="grid w-full grid-cols-2 gap-1">{Object.keys(LANGS).filter((l) => l !== "und").map((l) => <Checkbox key={l} checked={s.langs.some((x) => langCode(x) === l)} onChange={(v) => onChange({ ...s, langs: v ? [...s.langs, l] : s.langs.filter((x) => langCode(x) !== l) })}>{lang(l)}</Checkbox>)}</div></Field>}</>;
    case "crop": return <><Field label="Crop"><Segmented label="Crop" value={s.bars ? "bars" : "area"} onChange={(v) => onChange({ ...s, bars: v === "bars", area: s.area[2] > 0.02 ? s.area : [0, 0, 1, 1] })} options={[{ value: "bars", label: "Black bars" }, { value: "area", label: "Fixed area" }]} /></Field>{s.bars ? <p className="text-muted">Looks for black bars in each file. Files without them stay as they are.</p>
      : <Field label="Area" hint="Left, top, width and height, in percent of the picture."><div className="flex flex-wrap gap-2">{(["Left", "Top", "Width", "Height"] as const).map((n, i) => <NumberBox key={n} className="w-20" label={n} unit="%" min={i > 1 ? 5 : 0} max={100} value={+(s.area[i]! * 100).toFixed(1)} onChange={(v) => { const a = [...s.area] as typeof s.area; a[i] = v / 100; if (i < 2) a[i + 2] = Math.min(a[i + 2]!, 1 - a[i]!); else a[i] = Math.min(a[i]!, 1 - a[i - 2]!); onChange({ ...s, area: a }); }} />)}</div></Field>}</>;
    case "turn": return <TurnPanel d={{ edit: { ...NONE, rotate: s.rotate, flipH: s.flipH, flipV: s.flipV } }} on={({ edit: e }) => onChange({ ...s, rotate: e.rotate, flipH: e.flipH, flipV: e.flipV })} />;
    case "resize": return <SizePanel d={{ edit: { ...NONE, resize: s.resize } }} on={({ edit: e }) => e.resize && onChange({ ...s, resize: e.resize })} />;
    case "speed": return <Slider label="Speed" value={s.speed} neutral={1} min={0.25} max={4} step={0.05} unit="×" onChange={(speed) => onChange({ ...s, speed })} />;
    case "filters": return <ChainEditor kind="video" steps={s.steps} onChange={(steps) => onChange({ ...s, steps })} />;
    case "audio": return <ChainEditor kind="audio" steps={s.steps} onChange={(steps) => onChange({ ...s, steps })} />;
    case "overlays": return <OverlayPanel items={s.items} active={layer} onSelect={setLayer} onChange={(items: Overlay[]) => onChange({ ...s, items })} />;
    case "subtitles": return <><Field label="Subtitles" hint="Uses the subtitle file with the same name next to each video."><Segmented label="Subtitles" value={s.mode} onChange={(v) => onChange({ ...s, mode: v as "burn" })} options={[{ value: "embed", label: "Add as a track" }, { value: "burn", label: "Burn in" }]} /></Field>{s.mode === "burn" && <><StyleFields style={s.style} put={(p) => onChange({ ...s, style: { ...s.style, ...p } })} base={STYLE.size} text="അAa" /><Field label="Position"><Position value={s.style.position} onChange={(position) => onChange({ ...s, style: { ...s.style, position } })} /></Field></>}</>;
    case "sound": { const a = audioFields(s.audio, (p) => onChange({ ...s, audio: { ...s.audio, ...p } }), SOURCE), copy = s.audio.format.startsWith("original"); return <><Field label="Format"><Select label="Format" value={s.audio.format} onChange={(format) => onChange({ ...s, audio: { ...s.audio, format } })} options={[{ value: "original", label: "Original", hint: "Exact copy, when nothing else changes" }, ...formats]} /></Field>{!copy && <>{a.advanced}</>}<Field label="Line up with video" help="The file starts and ends with the video, with silence added where the track has none."><Switch label="Line up with video" checked={s.timeline} onChange={(timeline) => onChange({ ...s, timeline })} /></Field></>; }
    case "export": {
      const kind = s.container === "same" ? "same" : s.container === "gif" ? "gif" : "type", d: Target = { container: kind === "type" ? s.container : "mp4", preset: presetOf(s.encode), encode: s.encode, sound: s.sound, hdr: s.hdr };
      const on = (p: Partial<Target>) => onChange({ ...s, container: kind === "type" ? (p.container ?? s.container) : s.container, encode: p.encode ?? s.encode, sound: p.sound ?? s.sound, hdr: p.hdr ?? s.hdr });
      return <><Field label="Save as"><Segmented label="Save as" value={kind} onChange={(v) => onChange({ ...s, container: v === "type" ? "mp4" : v, encode: v === "gif" ? { ...s.encode, copy: false, fps: s.encode.fps || 12 } : { ...s.encode, fps: kind === "gif" ? 0 : s.encode.fps } })} options={[{ value: "type", label: "Video" }, { value: "same", label: "Same type" }, { value: "gif", label: "GIF" }]} /></Field>
        {kind === "gif" ? <><Field label="Frame rate"><NumberBox label="Frame rate" value={s.encode.fps} min={1} max={50} onChange={(fps) => onChange({ ...s, encode: { ...s.encode, fps } })} /></Field><Field label="Repeat"><Switch label="Repeat" checked={s.gifLoop} onChange={(gifLoop) => onChange({ ...s, gifLoop })} /></Field></> : <><TargetFields d={d} on={on} files={[]} fixed={kind === "same"} />
          {!s.encode.copy && s.encode.mode === "quality" && <Slider label="Quality, exact" value={s.encode.level} neutral={60} min={0} max={100} onChange={(level) => onChange({ ...s, encode: { ...s.encode, level, native: null } })} help="100 is closest to the original." />}
          <Field label="Subtitles"><Switch label="Keep subtitles" checked={s.subtitles} onChange={(subtitles) => onChange({ ...s, subtitles })} /></Field><Field label="Keep metadata"><Switch label="Keep metadata" checked={s.metadata} onChange={(metadata) => onChange({ ...s, metadata })} /></Field>
          <Field label="Sound files" hint="What to do with files that have no picture."><Select label="Sound files" value={s.soundOnly?.format ?? ""} onChange={(format) => onChange({ ...s, soundOnly: format ? { ...AUDIO, ...s.soundOnly, format } : null })} options={[{ value: "", label: "Skip them" }, { value: "original", label: "Same format" }, ...formats]} /></Field></>}</>;
    }
  }
}
