import type { MediaFile, OpId, Stream } from "./types";

export const LANGS: Record<string, string> = { und: "Not specified", mal: "Malayalam", eng: "English", tam: "Tamil", hin: "Hindi", kan: "Kannada", tel: "Telugu", ben: "Bengali", mar: "Marathi", guj: "Gujarati", pan: "Punjabi", urd: "Urdu", ara: "Arabic", fra: "French", deu: "German", spa: "Spanish", ita: "Italian", por: "Portuguese", rus: "Russian", jpn: "Japanese", kor: "Korean", zho: "Chinese" };
const ALIAS: Record<string, string> = { ml: "mal", en: "eng", ta: "tam", hi: "hin", kn: "kan", te: "tel", fre: "fra", ger: "deu", chi: "zho", ja: "jpn", fr: "fra", de: "deu", es: "spa" };
export const langCode = (l?: string | null) => { const c = l ? (ALIAS[l] ?? l) : "und"; return c; };
export const lang = (l?: string | null) => LANGS[langCode(l)] ?? l!.toUpperCase();
const CODECS: Record<string, string> = {
  h264: "H.264", hevc: "H.265", av1: "AV1", vp9: "VP9", vp8: "VP8", prores: "ProRes", mpeg4: "MPEG-4", mpeg2video: "MPEG-2",
  aac: "AAC", ac3: "Dolby Digital", eac3: "Dolby Digital Plus", dts: "DTS", truehd: "Dolby TrueHD", mp3: "MP3", opus: "Opus", flac: "FLAC", vorbis: "Vorbis", alac: "ALAC",
  subrip: "SRT", ass: "ASS", mov_text: "MP4 text", webvtt: "WebVTT", hdmv_pgs_subtitle: "PGS image", dvd_subtitle: "DVD image", dvb_subtitle: "DVB image", mjpeg: "JPEG", png: "PNG",
};
export const codec = (c: string) => CODECS[c] ?? (c.startsWith("pcm_") ? "PCM" : c.toUpperCase());

export function size(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 1 : 2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(bytes >= 100 * 1024 ** 2 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
export function time(s: number) {
  s = Math.round(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}
export function left(s: number) {
  if (s < 5) return "A few seconds left";
  if (s < 60) return `About ${Math.ceil(s / 5) * 5} seconds left`;
  return `About ${Math.ceil(s / 60)} min left`;
}
/** 1:02:03.45, without trailing zeros. */
export function clock(s: number, places = 3) {
  const r = Math.round(Math.max(0, s) * 1000) / 1000, h = Math.floor(r / 3600), m = Math.floor(r / 60) % 60, x = (r % 60).toFixed(places).padStart(places ? places + 3 : 2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`;
}
/** Reads 75, 1:15 or 1:02:03.5. */
export function parseClock(t: string): number | undefined {
  const p = t.trim().replace(",", ".").split(":");
  if (p.length > 3 || p.some((x) => !/^\d+(\.\d*)?$/.test(x.trim()))) return;
  return p.reduce((n, x) => n * 60 + Number(x), 0);
}
export const channels = (n?: number | null) => (n === 1 ? "Mono" : n === 2 ? "Stereo" : n === 6 ? "5.1 surround" : n === 8 ? "7.1 surround" : n ? `${n} channels` : "");
export const resolution = (s?: Stream) => (s?.width && s.height ? `${s.width} × ${s.height}` : "");
export const count = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const of = (f: MediaFile, k: Stream["kind"]) => f.streams.filter((s) => s.kind === k);
export const isVideo = (f: MediaFile) => f.streams.some((s) => s.kind === "video");
/** A subtitle file by itself. */
export const isText = (f: MediaFile) => f.streams.length > 0 && f.streams.every((s) => s.kind === "subtitle");
export const fileName = (p: string) => p.slice(Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/")) + 1);

export function trackName(f: MediaFile, s: Stream) {
  if (s.kind === "video") return "Video";
  if (s.kind === "cover") return "Cover art";
  if (s.kind === "data") return "Camera or timecode data";
  return s.title ?? (s.lang ? lang(s.lang) : `${s.kind === "audio" ? "Audio" : s.kind === "subtitle" ? "Subtitle" : "Attachment"} ${of(f, s.kind).findIndex((x) => x.index === s.index) + 1}`);
}
export function streamDetail(s: Stream) {
  if (s.kind === "video") return [codec(s.codec), resolution(s)].filter(Boolean).join(", ");
  if (s.kind === "audio") return [codec(s.codec), s.channels === 6 ? "5.1" : channels(s.channels)].filter(Boolean).join(", ");
  return s.kind === "data" || s.kind === "attachment" ? "" : codec(s.codec);
}
/** Same rules Windows applies to file names. The backend checks again. */
export function nameError(n: string): string | undefined {
  if (!n.trim()) return "Enter a file name.";
  if (/[<>:"/\\|?*\x00-\x1f]/.test(n)) return 'A file name can\'t contain < > : " / \\ | ? *';
  if (/[. ]$/.test(n)) return "A file name can't end with a dot or a space.";
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n.split(".")[0]!.trim())) return "Windows reserves this name. Choose another.";
  if (n.length > 200) return "This name is too long.";
}
export function unsuitable(op: OpId, f: MediaFile): string | undefined {
  if (f.state === "error") return f.error!.message;
  const v = isVideo(f), a = of(f, "audio").length;
  if (op === "video" || op === "merge" || op === "frames") return v ? undefined : "This tool works with video files.";
  if (op === "streams" || op === "mix" || op === "audio" || op === "join" || op === "convert") { if (op === "streams") return isText(f) ? "This is a subtitle file. Open the video it belongs to." : undefined; return a ? undefined : "This file has no audio."; }
  if (op === "text" || op === "track") return of(f, "subtitle").some((s) => op === "track" ? !isText(f) : !s.image) ? undefined : op === "track" ? "This file has no subtitle tracks." : of(f, "subtitle").length ? "These subtitles are pictures, so there's no text to edit." : v ? undefined : "This file has no subtitles.";
  if (!v) return op === "extract" ? "This is already an audio file. Convert it instead." : "This tool works with video files.";
  if (!a && (op === "extract" || op === "remove")) return "This video has no audio.";
}

/* Labels for the formats and containers the backend offers. */
export const FORMATS: Record<string, { label: string; hint: string; lossy?: boolean; codec: string }> = {
  mp3: { label: "MP3", hint: "Plays almost everywhere", lossy: true, codec: "mp3" },
  m4a: { label: "M4A (AAC)", hint: "Good for phones and Apple devices", lossy: true, codec: "aac" },
  opus: { label: "Opus", hint: "Best sound at small sizes", lossy: true, codec: "opus" },
  ogg: { label: "OGG (Vorbis)", hint: "For games and older open-source players", lossy: true, codec: "vorbis" },
  flac: { label: "FLAC", hint: "Lossless and compressed", codec: "flac" },
  alac: { label: "Apple Lossless (ALAC)", hint: "Lossless, for iTunes and Apple devices", codec: "alac" },
  wav: { label: "WAV", hint: "Uncompressed, for editing", codec: "pcm" },
};
export const CONTAINERS: Record<string, { label: string; hint: string }> = {
  mkv: { label: "MKV", hint: "Holds every kind of track" },
  mp4: { label: "MP4", hint: "Plays on most phones, TVs and browsers" },
  mov: { label: "MOV", hint: "For Final Cut Pro and QuickTime" },
  webm: { label: "WebM", hint: "For websites. Accepts few formats" },
};
