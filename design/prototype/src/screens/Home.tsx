import { FolderOpen, LayoutGrid, Plus, X } from "lucide-react";
import { channels, codec, count, LANGS, of, resolution, size, time } from "../lib/format";
import { OPS } from "../lib/ops";
import { pickFiles } from "../lib/picker";
import { unsuitable } from "../lib/plan";
import { closeAll, go, openOp, removeFile, set, useStore } from "../lib/store";
import type { MediaFile, OpId, Stream } from "../lib/types";
import { Button, Checkbox, cx, Disclosure, IconButton } from "../ui/kit";
import { Facts, KindIcon, Samples, Thumb } from "../ui/media";

export function Home() {
  const files = useStore((s) => s.files);
  return files.length ? <Inspector /> : <Empty />;
}

const QUICK: OpId[] = ["extract", "convert", "replace", "remove", "remux"];
function Empty() {
  const tile = "group flex flex-col items-center gap-2 rounded-lg px-2 py-4 hover:bg-hover active:bg-pressed transition-colors";
  return <div className="mx-auto flex min-h-full w-full max-w-[1160px] flex-col justify-center gap-7 p-6 @min-[900px]:p-8">
    <h1 className="sr-only">Home</h1>
    <section aria-label="Open files" className="flex max-h-[380px] min-h-[272px] flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-control bg-well px-6 text-center">
      <FolderOpen size={36} strokeWidth={1.4} className="text-muted" aria-hidden />
      <h2 className="mt-3 text-xl font-semibold">Drop video or audio here</h2>
      <p className="mt-1 text-base text-muted">MKV, MP4, MOV, MP3, WAV and more. Your files never leave this computer.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2"><Button kind="primary" big onClick={() => pickFiles()}>Choose files</Button><Samples kind="quiet">Try a sample</Samples></div>
    </section>
    <section aria-labelledby="quick"><h2 id="quick" className="mb-2 text-lg font-semibold">Quick actions</h2>
      <div className="-mx-2 grid grid-cols-3 gap-1 @min-[720px]:grid-cols-6">
        {QUICK.map((id) => { const o = OPS[id]; return <button key={id} type="button" data-tip={o.text} onClick={() => openOp(id)} className={tile}><o.icon size={24} strokeWidth={1.5} className="text-muted group-hover:text-accent" aria-hidden />{o.title}</button>; })}
        <button type="button" onClick={() => go({ name: "tools" })} className={tile}><LayoutGrid size={24} strokeWidth={1.5} className="text-muted group-hover:text-accent" aria-hidden />All tools</button>
      </div></section>
  </div>;
}

function Inspector() {
  const files = useStore((s) => s.files), sel = useStore((s) => s.selected), off = useStore((s) => s.off);
  const file = files.find((f) => f.id === sel) ?? files[0]!, many = files.length > 1;
  const chosen = files.filter((f) => !off.includes(f.id)), good = chosen.filter((f) => !f.error);
  return <div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:p-8">
    <div className="mb-5 flex items-center gap-2"><h1 className="mr-auto text-xl font-semibold">{many ? count(files.length, "file") : "File details"}</h1>
      <Button onClick={() => pickFiles()}><Plus size={15} aria-hidden />Add files</Button><Button kind="quiet" onClick={closeAll}>{many ? "Close all" : "Close file"}</Button></div>
    {many && <ul className="mb-6 border-y border-line" aria-label="Open files">{files.map((f) => <li key={f.id} className={cx("flex items-center gap-3 border-b border-line px-2 last:border-0", f.id === file.id ? "bg-tint" : "hover:bg-hover")}>
      <Checkbox label={`Include ${f.name}`} checked={!off.includes(f.id)} onChange={(v) => set({ off: v ? off.filter((x) => x !== f.id) : [...off, f.id] })} />
      <button type="button" aria-pressed={f.id === file.id} onClick={() => set({ selected: f.id })} className="flex min-w-0 flex-1 items-center gap-3 rounded-sm py-1.5 text-left"><Thumb file={f} className="w-14 rounded-sm!" />
        <span className="min-w-0 flex-1 truncate">{f.name}</span><span className="w-16 text-right text-muted tabular-nums">{f.duration ? time(f.duration) : "Damaged"}</span><span className="w-16 text-right text-muted tabular-nums">{size(f.size)}</span></button>
      <IconButton label={`Close ${f.name}`} onClick={() => removeFile(f.id)}><X size={15} /></IconButton></li>)}</ul>}
    <div className="grid items-start gap-x-10 gap-y-7 @min-[800px]:grid-cols-[minmax(0,1fr)_288px]">
      <section className="min-w-0" aria-label="Media information">
        <div className="flex items-center gap-4"><Thumb file={file} className="w-40" /><div className="min-w-0"><h2 className="selectable text-lg font-semibold [overflow-wrap:anywhere]">{file.name}</h2><Facts file={file} className="mt-1" /><p className="selectable mt-0.5 truncate text-xs text-faint">{file.folder}</p></div></div>
        {file.error ? <div role="alert" className="mt-6 rounded-lg bg-bad-tint p-4"><h3 className="font-semibold text-bad">This file can't be opened</h3><p className="mt-1">{file.error}</p><p className="mt-1">Try copying it again from the original device, then open the new copy.</p><div className="mt-3 flex gap-2"><Button onClick={() => pickFiles()}>Choose another file</Button><Button kind="quiet" onClick={() => removeFile(file.id)}>Close this file</Button></div></div>
          : <><Tracks file={file} />{file.note && <p className="mt-4 rounded-md bg-warn-tint px-3 py-2 text-xs text-fg">{file.note}</p>}<div className="mt-3"><Disclosure bare title="Technical details" summary="Codecs, bitrates and sample rates"><Technical file={file} /></Disclosure></div></>}
      </section>
      <Actions files={good} chosen={chosen.length} many={many} />
    </div>
  </div>;
}

function Tracks({ file }: { file: MediaFile }) {
  const rows: [Stream["kind"], string][] = [["video", "Video"], ["audio", "Audio"], ["subtitle", "Subtitles"]];
  return <div className="mt-6 space-y-4">{rows.map(([k, name]) => { const list = of(file, k); return list.length ? <div key={k}>
    <h3 className="mb-1 font-semibold">{k === "video" ? name : `${name} (${list.length})`}</h3>
    <ul className="border-t border-line">{list.map((s) => <li key={s.id} className="flex h-9 items-center gap-3 border-b border-line"><span className="text-faint"><KindIcon kind={k} /></span>
      <span className="min-w-0 truncate">{k === "video" ? codec(s.codec) : s.title}</span>{k !== "video" && s.lang && s.lang !== "und" && !s.title.startsWith(LANGS[s.lang]!) && <span className="shrink-0 text-muted">{LANGS[s.lang]}</span>}
      <span className="ml-auto shrink-0 text-muted">{k === "video" ? resolution(s) : k === "audio" ? channels(s.channels) : s.image ? "Image" : "Text"}</span></li>)}</ul></div> : null; })}</div>;
}
function Technical({ file }: { file: MediaFile }) {
  return <div className="selectable overflow-x-auto"><table className="w-full text-left text-xs"><thead className="text-faint"><tr>{["Track", "Codec", "Bitrate", "Details"].map((h) => <th key={h} className="py-1.5 pr-4 font-normal">{h}</th>)}</tr></thead><tbody className="tabular-nums">
    {file.streams.map((s) => <tr key={s.id} className="border-t border-line"><td className="py-1.5 pr-4">{s.kind === "video" ? "Video" : s.title}</td><td className="pr-4">{codec(s.codec)}</td><td className="pr-4 whitespace-nowrap">{s.kbps ? `${s.kbps.toLocaleString("en")} kbps` : "Not reported"}</td>
      <td>{s.kind === "video" ? (s.fps ? `${s.fps} frames per second` : "") : s.kind === "audio" ? `${(s.sampleRate ?? 0) / 1000} kHz${s.bitDepth ? `, ${s.bitDepth}-bit` : ""}` : s.image ? "Picture-based" : "Text-based"}</td></tr>)}
    <tr className="border-t border-line"><td className="py-1.5 pr-4">Container</td><td colSpan={3}>{file.container.toUpperCase()}</td></tr></tbody></table></div>;
}

function Actions({ files, chosen, many }: { files: MediaFile[]; chosen: number; many: boolean }) {
  const ops = (Object.keys(OPS) as OpId[]).map((op) => ({ op, n: files.filter((f) => !unsuitable(op, f)).length })).filter((x) => x.n && !(many && x.op === "replace" && x.n > 1));
  const audio = files.length === 1 && !of(files[0]!, "video").length;
  const row = "flex w-full items-start gap-3 rounded-md px-2 py-2.5 text-left hover:bg-hover active:bg-pressed transition-colors";
  return <section aria-labelledby="actions" className="@min-[800px]:border-l @min-[800px]:border-line @min-[800px]:pl-6"><h2 id="actions" className="mb-1.5 text-lg font-semibold">What do you want to do?</h2>
    {!ops.length && <p className="text-muted">{chosen ? "Open a working video or audio file to see what you can do with it." : "Select at least one file."}</p>}
    <div className="-mx-2">{ops.map(({ op, n }) => { const o = OPS[op]; return <button key={op} type="button" onClick={() => openOp(op)} className={row}><o.icon size={18} strokeWidth={1.75} className="mt-px shrink-0 text-accent" aria-hidden /><span><span className="block font-semibold">{o.title}</span><span className="block text-xs text-muted">{many ? n === files.length ? `For all ${n} files` : `For ${n} of ${files.length} files` : o.text}</span></span></button>; })}
      {audio && <button type="button" className={row} onClick={() => { set({ replacement: files[0]! }); openOp("replace"); }}><OPS.replace.icon size={18} strokeWidth={1.75} className="mt-px shrink-0 text-accent" aria-hidden /><span><span className="block font-semibold">Use with a video</span><span className="block text-xs text-muted">Put this audio on a video as its soundtrack.</span></span></button>}
    </div></section>;
}
