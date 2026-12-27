import { Check, LoaderCircle, TriangleAlert, X } from "lucide-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, asError } from "../lib/api";
import { channels, codec, count, lang, of, size, streamDetail, time, trackName } from "../lib/format";
import { attempt, checkHardware, useStore } from "../lib/store";
import type { Encode, MediaFile, Opt, Plan, Request, Sample, Setting, Sound, VideoView } from "../lib/types";
import { OptList } from "../ui/controls";
import { Button, Checkbox, cx, Disclosure, Field, IconButton, NumberBox, Range, Segmented, Select, Switch, type Option } from "../ui/kit";
import { Lanes } from "../ui/media";
import { QualityNote } from "./Operation";

export const MB = 1024 ** 2;
export type Preset = "original" | "best" | "balanced" | "smaller" | "fast" | "size" | "custom";
export interface Target { container: string; preset: Preset; encode: Encode; sound: Sound; hdr?: "" | "sdr" }
export const ENCODE: Encode = { copy: false, processor: "auto", family: "h264", mode: "quality", level: 60, native: null, kbps: 5000, target: 25 * MB, speed: 3, fps: 0, pixFmt: "", profile: "", tier: "", twoPass: true, extra: [] };
export const SOUND: Sound = { mode: "auto", format: "", kbps: 0, channels: 0, tracks: null };
const PRESETS: Record<Exclude<Preset, "custom">, { label: string; hint: string; set: Partial<Encode> }> = {
  original: { label: "Keep original", hint: "Copied without loss. Edits to the picture need encoding", set: { copy: true, mode: "quality", level: 70, speed: 3 } },
  best: { label: "Best quality", hint: "Hard to tell from the original. Slow", set: { copy: false, mode: "quality", level: 85, speed: 2 } },
  balanced: { label: "Balanced", hint: "Good quality at a sensible size", set: { copy: false, mode: "quality", level: 60, speed: 3 } },
  smaller: { label: "Smaller file", hint: "Some detail is lost", set: { copy: false, mode: "quality", level: 35, speed: 2 } },
  fast: { label: "Fast", hint: "Uses the graphics card when it can. Larger file", set: { copy: false, mode: "quality", level: 60, speed: 5 } },
  size: { label: "Fit a file size", hint: "Choose how many megabytes", set: { copy: false, mode: "size", speed: 3 } },
};
export const usePreset = (e: Encode, preset: Exclude<Preset, "custom">): Encode => ({ ...e, native: null, ...PRESETS[preset].set });

const TYPES: Record<string, { label: string; hint: string }> = {
  mp4: { label: "MP4", hint: "Plays on almost everything" }, mkv: { label: "MKV", hint: "Holds every kind of track" }, mov: { label: "MOV", hint: "For Final Cut Pro and QuickTime" },
  webm: { label: "WebM", hint: "For websites" }, avi: { label: "AVI", hint: "For older players" }, ts: { label: "MPEG-TS", hint: "For TV boxes and streaming" },
};
const FAMILY: Record<string, string> = { h264: "Plays everywhere", hevc: "About 40% smaller than H.264. Needs a newer device", av1: "Smallest. Slow to create", vp9: "For the web", prores: "For editing. Very large", mpeg4: "For old players" };
const NEEDS: Record<string, string[]> = { h264: ["libx264"], hevc: ["libx265"], av1: ["libsvtav1", "libaom-av1"], vp9: ["libvpx-vp9"], prores: ["prores_ks"], mpeg4: ["mpeg4"] };
const DEFAULT_FAMILY: Record<string, string> = { webm: "vp9", avi: "h264" };
const HOLDS: Record<string, string[]> = { mp4: ["h264", "hevc", "av1", "vp9", "mpeg4"], mkv: ["h264", "hevc", "av1", "vp9", "prores", "mpeg4"], mov: ["h264", "hevc", "prores", "mpeg4"], webm: ["vp9", "av1"], avi: ["h264", "mpeg4"], ts: ["h264", "hevc"] };
const SOUNDS: Record<string, string[]> = { mp4: ["m4a", "mp3", "opus", "alac", "flac"], mkv: ["m4a", "mp3", "opus", "ogg", "flac", "wav"], mov: ["m4a", "mp3", "alac", "wav"], webm: ["opus", "ogg"], avi: ["mp3", "wav"], ts: ["m4a", "mp3"] };
const SOUND_NAME: Record<string, string> = { m4a: "AAC", mp3: "MP3", opus: "Opus", ogg: "Vorbis", flac: "FLAC", alac: "Apple Lossless", wav: "WAV" };
const PIX: Record<string, string> = { yuv420p: "8-bit, 4:2:0 (plays everywhere)", yuv420p10le: "10-bit, 4:2:0", yuv422p: "8-bit, 4:2:2", yuv444p: "8-bit, 4:4:4", yuv422p10le: "10-bit, 4:2:2", yuv444p10le: "10-bit, 4:4:4" };
const MAKER: Record<string, string> = { amf: "AMD graphics", nvenc: "NVIDIA graphics", qsv: "Intel graphics" };
const SPEED = ["Slowest, smallest file", "Slow", "Medium", "Fast", "Fastest, larger file"];

/** Which named quality these settings are. */
export const presetOf = (e: Encode): Preset => (Object.keys(PRESETS) as Exclude<Preset, "custom">[]).find((k) => e.native === null && Object.entries(PRESETS[k].set).every(([a, b]) => e[a as keyof Encode] === b)) ?? (e.copy ? "original" : e.mode === "size" ? "size" : "custom");

type Props = { fixed?: boolean; d: Target; on: (p: Partial<Target>) => void; view?: VideoView | null; files: MediaFile[]; join?: boolean };
/** The choices most people need. */
export function TargetFields({ d, on, view, files, join, fixed }: Props) {
  const engine = useStore((s) => s.engine), e = d.encode, enc = (p: Partial<Encode>) => on({ encode: { ...e, ...p } });
  const has = (f: string) => !engine || NEEDS[f]!.some((x) => engine.encoders.includes(x));
  const container = (c: string) => on({ container: c, encode: { ...e, profile: "", tier: "", pixFmt: "", family: HOLDS[c]!.includes(e.family) ? e.family : (DEFAULT_FAMILY[c] ?? "h264") }, sound: SOUNDS[c]!.includes(d.sound.format) ? d.sound : { ...d.sound, format: "" } });
  const presets: Option[] = (Object.keys(PRESETS) as Exclude<Preset, "custom">[]).map((k) => ({ value: k, label: PRESETS[k].label, hint: k === "original" && join ? "Joins without encoding when the files match" : PRESETS[k].hint }));
  if (d.preset === "custom") presets.push({ value: "custom", label: "Custom", hint: "Set under Advanced" });
  const encodes = !e.copy || view?.encodes, sound = !files.length || files.some((f) => of(f, "audio").length), hdr = files.map((f) => of(f, "video")[0]?.hdr).find(Boolean);
  return <>
    {!fixed && <Field label="File type" hint={TYPES[d.container]!.hint + "."}><Select label="File type" value={d.container} onChange={container} options={Object.entries(TYPES).map(([value, x]) => ({ value, ...x }))} /></Field>}
    <Field label="Quality" hint={d.preset !== "size" && !(e.copy && view?.why) ? PRESETS[d.preset as "best"]?.hint && PRESETS[d.preset as "best"].hint + "." : undefined}><Select label="Quality" value={d.preset} onChange={(v) => v !== "custom" && on({ preset: v as Preset, encode: usePreset(e, v as "best") })} options={presets} /></Field>
    {e.copy && view?.encodes && view.why && <div role="note" className="flex items-start gap-2 rounded-md bg-warn-tint px-3 py-2"><TriangleAlert size={15} className="mt-0.5 shrink-0 text-warn" aria-hidden /><p className="min-w-0"><span className="block font-semibold">The original can't be kept as it is</span><span className="text-muted">{view.why} High quality is used.</span></p></div>}
    {d.preset === "size" && <SizeField e={e} on={enc} files={files} view={view} join={join} />}
    {encodes && <Field label="Video format" hint={FAMILY[e.family] + "."}><Select label="Video format" value={e.family} onChange={(family) => enc({ family, profile: "", tier: "", pixFmt: "", native: null, ...(family === "prores" ? { mode: "quality" } : {}) })} options={HOLDS[d.container]!.map((f) => ({ value: f, label: codec(f), hint: FAMILY[f], off: has(f) ? undefined : "The installed FFmpeg can't create this." }))} /></Field>}
    {(hdr || !files.length) && !join && <Field label="HDR colours" hint={hdr ? `This video is ${hdr}.` : "Only matters for HDR videos."}><Select label="HDR colours" value={d.hdr ?? ""} onChange={(v) => on({ hdr: v as "sdr" })} options={[{ value: "", label: "Keep when the format can", hint: "H.265, AV1 and VP9 in 10-bit" }, { value: "sdr", label: "Convert for ordinary screens", hint: "Some brightness detail is lost" }]} /></Field>}
    {sound && <Field label="Audio"><Select label="Audio" value={d.sound.mode} onChange={(mode) => on({ sound: { ...d.sound, mode: mode as Sound["mode"] } })} options={[{ value: "auto", label: "Keep", hint: "Copied when possible" }, { value: "convert", label: "Convert", hint: "Choose the format under Advanced" }, { value: "none", label: "Remove", hint: "The video plays silently" }]} /></Field>}
  </>;
}
function SizeField({ e, on, files, view, join }: { e: Encode; on: (p: Partial<Encode>) => void; files: MediaFile[]; view?: VideoView | null; join?: boolean }) {
  const [gb, setGb] = useState(e.target >= 1024 * MB), unit = gb ? 1024 * MB : MB, source = files.reduce((n, f) => (join || files.length === 1 ? n + f.size : Math.max(n, f.size)), 0);
  return <Field label="Target size" help="MediaKit works out the bitrate and aims slightly below this size. The result can still differ a little."
    hint={<>{files.length > 1 && !join ? "For each file." : (source > 0 && `The original is ${size(source)}.`)}{view?.suggest && ` At this size, ${view.suggest}p would look better.`}</>}>
    <div className="flex flex-wrap items-center gap-2"><NumberBox className="w-20" label="Target size" value={e.target / unit} min={0.05} step={gb ? 0.1 : 1} onChange={(v) => on({ target: v * unit })} /><Segmented label="Unit" value={gb ? "gb" : "mb"} onChange={(v) => setGb(v === "gb")} options={[{ value: "mb", label: "MB" }, { value: "gb", label: "GB" }]} /></div></Field>;
}

/** Everything else, shown only where the chosen encoder supports it. */
export function AdvancedFields({ d, on, view, files, join }: Props) {
  const e = d.encode, s = d.sound, enc = (p: Partial<Encode>) => on({ preset: "custom", encode: { ...e, copy: false, ...p } }), snd = (p: Partial<Sound>) => on({ sound: { ...s, ...p } });
  const expert = useStore((x) => x.settings.expert), hw = useStore((x) => x.hardware), list = files.length === 1 ? of(files[0]!, "audio") : [], src = of(files[0]!, "video")[0];
  useEffect(() => { void checkHardware(); }, []);
  const auto = (v: string): Option => ({ value: "", label: v }), lossy = ["", "m4a", "mp3", "opus", "ogg"].includes(s.format);
  const q = view?.native, fps = src?.fps ? +src.fps.toFixed(2) : 0, rates = [24, 25, 30, 50, 60];
  return <>
    {!view?.encodes ? <p className="text-muted">Video is copied, so there are no encoding settings.</p> : <>
      <Field label="Encoder" help="The CPU gives the smallest files. A graphics card is faster."><Select label="Encoder" value={e.processor} onChange={(processor) => enc({ processor })} options={[{ value: "auto", label: "Automatic", hint: view.encoderLabel }, { value: "cpu", label: "CPU" }, ...(hw ?? []).filter((h) => h.family === e.family).map((h) => ({ value: h.api, label: MAKER[h.api]!, off: h.works ? undefined : `This computer can't encode ${codec(h.family)} this way.` }))]} /></Field>
      {view.encoder !== "prores_ks" && <Field label="Encoding speed"><Select label="Encoding speed" value={String(e.speed)} onChange={(v) => enc({ speed: +v })} options={SPEED.map((label, i) => ({ value: String(i + 1), label }))} /></Field>}
      {view.modes.length > 1 && <Field label="Control by"><Segmented label="Control by" value={e.mode} onChange={(mode) => (mode === "size" ? on({ preset: "size", encode: usePreset(e, "size") }) : enc({ mode: mode as Encode["mode"] }))} options={[{ value: "quality", label: "Quality" }, { value: "bitrate", label: "Bitrate" }, { value: "size", label: "Size" }]} /></Field>}
      {e.mode === "quality" && q && <Field label={q.name} help="The encoder's own quality number. Lower looks better and makes a larger file."><Range aria-label={q.name} min={q.min} max={q.max} step={1} value={q.value} onChange={(x) => enc({ native: +x.target.value })} className="flex-1" /><span className="w-9 text-right tabular-nums">{q.value}</span></Field>}
      {e.mode === "bitrate" && <Field label="Video bitrate"><NumberBox label="Video bitrate" value={e.kbps} min={20} max={400000} step={100} unit="kbps" className="w-36" onChange={(kbps) => enc({ kbps })} /></Field>}
      {e.mode !== "quality" && view.canTwoPass && <Field label="Two passes" help="Looks at the whole video first, so the size is more accurate and quality is more even. Takes longer."><Switch label="Two passes" checked={e.twoPass} onChange={(twoPass) => on({ encode: { ...e, twoPass } })} /></Field>}
      <Field label="Frame rate"><Select label="Frame rate" value={String(e.fps)} onChange={(v) => enc({ fps: +v })} options={[{ value: "0", label: join ? "Highest of the files" : `Same as source${fps ? ` (${fps})` : ""}` }, ...[...new Set([...rates, ...(e.fps ? [e.fps] : [])])].sort((a, b) => a - b).map((r) => ({ value: String(r), label: String(r) }))]} /></Field>
      {view.pixFmts.length > 1 && <Field label="Pixel format" help="How finely colour is stored. Automatic keeps 10-bit and HDR when the format can."><Select label="Pixel format" value={e.pixFmt} onChange={(pixFmt) => enc({ pixFmt, profile: "" })} options={[auto("Automatic"), ...view.pixFmts.map((p) => ({ value: p, label: PIX[p] ?? p }))]} /></Field>}
      {view.profiles.length > 0 && <Field label="Profile"><Select label="Profile" value={e.profile} onChange={(profile) => enc({ profile })} options={[auto("Automatic"), ...view.profiles.map((p) => ({ value: p, label: p === "hq" || p === "lt" ? p.toUpperCase() : p[0]!.toUpperCase() + p.slice(1) }))]} /></Field>}
      {view.tiers.length > 0 && <Field label="Level" help="Limits for older devices. Only levels that fit this picture size are listed."><Select label="Level" value={e.tier} onChange={(tier) => enc({ tier })} options={[auto("Automatic"), ...view.tiers.map((p) => ({ value: p, label: p }))]} /></Field>}
      {expert && <Encoder encoder={view.encoder} name={view.encoderLabel} extra={e.extra} onChange={(extra) => on({ encode: { ...e, extra } })} />}</>}
    {s.mode !== "none" && <>
      {list.length > 1 && !join && <Field label="Audio tracks"><ul className="w-full border-t border-line">{list.map((x) => { const all = s.tracks ?? list.map((y) => y.index); return <li key={x.index} className="border-b border-line py-1.5"><Checkbox checked={all.includes(x.index)} onChange={(v) => snd({ tracks: v ? [...all, x.index] : all.filter((y) => y !== x.index) })}><span className="min-w-0 flex-1 truncate">{trackName(files[0]!, x)}</span><span className="text-xs text-muted">{x.lang && x.title ? lang(x.lang) : streamDetail(x)}</span></Checkbox></li>; })}</ul></Field>}
      {(s.mode === "convert" || view?.encodes) && <>
        <Field label="Audio format" hint={s.mode === "auto" ? "Used only for tracks that can't be copied." : undefined}><Select label="Audio format" value={s.format} onChange={(format) => snd({ format })} options={[auto("Automatic"), ...SOUNDS[d.container]!.map((f) => ({ value: f, label: SOUND_NAME[f]! }))]} /></Field>
        {lossy && <Field label="Audio bitrate"><Select label="Audio bitrate" value={String(s.kbps)} onChange={(v) => snd({ kbps: +v })} options={[{ value: "0", label: "Automatic" }, ...[64, 96, 128, 160, 192, 256, 320].map((k) => ({ value: String(k), label: `${k} kbps` }))]} /></Field>}
        {s.mode === "convert" && <Field label="Channels"><Select label="Channels" value={String(s.channels)} onChange={(v) => snd({ channels: +v })} options={[{ value: "0", label: "Same as source" }, { value: "2", label: channels(2) }, { value: "1", label: channels(1) }]} /></Field>}</>}</>}
  </>;
}

/** Every option of the chosen encoder that MediaKit doesn't set itself. */
function Encoder({ encoder, name, extra, onChange }: { encoder: string; name: string; extra: Setting[]; onChange: (s: Setting[]) => void }) {
  const [list, setList] = useState<Opt[]>(), [error, setError] = useState<string>(), values = Object.fromEntries(extra.map((s) => [s.name, s.value]));
  useEffect(() => { let live = true; setList(undefined); setError(undefined); api.tunable(encoder).then((x) => live && setList(x), (e) => live && setError(asError(e).message)); return () => { live = false; }; }, [encoder]);
  const lost = list ? extra.filter((s) => !list.some((o) => o.name === s.name && o.usable)) : [];
  return <Disclosure bare title="Expert encoder settings" summary={extra.length ? `${extra.length} changed` : name}>{error ? <p className="text-bad">{error}</p> : !list ? <p className="text-muted">Reading the settings.</p> : <>
    {lost.length > 0 && <div className="rounded-md bg-warn-tint px-3 py-2"><p>{name} doesn't have: {lost.map((s) => s.name).join(", ")}.</p><Button className="mt-2" onClick={() => onChange(extra.filter((s) => !lost.includes(s)))}>Remove these</Button></div>}
    <p className="text-xs text-muted">For people who know this encoder. Values are checked for type and range. Quality, bitrate, preset and profile are set above.</p><OptList options={list} values={values} onChange={(v) => onChange(Object.entries(v).map(([name, value]) => ({ name, value })))} /></>}</Disclosure>;
}

export function Changes({ plan }: { plan: Plan }) {
  return <div><h3 className="mb-1 font-semibold">What happens</h3><ul className="space-y-1">{plan.changes.map((c) => <li key={c} className="flex items-start gap-2"><Check size={14} className="mt-[3px] shrink-0 text-muted" aria-hidden /><span className="min-w-0">{c}</span></li>)}</ul>
    {plan.warnings.length > 0 && <ul className="mt-2.5 space-y-1.5">{plan.warnings.map((w) => <li key={w} className="flex items-start gap-2 text-muted"><TriangleAlert size={14} className="mt-[3px] shrink-0 text-warn" aria-label="Note" /><span className="min-w-0">{w}</span></li>)}</ul>}</div>;
}
/** The facts that decide whether an export is right. They stay beside the preview while the settings scroll. */
export function Outcome({ plan, files, family }: { plan?: Plan | null; files: MediaFile[]; family: string }) {
  if (!plan) return null;
  const v = plan.video, before = files.reduce((n, f) => n + f.size, 0), saved = before && !plan.images ? 1 - plan.size / before : 0, how = (k: "video" | "audio") => plan.lanes.filter((l) => l.kind === k), src = files[0] && of(files[0], "video")[0];
  const heard = how("audio"), named = heard.find((l) => l.outcome !== "remove"), word = !heard.length ? "None" : heard.every((l) => l.outcome === "remove") ? "Removed" : heard.some((l) => l.outcome === "convert" || l.outcome === "add") ? "Converted" : "Copied";
  const rows: [string, string, string?][] = [["File type", plan.ext ? plan.ext.toUpperCase() : "Pictures"]];
  if (v) rows.push(["Video", v.encodes ? `${codec(family)}, re\u2011encoded` : `${src ? codec(src.codec) : "Video"}, copied`], ["Picture", `${v.width} × ${v.height}, ${+v.fps.toFixed(2)} fps`], ["Audio", word]); else if (named) rows.push(["Audio", word, named.detail]);
  if (plan.images) rows.push(["Pictures", plan.images === 1 ? "1" : `About ${plan.images.toLocaleString("en")}`]); else rows.push(["Length", plan.duration ? time(plan.duration) : "Unknown"]);
  if (!plan.blocked) rows.push(["Estimated size", size(plan.size), Math.abs(saved) > 0.02 ? `${Math.round(Math.abs(saved) * 100)}% ${saved > 0 ? "smaller" : "larger"} than the original` : undefined]);
  return <dl aria-label="Result" className="grid shrink-0 grid-cols-[repeat(auto-fit,minmax(118px,1fr))] gap-x-4 gap-y-1.5 border-t border-line pt-2.5 pb-1 tabular-nums">{rows.map(([a, b, c]) => <div key={a} className="min-w-0"><dt className="text-xs text-muted">{a}</dt><dd className="truncate font-semibold" data-tip={c ?? (b.length > 18 ? b : undefined)}>{b}</dd></div>)}</dl>;
}
/** What happens to every track, and how good the result will be. */
export function Fate({ plan, files, problem, children }: { plan?: Plan | null; files: MediaFile[]; problem?: string; children?: ReactNode }) {
  if (!plan) return <p className="flex items-start gap-2 text-muted"><TriangleAlert size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden />{problem ?? "Checking what this will do."}</p>;
  return <div className="space-y-4">{plan.blocked ? <div role="alert" className="rounded-md bg-warn-tint px-3 py-2.5"><p className="flex items-start gap-2 font-semibold"><TriangleAlert size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden />{plan.blocked}</p>{children}</div> : <div className="-mt-3"><QualityNote plan={plan} /></div>}<Changes plan={plan} />
    <div><h3 className="mb-2 font-semibold">{files.length > 1 ? "Files" : "Tracks"}</h3><Lanes plan={plan} total={plan.total} timed={files.length > 1} /></div></div>;
}
/** The whole result in one place, to read before starting. */
export function Review({ plan, files, problem }: { plan?: Plan | null; files: MediaFile[]; problem?: string }) {
  if (!plan) return <p className="flex items-start gap-2 text-muted"><TriangleAlert size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden />{problem ?? "Checking what this will do."}</p>;
  const v = plan.video, before = files.reduce((n, f) => n + f.size, 0), saved = before && v ? 1 - plan.size / before : 0;
  const rows: [string, string][] = plan.images ? [["Pictures", plan.images === 1 ? "1" : `About ${plan.images.toLocaleString("en")}`]] : [["Length", plan.duration ? time(plan.duration) : "Unknown"]];
  if (v) rows.push(["Picture", `${v.width} × ${v.height}, ${+v.fps.toFixed(2)} fps`]);
  if (v?.encodes && v.kbps) rows.push(["Video bitrate", `About ${Math.round(v.kbps).toLocaleString("en")} kbps`]);
  rows.push(["Original size", size(before)], [plan.images || v?.encodes ? "New size, roughly" : "New size, about", size(plan.size)]);
  if (v && Math.abs(saved) > 0.02) rows.push(["Difference", `${Math.round(Math.abs(saved) * 100)}% ${saved > 0 ? "smaller" : "larger"}`]);
  return <div className="grid gap-x-10 gap-y-5 @min-[620px]:grid-cols-2"><div className="min-w-0"><Changes plan={plan} /></div>
    <div className="min-w-0">{plan.blocked ? <p role="alert" className="flex items-start gap-2 font-semibold"><TriangleAlert size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden />{plan.blocked}</p> : <div className="-mt-3"><QualityNote plan={plan} /></div>}
      <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1 border-t border-line pt-3 text-right tabular-nums">{rows.map(([a, b]) => <div key={a} className="contents"><dt className="text-left text-muted">{a}</dt><dd>{b}</dd></div>)}</dl></div>
    <div className="min-w-0 @min-[620px]:col-span-2"><h3 className="mb-2 font-semibold">{files.length > 1 ? "Files" : "Tracks"}</h3><Lanes plan={plan} total={plan.total} timed={files.length > 1} /></div></div>;
}

/* Sample ----------------------------------------------------------------- */
/** Encodes a few seconds on request and shows them next to the original. */
export function useSample(request: Request | undefined, gif: boolean) {
  const sig = JSON.stringify(request), [state, setState] = useState<{ sig: string; sample: Sample; pair?: [string, string] }>(), [busy, setBusy] = useState(false), [error, setError] = useState<string>(), turn = useRef(0);
  const close = () => { turn.current++; setBusy(false); setError(undefined); setState(undefined); void api.sampleCancel(); };
  useEffect(() => { setError(undefined); }, [sig]);
  useEffect(() => () => { turn.current++; void api.sampleCancel(); }, []);
  const make = async (at: number, seconds: number) => {
    if (!request) return;
    const n = ++turn.current;
    setBusy(true); setError(undefined);
    try {
      const sample = await api.sample(request, at, seconds), pair = gif ? undefined : await api.sampleCompare(sample.seconds / 2);
      if (n === turn.current) setState({ sig, sample, pair });
    } catch (e) { if (n === turn.current) setError(asError(e).message); } finally { if (n === turn.current) setBusy(false); }
  };
  const move = async (at: number) => { const n = turn.current, pair = await api.sampleCompare(at).catch(() => undefined); if (pair && n === turn.current) setState((s) => s && { ...s, pair }); };
  return { ...state, old: !!state && state.sig !== sig, busy, error, make, close, move, gif };
}
export function SampleView({ s }: { s: ReturnType<typeof useSample> }) {
  const [split, setSplit] = useState(50), [play, setPlay] = useState(false), [bad, setBad] = useState(false), x = s.sample!, src = convertFileSrc(x.path), box = useRef<HTMLDivElement>(null);
  useEffect(() => { setPlay(false); setBad(false); }, [x.path]);
  const drag = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); if (e.buttons) setSplit(Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100))); };
  return <section aria-label="Sample" className="flex min-h-0 flex-1 flex-col gap-2">
    <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg bg-[#0c0c0f]">
      {s.gif ? <img src={src} alt="GIF sample" className="max-h-full max-w-full" /> : play ? <video src={src} autoPlay controls loop className="h-full w-full" onError={() => { setPlay(false); setBad(true); }} />
        : s.pair && <div ref={box} onPointerDown={drag} onPointerMove={drag} className="relative h-full max-w-full cursor-ew-resize touch-none" style={{ aspectRatio: `${x.width} / ${x.height}` }}>
          <img src={s.pair[1]} alt="New version" draggable={false} className="absolute inset-0 h-full w-full object-contain" /><img src={s.pair[0]} alt="Original" draggable={false} className="absolute inset-0 h-full w-full object-contain" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />
          <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgb(0_0_0/.4)]" style={{ left: `${split}%` }} aria-hidden /><span className="absolute top-2 left-2 rounded-sm bg-black/70 px-1.5 text-xs text-white">Original</span><span className="absolute top-2 right-2 rounded-sm bg-black/70 px-1.5 text-xs text-white">New</span></div>}
      <IconButton label="Close sample" className="absolute! right-2 bottom-2 bg-black/70! text-white!" onClick={s.close}><X size={16} /></IconButton></div>
    <div className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-1">
      {!s.gif && !play && <Range aria-label="Move the divider between original and new" min={0} max={100} value={split} onChange={(e) => setSplit(+e.target.value)} className="w-28" />}
      {!s.gif && !play && x.seconds > 1 && <label className="flex items-center gap-2 text-muted">Moment<Range aria-label="Moment to compare" from={-1} min={0} max={x.seconds} step={0.25} defaultValue={x.seconds / 2} onPointerUp={(e) => void s.move(+e.currentTarget.value)} onKeyUp={(e) => void s.move(+e.currentTarget.value)} className="w-24" /></label>}
      <span className="tabular-nums">{size(x.size)} for {x.seconds.toFixed(1)} s</span><span className="text-muted tabular-nums">Whole export: about {size(x.estimate)}</span>
      <div className="ml-auto flex gap-1">{!s.gif && (bad ? <Button kind="quiet" onClick={() => void attempt(api.sampleOpen())}>Open in your player</Button> : <Button kind="quiet" onClick={() => setPlay(!play)}>{play ? "Compare" : "Play sample"}</Button>)}</div></div>
    {s.old && <p className="text-xs text-warn">You've changed the settings since this sample was made.</p>}{bad && <p className="text-xs text-muted">This window can't play {x.encoder.split(",")[0]}, but the picture comparison is exact.</p>}</section>;
}
export function SampleButton({ s, at, off }: { s: ReturnType<typeof useSample>; at: () => number; off?: string }) {
  const [sec, setSec] = useState("5");
  return <div><div className="flex flex-wrap items-center gap-2">
    {s.busy ? <Button onClick={s.close}><LoaderCircle size={14} className="animate-spin" aria-hidden />Cancel sample</Button> : <Button off={off} onClick={() => void s.make(at(), +sec)}>{s.sample ? "Make a new sample" : "Try a sample"}</Button>}
    <Segmented label="Sample length" value={sec} onChange={setSec} options={["5", "10"].map((v) => ({ value: v, label: `${v} s` }))} /></div>
    <p className={cx("mt-1 text-xs", s.error ? "text-bad" : "text-muted")}>{s.error ?? "Encodes a few seconds from the playhead, so you can check quality and size first."}</p></div>;
}
export const skippedNote = (n: number) => `${count(n, "file")} not included. This tool works with video files.`;
