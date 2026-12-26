import { codec, LANGS, of, streamDetail } from "./format";
import type { Lane, MediaFile, OpId, Plan, Quality, Stream } from "./types";

export interface AudioOpts { format: string; kbps: number; rate: number; ch: number; depth: number }
export interface ExtractDraft extends AudioOpts { track: string }
export interface ReplaceDraft { original: "remove" | "keep"; lang: string; mismatch: "full" | "trim" | "loop"; offset: number }
export interface RemoveDraft { mode: "all" | "some"; ids: string[] }
export interface RemuxDraft { container: string; skip: string[]; subs: boolean; unfit: "convert" | "leave"; faststart: boolean; metadata: boolean }

export const LOSSLESS = ["pcm", "flac", "alac"];
export const FORMATS: Record<string, { label: string; codec: string; ext: string; enc: string; hint: string }> = {
  mp3: { label: "MP3", codec: "mp3", ext: "mp3", enc: "libmp3lame", hint: "Plays almost everywhere" },
  m4a: { label: "M4A (AAC)", codec: "aac", ext: "m4a", enc: "aac", hint: "Good for phones and Apple devices" },
  opus: { label: "Opus", codec: "opus", ext: "opus", enc: "libopus", hint: "Best sound at small sizes" },
  flac: { label: "FLAC", codec: "flac", ext: "flac", enc: "flac", hint: "Lossless and compressed" },
  wav: { label: "WAV", codec: "pcm", ext: "wav", enc: "pcm_s16le", hint: "Uncompressed, for editing" },
};
export const isLossy = (f: string) => !["flac", "wav"].includes(f);
const NATIVE: Record<string, string> = { aac: "m4a", mp3: "mp3", ac3: "ac3", opus: "opus", flac: "flac", pcm: "wav", vorbis: "ogg", alac: "m4a" };
export const nativeExt = (c: string) => NATIVE[c] ?? "mka";

export const CONTAINERS: Record<string, { label: string; hint: string; v?: string[]; a?: string[]; text?: string; conv: string }> = {
  mkv: { label: "MKV", hint: "Holds every kind of track", conv: "aac" },
  mp4: { label: "MP4", hint: "Plays on most phones, TVs and browsers", v: ["h264", "hevc", "av1", "vp9"], a: ["aac", "mp3", "ac3", "alac", "opus", "flac"], text: "mov_text", conv: "aac" },
  mov: { label: "MOV", hint: "For Final Cut Pro and QuickTime", v: ["h264", "hevc", "prores"], a: ["aac", "mp3", "ac3", "alac", "pcm"], text: "mov_text", conv: "aac" },
  webm: { label: "WebM", hint: "For websites. Accepts few formats", v: ["vp8", "vp9", "av1"], a: ["opus", "vorbis"], text: "webvtt", conv: "opus" },
};
type Fit = "copy" | "text" | "convert" | "no";
export function fit(container: string, s: Stream): Fit {
  const c = CONTAINERS[container]!;
  if (container === "mkv") return s.codec === "mov_text" ? "text" : "copy";
  if (s.kind === "video") return c.v!.includes(s.codec) ? "copy" : "no";
  if (s.kind === "audio") return c.a!.includes(s.codec) ? "copy" : "convert";
  return s.image ? "no" : s.codec === c.text ? "copy" : "text";
}

const bytes = (kbps: number, sec: number) => (kbps * 1000 * sec) / 8;
const lane = (s: Stream, outcome: Lane["outcome"], note?: string): Lane => ({ id: s.id, kind: s.kind, label: s.kind === "video" ? "Video" : s.title, detail: streamDetail(s), outcome, note });
const same = (text: string): Quality => ({ tone: "same", title: "Original quality", text });
const idx = (f: MediaFile, s: Stream) => `0:${s.kind[0]}:${of(f, s.kind).indexOf(s)}`;

export function pickTrack(f: MediaFile, track: string): Stream | undefined {
  const list = of(f, "audio");
  if (track.startsWith("lang:")) return list.find((s) => s.lang === track.slice(5)) ?? list[0];
  return list.find((s) => s.id === track) ?? list[0];
}

function audioOut(src: Stream, o: AudioOpts, sec: number) {
  const f = FORMATS[o.format]!;
  const rate = o.format === "opus" ? 48000 : o.rate || src.sampleRate || 48000, ch = o.ch || src.channels || 2;
  const depth = o.depth || (src.bitDepth ?? 16);
  const pcm = (rate * ch * depth) / 1000;
  const kbps = isLossy(o.format) ? o.kbps : o.format === "flac" ? pcm * 0.58 : pcm;
  const args = ["-c:a", o.format === "wav" ? `pcm_s${depth}le` : f.enc];
  if (isLossy(o.format)) args.push("-b:a", `${o.kbps}k`);
  if (o.format === "flac") args.push("-sample_fmt", depth > 16 ? "s32" : "s16");
  if (o.rate && o.format !== "opus") args.push("-ar", String(o.rate));
  if (o.ch) args.push("-ac", String(o.ch));
  const srcLossless = LOSSLESS.includes(src.codec);
  const reduced = (o.ch && o.ch < (src.channels ?? 2)) || (o.rate && o.rate < (src.sampleRate ?? 48000)) || (srcLossless && !isLossy(o.format) && depth < (src.bitDepth ?? 16));
  let quality: Quality;
  if (!isLossy(o.format)) quality = reduced
    ? { tone: "loss", title: "Some detail is reduced", text: `${f.label} itself is lossless, but your advanced settings lower the source's channels, sample rate or bit depth.` }
    : srcLossless ? { tone: "same", title: "No quality loss", text: `${f.label} keeps every detail of the recording.` }
      : { tone: "info", title: "No further quality loss", text: `The file gets larger, but it can't sound better than the ${codec(src.codec)} source.` };
  else if (srcLossless) quality = { tone: "loss", title: "Smaller file, some detail lost", text: "Fine for listening and sharing. Keep the original if you plan to edit it." };
  else quality = { tone: "loss", title: "Slight quality loss", text: `${codec(src.codec)} is already compressed, and this compresses it again.` };
  return { size: bytes(kbps, sec), args, quality, ext: f.ext, label: isLossy(o.format) ? `${f.label}, ${o.kbps} kbps` : `${f.label}, ${depth}-bit` };
}

export function planExtract(f: MediaFile, d: ExtractDraft): Plan {
  const t = pickTrack(f, d.track)!;
  const copy = d.format.startsWith("original");
  const rest = f.streams.filter((s) => s !== t).map((s) => lane(s, "remove"));
  if (copy) {
    const ext = d.format === "original-mka" ? "mka" : nativeExt(t.codec);
    return { lanes: order(f, [lane(t, "copy"), ...rest]), ext, size: bytes(t.kbps ?? 192, f.duration), duration: f.duration, work: "copy", args: ["-map", idx(f, t), "-c", "copy"], quality: same("The audio is copied exactly as it is, without re-encoding.") };
  }
  const o = audioOut(t, d, f.duration);
  return { lanes: order(f, [lane(t, "convert", o.label), ...rest]), ext: o.ext, size: o.size, duration: f.duration, work: "convert", args: ["-map", idx(f, t), ...o.args], quality: o.quality };
}
const order = (f: MediaFile, l: Lane[]) => f.streams.map((s) => l.find((x) => x.id === s.id)!);

export function planConvert(f: MediaFile, d: AudioOpts): Plan {
  const t = of(f, "audio")[0]!, o = audioOut(t, d, f.duration);
  return { lanes: [lane(t, "convert", o.label)], ext: o.ext, size: o.size, duration: f.duration, work: "convert", args: ["-map", "0:a:0", ...o.args], quality: o.quality };
}

export function planReplace(f: MediaFile, r: MediaFile | null, d: ReplaceDraft): Plan {
  const c = CONTAINERS[f.container] ? f.container : "mkv";
  const lanes: Lane[] = [], args: string[] = [];
  const total = f.duration, off = d.offset / 1000;
  const full = d.mismatch === "loop" ? total : (r?.duration ?? 0) + off;
  const end = d.mismatch === "trim" && r ? Math.min(total, full) : total;
  const to = end / total;
  const ns = r ? of(r, "audio")[0]! : undefined;
  const conv = ns ? fit(c, ns) !== "copy" || (d.mismatch === "loop") : false;
  if (r) { if (d.mismatch === "loop") args.push("-stream_loop", "-1"); if (d.offset) args.push("-itsoffset", String(off)); args.push("-i", `"${r.folder}\\${r.name}"`); }
  args.push("-map", "0:v"); if (r) args.push("-map", "1:a:0"); if (d.original === "keep") args.push("-map", "0:a"); args.push("-map", "0:s?", "-c", "copy");
  for (const s of of(f, "video")) lanes.push({ ...lane(s, "copy"), to });
  if (r && ns) lanes.push({ id: "new", kind: "audio", label: LANGS[d.lang] === "Not specified" ? "New audio" : LANGS[d.lang]!, detail: streamDetail(ns), outcome: conv ? "convert" : "add", note: conv ? `Added as ${codec(CONTAINERS[c]!.conv)}, 256 kbps` : "Added without re-encoding", from: Math.min(1, Math.max(0, off / total)), to: Math.min(to, Math.max(0, full / total)) });
  for (const s of of(f, "audio")) lanes.push({ ...lane(s, d.original === "keep" ? "copy" : "remove"), to: d.original === "keep" ? to : 1 });
  for (const s of of(f, "subtitle")) lanes.push({ ...lane(s, "copy"), to });
  if (conv) args.push("-c:a:0", CONTAINERS[c]!.conv === "opus" ? "libopus" : "aac", "-b:a:0", "256k");
  args.push("-metadata:s:a:0", `language=${d.lang}`, "-disposition:a:0", "default");
  if (d.mismatch !== "full") args.push("-shortest");
  const removed = d.original === "remove" ? of(f, "audio").reduce((n, s) => n + bytes(s.kbps ?? 0, total), 0) : 0;
  return {
    lanes, args, ext: c, duration: end, work: conv ? "convert" : "copy", size: (f.size - removed) * to + (ns ? bytes(conv ? 256 : ns.kbps ?? 192, end) : 0),
    blocked: r ? undefined : "Choose the new audio first.",
    quality: conv ? { tone: "info", title: "Video stays original", text: d.mismatch === "loop" ? "The picture is copied. The new audio is converted so it can repeat cleanly." : `The picture is copied. ${CONTAINERS[c]!.label} can't hold ${codec(ns!.codec)} audio, so the new track is converted.` } : same("Video is copied exactly as it is, without re-encoding."),
  };
}

export function planRemove(f: MediaFile, d: RemoveDraft): Plan {
  const gone = of(f, "audio").filter((s) => d.mode === "all" || d.ids.includes(s.id));
  const args = ["-map", "0", ...(d.mode === "all" ? ["-map", "-0:a"] : gone.flatMap((s) => ["-map", "-" + idx(f, s)])), "-c", "copy"];
  return {
    lanes: f.streams.map((s) => lane(s, gone.includes(s) ? "remove" : "copy")), args, ext: f.container, duration: f.duration, work: "copy",
    size: f.size - gone.reduce((n, s) => n + bytes(s.kbps ?? 0, f.duration), 0),
    blocked: gone.length ? undefined : "Select at least one audio track to remove.",
    quality: same("Everything you keep is copied exactly as it is, without re-encoding."),
  };
}

export function planRemux(f: MediaFile, d: RemuxDraft): Plan {
  const c = CONTAINERS[d.container]!, args: string[] = [];
  let conv = false, dropped = 0, bad: Stream | undefined, removed = 0;
  const codecs: string[] = [], position = { video: 0, audio: 0, subtitle: 0 };
  const lanes = f.streams.map((s) => {
    const ft = fit(d.container, s);
    const drop = (note?: string) => { removed += bytes(s.kbps ?? 0, f.duration); return lane(s, "remove", note); };
    if (d.skip.includes(s.id) || (s.kind === "subtitle" && !d.subs)) return drop();
    if (ft === "no" && s.kind === "video") { bad = s; return lane(s, "blocked"); }
    if (ft === "no" || (ft === "convert" && d.unfit === "leave")) { dropped++; return drop(`${c.label} can't hold ${s.image ? "image subtitles" : codec(s.codec)}`); }
    const n = position[s.kind]++;
    args.push("-map", idx(f, s));
    if (ft === "convert") { conv = true; codecs.push(`-c:a:${n}`, c.conv === "opus" ? "libopus" : "aac"); return { ...lane(s, "convert"), word: `To ${codec(c.conv)}` }; }
    if (ft === "text") { codecs.push(`-c:s:${n}`, d.container === "mkv" ? "srt" : c.text!); return { ...lane(s, "convert"), word: `To ${codec(d.container === "mkv" ? "srt" : c.text!)}` }; }
    return lane(s, "copy");
  });
  args.push("-c", "copy", ...codecs, "-map_metadata", d.metadata ? "0" : "-1");
  if (d.faststart && ["mp4", "mov"].includes(d.container)) args.push("-movflags", "+faststart");
  const kept = lanes.some((l) => l.outcome !== "remove");
  const quality: Quality = bad
    ? { tone: "blocked", title: `${c.label} can't hold ${codec(bad.codec)} video`, text: "It would need full re-encoding, which Remux never does. Choose MKV to keep this video untouched." }
    : conv ? { tone: "loss", title: "Some audio needs converting", text: `Video is copied. Audio that ${c.label} can't hold is converted, with slight quality loss.` }
      : same(dropped ? "Kept tracks are copied without re-encoding. Tracks that don't fit are left out." : "Video and audio are copied exactly as they are, without re-encoding.");
  return { lanes, args, ext: d.container, duration: f.duration, work: conv ? "convert" : "copy", size: f.size - removed, quality, blocked: bad ? quality.title + "." : kept ? undefined : "Keep at least one track." };
}

export function command(f: MediaFile, p: Plan, out: string) {
  return ["ffmpeg", "-i", `"${f.folder}\\${f.name}"`, ...p.args, `"${out}"`].join(" ");
}

/** Why a file can't be used with a tool, or undefined when it can. */
export function unsuitable(op: OpId, f: MediaFile): string | undefined {
  if (f.error) return "This file is damaged.";
  const video = of(f, "video").length > 0, audio = of(f, "audio").length > 0;
  if (op === "convert") return video ? "This is a video. Use Extract audio to save its sound." : audio ? undefined : "No audio in this file.";
  if (!video) return op === "extract" ? "This is already an audio file. Use Convert audio instead." : "This tool works with video files.";
  if ((op === "extract" || op === "remove") && !audio) return "This video has no audio.";
}
