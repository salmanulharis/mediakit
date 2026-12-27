import { ArrowLeft, Check, CircleAlert, Copy, FolderOpen, Info, Minus, Plus, TriangleAlert, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { chooseFolder, folderOptions } from "../lib/folders";
import { channels, codec, CONTAINERS, count, FORMATS, isText, isVideo, lang, langCode, LANGS, nameError, of, size, streamDetail, time, trackName, unsuitable } from "../lib/format";
import { OPS, TOOLS } from "../lib/ops";
import { ask, attempt, back, closeFile, dropTrack, editTrack, go, isDone, isRunning, openFolder, openOp, pickFiles, pickTracks, set, toast, usePlans, useStore, type Added } from "../lib/store";
import type { AudioOpts, Focus, Job, Length, MediaFile, OpId, Operation as Op, Plan, Request, Stream, Unfit } from "../lib/types";
import { Button, Checkbox, Choice, cx, Disclosure, Field, IconButton, Progress, Segmented, Select, Switch } from "../ui/kit";
import { Facts, KindIcon, Lanes, Thumb } from "../ui/media";
import { ActionBar, Notes, useDraft } from "../ui/shell";
import { AudioEditor } from "./Audio";
import { Join } from "./Join";
import { Merge } from "./Merge";
import { Mix } from "./Mix";
import { phase } from "./Queue";
import { copyText } from "./Settings";
import { StreamManager } from "./Streams";
import { Subtitles } from "./Subtitles";
import { VideoEditor } from "./Video";

export function Operation({ op, focus }: { op: OpId; focus?: Focus }) {
  const files = useStore((s) => s.files), off = useStore((s) => s.off), selected = useStore((s) => s.selected);
  const use = files.filter((f) => !off.includes(f.path)), reading = use.filter((f) => f.state === "reading").length;
  let targets = use.filter((f) => f.state === "ready" && !unsuitable(op, f));
  if (op === "replace") targets = targets.slice(0, 1);
  if (op === "text") targets = [...targets].sort((a, b) => +!isText(a) - +!isText(b));
  const skipped = use.filter((f) => !targets.includes(f)), title = focus === "subtitles" ? "Choose subtitle tracks" : (TOOLS.find((t) => t.op === op && t.focus === focus)?.title ?? OPS[op].title);
  if (reading) return <div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:p-8"><Head title={title} text={OPS[op].text} /><div role="status" className="mt-5 max-w-md"><p className="mb-2">Reading {count(reading, "file")}</p><Progress value={null} label="Reading files" /></div></div>;
  if (!targets.length) return <NoFile op={op} title={title} files={skipped} />;
  if (op === "video") return <VideoEditor key={targets.map((f) => f.path).join("|")} targets={targets} skipped={skipped} focus={focus} />;
  if (op === "merge") return <Merge targets={targets} skipped={skipped} />;
  if (op === "join") return <Join targets={targets} skipped={skipped} />;
  if (op === "mix") { const base = targets.find(isVideo) ?? targets[0]!; return <Mix key={base.path} base={base} targets={targets} focus={focus} />; }
  if (op === "audio" || op === "streams" || op === "text") {
    const f = targets.find((t) => t.path === (selected ?? "")) ?? targets[0]!, View = { audio: AudioEditor, streams: StreamManager, text: Subtitles }[op];
    return <View key={f.path} file={f} files={targets} focus={focus} />;
  }
  return <Workspace key={op + (focus ?? "") + targets.map((f) => f.path).join("|")} op={op} focus={focus} title={title} targets={targets} skipped={skipped} />;
}

export function Head({ title, text }: { title: string; text: string }) {
  return <div className="flex items-start gap-2"><IconButton label="Back" tip="Back (Esc)" className="-ml-2" onClick={back}><ArrowLeft size={17} /></IconButton><div><h1 className="pt-0.5 text-xl font-semibold">{title}</h1><p className="text-muted">{text}</p></div></div>;
}

function NoFile({ op, title, files }: { op: OpId; title: string; files: MediaFile[] }) {
  const o = OPS[op], added = useStore((s) => s.added), f = files[0], why = f && unsuitable(op, f);
  const other: OpId | undefined = f?.state === "ready" && op === "extract" && of(f, "audio").length ? "convert" : undefined;
  return <div className="mx-auto flex min-h-full w-full max-w-[1160px] flex-col p-6 @min-[900px]:p-8"><Head title={title} text={o.text} />
    {why && <div className="mt-5 flex flex-wrap items-center gap-3 rounded-lg bg-warn-tint px-4 py-3"><TriangleAlert size={17} className="text-warn" aria-hidden /><p className="min-w-0 flex-1"><span className="font-semibold">{files.length > 1 ? "These files don't work with this tool. " : f.name + " "}</span><span className="block">{why}</span></p>{other && <Button onClick={() => openOp(other)}>{OPS[other].title}</Button>}</div>}
    {op === "replace" && added.map((a) => <p key={a.key} className="mt-5 flex items-center gap-2"><Check size={15} className="text-ok" aria-hidden />New audio: {a.file.name}</p>)}
    <section aria-label="Open files" className="mt-5 flex min-h-[224px] flex-col items-center justify-center rounded-lg border border-dashed border-line-strong bg-well px-6 py-8 text-center">
      <o.icon size={32} strokeWidth={1.4} className="text-muted" aria-hidden /><h2 className="mt-3 text-lg font-semibold">{o.empty}</h2><p className="mt-0.5 text-muted">You can also drop files anywhere in this window.</p>
      <div className="mt-4"><Button kind="primary" big onClick={() => void pickFiles()}>Open files</Button></div></section></div>;
}

/** One output file: which source, and what to do with it. */
export interface Unit { f: MediaFile; operation: Op; label?: string }
interface FormProps { targets: MediaFile[]; dkey: string; first?: Plan | null; plans: (Plan | null)[] }
interface Form { simple: ReactNode; advanced?: ReactNode; summary: string }
type Tool = { units: (targets: MediaFile[], d: never, added: Added[]) => Unit[]; init: (targets: MediaFile[], focus?: Focus) => object; View: (p: FormProps & { d: never; on: (p: never) => void; focus?: Focus }) => Form };

/** Everything between a set of planned files and the queue: plans, name, folder, start and progress. */
export function useExport(dkey: string, units: Unit[]) {
  const prefs = useStore((s) => s.settings), jobs = useStore((s) => s.jobs), noEngine = useStore((s) => s.engineError);
  const [c, setC] = useDraft<{ folder: string | null; name?: string }>("out:" + dkey, () => ({ folder: prefs.folder }));
  const [last, setLast] = useDraft<{ ids: number[]; sig: string }>("last:" + dkey, () => ({ ids: [], sig: "" }));
  const [starting, setStarting] = useState(false), many = units.length > 1;
  const requests = units.map((u): Request => ({ source: u.f.path, folder: c.folder, name: many ? null : (c.name ?? null), labelTrack: !!u.label, operation: u.operation }));
  const badName = !many && c.name !== undefined ? nameError(c.name) : undefined;
  const answers = usePlans(badName ? requests.map((r) => ({ ...r, name: null })) : requests);
  const plans = answers?.map((a) => a.plan) ?? [], first = plans[0];
  const wrong = answers?.findIndex((a) => a.error || a.plan?.blocked) ?? -1;
  const reason = wrong >= 0 ? (many ? `${units[wrong]!.f.name}: ` : "") + (answers![wrong]!.error?.message ?? answers![wrong]!.plan!.blocked) : undefined;
  const off = noEngine ? "Set up the media engine first." : !units.length ? "Select at least one track." : (badName ?? reason ?? (answers ? undefined : "Checking what this will do."));
  const sig = JSON.stringify(requests), mine = last.sig === sig ? jobs.filter((j) => last.ids.includes(j.id)) : [], busy = jobs.some((j) => !isDone(j));
  const start = async () => {
    if (off || starting) return;
    const run = async () => {
      setStarting(true);
      const r = await attempt(api.start(requests));
      setStarting(false);
      if (!r) return;
      if (r.skipped.length) toast(`${count(r.skipped.length, "file")} skipped because the name already exists.`);
      if (r.ids.length) setLast({ ids: r.ids, sig });
      if (busy && r.ids.length) toast(r.ids.length > 1 ? `${r.ids.length} jobs added to the queue.` : "Added to the queue.", "info", { label: "View queue", run: () => go({ name: "queue" }) });
    };
    const exists = prefs.existing === "ask" ? plans.filter((p) => p?.clash === "exists").length : 0;
    if (exists) ask({ title: exists > 1 ? `${exists} files already exist` : "This file already exists", text: exists > 1 ? "Save new copies with a number added? The existing files stay as they are." : `Save a new copy as ${plans.find((p) => p?.clash === "exists")!.output}? The existing file stays as it is.`, confirm: "Keep both", run: () => void run() });
    else await run();
  };
  const wanted = first && first.base + (first.ext && `.${first.ext}`);
  const hint = many ? (units.some((u) => u.label) ? "The track name is added to each file." : (prefs.template ? `Named by your pattern: ${prefs.template}` : "Each file keeps its own name. You can change this in Settings."))
    : mine.some((j) => !isDone(j)) || !first?.clash ? undefined
    : mine.some((j) => j.status === "completed") && prefs.existing !== "skip" ? `Running this again saves another copy as ${first.output}.`
    : first.clash === "source" ? "Your original has this name, so a number is added."
    : prefs.existing === "skip" ? `${wanted} already exists. This file will be skipped.` : prefs.existing === "ask" ? `${wanted} already exists. You'll be asked first.` : `${wanted} already exists, so a number is added.`;
  const save = <>
    <Field label="Save to"><Select label="Save to" value={c.folder ?? ""} onChange={(v) => void chooseFolder(v, (folder) => setC({ folder }))} options={folderOptions(c.folder, prefs.folder)} /></Field>
    <Field label={first && !first.ext ? "Folder name" : "File name"} error={badName} hint={hint}>
      {many ? <span className="text-muted">{prefs.template ? "By your name pattern" : prefs.naming === "same" ? "Same as the original" : "Original name plus what was done"}</span>
        : <div className={cx("flex h-8 w-full items-center rounded-md border bg-raised pr-3 focus-within:outline-1", badName ? "border-bad outline-bad" : "border-line-strong outline-accent hover:border-control focus-within:border-accent")}><input aria-label="File name" aria-invalid={!!badName} spellCheck={false} value={c.name ?? first?.base ?? ""} onChange={(e) => setC({ name: e.target.value })} onBlur={() => c.name === "" && setC({ name: undefined })} className="h-full min-w-0 flex-1 bg-transparent pl-3 outline-none!" /><span className="text-faint">{first?.ext && `.${first.ext}`}</span></div>}</Field></>;
  return { requests, answers, plans, first, off, many, mine, busy, save, start: () => void start(), bytes: plans.reduce((n, p) => n + (p?.size ?? 0), 0) };
}

function Workspace({ op, focus, title, targets, skipped }: { op: OpId; focus?: Focus; title: string; targets: MediaFile[]; skipped: MediaFile[] }) {
  const dkey = `${op}${focus ?? ""}:${targets.map((f) => f.path).join("|")}`, tool = TOOL[op as keyof typeof TOOL];
  const [d, on] = useDraft<object>(dkey, () => tool.init(targets, focus));
  const fill = useStore((s) => s.fill);
  useEffect(() => {
    if (fill?.op !== "sound") return;
    set({ fill: undefined });
    const list = of(targets[0]!, "audio"), hit = fill.track ?? (fill.lang ? list.find((s) => langCode(s.lang) === fill.lang)?.index : undefined);
    on({ ...fill.audio, ...(fill.lang ? { batch: `lang:${fill.lang}` } : {}), ...(targets.length === 1 && hit !== undefined ? { tracks: [hit] } : {}) } as object);
  }, [fill]);
  const added = useStore((s) => s.added), units = tool.units(targets, d as never, added), [view, setView] = useState(0);
  const x = useExport(dkey, units), { answers, plans, first, many } = x, at = Math.min(view, units.length - 1), shown = plans[at];
  const form = tool.View({ targets, dkey, first, plans, d: d as never, on: on as never, focus });

  return <div className="flex h-full flex-col"><div className="gutter min-h-0 flex-1"><div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:px-8">
    <Head title={title} text={focus ? "Keep the languages you need. Everything you keep is copied." : OPS[op].text} />
    <div className="mt-5 grid items-start gap-x-10 gap-y-8 @min-[820px]:grid-cols-[minmax(0,1fr)_320px]">
      <div className="@container min-w-0 space-y-5">
        <Source targets={targets} />
        {skipped.length > 0 && <p className="flex items-start gap-2 text-xs text-muted"><Info size={14} className="mt-px shrink-0" aria-hidden />{skipped.length === 1 ? `${skipped[0]!.name} is not included.` : `${count(skipped.length, "file")} not included.`} {unsuitable(op, skipped[0]!) ?? "Replace audio works on one video at a time."}</p>}
        <div className="space-y-3">{form.simple}</div>
        <div className="space-y-3 border-t border-line pt-4">{x.save}</div>
        <Disclosure title="Advanced" summary={form.summary}>{form.advanced}{shown && <CommandPreview text={shown.command} />}</Disclosure>
      </div>
      <aside aria-label="Result" className="min-w-0 @min-[820px]:border-l @min-[820px]:border-line @min-[820px]:pl-6">
        <h2 className="text-lg font-semibold">Result</h2>
        {many && <div className="mt-2"><Select label="File shown in the result" value={String(at)} onChange={(v) => setView(+v)} options={units.map((u, i) => ({ value: String(i), label: targets.length > 1 ? u.f.name : (u.label ?? u.f.name), hint: [targets.length > 1 && u.label, plans[i]?.quality.title].filter(Boolean).join(", ") }))} /></div>}
        {shown ? <><QualityNote plan={shown}>{op === "container" && (shown.needs.useMkv || shown.needs.other) && shown.blocked && <Button className="mt-2.5" onClick={() => on({ container: "mkv" } as object)}>Switch to MKV</Button>}</QualityNote>
          <div className="mt-5"><Lanes plan={shown} timed={op === "replace"} total={shown.total} /></div>
          {!shown.blocked && <dl className="mt-5 grid grid-cols-[1fr_auto] gap-y-1 border-t border-line pt-3 text-right tabular-nums"><dt className="text-left text-muted">Length</dt><dd>{shown.duration ? time(shown.duration) : "Unknown"}</dd><dt className="text-left text-muted">Estimated size</dt><dd>{size(shown.size)}</dd></dl>}</>
          : <p className="mt-3 text-muted">{answers?.[at]?.error?.message ?? (units.length ? "Checking what this will do." : "Select at least one track.")}</p>}
      </aside>
    </div></div></div>
    <Footer op={op} {...x} n={units.length} plan={first} />
  </div>;
}

export function Source({ targets }: { targets: MediaFile[] }) {
  if (targets.length === 1) { const f = targets[0]!; return <div className="flex items-center gap-3.5 rounded-lg bg-well p-2.5"><Thumb file={f} className="w-24" /><div className="min-w-0 flex-1"><p className="truncate text-base font-semibold" data-tip={f.name}>{f.name}</p><Facts file={f} /></div><Button kind="quiet" onClick={() => void pickFiles(true)}>Change</Button></div>; }
  return <div className="rounded-lg bg-well py-1"><div className="flex items-center px-3 py-1"><span className="mr-auto font-semibold">{count(targets.length, "file")}</span><span className="text-muted tabular-nums">{size(targets.reduce((n, f) => n + f.size, 0))}</span></div>
    <ul className="max-h-40 overflow-y-auto">{targets.map((f) => <li key={f.path} className="flex items-center gap-3 px-3 py-0.5"><Thumb file={f} className="w-11 rounded-sm!" /><span className="min-w-0 flex-1 truncate">{f.name}</span><span className="text-muted tabular-nums">{f.duration ? time(f.duration) : ""}</span><IconButton label={`Remove ${f.name}`} className="size-7!" onClick={() => closeFile(f.path)}><X size={14} /></IconButton></li>)}</ul></div>;
}

export function QualityNote({ plan, children }: { plan: Plan; children?: ReactNode }) {
  const q = plan.quality, I = q.tone === "same" ? Check : q.tone === "blocked" ? CircleAlert : q.tone === "loss" ? TriangleAlert : Info;
  return <div className="mt-3 flex items-start gap-2.5" aria-live="polite"><I size={17} aria-hidden className={cx("mt-0.5 shrink-0", q.tone === "same" ? "text-ok" : q.tone === "blocked" ? "text-bad" : q.tone === "loss" ? "text-warn" : "text-muted")} /><div><p className="font-semibold">{q.title}</p><p className="text-muted">{q.text.replace(/re-encod/g, "re\u2011encod")}</p>{children}</div></div>;
}

/** What will be saved, track by track. */
export function Summary({ plan, problem }: { plan?: Plan | null; problem?: string }) {
  if (!plan) return <p className="text-muted">{problem ?? "Checking what this will do."}</p>;
  return <div className="grid gap-x-10 gap-y-5 @min-[620px]:grid-cols-2"><div><h2 className="text-lg font-semibold">Result</h2><QualityNote plan={plan} />
    {plan.warnings.map((w) => <p key={w} className="mt-3 flex items-start gap-2.5"><TriangleAlert size={17} className="mt-0.5 shrink-0 text-warn" aria-hidden /><span>{w}</span></p>)}
    {plan.changes.length > 0 && <ul className="mt-4 list-disc space-y-0.5 pl-5 text-muted marker:text-faint">{plan.changes.map((c) => <li key={c}>{c}</li>)}</ul>}
    {!plan.blocked && <dl className="mt-4 grid max-w-xs grid-cols-[1fr_auto] gap-y-1 border-t border-line pt-3 text-right tabular-nums">{plan.duration !== null && <><dt className="text-left text-muted">Length</dt><dd>{time(plan.duration)}</dd></>}<dt className="text-left text-muted">Estimated size</dt><dd>{size(plan.size)}</dd></dl>}</div><Lanes plan={plan} total={plan.total} /></div>;
}

export function CommandPreview({ text }: { text: string }) {
  return <div><div className="flex items-center"><span className="mr-auto text-muted">Command preview</span><Button kind="quiet" className="h-7!" onClick={() => void copyText(text, "Command copied.")}><Copy size={13} aria-hidden />Copy</Button></div>
    <pre className="selectable mt-1 rounded-md bg-well p-3 font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap">{text}</pre><p className="mt-1 text-xs text-faint">For reference. MediaKit writes to a temporary file first and checks it before giving it this name.</p></div>;
}

/** Name, folder and what happens on the left, the next step on the right. Editing and exporting use the same bar, so the button never moves. */
export function Footer({ op, off, many, n, plan, plans, mine, busy, start, bytes, next, wide }: { op: OpId; wide?: boolean; next?: { label: string; run: () => void }; off?: string; many: boolean; n: number; plan?: Plan | null; plans?: (Plan | null)[]; mine: Job[]; busy: boolean; start: () => void; bytes: number }) {
  const o = OPS[op], run = next ? [] : mine.filter((j) => !isDone(j)), now = run.find(isRunning), bad = mine.find((j) => j.status === "failed"), ok = mine.filter((j) => j.status === "completed"), noEngine = useStore((s) => s.engineError);
  const known = !now || now.progress !== null || mine.length > 1, total = mine.reduce((s, j) => s + (isDone(j) ? 1 : (j.progress ?? 0)), 0) / (mine.length || 1);
  const all = many ? (plans ?? []) : [plan], uniq = (f: (p: Plan) => string[]) => [...new Set(all.flatMap((p) => (p ? f(p) : [])))], notes = [...uniq((p) => p.warnings).map((text) => ({ text, warn: true })), ...uniq((p) => p.changes).map((text) => ({ text }))];
  let body: ReactNode, side: ReactNode;
  const again = <Button kind={mine.length ? "plain" : "primary"} big data-main off={off} onClick={start}>{busy && !run.length ? "Add to queue" : many ? (op === "extract" || op === "track" ? `Extract ${n} tracks` : `${o.batch} ${n} files`) : o.run}</Button>;
  if (run.length) {
    body = <><div className="flex items-baseline gap-3"><span className="truncate font-semibold">{mine.length > 1 ? `${o.doing}, file ${Math.min(mine.length, mine.length - run.length + 1)} of ${mine.length}` : now ? o.doing : "Waiting for other jobs"}</span><span className="ml-auto shrink-0 text-xs text-muted tabular-nums">{now ? phase(now) : ""}</span>{known && <span className="w-9 shrink-0 text-right tabular-nums">{Math.floor(total * 100)}%</span>}</div><div className="mt-2"><Progress value={known ? total : null} label={o.doing} /></div></>;
    side = <><Button kind="quiet" big onClick={() => go({ name: "queue" })}>View queue</Button><Button big onClick={() => [...run].reverse().forEach((j) => void attempt(api.cancel(j.id)))}>Cancel</Button></>;
  } else if (!next && bad) { body = <div className="flex items-start gap-2.5" role="alert"><CircleAlert size={18} className="mt-0.5 shrink-0 text-bad" aria-hidden /><div className="min-w-0"><p className="font-semibold">{many ? "Some files couldn't be created" : "The file couldn't be created"}</p><p className="line-clamp-2 text-xs text-muted" data-tip={bad.error?.message}>{bad.error?.message}</p></div></div>; side = <Button kind="primary" big onClick={() => go({ name: "queue" })}>View queue</Button>; }
  else if (!next && ok.length) { const warn = ok.find((j) => j.warning)?.warning, W = warn ? TriangleAlert : Check; body = <div className="flex items-center gap-2.5" role="status"><W size={18} className={cx("shrink-0", warn ? "text-warn" : "text-ok")} aria-hidden /><div className="min-w-0"><p className="truncate font-semibold" data-tip={ok[0]!.plan.output}>{ok.length > 1 ? `${ok.length} files saved` : `${ok[0]!.plan.output} saved`}</p><p className="truncate text-xs text-muted" data-tip={warn?.message ?? ok[0]!.plan.folder}>{warn?.message ?? ok[0]!.plan.folder}</p></div></div>; side = <>{again}{ok.length === 1 && <Button big className="@max-[760px]:hidden" onClick={() => void attempt(api.openResult(ok[0]!.id, false))}>Open file</Button>}<Button kind="primary" big onClick={() => void openFolder(ok[0]!)}><FolderOpen size={16} aria-hidden />Open folder</Button></>; }
  else {
    const est = many ? bytes : (plan?.size ?? 0);
    body = <><p className="flex min-w-0 items-baseline gap-2"><span className="truncate font-semibold" data-tip={many ? undefined : plan?.output}>{many ? `${n} new files` : (plan?.output ?? "")}</span>{plan && <span className="min-w-0 shrink-[99] truncate text-xs text-faint" data-tip={plan.folder}>in {plan.folder}</span>}</p>
      {off && !next ? <p className="mt-0.5 flex min-w-0 items-start gap-1.5 text-xs text-warn">{plan !== undefined && <TriangleAlert size={14} className="mt-px shrink-0" aria-hidden />}<span className="line-clamp-2" data-tip={off}>{off}</span></p> : <div className="mt-0.5"><Notes list={notes} lead={!next && est > 0 && <span className="shrink-0 text-muted tabular-nums">About {size(est)}{many && " in total"}</span>} /></div>}</>;
    side = next ? <Button kind="primary" big data-main onClick={next.run}>{next.label}</Button> : <>{noEngine && <Button big onClick={() => go({ name: "settings", focus: "engine" })}>Open settings</Button>}{again}</>;
  }
  return <ActionBar wide={wide} actions={side}>{body}</ActionBar>;
}

/* ---- Audio options shared by Extract and Convert ---- */
export const BITRATES = [64, 96, 128, 160, 192, 256, 320];
const PRESET: Record<number, string> = { 128: "Good for speech and small files.", 192: "Good for most music and video sound.", 320: "Largest file, closest to the source." };
export const AUDIO: AudioOpts = { format: "mp3", kbps: 192, rate: 0, channels: 0, depth: 0 };
export const isLossy = (f: string) => !!FORMATS[f]?.lossy;
export function audioFields(d: AudioOpts, on: (p: Partial<AudioOpts>) => void, src: Stream) {
  const opus = d.format === "opus" ? "Opus always uses 48 kHz." : undefined, surround = d.format === "mp3" ? "MP3 holds stereo at most." : undefined;
  return {
    quality: isLossy(d.format) ? <Field label="Quality" hint={PRESET[d.kbps] ?? `Custom, ${d.kbps} kbps. Set in Advanced.`}><Segmented label="Quality" value={String(d.kbps)} onChange={(v) => on({ kbps: +v })} options={[{ value: "128", label: "Smaller" }, { value: "192", label: "Balanced" }, { value: "320", label: "Best" }]} /></Field> : null,
    advanced: <>
      {isLossy(d.format) ? <Field label="Bitrate" help="How much data each second of sound uses. Higher sounds better and makes a larger file." hint={d.format === "ogg" ? "OGG adjusts the bitrate as it goes, so this is an average." : undefined}><Select label="Bitrate" value={String(d.kbps)} onChange={(v) => on({ kbps: +v })} options={BITRATES.map((b) => ({ value: String(b), label: `${b} kbps` }))} /></Field>
        : <Field label="Bit depth" help="How finely each sample is stored. 24-bit suits editing, 16-bit is CD quality."><Select label="Bit depth" value={String(d.depth)} onChange={(v) => on({ depth: +v })} options={[{ value: "0", label: `Same as source (${src.bitDepth ?? 16}-bit)` }, { value: "16", label: "16-bit" }, { value: "24", label: "24-bit" }]} /></Field>}
      <Field label="Sample rate" help="How many times per second the sound is measured. Keep the source value unless a device needs another."><Select label="Sample rate" value={opus ? "48000" : String(d.rate)} onChange={(v) => on({ rate: +v })} options={[{ value: "0", label: `Same as source (${(src.sampleRate ?? 48000) / 1000} kHz)`, off: opus }, { value: "44100", label: "44.1 kHz", off: opus }, { value: "48000", label: "48 kHz" }]} /></Field>
      <Field label="Channels" help="Mono suits speech. Stereo suits music. Surround needs a matching speaker setup."><Select label="Channels" value={String(d.channels)} onChange={(v) => on({ channels: +v })} options={[{ value: "0", label: surround && (src.channels ?? 2) > 2 ? "Stereo, mixed from surround" : `Same as source (${channels(src.channels) || "Stereo"})`, hint: (src.channels ?? 2) > 2 ? surround : undefined }, { value: "2", label: "Stereo" }, { value: "1", label: "Mono" }]} /></Field></>,
  };
}
export const useFormats = () => { const e = useStore((s) => s.engine); return Object.entries(FORMATS).filter(([k]) => !e || e.formats.includes(k)).map(([value, x]) => ({ value, label: x.label, hint: x.hint })); };
/** Batch track choice: `first`, `all` or `lang:xxx`. */
function pickBatch(f: MediaFile, how: string): Stream[] {
  const list = of(f, "audio");
  return how === "all" ? list : [(how.startsWith("lang:") && list.find((s) => langCode(s.lang) === how.slice(5))) || list[0]!];
}
function batchTracks(targets: MediaFile[]) {
  const langs = [...new Set(targets.flatMap((t) => of(t, "audio").map((s) => langCode(s.lang))))].filter((l) => l !== "und");
  return [{ value: "first", label: "First track in each file" }, ...langs.map((l) => ({ value: "lang:" + l, label: `${lang(l)} track`, hint: "Uses the first track if a file doesn't have it" })), ...(targets.some((t) => of(t, "audio").length > 1) ? [{ value: "all", label: "Every audio track", hint: "Saves one file per track" }] : [])];
}
const trackOptions = (f: MediaFile) => of(f, "audio").map((s) => ({ value: String(s.index), label: trackName(f, s), hint: [s.lang && lang(s.lang), streamDetail(s), s.isDefault && "Default"].filter(Boolean).join(", ") }));
const audioUnits = (op: "extract" | "convert") => (targets: MediaFile[], d: AudioDraft): Unit[] => targets.flatMap((f) => {
  const list = targets.length > 1 ? pickBatch(f, d.batch) : of(f, "audio").filter((s) => d.tracks.includes(s.index));
  const { batch: _, tracks: __, timeline, ...audio } = d;
  return list.map((s): Unit => ({ f, operation: op === "extract" ? { op, track: s.index, audio, timeline } : { op, track: s.index, audio }, label: list.length > 1 ? trackName(f, s) : undefined }));
});
interface AudioDraft extends AudioOpts { batch: string; tracks: number[]; timeline: boolean }
const firstTrack = (t: MediaFile[]) => (t.length === 1 ? [of(t[0]!, "audio")[0]!.index] : []);

type ViewProps<D> = FormProps & { d: D; on: (p: Partial<D>) => void; focus?: Focus };

function ExtractView({ targets, d, on }: ViewProps<AudioDraft>): Form {
  const many = targets.length > 1, f = targets[0]!, list = of(f, "audio"), formats = useFormats();
  const chosen = many ? targets.flatMap((t) => pickBatch(t, d.batch)) : list.filter((s) => d.tracks.includes(s.index)), src = chosen[0] ?? list[0]!;
  const copy = d.format.startsWith("original"), a = audioFields(d, on, src), exts = [...new Set(chosen.map((s) => s.nativeExt!.toUpperCase()))];
  const limited = d.format === "original" ? chosen.find((s) => s.nativeNote) : undefined, late = Math.max(0, ...chosen.map((s) => s.start)) - (targets.length === 1 ? (of(f, "video")[0]?.start ?? 0) : 0);
  return {
    summary: copy ? "Command preview" : isLossy(d.format) ? "Bitrate, sample rate and channels" : "Bit depth, sample rate and channels", advanced: copy ? undefined : a.advanced,
    simple: <>
      <Field label={many || list.length < 2 ? "Audio track" : "Audio tracks"} hint={!many && chosen.length > 1 ? `Saves ${chosen.length} separate files.` : undefined}>{many ? <Select label="Audio track" value={d.batch} onChange={(batch) => on({ batch })} options={batchTracks(targets)} />
        : list.length < 2 ? <span className="min-w-0 truncate">{trackName(f, src)} <span className="text-muted">{streamDetail(src)}</span></span>
        : <TrackList f={f} list={list} picked={d.tracks} onChange={(tracks) => on({ tracks })} />}</Field>
      <Field label="Format" hint={limited && <span className="text-fg">{codec(limited.codec)}: {limited.nativeNote}</span>}><Select label="Format" value={d.format} onChange={(format) => on({ format })} options={[{ value: "original", label: exts.length === 1 ? `Original (${exts[0]})` : "Original format", hint: "Exact copy, no quality loss" }, { value: "original-mka", label: "Original in MKA", hint: "Exact copy that keeps title and language" }, ...formats]} /></Field>
      {!copy && a.quality}
      <Field label="Line up with video" help="For dubbing. The file starts at the first moment of the video and is just as long, with silence added where the track has none." hint={d.timeline ? copy ? "Adding silence needs a new encode. Choose WAV or FLAC to avoid any quality loss." : "Starts and ends with the video." : late > 0.02 ? `This track starts ${late.toFixed(2)} s into the video. Without this, that gap is lost.` : undefined}><Switch label="Line up with video" checked={d.timeline} onChange={(timeline) => on(timeline && copy ? { timeline, format: "wav" } : { timeline })} /></Field></>,
  };
}
function TrackList({ f, list, picked, onChange }: { f: MediaFile; list: Stream[]; picked: number[]; onChange: (v: number[]) => void }) {
  return <ul className="w-full border-t border-line">{list.map((s) => <li key={s.index} className="border-b border-line py-1.5"><Checkbox checked={picked.includes(s.index)} onChange={(v) => onChange(v ? [...picked, s.index].sort((x, y) => x - y) : picked.filter((x) => x !== s.index))}><span className="text-faint"><KindIcon kind={s.kind} size={15} /></span><span className="min-w-0 flex-1 truncate">{trackName(f, s)}{s.title && s.lang && !s.title.includes(lang(s.lang)) && <span className="text-muted"> {lang(s.lang)}</span>}</span><span className="shrink-0 text-xs text-muted">{streamDetail(s)}</span></Checkbox></li>)}</ul>;
}

function ConvertView({ targets, d, on }: ViewProps<AudioDraft>): Form {
  const many = targets.length > 1, f = targets[0]!, list = of(f, "audio"), src = (many ? pickBatch(f, d.batch)[0] : list.find((s) => s.index === d.tracks[0])) ?? list[0]!;
  const a = audioFields(d, on, src), x = FORMATS[d.format]!, same = !many && (x.codec === src.codec || (x.codec === "pcm" && src.codec.startsWith("pcm_")));
  return { summary: `${x.lossy ? "Bitrate" : "Bit depth"}, sample rate and channels`, advanced: a.advanced,
    simple: <>{many ? targets.some((t) => of(t, "audio").length > 1) && <Field label="Audio track"><Select label="Audio track" value={d.batch} onChange={(batch) => on({ batch })} options={batchTracks(targets)} /></Field> : list.length > 1 && <Field label="Audio track"><Select label="Audio track" value={String(src.index)} onChange={(v) => on({ tracks: [+v] })} options={trackOptions(f)} /></Field>}
      <Field label="Format" hint={same ? `This audio is already ${codec(src.codec)}. Convert it only if you need different settings.` : x.hint + "."}><Select label="Format" value={d.format} onChange={(format) => on({ format })} options={useFormats()} /></Field>{a.quality}</> };
}

interface ReplaceDraft { original: "remove" | "keep" | "some"; keep: number[]; main: string; length: Length }
const kept = (f: MediaFile, d: ReplaceDraft) => of(f, "audio").filter((s) => d.original === "keep" || (d.original === "some" && d.keep.includes(s.index)));
function ReplaceView({ targets, d, on }: ViewProps<ReplaceDraft>): Form {
  const f = targets[0]!, added = useStore((s) => s.added), old = of(f, "audio"), keep = kept(f, d);
  const audio = (a: Added) => a.file.streams.find((s) => s.index === a.stream)!;
  const secs = (a: Added) => audio(a).duration ?? a.file.duration ?? 0, end = Math.max(0, ...added.map((a) => a.offset / 1000 + secs(a))), gap = added.length ? end - (f.duration ?? 0) : 0;
  const early = added.some((a) => a.offset < 0), title = (a: Added, i: number) => a.title.trim() || (a.lang !== "und" ? lang(a.lang) : `New audio ${i + 1}`);
  const order = [...added.map((a, i) => ({ value: "n" + a.key, label: title(a, i), hint: a.file.name })), ...keep.map((s) => ({ value: "s" + s.index, label: trackName(f, s), hint: "From the original" }))];
  const several = added.length > 1;
  return {
    summary: added.length ? "Track name and sync offset" : "Command preview",
    simple: <>
      {!added.length && <Field label="New audio" hint="Or drop audio files anywhere in this window."><Button onClick={() => void pickTracks()}>Choose audio</Button></Field>}
      {added.map((a, i) => <div key={a.key} className="space-y-3">
        <Field label={several ? `New audio ${i + 1}` : "New audio"}><div className="flex w-full items-center gap-2 rounded-md border border-line-strong py-0.5 pr-0.5 pl-3"><span className="text-faint"><KindIcon kind="audio" /></span><span className="min-w-0 flex-1 truncate" data-tip={a.file.name}>{a.file.name}</span><span className="text-muted tabular-nums">{time(secs(a))}</span><IconButton label={`Remove ${a.file.name}`} className="size-7!" onClick={() => dropTrack(a.key)}><X size={14} /></IconButton></div></Field>
        {of(a.file, "audio").length > 1 && <Field label="Track to use"><Select label="Track to use" value={String(a.stream)} onChange={(v) => { const s = a.file.streams.find((x) => x.index === +v)!; editTrack(a.key, { stream: s.index, lang: langCode(s.lang) }); }} options={trackOptions(a.file)} /></Field>}
        <Field label="Language" help="Players show this when someone picks an audio track."><Select label="Language" value={a.lang} onChange={(v) => editTrack(a.key, { lang: v })} options={[...Object.entries(LANGS), ...(LANGS[a.lang] ? [] : [[a.lang, lang(a.lang)] as [string, string]])].map(([value, label]) => ({ value, label }))} /></Field></div>)}
      {added.length > 0 && <Field label=""><Button kind="quiet" className="-ml-3" onClick={() => void pickTracks()}><Plus size={14} aria-hidden />Add another language or track</Button></Field>}
      {old.length > 0 && <Field label="Original audio"><Segmented label="Original audio" value={d.original} onChange={(v) => on({ original: v as never })} options={[{ value: "remove", label: "Remove" }, { value: "keep", label: old.length > 1 ? "Keep all" : "Keep as extra track" }, ...(old.length > 1 ? [{ value: "some", label: "Choose tracks" }] : [])]} /></Field>}
      {d.original === "some" && <Field label="Tracks to keep"><TrackList f={f} list={old} picked={d.keep} onChange={(v) => on({ keep: v })} /></Field>}
      {order.length > 1 && <Field label="Plays first" help="The default track. Players start with it unless someone picks another."><Select label="Plays first" value={order.some((o) => o.value === d.main) ? d.main : order[0]!.value} onChange={(main) => on({ main })} options={order} /></Field>}
      {added.length > 0 && Math.abs(gap) >= 0.5 && <Field label="Length" hint={gap < 0 ? `The new audio ends ${time(Math.max(1, -gap))} before the video.` : `The new audio is ${time(Math.max(1, gap))} longer than the video.`}><Select label="Length" value={d.length} onChange={(v) => on({ length: v as never })} options={gap < 0 ? [{ value: "full", label: "Keep the full video", hint: "The end plays without the new audio" }, { value: "trim", label: "End the video with the audio", hint: `The video is cut to ${time(end)}` }, { value: "loop", label: "Repeat the audio", hint: "Until the video ends", off: early ? "Not available when audio starts earlier." : undefined }] : [{ value: "full", label: "Keep the full video", hint: "Extra audio is cut" }]} /></Field>}</>,
    advanced: added.length ? added.map((a, i) => { const step = (n: number) => editTrack(a.key, { offset: Math.max(-3600000, Math.min(3600000, Math.round(n))) }); return <div key={a.key} className="space-y-3">{several && <p className="font-semibold">{title(a, i)}</p>}
      <Field label="Track name" help="Optional. Shown by players next to the language."><input aria-label={several ? `Track name ${i + 1}` : "Track name"} value={a.title} maxLength={100} placeholder={a.lang !== "und" ? lang(a.lang) : "None"} onChange={(e) => editTrack(a.key, { title: e.target.value })} className="h-8 w-full rounded-md border border-line-strong bg-raised px-3 placeholder:text-faint hover:border-control" /></Field>
      <Field label="Sync offset" help="Moves the new audio in time. Use it when speech doesn't match the picture." hint={a.offset ? `New audio starts ${Math.abs(a.offset)} ms ${a.offset > 0 ? "later" : "earlier"}.` : "0 ms keeps the audio at the start of the video."}>
        <div className="flex items-center gap-1"><IconButton label="100 ms earlier" className="border border-line-strong" onClick={() => step(a.offset - 100)}><Minus size={14} /></IconButton><input type="number" step={10} aria-label="Sync offset in milliseconds" value={a.offset} onChange={(e) => step(+e.target.value || 0)} className="h-8 w-24 rounded-md border border-line-strong bg-raised px-2 text-right tabular-nums [appearance:textfield]" /><IconButton label="100 ms later" className="border border-line-strong" onClick={() => step(a.offset + 100)}><Plus size={14} /></IconButton><span className="pl-1 text-muted">ms</span>{a.offset !== 0 && <Button kind="quiet" onClick={() => step(0)}>Reset</Button>}</div></Field></div>; }) : undefined,
  };
}

interface RemoveDraft { all: boolean; tracks: number[] }
function RemoveView({ targets, dkey, d, on }: ViewProps<RemoveDraft>): Form {
  const f = targets[0]!, list = of(f, "audio");
  return { summary: "Command preview",
    simple: <Field label="Remove"><div className="w-full py-0.5"><Choice name={dkey} checked={d.all} onChange={() => on({ all: true })} title="All audio" text="The video plays silently. Subtitles stay." />
      {targets.length === 1 && list.length > 1 && <><Choice name={dkey} checked={!d.all} onChange={() => on({ all: false })} title="Only some tracks" />{!d.all && <div className="mt-1 ml-6.5"><TrackList f={f} list={list} picked={d.tracks} onChange={(tracks) => on({ tracks })} /></div>}</>}</div></Field> };
}

interface ContainerDraft { container: string; skip: number[]; subs: boolean; audioFit: Unfit; otherFit: Unfit; faststart: boolean; metadata: boolean }
function ContainerView({ targets, d, on, focus, plans }: ViewProps<ContainerDraft>): Form {
  const many = targets.length > 1, f = targets[0]!, c = CONTAINERS[d.container]!, needs = plans.filter((p) => !!p).map((p) => p.needs);
  const kinds = focus ? (["subtitle"] as const) : (["video", "audio", "subtitle", "cover", "attachment", "data"] as const), list = kinds.flatMap((k) => of(f, k)), convert = needs.find((n) => n.audio)?.convertTo;
  const container = <Field label="Save as" help="The container is the file type that holds video, audio and subtitles together. Changing it doesn't change picture quality." hint={c.hint + "."}><Segmented label="Container" value={d.container} onChange={(v) => on({ container: v, audioFit: "ask", otherFit: "ask" })} options={Object.entries(CONTAINERS).map(([value, x]) => ({ value, label: x.label }))} /></Field>;
  const tracks = many ? <Field label="Subtitles"><div className="flex items-center gap-2.5"><Switch label="Keep subtitles" checked={d.subs} onChange={(v) => on({ subs: v })} /><span>{d.subs ? "Keep every subtitle track" : "Leave subtitles out"}</span></div></Field>
    : <Field label={focus ? "Subtitles" : "Tracks to keep"}>{focus && !list.length ? <span className="text-muted">This video has no subtitle tracks.</span> : <TrackList f={f} list={list} picked={list.filter((s) => !d.skip.includes(s.index)).map((s) => s.index)} onChange={(v) => on({ skip: list.filter((s) => !v.includes(s.index)).map((s) => s.index) })} />}</Field>;
  return { summary: "Metadata and streaming options",
    simple: <>{focus ? tracks : container}{focus ? container : tracks}
      {convert && <Field label="Audio that doesn't fit" hint={d.audioFit === "ask" ? `${c.label} can't hold this audio. Choose what to do.` : undefined}><Segmented label="Audio that doesn't fit" value={d.audioFit} onChange={(v) => on({ audioFit: v as never })} options={[{ value: "convert", label: `Convert to ${convert}` }, { value: "leave", label: "Leave out" }]} /></Field>}
      {needs.some((n) => n.other) && <Field label="Other tracks" hint={d.otherFit === "ask" ? `${c.label} can't hold some of these tracks. MKV keeps most of them.` : undefined}><Checkbox checked={d.otherFit === "leave"} onChange={(v) => on({ otherFit: v ? "leave" : "ask" })}>Leave out tracks that don't fit</Checkbox></Field>}</>,
    advanced: <><Field label="Keep metadata" help="Titles, dates and chapter names stored in the file."><Switch label="Keep metadata" checked={d.metadata} onChange={(v) => on({ metadata: v })} /></Field>
      {["mp4", "mov"].includes(d.container) && <Field label="Fast start" help="Puts the index first, so the video starts playing online before it fully downloads."><Switch label="Fast start" checked={d.faststart} onChange={(v) => on({ faststart: v })} /></Field>}</> };
}

interface SubsDraft { skip: string[]; format: string }
function SubsView({ targets, d, on }: ViewProps<SubsDraft>): Form {
  const all = targets.flatMap((f) => of(f, "subtitle").map((s) => ({ f, s, id: `${f.path}|${s.index}` }))), chosen = all.filter((x) => !d.skip.includes(x.id)), pictures = chosen.filter((x) => x.s.image).length, styled = chosen.some((x) => ["ass", "ssa"].includes(x.s.codec));
  return { summary: "Command preview", simple: <>
    {targets.map((f) => <Field key={f.path} label={targets.length > 1 ? f.name : "Subtitles"}><TrackList f={f} list={of(f, "subtitle")} picked={of(f, "subtitle").filter((s) => !d.skip.includes(`${f.path}|${s.index}`)).map((s) => s.index)} onChange={(v) => on({ skip: [...d.skip.filter((x) => !x.startsWith(f.path + "|")), ...of(f, "subtitle").filter((s) => !v.includes(s.index)).map((s) => `${f.path}|${s.index}`)] })} /></Field>)}
    {all.length > 1 && <Field label=""><Button kind="quiet" className="-ml-3" onClick={() => on({ skip: chosen.length === all.length ? all.slice(1).map((x) => x.id) : [] })}>{chosen.length === all.length ? "Choose only the first" : "Choose all"}</Button></Field>}
    {pictures < chosen.length && <Field label="Format" hint={styled && ["srt", "vtt"].includes(d.format) ? "Fonts, colours and positions are lost in this format." : undefined}><Select label="Format" value={d.format} onChange={(format) => on({ format })} options={[{ value: "", label: "Same as in the video", hint: "Exact copy when possible" }, { value: "srt", label: "SRT", hint: "Works almost everywhere" }, { value: "vtt", label: "WebVTT", hint: "For websites" }, { value: "ass", label: "ASS", hint: "Can hold styles and positions" }]} /></Field>}
    {pictures > 0 && <p className="text-xs text-muted">{count(pictures, "track")} {pictures === 1 ? "is" : "are"} stored as pictures. {pictures === 1 ? "It's" : "They're"} saved unchanged, because reading text from pictures isn't something MediaKit does.</p>}</> };
}

const define = <D extends object>(t: { init: (t: MediaFile[], focus?: Focus) => D; units: (t: MediaFile[], d: D, a: Added[]) => Unit[]; View: (p: ViewProps<D>) => Form }) => t as unknown as Tool;
const TOOL: Record<"extract" | "convert" | "replace" | "remove" | "container" | "track", Tool> = {
  track: define<SubsDraft>({ init: (t) => ({ skip: t.flatMap((f) => of(f, "subtitle").slice(1).map((s) => `${f.path}|${s.index}`)), format: "" }), View: SubsView,
    units: (t, d) => t.flatMap((f) => { const list = of(f, "subtitle"); return list.filter((s) => !d.skip.includes(`${f.path}|${s.index}`)).map((s): Unit => ({ f, operation: { op: "track", stream: s.index, format: s.image ? "" : d.format }, label: list.length > 1 ? trackName(f, s) : undefined })); }) }),
  extract: define<AudioDraft>({ init: (t) => ({ ...AUDIO, format: "original", batch: "first", tracks: firstTrack(t), timeline: false }), units: audioUnits("extract"), View: ExtractView }),
  convert: define<AudioDraft>({ init: (t) => ({ ...AUDIO, format: of(t[0]!, "audio")[0]!.codec === "mp3" ? "m4a" : "mp3", batch: "first", tracks: firstTrack(t), timeline: false }), units: audioUnits("convert"), View: ConvertView }),
  replace: define<ReplaceDraft>({ init: () => ({ original: "remove", keep: [], main: "", length: "full" }), View: ReplaceView,
    units: ([f], d, added) => {
      const keep = kept(f!, d).map((s) => s.index), order = [...added.map((a) => "n" + a.key), ...keep.map((k) => "s" + k)];
      return [{ f: f!, operation: { op: "replace", additions: added.map((a) => ({ path: a.file.path, stream: a.stream, lang: a.lang, title: a.title, offsetMs: a.offset })), keep, defaultTrack: Math.max(0, order.indexOf(d.main)), length: d.length } }];
    } }),
  remove: define<RemoveDraft>({ init: () => ({ all: true, tracks: [] }), units: (t, d) => t.map((f) => ({ f, operation: { op: "remove", tracks: d.all ? of(f, "audio").map((s) => s.index) : d.tracks } })), View: RemoveView }),
  container: define<ContainerDraft>({ init: ([f], focus) => ({ container: focus ? (CONTAINERS[f!.container] ? f!.container : "mkv") : f!.container === "mp4" ? "mkv" : "mp4", skip: [], subs: true, audioFit: "ask", otherFit: "ask", faststart: true, metadata: true }), View: ContainerView,
    units: (t, { subs, ...d }) => t.map((f) => ({ f, operation: { op: "container", ...d, skip: t.length > 1 ? (subs ? [] : of(f, "subtitle").map((s) => s.index)) : d.skip } })) }),
};
