import { FolderOpen, LayoutGrid, Plus, X } from "lucide-react";
import { api } from "../lib/api";
import { channels, codec, count, lang, of, resolution, size, time, trackName, unsuitable } from "../lib/format";
import { OPS, tool, type Tool } from "../lib/ops";
import { addTracks, attempt, closeAll, closeFile, go, openOp, openPaths, pickFiles, pickFolder, set, useStore } from "../lib/store";
import type { Kind, MediaFile, Stream } from "../lib/types";
import { Button, Checkbox, cx, Disclosure, IconButton } from "../ui/kit";
import { Facts, KindIcon, Thumb } from "../ui/media";

export function Home() {
  const files = useStore((s) => s.files);
  return files.length ? <Inspector /> : <Empty />;
}
export const openFolderOfMedia = async () => { const f = await pickFolder(); if (f) await openPaths([f]); };

const QUICK = ["cut", "compress", "convertvideo", "merge", "extract"].map(tool);
function Empty() {
  const tile = "group flex flex-col items-center gap-2 rounded-lg px-2 py-4 hover:bg-hover active:bg-pressed transition-colors";
  return <div className="mx-auto flex min-h-full w-full max-w-[1160px] flex-col justify-center gap-7 p-6 @min-[900px]:p-8">
    <h1 className="sr-only">Home</h1>
    <section aria-label="Open files" className="flex max-h-[380px] min-h-[272px] flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-control bg-well px-6 text-center">
      <FolderOpen size={36} strokeWidth={1.4} className="text-muted" aria-hidden />
      <h2 className="mt-3 text-xl font-semibold">Drop video or audio here</h2>
      <p className="mt-1 text-base text-muted">MKV, MP4, MOV, MP3, WAV and more. Your files never leave this computer.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2"><Button kind="primary" big onClick={() => void pickFiles()}>Choose files</Button><Button kind="quiet" big onClick={() => void openFolderOfMedia()}>Choose a folder</Button></div>
    </section>
    <section aria-labelledby="quick"><h2 id="quick" className="mb-2 text-lg font-semibold">Quick actions</h2>
      <div className="-mx-2 grid grid-cols-3 gap-1 @min-[720px]:grid-cols-6">
        {QUICK.map((o) => { return <button key={o.id} type="button" data-tip={o.text} onClick={() => openOp(o.op!, o.focus)} className={tile}><o.icon size={24} strokeWidth={1.5} className="text-muted group-hover:text-accent" aria-hidden />{o.title}</button>; })}
        <button type="button" onClick={() => go({ name: "tools" })} className={tile}><LayoutGrid size={24} strokeWidth={1.5} className="text-muted group-hover:text-accent" aria-hidden />All tools</button>
      </div></section>
  </div>;
}

const length = (f: MediaFile) => (f.state === "reading" ? "Reading" : f.state === "error" ? "Damaged" : f.duration ? time(f.duration) : "Unknown");
function Inspector() {
  const files = useStore((s) => s.files), sel = useStore((s) => s.selected), off = useStore((s) => s.off);
  const file = files.find((f) => f.path === sel) ?? files[0]!, many = files.length > 1;
  const chosen = files.filter((f) => !off.includes(f.path)), good = chosen.filter((f) => f.state === "ready");
  return <div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:p-8">
    <div className="mb-5 flex items-center gap-2"><h1 className="mr-auto text-xl font-semibold">{many ? count(files.length, "file") : "File details"}</h1>
      <Button onClick={() => void pickFiles()}><Plus size={15} aria-hidden />Add files</Button><Button kind="quiet" onClick={closeAll}>{many ? "Close all" : "Close file"}</Button></div>
    {many && <ul className="mb-6 max-h-[336px] overflow-y-auto border-y border-line" aria-label="Open files">{files.map((f) => <li key={f.path} className={cx("flex items-center gap-3 border-b border-line px-2 last:border-0", f.path === file.path ? "bg-tint" : "hover:bg-hover")}>
      <Checkbox label={`Include ${f.name}`} checked={!off.includes(f.path)} onChange={(v) => set({ off: v ? off.filter((x) => x !== f.path) : [...off, f.path] })} />
      <button type="button" aria-pressed={f.path === file.path} onClick={() => set({ selected: f.path })} className="flex min-w-0 flex-1 items-center gap-3 rounded-sm py-1.5 text-left"><Thumb file={f} className="w-14 rounded-sm!" />
        <span className="min-w-0 flex-1 truncate">{f.name}</span><span className="w-16 text-right text-muted tabular-nums">{length(f)}</span><span className="w-16 text-right text-muted tabular-nums">{f.size ? size(f.size) : ""}</span></button>
      <IconButton label={`Close ${f.name}`} onClick={() => closeFile(f.path)}><X size={15} /></IconButton></li>)}</ul>}
    <div className="grid items-start gap-x-10 gap-y-7 @min-[800px]:grid-cols-[minmax(0,1fr)_288px]">
      <section className="min-w-0" aria-label="Media information" aria-busy={file.state === "reading"}>
        <div className="flex items-center gap-4"><Thumb file={file} className="w-40" /><div className="min-w-0"><h2 className="selectable text-lg font-semibold [overflow-wrap:anywhere]">{file.name}</h2>{file.state === "reading" ? <p className="mt-1 text-muted">Reading this file</p> : <Facts file={file} className="mt-1" />}<p className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-faint"><span className="selectable truncate">{file.folder}</span>{file.state === "ready" && <IconButton label="Show in folder" className="size-6!" onClick={() => void attempt(api.revealSource(file.path))}><FolderOpen size={13} /></IconButton>}</p></div></div>
        {file.state === "error" && <div role="alert" className="mt-6 rounded-lg bg-bad-tint p-4"><h3 className="font-semibold text-bad">This file can't be opened</h3><p className="mt-1">{file.error!.message}</p>{file.error!.detail && <Disclosure bare title="Technical detail"><p className="selectable font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap">{file.error!.detail}</p></Disclosure>}<div className="mt-3 flex gap-2"><Button onClick={() => void pickFiles()}>Choose another file</Button><Button kind="quiet" onClick={() => closeFile(file.path)}>Close this file</Button></div></div>}
        {file.state === "ready" && <><Tracks file={file} /><div className="mt-3"><Disclosure bare title="Technical details" summary="Codecs, bitrates and sample rates"><Technical file={file} /></Disclosure></div></>}
      </section>
      <Actions files={good} chosen={chosen} many={many} />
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

function Actions({ files, chosen, many }: { files: MediaFile[]; chosen: MediaFile[]; many: boolean }) {
  const total = chosen.length, busy = chosen.some((f) => f.state === "reading");
  // With one video, the editor covers cutting, cropping and the rest. With several, only what works on all of them.
  const offer: Tool[] = many ? ["merge", "compress", "convertvideo", "resize", "extract", "convert", "remove", "container"].map(tool) : [{ ...tool("cut"), title: OPS.video.title, icon: OPS.video.icon, text: "Cut, crop, resize, turn or change speed." }, ...["compress", "convertvideo", "extract", "replace", "remove", "container", "convert"].map(tool)];
  const ops = offer.map((o) => ({ o, n: files.filter((f) => !unsuitable(o.op!, f)).length })).filter((x) => x.n && !(x.o.op === "merge" && x.n < 2));
  const audio = files.length === 1 && !of(files[0]!, "video").length;
  const row = "flex w-full items-start gap-3 rounded-md px-2 py-2.5 text-left hover:bg-hover active:bg-pressed transition-colors";
  return <section aria-labelledby="actions" className="@min-[800px]:border-l @min-[800px]:border-line @min-[800px]:pl-6"><h2 id="actions" className="mb-1.5 text-lg font-semibold">What do you want to do?</h2>
    {!ops.length && <p className="text-muted">{busy ? "Reading your files" : total ? "Open a working video or audio file to see what you can do with it." : "Select at least one file."}</p>}
    <div className="-mx-2">{ops.map(({ o, n }) => { return <button key={o.id} type="button" onClick={() => openOp(o.op!, o.focus)} className={row}><o.icon size={18} strokeWidth={1.75} className="mt-px shrink-0 text-accent" aria-hidden /><span><span className="block font-semibold">{o.title}</span><span className="block text-xs text-muted">{many ? n === total ? `For all ${n} files` : `For ${n} of ${total} files` : o.text}</span></span></button>; })}
      {audio && <button type="button" className={row} onClick={() => { const f = files[0]!; closeAll(); addTracks([f]); openOp("replace"); }}><OPS.replace.icon size={18} strokeWidth={1.75} className="mt-px shrink-0 text-accent" aria-hidden /><span><span className="block font-semibold">Use with a video</span><span className="block text-xs text-muted">Put this audio on a video as its soundtrack.</span></span></button>}
    </div></section>;
}
