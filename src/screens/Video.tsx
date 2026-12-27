import { Captions, Crop, FlipHorizontal2, FlipVertical2, Gauge, Layers2, Plus, RotateCcw, RotateCw, RotateCwSquare, Scaling, Scissors, Trash2, Upload, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { clock, count, lang, langCode, LANGS, of, size, time } from "../lib/format";
import type { Fill } from "../lib/intent";
import { tool } from "../lib/ops";
import { attempt, pickFiles, set, toast, useStore } from "../lib/store";
import type { Burn, Edit, Focus, MediaFile, Operation, Overlay, Recipe, Rect, Resize, Segment, Step } from "../lib/types";
import { FilePick } from "../ui/controls";
import { Button, cx, Disclosure, Field, IconButton, NumberBox, Range, Segmented, Select, Switch } from "../ui/kit";
import { Stage, Tag, tidyRect, Transport, usePlayer, usePlayerKeys, type Player } from "../ui/player";
import { SavePreset } from "../ui/save";
import { Timeline } from "../ui/timeline";
import { useZoom, ZoomButtons } from "../ui/wave";
import { Bar, PanelTitle, SIDE, TimeBox, UndoButtons, useHistory, type History, type Tab } from "../ui/shell";
import { BurnPanel, Drawn } from "./Burn";
import { AdvancedFields, ENCODE, Fate, MB, Outcome, Review, SampleButton, SampleView, skippedNote, presetOf, SOUND, TargetFields, usePreset, useSample, type Target } from "./Export";
import { ChainEditor, newStep } from "./Filters";
import { CommandPreview, Footer, Source, useExport } from "./Operation";
import { OverlayPanel, OverlayStage } from "./Overlays";

type Section = "cut" | "crop" | "size" | "turn" | "speed" | "filters" | "overlay" | "burn" | "export";
interface Draft extends Target {
  burn: Burn | null; filters: Step[]; overlays: Overlay[]; audio: Step[]; hdr: "" | "sdr"; embed: Recipe["embed"]; layer: number; chain: "video" | "audio"; plain: boolean;
  section: Section; output: "video" | "gif" | "images"; edit: Edit; ratio: string; segments: Segment[]; active: number; precise: boolean; speed: number; subtitles: boolean; metadata: boolean;
  gif: { fps: number; width: number; loop: boolean; colors: number }; shot: { mode: "one" | "every" | "all"; every: number; format: string; quality: number };
}
export const NONE: Edit = { crop: null, rotate: 0, flipH: false, flipV: false, resize: null };
const FULL: Resize = { kind: "short", value: 1080, width: 0, height: 0, mode: "fit", upscale: false };
const view = (f: MediaFile) => { const s = of(f, "video")[0]!; return { w: s.viewWidth ?? 16, h: s.viewHeight ?? 9 }; };

function start(files: MediaFile[]): Draft {
  const f = files[0]!, known = ["mp4", "mkv", "mov", "webm"].includes(f.container), container = known ? f.container : "mp4";
  return { burn: null, filters: [], overlays: [], audio: [], hdr: "", embed: null, layer: 0, chain: "video", plain: false, container, preset: "original", encode: { ...usePreset({ ...ENCODE, target: Math.max(MB, Math.round(f.size / MB / 2) * MB) }, "original"), family: container === "webm" ? "vp9" : "h264" }, sound: SOUND, section: "cut", output: "video", edit: NONE, ratio: "free", segments: [], active: 0, precise: true, speed: 1, subtitles: true, metadata: true,
    gif: { fps: 12, width: 480, loop: true, colors: 256 }, shot: { mode: "one", every: 5, format: "png", quality: 90 } };
}
/** Opening a tool picks its page, and sets a goal only when nothing was chosen yet. */
function aim(d: Draft, focus: Focus | undefined): Partial<Draft> {
  switch (focus) {
    case "convert": return { section: "export", output: "video", ...(d.preset === "original" ? { preset: "balanced", encode: usePreset(d.encode, "balanced") } : {}) };
    case "compress": return { section: "export", output: "video", ...(d.preset === "original" ? { preset: "smaller", encode: usePreset(d.encode, "smaller") } : {}) };
    case "gif": return { section: "cut", output: "gif" };
    case "images": return { section: "export", output: "images" };
    case "cut": case "crop": case "size": case "turn": case "speed": case "burn": case "filters": case "overlay": return { section: focus };
    default: return {};
  }
}

function operation(f: MediaFile, d: Draft, mark: number, many: boolean): Operation {
  // Several files share size, turn, speed and export settings. A cut or crop belongs to one picture.
  const edit = many ? { ...d.edit, crop: null } : d.edit, whole = view(f), c = edit.crop, crop = c && (c.w < whole.w - 1 || c.h < whole.h - 1) ? c : null, segments = many ? [] : d.segments;
  if (d.output === "images") {
    const s = segments[d.active];
    return { op: "frames", edit: { ...edit, crop }, mode: d.shot.mode, start: d.shot.mode === "one" ? mark : (s?.start ?? 0), end: s?.end ?? 0, every: d.shot.every, format: d.shot.format, quality: d.shot.quality };
  }
  const gif = d.output === "gif", resize: Resize | null = gif && !edit.resize ? { ...FULL, kind: "box", width: d.gif.width, height: 0 } : edit.resize;
  return { op: "video", recipe: { container: gif ? "gif" : d.container, edit: { ...edit, crop, resize }, segments, precise: d.precise || gif, speed: d.speed, encode: { ...d.encode, ...(gif ? { fps: d.gif.fps } : {}) }, sound: d.sound, subtitles: d.subtitles, metadata: d.metadata, filters: d.filters, overlays: d.overlays, audio: d.audio, hdr: d.hdr, burn: many ? null : d.burn, embed: many || d.burn ? null : d.embed, gifLoop: d.gif.loop, gifColors: d.gif.colors } };
}

export function VideoEditor({ targets, skipped, focus }: { targets: MediaFile[]; skipped: MediaFile[]; focus?: Focus }) {
  const dkey = `video:${targets.map((f) => f.path).join("|")}`, many = targets.length > 1, route = useStore((s) => s.route);
  const h = useHistory<Draft>(dkey, () => { const s = start(targets); return { ...s, ...aim(s, focus) }; }), d = h.v, fill = useStore((s) => s.fill);
  const on = (p: Partial<Draft>, tag?: string) => (Object.keys(p).every((k) => VIEW.includes(k)) ? h.look(p) : h.put(p, tag ?? (LISTS.some((k) => k in p) ? "" : Object.keys(p).join())));
  useEffect(() => { if (!fill) h.look(aim(d, focus)); }, [route]);
  // Settings that came with a search or a preset. One undo takes them back.
  useEffect(() => { if (fill?.op !== "video") return; set({ fill: undefined }); h.put({ ...("recipe" in fill ? fromRecipe(fill.recipe) : fromFill(d, fill.fill)), section: SECTION[focus!] ?? "export" }); }, [fill]);
  return many ? <Batch {...{ targets, skipped, dkey, d, on, h }} /> : <Single {...{ file: targets[0]!, skipped, dkey, d, on, h }} />;
}
type Shared = { dkey: string; d: Draft; on: (p: Partial<Draft>, tag?: string) => void; skipped: MediaFile[]; h: History<Draft> };
/** Adding, moving and removing in these is always a step of its own. */
const LISTS = ["filters", "audio", "overlays"];
/** What only changes the view and isn't worth an undo step. */
const VIEW = ["section", "active", "layer", "chain", "plain"];
const SECTION: Partial<Record<Focus, Section>> = { cut: "cut", crop: "crop", size: "size", turn: "turn", speed: "speed", burn: "burn", filters: "filters", overlay: "overlay", gif: "cut" };

function fromRecipe(r: Recipe): Partial<Draft> {
  const gif = r.container === "gif", box = r.edit.resize;
  return { ...(gif ? { output: "gif", gif: { fps: r.encode.fps || 12, width: 480, loop: r.gifLoop, colors: r.gifColors } } : { output: "video", container: r.container }), preset: presetOf(r.encode), encode: r.encode, sound: r.sound, edit: { ...r.edit, resize: box }, ratio: "free", segments: r.segments, active: 0, precise: r.precise, speed: r.speed, subtitles: r.subtitles, metadata: r.metadata, burn: r.burn, embed: r.embed, filters: r.filters, overlays: r.overlays, audio: r.audio, hdr: r.hdr };
}
function fromFill(d: Draft, f: Fill): Partial<Draft> {
  const p: Partial<Draft> = {}, encode = (preset: "smaller" | "balanced" | "size") => { p.preset = preset; p.encode = { ...usePreset(p.encode ?? d.encode, preset), ...(p.encode ? { family: p.encode.family } : {}) }; };
  if (f.short) p.edit = { ...d.edit, resize: { ...FULL, value: f.short } };
  if (f.vertical) p.edit = { ...d.edit, resize: { ...FULL, kind: "box", width: 1080, height: 1920, mode: "fill", upscale: true } };
  if (f.rotate) p.edit = { ...d.edit, rotate: f.rotate };
  if (f.speed) p.speed = f.speed;
  if (f.filter) p.filters = [...d.filters, newStep(f.filter)];
  if (f.output) { p.output = f.output; if (f.output === "images") p.shot = { ...d.shot, ...(f.every ? { mode: "every", every: f.every } : {}) }; } else p.output = "video";
  if (f.smaller) encode("smaller");
  if (f.targetMb) { encode("size"); p.encode = { ...p.encode!, target: f.targetMb * MB }; }
  if (f.container || f.family) {
    // WebM and AVI take few formats, so the usual one is chosen.
    const container = f.container ?? (f.family === "prores" ? "mov" : f.family === "vp9" ? "webm" : d.container === "webm" ? "mp4" : d.container), family = f.family ?? (container === "webm" ? "vp9" : container === "avi" ? "h264" : d.encode.family === "vp9" ? "h264" : d.encode.family);
    p.container = container; p.encode = { ...d.encode, family, profile: "", tier: "", pixFmt: "" };
    if (f.family) encode("balanced");
  }
  return p;
}

function tabs(d: Draft, list: Section[]): Tab<Section>[] {
  const edited: Record<Section, boolean> = { cut: d.segments.length > 0, crop: !!d.edit.crop, size: !!d.edit.resize, turn: d.edit.rotate !== 0 || d.edit.flipH || d.edit.flipV, speed: d.speed !== 1, filters: d.filters.length + d.audio.length > 0, overlay: d.overlays.length > 0, burn: !!d.burn || !!d.embed, export: false };
  return list.map((id) => ({ id, name: SECTIONS[id][0], icon: SECTIONS[id][1], changed: edited[id] }));
}
const SECTIONS: Record<Section, [string, LucideIcon]> = { cut: ["Cut", Scissors], crop: ["Crop", Crop], size: ["Size", Scaling], turn: ["Turn", RotateCwSquare], speed: ["Speed", Gauge], filters: ["Filters", tool("filters").icon], overlay: ["Overlays", Layers2], burn: ["Subtitles", Captions], export: ["Export", Upload] };

function Single({ file: f, dkey, d, on, h, skipped }: Shared & { file: MediaFile }) {
  const p = usePlayer(f, d.speed), zoom = useZoom(p.length, p), strip = useStrip(f), whole = view(f), gif = d.output === "gif", images = d.output === "images";
  const x = useExport(dkey, [{ f, operation: operation(f, d, p.mark, false) }]), plan = x.first, sample = useSample(x.requests[0], gif);
  const cur = d.segments[d.active], put = (s: Segment) => on({ segments: d.segments.map((y, i) => (i === d.active ? s : y)) });
  const until = () => (cur && p.clock.t >= cur.start && p.clock.t < cur.end - 1 / p.fps ? cur.end : Infinity);
  /** The first in or out point creates the part. */
  const mark = (side: "start" | "end") => {
    const t = side === "end" ? Math.min(p.length, p.clock.t + 1 / p.fps) : p.clock.t, s = cur ?? { start: 0, end: p.length }, n = { ...s, [side]: t };
    if (n.end - n.start < 1 / p.fps) { if (side === "start") n.end = p.length; else n.start = 0; }
    on(cur ? { segments: d.segments.map((y, i) => (i === d.active ? n : y)), section: "cut" } : { segments: [n], active: 0, section: "cut" });
  };
  usePlayerKeys(p, (k) => { if (k === "i") mark("start"); else if (k === "o") mark("end"); else return false; return true; }, until);
  const exporting = d.section === "export", showSample = (exporting || d.section === "filters") && !!sample.sample, noSample = x.off ?? (images ? "Samples are for video." : !plan?.video?.encodes ? "The video is copied, so a sample would look the same." : undefined);
  useEffect(() => { if (showSample && p.playing) p.pause(); }, [showSample]);
  const done = d.output === "images" ? "frames" : "video", effects = d.filters.some((s) => s.on), live = d.section === "filters" ? effects && !d.plain : d.section === "overlay" ? d.overlays.length > 0 : d.section === "burn" ? !!d.burn : false, drawn = live && !images;
  const notes = d.section === "filters" || d.section === "overlay" ? (x.answers?.[0]?.error?.message ?? plan?.warnings[0]) : undefined;
  // What the picture leaves out, said beside it.
  const hidden = [effects && "filters", d.overlays.length > 0 && "overlays", !!d.burn && "subtitles"].filter(Boolean).join(" and "), changed = !!d.edit.crop || !!d.edit.resize || d.edit.rotate !== 0 || d.edit.flipH || d.edit.flipV;
  const tag = d.section === "crop" ? "Original, with the crop marked" : drawn && !p.playing ? "After, paused preview" : d.section === "filters" && d.plain && effects ? "Before" : hidden ? `${p.playing ? "Playing" : "Shown"} without ${hidden}` : changed ? "Edited" : "Original";
  return <div className="flex h-full flex-col">
    <Bar title={f.name} detail={`${time(p.length)}, ${whole.w} × ${whole.h}, ${size(f.size)}`} tabs={tabs(d, ["cut", "crop", "size", "turn", "speed", "filters", "overlay", "burn", "export"])} at={d.section} onTab={(section) => on({ section })}><UndoButtons h={h} />{skipped.length > 0 && <span className="text-xs text-muted">{skippedNote(skipped.length)}</span>}</Bar>
    <div className="flex min-h-0 flex-1 flex-col @min-[600px]:flex-row">
      <div className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto p-4 pb-3">
        <div className="flex min-h-32 flex-1 flex-col gap-2">
          {showSample ? <SampleView s={sample} /> : <Stage player={p} edit={d.edit} crop={d.section === "crop" ? { ratio: ratioOf(d.ratio, whole), onChange: (crop) => on({ edit: { ...d.edit, crop } }) } : undefined}>{drawn && !p.playing && <><Drawn request={x.requests[0]} at={p.mark} />{d.section === "overlay" && plan?.video && <OverlayStage items={d.overlays} active={d.layer} onSelect={(layer) => on({ layer })} onChange={(overlays, tag) => on({ overlays }, tag)} out={{ w: plan.video.width, h: plan.video.height }} now={p.mark} />}</>}<Tag text={tag} strong={tag === "Before"} /></Stage>}
        </div>
        {!showSample && <Transport player={p} until={until}>{d.section === "cut" && <><Button kind="quiet" title="Start at the playhead (I)" onClick={() => mark("start")}>Set start</Button><Button kind="quiet" title="End at the playhead (O)" onClick={() => mark("end")}>Set end</Button></>}{d.section === "filters" && effects && <Segmented label="Picture shown" value={d.plain ? "before" : "after"} onChange={(v) => on({ plain: v === "before" })} options={[{ value: "before", label: "Before" }, { value: "after", label: "After", hint: "Drawn by FFmpeg while paused" }]} />}<ZoomButtons z={zoom} /></Transport>}
        {!showSample && <div className={cx(exporting && "[@media(max-height:719px)]:hidden")}><Timeline player={p} zoom={zoom} strip={strip} segments={d.segments} active={d.active} onSelect={(active) => on({ active })} onChange={d.section === "cut" ? put : undefined} /></div>}
        {exporting && <Outcome plan={plan} files={[f]} family={d.encode.family} />}
      </div>
      <aside key={d.section} aria-label={SECTIONS[d.section][0]} className={cx(SIDE, "space-y-3 p-4 pr-1.5")}>
        {d.section === "cut" ? <CutPanel p={p} d={d} on={on} starts={plan?.video?.starts} /> : d.section === "crop" ? <CropPanel d={d} on={on} whole={whole} path={f.path} /> : d.section === "size" ? <SizePanel d={d} on={on} whole={whole} />
          : d.section === "turn" ? <TurnPanel d={d} on={on} /> : d.section === "speed" ? <SpeedPanel d={d} on={on} plan={plan?.duration} /> : d.section === "filters" ? <><FilterPanel d={d} on={on} at={() => p.clock.t} length={p.length} sound={of(f, "audio").length > 0} />{notes && <p role="status" className="text-xs text-warn">{notes}</p>}{d.chain === "video" && effects && <div className="border-t border-line pt-3"><SampleButton s={sample} at={() => p.clock.t} off={noSample} /></div>}{plan && (effects || d.audio.length > 0) && <Disclosure title="Generated filters">{<CommandPreview text={plan.command} />}</Disclosure>}</>
          : d.section === "overlay" ? <><OverlayPanel items={d.overlays} active={d.layer} onSelect={(layer) => on({ layer })} onChange={(overlays, tag) => on({ overlays }, tag)} at={() => p.clock.t} length={p.length} dragging />{notes && <p role="status" className="text-xs text-warn">{notes}</p>}{d.overlays.length > 0 && <p className="text-xs text-muted">While paused, the picture shows exactly what will be saved. During playback overlays are hidden.</p>}</>
          : d.section === "burn" ? <SubsPanel f={f} d={d} on={on} /> : <>
          <Field label="Create"><Segmented label="Create" value={d.output} onChange={(v) => on({ output: v as Draft["output"] })} options={[{ value: "video", label: "Video" }, { value: "gif", label: "GIF" }, { value: "images", label: "Pictures" }]} /></Field>
          {gif ? <GifFields d={d} on={on} /> : images ? <ShotFields p={p} d={d} on={on} /> : <TargetFields d={d} on={on} view={plan?.video} files={[f]} />}
          <div className="space-y-3 border-t border-line pt-3">{x.save}</div>
          {!images && <div className="border-t border-line pt-3"><SampleButton s={sample} at={() => p.clock.t} off={noSample} /></div>}
          <div className="border-t border-line pt-3"><Fate plan={plan} files={[f]} problem={x.answers?.[0]?.error?.message}>{plan?.needs.useMkv && d.container !== "mkv" && <Button className="mt-2" onClick={() => on({ container: "mkv" })}>Switch to MKV</Button>}</Fate></div>
          <Disclosure title="Advanced" summary={gif || images ? "Command preview" : "Encoder, bitrate, audio and tracks"}>
            {!gif && !images && <><AdvancedFields d={d} on={on} view={plan?.video} files={[f]} /><Keep f={f} d={d} on={on} /></>}{plan && <CommandPreview text={plan.command} />}</Disclosure>
          {!images && <SavePreset operation={x.requests[0]?.operation} source={f.path} off={x.off} />}</>}
      </aside></div>
    <Footer wide op={done} {...x} n={1} plan={plan} next={exporting ? undefined : { label: "Review export", run: () => { if (p.playing) p.pause(); on({ section: "export" }); } }} />
  </div>;
}
function Keep({ f, d, on }: { f: MediaFile; d: Draft; on: (p: Partial<Draft>) => void }) {
  return <>{of(f, "subtitle").length > 0 && <Field label="Subtitles"><Switch label="Keep subtitles" checked={d.subtitles} onChange={(subtitles) => on({ subtitles })} /></Field>}
    <Field label="Keep metadata" help="Titles, dates and chapters stored in the file."><Switch label="Keep metadata" checked={d.metadata} onChange={(metadata) => on({ metadata })} /></Field></>;
}
function useStrip(f: MediaFile) {
  const [s, set] = useState<string | null>();
  useEffect(() => { let live = true; void api.previewStrip(f.path).catch(() => null).then((u) => { if (live) set(u || null); }); return () => { live = false; }; }, [f.path]);
  return s;
}

function Batch({ targets, dkey, d, on, h, skipped }: Shared & { targets: MediaFile[] }) {
  const units = targets.map((f) => ({ f, operation: operation(f, { ...d, output: "video" }, 0, true) })), x = useExport(dkey, units), [at, setAt] = useState(0), i = Math.min(at, targets.length - 1), plan = x.plans[i];
  const section = ["cut", "crop", "burn"].includes(d.section) ? "size" : d.section as Section, shown = { ...d, section };
  return <div className="flex h-full flex-col"><Bar title={count(targets.length, "file")} detail={size(targets.reduce((n, f) => n + f.size, 0))} tabs={tabs(shown, ["size", "turn", "speed", "filters", "overlay", "export"])} at={section} onTab={(section) => on({ section })}><UndoButtons h={h} /><Button kind="quiet" onClick={() => void pickFiles()}><Plus size={14} aria-hidden />Add files</Button></Bar>
    <div className="flex min-h-0 flex-1 flex-col @min-[600px]:flex-row"><div className="@container gutter min-w-0 flex-1 space-y-5 p-4 pr-1.5">
      <Source targets={targets} />{skipped.length > 0 && <p className="text-xs text-muted">{skippedNote(skipped.length)}</p>}<p className="text-xs text-muted">Cutting and cropping work on one video at a time.</p>
      <Select label="File shown below" value={String(i)} onChange={(v) => setAt(+v)} options={targets.map((f, n) => ({ value: String(n), label: f.name, hint: x.plans[n]?.quality.title }))} /><Review plan={plan} files={[targets[i]!]} problem={x.answers?.[i]?.error?.message} /></div>
      <aside key={section} aria-label={SECTIONS[section][0]} className={cx(SIDE, "space-y-3 p-4 pr-1.5")}>
        {section === "size" ? <SizePanel d={d} on={on} /> : section === "turn" ? <TurnPanel d={d} on={on} /> : section === "speed" ? <SpeedPanel d={d} on={on} /> : section === "filters" ? <FilterPanel d={d} on={on} sound={targets.some((f) => of(f, "audio").length)} /> : section === "overlay" ? <OverlayPanel items={d.overlays} active={d.layer} onSelect={(layer) => on({ layer })} onChange={(overlays, tag) => on({ overlays }, tag)} /> : <><TargetFields d={d} on={on} view={plan?.video} files={targets} /><div className="space-y-3 border-t border-line pt-3">{x.save}</div>
          <Disclosure title="Advanced" summary="Encoder, bitrate and audio"><AdvancedFields d={d} on={on} view={plan?.video} files={targets} /><Keep f={targets[0]!} d={d} on={on} />{plan && <CommandPreview text={plan.command} />}</Disclosure></>}</aside></div>
    <Footer wide op="video" {...x} n={targets.length} plan={x.first} next={section === "export" ? undefined : { label: "Review export", run: () => on({ section: "export" }) }} /></div>;
}

/* Panels ----------------------------------------------------------------- */
type Panel = { d: Draft; on: (p: Partial<Draft>, tag?: string) => void };
function FilterPanel({ d, on, at, length, sound }: Panel & { at?: () => number; length?: number; sound: boolean }) {
  const pick = sound && <Segmented label="Filters for" value={d.chain} onChange={(v) => on({ chain: v as Draft["chain"] })} options={[{ value: "video", label: `Picture${d.filters.length ? ` (${d.filters.length})` : ""}` }, { value: "audio", label: `Sound${d.audio.length ? ` (${d.audio.length})` : ""}` }]} />;
  return <>{pick}{d.chain === "audio" && sound ? <ChainEditor key="a" kind="audio" steps={d.audio} onChange={(audio, tag) => on({ audio }, tag && "a" + tag)} note="Applied to every track you keep. Use a sample to hear the result, or Edit audio to listen while you change things." /> : <ChainEditor key="v" kind="video" steps={d.filters} onChange={(filters, tag) => on({ filters }, tag && "v" + tag)} at={at} length={length} />}</>;
}
function SubsPanel({ f, d, on }: Panel & { f: MediaFile }) {
  const [way, setWay] = useState(d.embed ? "track" : "burn"), e = d.embed, langs = Object.entries(LANGS);
  return <><Segmented label="How to add subtitles" value={way} onChange={(v) => { setWay(v); if (v === "track") on({ burn: null }); else on({ embed: null }); }} options={[{ value: "burn", label: "Burn in", hint: "Always visible" }, { value: "track", label: "Add as a track", hint: "Can be turned on and off" }]} />
    {way === "burn" ? <BurnPanel file={f} burn={d.burn} onChange={(burn) => on({ burn })} /> : <><PanelTitle text="Add subtitles" reset={() => on({ embed: null })} off={!e} /><p className="text-muted">Stores a subtitle file inside the video. The picture isn't changed.</p>
      <Field label="Subtitles"><FilePick label="subtitles" kind="subtitle" value={e?.path ?? ""} onChange={(path) => on({ embed: { path, lang: e?.lang ?? "", doc: null } })} /></Field>
      {e && <Field label="Language"><Select label="Language of the subtitles" value={langCode(e.lang || null)} onChange={(v) => on({ embed: { ...e, lang: v === "und" ? "" : v } })} options={langs.map(([value]) => ({ value, label: lang(value) }))} /></Field>}</>}</>;
}
function CutPanel({ p, d, on, starts }: Panel & { p: Player; starts?: number[] }) {
  const list = d.segments, total = list.reduce((n, s) => n + s.end - s.start, 0), gif = d.output === "gif";
  const change = (i: number, s: Partial<Segment>) => { const n = { ...list[i]!, ...s }; n.start = Math.max(0, Math.min(n.start, p.length)); n.end = Math.max(0, Math.min(n.end, p.length)); on({ segments: list.map((x, j) => (j === i ? n : x)), active: i }); };
  const add = () => { const last = list[list.length - 1], a = !last ? 0 : last.end < p.length - 1 ? last.end : Math.max(0, p.clock.t); on({ segments: [...list, { start: a, end: last ? Math.min(p.length, a + Math.max(1, p.length / 10)) : p.length }], active: list.length }); };
  return <><PanelTitle text="Cut" reset={() => on({ segments: [], active: 0 })} off={!list.length} />
    {!list.length ? <><p className="text-muted">Play or drag to where the part should begin, then choose Set start. Do the same for the end.</p><Button onClick={add}><Plus size={14} aria-hidden />Add a part</Button></> : <>
      <ol className="space-y-1">{list.map((s, i) => <li key={i} onFocus={() => i !== d.active && on({ active: i })} onPointerDown={() => i !== d.active && on({ active: i })} className={cx("rounded-md p-2", i === d.active ? "bg-tint" : "hover:bg-hover")}>
        <div className="flex items-center gap-2"><TimeBox label={`Start of part ${i + 1}`} value={s.start} onChange={(start) => { change(i, { start }); p.seek(start); }} /><span className="text-muted">to</span><TimeBox label={`End of part ${i + 1}`} value={s.end} onChange={(end) => { change(i, { end }); p.seek(end); }} /><IconButton label={`Remove part ${i + 1}`} onClick={() => on({ segments: list.filter((_, j) => j !== i), active: Math.max(0, Math.min(d.active, list.length - 2)) })}><Trash2 size={15} /></IconButton></div>
        <p className={cx("mt-1 text-xs", s.end <= s.start ? "text-bad" : "text-muted")}>{s.end <= s.start ? "The end must be after the start." : `${clock(s.end - s.start, 2)} long`}{!d.precise && !gif && starts?.[i] !== undefined && s.start - starts[i]! > 0.05 && <span className="text-warn">. Will begin at {clock(starts[i]!, 2)}</span>}</p></li>)}</ol>
      <div className="flex items-center"><Button kind="quiet" className="-ml-2" onClick={add}><Plus size={14} aria-hidden />Add another part</Button>{list.length > 1 && <span className="ml-auto text-muted tabular-nums">{clock(total, 2)} in total</span>}</div>
      {!gif && d.output === "video" && <div className="border-t border-line pt-3"><Segmented label="Cutting method" value={d.precise ? "precise" : "fast"} onChange={(v) => on({ precise: v === "precise" })} options={[{ value: "precise", label: "Precise" }, { value: "fast", label: "Fast" }]} />
        <p className="mt-2 text-muted">{d.precise ? "Starts and ends exactly where you choose. The video is encoded again, which takes longer." : "Copies the video without quality loss, in seconds. It can only begin at a keyframe, so a part may start a little earlier than you chose. Other edits turn this into a precise cut."}</p></div>}</>}</>;
}

const RATIOS = [["free", "Freeform"], ["original", "Original"], ["16:9", "16:9, widescreen"], ["9:16", "9:16, stories and shorts"], ["1:1", "1:1, square"], ["4:3", "4:3, classic"], ["4:5", "4:5, portrait post"]] as const;
const ratioOf = (r: string, v: { w: number; h: number }) => { if (r === "free") return null; if (r === "original") return v.w / v.h; const [a, b] = r.split(":").map(Number); return a! / b!; };
function CropPanel({ d, on, whole: v, path }: Panel & { whole: { w: number; h: number }; path: string }) {
  const [looking, setLooking] = useState(false);
  const bars = async () => { setLooking(true); const r = await attempt(api.bars(path)); setLooking(false); if (r) { on({ ratio: "free", edit: { ...d.edit, crop: r } }); toast(`Black bars found. ${r.w} × ${r.h} is left.`, "ok"); } else if (r === null) toast("No black bars found."); };
  const c = d.edit.crop ?? { x: 0, y: 0, w: v.w, h: v.h }, put = (crop: Rect | null) => on({ edit: { ...d.edit, crop } }), k = ratioOf(d.ratio, v);
  const shape = (ratio: string) => { const r = ratioOf(ratio, v); if (!r) return on({ ratio }); const w = Math.min(v.w, v.h * r), h = w / r; on({ ratio, edit: { ...d.edit, crop: ratio === "original" ? null : tidyRect({ x: (v.w - w) / 2, y: (v.h - h) / 2, w, h }, v.w, v.h) } }); };
  const side = (p: Partial<Rect>) => { const r = { ...c, ...p }; if (k && p.w) r.h = r.w / k; if (k && p.h) r.w = r.h * k; r.w = Math.min(r.w, v.w); r.h = Math.min(r.h, v.h); put(tidyRect(r, v.w, v.h)); };
  return <><PanelTitle text="Crop" reset={() => on({ ratio: "free", edit: { ...d.edit, crop: null } })} off={!d.edit.crop && d.ratio === "free"} /><p className="text-muted">Drag the box or its handles on the picture.</p>
    <Field label="Shape"><Select label="Shape" value={d.ratio} onChange={shape} options={RATIOS.map(([value, label]) => ({ value, label }))} /></Field>
    <Field label="Size"><div className="flex items-center gap-2"><NumberBox className="w-20" label="Crop width" value={c.w} step={2} min={16} max={v.w} onChange={(w) => side({ w })} /><span className="text-muted">×</span><NumberBox className="w-20" label="Crop height" value={c.h} step={2} min={16} max={v.h} onChange={(h) => side({ h })} /></div></Field>
    <Field label="Position"><div className="flex items-center gap-2"><NumberBox className="w-20" label="Distance from left" value={c.x} step={2} max={v.w} onChange={(x) => side({ x })} /><span className="text-muted">,</span><NumberBox className="w-20" label="Distance from top" value={c.y} step={2} max={v.h} onChange={(y) => side({ y })} /></div></Field>
    <div className="border-t border-line pt-3"><Button off={looking && "Looking now."} onClick={() => void bars()}>{looking ? "Looking for black bars" : "Find black bars"}</Button><p className="mt-1 text-xs text-muted">Checks six moments of the video and suggests a crop. Look at the result before you export.</p></div></>;
}

export function SizePanel({ d, on, whole }: { d: { edit: Edit }; on: (p: { edit: Edit }) => void } & { whole?: { w: number; h: number } }) {
  const r = d.edit.resize, put = (p: Partial<Resize> | null) => on({ edit: { ...d.edit, resize: p && { ...(r ?? FULL), ...p } } }), c = d.edit.crop, base = whole && (c ?? whole), short = base ? Math.min(base.w, base.h) : 0;
  const value = !r ? "none" : r.kind === "short" ? `s${r.value}` : r.kind, names: Record<number, string> = { 2160: "4K (2160p)", 1440: "1440p", 1080: "Full HD (1080p)", 720: "HD (720p)", 480: "480p" };
  const choose = (v: string) => (v === "none" ? put(null) : v === "percent" ? put({ kind: "percent", value: 50 }) : v === "box" ? put({ kind: "box", width: base?.w ?? 1280, height: base?.h ?? 720 }) : put({ kind: "short", value: +v.slice(1) }));
  return <><PanelTitle text="Size" reset={() => put(null)} off={!r} />
    <Field label="Picture size"><Select label="Picture size" value={value} onChange={choose} options={[{ value: "none", label: base ? `Original (${base.w} × ${base.h})` : "Original" }, ...Object.entries(names).reverse().map(([n, label]) => ({ value: `s${n}`, label, hint: short && +n > short ? "Larger than this video" : undefined })), { value: "percent", label: "Percentage" }, { value: "box", label: "Custom size" }]} /></Field>
    {r?.kind === "percent" && <Field label="Percentage"><NumberBox label="Percentage" value={r.value} min={1} max={800} step={5} unit="%" onChange={(v) => put({ value: Math.round(v) })} /></Field>}
    {r?.kind === "box" && <><Field label="Width, height" hint="Enter 0 to work out one side from the other."><div className="flex items-center gap-2"><NumberBox className="w-20" label="Width" value={r.width} step={2} max={8192} onChange={(v) => put({ width: Math.round(v) })} /><span className="text-muted">×</span><NumberBox className="w-20" label="Height" value={r.height} step={2} max={8192} onChange={(v) => put({ height: Math.round(v) })} /></div></Field>
      <Field label="If shapes differ"><Select label="If shapes differ" value={r.mode} onChange={(mode) => put({ mode: mode as Resize["mode"] })} options={[{ value: "fit", label: "Keep proportions", hint: "Fits inside this size" }, { value: "fill", label: "Fill and crop", hint: "Cuts off what doesn't fit" }, { value: "pad", label: "Add black bars", hint: "Exactly this size, nothing cut" }, { value: "stretch", label: "Stretch", hint: "Changes the proportions" }]} /></Field></>}
    {r && <Field label="Allow enlarging" help="Makes a small picture bigger. It doesn't add detail."><Switch label="Allow enlarging" checked={r.upscale} onChange={(upscale) => put({ upscale })} /></Field>}</>;
}

export function TurnPanel({ d, on }: { d: { edit: Edit }; on: (p: { edit: Edit }) => void }) {
  const e = d.edit, put = (p: Partial<Edit>) => on({ edit: { ...e, ...p } });
  // A turn after a mirror goes the other way on screen, so the visible direction always matches the button.
  const turn = (by: number) => put({ rotate: (e.rotate + (e.flipH !== e.flipV ? -by : by) + 360) % 360 });
  return <><PanelTitle text="Turn" reset={() => put({ rotate: 0, flipH: false, flipV: false })} off={!e.rotate && !e.flipH && !e.flipV} />
    <Field label="Rotate" hint={e.rotate ? `Turned ${e.rotate}°.` : undefined}><div className="flex gap-2"><Button onClick={() => turn(-90)}><RotateCcw size={15} aria-hidden />Left</Button><Button onClick={() => turn(90)}><RotateCw size={15} aria-hidden />Right</Button></div></Field>
    <Field label="Mirror"><div className="flex flex-wrap gap-2"><Button aria-pressed={e.flipH} className={cx(e.flipH && "border-accent! bg-tint! text-accent!")} onClick={() => put({ flipH: !e.flipH })}><FlipVertical2 size={15} aria-hidden />Sideways</Button><Button aria-pressed={e.flipV} className={cx(e.flipV && "border-accent! bg-tint! text-accent!")} onClick={() => put({ flipV: !e.flipV })}><FlipHorizontal2 size={15} aria-hidden />Up and down</Button></div></Field></>;
}
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4];
function SpeedPanel({ d, on, plan }: Panel & { plan?: number | null }) {
  return <><PanelTitle text="Speed" reset={() => on({ speed: 1 })} off={d.speed === 1} />
    <Segmented cols={4} label="Speed" value={String(d.speed)} onChange={(v) => on({ speed: +v })} options={SPEEDS.map((s) => ({ value: String(s), label: `${s}×` }))} />
    <Field label="Custom"><NumberBox label="Speed" value={d.speed} min={0.1} max={16} step={0.05} unit="×" onChange={(speed) => on({ speed })} /></Field>
    {d.speed !== 1 && plan && <p className="text-muted tabular-nums">The new video is {clock(plan, 1)} long.</p>}
    <Field label="Audio" hint={d.sound.mode === "none" ? undefined : "Voices keep their normal pitch."}><Segmented label="Audio" value={d.sound.mode === "none" ? "none" : "keep"} onChange={(v) => on({ sound: { ...d.sound, mode: v === "none" ? "none" : "auto" } })} options={[{ value: "keep", label: "Keep" }, { value: "none", label: "Remove" }]} /></Field></>;
}

function GifFields({ d, on }: Panel) {
  const g = d.gif, put = (p: Partial<Draft["gif"]>) => on({ gif: { ...g, ...p } });
  return <>{!d.segments.length && <p className="text-muted">Uses the whole video. Choose a short part under Cut first.</p>}
    {!d.edit.resize && <Field label="Width"><Select label="Width" value={String(g.width)} onChange={(v) => put({ width: +v })} options={[240, 320, 480, 640, 800].map((n) => ({ value: String(n), label: `${n} pixels` }))} /></Field>}
    <Field label="Frame rate" hint="More looks smoother and makes a larger file."><Select label="Frame rate" value={String(g.fps)} onChange={(v) => put({ fps: +v })} options={[8, 10, 12, 15, 20, 25].map((n) => ({ value: String(n), label: `${n} per second` }))} /></Field>
    <Field label="Colours"><Select label="Colours" value={String(g.colors)} onChange={(v) => put({ colors: +v })} options={[256, 128, 64, 32].map((n) => ({ value: String(n), label: String(n), hint: n === 256 ? "Best looking" : undefined }))} /></Field>
    <Field label="Repeat"><Switch label="Repeat" checked={g.loop} onChange={(loop) => put({ loop })} /></Field></>;
}
function ShotFields({ p, d, on }: Panel & { p: Player }) {
  const s = d.shot, put = (x: Partial<Draft["shot"]>) => on({ shot: { ...s, ...x } }), part = d.segments[d.active];
  return <><Field label="Which frames" hint={s.mode === "one" ? "Move the playhead to choose another." : part ? `From ${clock(part.start, 1)} to ${clock(part.end, 1)}.` : "From the whole video. Choose a part under Cut to limit it."}><Select label="Which frames" value={s.mode} onChange={(v) => put({ mode: v as never })} options={[{ value: "one", label: `This frame (${clock(p.mark, 2)})` }, { value: "every", label: "One every few seconds" }, { value: "all", label: "Every frame", hint: "Creates many files" }]} /></Field>
    {s.mode === "one" && <Field label="At"><TimeBox label="Time of the frame" value={p.mark} onChange={p.seek} /></Field>}
    {s.mode === "every" && <Field label="Seconds apart"><NumberBox label="Seconds apart" value={s.every} min={0.04} max={86400} unit="s" onChange={(every) => put({ every })} /></Field>}
    <Field label="Picture type"><Segmented label="Picture type" value={s.format} onChange={(format) => put({ format })} options={[{ value: "png", label: "PNG", hint: "Keeps every detail" }, { value: "jpg", label: "JPEG", hint: "Small, opens everywhere" }, { value: "webp", label: "WebP", hint: "Smallest" }]} /></Field>
    {s.format !== "png" && <Field label="Quality"><Range aria-label="Picture quality" min={10} max={100} step={5} value={s.quality} onChange={(e) => put({ quality: +e.target.value })} className="flex-1" /><span className="w-9 text-right tabular-nums">{s.quality}</span></Field>}</>;
}
