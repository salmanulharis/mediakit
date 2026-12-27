import { ArrowDown, ArrowUp, Clock3, ScanText, Copy, Merge as MergeIcon, Plus, SplitSquareHorizontal, TextCursorInput, Trash2, TriangleAlert, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, asError } from "../lib/api";
import { clock, CONTAINERS, count, isText, isVideo, lang, langCode, of, streamDetail, time, trackName } from "../lib/format";
import { useSound, type Source } from "../lib/sound";
import { attempt, openOp, openPaths, set, toast, useStore } from "../lib/store";
import type { Cue, Focus, Item, MediaFile, Operation, SubDoc } from "../lib/types";
import { Button, cx, Disclosure, Field, IconButton, NumberBox, Progress, Segmented, Select, Switch } from "../ui/kit";
import { Stage, Transport, useClock, usePlayer, usePlayerKeys, type Deck } from "../ui/player";
import { Bar, PanelTitle, Split, TextBox, TimeBox, UndoButtons, useDraft, useHistory, type History, type Tab } from "../ui/shell";
import { follow, Grip, Surface, useWidth, useZoom, Wave, ZoomButtons, type Zoom } from "../ui/wave";
import { LangSelect } from "./Mix";
import { Fate, Outcome } from "./Export";
import { CommandPreview, Footer, useExport } from "./Operation";

type Page = "edit" | "sync" | "export";
interface Draft { page: Page; stream: number | null; sel: number[]; save: "file" | "video"; format: string; container: string; lang: string; title: string; isDefault: boolean; forced: boolean; replace: boolean; video?: string }
interface Work { doc: SubDoc }
const EMPTY: SubDoc = { format: "srt", header: "", footer: "", cues: [], notes: [] }, NEW = -1;
const PAGE: Partial<Record<Focus, Page>> = { edit: "edit", sync: "sync" };
const isAss = (f: string) => f === "ass" || f === "ssa";
/** The words without their formatting codes. */
export const words = (t: string) => t.replace(/<[^>]*>|\{[^}]*\}/g, "").replace(/\\[Nn]/g, "\n").replace(/\\h/g, " ");
export const itemOf = (f: MediaFile, index: number, path: string | null = null): Item => { const s = f.streams.find((x) => x.index === index)!; return { path, stream: index, doc: null, convert: "", kbps: 0, lang: langCode(s.lang), title: s.title ?? "", isDefault: s.isDefault, forced: s.forced, offsetMs: 0 }; };

export function Subtitles({ file: f, files, focus }: { file: MediaFile; files: MediaFile[]; focus?: Focus }) {
  const text = isText(f), all = useStore((s) => s.files), tracks = text ? [] : of(f, "subtitle").filter((s) => !s.image), route = useStore((s) => s.route);
  const [d, on] = useDraft<Draft>("subs:" + f.path, () => ({ page: PAGE[focus!] ?? "edit", stream: text ? null : (tracks[0]?.index ?? NEW), sel: [], save: text ? "file" : "video", format: "", container: "", lang: langCode(tracks[0]?.lang), title: tracks[0]?.title ?? "", isDefault: tracks[0]?.isDefault ?? false, forced: tracks[0]?.forced ?? false, replace: true }));
  useEffect(() => { if (focus && PAGE[focus]) on({ page: PAGE[focus] }); }, [route]);
  useEffect(() => () => void api.previewClose(), []);
  const key = `subdoc:${d.stream ?? ""}|${f.path}`, known = useStore((s) => s.drafts[key]) as { now: Work } | undefined, [got, setGot] = useState<{ key: string; doc?: SubDoc; error?: string }>();
  useEffect(() => {
    if (known || d.stream === NEW) return;
    let live = true;
    void api.subtitles(f.path, d.stream).then((doc) => live && setGot({ key, doc }), (e) => live && setGot({ key, error: asError(e).message }));
    return () => { live = false; };
  }, [key]);
  const videos = all.filter((x) => x.state === "ready" && isVideo(x)), video = text ? (videos.find((x) => x.path === d.video) ?? videos[0]) : f, doc = known?.now.doc ?? (d.stream === NEW ? EMPTY : got?.key === key ? got.doc : undefined);
  const source = <>{files.length > 1 && <Select className="max-w-36 @min-[900px]:max-w-60" label="File" value={f.path} onChange={(selected) => set({ selected })} options={files.map((x) => ({ value: x.path, label: x.name }))} />}
    {!text && <Select className="max-w-36 @min-[900px]:max-w-60" label="Subtitle track" value={String(d.stream)} onChange={(v) => { const s = tracks.find((x) => x.index === +v); on({ stream: +v, sel: [], lang: langCode(s?.lang), title: s?.title ?? "", isDefault: s?.isDefault ?? false, forced: s?.forced ?? false }); }} options={[...tracks.map((s) => ({ value: String(s.index), label: trackName(f, s), hint: streamDetail(s) })), { value: String(NEW), label: "New, empty track" }]} />}
    {text && videos.length > 1 && <Select className="max-w-36 @min-[900px]:max-w-60" label="Video to watch" value={video!.path} onChange={(v) => on({ video: v })} options={videos.map((x) => ({ value: x.path, label: x.name }))} />}</>;
  if (!doc) return <div className="p-8">{got?.key === key && got.error ? <div role="alert" className="max-w-xl"><h1 className="text-lg font-semibold">These subtitles can't be opened</h1><p className="mt-1 text-muted">{got.error}</p><div className="mt-4 flex max-w-xs gap-2">{source}</div></div> : <div role="status" className="max-w-md"><p className="mb-2">Reading the subtitles</p><Progress value={null} label="Reading the subtitles" /></div>}</div>;
  const p = { f, video, d, on, doc, hkey: key, source };
  return video ? <Watched key={key + video.path} {...p} video={video} /> : <Alone key={key} {...p} />;
}
interface EditorProps { f: MediaFile; d: Draft; on: (p: Partial<Draft>) => void; doc: SubDoc; hkey: string; source: ReactNode }

function Watched({ video, ...p }: EditorProps & { video: MediaFile }) {
  const player = usePlayer(video, 1), h = useHistory<Work>(p.hkey, () => ({ doc: p.doc }));
  return <Editor {...p} video={video} deck={player} h={h} picture={<Stage player={player} edit={{ crop: null, rotate: 0, flipH: false, flipV: false, resize: null }}><Overlay deck={player} cues={h.v.doc.cues} /></Stage>} />;
}
/** Without a video the playhead still moves, in silence. */
function Alone(p: EditorProps) {
  const h = useHistory<Work>(p.hkey, () => ({ doc: p.doc })), length = Math.max(10, ...h.v.doc.cues.map((c) => c.end)) + 5;
  const src = useMemo((): Source => ({ key: "", total: length, render: (_, len) => Promise.resolve(new ArrayBuffer(Math.round(len * 48000) * 4)), show: (t) => t, find: (t) => t }), [length]);
  return <Editor {...p} deck={useSound(length, src)} h={h} />;
}
/** The words at the playhead. A close likeness; Burn in shows the exact picture. */
function Overlay({ deck, cues }: { deck: Deck; cues: Cue[] }) {
  const t = useClock(deck.clock), now = cues.filter((c) => t >= c.start && t < c.end).slice(0, 4);
  return <div className="pointer-events-none absolute inset-x-4 bottom-[6%] text-center" aria-live="off" data-overlay>{now.map((c, i) => <p key={i} className="text-[clamp(14px,3.2cqw,26px)] leading-snug font-semibold whitespace-pre-line text-white [paint-order:stroke_fill] [text-shadow:0_0_3px_#000,0_1px_2px_#000]" style={{ WebkitTextStroke: "3px rgb(0 0 0 / .85)", fontStyle: /^(<i>|\{\\i1\})/.test(c.text) ? "italic" : undefined }}>{words(c.text)}</p>)}</div>;
}

/** What a viewer or a player would stumble over. */
function problem(c: Cue, prev?: Cue): string | undefined {
  if (!(c.end > c.start)) return "Ends before it starts";
  if (!words(c.text).trim()) return "Has no text";
  if (prev && c.start < prev.end - 0.0005) return "Overlaps the one before";
  if (c.end - c.start < 0.3) return "Shown for a very short time";
  if ([...words(c.text)].length / (c.end - c.start) > 30) return "Hard to read in this time";
}

function Editor({ f, video, d, on, deck, h, picture, source }: EditorProps & { video?: MediaFile; deck: Deck; h: History<Work>; picture?: ReactNode }) {
  const { doc } = h.v, cues = doc.cues, sel = d.sel.filter((i) => i < cues.length), z = useZoom(Math.max(deck.length, 1), deck), audio = video && (of(video, "audio").find((s) => s.isDefault) ?? of(video, "audio")[0]);
  const issues = useMemo(() => cues.map((c, i) => problem(c, cues[i - 1])), [cues]), bad = issues.flatMap((x, i) => (x ? [i] : []));
  /** Keeps the list in time order and the same lines selected. */
  const put = (list: Cue[], chosen?: Cue[], tag?: string) => { const l = list.map((c, i) => ({ c, i })).sort((a, b) => a.c.start - b.c.start || a.i - b.i).map((x) => x.c); h.put({ doc: { ...doc, cues: l } }, tag); if (chosen) on({ sel: chosen.map((c) => l.indexOf(c)).filter((i) => i >= 0).sort((a, b) => a - b) }); };
  const change = (i: number, p: Partial<Cue>, tag?: string) => { const n = { ...cues[i]!, ...p }; put(cues.map((c, j) => (j === i ? n : c)), [n], tag ?? i + Object.keys(p).join()); };
  const select = (i: number, how?: "add" | "to") => { const a = sel[0] ?? i; on({ sel: how === "to" ? Array.from({ length: Math.abs(i - a) + 1 }, (_, k) => Math.min(a, i) + k) : how === "add" ? (sel.includes(i) ? sel.filter((x) => x !== i) : [...sel, i].sort((x, y) => x - y)) : [i] }); if (!how) deck.seek(cues[i]!.start + 0.001); };
  const style = (near?: Cue): Pick<Cue, "extra" | "name"> => ({ extra: near?.extra ?? "", name: "" });
  const add = () => { const at = deck.clock.t, next = cues.find((c) => c.start > at), n: Cue = { start: at, end: Math.max(at + 0.5, Math.min(at + 2, next?.start ?? Infinity)), text: "", ...style(cues[sel[0]!] ?? cues[0]) }; put([...cues, n], [n]); setTimeout(() => document.querySelector<HTMLTextAreaElement>("textarea[data-text]")?.focus(), 30); };
  const drop = () => { if (!sel.length) return; const n = cues.filter((_, i) => !sel.includes(i)); h.put({ doc: { ...doc, cues: n } }); on({ sel: n.length ? [Math.min(sel[0]!, n.length - 1)] : [] }); };
  const copy = () => { const c = cues[sel[0]!]!, n = { ...c, start: c.end + 0.05, end: c.end * 2 - c.start + 0.05 }; put([...cues, n], [n]); };
  const split = () => {
    const c = cues[sel[0]!]!, box = document.querySelector<HTMLTextAreaElement>("textarea[data-text]"), t = deck.clock.t, raw = c.text, caret = box && box.selectionStart > 0 && box.selectionStart < raw.length ? box.selectionStart : -1;
    // At the text cursor, else between lines, else near the middle.
    const mid = raw.length / 2, spaces = [...raw.matchAll(/\s+/g)].map((m) => m.index).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid)), cut = caret > 0 ? caret : raw.includes("\n") ? raw.indexOf("\n") : (spaces[0] ?? raw.length);
    const at = t > c.start + 0.1 && t < c.end - 0.1 ? t : c.start + (c.end - c.start) * Math.min(0.9, Math.max(0.1, cut / Math.max(1, raw.length))), a = { ...c, end: at, text: raw.slice(0, cut).trim() }, b = { ...c, start: at, text: raw.slice(cut).trim(), name: "" };
    put([...cues.filter((x) => x !== c), a, b], [a]);
  };
  const join = () => { const list = sel.length > 1 ? sel : [sel[0]!, sel[0]! + 1], l = list.map((i) => cues[i]!), n = { ...l[0]!, end: Math.max(...l.map((c) => c.end)), text: l.map((c) => c.text.trim()).filter(Boolean).join("\n") }; put(cues.flatMap((c) => (c === l[0] ? [n] : l.includes(c) ? [] : [c])), [n]); };
  const jump = (i: number) => { select(i); z.zoomed && z.show(cues[i]!.start - 2, cues[i]!.end + 2); };
  usePlayerKeys(deck, (k) => { if (k === "n") add(); else if (k === "delete" && sel.length) drop(); else if (k === "arrowdown" && cues.length) jump(Math.min(cues.length - 1, (sel[sel.length - 1] ?? -1) + 1)); else if (k === "arrowup" && cues.length) jump(Math.max(0, (sel[0] ?? 1) - 1)); else return false; return true; });

  /* Saving */
  const own = !isText(f), into = d.save === "video" && !!video, format = d.format || (isAss(doc.format) || doc.format === "vtt" ? doc.format : "srt"), old = own && d.stream !== NEW ? d.stream : null;
  const operation = (): Operation => {
    if (!into) return { op: "text", doc, chapters: [], format };
    const mine: Item = { path: own ? null : f.path, stream: own ? (old ?? video!.streams[0]!.index) : of(f, "subtitle")[0]!.index, doc, convert: "", kbps: 0, lang: d.lang, title: d.title, isDefault: d.isDefault, forced: d.forced, offsetMs: 0 };
    const items = video!.streams.map((s) => { const i = itemOf(video!, s.index); return s.kind === "subtitle" && d.isDefault ? { ...i, isDefault: false } : i; }), at = d.replace && old !== null ? items.findIndex((i) => i.stream === old) : -1;
    const last = items.reduce((n, _, k) => (["video", "audio", "subtitle"].includes(video!.streams[k]!.kind) ? k + 1 : n), 0);
    return { op: "streams", layout: { container: d.container, items: at >= 0 ? items.map((i, k) => (k === at ? mine : i)) : [...items.slice(0, last), mine, ...items.slice(last)], tags: {}, clear: false, chapters: null, cover: null } };
  };
  const exporting = d.page === "export", save = { f: into ? video! : f, operation: exporting ? operation() : ({ op: "text", doc: cues.length ? doc : EMPTY, chapters: [], format } as Operation) }, x = useExport("subs:" + f.path + (into ? "|video" : ""), [save]);
  const pages: Tab<Page>[] = [{ id: "edit", name: "Edit", icon: TextCursorInput, changed: !!h.undo }, { id: "sync", name: "Synchronize", icon: Clock3 }, { id: "export", name: "Save", icon: Upload }];
  return <div className="flex h-full flex-col">
    <Bar title={f.name} detail={`${count(cues.length, "line")}${bad.length ? `, ${count(bad.length, "problem")}` : ""}`} tabs={pages} at={d.page} onTab={(page) => on({ page })}>{source}<UndoButtons h={h} /></Bar>
    <Split label={pages.find((p) => p.id === d.page)!.name} main={<div className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto p-4">
      {picture && <div className="@container flex min-h-36 flex-[3] flex-col">{picture}</div>}
      {!picture && !exporting && <p className="flex items-center gap-2 text-muted">Open the video to see and hear it while you work.<Button kind="quiet" onClick={() => void attempt(api.pick("media")).then((p) => { if (p?.length) void openPaths(p); })}>Choose video</Button></p>}
      <Transport player={deck}><Button kind="quiet" title="Add a line at the playhead (N)" onClick={add}><Plus size={14} aria-hidden />Add line</Button><IconButton label="Zoom to the line" tip="Zoom to the chosen line, or double-click it" off={sel.length ? undefined : "Choose a line first."} onClick={() => { const c = sel.map((i) => cues[i]!).filter(Boolean); if (c.length) closer(z, Math.min(...c.map((x) => x.start)), Math.max(...c.map((x) => x.end))); }}><ScanText size={16} /></IconButton><ZoomButtons z={z} /></Transport>
      <Surface deck={deck} zoom={z} wheel className="shrink-0"><Blocks {...{ z, deck, cues, sel, issues, select, change }} wave={audio && video ? <Wave path={video.path} track={audio.index} length={video.duration ?? 0} from={z.from} to={z.to} quiet className="pointer-events-none absolute! inset-0 opacity-60" /> : undefined} /></Surface>
      <List {...{ cues, sel, issues, select }} />{exporting && <Outcome plan={x.first} files={[into ? video! : f]} family="" />}
    </div>}>
      {d.page === "edit" ? <EditPage {...{ cues, doc, sel, issues, bad, change, add, drop, copy, split, join, jump, deck }} put={(l, c, t) => put(l, c, t)} /> : d.page === "sync" ? <SyncPage {...{ cues, sel, deck, put }} />
        : <SavePage {...{ d, on, doc, video, own, old, into, format, x }} />}
    </Split>
    <Footer wide op="text" {...x} n={1} plan={x.first} next={exporting ? undefined : { label: "Save options", run: () => { if (deck.playing) deck.pause(); on({ page: "export" }); } }} /></div>;
}

/** Shows a line with a little of what comes before and after it. */
const closer = (z: Zoom, a: number, b: number) => { const room = Math.max(1.5, (b - a) * 0.75); z.show(a - room, b + room); };
/** Narrower than this, in pixels, a block can't show its words. */
const READABLE = 64;
function Blocks({ z, deck, cues, sel, issues, select, change, wave }: { z: Zoom; deck: Deck; cues: Cue[]; sel: number[]; issues: (string | undefined)[]; select: (i: number, how?: "add" | "to") => void; change: (i: number, p: Partial<Cue>, tag?: string) => void; wave?: ReactNode }) {
  const seen = cues.flatMap((c, i) => (c.end > z.from && c.start < z.to ? [i] : [])), few = seen.length < 400, [box, wide] = useWidth<HTMLDivElement>();
  return <div ref={box} data-lane data-span={z.span} className="relative h-20 touch-none overflow-hidden rounded-md bg-well" onPointerDown={(e) => { if (e.button) return; const r = e.currentTarget.getBoundingClientRect(), at = (x: number) => z.from + ((x - r.left) / r.width) * z.span; if (deck.playing) deck.pause(); deck.seek(at(e.clientX)); follow(e, (m) => deck.seek(at(m.clientX))); }}>{wave}
    {seen.slice(0, 1500).map((i) => { const c = cues[i]!, on = sel.includes(i), len = Math.max(0.02, c.end - c.start), px = (len / z.span) * wide, tight = px < READABLE, x = ((c.start - z.from) / z.span) * wide; return <div key={i} data-cue={i} data-tip={tight ? `${clock(c.start)} to ${clock(c.end)}\n${words(c.text)}` : undefined} onDoubleClick={(e) => { e.stopPropagation(); closer(z, c.start, c.end); }} className={cx("absolute inset-y-2 rounded-sm border", on ? "z-10 border-accent bg-tint" : issues[i] ? "border-warn bg-warn-tint" : "border-line-strong bg-raised")} style={{ left: z.pct(c.start), width: z.wide(len) }}
      onPointerDown={(e) => { if (e.button) return; e.stopPropagation(); if (deck.playing) deck.pause(); if (e.ctrlKey || e.shiftKey) { select(i, e.shiftKey ? "to" : "add"); return; } const x0 = e.clientX, w = e.currentTarget.parentElement!.getBoundingClientRect().width, tag = "drag" + e.timeStamp; let moved = false; if (!on) select(i); if (few) follow(e, (m) => { if (!moved && Math.abs(m.clientX - x0) < 4) return; moved = true; const t = Math.max(0, c.start + ((m.clientX - x0) / w) * z.span); change(i, { start: t, end: t + len }, tag); }); }}>
      {tight && on && sel.length === 1 && wide > 0 && <span data-label className={cx("pointer-events-none absolute top-1/2 z-20 line-clamp-2 w-max max-w-56 -translate-y-1/2 rounded-sm border border-accent bg-raised px-1.5 py-0.5 text-xs whitespace-pre-line", x > wide / 2 ? "right-full mr-2" : "left-full ml-2")}>{words(c.text) || "Empty"}</span>}
      {few && px >= 20 && <span className={cx("block h-full overflow-hidden pt-0.5 text-xs whitespace-pre-line", on && sel.length === 1 ? "px-3" : "px-1")}>{words(c.text)}</span>}
      {on && sel.length === 1 && <><Grip side="start" at={c.start} max={z.length} label="Start of the line" onMove={(t) => change(i, { start: Math.min(c.end - 0.05, Math.max(0, t)) })} /><Grip side="end" at={c.end} max={z.length} label="End of the line" onMove={(t) => change(i, { end: Math.max(c.start + 0.05, t) })} /></>}</div>; })}</div>;
}

const ROW = 42;
/** Draws only the lines in view, so thousands of them scroll smoothly. */
function List({ cues, sel, issues, select }: { cues: Cue[]; sel: number[]; issues: (string | undefined)[]; select: (i: number, how?: "add" | "to") => void }) {
  const box = useRef<HTMLDivElement>(null), [top, setTop] = useState(0), [height, setHeight] = useState(300), first = Math.max(0, Math.floor(top / ROW) - 4), last = Math.min(cues.length, Math.ceil((top + height) / ROW) + 4);
  useEffect(() => { const el = box.current!, o = new ResizeObserver(() => setHeight(el.clientHeight)); o.observe(el); return () => o.disconnect(); }, []);
  useEffect(() => { const el = box.current!, i = sel[0]; if (i === undefined || sel.length > 1) return; const y = i * ROW; if (y < el.scrollTop || y + ROW > el.scrollTop + el.clientHeight) el.scrollTop = y - el.clientHeight / 3; }, [sel[0], sel.length]);
  return <div className="@container flex min-h-32 flex-[2] flex-col overflow-hidden rounded-md border border-line">{cues.length > 0 && <div className="flex h-7 shrink-0 items-center gap-3 border-b border-line bg-well px-3 text-xs text-muted" aria-hidden><span className="w-8 text-right">No.</span><span className="w-20">Start<span className="@min-[620px]:hidden">, end</span></span><span className="hidden w-20 @min-[620px]:block">End</span><span>Text</span></div>}<div ref={box} onScroll={(e) => setTop(e.currentTarget.scrollTop)} className="gutter min-h-0 flex-1">{!cues.length ? <p className="p-6 text-center text-muted">No lines yet. Move the playhead and choose Add line.</p> : <ol aria-label="Subtitle lines" className="relative" style={{ height: cues.length * ROW }}>{cues.slice(first, last).map((c, k) => { const i = first + k; return <li key={i} aria-setsize={cues.length} aria-posinset={i + 1} className="absolute inset-x-0" style={{ top: i * ROW, height: ROW }}><button type="button" aria-pressed={sel.includes(i)} onClick={(e) => select(i, e.shiftKey ? "to" : e.ctrlKey ? "add" : undefined)} className={cx("flex h-full w-full items-center gap-3 border-b border-line px-3 text-left outline-offset-[-2px]!", sel.includes(i) ? "bg-tint shadow-[inset_3px_0_var(--accent)]" : "hover:bg-hover")}>
    <span className={cx("w-8 shrink-0 text-right tabular-nums", sel.includes(i) ? "font-semibold text-accent" : "text-faint")}>{i + 1}</span><span className="flex w-20 shrink-0 flex-col text-xs leading-[17px] text-muted tabular-nums @min-[620px]:w-[172px] @min-[620px]:flex-row @min-[620px]:gap-3"><span className="@min-[620px]:w-20">{clock(c.start)}</span><span>{clock(c.end)}</span></span><span className="line-clamp-2 min-w-0 flex-1 leading-[19px] whitespace-pre-line">{words(c.text) || <span className="text-faint">Empty</span>}</span>{issues[i] && <TriangleAlert size={15} className="shrink-0 text-warn" aria-label={issues[i]} data-tip={issues[i]} />}</button></li>; })}</ol>}</div></div>;
}

type Put = (list: Cue[], chosen?: Cue[], tag?: string) => void;
function EditPage({ cues, doc, sel, issues, bad, change, add, drop, copy, split, join, jump, put, deck }: { cues: Cue[]; doc: SubDoc; sel: number[]; issues: (string | undefined)[]; bad: number[]; change: (i: number, p: Partial<Cue>, tag?: string) => void; add: () => void; drop: () => void; copy: () => void; split: () => void; join: () => void; jump: (i: number) => void; put: Put; deck: Deck }) {
  const i = sel[0], c = i === undefined ? undefined : cues[i], one = sel.length === 1, [find, setFind] = useState(""), [swapTo, setSwap] = useState(""), [exact, setExact] = useState(false);
  const re = find ? new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), exact ? "gu" : "giu") : undefined, hits = re ? cues.flatMap((x, k) => (x.text.search(re) >= 0 ? [k] : [])) : [], next = (list: number[]) => list.find((k) => k > (i ?? -1)) ?? list[0];
  const overlaps = issues.filter((x) => x?.startsWith("Overlaps")).length;
  return <>{sel.length > 1 ? <><PanelTitle text={`${sel.length} lines selected`} /><div className="flex flex-wrap gap-2"><Button onClick={join}><MergeIcon size={14} aria-hidden />Merge into one</Button><Button onClick={drop}><Trash2 size={14} aria-hidden />Delete</Button></div></>
    : !c ? <><PanelTitle text="Edit" /><p className="text-muted">{cues.length ? "Choose a line to change its words or times." : "Move the playhead to where someone speaks, then add the first line."}</p><Button onClick={add}><Plus size={14} aria-hidden />Add line</Button></>
    : <><PanelTitle text={`Line ${i! + 1}`} />
      <textarea data-text aria-label="Text of the line" rows={4} spellCheck={false} value={c.text} onChange={(e) => change(i!, { text: e.target.value }, "text" + i)} className="block w-full resize-y rounded-md border border-line-strong bg-raised px-3 py-2 text-base leading-relaxed hover:border-control focus:border-accent focus:outline-1 focus:outline-offset-0" />
      <div className="flex items-end gap-2"><label className="min-w-0 flex-1 text-xs text-muted">Start<TimeBox label="Start of the line" value={c.start} onChange={(start) => change(i!, { start })} /></label><label className="min-w-0 flex-1 text-xs text-muted">End<TimeBox label="End of the line" value={c.end} onChange={(end) => change(i!, { end })} /></label></div>
      <p className={cx("text-xs", issues[i!] ? "text-warn" : "text-muted")}>{issues[i!] ? `${issues[i!]}.` : `Shown for ${(c.end - c.start).toFixed(1)} s.`}</p>
      <div className="flex flex-wrap gap-2"><Button kind="quiet" className="-ml-3" onClick={() => change(i!, { start: Math.min(deck.clock.t, c.end - 0.05) })}>Start at playhead</Button><Button kind="quiet" onClick={() => change(i!, { end: Math.max(deck.clock.t, c.start + 0.05) })}>End at playhead</Button></div>
      <div className="flex flex-wrap gap-2"><Button title="Splits at the text cursor, or in the middle" onClick={split}><SplitSquareHorizontal size={14} aria-hidden />Split</Button><Button off={one && i === cues.length - 1 ? "This is the last line." : undefined} onClick={join}><MergeIcon size={14} aria-hidden />Merge with next</Button><Button onClick={copy}><Copy size={14} aria-hidden />Duplicate</Button><Button title="Delete" onClick={drop}><Trash2 size={14} aria-hidden />Delete</Button></div></>}
    {(doc.notes.length > 0 || isAss(doc.format)) && <div className="space-y-1 border-t border-line pt-3 text-xs text-muted">{doc.notes.map((n) => <p key={n}>{n}</p>)}{isAss(doc.format) && <p>Codes in curly brackets hold fonts, colours and positions. They're kept as they are.</p>}</div>}
    {bad.length > 0 && <div className="space-y-2 border-t border-line pt-3"><div className="flex items-center"><h3 className="mr-auto font-semibold">{count(bad.length, "problem")}</h3><Button kind="quiet" onClick={() => jump(next(bad)!)}>Show next</Button></div><p className="text-muted">{issues[next(bad)!]}, line {next(bad)! + 1}.</p>{overlaps > 0 && <Button onClick={() => put(cues.map((x, k) => { const n = cues[k + 1]; return n && n.start < x.end && n.start > x.start ? { ...x, end: n.start } : x; }))}>Fix {count(overlaps, "overlap")}</Button>}</div>}
    <Disclosure title="Find and replace" summary={find ? `${hits.length} found` : undefined}><TextBox label="Find" value={find} onChange={setFind} placeholder="Find" /><TextBox label="Replace with" value={swapTo} onChange={setSwap} placeholder="Replace with" />
      <Field label="Match capitals"><Switch label="Match capitals" checked={exact} onChange={setExact} /></Field><p role="status" className="text-xs text-muted">{find ? `${count(hits.length, "line")} found.` : ""}</p>
      <div className="flex gap-2"><Button off={!hits.length && "Nothing found."} onClick={() => jump(next(hits)!)}>Find next</Button><Button off={!hits.length && "Nothing found."} onClick={() => { put(cues.map((x) => ({ ...x, text: x.text.replace(re!, () => swapTo) }))); toast(`Replaced in ${count(hits.length, "line")}.`); }}>Replace all</Button></div></Disclosure></>;
}

const RATES: [string, string, number][] = [["pal", "Made for 23.976, video is 25", 23.976 / 25], ["film", "Made for 25, video is 23.976", 25 / 23.976], ["24pal", "Made for 24, video is 25", 24 / 25], ["ntsc", "Made for 25, video is 24", 25 / 24], ["23to24", "Made for 23.976, video is 24", 23.976 / 24]];
function SyncPage({ cues, sel, deck, put }: { cues: Cue[]; sel: number[]; deck: Deck; put: Put }) {
  const [scope, setScope] = useState("all"), [ms, setMs] = useState(0), a = sel.length > 1 ? sel[0]! : 0, b = sel.length > 1 ? sel[sel.length - 1]! : cues.length - 1, A = cues[a], B = cues[b], [ta, setTa] = useState<number>(), [tb, setTb] = useState<number>();
  useEffect(() => { setTa(undefined); setTb(undefined); }, [A?.start, B?.start]);
  const inside = (i: number) => scope === "all" || (scope === "sel" ? sel.includes(i) : i >= (sel[0] ?? 0));
  const map = (f: (t: number) => number, all = false) => { const l = cues.map((c, i) => (all || inside(i) ? { ...c, start: Math.max(0, f(c.start)), end: Math.max(0.01, f(c.end)) } : c)); put(l, sel.map((i) => l[i]!)); };
  if (!cues.length) return <><PanelTitle text="Synchronize" /><p className="text-muted">There are no lines to move yet.</p></>;
  const cur = cues[sel[0]!], to1 = ta ?? A!.start, to2 = tb ?? B!.start, ready = a !== b && B!.start > A!.start && to2 > to1 && (ta !== undefined || tb !== undefined);
  return <><PanelTitle text="Synchronize" />
    <Field label="Move"><Select label="Lines to move" value={scope} onChange={setScope} options={[{ value: "all", label: "Every line" }, { value: "sel", label: sel.length ? `Selected (${sel.length})` : "Selected lines", off: sel.length ? undefined : "Select lines first." }, { value: "rest", label: "This line and all after it", off: sel.length ? undefined : "Select a line first." }]} /></Field>
    <Field label="By" hint={ms ? `${Math.abs(ms / 1000)} s ${ms > 0 ? "later" : "earlier"}.` : "Positive numbers show the words later."}><NumberBox label="Milliseconds to move" value={ms} min={-36e5} max={36e5} step={50} unit="ms" onChange={(v) => setMs(Math.round(v))} /><Button className="ml-2" kind="primary" off={!ms && "Enter how far to move."} onClick={() => { map((t) => t + ms / 1000); setMs(0); }}>Move</Button></Field>
    <div className="flex flex-wrap items-center gap-1.5"><Quick icon={<ArrowDown size={13} />} text="100 ms earlier" run={() => map((t) => t - 0.1)} /><Quick icon={<ArrowUp size={13} />} text="100 ms later" run={() => map((t) => t + 0.1)} /></div>
    <div className="border-t border-line pt-3"><p className="text-muted">Or pause where line {(sel[0] ?? 0) + 1} is spoken, then:</p><Button className="mt-2" onClick={() => { const by = deck.clock.t - (cur ?? cues[0]!).start; map((t) => t + by); }}>Start line {(sel[0] ?? 0) + 1} at the playhead</Button></div>
    <Disclosure title="Stretch" summary="When the gap keeps growing"><p className="text-muted">Give the right time for two lines far apart. Everything between and around them follows. {sel.length > 1 ? "Uses the first and last selected line." : "Uses the first and last line."}</p>
      {([[a, A!, to1, setTa], [b, B!, to2, setTb]] as const).map(([i, c, t, set], k) => <div key={k}><p className="truncate text-xs text-muted">Line {i + 1}: {words(c.text).replace(/\n/g, " ")}</p><div className="mt-1 flex gap-2"><TimeBox label={`Right time for line ${i + 1}`} value={t} onChange={set} /><Button kind="quiet" onClick={() => set(deck.clock.t)}>Playhead</Button></div></div>)}
      <Button kind="primary" off={!ready && "Change at least one time. The second must be after the first."} onClick={() => { const k = (to2 - to1) / (B!.start - A!.start), s = A!.start; map((t) => to1 + (t - s) * k, true); }}>Stretch all lines</Button>
      <Field label="Frame rate" help="Subtitles made for a version of the film that runs at another speed."><Select label="Frame rate change" value="" onChange={(v) => { const r = RATES.find((x) => x[0] === v); if (r) { map((t) => t * r[2], true); toast(`Times multiplied by ${r[2].toFixed(4)}.`); } }} options={[{ value: "", label: "Choose a change" }, ...RATES.map(([value, label]) => ({ value, label }))]} /></Field></Disclosure></>;
}
const Quick = ({ icon, text, run }: { icon: ReactNode; text: string; run: () => void }) => <Button className="flex-1" onClick={run}>{icon}{text}</Button>;

function SavePage({ d, on, doc, video, own, old, into, format, x }: { d: Draft; on: (p: Partial<Draft>) => void; doc: SubDoc; video?: MediaFile; own: boolean; old: number | null; into: boolean; format: string; x: ReturnType<typeof useExport> }) {
  return <><PanelTitle text="Save" />
    <Field label="Save as"><Segmented label="Save as" value={into ? "video" : "file"} onChange={(v) => (v === "video" && !video ? toast("Open the video first, then choose this.") : on({ save: v as Draft["save"] }))} options={[{ value: "file", label: "Subtitle file" }, { value: "video", label: "Inside the video", hint: "As a track people can turn on" }]} /></Field>
    {into ? <>
      {old !== null && <Field label="Original track"><Segmented label="Original track" value={d.replace ? "replace" : "keep"} onChange={(v) => on({ replace: v === "replace" })} options={[{ value: "replace", label: "Replace" }, { value: "keep", label: "Keep both" }]} /></Field>}
      <Field label="Language"><LangSelect value={d.lang} onChange={(v) => on({ lang: v })} /></Field><Field label="Track name"><TextBox label="Track name" value={d.title} onChange={(title) => on({ title })} placeholder={d.lang !== "und" ? lang(d.lang) : "None"} /></Field>
      <Field label="Shown first" help="Players that show subtitles by themselves start with this track."><Switch label="Shown first" checked={d.isDefault} onChange={(isDefault) => on({ isDefault })} /></Field><Field label="Forced" help="For lines everyone needs, such as signs and foreign speech. Players show them even with subtitles off."><Switch label="Forced" checked={d.forced} onChange={(forced) => on({ forced })} /></Field>
      <Field label="File type" hint={isAss(doc.format) && ["mp4", "mov"].includes(d.container || video!.container) ? "MP4 and MOV hold plain words only. Choose MKV to keep fonts and positions." : undefined}><Select label="File type" value={d.container} onChange={(container) => on({ container })} options={[{ value: "", label: `Same as the video, ${video!.containerLabel}` }, ...Object.entries(CONTAINERS).map(([value, c]) => ({ value, label: c.label, hint: c.hint }))]} /></Field></>
      : <Field label="Format" hint={isAss(doc.format) && !isAss(format) ? "Fonts, colours and positions are lost in this format." : undefined}><Select label="Format" value={format} onChange={(v) => on({ format: v })} options={[{ value: "srt", label: "SRT", hint: "Works almost everywhere" }, { value: "vtt", label: "WebVTT", hint: "For websites" }, { value: doc.format === "ssa" ? "ssa" : "ass", label: doc.format === "ssa" ? "SSA" : "ASS", hint: "Can hold styles and positions" }]} /></Field>}
    <div className="space-y-3 border-t border-line pt-3">{x.save}</div><div className="border-t border-line pt-3"><Fate plan={x.first} files={[]} problem={x.answers?.[0]?.error?.message} /></div>
    <Disclosure title="Advanced" summary="Command preview">{x.first?.command ? <CommandPreview text={x.first.command} /> : <p className="text-muted">The file is written directly as UTF-8 text.</p>}</Disclosure>
    {video && <p className="border-t border-line pt-3 text-muted">To make the words part of the picture, <button type="button" className="rounded-sm text-accent underline underline-offset-2" onClick={() => { set((s) => ({ off: s.files.filter((x) => x.path !== video.path && isVideo(x)).map((x) => x.path) })); openOp("video", "burn"); }}>burn them in</button> instead.{own ? "" : ` The video is ${video.name}, ${time(video.duration ?? 0)}.`}</p>}</>;
}
