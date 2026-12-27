import { BookMarked, ChevronDown, ChevronUp, Download, FileInput, GripVertical, Image, ListTree, Plus, Tags, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, asError } from "../lib/api";
import { CONTAINERS, count, FORMATS, fileName, isVideo, lang, of, size, streamDetail, trackName } from "../lib/format";
import { useSound, type Source } from "../lib/sound";
import { attempt, read, receiver, set as put, toast, useStore } from "../lib/store";
import type { Chapter, Focus, Item, Lane, MediaFile, Operation, Request, Stream } from "../lib/types";
import { Button, Checkbox, cx, Disclosure, Field, IconButton, NumberBox, Select, Switch } from "../ui/kit";
import { KindIcon, Thumb, Verdict } from "../ui/media";
import { Transport, usePlayerKeys } from "../ui/player";
import { Bar, PanelTitle, Split, swap, TextBox, TimeBox, UndoButtons, useDraft, useHistory, useSort, type Tab } from "../ui/shell";
import { follow, Surface, useZoom, Wave, ZoomButtons } from "../ui/wave";
import { PLAIN } from "./Audio";
import { LangSelect, Picture } from "./Mix";
import { CommandPreview, Footer, QualityNote, Summary, useExport } from "./Operation";
import { itemOf } from "./Subtitles";

type Page = "tracks" | "details" | "chapters" | "export";
interface Row extends Item { id: number; on: boolean }
interface Work { rows: Row[]; tags: Record<string, string>; clear: boolean; chapters: Chapter[] | null; cover: string | null }
interface Draft { page: Page; at: number; container: string; info: Record<string, MediaFile> }
const PAGE: Partial<Record<Focus, Page>> = { details: "details", chapters: "chapters" };
let nextId = Date.now();
const moves = (s: Stream) => s.kind === "audio" || s.kind === "subtitle", named = (s: Stream) => moves(s) || s.kind === "video";

export function StreamManager({ file: f, files, focus }: { file: MediaFile; files: MediaFile[]; focus?: Focus }) {
  const key = `streams:${f.path}`, route = useStore((s) => s.route), video = isVideo(f);
  const [d, on] = useDraft<Draft>(key, () => ({ page: PAGE[focus!] ?? "tracks", at: 0, container: "", info: {} }));
  useEffect(() => { on({ page: PAGE[focus!] ?? (focus ? "tracks" : d.page) }); }, [route]);
  const h = useHistory<Work>("tracks:" + f.path, () => ({ rows: f.streams.map((s) => ({ ...itemOf(f, s.index), id: ++nextId, on: true })), tags: {}, clear: false, chapters: null, cover: null })), w = h.v;
  const fileOf = (r: Row) => (r.path ? d.info[r.path]! : f), streamOf = (r: Row) => fileOf(r).streams.find((s) => s.index === r.stream)!;
  const rows = w.rows.filter((r) => !r.path || d.info[r.path]), cur = rows.find((r) => r.id === d.at) ?? rows[0], set = (id: number, p: Partial<Row>) => h.put({ rows: w.rows.map((r) => (r.id === id ? { ...r, ...p } : p.isDefault && fileOf(r) && streamOf(r).kind === streamOf(w.rows.find((x) => x.id === id)!).kind ? { ...r, isDefault: false } : r)) }, id + Object.keys(p).join());
  const remember = (l: MediaFile[]) => on({ info: { ...d.info, ...Object.fromEntries(l.map((x) => [x.path, x])) } });
  /** Sound and subtitles of other files. Their pictures stay behind. */
  const take = (l: MediaFile[]) => {
    const good = l.filter((x) => x.state === "ready" && x.streams.some(moves)), bad = l.find((x) => !good.includes(x));
    if (bad) toast(`${bad.name}: ${bad.error?.message ?? "This file has no audio or subtitles."}`, "bad");
    if (!good.length) return;
    remember(good);
    const add = good.flatMap((x) => x.streams.filter(moves).map((s): Row => ({ ...itemOf(x, s.index, x.path), isDefault: false, id: ++nextId, on: true })));
    const last = w.rows.reduce((n, r, i) => (fileOf(r) && named(streamOf(r)) ? i + 1 : n), 0);
    h.put({ rows: [...w.rows.slice(0, last), ...add, ...w.rows.slice(last)] }); on({ page: "tracks", at: add[0]!.id });
  };
  receiver.take = take;
  useEffect(() => () => { receiver.take = undefined; void api.previewClose(); }, []);
  const add = async (kind: "audio" | "subtitle") => { const p = await attempt(api.pick(kind, true)); if (p?.length) take(await Promise.all(p.map(read))); };
  const swapFile = async (r: Row) => { const s = streamOf(r), p = (await attempt(api.pick(s.kind === "audio" ? "audio" : "subtitle")))?.[0]; if (!p) return; const x = await read(p), n = x.streams.find((y) => y.kind === s.kind); if (!n) return toast(x.error?.message ?? `This file has no ${s.kind === "audio" ? "audio" : "subtitles"}.`, "bad"); remember([x]); set(r.id, { path: x.path, stream: n.index, doc: null, convert: "", offsetMs: 0 }); };

  const live = rows.filter((r) => r.on), layout = { container: d.container, items: live.map(({ id: _, on: __, ...i }) => i), tags: w.tags, clear: w.clear, chapters: w.chapters, cover: w.cover };
  const x = useExport(key, [{ f, operation: { op: "streams", layout } as Operation }]), plan = x.first, lane = (r: Row) => plan?.lanes.find((l) => l.id === `i${live.indexOf(r)}`);
  const pages: Tab<Page>[] = [{ id: "tracks", name: "Tracks", icon: ListTree, changed: JSON.stringify(w.rows.map(({ id: _, ...r }) => r)) !== JSON.stringify(f.streams.map((s) => ({ ...itemOf(f, s.index), on: true }))) }, { id: "details", name: "Details", icon: Tags, changed: w.clear || !!w.cover || Object.keys(w.tags).length > 0 }, { id: "chapters", name: "Chapters", icon: BookMarked, changed: !!w.chapters }, { id: "export", name: "Save", icon: Upload }];
  const exporting = d.page === "export", bar = <Bar title={f.name} detail={`${f.containerLabel}, ${size(f.size)}`} tabs={pages} at={d.page} onTab={(page) => on({ page })}>{files.length > 1 && <Select className="max-w-60" label="File" value={f.path} onChange={(selected) => put({ selected })} options={files.map((y) => ({ value: y.path, label: y.name }))} />}<UndoButtons h={h} /></Bar>;
  const foot = <Footer wide op="streams" {...x} n={1} plan={plan} next={exporting ? undefined : { label: "Review and save", run: () => on({ page: "export" }) }} />;
  if (d.page === "chapters") return <div className="flex h-full flex-col">{bar}<Chapters f={f} list={w.chapters ?? f.chapterList} changed={!!w.chapters} on={(chapters, tag) => h.put({ chapters }, tag)} />{foot}</div>;
  return <div className="flex h-full flex-col">{bar}
    <Split label={pages.find((p) => p.id === d.page)!.name} main={<div className="@container gutter min-h-0 min-w-0 flex-1 p-4 pr-1.5"><div className="mx-auto max-w-[920px]">
      {d.page === "tracks" ? <><div className="mb-2 flex flex-wrap items-center gap-2"><p className="mr-auto text-muted">{count(live.length, "track")} kept of {rows.length}. Drag to change the order.</p><Button onClick={() => void add("audio")}><Plus size={15} aria-hidden />Add audio</Button><Button onClick={() => void add("subtitle")}><Plus size={15} aria-hidden />Add subtitles</Button></div>
        <Rows {...{ rows, cur, fileOf, streamOf, lane }} pick={(at) => on({ at })} on={(id, on) => set(id, { on })} move={(a, b) => h.put({ rows: swap(rows, a, b) })} />
        {plan?.blocked ? <p role="alert" className="mt-3 text-bad">{plan.blocked}</p> : plan && <QualityNote plan={plan} />}</>
        : d.page === "details" ? <Details f={f} w={w} on={(p, tag) => h.put(p, tag)} /> : <Summary plan={plan} problem={x.answers?.[0]?.error?.message} />}</div></div>}>
      {d.page === "tracks" ? cur ? <TrackPage key={cur.id} r={cur} f={fileOf(cur)} s={streamOf(cur)} lane={lane(cur)} on={(p) => set(cur.id, p)} swapFile={() => void swapFile(cur)} drop={cur.path ? () => h.put({ rows: w.rows.filter((r) => r.id !== cur.id) }) : undefined} /> : <p className="text-muted">Add a track first.</p>
        : d.page === "details" ? <Cover f={f} cover={w.cover} on={(cover) => h.put({ cover })} rows={rows} streamOf={streamOf} set={(id, on) => set(id, { on })} />
        : <><PanelTitle text="Save" /><Field label="File type" hint={d.container ? CONTAINERS[d.container]?.hint + "." : undefined}><Select label="File type" value={d.container} onChange={(container) => on({ container })} options={[{ value: "", label: `Same as now, ${f.containerLabel}` }, ...(video ? Object.entries(CONTAINERS).map(([value, c]) => ({ value, label: c.label, hint: c.hint })) : [{ value: "mka", label: "MKA", hint: "Holds any sound, chapters and covers" }])]} /></Field>
          {plan?.blocked && (plan.needs.audio || plan.needs.other) && video && <Button onClick={() => on({ container: "mkv" })}>Switch to MKV</Button>}
          <div className="space-y-3 border-t border-line pt-3">{x.save}</div><Disclosure title="Advanced" summary="Command preview">{plan && <CommandPreview text={plan.command} />}</Disclosure><Extract f={f} rows={live.filter((r) => !r.path)} streamOf={streamOf} folder={x.requests[0]?.folder ?? null} /></>}
    </Split>{foot}</div>;
}

function Rows({ rows, cur, fileOf, streamOf, lane, pick, on, move }: { rows: Row[]; cur?: Row; fileOf: (r: Row) => MediaFile; streamOf: (r: Row) => Stream; lane: (r: Row) => Lane | undefined; pick: (id: number) => void; on: (id: number, v: boolean) => void; move: (a: number, b: number) => void }) {
  const { list, grab, row } = useSort(rows.length, move), go = (a: number, b: number) => b >= 0 && b < rows.length && move(a, b);
  return <ol ref={list} aria-label="Tracks" className="border-t border-line">{rows.map((r, i) => { const s = streamOf(r), f = fileOf(r), l = r.on ? lane(r) : undefined, st = row(i), name = r.title.trim() || (named(s) && r.lang !== "und" && s.kind !== "video" ? lang(r.lang) : trackName(f, { ...s, title: null })); const out = r.on ? l?.outcome ?? "copy" : "remove"; return <li key={r.id} style={st.style} className={cx("flex items-center gap-2.5 py-2 pr-1", st.className, r.id === cur?.id && "bg-tint!")} data-track={r.id}>
    <span onPointerDown={grab(i)} data-tip="Drag to reorder" className="flex h-9 w-5 cursor-grab touch-none items-center justify-center text-faint active:cursor-grabbing"><GripVertical size={16} aria-hidden /></span><Checkbox label={`Keep ${name}`} checked={r.on} onChange={(v) => on(r.id, v)} />
    <button type="button" aria-pressed={r.id === cur?.id} onClick={() => pick(r.id)} className="min-w-0 flex-1 rounded-sm text-left"><span className="flex items-center gap-2"><span className="text-muted"><KindIcon kind={s.kind} size={15} /></span><span data-tip={name} className={cx("min-w-0 truncate", r.on ? "font-semibold" : "text-faint")}>{name}</span><span className="min-w-0 shrink-[99] truncate text-xs text-faint">{[r.title.trim() && r.lang !== "und" && !r.title.includes(lang(r.lang)) && lang(r.lang), streamDetail(s), r.offsetMs !== 0 && `${r.offsetMs > 0 ? "+" : "−"}${Math.abs(r.offsetMs)} ms`, r.path && `from ${f.name}`].filter(Boolean).join(", ")}</span>
      {s.kind !== "video" && [r.isDefault && "Default", r.forced && "Forced"].filter(Boolean).map((x) => <span key={x as string} className="shrink-0 rounded-sm border border-line-strong px-1 text-xs leading-4 text-muted">{x}</span>)}<Verdict outcome={out} word={l?.word} /></span>
      <span className="relative mt-1.5 block h-1.5" aria-hidden><span className={`lane lane-${out} h-1.5!`} style={{ left: `${(l?.from ?? 0) * 100}%`, right: `${(1 - (l?.to ?? 1)) * 100}%`, minWidth: 3 }} /></span>{l?.note && out === "blocked" && <span className="mt-1 block text-xs text-bad">{l.note}</span>}</button>
    <div className="flex"><IconButton label={`Move ${name} up`} off={i ? undefined : "Already first."} className="size-7!" onClick={() => go(i, i - 1)}><ChevronUp size={15} /></IconButton><IconButton label={`Move ${name} down`} off={i < rows.length - 1 ? undefined : "Already last."} className="size-7!" onClick={() => go(i, i + 1)}><ChevronDown size={15} /></IconButton></div></li>; })}</ol>;
}

function TrackPage({ r, f, s, lane, on, swapFile, drop }: { r: Row; f: MediaFile; s: Stream; lane?: Lane; on: (p: Partial<Row>) => void; swapFile: () => void; drop?: () => void }) {
  const kind = { video: "Video", audio: "Audio", subtitle: "Subtitles", cover: "Cover art", attachment: "Attached file", data: "Data" }[s.kind], e = useStore((x) => x.engine);
  const facts = [["Format", streamDetail(s) + (s.profile ? `, ${s.profile}` : "")], s.fps && ["Frame rate", `${+s.fps.toFixed(3)} per second`], s.sampleRate && ["Sample rate", `${s.sampleRate / 1000} kHz`], s.kbps && ["Bitrate", `${Math.round(s.kbps)} kbps`], s.start > 0.02 && ["Starts at", `${s.start.toFixed(2)} s`], s.kind === "subtitle" && ["Type", s.image ? "Pictures" : "Text"]].filter((x): x is [string, string] => !!x && !!x[1]);
  return <><div className="flex h-8 items-center"><h2 className="mr-auto text-lg font-semibold">{kind}</h2>{drop && <IconButton label="Remove this track" onClick={drop}><Trash2 size={16} /></IconButton>}</div>
    <dl className="selectable grid grid-cols-[96px_minmax(0,1fr)] gap-y-1 [&>dt]:text-muted"><dt>File</dt><dd className="truncate" data-tip={f.name}>{f.name}</dd>{facts.map(([a, b]) => <div key={a} className="contents"><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
    {lane?.note && <p className={cx("text-xs", lane.outcome === "blocked" ? "text-bad" : "text-muted")}>{lane.note}</p>}
    {named(s) && <div className="space-y-3 border-t border-line pt-3"><Field label="Language"><LangSelect value={r.lang} onChange={(v) => on({ lang: v })} /></Field><Field label="Track name"><TextBox label="Track name" value={r.title} onChange={(title) => on({ title })} placeholder="None" /></Field>
      {moves(s) && <><Field label="Plays first" help="The default track of its kind. Players start with it unless someone picks another."><Switch label="Default track" checked={r.isDefault} onChange={(isDefault) => on({ isDefault })} /></Field>{(s.kind === "subtitle" || r.forced) && <Field label="Forced" help="For lines everyone needs, such as signs and foreign speech."><Switch label="Forced track" checked={r.forced} onChange={(forced) => on({ forced })} /></Field>}
        <Field label="Move by" hint={r.offsetMs ? `Starts ${Math.abs(r.offsetMs / 1000)} s ${r.offsetMs > 0 ? "later" : "earlier"}.` : undefined} help="Fixes a track that is out of step with the picture."><NumberBox label="Milliseconds to move" value={r.offsetMs} min={-36e5} max={36e5} step={10} unit="ms" onChange={(v) => on({ offsetMs: Math.round(v) })} /></Field></>}
      {s.kind === "audio" && <Field label="Sound format"><Select label="Sound format" value={r.convert} onChange={(convert) => on({ convert })} options={[{ value: "", label: "Copy", hint: "No quality loss" }, ...Object.entries(FORMATS).filter(([k]) => !e || e.formats.includes(k)).map(([value, x]) => ({ value, label: x.label, hint: x.hint }))]} /></Field>}</div>}
    {moves(s) && <Button onClick={swapFile}><FileInput size={14} aria-hidden />Replace with a file</Button>}
    {s.kind === "attachment" && <p className="text-muted">Often a font that styled subtitles need. MKV is the only type that keeps it.</p>}
    {s.kind === "subtitle" && s.image && <p className="text-muted">These subtitles are pictures. They can be kept or saved, but not edited as text.</p>}</>;
}
/** Saves the kept tracks of the opened file as separate files. */
function Extract({ f, rows, streamOf, folder }: { f: MediaFile; rows: Row[]; streamOf: (r: Row) => Stream; folder: string | null }) {
  const [busy, setBusy] = useState(false), list = rows.filter((r) => streamOf(r).kind !== "data");
  const run = async () => { setBusy(true); const r = await attempt(api.start(list.map((r): Request => ({ source: f.path, folder, name: null, labelTrack: true, operation: { op: "track", stream: r.stream, format: "" } })))); setBusy(false); if (r) toast(`${count(r.ids.length, "file")} added to the queue.`, "info", { label: "View queue", run: () => put({ route: { name: "queue" } }) }); };
  return list.length ? <div className="space-y-2 border-t border-line pt-3"><p className="text-muted">Or save each kept track as a file of its own, exactly as it's stored.</p><Button off={busy && "Adding to the queue."} onClick={() => void run()}><Download size={14} aria-hidden />Save {count(list.length, "separate file")}</Button></div> : null;
}

const FIELDS: [string, string][] = [["title", "Title"], ["artist", "Artist"], ["album", "Album"], ["album_artist", "Album artist"], ["genre", "Genre"], ["date", "Year"], ["track", "Track number"], ["copyright", "Copyright"], ["comment", "Comment"]];
function Details({ f, w, on }: { f: MediaFile; w: Work; on: (p: Partial<Work>, tag?: string) => void }) {
  const known = FIELDS.map((x) => x[0]), others = Object.keys(f.tags).filter((k) => !known.includes(k)), change = (k: string, v: string) => { const tags = { ...w.tags }; if (v === (w.clear ? "" : (f.tags[k] ?? ""))) delete tags[k]; else tags[k] = v; on({ tags }, "tag" + k); }, value = (k: string) => w.tags[k] ?? (w.clear ? "" : (f.tags[k] ?? ""));
  return <div><div className="flex items-center"><h2 className="mr-auto text-lg font-semibold">Details</h2>{Object.keys(w.tags).length > 0 && <Button kind="quiet" onClick={() => on({ tags: {} })}>Undo changes</Button>}</div>
    <div className="mt-3 grid gap-x-6 gap-y-3 @min-[760px]:grid-cols-2">{FIELDS.map(([k, name]) => <Field key={k} label={name}><TextBox label={name} value={value(k)} onChange={(v) => change(k, v)} /></Field>)}</div>
    {others.length > 0 && !w.clear && <section className="mt-6"><h3 className="font-semibold">Other stored details</h3><ul className="mt-1 border-t border-line">{others.map((k) => { const gone = w.tags[k] === ""; return <li key={k} className="flex min-h-9 items-center gap-3 border-b border-line py-1"><span className="w-32 shrink-0 truncate text-muted" data-tip={k}>{k.replace(/_/g, " ")}</span><span className={cx("selectable min-w-0 flex-1 truncate", gone && "text-faint line-through")}>{f.tags[k]}</span><Button kind="quiet" className="h-7!" onClick={() => change(k, gone ? f.tags[k]! : "")}>{gone ? "Keep" : "Remove"}</Button></li>; })}</ul></section>}
    <div className="mt-6 border-t border-line pt-4"><Checkbox checked={w.clear} onChange={(clear) => on({ clear, tags: clear ? {} : w.tags })}><span>Remove every stored detail</span></Checkbox><p className="mt-1 ml-6.5 max-w-prose text-xs text-muted">Clears the fields this tool can see, then writes only what you type above. Subtitles, attached files, track names and the picture itself can still hold personal information, so check them too before sharing.</p></div></div>;
}
function Cover({ f, cover, on, rows, streamOf, set }: { f: MediaFile; cover: string | null; on: (p: string | null) => void; rows: Row[]; streamOf: (r: Row) => Stream; set: (id: number, on: boolean) => void }) {
  const own = rows.filter((r) => !r.path && streamOf(r).kind === "cover"), kept = own.some((r) => r.on), browse = async () => { const p = (await attempt(api.pick("picture")))?.[0]; if (p) on(p); };
  return <><PanelTitle text="Cover" />{cover ? <p className="flex items-center gap-2"><Image size={16} className="text-accent" aria-hidden /><span className="min-w-0 truncate">{fileName(cover)}</span></p> : own.length ? <><Thumb file={f} className={cx("w-40", !kept && "opacity-30")} /><p className="text-muted">{kept ? "The file has a cover." : "The cover will be left out."}</p></> : <p className="text-muted">This file has no cover.</p>}
    <div className="flex flex-wrap gap-2"><Button onClick={() => void browse()}>{own.length || cover ? "Choose another" : "Choose a picture"}</Button>{cover ? <Button kind="quiet" onClick={() => on(null)}>Undo</Button> : own.length > 0 && <Button kind="quiet" onClick={() => own.forEach((r) => set(r.id, !kept))}>{kept ? "Remove cover" : "Keep cover"}</Button>}</div><p className="text-xs text-muted">JPEG or PNG. Music players and file lists show it.</p></>;
}

function Chapters({ f, list, changed, on }: { f: MediaFile; list: Chapter[]; changed: boolean; on: (l: Chapter[] | null, tag?: string) => void }) {
  const length = f.duration ?? 0, sound = of(f, "audio").find((s) => s.isDefault) ?? of(f, "audio")[0], [at, setAt] = useState(0), sorted = (l: Chapter[]) => [...l].sort((a, b) => a.start - b.start).map((c) => ({ ...c, end: 0 }));
  const src = useMemo((): Source => ({ key: f.path, total: length, render: (out, len, ahead) => (sound ? api.listen({ kind: "edit", path: f.path, track: sound.index, fx: PLAIN, mask: [], ranges: [{ start: out, end: out + len }], at: out, total: length, whole: [] }, ahead) : Promise.resolve(new ArrayBuffer(Math.round(len * 48000) * 4))), show: (t) => t, find: (t) => t }), [f.path]);
  const deck = useSound(length, src), z = useZoom(Math.max(length, 0.1), deck), change = (i: number, p: Partial<Chapter>, tag?: string) => on(p.start === undefined ? list.map((c, j) => (j === i ? { ...c, ...p } : c)) : sorted(list.map((c, j) => (j === i ? { ...c, ...p } : c))), tag);
  const add = () => { const t = deck.clock.t; if (list.some((c) => Math.abs(c.start - t) < 0.05)) return toast("There's already a chapter here."); const l = sorted([...list, { start: t, end: 0, title: `Chapter ${list.length + 1}` }]); on(l); setAt(l.findIndex((c) => c.start === t)); };
  const load = async () => { const p = (await attempt(api.pick("chapters")))?.[0]; if (!p) return; try { on(await api.chapters(p)); } catch (e) { toast(asError(e).message, "bad"); } };
  const save = async () => { const r = await attempt(api.start([{ source: f.path, folder: null, name: null, labelTrack: false, operation: { op: "text", doc: null, chapters: list.map((c, i) => ({ ...c, end: list[i + 1]?.start ?? length })), format: "txt" } }])); if (r) toast("Chapter list saved next to the file.", "ok"); };
  usePlayerKeys(deck, (k) => { if (k !== "n") return false; add(); return true; });
  return <Split label="Chapters" main={<div className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-4">{isVideo(f) && <Picture file={f} deck={deck} />}
    <Transport player={deck} frames={false}><Button kind="quiet" title="Add a chapter at the playhead (N)" onClick={add}><Plus size={14} aria-hidden />Add chapter</Button><ZoomButtons z={z} /></Transport>
    <Surface deck={deck} zoom={z} wheel className="shrink-0"><div data-lane data-span={z.span} className="relative h-20 touch-none overflow-hidden rounded-md bg-well" onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(), to = (x: number) => z.from + ((x - r.left) / r.width) * z.span; if (deck.playing) deck.pause(); deck.seek(to(e.clientX)); follow(e, (m) => deck.seek(to(m.clientX))); }}>
      {sound && <Wave path={f.path} track={sound.index} length={length} from={z.from} to={z.to} quiet className="pointer-events-none absolute! inset-0" />}
      {list.map((c, i) => <div key={i} className={cx("pointer-events-none absolute inset-y-0 border-l-2", i === at ? "border-accent" : "border-fg/50")} style={{ left: z.pct(c.start) }}>{list.length < 40 && <span className="absolute top-1 left-1 max-w-40 truncate rounded-sm bg-raised px-1 text-xs ring-1 ring-line-strong">{c.title || i + 1}</span>}</div>)}</div></Surface>
    <p className="text-muted">{list.length ? "Choose Add chapter to start a new one at the playhead." : "This file has no chapters yet. Play or click to where one should begin, then choose Add chapter."}</p></div>}>
    <PanelTitle text={count(list.length, "chapter")} reset={() => on(null)} off={!changed} />
    {list.length > 0 && <ol aria-label="Chapters" className="space-y-1">{list.map((c, i) => <li key={i} onPointerDown={() => setAt(i)} onFocus={() => setAt(i)} className={cx("rounded-md p-2", i === at ? "bg-tint" : "hover:bg-hover")}><div className="flex items-center gap-2"><TimeBox className="w-28" label={`Start of chapter ${i + 1}`} value={c.start} onChange={(start) => { change(i, { start: Math.min(start, length) }); deck.seek(start); }} /><Button kind="quiet" className="px-2!" onClick={() => deck.seek(c.start)}>Go to</Button><IconButton label={`Remove chapter ${i + 1}`} className="ml-auto" onClick={() => on(list.filter((_, j) => j !== i))}><Trash2 size={15} /></IconButton></div><TextBox className="mt-1.5 w-full" label={`Name of chapter ${i + 1}`} value={c.title} onChange={(title) => change(i, { title }, "title" + i)} placeholder="Name" /></li>)}</ol>}
    <Action><Button onClick={() => void load()}>Import</Button><Button off={!list.length && "There are no chapters to export."} onClick={() => void save()}>Export</Button>{list.length > 0 && <Button kind="quiet" onClick={() => on([])}>Remove all</Button>}</Action><p className="text-xs text-muted">Reads lines such as 1:02:03 Opening, and chapter files from OGM and FFmpeg tools. MKV, MP4, MOV, WebM, M4A, MP3 and Opus files can hold chapters.</p></Split>;
}
const Action = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap gap-2 border-t border-line pt-3">{children}</div>;
