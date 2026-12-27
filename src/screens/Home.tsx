import { FolderOpen, Plus, X } from "lucide-react";
import type { ReactNode } from "react";
import { api } from "../lib/api";
import { channels, codec, count, isText, isVideo, lang, of, resolution, size, time, trackName, unsuitable } from "../lib/format";
import { OPS, PAGE_ICON, tool, type Tool } from "../lib/ops";
import { addTracks, attempt, closeAll, closeFile, go, openOp, openPaths, pickFiles, pickFolder, set, useStore } from "../lib/store";
import type { Kind, MediaFile, Stream } from "../lib/types";
import { Virtual } from "../ui/controls";
import { Button, Checkbox, cx, Disclosure, IconButton } from "../ui/kit";
import { Facts, KindIcon, Thumb } from "../ui/media";
import { EngineSetup } from "../ui/setup";

export function Home() {
  const files = useStore((s) => s.files);
  return files.length ? <Inspector /> : <Empty />;
}
export const openFolderOfMedia = async () => { const f = await pickFolder(); if (f) await openPaths([f]); };

const QUICK = ["cut", "compress", "extract", "editaudio", "editsubs", "merge"].map(tool);
function Empty() {
  const none = useStore((s) => !!s.engineError);
  return <div className="mx-auto flex min-h-full w-full max-w-[760px] flex-col justify-center gap-8 p-6">
    <h1 className="sr-only">Home</h1>
    {none ? <section aria-label="Set up the media engine" className="rounded-lg border border-line-strong px-6 py-5"><h2 className="text-xl font-semibold">Set up the media engine</h2><EngineSetup /></section> : <section aria-label="Open files" className="flex flex-col items-center rounded-lg border border-dashed border-line-strong px-6 py-9 text-center">
      <h2 className="text-xl font-semibold">Open a video, audio or subtitle file</h2>
      <p className="mt-1.5 text-muted">Or drop files anywhere in this window. They never leave this computer.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2"><Button kind="primary" big onClick={() => void pickFiles()}>Open files</Button><Button big onClick={() => void openFolderOfMedia()}>Open a folder</Button></div>
    </section>}
    <section aria-labelledby="quick"><div className="mb-1 flex items-center"><h2 id="quick" className="mr-auto text-base font-semibold">Start with a tool</h2><Button kind="quiet" onClick={() => go({ name: "tools" })}>All tools</Button></div>
      <div className="grid grid-cols-2 gap-x-4 border-t border-line pt-1.5 @min-[720px]:grid-cols-3">
        {QUICK.map((o) => <button key={o.id} type="button" data-tip={o.text} onClick={() => openOp(o.op!, o.focus)} className="flex h-10 items-center gap-3 rounded-md px-2.5 text-left transition-colors hover:bg-hover active:bg-pressed"><o.icon size={18} strokeWidth={1.75} className="shrink-0 text-muted" aria-hidden />{o.title}</button>)}
      </div></section>
  </div>;
}

const length = (f: MediaFile) => (f.state === "reading" ? "Reading" : f.state === "error" ? "Damaged" : f.duration ? time(f.duration) : "Unknown");
function Inspector() {
  const files = useStore((s) => s.files), sel = useStore((s) => s.selected), off = useStore((s) => s.off);
  const file = files.find((f) => f.path === sel) ?? files[0]!, many = files.length > 1;
  const skip = new Set(off), chosen = files.filter((f) => !skip.has(f.path)), good = chosen.filter((f) => f.state === "ready");
  return <div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:p-8">
    <div className="mb-5 flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold">{many ? count(files.length, "file") : "File details"}</h1>{many && <span className="ml-1 text-muted" aria-live="polite">{chosen.length === files.length ? "All selected" : `${chosen.length} of ${files.length} selected`}</span>}
      <div className="ml-auto flex gap-2">{many && chosen.length < files.length && <Button kind="quiet" onClick={() => set({ off: [] })}>Select all</Button>}<Button onClick={() => void pickFiles()}><Plus size={15} aria-hidden />Add files</Button><Button kind="quiet" onClick={closeAll}>{many ? "Close all" : "Close file"}</Button></div></div>
    {many && <Virtual keep="files" className="gutter mb-6 max-h-[288px] border-y border-line" label="Open files" items={files} height={44} row={(f, i) => { const on = f.path === file.path, use = !skip.has(f.path); return <div className={cx("flex h-full items-center gap-3 px-2", i < files.length - 1 && "border-b border-line", on ? "bg-hover shadow-[inset_2px_0_var(--accent)]" : "hover:bg-hover")}>
      <Checkbox label={`Include ${f.name}`} checked={use} onChange={(v) => set({ off: v ? off.filter((x) => x !== f.path) : [...off, f.path] })} />
      <button type="button" aria-pressed={on} data-tip={f.name.length > 48 ? f.name : undefined} onClick={() => set({ selected: f.path })} className={cx("flex min-w-0 flex-1 items-center gap-3 rounded-sm py-1.5 text-left", !use && "text-faint")}><Thumb file={f} className={cx("w-14 rounded-sm!", !use && "opacity-50")} />
        <span className={cx("min-w-0 flex-1 truncate", on && "font-semibold")}>{f.name}</span><span className={cx("w-16 text-right tabular-nums", f.state === "error" ? "font-semibold text-bad" : "text-muted")}>{length(f)}</span><span className="w-16 text-right text-muted tabular-nums">{f.size ? size(f.size) : ""}</span></button>
      <IconButton label={`Close ${f.name}`} onClick={() => closeFile(f.path)}><X size={15} /></IconButton></div>; }} />}
    <div className="grid items-start gap-x-6 gap-y-7 @min-[600px]:grid-cols-[minmax(0,1fr)_216px] @min-[800px]:gap-x-10 @min-[800px]:grid-cols-[minmax(0,1fr)_288px]">
      <section className="min-w-0" aria-label="Media information" aria-busy={file.state === "reading"}>
        <div className="flex items-center gap-5"><Thumb file={file} className={isVideo(file) ? "w-36 @min-[800px]:w-60" : "w-28 @min-[800px]:w-36"} /><div className="min-w-0"><h2 className="selectable text-lg font-semibold [overflow-wrap:anywhere]">{file.name}</h2>{file.state === "reading" ? <p className="mt-1 text-muted">Reading this file</p> : <Facts file={file} className="mt-1.5" />}<p className="mt-1 flex min-w-0 items-center gap-1 text-xs text-faint"><span className="selectable truncate" data-tip={file.folder}>{file.folder}</span>{file.state === "ready" && <IconButton label="Show in folder" className="size-6!" onClick={() => void attempt(api.revealSource(file.path))}><FolderOpen size={13} /></IconButton>}</p></div></div>
        {file.state === "error" && <div role="alert" className="mt-6 rounded-lg bg-bad-tint p-4"><h3 className="font-semibold text-bad">This file can't be opened</h3><p className="mt-1">{file.error!.message}</p>{file.error!.detail && <Disclosure bare title="Technical detail"><p className="selectable font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap">{file.error!.detail}</p></Disclosure>}<div className="mt-3 flex gap-2"><Button onClick={() => void pickFiles()}>Choose another file</Button><Button kind="quiet" onClick={() => closeFile(file.path)}>Close this file</Button></div></div>}
        {file.state === "ready" && <><Tracks file={file} /><div className="mt-3"><Disclosure bare keep="home:technical" title="Technical details" summary="Codecs, bitrates and sample rates"><Technical file={file} /></Disclosure></div></>}
      </section>
      <section aria-labelledby="actions" className="@min-[600px]:border-l @min-[600px]:border-line @min-[600px]:pl-5 @min-[800px]:pl-6"><h2 id="actions" className="mb-2 text-lg font-semibold">What do you want to do?</h2>
        {!good.length ? <p className="text-muted">{chosen.some((f) => f.state === "reading") ? "Reading your files" : chosen.length ? "Open a working video or audio file to see what you can do with it." : "Select at least one file."}</p>
          : many ? <ForMany files={good} chosen={chosen} file={good.find((f) => f === file)} /> : <ForOne file={good[0]!} />}</section>
    </div>
  </div>;
}

const NAMES: [Kind, string][] = [["video", "Video"], ["audio", "Audio"], ["subtitle", "Subtitles"], ["cover", "Cover art"], ["attachment", "Attachments"], ["data", "Other data"]];
const flags = (s: Stream) => [s.isDefault && s.kind !== "video" && "Default", s.forced && "Forced"].filter(Boolean).join(", ");
function Tracks({ file }: { file: MediaFile }) {
  return <div className="mt-6 space-y-4">{NAMES.map(([k, name]) => { const list = of(file, k); return list.length ? <div key={k}>
    <h3 className="mb-1 font-semibold">{k === "video" || k === "cover" ? name : `${name} (${list.length})`}</h3>
    <ul className="border-t border-line">{list.map((s) => <li key={s.index} className="flex h-9 items-center gap-3 border-b border-line"><span className="text-faint"><KindIcon kind={k} /></span>
      <span className="min-w-0 truncate">{k === "video" ? codec(s.codec) : trackName(file, s)}</span>{s.title && s.lang && !s.title.includes(lang(s.lang)) && <span className="shrink-0 text-muted">{lang(s.lang)}</span>}
      {flags(s) && <span className="shrink-0 text-xs text-faint">{flags(s)}</span>}
      <span className="ml-auto shrink-0 text-muted">{k === "video" ? resolution(s) : k === "audio" ? channels(s.channels) : k === "subtitle" ? (s.image ? "Image" : "Text") : k === "cover" ? resolution(s) : ""}</span></li>)}</ul></div> : null; })}</div>;
}
function Technical({ file }: { file: MediaFile }) {
  const kbps = (n: number | null) => (n ? `${Math.round(n).toLocaleString("en")} kbps` : "Not reported");
  const more = (s: Stream) => [s.profile, s.kind === "video" && s.fps && `${+s.fps.toFixed(3)} frames per second`, s.sampleRate && `${s.sampleRate / 1000} kHz`, s.bitDepth && `${s.bitDepth}-bit`, s.channelLayout, s.kind === "subtitle" && (s.image ? "Picture-based" : "Text-based"), s.start > 0.1 && `starts at ${s.start.toFixed(1)} s`].filter(Boolean).join(", ");
  const facts = [["Container", file.containerLabel], ["Overall bitrate", kbps(file.kbps)], ["Chapters", file.chapters ? String(file.chapters) : "None"]];
  return <div className="selectable overflow-x-auto"><table className="w-full text-left text-xs"><thead className="text-faint"><tr>{["Track", "Language", "Codec", "Bitrate", "Details"].map((h) => <th key={h} className="py-1.5 pr-4 font-normal">{h}</th>)}</tr></thead><tbody className="tabular-nums">
    {file.streams.map((s) => <tr key={s.index} className="border-t border-line align-top"><td className="py-1.5 pr-4">{trackName(file, s)}</td><td className="py-1.5 pr-4">{s.lang ? lang(s.lang) : ""}</td><td className="py-1.5 pr-4">{codec(s.codec)}</td><td className="py-1.5 pr-4 whitespace-nowrap">{kbps(s.kbps)}</td><td className="py-1.5">{more(s)}</td></tr>)}
    {facts.map(([a, b]) => <tr key={a} className="border-t border-line"><td className="py-1.5 pr-4">{a}</td><td colSpan={4}>{b}</td></tr>)}</tbody></table></div>;
}

/* What to offer. One main action, a few common ones, and everything else one click away. */
const list = (...ids: string[]) => ids.map(tool);
const VIDEO = { main: { ...tool("cut"), title: OPS.video.title, icon: OPS.video.icon, text: "Cut, crop, resize, filters, text and speed, in one export." }, often: list("compress", "convertvideo", "extract", "editsubs", "replace"),
  more: [["Picture", list("filters", "overlay", "gif", "images")], ["Sound", list("editaudio", "enhance", "dub", "mix", "remove")], ["Subtitles", list("burn", "extractsubs")], ["File", list("streams", "container", "details", "chapters")]] as [string, Tool[]][] };
const AUDIO = { main: tool("editaudio"), often: list("convert", "enhance", "silence"), more: [["Sound", list("soundfilters", "mix")], ["File", list("streams", "details", "chapters")]] as [string, Tool[]][] };
const TEXT = { main: tool("editsubs"), often: list("syncsubs"), more: [] as [string, Tool[]][] };
const EACH = list("compress", "convertvideo", "resize", "extract", "convert", "remove", "container"), JOINT = list("merge", "joinaudio", "mix", "dub", "burn"), ALONE = list("editaudio", "editsubs", "streams");

function Row({ icon: I, title, text, tip, run }: { icon: Tool["icon"]; title: string; text?: string; tip?: string; run: () => void }) {
  return <button type="button" data-tip={tip} onClick={run} className={cx("flex w-full gap-3 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-hover active:bg-pressed", text ? "items-start" : "items-center")}><I size={17} strokeWidth={1.75} className={cx("shrink-0 text-muted", text && "mt-0.5")} aria-hidden /><span className="min-w-0"><span className="block">{title}</span>{text && <span className="block text-xs text-muted">{text}</span>}</span></button>;
}
const Group = ({ name, children }: { name: string; children: ReactNode }) => <div role="group" aria-label={name}><h3 className="truncate px-2 pt-1 pb-0.5 text-xs text-muted" data-tip={name.length > 34 ? name : undefined}>{name}</h3>{children}</div>;
const open = (t: Tool) => openOp(t.op!, t.focus);

function ForOne({ file }: { file: MediaFile }) {
  const fits = (t: Tool) => !unsuitable(t.op!, file), kind = isVideo(file) ? VIDEO : isText(file) ? TEXT : AUDIO, often = kind.often.filter(fits), more = kind.more.map(([g, l]): [string, Tool[]] => [g, l.filter(fits)]).filter((g) => g[1].length), M = kind.main;
  return <div className="space-y-3"><div><Button kind="primary" big className="w-full" onClick={() => open(M)}><M.icon size={17} aria-hidden />{M.title}</Button><p className="mt-1.5 text-xs text-muted">{M.text}</p></div>
    <div className="-mx-2">{often.map((t) => <Row key={t.id} icon={t.icon} title={t.title} tip={t.text} run={() => open(t)} />)}
      {kind === AUDIO && <Row icon={OPS.replace.icon} title="Use with a video" tip="Put this audio on a video as its soundtrack." run={() => { closeAll(); addTracks([file]); openOp("replace"); }} />}</div>
    {more.length > 0 && <Disclosure title="More tools" keep="home:more" summary={String(more.reduce((n, g) => n + g[1].length, 0))}><div className="-mx-2 space-y-1.5">{more.map(([g, l]) => <Group key={g} name={g}>{l.map((t) => <Row key={t.id} icon={t.icon} title={t.title} tip={t.text} run={() => open(t)} />)}</Group>)}</div></Disclosure>}
  </div>;
}
function ForMany({ files, chosen, file }: { files: MediaFile[]; chosen: MediaFile[]; file?: MediaFile }) {
  const videos = files.filter(isVideo).length, texts = files.filter(isText).length, total = chosen.length, fit = (t: Tool) => files.filter((f) => !unsuitable(t.op!, f));
  const each = EACH.filter((t) => fit(t).length), alone = file ? ALONE.filter((t) => !unsuitable(t.op!, file)) : [];
  const joint = JOINT.filter((t) => (t.id === "dub" ? videos === 1 && files.length - videos - texts > 0 : t.id === "burn" ? videos === 1 && texts > 0 : t.id === "joinaudio" ? !videos && fit(t).length > 1 : fit(t).length > 1));
  const row = (t: Tool, scope: boolean) => { const l = fit(t), left = chosen.filter((f) => !l.includes(f)); return <Row key={t.id} icon={t.icon} title={t.title} tip={scope && left.length ? `Not for ${left.slice(0, 3).map((f) => f.name).join(", ")}${left.length > 3 ? ` and ${left.length - 3} more` : ""}` : t.text} text={scope ? (l.length === total ? `For all ${total} files` : `For ${l.length} of ${total} files`) : undefined} run={() => open(t)} />; };
  return <div className="-mx-2 space-y-2.5">
    {each.length > 0 && <Group name="Same change to every selected file">{each.map((t) => row(t, true))}<Row icon={PAGE_ICON.run} title="Use a preset or workflow" text="Checks every file before it starts." run={() => go({ name: "run" })} /></Group>}
    {joint.length > 0 && <Group name="Use the selected files together">{joint.map((t) => row(t, t.id !== "dub" && t.id !== "burn"))}</Group>}
    {alone.length > 0 && <Group name={`Only ${file!.name}`}>{alone.map((t) => row(t, false))}</Group>}
  </div>;
}
