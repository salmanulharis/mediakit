import { ArrowLeft, Check, CircleAlert, Copy, FolderOpen, Info, Minus, Plus, TriangleAlert, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { DUB, MP3, WAV } from "../lib/fixtures";
import { FOLDERS } from "../lib/folders";
import { channels, codec, count, LANGS, nameError, of, size, streamDetail, time } from "../lib/format";
import { OPS } from "../lib/ops";
import { pickFiles } from "../lib/picker";
import { command, CONTAINERS, fit, FORMATS, isLossy, nativeExt, pickTrack, planConvert, planExtract, planRemove, planRemux, planReplace, unsuitable, type AudioOpts, type ExtractDraft, type RemoveDraft, type RemuxDraft, type ReplaceDraft } from "../lib/plan";
import { addJobs, ask, baseName, cancelJob, folderFor, freeName, get, go, isDone, openFolder, openOp, removeFile, set, taken, toast, useStore } from "../lib/store";
import type { MediaFile, OpId, Plan } from "../lib/types";
import { Button, Checkbox, Choice, cx, Disclosure, Field, IconButton, Progress, Segmented, Select, Switch } from "../ui/kit";
import { Facts, KindIcon, Lanes, Samples, Thumb } from "../ui/media";
import { phase } from "./Queue";
import { copyText } from "./Settings";

/** Unfinished choices survive navigation, keyed by tool and files. */
function useDraft<T extends object>(key: string, init: () => T): [T, (p: Partial<T>) => void] {
  const saved = useStore((s) => s.drafts[key]) as T | undefined;
  const v = saved ?? init();
  return [v, (p) => set((s) => ({ drafts: { ...s.drafts, [key]: { ...((s.drafts[key] as T | undefined) ?? v), ...p } } }))];
}

export function Operation({ op, focus }: { op: OpId; focus?: "subtitles" }) {
  const files = useStore((s) => s.files), off = useStore((s) => s.off), extra = useStore((s) => s.replacement);
  const use = files.filter((f) => !off.includes(f.id));
  let targets = use.filter((f) => !unsuitable(op, f));
  if (op === "replace") targets = targets.slice(0, 1);
  const skipped = use.filter((f) => !targets.includes(f) && f.id !== extra?.id);
  const title = focus ? "Choose subtitle tracks" : OPS[op].title;
  if (!targets.length) return <NoFile op={op} title={title} files={skipped} />;
  return <Workspace key={op + (focus ?? "") + targets.map((f) => f.id).join()} op={op} focus={focus} title={title} targets={targets} skipped={skipped} />;
}

function Head({ title, text }: { title: string; text: string }) {
  return <div className="flex items-start gap-2"><IconButton label="Back" tip="Back (Esc)" className="-ml-2" onClick={() => go({ name: get().files.length ? "home" : "tools" })}><ArrowLeft size={17} /></IconButton><div><h1 className="pt-0.5 text-xl font-semibold">{title}</h1><p className="text-muted">{text}</p></div></div>;
}

function NoFile({ op, title, files }: { op: OpId; title: string; files: MediaFile[] }) {
  const o = OPS[op], audio = useStore((s) => s.replacement), f = files[0];
  const why = f && unsuitable(op, f), other: OpId | undefined = f && !f.error ? (op === "convert" && of(f, "audio").length ? "extract" : op === "extract" ? "convert" : undefined) : undefined;
  return <div className="mx-auto flex min-h-full w-full max-w-[1160px] flex-col p-6 @min-[900px]:p-8"><Head title={title} text={o.text} />
    {why && <div className="mt-5 flex flex-wrap items-center gap-3 rounded-lg bg-warn-tint px-4 py-3"><TriangleAlert size={17} className="text-warn" aria-hidden /><p className="min-w-0 flex-1"><span className="font-semibold">{files.length > 1 ? "These files don't work with this tool. " : f.name + " "}</span><span className="block">{why}</span></p>{other && <Button onClick={() => openOp(other)}>{OPS[other].title}</Button>}</div>}
    {op === "replace" && audio && <p className="mt-5 flex items-center gap-2"><Check size={15} className="text-ok" aria-hidden />New audio: {audio.name}</p>}
    <section aria-label="Open files" className="mt-5 flex max-h-[360px] min-h-[240px] flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-control bg-well px-6 text-center">
      <o.icon size={32} strokeWidth={1.4} className="text-muted" aria-hidden /><h2 className="mt-3 text-lg font-semibold">{o.empty}</h2><p className="mt-0.5 text-muted">Or drop {op === "convert" ? "audio" : "video"} anywhere in this window.</p>
      <div className="mt-4 flex gap-2"><Button kind="primary" big onClick={() => pickFiles()}>Choose files</Button><Samples kind="quiet">Try a sample</Samples></div></section></div>;
}

interface Common { folder: string; name?: string }
interface FormProps { targets: MediaFile[]; dkey: string }
type Built = { simple: ReactNode; advanced?: ReactNode; summary?: string; plan: (f: MediaFile) => Plan; sig: unknown };

function Workspace({ op, focus, title, targets, skipped }: { op: OpId; focus?: "subtitles"; title: string; targets: MediaFile[]; skipped: MediaFile[] }) {
  const dkey = `${op}${focus ?? ""}:${targets.map((f) => f.id).join()}`, many = targets.length > 1;
  // Each tool is always mounted for the same op (the parent keys on it), so this hook choice is stable.
  const form: Built = op === "extract" ? useExtract({ targets, dkey }) : op === "convert" ? useConvert({ targets, dkey }) : op === "replace" ? useReplace({ targets, dkey }) : op === "remove" ? useRemove({ targets, dkey }) : useRemux({ targets, dkey, focus });
  const prefs = useStore((s) => s.prefs), jobs = useStore((s) => s.jobs);
  const [c, setC] = useDraft<Common>("out:" + dkey, () => ({ folder: prefs.folder }));
  const [last, setLast] = useDraft<{ ids: string[]; sig: string }>("last:" + dkey, () => ({ ids: [], sig: "" }));
  const [view, setView] = useState(targets[0]!.id);
  const seen = targets.find((f) => f.id === view) ?? targets[0]!;
  const plans = targets.map((f) => ({ f, plan: form.plan(f) }));
  const shown = plans.find((p) => p.f === seen)!.plan;

  const first = plans[0]!, base = c.name ?? baseName(first.f, op), folder = folderFor(first.f, c.folder);
  const wanted = `${base}.${first.plan.ext}`, clash = taken(`${folder}\\${wanted}`);
  const output = clash === "source" || (clash && prefs.existing === "number") ? freeName(folder, base, first.plan.ext) : wanted;
  const badName = many ? undefined : nameError(base);
  const blocked = plans.find((p) => p.plan.blocked), off = blocked ? (many ? `${blocked.f.name}: ` : "") + blocked.plan.blocked : badName;
  const sig = JSON.stringify([form.sig, c]);
  const mine = last.sig === sig ? jobs.filter((j) => last.ids.includes(j.id)) : [];
  const busy = jobs.some((j) => !isDone(j));

  const start = () => {
    if (off) return;
    const run = (mode: "number" | "replace" | "skip") => {
      const used: string[] = [], list = [];
      let skippedCount = 0;
      for (const { f, plan } of plans) {
        const dir = folderFor(f, c.folder), b = many ? baseName(f, op) : base, path = `${dir}\\${b}.${plan.ext}`, t = taken(path) ?? (used.includes(path.toLowerCase()) ? "source" : undefined);
        if (t === "exists" && mode === "skip") { skippedCount++; continue; }
        const out = t === "source" || (t && mode === "number") ? freeName(dir, b, plan.ext, used) : `${b}.${plan.ext}`;
        used.push(`${dir}\\${out}`.toLowerCase());
        list.push({ op, file: f, plan, output: out, folder: dir });
      }
      if (skippedCount) toast(`${count(skippedCount, "file")} skipped because the name already exists.`);
      if (!list.length) return;
      setLast({ ids: addJobs(list), sig });
      if (busy) toast(list.length > 1 ? `${list.length} jobs added to the queue.` : "Added to the queue.", "info", { label: "View queue", run: () => go({ name: "queue" }) });
    };
    const exists = plans.filter(({ f, plan }) => taken(`${folderFor(f, c.folder)}\\${many ? baseName(f, op) : base}.${plan.ext}`) === "exists").length;
    if (prefs.existing === "ask" && exists) ask({ title: exists > 1 ? `${exists} files already exist` : "This file already exists", text: exists > 1 ? "Replace them, or save new copies with a number added?" : `Replace ${wanted}, or save a new copy with a number added?`, confirm: "Replace", danger: true, alt: { label: "Keep both", run: () => run("number") }, run: () => run("replace") });
    else run(prefs.existing === "skip" ? "skip" : "number");
  };

  return <div className="flex h-full flex-col"><div className="min-h-0 flex-1 overflow-y-auto"><div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:px-8">
    <Head title={title} text={focus ? "Keep the languages you need. Everything you keep is copied." : OPS[op].text} />
    <div className="mt-5 grid items-start gap-x-10 gap-y-8 @min-[820px]:grid-cols-[minmax(0,1fr)_320px]">
      <div className="@container min-w-0 space-y-5">
        <Source targets={targets} />
        {skipped.length > 0 && <p className="flex items-start gap-2 text-xs text-muted"><Info size={14} className="mt-px shrink-0" aria-hidden />{skipped.length === 1 ? `${skipped[0]!.name} is not included.` : `${count(skipped.length, "file")} not included.`} {op === "replace" && of(skipped[0]!, "video").length ? "Replace audio works on one video at a time." : unsuitable(op, skipped[0]!)}</p>}
        <div className="space-y-3">{form.simple}</div>
        <div className="space-y-3 border-t border-line pt-4">
          <Field label="Save to"><Select label="Save to" value={c.folder} onChange={(folder) => setC({ folder })} options={FOLDERS} /></Field>
          <Field label="File name" error={badName} hint={many ? "Each file keeps its own name. You can change this in Settings." : mine.some((j) => !isDone(j)) ? undefined : mine.some((j) => j.status === "completed") && clash && prefs.existing === "number" ? `Running this again saves another copy as ${output}.` : clash === "source" ? "Your original has this name, so a number is added." : clash && prefs.existing === "number" ? `${wanted} already exists, so a number is added.` : clash ? `${wanted} already exists. ${prefs.existing === "ask" ? "You'll be asked before it's replaced." : "This file will be skipped."}` : undefined}>
            {many ? <span className="text-muted">{prefs.naming === "same" ? "Same as the originals" : "Original name plus what was done"}</span>
              : <div className={cx("flex h-8 w-full items-center rounded-md border bg-raised pr-3 focus-within:outline-1", badName ? "border-bad outline-bad" : "border-line-strong outline-accent hover:border-control focus-within:border-accent")}><input aria-label="File name" aria-invalid={!!badName} spellCheck={false} value={base} onChange={(e) => setC({ name: e.target.value })} className="h-full min-w-0 flex-1 bg-transparent pl-3 outline-none!" /><span className="text-faint">.{first.plan.ext}</span></div>}</Field></div>
        <Disclosure title="Advanced" summary={form.summary}>{form.advanced}<CommandPreview text={command(seen, shown, `${folderFor(seen, c.folder)}\\${many ? `${baseName(seen, op)}.${shown.ext}` : output}`)} /></Disclosure>
      </div>
      <aside aria-label="Result" className="min-w-0 @min-[820px]:border-l @min-[820px]:border-line @min-[820px]:pl-6">
        <h2 className="text-lg font-semibold">Result</h2>
        {many && <div className="mt-2"><Select label="File shown in the result" value={seen.id} onChange={setView} options={targets.map((f) => ({ value: f.id, label: f.name, hint: form.plan(f).quality.title }))} /></div>}
        <QualityNote plan={shown}>{op === "remux" && shown.quality.tone === "blocked" && <Button className="mt-2.5" onClick={() => set((s) => ({ drafts: { ...s.drafts, [dkey]: { ...(s.drafts[dkey] as object), container: "mkv" } } }))}>Switch to MKV</Button>}</QualityNote>
        <div className="mt-5"><Lanes plan={shown} timed={op === "replace"} total={seen.duration} /></div>
        {!shown.blocked && <dl className="mt-5 grid grid-cols-[1fr_auto] gap-y-1 border-t border-line pt-3 text-right tabular-nums"><dt className="text-left text-muted">Length</dt><dd>{time(shown.duration)}</dd><dt className="text-left text-muted">Estimated size</dt><dd>{size(shown.size)}</dd></dl>}
      </aside>
    </div></div></div>
    <Footer op={op} off={off || undefined} many={many} n={targets.length} output={output} folder={folder} mine={mine} busy={busy} start={start} size={plans.reduce((n, p) => n + p.plan.size, 0)} />
  </div>;
}

function Source({ targets }: { targets: MediaFile[] }) {
  const change = () => pickFiles((f) => { set({ files: [], off: [] }); const { route } = get(); set({ files: f, selected: f[0]!.id, route }); });
  if (targets.length === 1) { const f = targets[0]!; return <div className="flex items-center gap-3.5 rounded-lg bg-well p-2.5"><Thumb file={f} className="w-24" /><div className="min-w-0 flex-1"><p className="truncate text-base font-semibold" data-tip={f.name}>{f.name}</p><Facts file={f} /></div><Button kind="quiet" onClick={change}>Change</Button></div>; }
  return <div className="rounded-lg bg-well py-1"><div className="flex items-center px-3 py-1"><span className="mr-auto font-semibold">{count(targets.length, "file")}</span><span className="text-muted tabular-nums">{size(targets.reduce((n, f) => n + f.size, 0))}</span></div>
    <ul className="max-h-40 overflow-y-auto">{targets.map((f) => <li key={f.id} className="flex items-center gap-3 px-3 py-0.5"><Thumb file={f} className="w-11 rounded-sm!" /><span className="min-w-0 flex-1 truncate">{f.name}</span><span className="text-muted tabular-nums">{time(f.duration)}</span><IconButton label={`Remove ${f.name}`} className="size-7!" onClick={() => removeFile(f.id)}><X size={14} /></IconButton></li>)}</ul></div>;
}

function QualityNote({ plan, children }: { plan: Plan; children?: ReactNode }) {
  const q = plan.quality, I = q.tone === "same" ? Check : q.tone === "blocked" ? CircleAlert : q.tone === "loss" ? TriangleAlert : Info;
  return <div className="mt-3 flex items-start gap-2.5" aria-live="polite"><I size={17} aria-hidden className={cx("mt-0.5 shrink-0", q.tone === "same" ? "text-ok" : q.tone === "blocked" ? "text-bad" : q.tone === "loss" ? "text-warn" : "text-muted")} /><div><p className="font-semibold">{q.title}</p><p className="text-muted">{q.text.replace(/re-encod/g, "re\u2011encod")}</p>{children}</div></div>;
}

export function CommandPreview({ text }: { text: string }) {
  return <div><div className="flex items-center"><span className="mr-auto text-muted">Command preview</span><Button kind="quiet" className="h-7!" onClick={() => copyText(text, "Command copied.")}><Copy size={13} aria-hidden />Copy</Button></div>
    <pre className="selectable mt-1 rounded-md bg-well p-3 font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap">{text}</pre><p className="mt-1 text-xs text-faint">For reference. The prototype doesn't run it.</p></div>;
}

function Footer({ op, off, many, n, output, folder, mine, busy, start, size: bytes }: { op: OpId; off?: string; many: boolean; n: number; output: string; folder: string; mine: ReturnType<typeof get>["jobs"]; busy: boolean; start: () => void; size: number }) {
  const o = OPS[op], run = mine.filter((j) => !isDone(j)), now = run.find((j) => j.status === "processing"), bad = mine.find((j) => j.status === "failed"), ok = mine.filter((j) => j.status === "completed");
  const total = mine.reduce((s, j) => s + (isDone(j) ? 1 : j.progress), 0) / (mine.length || 1);
  let body: ReactNode, side: ReactNode;
  const again = <Button kind={mine.length ? "plain" : "primary"} big data-main off={off} onClick={start}>{busy && !run.length ? "Add to queue" : many ? `${o.run} from ${n} files`.replace(/^(Convert audio|Replace audio|Remux) from (\d+) files/, (_, a: string, c: string) => `${a.split(" ")[0]} ${c} files`) : o.run}</Button>;
  if (run.length) {
    body = <><div className="flex items-baseline gap-3"><span className="truncate font-semibold">{mine.length > 1 ? `${o.doing}, file ${Math.min(mine.length, mine.length - run.length + 1)} of ${mine.length}` : now ? o.doing : "Waiting for other jobs"}</span><span className="ml-auto shrink-0 text-xs text-muted tabular-nums">{now ? phase(now) : ""}</span><span className="w-9 shrink-0 text-right tabular-nums">{Math.floor(total * 100)}%</span></div><div className="mt-2"><Progress value={total} label={o.doing} /></div></>;
    side = <><Button kind="quiet" big onClick={() => go({ name: "queue" })}>View queue</Button><Button big onClick={() => run.forEach((j) => cancelJob(j.id))}>Cancel</Button></>;
  } else if (bad) { body = <div className="flex items-start gap-2.5" role="alert"><CircleAlert size={18} className="mt-0.5 shrink-0 text-bad" aria-hidden /><div className="min-w-0"><p className="font-semibold">{many ? "Some files couldn't be created" : "The file couldn't be created"}</p><p className="text-xs text-muted">{bad.error}</p></div></div>; side = <Button kind="primary" big onClick={() => go({ name: "queue" })}>View queue</Button>; }
  else if (ok.length) { body = <div className="flex items-center gap-2.5" role="status"><Check size={18} className="shrink-0 text-ok" aria-hidden /><div className="min-w-0"><p className="truncate font-semibold">{ok.length > 1 ? `${ok.length} files saved` : `${ok[0]!.output} saved`}</p><p className="truncate text-xs text-muted">{ok[0]!.folder}</p></div></div>; side = <>{again}<Button kind="primary" big onClick={() => openFolder(ok[0]!.folder)}><FolderOpen size={16} aria-hidden />Open folder</Button></>; }
  else { body = <div className="min-w-0"><p className="truncate font-semibold">{many ? `${n} new files` : output}</p><p className="truncate text-xs text-muted">{off ? off : <>{many ? `About ${size(bytes)} in total` : folder}</>}</p></div>; side = again; }
  return <div className="shrink-0 border-t border-line"><div className="mx-auto flex min-h-[68px] w-full max-w-[1160px] items-center gap-6 px-6 py-3 @min-[900px]:px-8"><div className="min-w-0 flex-1">{body}</div><div className="flex shrink-0 gap-2">{side}</div></div></div>;
}

/* ---- Audio options shared by Extract and Convert ---- */
const BITRATES = [64, 96, 128, 160, 192, 256, 320];
function audioFields(d: AudioOpts, on: (p: Partial<AudioOpts>) => void, src: ReturnType<typeof of>[number]) {
  const lossy = isLossy(d.format), opus = d.format === "opus";
  const preset = d.kbps === 128 ? "128" : d.kbps === 192 ? "192" : d.kbps === 320 ? "320" : "";
  return {
    quality: lossy ? <Field label="Quality" hint={preset ? { 128: "Good for speech and small files.", 192: "Good for most music and video sound.", 320: "Largest file, closest to the source." }[preset] : `Custom, ${d.kbps} kbps. Set in Advanced.`}><Segmented label="Quality" value={preset} onChange={(v) => on({ kbps: +v })} options={[{ value: "128", label: "Smaller" }, { value: "192", label: "Balanced" }, { value: "320", label: "Best" }]} /></Field> : null,
    advanced: <>
      {lossy ? <Field label="Bitrate" help="How much data each second of sound uses. Higher sounds better and makes a larger file."><Select label="Bitrate" value={String(d.kbps)} onChange={(v) => on({ kbps: +v })} options={BITRATES.map((b) => ({ value: String(b), label: `${b} kbps` }))} /></Field>
        : <Field label="Bit depth" help="How finely each sample is stored. 24-bit suits editing, 16-bit is CD quality."><Select label="Bit depth" value={String(d.depth)} onChange={(v) => on({ depth: +v })} options={[{ value: "0", label: `Same as source (${src.bitDepth ?? 16}-bit)` }, { value: "16", label: "16-bit" }, { value: "24", label: "24-bit" }]} /></Field>}
      <Field label="Sample rate" help="How many times per second the sound is measured. Keep the source value unless a device needs another."><Select label="Sample rate" value={opus ? "48000" : String(d.rate)} onChange={(v) => on({ rate: +v })} options={[{ value: "0", label: `Same as source (${(src.sampleRate ?? 48000) / 1000} kHz)`, off: opus ? "Opus always uses 48 kHz." : undefined }, { value: "44100", label: "44.1 kHz", off: opus ? "Opus always uses 48 kHz." : undefined }, { value: "48000", label: "48 kHz" }]} /></Field>
      <Field label="Channels" help="Mono suits speech. Stereo suits music. Surround needs a matching speaker setup."><Select label="Channels" value={String(d.ch)} onChange={(v) => on({ ch: +v })} options={[{ value: "0", label: `Same as source (${channels(src.channels)})` }, { value: "2", label: "Stereo" }, { value: "1", label: "Mono" }]} /></Field></>,
  };
}
const AUDIO: AudioOpts = { format: "mp3", kbps: 192, rate: 0, ch: 0, depth: 0 };

function useExtract({ targets, dkey }: FormProps): Built {
  const many = targets.length > 1, f = targets[0]!;
  const [d, on] = useDraft<ExtractDraft>(dkey, () => ({ ...AUDIO, track: many ? "first" : of(f, "audio")[0]!.id, format: "original" }));
  const src = pickTrack(f, d.track)!, ext = nativeExt(src.codec), copy = d.format.startsWith("original"), a = audioFields(d, on, src);
  const langs = [...new Set(targets.flatMap((t) => of(t, "audio").map((s) => s.lang ?? "und")))].filter((l) => l !== "und");
  return {
    sig: d, plan: (t) => planExtract(t, d), summary: copy ? "Command preview" : "Bitrate, sample rate and channels",
    simple: <>
      <Field label="Audio track">{many ? <Select label="Audio track" value={d.track} onChange={(track) => on({ track })} options={[{ value: "first", label: "First track in each file" }, ...langs.map((l) => ({ value: "lang:" + l, label: `${LANGS[l]} track`, hint: "Uses the first track if a file doesn't have it" }))]} /> : <Select label="Audio track" value={src.id} onChange={(track) => on({ track })} options={of(f, "audio").map((s) => ({ value: s.id, label: s.title, hint: [LANGS[s.lang ?? "und"], streamDetail(s)].filter((x) => x && x !== "Not specified").join(", ") }))} />}</Field>
      <Field label="Format"><Select label="Format" value={d.format} onChange={(format) => on({ format })} options={[{ value: "original", label: many ? "Original format" : `Original (${ext.toUpperCase()})`, hint: "Exact copy, no quality loss" }, { value: "original-mka", label: "Original (MKA)", hint: "Exact copy in a Matroska audio file" }, ...Object.entries(FORMATS).map(([value, x]) => ({ value, label: x.label, hint: x.hint }))]} /></Field>
      {!copy && a.quality}</>,
    advanced: copy ? undefined : a.advanced,
  };
}

function useConvert({ targets, dkey }: FormProps): Built {
  const src = of(targets[0]!, "audio")[0]!;
  const [d, on] = useDraft<AudioOpts>(dkey, () => ({ ...AUDIO, format: src.codec === "mp3" ? "m4a" : "mp3" })), a = audioFields(d, on, src);
  const same = targets.length === 1 && FORMATS[d.format]!.codec === src.codec;
  return { sig: d, plan: (t) => planConvert(t, d), summary: `${isLossy(d.format) ? "Bitrate" : "Bit depth"}, sample rate and channels`, advanced: a.advanced,
    simple: <><Field label="Format" hint={same ? `This file is already ${codec(src.codec)}. Convert it only if you need different settings.` : FORMATS[d.format]!.hint + "."}><Select label="Format" value={d.format} onChange={(format) => on({ format })} options={Object.entries(FORMATS).map(([value, x]) => ({ value, label: x.label, hint: x.hint }))} /></Field>{a.quality}</> };
}

function useReplace({ targets, dkey }: FormProps): Built {
  const f = targets[0]!, r = useStore((s) => s.replacement), r0 = r && of(r, "audio")[0]!;
  const [d, on] = useDraft<ReplaceDraft>(dkey, () => ({ original: "remove", lang: "", mismatch: "full", offset: 0 }));
  const lang = d.lang || (r0?.lang ?? "und"), full = { ...d, lang };
  const gap = r ? r.duration + d.offset / 1000 - f.duration : 0;
  const choose = (x: MediaFile[]) => { const g = x.find((y) => of(y, "audio").length); if (g) set({ replacement: g }); };
  const step = (n: number) => on({ offset: Math.max(-10000, Math.min(10000, Math.round(n))) });
  const samples = [DUB, MP3, WAV];
  return {
    sig: [full, r?.id], plan: (t) => planReplace(t, r, full), summary: "Sync offset",
    simple: <>
      <Field label="New audio" hint={r ? undefined : <span className="flex flex-wrap items-center gap-x-1">Or drop an audio file here. Samples: {samples.map((s) => <button key={s.id} type="button" className="rounded-sm text-accent hover:underline" onClick={() => set({ replacement: s })}>{{ dub: "Narration", mp3: "Song", wav: "Interview" }[s.id]}</button>)}</span>}>
        {r ? <div className="flex w-full items-center gap-2 rounded-md border border-line-strong py-0.5 pr-0.5 pl-3"><span className="text-faint"><KindIcon kind="audio" /></span><span className="min-w-0 flex-1 truncate" data-tip={r.name}>{r.name}</span><span className="text-muted tabular-nums">{time(r.duration)}</span><Button kind="quiet" className="h-7! px-2!" onClick={() => pickFiles(choose, false)}>Change</Button><IconButton label="Remove new audio" className="size-7!" onClick={() => set({ replacement: null })}><X size={14} /></IconButton></div> : <Button onClick={() => pickFiles(choose, false)}>Choose audio</Button>}</Field>
      <Field label="Original audio"><Segmented label="Original audio" value={d.original} onChange={(v) => on({ original: v as never })} options={[{ value: "remove", label: "Remove" }, { value: "keep", label: "Keep as extra track" }]} /></Field>
      <Field label="Language" help="Players show this name when someone picks an audio track."><Select label="Language" value={lang} onChange={(v) => on({ lang: v })} options={Object.entries(LANGS).map(([value, label]) => ({ value, label }))} /></Field>
      {r && Math.abs(gap) >= 1 && <Field label="Length" hint={gap < 0 ? `The new audio ends ${time(-gap)} before the video.` : `The new audio is ${time(gap)} longer than the video.`}><Select label="Length" value={d.mismatch} onChange={(v) => on({ mismatch: v as never })} options={gap < 0 ? [{ value: "full", label: "Keep the full video", hint: "The end plays without the new audio" }, { value: "trim", label: "End the video with the audio" }, { value: "loop", label: "Repeat the audio", hint: "Until the video ends" }] : [{ value: "full", label: "Keep the full video", hint: "Extra audio is cut" }, { value: "loop", label: "Repeat the audio", off: "The audio is already long enough." }]} /></Field>}</>,
    advanced: <Field label="Sync offset" help="Moves the new audio in time. Use it when speech doesn't match the picture." hint={d.offset ? `New audio starts ${Math.abs(d.offset)} ms ${d.offset > 0 ? "later" : "earlier"}.` : "0 ms keeps the audio at the start of the video."}>
      <div className="flex items-center gap-1"><IconButton label="100 ms earlier" className="border border-line-strong" onClick={() => step(d.offset - 100)}><Minus size={14} /></IconButton><input type="number" step={10} min={-10000} max={10000} aria-label="Sync offset in milliseconds" value={d.offset} onChange={(e) => step(+e.target.value || 0)} className="h-8 w-24 rounded-md border border-line-strong bg-raised px-2 text-right tabular-nums [appearance:textfield]" /><IconButton label="100 ms later" className="border border-line-strong" onClick={() => step(d.offset + 100)}><Plus size={14} /></IconButton><span className="pl-1 text-muted">ms</span>{d.offset !== 0 && <Button kind="quiet" onClick={() => step(0)}>Reset</Button>}</div></Field>,
  };
}

function useRemove({ targets, dkey }: FormProps): Built {
  const many = targets.length > 1, f = targets[0]!, list = of(f, "audio");
  const [d, on] = useDraft<RemoveDraft>(dkey, () => ({ mode: "all", ids: [] }));
  return { sig: d, plan: (t) => planRemove(t, d), summary: "Command preview",
    simple: <Field label="Remove"><div className="w-full py-0.5"><Choice name={dkey} checked={d.mode === "all"} onChange={() => on({ mode: "all" })} title="All audio" text="The video plays silently. Subtitles stay." />
      {!many && list.length > 1 && <><Choice name={dkey} checked={d.mode === "some"} onChange={() => on({ mode: "some" })} title="Only some tracks" />{d.mode === "some" && <ul className="mt-1 ml-6.5 border-t border-line">{list.map((s) => <li key={s.id} className="border-b border-line py-1.5"><Checkbox checked={d.ids.includes(s.id)} onChange={(v) => on({ ids: v ? [...d.ids, s.id] : d.ids.filter((x) => x !== s.id) })}><span className="min-w-0 flex-1 truncate">{s.title}</span><span className="text-xs text-muted">{streamDetail(s)}</span></Checkbox></li>)}</ul>}</>}</div></Field> };
}

function useRemux({ targets, dkey, focus }: FormProps & { focus?: "subtitles" }): Built {
  const many = targets.length > 1, f = targets[0]!;
  const [d, on] = useDraft<RemuxDraft>(dkey, () => ({ container: focus && CONTAINERS[f.container] ? f.container : f.container === "mp4" ? "mkv" : "mp4", skip: [], subs: true, unfit: "convert", faststart: true, metadata: true }));
  const c = CONTAINERS[d.container]!, needs = targets.some((t) => t.streams.some((s) => s.kind === "audio" && !d.skip.includes(s.id) && fit(d.container, s) === "convert"));
  const kinds = focus ? (["subtitle"] as const) : (["video", "audio", "subtitle"] as const), subs = of(f, "subtitle");
  const container = <Field label={"Save as"} help="The container is the file type that holds video, audio and subtitles together. Changing it doesn't change picture quality." hint={c.hint + "."}><Segmented label="Container" value={d.container} onChange={(v) => on({ container: v })} options={Object.entries(CONTAINERS).map(([value, x]) => ({ value, label: x.label }))} /></Field>;
  const tracks = many ? <Field label="Subtitles"><div className="flex items-center gap-2.5"><Switch label="Keep subtitles" checked={d.subs} onChange={(v) => on({ subs: v })} /><span>{d.subs ? "Keep every subtitle track" : "Leave subtitles out"}</span></div></Field>
    : <Field label={focus ? "Subtitles" : "Tracks to keep"}>{focus && !subs.length ? <span className="text-muted">This video has no subtitle tracks.</span> : <ul className="w-full border-t border-line">{kinds.flatMap((k) => of(f, k)).map((s) => <li key={s.id} className="border-b border-line py-1.5"><Checkbox checked={!d.skip.includes(s.id)} onChange={(v) => on({ skip: v ? d.skip.filter((x) => x !== s.id) : [...d.skip, s.id] })}><span className="text-faint"><KindIcon kind={s.kind} size={15} /></span><span className="min-w-0 flex-1 truncate">{s.kind === "video" ? "Video" : s.title}</span><span className="text-xs text-muted">{streamDetail(s)}</span></Checkbox></li>)}</ul>}</Field>;
  return { sig: d, plan: (t) => planRemux(t, d), summary: "Metadata and streaming options",
    simple: <>{focus ? tracks : container}{focus ? container : tracks}{needs && <Field label="Audio that doesn't fit"><Segmented label="Audio that doesn't fit" value={d.unfit} onChange={(v) => on({ unfit: v as never })} options={[{ value: "convert", label: `Convert to ${codec(c.conv)}` }, { value: "leave", label: "Leave out" }]} /></Field>}</>,
    advanced: <><Field label="Keep metadata" help="Titles, dates and chapter names stored in the file."><Switch label="Keep metadata" checked={d.metadata} onChange={(v) => on({ metadata: v })} /></Field>
      {["mp4", "mov"].includes(d.container) && <Field label="Fast start" help="Puts the index first, so the video starts playing online before it fully downloads."><Switch label="Fast start" checked={d.faststart} onChange={(v) => on({ faststart: v })} /></Field>}</> };
}
