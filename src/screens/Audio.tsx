import { ArrowDownToLine, AudioLines, AudioWaveform, ChartNoAxesColumn, ChevronDown, ChevronUp, Gauge, ListFilter, Play, Plus, Scissors, SlidersHorizontal, Sparkles, Trash2, UnfoldVertical, Upload, Volume2 } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, asError } from "../lib/api";
import { clock, count, isVideo, lang, of, streamDetail, time, trackName } from "../lib/format";
import { pick, sum, toResult, toSource, useSound, within, without, type Source } from "../lib/sound";
import { attempt, set, setSettings, toast, useStore } from "../lib/store";
import type { AudioOpts, Focus, Fx, Loudness, MediaFile, Operation, Report, Segment } from "../lib/types";
import { Button, cx, Disclosure, Field, IconButton, NumberBox, Range, Segmented, Select, Switch } from "../ui/kit";
import { useHas } from "../ui/controls";
import { Transport, usePlayerKeys, type Deck } from "../ui/player";
import { Bar, PanelTitle, Slider, Split, swap, TextBox, TimeBox, UndoButtons, useDraft, useHistory, type Tab } from "../ui/shell";
import { follow, Grip, Surface, useZoom, Wave, ZoomButtons, type Zoom } from "../ui/wave";
import { SavePreset } from "../ui/save";
import { Fate, Outcome } from "./Export";
import { ChainEditor } from "./Filters";
import { AUDIO, audioFields, CommandPreview, Footer, isLossy, useExport, useFormats, type Unit } from "./Operation";

export const PLAIN: Fx = { gain: 0, protect: true, normalize: "none", peak: -1, lufs: -16, range: 11, preamp: 0, eq: [], bass: 0, treble: 0, highpass: 0, lowpass: 0, denoise: 0, deess: 0, even: 0, compress: false, threshold: -20, ratio: 3, attack: 10, release: 200, makeup: 0, limit: 0, fadeIn: 0, fadeOut: 0, reverse: false, echo: 0, decay: 0.4, balance: 0, layout: "", speed: 1, pitch: 0, linked: false, chain: [] };
type Page = "cut" | "silence" | "volume" | "tone" | "effects" | "chain" | "speed" | "export";
/** `parts` are the stretches to keep, in playing order. Null keeps everything. */
interface Edits { parts: Segment[] | null; mute: boolean; fx: Fx }
interface Quiet { level: number; least: number; keep: number; ends: boolean; inside: boolean }
interface Draft { page: Page; track: number; sel: Segment | null; raw: boolean; audio: AudioOpts; save: "file" | "parts" | "video"; quiet: Quiet; spectrum?: boolean; /** How high the waveform is drawn: null fits quiet sound only. */ fit?: boolean | null }
const QUIET: Quiet = { level: -45, least: 0.6, keep: 0.25, ends: true, inside: true };
const PAGE: Partial<Record<Focus, Page>> = { edit: "cut", silence: "silence", enhance: "volume", chain: "chain" };
const changed = (fx: Fx, keys: (keyof Fx)[]) => keys.some((k) => JSON.stringify(fx[k]) !== JSON.stringify(PLAIN[k]));
const VOLUME: (keyof Fx)[] = ["gain", "normalize", "peak", "lufs", "range", "protect"], TONE: (keyof Fx)[] = ["eq", "preamp", "bass", "treble", "highpass", "lowpass"], SPEED: (keyof Fx)[] = ["speed", "pitch", "linked"];
const EFFECTS: (keyof Fx)[] = ["denoise", "deess", "even", "compress", "threshold", "ratio", "attack", "release", "makeup", "limit", "fadeIn", "fadeOut", "reverse", "echo", "decay", "balance", "layout"];

export function AudioEditor({ file: f, files, focus }: { file: MediaFile; files: MediaFile[]; focus?: Focus }) {
  const key = `audio:${f.path}`, tracks = of(f, "audio"), route = useStore((s) => s.route);
  const [d, on] = useDraft<Draft>(key, () => ({ page: PAGE[focus!] ?? "cut", track: (tracks.find((s) => s.isDefault) ?? tracks[0]!).index, sel: null, raw: false, audio: { ...AUDIO, format: "wav" }, save: "file", quiet: QUIET }));
  useEffect(() => { if (focus && PAGE[focus]) on({ page: PAGE[focus] }); }, [route]);
  const h = useHistory<Edits>(`edits:${f.path}:${d.track}`, () => ({ parts: null, mute: false, fx: PLAIN })), { parts, mute, fx } = h.v, stream = tracks.find((s) => s.index === d.track) ?? tracks[0]!;
  const length = f.duration ?? stream.duration ?? 0, whole = [{ start: 0, end: length }], kept = parts ?? whole, video = isVideo(f);
  const fxOn = (p: Partial<Fx>, tag?: string) => h.put({ fx: { ...fx, ...p } }, tag ?? Object.keys(p).join());
  const fill = useStore((s) => s.fill);
  // Settings that came with a search or a preset. One undo takes them back.
  useEffect(() => {
    if (fill?.op !== "audio") return;
    set({ fill: undefined });
    if (fill.track !== undefined && fill.track !== d.track && tracks.some((s) => s.index === fill.track)) { on({ track: fill.track }); set({ fill }); return; }
    if (fill.audio) on({ audio: { ...AUDIO, ...fill.audio }, save: "file" });
    if (fill.fx || fill.gain !== undefined || fill.steps) h.put({ fx: { ...(fill.fx ? { ...PLAIN, ...fill.fx } : fx), ...(fill.gain !== undefined ? { gain: fill.gain } : {}), ...(fill.steps ? { chain: [...fx.chain, ...fill.steps] } : {}) } });
  }, [fill, d.track]);
  const deck = useSound(length, useSource(f.path, d.track, length, h.v, d.raw)), z = useZoom(length, deck);
  useEffect(() => () => void api.previewClose(), []);
  useEffect(() => { if (deck.error) toast(deck.error, "bad"); }, [deck.error]);

  /* Cutting. Without a change to make, nothing is added to the history. */
  const sel = d.sel, cut = (n: Segment[]) => { if (!n.length) return toast("Nothing would be left."); h.put({ parts: n.length === 1 && n[0]!.start <= 0.001 && n[0]!.end >= length - 0.001 ? null : n }); };
  const keep = () => { if (sel) { const n = within(kept, sel); if (n.length) { cut(n); on({ sel: null }); } else toast("This stretch was already removed."); } };
  const drop = () => { if (sel) { cut(without(kept, [sel])); on({ sel: null }); } };
  const split = () => { const t = deck.clock.t, i = kept.findIndex((p) => t > p.start + 0.01 && t < p.end - 0.01); if (i < 0) return toast("Move the playhead inside a part first."); h.put({ parts: [...kept.slice(0, i), { start: kept[i]!.start, end: t }, { start: t, end: kept[i]!.end }, ...kept.slice(i + 1)] }); };
  const mark = (side: "start" | "end") => { const t = deck.clock.t, s = sel ?? { start: 0, end: length }, n = { ...s, [side]: t }; if (n.end - n.start < 0.01) { if (side === "start") n.end = length; else n.start = 0; } on({ sel: n }); };
  const until = () => (sel && deck.clock.t >= sel.start - 0.001 && deck.clock.t < sel.end - 0.01 ? sel.end : Infinity);
  const playSel = () => { if (!sel) return; if (deck.playing) deck.pause(); deck.seek(sel.start); deck.play(sel.end); };
  usePlayerKeys(deck, (k) => { if (k === "i") mark("start"); else if (k === "o") mark("end"); else if (k === "s") split(); else if (k === "delete" && sel) drop(); else return false; return true; }, until);

  /* Quiet stretches */
  const [quiet, setQuiet] = useState<{ list: Segment[]; busy: boolean; error?: string }>({ list: [], busy: false }), hunting = d.page === "silence";
  useEffect(() => {
    if (!hunting) return;
    let live = true;
    setQuiet((q) => ({ ...q, busy: true, error: undefined }));
    const t = setTimeout(() => void api.silences(f.path, d.track, d.quiet.level, d.quiet.least).then((list) => live && setQuiet({ list, busy: false }), (e) => live && setQuiet({ list: [], busy: false, error: asError(e).message })), 150);
    return () => { live = false; clearTimeout(t); };
  }, [hunting, f.path, d.track, d.quiet.level, d.quiet.least]);
  const cuts = useMemo(() => silenceCuts(quiet.list, d.quiet, length), [quiet.list, d.quiet, length]), after = without(kept, cuts);

  /* Saving */
  const op = (part: number | null): Operation => ({ op: "audio", track: d.track, segments: parts ?? [], mute: mute && !!parts, timeline: true, fx, audio: d.audio, into: d.save === "video" && video, part });
  const separate = d.save === "parts" && kept.length > 1 && !mute, units: Unit[] = separate ? kept.map((_, i) => ({ f, operation: op(i), label: `part ${i + 1}` })) : [{ f, operation: op(null) }];
  const x = useExport(key, units), plan = x.first, report = [...x.mine].reverse().find((j) => j.report)?.report;
  const pages: Tab<Page>[] = [{ id: "cut", name: "Cut", icon: Scissors, changed: !!parts }, { id: "silence", name: "Silence", icon: AudioLines }, { id: "volume", name: "Volume", icon: Volume2, changed: changed(fx, VOLUME) }, { id: "tone", name: "Tone", icon: SlidersHorizontal, changed: changed(fx, TONE) }, { id: "effects", name: "Effects", icon: Sparkles, changed: changed(fx, EFFECTS) }, { id: "chain", name: "Filters", icon: ListFilter, changed: fx.chain.length > 0 }, { id: "speed", name: "Speed", icon: Gauge, changed: changed(fx, SPEED) }, { id: "export", name: "Export", icon: Upload }];
  const exporting = d.page === "export", result = mute || !parts ? length / fx.speed : sum(parts) / fx.speed;
  return <div className="flex h-full flex-col">
    <Bar title={f.name} detail={`${time(length)}, ${streamDetail(stream)}`} tabs={pages} at={d.page} onTab={(page) => on({ page })}><UndoButtons h={h} /></Bar>
    <Split label={pages.find((p) => p.id === d.page)!.name} main={<div className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      {(files.length > 1 || tracks.length > 1) && <div className="flex flex-wrap gap-2">
        {files.length > 1 && <Select className="max-w-72" label="File" value={f.path} onChange={(selected) => set({ selected })} options={files.map((x) => ({ value: x.path, label: x.name }))} />}
        {tracks.length > 1 && <Select className="max-w-72" label="Audio track" value={String(d.track)} onChange={(v) => on({ track: +v, sel: null })} options={tracks.map((s) => ({ value: String(s.index), label: trackName(f, s), hint: [s.lang && lang(s.lang), streamDetail(s)].filter(Boolean).join(", ") }))} />}</div>}
      <Surface deck={deck} zoom={z} wheel className="flex max-h-[560px] min-h-36 flex-1 flex-col [&>[data-lane]]:flex-1"><Lane {...{ f, z, deck, sel, kept, mute, track: d.track, length, fit: d.fit ?? null, gain: d.raw || fx.normalize !== "none" ? 1 : 10 ** ((fx.gain + fx.preamp) / 20), parts: !!parts, spectrum: !!d.spectrum, cuts: hunting ? cuts : [], onSel: (s) => on({ sel: s }) }} /></Surface>
      <Transport player={deck} until={until} frames={false}><IconButton label={d.spectrum ? "Show the waveform" : "Show the spectrum"} tip={d.spectrum ? "Show the waveform" : "Show the spectrum: pitch from low to high, brighter is louder"} aria-pressed={!!d.spectrum} className={cx(d.spectrum && "text-accent!")} onClick={() => on({ spectrum: !d.spectrum })}>{d.spectrum ? <AudioWaveform size={16} /> : <ChartNoAxesColumn size={16} />}</IconButton><IconButton label="Fit the height" tip={(d.fit ?? null) === null ? "Quiet sound is drawn taller. Choose to always do this." : d.fit ? "Drawn to fill the height. Choose to show true levels." : "True levels are shown. Choose to fit quiet sound automatically."} aria-pressed={!!d.fit} className={cx(d.fit !== false && "text-accent!")} onClick={() => on({ fit: d.fit === true ? false : d.fit === false ? null : true })}><UnfoldVertical size={16} /></IconButton><ZoomButtons z={z} /><span className="mx-1 h-4 border-l border-line" /><Segmented label="What you hear" value={d.raw ? "raw" : "new"} onChange={(v) => on({ raw: v === "raw" })} options={[{ value: "new", label: "Edited", hint: "With every change" }, { value: "raw", label: "Original", hint: "As it is in the file" }]} /></Transport>
      {!exporting && <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-2">{sel ? <><span className="mr-auto text-muted tabular-nums"><span className="font-semibold text-fg">Selected {clock(sel.end - sel.start, 2)}</span><span className="ml-3">{clock(sel.start, 2)} to {clock(sel.end, 2)}</span></span><Button kind="quiet" onClick={playSel}><Play size={14} aria-hidden />Play it</Button><Button kind="quiet" onClick={() => z.show(sel.start, sel.end)}>Zoom to it</Button><Button onClick={keep}>Keep only this</Button><Button onClick={drop}>Remove it</Button></> : <p className="text-muted">Drag across the waveform to select a stretch.</p>}</div>}
      {exporting && <Outcome plan={plan} files={[f]} family="" />}
    </div>}>
      {d.page === "cut" ? <CutPage {...{ deck, z, sel, kept, parts, mute, result, video }} onSel={(s) => on({ sel: s })} put={h.put} mark={mark} split={split} cut={cut} keep={keep} drop={drop} />
        : d.page === "silence" ? <SilencePage q={d.quiet} on={(p) => on({ quiet: { ...d.quiet, ...p } })} found={quiet.list.length} busy={quiet.busy} error={quiet.error} saved={(mute ? sum(cuts) : sum(kept) - sum(after)) / fx.speed} before={result} video={video} mute={mute} setMute={(m) => h.put({ mute: m })} apply={() => { cut(after); toast(mute ? "Quiet stretches are now fully silent." : `${(sum(kept) - sum(after)).toFixed(1)} seconds of silence removed.`); }} off={!cuts.length || sum(kept) - sum(after) < 0.01 ? "There's nothing to remove with these settings." : undefined} />
        : d.page === "volume" ? <VolumePage fx={fx} on={fxOn} ask={() => api.measure(f.path, d.track, fx, parts ?? [], mute)} sig={JSON.stringify([d.track, parts, mute, { ...fx, lufs: 0, peak: 0, range: 0, normalize: "" }])} report={report} />
        : d.page === "tone" ? <TonePage fx={fx} on={fxOn} /> : d.page === "effects" ? <EffectsPage fx={fx} on={fxOn} channels={stream.channels ?? 2} /> : d.page === "chain" ? <ChainEditor kind="audio" hide={["loudness"]} steps={fx.chain} onChange={(chain, tag) => fxOn({ chain }, tag ? "chain" + tag : "")} note="Runs after Effects and before the loudness set under Volume. Play to hear it, and switch to Original to compare." />
        : d.page === "speed" ? <SpeedPage fx={fx} on={fxOn} result={result} video={video} />
        : <ExportPage {...{ d, on, stream, video, parts: kept.length, mute, x }} timing={!mute && (!!parts || fx.speed !== 1)} fix={parts && fx.speed === 1 ? () => h.put({ mute: true }) : undefined} command={plan?.command} preset={<SavePreset operation={x.requests[0]?.operation} source={f.path} off={x.off} />} fate={<><Fate plan={plan} files={[f]} problem={x.answers?.[0]?.error?.message} />{report && <Levels report={report} />}</>} />}
    </Split>
    <Footer wide op="audio" {...x} n={units.length} plan={plan} next={exporting ? undefined : { label: "Review export", run: () => { if (deck.playing) deck.pause(); on({ page: "export" }); } }} />
  </div>;
}

/** Turns the edits into something the sound preview can play. */
function useSource(path: string, track: number, length: number, e: Edits, raw: boolean): Source {
  return useMemo(() => {
    const fx = raw ? PLAIN : e.fx, all = [{ start: 0, end: length }], parts = raw || e.mute || !e.parts ? all : e.parts, mask = !raw && e.mute && e.parts ? e.parts : [], base = sum(parts), total = base / fx.speed;
    // Played backwards, the end of the source comes first.
    const flip = (t: number) => (fx.reverse ? base - t : t);
    return {
      key: JSON.stringify([path, track, fx, parts, mask]), total,
      render: (out, len, ahead) => { const a = out * fx.speed, b = Math.min(base, (out + len) * fx.speed); return api.listen({ kind: "edit", path, track, fx, mask, ranges: fx.reverse ? pick(parts, base - b, base - a) : pick(parts, a, b), at: out, total, whole: raw ? [] : e.parts ?? [] }, ahead); },
      show: (out) => toSource(parts, flip(out * fx.speed)), find: (t) => flip(toResult(parts, t)) / fx.speed,
    };
  }, [path, track, length, e, raw]);
}
/** Which stretches go. Some of each pause stays, so speech keeps its rhythm. */
function silenceCuts(list: Segment[], q: Quiet, length: number): Segment[] {
  return list.flatMap((s) => {
    const first = s.start <= 0.02, last = s.end >= length - 0.06;
    if (first || last) return q.ends ? [{ start: first ? 0 : s.start + q.keep / 2, end: last ? length : s.end - q.keep / 2 }] : [];
    return q.inside ? [{ start: s.start + q.keep / 2, end: s.end - q.keep / 2 }] : [];
  }).filter((s) => s.end - s.start > 0.02);
}

function Lane({ f, z, deck, sel, kept, parts, mute, track, length, fit, gain, cuts, spectrum, onSel }: { fit: boolean | null; spectrum: boolean; f: MediaFile; z: Zoom; deck: Deck; sel: Segment | null; kept: Segment[]; parts: boolean; mute: boolean; track: number; length: number; gain: number; cuts: Segment[]; onSel: (s: Segment | null) => void }) {
  const gone = parts ? without([{ start: 0, end: length }], kept) : [], seen = (s: Segment) => s.end > z.from && s.start < z.to, clip = (t: number) => Math.min(length, Math.max(0, t));
  const place = (s: Segment) => ({ left: z.pct(Math.max(s.start, z.from - z.span)), width: z.wide(Math.min(s.end, z.to + z.span) - Math.max(s.start, z.from - z.span)) });
  return <div data-lane data-span={z.span} aria-label="Waveform" role="group" className={cx("relative touch-none overflow-hidden min-h-24 rounded-md bg-well")} onPointerDown={(e) => {
    if (e.button) return;
    const r = e.currentTarget.getBoundingClientRect(), at = (x: number) => clip(z.from + ((x - r.left) / r.width) * z.span), x0 = e.clientX, t0 = at(x0);
    let moved = false;
    if (deck.playing) deck.pause();
    follow(e, (m) => { if (!moved && Math.abs(m.clientX - x0) < 4) return; moved = true; const t = at(m.clientX); onSel({ start: Math.min(t, t0), end: Math.max(t, t0) }); deck.seek(Math.min(t, t0)); }, () => { if (!moved) { deck.seek(t0); if (sel && (t0 < sel.start || t0 > sel.end)) onSel(null); } });
  }}>
    {spectrum ? <Spectrum path={f.path} track={track} style={{ left: z.pct(0), width: z.wide(length) }} /> : <Wave path={f.path} track={track} length={length} from={z.from} to={z.to} gain={gain} fit={fit} className="pointer-events-none absolute! inset-0" />}
    {gone.filter(seen).slice(0, 2000).map((s) => <div key={s.start} data-gone className={cx("absolute inset-y-0", mute ? "bg-canvas/60" : "bg-canvas/80")} style={place(s)} />)}
    {cuts.filter(seen).slice(0, 2000).map((s) => <div key={s.start} data-quiet className="absolute inset-y-0 border-x border-warn bg-warn/20" style={place(s)} />)}
    {parts && kept.length > 1 && kept.filter(seen).slice(0, 400).map((s, i) => <div key={i} className="pointer-events-none absolute inset-y-0 border-l border-fg/60" style={{ left: z.pct(s.start) }}>{kept.length < 60 && <span className="absolute top-1 left-1 rounded-sm bg-raised px-1 text-xs text-muted ring-1 ring-line-strong">{kept.indexOf(s) + 1}</span>}</div>)}
    {sel && <div className="pointer-events-none absolute inset-y-0 border-y-2 border-accent bg-accent/15" style={place(sel)}><span className="pointer-events-auto contents"><Grip side="start" at={sel.start} max={length} label="Start of the selection" onMove={(t) => { const n = Math.min(sel.end - 0.01, clip(t)); onSel({ ...sel, start: n }); deck.seek(n); }} /><Grip side="end" at={sel.end} max={length} label="End of the selection" onMove={(t) => onSel({ ...sel, end: Math.max(sel.start + 0.01, clip(t)) })} /></span></div>}
  </div>;
}

/** Drawn once for the whole track, then stretched to the zoom. */
function Spectrum({ path, track, style }: { path: string; track: number; style: React.CSSProperties }) {
  const [img, setImg] = useState<string>(), [error, setError] = useState<string>();
  useEffect(() => { let live = true; setImg(undefined); setError(undefined); api.spectrum(path, track).then((u) => live && setImg(u), (e) => live && setError(asError(e).message)); return () => { live = false; }; }, [path, track]);
  return <>{img && <img src={img} alt="Spectrum of the original sound" data-spectrum draggable={false} className="pointer-events-none absolute inset-y-0 h-full max-w-none object-fill" style={style} />}
    {img ? <><span className="pointer-events-none absolute top-1 right-1 rounded-sm bg-black/60 px-1 text-xs text-white">20 kHz</span><span className="pointer-events-none absolute right-1 bottom-1 rounded-sm bg-black/60 px-1 text-xs text-white">Original, 20 Hz</span></> : <p role="status" className="absolute inset-0 flex items-center justify-center text-muted">{error ?? "Drawing the spectrum"}</p>}</>;
}

/* Pages ------------------------------------------------------------------- */
function CutPage({ deck, z, sel, kept, parts, mute, result, video, onSel, put, mark, split, cut, keep, drop }: { deck: Deck; z: Zoom; sel: Segment | null; kept: Segment[]; parts: Segment[] | null; mute: boolean; result: number; video: boolean; onSel: (s: Segment | null) => void; put: (p: Partial<Edits>) => void; mark: (s: "start" | "end") => void; split: () => void; cut: (n: Segment[]) => void; keep: () => void; drop: () => void }) {
  const [all, setAll] = useState(false), shown = all ? kept : kept.slice(0, 40);
  return <><PanelTitle text="Cut" reset={() => { put({ parts: null, mute: false }); onSel(null); }} off={!parts && !mute} />
    <div className="flex items-center gap-2"><TimeBox label="Start of the selection" value={sel?.start ?? 0} onChange={(t) => { const e = sel?.end ?? deck.length; onSel({ start: Math.min(t, e - 0.01), end: e }); deck.seek(t); }} /><span className="text-muted">to</span><TimeBox label="End of the selection" value={sel?.end ?? deck.length} onChange={(t) => { const s = sel?.start ?? 0; onSel({ start: s, end: Math.min(deck.length, Math.max(s + 0.01, t)) }); }} /></div>
    <div className="flex flex-wrap gap-2"><Button title="Start at the playhead (I)" onClick={() => mark("start")}>Set start</Button><Button title="End at the playhead (O)" onClick={() => mark("end")}>Set end</Button><Button title="Cut in two at the playhead (S)" onClick={split}>Split here</Button></div>
    <div className="flex flex-wrap gap-2"><Button off={!sel && "Select a stretch first."} onClick={keep}>Keep only this</Button><Button off={!sel && "Select a stretch first."} title="Remove the selection (Delete)" onClick={drop}>Remove it</Button></div>
    {parts && <div className="border-t border-line pt-3"><div className="mb-1 flex items-center"><h3 className="mr-auto font-semibold">{count(kept.length, "part")} to keep</h3><span className="text-muted tabular-nums">{clock(result, 1)} in total</span></div>
      <ol className="border-t border-line" aria-label="Parts to keep">{shown.map((s, i) => <li key={i} className="flex h-9 items-center gap-1 border-b border-line"><button type="button" onClick={() => { onSel(s); deck.seek(s.start); z.zoomed && z.show(s.start, s.end); }} className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left tabular-nums"><span className="w-5 text-right text-faint">{i + 1}</span>{clock(s.start, 2)} to {clock(s.end, 2)}</button>
        {!mute && <><IconButton label={`Move part ${i + 1} up`} off={i ? undefined : "Already first."} className="size-7!" onClick={() => put({ parts: swap(kept, i, i - 1) })}><ChevronUp size={14} /></IconButton><IconButton label={`Move part ${i + 1} down`} off={i < kept.length - 1 ? undefined : "Already last."} className="size-7!" onClick={() => put({ parts: swap(kept, i, i + 1) })}><ChevronDown size={14} /></IconButton></>}
        <IconButton label={`Remove part ${i + 1}`} className="size-7!" onClick={() => cut(kept.filter((_, j) => j !== i))}><Trash2 size={14} /></IconButton></li>)}</ol>
      {kept.length > shown.length && <Button kind="quiet" className="-ml-3" onClick={() => setAll(true)}>Show all {kept.length}</Button>}</div>}
    {parts && <Timing mute={mute} set={(m) => put({ mute: m })} video={video} />}</>;
}
function Timing({ mute, set, video }: { mute: boolean; set: (m: boolean) => void; video: boolean }) {
  return <Field label="Keep the timing" help="Silences what was removed instead of closing the gap, so everything after it stays where it was." hint={mute ? "Removed stretches play as silence." : video ? <span className="text-warn">Closing gaps moves the sound out of step with the video. Turn this on to keep them together.</span> : undefined}><Switch label="Keep the timing" checked={mute} onChange={set} /></Field>;
}
function SilencePage({ q, on, found, busy, error, saved, before, video, mute, setMute, apply, off }: { q: Quiet; on: (p: Partial<Quiet>) => void; found: number; busy: boolean; error?: string; saved: number; before: number; video: boolean; mute: boolean; setMute: (m: boolean) => void; apply: () => void; off?: string }) {
  return <><PanelTitle text="Silence" reset={() => on(QUIET)} off={JSON.stringify(q) === JSON.stringify(QUIET)} />
    <Slider label="Quieter than" value={q.level} neutral={QUIET.level} min={-80} max={-15} unit="dB" onChange={(level) => on({ level })} help="Anything below this counts as silence. Raise it when background noise hides the gaps." />
    <Slider label="Lasting at least" value={q.least} neutral={QUIET.least} min={0.1} max={5} step={0.05} unit="s" onChange={(least) => on({ least })} />
    <Slider label="Leave in each gap" value={q.keep} neutral={QUIET.keep} min={0} max={2} step={0.05} unit="s" onChange={(k) => on({ keep: k })} help="A little silence keeps speech sounding natural." />
    <Field label="Start and end"><Switch label="Remove silence at the start and end" checked={q.ends} onChange={(ends) => on({ ends })} /></Field>
    <Field label="Gaps between"><Switch label="Shorten gaps between sounds" checked={q.inside} onChange={(inside) => on({ inside })} /></Field>
    <Timing mute={mute} set={setMute} video={video} />
    <div className="space-y-2 border-t border-line pt-3"><p role="status">{error ?? (busy ? "Looking for quiet stretches" : found ? `${count(found, "quiet stretch", "quiet stretches")} found and marked.` : "No quiet stretches found.")}</p>
      {!mute && !busy && saved > 0.01 && <p className="text-muted tabular-nums">Length changes from {clock(before, 1)} to {clock(before - saved, 1)}.</p>}
      <Button kind="primary" off={busy ? "Still looking." : off} onClick={apply}>{mute ? "Silence these" : "Remove silence"}</Button></div></>;
}

const GOALS = [["-16", "Speech and podcasts", -16, 11], ["-14", "Music and online video", -14, 11], ["-23", "TV broadcast (EBU R 128)", -23, 11], ["-24", "TV broadcast (US)", -24, 11]] as const;
const db = (n: number) => `${n.toFixed(1)}`;
type FxProps = { fx: Fx; on: (p: Partial<Fx>, tag?: string) => void };
function VolumePage({ fx, on, ask, sig, report }: FxProps & { ask: () => Promise<Loudness>; sig: string; report?: Report | null }) {
  const has = useHas(), [m, setM] = useState<{ sig: string; v?: Loudness; busy?: boolean }>(), off = has("loudnorm"), now = m?.sig === sig ? m : undefined;
  const measure = async () => { setM({ sig, busy: true }); const v = await attempt(ask()); setM({ sig, v }); };
  const goal = GOALS.find((g) => g[2] === fx.lufs && g[3] === fx.range)?.[0] ?? "custom";
  return <><PanelTitle text="Volume" reset={() => on(Object.fromEntries(VOLUME.map((k) => [k, PLAIN[k]])))} off={!changed(fx, VOLUME)} />
    <Slider label="Volume" value={fx.gain} min={-40} max={30} step={0.5} unit="dB" onChange={(gain) => on({ gain })} hint={<span className="inline-flex items-center gap-2">Same as <NumberBox className="w-20" label="Volume in percent" value={Math.round(100 * 10 ** (fx.gain / 20))} min={1} max={3162} step={5} unit="%" onChange={(v) => on({ gain: +(20 * Math.log10(v / 100)).toFixed(2) })} /></span>} />
    <Field label="Then set to" help="Works out the right volume for the whole file. Volume above is applied first."><Select label="Then set to" value={fx.normalize} onChange={(v) => on({ normalize: v as Fx["normalize"] })} options={[{ value: "none", label: "Nothing more" }, { value: "peak", label: "Loudest peak", hint: "Raises everything until the loudest moment meets a limit", off }, { value: "loudness", label: "Even loudness", hint: "Matches how loud files sound to the ear", off }]} /></Field>
    {fx.normalize === "loudness" && <><Field label="For" hint={`${db(fx.lufs)} LUFS`}><Select label="Loudness goal" value={goal} onChange={(v) => { const g = GOALS.find((g) => g[0] === v); if (g) on({ lufs: g[2], range: g[3], peak: g[2] <= -23 ? -2 : -1 }); }} options={[...GOALS.map((g) => ({ value: g[0], label: g[1], hint: `${g[2]} LUFS` })), ...(goal === "custom" ? [{ value: "custom", label: "Custom" }] : [])]} /></Field>
      <Disclosure bare title="Exact targets" summary={`${db(fx.lufs)} LUFS, ${db(fx.peak)} dBTP`}><Slider label="Loudness" value={fx.lufs} neutral={-16} min={-40} max={-6} step={0.5} unit="LUFS" onChange={(lufs) => on({ lufs })} /><Slider label="Highest peak" value={fx.peak} neutral={-1} min={-9} max={0} step={0.1} unit="dBTP" onChange={(peak) => on({ peak })} /><Slider label="Loudness range" value={fx.range} neutral={11} min={1} max={50} unit="LU" onChange={(range) => on({ range })} help="How far quiet and loud passages may be apart. The level only changes over time when the sound goes beyond this or the peak limit." /></Disclosure></>}
    {fx.normalize === "peak" && <Slider label="Highest peak" value={fx.peak} neutral={-1} min={-20} max={0} step={0.1} unit="dBTP" onChange={(peak) => on({ peak })} />}
    <Field label="Prevent clipping" help="Lowers only the moments that would be too loud and distort."><Switch label="Prevent clipping" checked={fx.protect} onChange={(protect) => on({ protect })} /></Field>
    <div className="space-y-2 border-t border-line pt-3"><div className="flex items-center"><h3 className="mr-auto font-semibold">Measured now</h3><Button kind="quiet" off={now?.busy ? "Measuring now." : off} onClick={() => void measure()}>{now?.busy ? "Measuring" : "Measure"}</Button></div>
      {now?.v ? <><Figures v={now.v} />{fx.normalize !== "none" && <Expected v={now.v} fx={fx} />}</> : <p className="text-xs text-muted">Reads the whole sound with your edits, before the step above. The target above is a goal. The export measures it again and shows the result.</p>}</div>
    {report && <Levels report={report} />}</>;
}
/** What the target step should give, worked out from the measurement. The export measures the real result. */
function Expected({ v, fx }: { v: Loudness; fx: Fx }) {
  const gain = fx.normalize === "peak" ? fx.peak - v.peak : fx.lufs - v.lufs, over = fx.normalize === "loudness" && (v.peak + gain > fx.peak || v.range > fx.range);
  return <div className="border-t border-line pt-2"><h3 className="font-semibold">Estimated after export</h3><dl className="grid grid-cols-[1fr_auto] gap-y-1 tabular-nums"><dt className="text-muted">Volume change</dt><dd className="text-right">{gain > 0 ? "+" : ""}{db(gain)} dB</dd><dt className="text-muted">Loudness</dt><dd className="text-right">{db(v.lufs + gain)} LUFS</dd><dt className="text-muted">Highest peak</dt><dd className="text-right">{over ? "Up to " : ""}{db(Math.min(fx.peak, v.peak + gain))} dBTP</dd></dl>{over && <p className="mt-1 text-xs text-muted">One volume for the whole file can't meet these targets, so the level will change over time.</p>}</div>;
}
const Figures = ({ v }: { v: Loudness }) => <dl className="grid grid-cols-[1fr_auto] gap-y-1 tabular-nums"><dt className="text-muted">Loudness</dt><dd className="text-right">{db(v.lufs)} LUFS</dd><dt className="text-muted">Highest peak</dt><dd className="text-right">{db(v.peak)} dBTP</dd><dt className="text-muted">Loudness range</dt><dd className="text-right">{db(v.range)} LU</dd></dl>;
/** What was measured before and after the last export. */
export function Levels({ report: r }: { report: Report }) {
  const row = (name: string, k: keyof Loudness, unit: string) => <tr className="border-t border-line"><th scope="row" className="py-1.5 font-normal text-muted">{name}</th><td className="text-right">{db(r.before[k])}</td><td className="text-right">{r.after ? `${db(r.after[k])} ${unit}` : "Not measured"}</td></tr>;
  return <section aria-label="Measured levels" className="mt-4"><table className="selectable w-full max-w-sm text-left tabular-nums"><thead><tr><th className="py-1 font-semibold">Measured</th><th className="text-right font-normal text-muted">Before</th><th className="text-right font-normal text-muted">After</th></tr></thead><tbody>{row("Loudness", "lufs", "LUFS")}{row("Highest peak", "peak", "dBTP")}{row("Loudness range", "range", "LU")}</tbody></table>{r.dynamic && <p className="mt-1.5 max-w-sm text-xs text-muted">One volume for the whole file couldn't meet these targets, so the level changes over time.</p>}</section>;
}

const BANDS = ["31", "62", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"];
const CURVES: [string, number, number[]][] = [["Clear speech", -3, [-6, -4, -2, -1, 0, 1, 3, 3, 1, 0]], ["Less boom", 0, [-8, -6, -3, -1, 0, 0, 0, 0, 0, 0]], ["Warm voice", -2, [-3, 0, 2, 2, 1, 0, 0, -1, -1, -2]], ["Fuller bass", -5, [5, 4, 3, 1, 0, 0, 0, 0, 0, 0]], ["Bright music", -4, [0, 0, 0, 0, 0, 0, 1, 2, 3, 4]], ["Music, bass and treble", -5, [4, 3, 1, 0, -1, -1, 0, 1, 3, 4]]];
function TonePage({ fx, on }: FxProps) {
  const has = useHas(), mine = useStore((s) => s.settings.curves), [name, setName] = useState<string>(), eq = fx.eq.length ? fx.eq : BANDS.map(() => 0), flat = eq.every((x) => !x), off = has("equalizer");
  const all = [...CURVES.map(([n, preamp, bands]) => ({ id: "b:" + n, name: n, preamp, bands })), ...mine.map((c) => ({ id: "m:" + c.name, ...c }))], cur = all.find((c) => c.preamp === fx.preamp && c.bands.every((b, i) => b === eq[i]));
  const save = () => { const n = name?.trim(); if (!n) return; setSettings({ curves: [...mine.filter((c) => c.name !== n), { name: n, preamp: fx.preamp, bands: eq }].slice(-50) }); setName(undefined); toast(`${n} saved.`, "ok"); };
  return <><PanelTitle text="Tone" reset={() => on(Object.fromEntries(TONE.map((k) => [k, PLAIN[k]])))} off={!changed(fx, TONE)} />
    {off ? <p className="text-muted">{off}</p> : <><Field label="Equalizer"><Select label="Equalizer" value={flat && !fx.preamp ? "flat" : cur?.id ?? "custom"} onChange={(v) => { const c = all.find((x) => x.id === v); if (v === "flat") on({ eq: [], preamp: 0 }); else if (c) on({ eq: [...c.bands], preamp: c.preamp }); }} options={[{ value: "flat", label: "Flat" }, ...all.map((c) => ({ value: c.id, label: c.name, hint: c.id[0] === "m" ? "Saved by you" : undefined })), ...(!cur && !(flat && !fx.preamp) ? [{ value: "custom", label: "Custom" }] : [])]} /></Field>
      <div role="group" aria-label="Equalizer bands" className="flex justify-between rounded-md bg-well px-1.5 py-2">{BANDS.map((b, i) => <div key={b} className="flex w-7 flex-col items-center gap-1"><span className={cx("text-xs tabular-nums", eq[i] ? "text-accent" : "text-faint")}>{eq[i]! > 0 ? "+" : ""}{+eq[i]!.toFixed(1)}</span><Range from={0} aria-label={`${b} Hz`} aria-valuetext={`${eq[i]} dB`} min={-12} max={12} step={0.5} value={eq[i]!} onDoubleClick={() => on({ eq: eq.map((x, j) => (j === i ? 0 : x)) })} onChange={(e) => on({ eq: eq.map((x, j) => (j === i ? +e.target.value : x)) }, "eq" + i)} className="range-v h-28 w-5" /><span className="text-xs text-muted">{b}</span></div>)}</div>
      <Slider label="Preamp" value={fx.preamp} min={-20} max={20} step={0.5} unit="dB" onChange={(preamp) => on({ preamp })} help="Volume before the equalizer. Lower it when you raise bands, to leave room." />
      {name === undefined ? <div className="flex gap-2"><Button kind="quiet" className="-ml-3" off={flat && "Move a band first."} onClick={() => setName("")}><Plus size={14} aria-hidden />Save this curve</Button>{cur?.id[0] === "m" && <Button kind="quiet" onClick={() => setSettings({ curves: mine.filter((c) => c.name !== cur.name) })}>Delete {cur.name}</Button>}</div>
        : <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}><TextBox label="Name of the curve" value={name} onChange={(v) => setName(v.slice(0, 40))} placeholder="Name" /><Button kind="primary" off={!name.trim() && "Enter a name."} onClick={save}>Save</Button><Button kind="quiet" onClick={() => setName(undefined)}>Cancel</Button></form>}</>}
    <div className="space-y-3 border-t border-line pt-3"><Slider label="Bass" value={fx.bass} min={-20} max={20} step={0.5} unit="dB" onChange={(bass) => on({ bass })} off={has("bass")} /><Slider label="Treble" value={fx.treble} min={-20} max={20} step={0.5} unit="dB" onChange={(treble) => on({ treble })} off={has("treble")} />
      <Slider zero="Off" label="Cut below" value={fx.highpass} min={0} max={1000} step={5} unit="Hz" onChange={(highpass) => on({ highpass })} off={has("highpass")} help="A high-pass filter. 80 Hz removes rumble and handling noise from speech." /><Slider zero="Off" label="Cut above" value={fx.lowpass} min={0} max={20000} step={100} unit="Hz" onChange={(lowpass) => on({ lowpass })} off={has("lowpass")} help="A low-pass filter. Softens hiss and harsh sound." /></div></>;
}

function EffectsPage({ fx, on, channels }: FxProps & { channels: number }) {
  const has = useHas(), stereo = (channels >= 2 && !["mono", "left", "right"].includes(fx.layout)) || fx.layout === "stereo";
  return <><PanelTitle text="Effects" reset={() => on(Object.fromEntries(EFFECTS.map((k) => [k, PLAIN[k]])))} off={!changed(fx, EFFECTS)} />
    <Slider zero="Off" label="Reduce noise" value={fx.denoise} min={0} max={40} unit="dB" onChange={(denoise) => on({ denoise })} off={has("afftdn")} help="Lowers steady noise such as hiss, hum or a fan. It's a filter, so it can't separate a voice from music or other voices, and strong settings can sound watery." />
    <Slider zero="Off" label="Soften S sounds" value={Math.round(fx.deess * 100)} min={0} max={100} unit="%" onChange={(v) => on({ deess: v / 100 })} off={has("deesser")} />
    <Slider zero="Off" label="Even out" value={Math.round(fx.even * 100)} min={0} max={100} unit="%" onChange={(v) => on({ even: v / 100 })} off={has("dynaudnorm")} help="Brings quiet passages up and loud ones down over time. Good for recordings where people sit at different distances." />
    <Field label="Compressor" help="Reduces sudden loud moments, so the sound feels more level.">{has("acompressor") ? <span className="text-xs text-faint">{has("acompressor")}</span> : <Switch label="Compressor" checked={fx.compress} onChange={(compress) => on({ compress })} />}</Field>
    {fx.compress && <Disclosure bare title="Compressor settings" summary={`Above ${fx.threshold} dB, ${fx.ratio}:1`}><Slider label="Starts above" value={fx.threshold} neutral={-20} min={-60} max={0} unit="dB" onChange={(threshold) => on({ threshold })} /><Slider label="Strength" value={fx.ratio} neutral={3} min={1} max={20} step={0.5} unit=":1" onChange={(ratio) => on({ ratio })} /><Slider label="Reacts in" value={fx.attack} neutral={10} min={0.1} max={500} step={1} unit="ms" onChange={(attack) => on({ attack })} /><Slider label="Lets go in" value={fx.release} neutral={200} min={10} max={3000} step={10} unit="ms" onChange={(release) => on({ release })} /><Slider label="Volume after" value={fx.makeup} min={0} max={24} step={0.5} unit="dB" onChange={(makeup) => on({ makeup })} /></Disclosure>}
    <Slider zero="Off" label="Limiter" value={fx.limit} min={-20} max={0} step={0.5} unit="dB" onChange={(limit) => on({ limit })} off={has("alimiter")} help="No moment gets louder than this." />
    <div className="space-y-3 border-t border-line pt-3"><Slider zero="Off" label="Fade in" value={fx.fadeIn} min={0} max={15} step={0.1} unit="s" onChange={(fadeIn) => on({ fadeIn })} /><Slider zero="Off" label="Fade out" value={fx.fadeOut} min={0} max={15} step={0.1} unit="s" onChange={(fadeOut) => on({ fadeOut })} /></div>
    <div className="space-y-3 border-t border-line pt-3"><Field label="Channels"><Select label="Channels to use" value={fx.layout} onChange={(v) => on({ layout: v as Fx["layout"], ...(["mono", "left", "right"].includes(v) ? { balance: 0 } : {}) })} options={[{ value: "", label: "As they are" }, { value: "mono", label: "Mix to mono" }, { value: "stereo", label: channels > 2 ? "Mix surround to stereo" : "Stereo" }, { value: "left", label: "Only the left side", off: channels < 2 ? "This track is mono." : undefined }, { value: "right", label: "Only the right side", off: channels < 2 ? "This track is mono." : undefined }, { value: "swap", label: "Swap left and right", off: channels < 2 ? "This track is mono." : channels > 2 ? "Works on stereo." : undefined }]} /></Field>
      <Slider label="Balance" value={Math.round(fx.balance * 100)} min={-100} max={100} step={5} unit="%" onChange={(v) => on({ balance: v / 100 })} off={stereo ? undefined : "Needs a stereo track."} hint={fx.balance ? (fx.balance < 0 ? "Towards the left" : "Towards the right") : undefined} />
      <Slider zero="Off" label="Echo" value={fx.echo} min={0} max={2000} step={10} unit="ms" onChange={(echo) => on({ echo })} off={has("aecho")} hint={fx.echo ? undefined : "Time until the sound repeats."} />{fx.echo > 0 && <Slider label="Echo strength" value={Math.round(fx.decay * 100)} neutral={40} min={5} max={90} unit="%" onChange={(v) => on({ decay: v / 100 })} />}
      <Field label="Play backwards">{has("areverse") ? <span className="text-xs text-faint">{has("areverse")}</span> : <Switch label="Play backwards" checked={fx.reverse} onChange={(reverse) => on({ reverse })} />}</Field></div></>;
}
function SpeedPage({ fx, on, result, video }: FxProps & { result: number; video: boolean }) {
  const has = useHas(), semis = 12 * Math.log2(fx.speed);
  return <><PanelTitle text="Speed and pitch" reset={() => on({ speed: 1, pitch: 0, linked: false })} off={!changed(fx, SPEED)} />
    <Segmented cols={4} label="Common speeds" value={String(fx.speed)} onChange={(v) => on({ speed: +v })} options={[0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2].map((s) => ({ value: String(s), label: `${s}×` }))} />
    <Slider label="Speed" value={fx.speed} neutral={1} min={0.25} max={4} step={0.01} unit="×" onChange={(speed) => on({ speed })} hint={fx.speed !== 1 ? `The result is ${clock(result, 1)} long.` : undefined} />
    <Field label="Pitch follows" help="Like a tape or record: slower is deeper, faster is higher." hint={fx.linked && fx.speed !== 1 ? `Moves the pitch by ${semis > 0 ? "+" : ""}${semis.toFixed(1)} semitones.` : fx.linked ? undefined : "Voices keep their natural pitch."}><Switch label="Pitch follows speed" checked={fx.linked} onChange={(linked) => on({ linked })} /></Field>
    <Slider label="Pitch" value={fx.pitch} min={-12} max={12} step={0.1} unit="st" onChange={(pitch) => on({ pitch })} hint={fx.pitch ? "The length stays the same." : "In semitones. The length stays the same."} off={has("rubberband") && has("atempo")} />
    {video && fx.speed !== 1 && <p className="text-warn">A new speed no longer matches the video this sound comes from.</p>}</>;
}
function ExportPage({ d, on, stream, video, parts, mute, x, timing, fix, command, preset, fate }: { fate: ReactNode; preset: ReactNode; d: Draft; on: (p: Partial<Draft>) => void; stream: MediaFile["streams"][number]; video: boolean; parts: number; mute: boolean; x: ReturnType<typeof useExport>; timing: boolean; fix?: () => void; command?: string }) {
  const formats = useFormats(), a = audioFields(d.audio, (p) => on({ audio: { ...d.audio, ...p } }), stream), copy = d.audio.format === "original";
  return <><PanelTitle text="Export" />
    {(video || (parts > 1 && !mute)) && <Field label="Save as"><Select label="Save as" value={d.save === "parts" && (parts < 2 || mute) ? "file" : d.save} onChange={(v) => on({ save: v as Draft["save"], ...(v === "video" && ["wav", "mp3", "ogg"].includes(d.audio.format) ? { audio: { ...d.audio, format: "original" } } : {}) })} options={[{ value: "file", label: "One audio file" }, ...(parts > 1 && !mute ? [{ value: "parts", label: "A file for each part", hint: `${parts} files` }] : []), ...(video ? [{ value: "video", label: "The video with this sound", hint: "The picture and other tracks are copied" }] : [])]} /></Field>}
    {d.save === "video" && timing && <div className="rounded-md bg-warn-tint px-3 py-2"><p>Cuts and speed changes would move the sound out of step with the picture.</p>{fix && <Button className="mt-2" onClick={fix}>Keep the timing</Button>}</div>}
    <Field label="Format" hint={copy ? "Copied when nothing but the cut changes. Otherwise encoded once in the same format." : undefined}><Select label="Format" value={d.audio.format} onChange={(format) => on({ audio: { ...d.audio, format } })} options={[{ value: "original", label: `Same as the source` }, ...formats]} /></Field>
    {!copy && isLossy(d.audio.format) && a.quality}
    <div className="space-y-3 border-t border-line pt-3">{x.save}</div><div className="border-t border-line pt-3">{fate}</div>
    <Disclosure title="Advanced" summary={copy ? "Command preview" : "Sample rate and channels"}>{!copy && a.advanced}{command && <CommandPreview text={command} />}</Disclosure>{preset}
    {d.save === "file" && <p className="flex items-start gap-2 text-xs text-muted"><ArrowDownToLine size={14} className="mt-px shrink-0" aria-hidden />Every change is applied in one pass, so the sound is encoded only once.</p>}</>;
}
