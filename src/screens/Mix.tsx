import { Music2, Plus, SlidersVertical, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { channels, count, isVideo, lang, langCode, LANGS, of, time, trackName } from "../lib/format";
import { useSound, type Source } from "../lib/sound";
import { attempt, openPaths, toast, useStore } from "../lib/store";
import type { AudioOpts, Focus, MediaFile, Mixer, MixTrack } from "../lib/types";
import { Button, cx, Disclosure, Field, IconButton, NumberBox, Range, Select, Switch } from "../ui/kit";
import { Transport, usePlayerKeys, type Deck } from "../ui/player";
import { Bar, PanelTitle, Slider, Split, TextBox, TimeBox, UndoButtons, useDraft, useHistory, type Tab } from "../ui/shell";
import { follow, Grip, Surface, useZoom, Wave, ZoomButtons } from "../ui/wave";
import { useHas } from "../ui/controls";
import { Fate, Outcome } from "./Export";
import { AUDIO, audioFields, CommandPreview, Footer, isLossy, useExport, useFormats } from "./Operation";

type Page = "track" | "all" | "export";
interface Row extends MixTrack { id: number }
interface Desk { rows: Row[]; master: number; protect: boolean; duck: number; main: number }
interface Draft { page: Page; at: number; seen: string[]; output: Mixer["output"]; lang: string; title: string; audio: AudioOpts }
let nextId = Date.now();
const row = (f: MediaFile, stream: number): Row => { const s = f.streams.find((x) => x.index === stream)!; return { id: ++nextId, path: f.path, stream, gain: 0, mute: false, solo: false, offsetMs: 0, start: 0, end: 0, fadeIn: 0, fadeOut: 0, role: "", lang: langCode(s.lang), title: s.title ?? "" }; };
const FORMAT = { tracks: "original", video: "m4a", audio: "wav" } as const, clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
/** Names the language of a file from its name, so a dubbed track rarely needs it set by hand. */
const guess = (name: string) => Object.entries(LANGS).find(([c, n]) => c !== "und" && new RegExp(`(^|[^a-z])(${n}|${c})([^a-z]|$)`, "i").test(name))?.[0] ?? "und";
export const LangSelect = ({ value, onChange, label = "Language" }: { value: string; onChange: (v: string) => void; label?: string }) => <Select label={label} value={value} onChange={onChange} options={[...Object.entries(LANGS), ...(LANGS[value] ? [] : [[value, lang(value)] as [string, string]])].map(([v, l]) => ({ value: v, label: l }))} />;

export function Mix({ base, targets, focus }: { base: MediaFile; targets: MediaFile[]; focus?: Focus }) {
  const key = `mix:${base.path}`, video = isVideo(base), files = useStore((s) => s.files), find = (p: string) => files.find((f) => f.path === p) ?? targets.find((f) => f.path === p);
  const [d, on] = useDraft<Draft>(key, () => { const output = !video ? "audio" : focus === "dub" ? "tracks" : "video"; return { page: "track", at: 0, seen: [], output, lang: "und", title: "", audio: { ...AUDIO, format: FORMAT[output] } }; });
  const h = useHistory<Desk>("desk:" + base.path, () => ({ rows: [], master: 0, protect: true, duck: 0, main: 0 })), desk = h.v, rows = desk.rows.filter((r) => find(r.path));
  const set = (id: number, p: Partial<Row>, tag?: string) => h.put({ rows: desk.rows.map((r) => (r.id === id ? { ...r, ...p } : r)) }, tag ?? id + Object.keys(p).join());
  // Files opened while this is on screen become tracks.
  useEffect(() => {
    const fresh = targets.filter((f) => !d.seen.includes(f.path));
    if (!fresh.length) return;
    const add = fresh.flatMap((f) => (f.path === base.path ? of(f, "audio") : of(f, "audio").slice(0, 1)).map((s) => { const r = row(f, s.index); return f.path === base.path ? r : { ...r, lang: r.lang === "und" ? guess(f.name) : r.lang }; }));
    h.put({ rows: [...desk.rows, ...add] }, "open");
    on({ seen: [...d.seen, ...fresh.map((f) => f.path)], at: add[add.length - 1]?.id ?? d.at });
  }, [targets.map((f) => f.path).join("|")]);
  const add = async () => { const p = await attempt(api.pick("audio", true)); if (!p?.length) return; const again = p.map(find).filter((f): f is MediaFile => !!f && of(f, "audio").length > 0); if (again.length) h.put({ rows: [...desk.rows, ...again.map((f) => row(f, of(f, "audio")[0]!.index))] }); const fresh = p.filter((x) => !find(x)); if (fresh.length) await openPaths(fresh); };

  const long = (r: MixTrack) => { const f = find(r.path)!; return f.duration ?? f.streams.find((s) => s.index === r.stream)?.duration ?? 0; }, end = (r: MixTrack) => (r.end > 0 ? Math.min(r.end, long(r)) : long(r));
  const total = video ? base.duration ?? 0 : Math.max(0, ...rows.map((r) => r.offsetMs / 1000 + end(r))), length = Math.max(total, 0.1);
  const mix: Mixer = { tracks: rows.map(({ id: _, ...t }) => t), master: desk.master, protect: desk.protect, duck: desk.duck, output: d.output, defaultTrack: Math.max(0, rows.findIndex((r) => r.id === desk.main)), lang: d.lang, title: d.title };
  const solo = rows.some((r) => r.solo), heard = (r: MixTrack) => !r.mute && (!solo || r.solo);
  const heardKey = JSON.stringify([rows.map(({ lang: _, title: __, ...t }) => t), desk.master, desk.protect, desk.duck]);
  const source = useMemo((): Source => ({ key: heardKey, total: length, render: (from, len, ahead) => api.listen({ kind: "mix", mix, from, length: len }, ahead), show: (t) => t, find: (t) => t }), [heardKey, length]);
  const deck = useSound(length, source), z = useZoom(length, deck);
  useEffect(() => () => void api.previewClose(), []);
  useEffect(() => { if (deck.error) toast(deck.error, "bad"); }, [deck.error]);
  usePlayerKeys(deck, (k) => { const r = rows.find((x) => x.id === d.at); if (!r) return false; if (k === "m") set(r.id, { mute: !r.mute }, ""); else if (k === "s") set(r.id, { solo: !r.solo }, ""); else return false; return true; });

  const x = useExport(key, [{ f: base, operation: { op: "mix", mix, audio: d.audio } }]), plan = x.first, exporting = d.page === "export", cur = rows.find((r) => r.id === d.at) ?? rows[0], nameOf = (r: Row) => { const f = find(r.path)!; return r.title.trim() || (r.path === base.path && video ? trackName(f, f.streams.find((s) => s.index === r.stream)!) : f.name); };
  const pages: Tab<Page>[] = [{ id: "track", name: "Track", icon: Music2 }, { id: "all", name: "Mix", icon: SlidersVertical, changed: !!desk.master || !!desk.duck || !desk.protect }, { id: "export", name: "Export", icon: Upload }];
  return <div className="flex h-full flex-col">
    <Bar title={video ? base.name : "Mix audio"} detail={`${time(length)}, ${count(rows.length, "track")}`} tabs={pages} at={d.page} onTab={(page) => on({ page })}><Button onClick={() => void add()}><Plus size={15} aria-hidden />Add audio</Button><UndoButtons h={h} /></Bar>
    <Split label={pages.find((p) => p.id === d.page)!.name} main={<div className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      {video && !exporting && <Picture file={base} deck={deck} />}
      <Transport player={deck} frames={false}><ZoomButtons z={z} /></Transport>
      {rows.length ? <Surface deck={deck} zoom={z} left={168}><ul aria-label="Tracks" className="border-t border-line">{rows.map((r) => <li key={r.id} aria-current={r.id === cur?.id || undefined} onPointerDownCapture={() => r.id !== d.at && on({ at: r.id, ...(exporting ? {} : { page: d.page }) })} className={cx("flex border-b border-line", r.id === cur?.id && "bg-hover")}>
        <div className="flex w-[168px] shrink-0 flex-col justify-center gap-1 py-2 pr-3 pl-2"><button type="button" onClick={() => on({ at: r.id, page: "track" })} data-tip={find(r.path)!.name} className="truncate rounded-sm text-left font-semibold">{nameOf(r)}</button>
          <div className="flex items-center gap-1"><Toggle on={r.mute} label={`Mute ${nameOf(r)}`} text="M" tip="Mute (M)" bad onClick={() => set(r.id, { mute: !r.mute }, "")} /><Toggle on={r.solo} label={`Solo ${nameOf(r)}`} text="S" tip="Hear only this (S)" onClick={() => set(r.id, { solo: !r.solo }, "")} />
            <Range from={0} aria-label={`Volume of ${nameOf(r)}`} data-tip={`${r.gain > 0 ? "+" : ""}${r.gain} dB`} min={-40} max={12} step={0.5} value={Math.max(-40, r.gain)} onDoubleClick={() => set(r.id, { gain: 0 })} onChange={(e) => set(r.id, { gain: +e.target.value })} className="flex-1" /></div></div>
        <Clip r={r} name={nameOf(r)} length={long(r)} end={end(r)} z={z} dull={!heard(r)} on={r.id === cur?.id} onChange={(p) => set(r.id, p)} deck={deck} /></li>)}</ul></Surface>
        : <p className="rounded-lg border border-dashed border-line-strong bg-well p-8 text-center text-muted">Add audio, or drop files anywhere in this window.</p>}
      {video && rows.some((r) => r.path === base.path) && rows.length === 1 && <p className="text-muted">Add the dubbed voice or music to line up with this video.</p>}
      {exporting && <div className="@container">{solo && <p className="mb-3 text-warn">Solo is on, so only {rows.filter(heard).map(nameOf).join(" and ")} will be saved.</p>}<Outcome plan={plan} files={video ? [base] : rows.map((r) => find(r.path)!)} family="" /></div>}
    </div>}>
      {d.page === "track" ? cur ? <TrackPage key={cur.id} r={cur} f={find(cur.path)!} name={nameOf(cur)} length={long(cur)} deck={deck} on={(p, tag) => set(cur.id, p, tag)} output={d.output} main={(desk.main || rows[0]!.id) === cur.id} setMain={() => h.put({ main: cur.id })} drop={() => h.put({ rows: desk.rows.filter((r) => r.id !== cur.id) })} /> : <p className="text-muted">Add a track first.</p>
        : d.page === "all" ? <AllPage desk={desk} on={(p) => h.put(p, Object.keys(p).join())} rows={rows} separate={d.output === "tracks"} />
        : <ExportPage {...{ d, on, video, x, rows }} main={desk.main || (rows[0]?.id ?? 0)} setMain={(main) => h.put({ main })} nameOf={nameOf} src={cur ? find(cur.path)!.streams.find((s) => s.index === cur.stream)! : of(base, "audio")[0]!} />}
    </Split>
    <Footer wide op="mix" {...x} n={1} plan={plan} next={exporting ? undefined : { label: "Review export", run: () => { if (deck.playing) deck.pause(); on({ page: "export" }); } }} /></div>;
}
const Toggle = ({ on, label, text, tip, bad, onClick }: { on: boolean; label: string; text: string; tip: string; bad?: boolean; onClick: () => void }) => <button type="button" aria-pressed={on} aria-label={label} data-tip={tip} onClick={onClick} className={cx("flex size-6 shrink-0 items-center justify-center rounded-sm border text-xs font-semibold", on ? (bad ? "border-bad bg-bad-tint text-bad" : "border-accent bg-accent text-on-accent") : "border-line-strong bg-raised text-muted hover:bg-hover")}>{text}</button>;

/** One track on the shared timeline. Dragging it changes when it starts. */
function Clip({ r, name, length, end, z, dull, on, onChange, deck }: { on: boolean; r: Row; name: string; length: number; end: number; z: ReturnType<typeof useZoom>; dull: boolean; onChange: (p: Partial<Row>) => void; deck: Deck }) {
  const off = r.offsetMs / 1000, move = (ms: number) => onChange({ offsetMs: clamp(Math.round(ms), -36e5, 36e5) }), lane = useRef<HTMLDivElement>(null);
  return <div ref={lane} data-lane data-span={z.span} className="relative h-16 min-w-0 flex-1 touch-none overflow-hidden" onPointerDown={(e) => { if (e.button) return; const r = e.currentTarget.getBoundingClientRect(); if (deck.playing) deck.pause(); deck.seek(z.from + ((e.clientX - r.left) / r.width) * z.span); }}>
    <div tabIndex={0} role="slider" aria-label={`Start of ${name}`} aria-valuenow={r.offsetMs} aria-valuemin={-36e5} aria-valuemax={36e5} aria-valuetext={`${r.offsetMs} milliseconds`} data-tip="Drag to move in time" className={cx("absolute inset-y-1 cursor-grab touch-none rounded-md border outline-offset-0! active:cursor-grabbing", dull ? "border-dashed border-line-strong bg-well opacity-60" : on ? "border-accent bg-raised" : "border-line-strong bg-raised")} style={{ left: z.pct(off + r.start), width: z.wide(Math.max(0.01, end - r.start)) }}
      onKeyDown={(e) => { const s = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (s) { e.preventDefault(); e.stopPropagation(); move(r.offsetMs + s * (e.shiftKey ? 100 : 10)); } }}
      onPointerDown={(e) => { if (e.button) return; e.stopPropagation(); const w = lane.current!.getBoundingClientRect().width, x0 = e.clientX, span = z.span; if (deck.playing) deck.pause(); let moved = false; follow(e, (m) => { if (!moved && Math.abs(m.clientX - x0) < 3) return; moved = true; move(r.offsetMs + ((m.clientX - x0) / w) * span * 1000); }, () => { if (!moved) { const b = lane.current!.getBoundingClientRect(); deck.seek(z.from + ((x0 - b.left) / b.width) * span); } }); }}>
      <Grip dim={!on} side="start" at={r.start} max={length} label={`First moment used of ${name}`} onMove={(t) => onChange({ start: clamp(t, 0, end - 0.05) })} /><Grip dim={!on} side="end" at={end} max={length} label={`Last moment used of ${name}`} onMove={(t) => { const n = clamp(t, r.start + 0.05, length); onChange({ end: n >= length - 0.005 ? 0 : n }); }} /></div>
    <Wave path={r.path} track={r.stream} length={length} from={z.from - off} to={z.to - off} part={{ start: r.start, end }} gain={10 ** (r.gain / 20)} quiet={dull} className="pointer-events-none absolute! inset-y-1 inset-x-0" /></div>;
}

function TrackPage({ r, f, name, length, deck, on, output, main, setMain, drop }: { r: Row; f: MediaFile; name: string; length: number; deck: Deck; on: (p: Partial<Row>, tag?: string) => void; output: Mixer["output"]; main: boolean; setMain: () => void; drop: () => void }) {
  const list = of(f, "audio"), s = f.streams.find((x) => x.index === r.stream)!, nudge = (ms: number) => on({ offsetMs: clamp(r.offsetMs + ms, -36e5, 36e5) });
  return <><div className="flex h-8 items-center"><h2 className="mr-auto truncate text-lg font-semibold" data-tip={f.name}>{name}</h2><IconButton label="Remove this track" onClick={drop}><Trash2 size={16} /></IconButton></div>
    <p className="text-xs text-muted">{[f.name, channels(s.channels)].filter(Boolean).join(", ")}</p>
    {list.length > 1 && <Field label="Use"><Select label="Track to use" value={String(r.stream)} onChange={(v) => on({ stream: +v })} options={list.map((x) => ({ value: String(x.index), label: trackName(f, x) }))} /></Field>}
    <Slider label="Volume" value={r.gain} min={-60} max={30} step={0.5} unit="dB" onChange={(gain) => on({ gain })} />
    <Field label="This is" help="Lets music get quieter while someone speaks. Set how much under Mix."><Select label="Kind of sound" value={r.role} onChange={(v) => on({ role: v as Row["role"] })} options={[{ value: "", label: "Any sound" }, { value: "voice", label: "Speech" }, { value: "music", label: "Background music" }]} /></Field>
    <div className="border-t border-line pt-3"><Field label="Starts" hint={r.offsetMs ? `Moved ${Math.abs(r.offsetMs) / 1000} s ${r.offsetMs > 0 ? "later" : "earlier. What falls before the start is cut"}.` : "Where it is in its own file."}><NumberBox label="Offset in milliseconds" value={r.offsetMs} min={-36e5} max={36e5} step={10} unit="ms" onChange={(v) => on({ offsetMs: Math.round(v) })} />{r.offsetMs !== 0 && <Button kind="quiet" onClick={() => on({ offsetMs: 0 })}>Reset</Button>}</Field>
      <div className="mt-2 grid grid-cols-4 gap-1.5">{[-100, -10, 10, 100].map((n) => <Button key={n} className="px-0! tabular-nums" aria-label={`${Math.abs(n)} ms ${n < 0 ? "earlier" : "later"}`} onClick={() => nudge(n)}>{n > 0 ? "+" : "−"}{Math.abs(n)}</Button>)}</div>
      <Button kind="quiet" className="mt-1 -ml-3" onClick={() => on({ offsetMs: Math.round((deck.clock.t - r.start) * 1000) })}>Start at the playhead</Button></div>
    <Field label="Part used"><TimeBox label="First moment used" value={r.start} onChange={(t) => on({ start: clamp(t, 0, (r.end || length) - 0.05) })} /><span className="px-2 text-muted">to</span><TimeBox label="Last moment used" value={r.end || length} onChange={(t) => on({ end: t >= length - 0.005 ? 0 : Math.max(r.start + 0.05, t) })} /></Field>
    <Slider zero="Off" label="Fade in" value={r.fadeIn} min={0} max={15} step={0.1} unit="s" onChange={(fadeIn) => on({ fadeIn })} /><Slider zero="Off" label="Fade out" value={r.fadeOut} min={0} max={15} step={0.1} unit="s" onChange={(fadeOut) => on({ fadeOut })} />
    {output === "tracks" && <div className="space-y-3 border-t border-line pt-3"><Field label="Language"><LangSelect value={r.lang} onChange={(v) => on({ lang: v })} /></Field><Field label="Track name"><TextBox label="Track name" value={r.title} onChange={(title) => on({ title })} placeholder={r.lang !== "und" ? lang(r.lang) : "None"} /></Field><Field label="Plays first" help="The default track. Players start with it unless someone picks another."><Switch label="Plays first" checked={main} onChange={setMain} /></Field></div>}</>;
}
function AllPage({ desk, on, rows, separate }: { desk: Desk; on: (p: Partial<Desk>) => void; rows: Row[]; separate: boolean }) {
  const has = useHas(), missing = [rows.some((r) => r.role === "voice") ? "" : "Speech", rows.some((r) => r.role === "music") ? "" : "Background music"].filter(Boolean);
  return <><PanelTitle text="Mix" reset={() => on({ master: 0, protect: true, duck: 0 })} off={!desk.master && desk.protect && !desk.duck} />
    <Slider label="Overall volume" value={desk.master} min={-40} max={20} step={0.5} unit="dB" onChange={(master) => on({ master })} />
    <Field label="Prevent clipping" help="Several tracks together can get too loud and distort. This lowers only those moments."><Switch label="Prevent clipping" checked={desk.protect} onChange={(protect) => on({ protect })} /></Field>
    <Slider zero="Off" label="Lower music under speech" value={desk.duck} min={0} max={30} unit="dB" onChange={(duck) => on({ duck })} off={has("sidechaincompress")} hint={missing.length ? <span className={desk.duck ? "text-warn" : undefined}>Mark a track as {missing.join(" and another as ")} for this to work.</span> : "The music comes back when the speech pauses."} />
    {separate && <p className="text-muted">Tracks are saved separately, so the overall volume isn't used. Clipping protection applies to each track that changes.</p>}</>;
}
function ExportPage({ d, on, video, x, rows, main, setMain, nameOf, src }: { d: Draft; on: (p: Partial<Draft>) => void; video: boolean; x: ReturnType<typeof useExport>; rows: Row[]; main: number; setMain: (id: number) => void; nameOf: (r: Row) => string; src: MediaFile["streams"][number] }) {
  const formats = useFormats(), a = audioFields(d.audio, (p) => on({ audio: { ...d.audio, ...p } }), src), copy = d.audio.format === "original";
  return <><PanelTitle text="Export" />
    {video && <Field label="Save as"><Select label="Save as" value={d.output} onChange={(v) => on({ output: v as Mixer["output"], audio: { ...d.audio, format: FORMAT[v as Mixer["output"]] } })} options={[{ value: "tracks", label: "Video with separate tracks", hint: "People can switch between them" }, { value: "video", label: "Video with one mixed track" }, { value: "audio", label: "Audio file" }]} /></Field>}
    {d.output === "tracks" && rows.length > 1 && <Field label="Plays first"><Select label="Track that plays first" value={String(main)} onChange={(v) => setMain(+v)} options={rows.map((r) => ({ value: String(r.id), label: nameOf(r), hint: lang(r.lang) }))} /></Field>}
    {d.output === "video" && <><Field label="Language"><LangSelect value={d.lang} onChange={(v) => on({ lang: v })} /></Field><Field label="Track name"><TextBox label="Name of the mixed track" value={d.title} onChange={(title) => on({ title })} placeholder="None" /></Field></>}
    <Field label="Sound format" hint={copy ? "Tracks you only moved or named are copied. Others are encoded once." : undefined}><Select label="Sound format" value={d.audio.format} onChange={(format) => on({ audio: { ...d.audio, format } })} options={[...(d.output === "tracks" ? [{ value: "original", label: "Same as the source" }] : []), ...formats]} /></Field>
    {!copy && isLossy(d.audio.format) && a.quality}<div className="space-y-3 border-t border-line pt-3">{x.save}</div><div className="border-t border-line pt-3"><Fate plan={x.first} files={[]} problem={x.answers?.[0]?.error?.message} /></div>
    <Disclosure title="Advanced" summary={copy ? "Command preview" : "Sample rate and channels"}>{!copy && a.advanced}{x.first && <CommandPreview text={x.first.command} />}</Disclosure></>;
}

/** The silent picture, kept in step with the sound. */
export function Picture({ file: f, deck }: { file: MediaFile; deck: Deck }) {
  const v = useRef<HTMLVideoElement>(null), [src, setSrc] = useState<string>(), [still, setStill] = useState<string>(), [stills, setStills] = useState(false), live = useRef({ at: 0, busy: false, on: true }).current, s = of(f, "video")[0]!;
  useEffect(() => { live.on = true; api.previewOpen(f.path).then((u) => live.on && setSrc(u), () => live.on && setStills(true)); return () => { live.on = false; }; }, [f.path]);
  useEffect(() => {
    // Without a picture the window can play, single frames follow as fast as they can be made.
    const frame = async () => { if (live.busy) return; live.busy = true; try { let t = -1; while (live.on && t !== deck.clock.t) { t = deck.clock.t; const u = await api.previewFrame(f.path, t); if (live.on) setStill(u); if (deck.playing) break; } } catch { /* the next move asks again */ } finally { live.busy = false; } };
    const sync = () => { const el = v.current, t = deck.clock.t; if (stills) { void frame(); return; } if (el && el.readyState && Math.abs(el.currentTime - t) > (el.paused ? 0.01 : 0.15) && !el.seeking) el.currentTime = t; };
    sync();
    return deck.clock.on(sync);
  }, [stills, src, deck.playing, deck.clock]);
  useEffect(() => { const el = v.current; if (!el || stills) return; if (deck.playing && !deck.busy) void el.play().catch(() => {}); else el.pause(); }, [deck.playing, deck.busy, stills]);
  return <div className="relative flex min-h-32 flex-1 basis-40 items-center justify-center overflow-hidden rounded-lg bg-[#0c0c0f]" style={{ maxHeight: 420 }}>{stills ? still && <img src={still} alt="" className="absolute inset-0 h-full w-full object-contain" /> : <video ref={v} src={src} muted playsInline disablePictureInPicture preload="auto" className="absolute inset-0 h-full w-full object-contain" onLoadedMetadata={(e) => { if (!e.currentTarget.videoWidth) setStills(true); else e.currentTarget.currentTime = deck.clock.t; }} onError={() => src && setStills(true)} aria-label={`Picture, ${s.viewWidth} by ${s.viewHeight}`} />}</div>;
}
