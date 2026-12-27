import { ArrowLeft, ArrowRight, FolderPlus, Info, Pencil, Plus, SlidersHorizontal, TriangleAlert, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, asError } from "../lib/api";
import { chooseFolder, folderOptions } from "../lib/folders";
import { count, isText, isVideo, nameError, of, size, streamDetail, trackName } from "../lib/format";
import { ask, attempt, back, closeFile, go, openPaths, pickFiles, pickFolder, toast, usePlans, usePresets, useStore } from "../lib/store";
import type { MediaFile, Planned, Preset, Ready, Request } from "../lib/types";
import { Virtual } from "../ui/controls";
import { Button, Checkbox, cx, Disclosure, Field, IconButton, Popover, Progress, Select } from "../ui/kit";
import { Thumb } from "../ui/media";
import { ActionBar, TextBox, useDraft } from "../ui/shell";
import { Fate } from "./Export";
import { CommandPreview } from "./Operation";
import { outline, toEditor } from "./Presets";

/** What differs for one file. */
interface Own { track?: number; name?: string; preset?: string }
interface Draft { preset?: string; own: Record<string, Own>; skip: string[]; folder?: string | null; template?: string; deep: boolean; only: "all" | "video" | "audio" }
export const PARTS: [string, string][] = [["name", "Original name"], ["index:2", "Number, 01"], ["resolution", "Such as 720p"], ["codec", "Such as H.264"], ["format", "File type"], ["language", "Language of the sound"], ["preset", "Preset name"], ["date", "Today"], ["width", "Width"], ["height", "Height"], ["track", "Track number"], ["extension", "Original ending"]];

/** One preset for any number of files. */
export default function Run({ preset }: { preset?: string }) {
  const presets = usePresets(), all = useStore((s) => s.files), prefs = useStore((s) => s.settings), noEngine = useStore((s) => s.engineError);
  const [d, on] = useDraft<Draft>("run", () => ({ own: {}, skip: [], deep: false, only: "all" })), [starting, setStarting] = useState(false);
  useEffect(() => { if (preset && preset !== d.preset) on({ preset, template: undefined }); }, [preset]);
  const usable = (presets ?? []).filter((p) => p.stages.some((s) => s.do === "export" || s.do === "sound")), cur = usable.find((p) => p.id === (d.preset ?? preset)), folder = d.folder === undefined ? prefs.folder : d.folder, template = d.template ?? (cur?.template || prefs.template);
  const files = useMemo(() => all.filter((f) => !isText(f) && (d.only === "all" || (d.only === "video") === isVideo(f) || f.state !== "ready")), [all, d.only]), reading = files.filter((f) => f.state === "reading").length;
  const presetFor = (f: MediaFile) => usable.find((p) => p.id === d.own[f.path]?.preset) ?? cur;

  /* What the preset means for each file: its tracks, black bars and subtitles. */
  const [ready, setReady] = useState<Record<string, { sig: string; r: Ready }>>({}), sigOf = (f: MediaFile) => JSON.stringify([presetFor(f), d.own[f.path]?.track]);
  const wanted = files.filter((f) => f.state === "ready" && presetFor(f) && !d.skip.includes(f.path)), need = wanted.filter((f) => ready[f.path]?.sig !== sigOf(f));
  useEffect(() => {
    if (!need.length) return;
    let live = true;
    // Files with the same preset are asked together, in small groups so the list fills while it works.
    const p = presetFor(need[0]!)!, group = need.filter((f) => presetFor(f) === p).slice(0, 24), sigs = group.map(sigOf);
    api.applyPreset(p, group.map((f) => ({ path: f.path, track: d.own[f.path]?.track }))).catch((e): Ready[] => group.map(() => ({ operations: [], matches: [], error: asError(e) }))).then((r) => { if (live) setReady((x) => ({ ...x, ...Object.fromEntries(group.map((f, i) => [f.path, { sig: sigs[i]!, r: r[i]! }])) })); });
    return () => { live = false; };
  }, [need.map((f) => f.path).join("|"), need.map(sigOf).join("|")]);
  const rows = files.map((f) => ({ f, r: ready[f.path]?.sig === (presetFor(f) && sigOf(f)) ? ready[f.path]!.r : undefined }));
  const units = useMemo(() => { let n = 0; return rows.filter(({ f, r }) => r?.operations.length && !d.skip.includes(f.path)).flatMap(({ f, r }) => { n++; return r!.operations.map((operation): Request => ({ source: f.path, folder: folder ?? null, name: d.own[f.path]?.name ?? null, labelTrack: r!.operations.length > 1, operation, template: template || null, index: n, preset: presetFor(f)!.name })); }); }, [JSON.stringify([rows.map((x) => [x.f.path, !!x.r]), ready, d.skip, d.own, folder, template])]);
  const answers = usePlans(units), [onlySkipped, setOnlySkipped] = useState(false);
  const good = units.filter((_, i) => answers?.[i]?.plan && !answers[i]!.plan!.blocked), clash = answers?.filter((a) => a.plan?.clash === "exists").length ?? 0, bad = rows.filter(({ f, r }) => !d.skip.includes(f.path) && (f.state === "error" || (r && !r.operations.length))).length + (answers ? units.length - good.length : 0), bytes = answers?.reduce((n, a) => n + (a.plan?.size ?? 0), 0) ?? 0;
  /* Where each file stands, worked out once for the list, the counts and the filter. */
  const lines = useMemo(() => { const by = new Map<string, { u: Request; a?: Planned }[]>(); units.forEach((u, i) => { const l = by.get(u.source); if (l) l.push({ u, a: answers?.[i] }); else by.set(u.source, [{ u, a: answers?.[i] }]); }); return rows.map(({ f, r }) => { const skip = d.skip.includes(f.path), plans = by.get(f.path) ?? [], p = plans[0]?.a?.plan, problem = f.state === "error" ? f.error?.message : r?.error?.message ?? plans.find((x) => x.a?.error)?.a?.error?.message ?? p?.blocked ?? undefined, waiting = f.state === "reading" || (!!cur && !skip && !r) || (!!r?.operations.length && !answers); return { f, r, skip, plans, p, problem, waiting }; }); }, [rows, units, answers, d.skip, cur]), left = lines.filter((x) => x.skip || x.problem).length, shown = onlySkipped && left ? lines.filter((x) => x.skip || x.problem) : lines, single = files.length === 1 ? lines[0] : undefined;
  const patternError = template && answers?.length && answers.every((a) => a.error) ? answers[0]!.error!.message : undefined;
  const off = noEngine ? "FFmpeg isn't available. Open Settings to choose it." : !cur ? "Choose a preset." : !files.length ? "Add files first." : reading || need.length || !answers ? "Checking the files." : !good.length ? "No file fits this preset." : undefined;
  const own = (path: string, p: Partial<Own>) => on({ own: { ...d.own, [path]: { ...d.own[path], ...p } } });
  const addFolder = async () => { const f = await pickFolder(); if (f) await openPaths([f], false, d.deep); };
  const start = async () => {
    const run = async () => { setStarting(true); const r = await attempt(api.start(good)); setStarting(false); if (!r) return; if (r.skipped.length) toast(`${count(r.skipped.length, "file")} skipped because the name already exists.`); if (r.ids.length) { toast(`${count(r.ids.length, "job")} added to the queue.`, "ok"); go({ name: "queue" }); } };
    if (clash && prefs.existing === "ask") ask({ title: `${count(clash, "file")} already ${clash === 1 ? "exists" : "exist"}`, text: "Save new copies with a number added? The existing files stay as they are.", confirm: "Keep both", run: () => void run() }); else await run();
  };
  const tracks = (f: MediaFile, r?: Ready) => (r && r.matches.length > 1 ? of(f, "audio").filter((s) => r.matches.includes(s.index)) : []);

  return <div className="flex h-full flex-col"><div className="flex min-h-0 flex-1 flex-col overflow-hidden [scrollbar-gutter:stable]"><div className="mx-auto flex min-h-0 w-full max-w-[1160px] flex-1 flex-col p-6 pb-0 @min-[900px]:px-8 @min-[900px]:pt-8">
    <div className="flex items-center gap-2"><IconButton label="Back" tip="Back (Esc)" className="-ml-2" onClick={back}><ArrowLeft size={17} /></IconButton><h1 className="text-xl font-semibold">Process files with a preset</h1></div>
    <div className="mt-4 grid min-h-0 flex-1 gap-x-8 gap-y-4 @max-[759px]:overflow-y-auto @min-[760px]:grid-cols-[minmax(0,1fr)_300px]">
      <section aria-label="Files" className={cx("flex min-w-0 flex-col", single ? "@min-[760px]:min-h-64" : "min-h-64")}><div className="flex flex-wrap items-center gap-1.5 pb-2"><h2 className="mr-auto text-base font-semibold">{files.length ? count(files.length, "file") : "Files"}{left > 0 && <span className="ml-2 text-sm font-normal text-muted tabular-nums">{files.length - left} included, {left} skipped</span>}</h2>
        {left > 0 && files.length > 8 && <Button kind="quiet" aria-pressed={onlySkipped} onClick={() => setOnlySkipped(!onlySkipped)}>{onlySkipped ? "Show all" : "Show skipped"}</Button>}
        {files.length > 1 && <div className="w-32"><Select label="Show" value={d.only} onChange={(v) => on({ only: v as "all" })} options={[{ value: "all", label: "All types" }, { value: "video", label: "Videos only" }, { value: "audio", label: "Sound only" }]} /></div>}
        <Button onClick={() => void pickFiles()}><Plus size={14} aria-hidden />Files</Button><Button onClick={() => void addFolder()}><FolderPlus size={14} aria-hidden />Folder</Button><Checkbox checked={d.deep} onChange={(deep) => on({ deep })}>With subfolders</Checkbox></div>
        {!files.length ? <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-control bg-well p-6 text-center"><p className="text-base font-semibold">Add the files to process</p><p className="mt-0.5 text-muted">Or drop files and folders anywhere in this window.</p></div>
          : <><Virtual className={cx("border-t border-line", single ? "h-[61px] shrink-0" : "min-h-0 flex-1")} label="Files to process" items={shown} height={60} row={({ f, r, skip, plans, p, problem, waiting }) => { const choice = tracks(f, r); return <div data-file={f.name} className={cx("flex h-full items-center gap-3 border-b border-line", skip ? "opacity-60" : problem && "bg-well [&_img]:opacity-40 [&_img]:grayscale")}>
            {/* The choice is remembered: the tick returns when another preset suits the file. */}
            <Checkbox label={problem && !skip ? `${f.name} can't be included` : `Include ${f.name}`} off={!!problem && !skip} checked={!skip && !problem} onChange={(v) => on({ skip: v ? d.skip.filter((x) => x !== f.path) : [...d.skip, f.path] })} /><Thumb file={f} className="w-14" />
            <div className="min-w-0 flex-1"><p className={cx("truncate", problem && !skip && "text-muted")} data-tip={f.path}>{f.name}</p><p className={cx("flex min-w-0 items-center gap-1.5 text-xs", problem ? "text-warn" : "text-muted")} data-tip={problem ?? p?.output}>{!skip && !waiting && (problem ? <TriangleAlert size={13} className="shrink-0" aria-hidden /> : p && <ArrowRight size={13} className="shrink-0 text-faint" aria-hidden />)}<span className="truncate">{skip ? "Skipped" : problem ? `Skipped: ${problem}` : waiting ? "Checking" : p ? <>{plans.length > 1 ? `${plans.length} files, ` : ""}<span data-out>{p.output}</span>{p.clash && <span className="text-faint"> (numbered, because the name is taken)</span>}{d.own[f.path]?.preset && <span className="text-accent"> with {presetFor(f)?.name}</span>}</> : ""}</span></p></div>
            {!skip && problem && <span className="shrink-0 rounded-sm border border-warn px-1.5 text-xs leading-5 text-warn">Not included</span>}
            {!skip && !problem && !!p?.size && <span className="hidden shrink-0 text-xs text-muted tabular-nums @min-[900px]:block">about {size(plans.reduce((n, x) => n + (x.a?.plan?.size ?? 0), 0))}</span>}
            {choice.length > 0 && !skip && <div className="w-44 shrink-0"><Select label={`Sound track of ${f.name}`} value={String(d.own[f.path]?.track ?? "")} onChange={(v) => own(f.path, { track: v ? +v : undefined })} options={[{ value: "", label: `${choice.length} tracks match`, hint: "Uses the preset's rule" }, ...choice.map((s) => ({ value: String(s.index), label: trackName(f, s), hint: streamDetail(s) }))]} /></div>}
            <Popover label={`Settings for ${f.name}`} width={300} trigger={(t) => <IconButton label={`Change ${f.name}`} tip="Only for this file" className={cx((d.own[f.path]?.name || d.own[f.path]?.preset) && "text-accent!")} {...t}><Pencil size={14} /></IconButton>}>{(close) => <OneFile f={f} own={d.own[f.path] ?? {}} presets={usable} base={p?.base} onChange={(x) => own(f.path, x)} edit={cur ? () => { close(); void toEditor(presetFor(f)!, f, d.own[f.path]?.track); } : undefined} />}</Popover>
            <IconButton label={`Remove ${f.name}`} className="size-7!" onClick={() => closeFile(f.path)}><X size={14} /></IconButton></div>; }} />{single?.p && !single.skip && <div className="pt-4 @min-[760px]:min-h-0 @min-[760px]:flex-1 @min-[760px]:overflow-y-auto @min-[760px]:[scrollbar-gutter:stable]"><Fate plan={single.p} files={[single.f]} problem={single.problem} /></div>}</>}</section>
      <aside aria-label="Settings" className="@container gutter min-w-0 space-y-3 pb-4 @max-[759px]:overflow-visible @min-[760px]:border-l @min-[760px]:border-line @min-[760px]:pl-6">
        <Field label="Preset"><Select label="Preset" value={cur?.id ?? ""} onChange={(id) => on({ preset: id, template: undefined })} options={[...usable].sort((a, b) => +b.favourite - +a.favourite).map((p) => ({ value: p.id, label: p.name, hint: p.text || undefined }))} /></Field>
        {cur && <ol aria-label="What it does" className="list-decimal space-y-0.5 pl-5 text-muted marker:text-faint">{cur.stages.map((s, i) => <li key={i}><span className="inline-block first-letter:uppercase">{outline(s)}</span></li>)}</ol>}
        <Field label="Save to"><Select label="Save to" value={folder ?? ""} onChange={(v) => void chooseFolder(v, (f) => on({ folder: f }))} options={folderOptions(folder ?? null, prefs.folder)} /></Field>
        <Pattern value={template} error={patternError} example={answers?.find((a) => a.plan)?.plan?.output} onChange={(v) => on({ template: v })} />
        <Disclosure title="Command preview">{answers?.find((a) => a.plan) ? <CommandPreview text={answers.find((a) => a.plan)!.plan!.command} /> : <p className="text-muted">Add a file first.</p>}</Disclosure>
      </aside></div></div></div>
    <ActionBar actions={<Button kind="primary" big data-main off={starting ? "Starting." : off} onClick={() => void start()}>{good.length > 1 ? `Process ${good.length} files` : "Process"}</Button>}><div aria-live="polite">{off === "Checking the files." ? <div className="max-w-xs"><p className="mb-1.5 text-muted">Checking the files</p><Progress value={null} label="Checking the files" /></div> : <><p className="font-semibold">{good.length ? `${count(good.length, "new file")}${bytes ? `, about ${size(bytes)}` : ""}` : off}</p><p className="flex flex-wrap gap-x-4 text-xs text-muted">{bad > 0 && <span className="flex items-center gap-1"><TriangleAlert size={13} className="text-warn" aria-hidden />{bad} skipped, see the list</span>}{clash > 0 && <span className="flex items-center gap-1"><Info size={13} aria-hidden />{clash} {clash === 1 ? "name is" : "names are"} taken. {prefs.existing === "skip" ? "Those files are skipped." : "A number is added."}</span>}</p></>}</div></ActionBar></div>;
}
function OneFile({ f, own, presets, base, onChange, edit }: { f: MediaFile; own: Own; presets: Preset[]; base?: string; onChange: (o: Partial<Own>) => void; edit?: () => void }) {
  const [name, setName] = useState(own.name ?? ""), error = name ? nameError(name) : undefined;
  return <div className="space-y-2 p-2.5"><p className="truncate font-semibold">{f.name}</p><label className="block"><span className="text-xs text-muted">File name for this file</span><TextBox label={`New name for ${f.name}`} value={name} placeholder={base} onChange={(v) => { setName(v); if (!v || !nameError(v)) onChange({ name: v || undefined }); }} /></label>{error && <p role="alert" className="text-xs text-bad">{error}</p>}
    <div><span className="text-xs text-muted">Preset for this file</span><Select label={`Preset for ${f.name}`} value={own.preset ?? ""} onChange={(v) => onChange({ preset: v || undefined })} options={[{ value: "", label: "Same as the others" }, ...presets.map((p) => ({ value: p.id, label: p.name }))]} /></div>
    {edit && <Button kind="quiet" className="-ml-3" onClick={edit}><SlidersHorizontal size={14} aria-hidden />Adjust in the editor</Button>}</div>;
}
/** A name pattern with the parts that can go in it. */
export function Pattern({ value, onChange, error, example }: { value: string; onChange: (v: string) => void; error?: string; example?: string }) {
  return <Field label="File names" error={error} hint={example ? <span className="[overflow-wrap:anywhere]">First file: {example}</span> : value ? undefined : "Empty uses your usual names."}><div className="flex w-full gap-1"><TextBox label="File name pattern" value={value} placeholder="{name}" onChange={onChange} /><Popover label="Parts of a name" width={250} trigger={(t) => <IconButton label="Add a part" className="border border-line-strong" {...t}><Plus size={14} /></IconButton>}>{(close) => <div className="max-h-72 overflow-y-auto">{PARTS.map(([p, text]) => <button key={p} type="button" onClick={() => { onChange(`${value}${value && !value.endsWith(" ") ? " " : ""}{${p}}`); close(); }} className="flex w-full items-baseline gap-2 rounded-md px-2.5 py-1 text-left hover:bg-hover"><code className="font-mono text-xs text-accent">{`{${p}}`}</code><span className="text-xs text-muted">{text}</span></button>)}</div>}</Popover></div></Field>;
}
