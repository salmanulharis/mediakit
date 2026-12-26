import type { MediaFile, Stream } from "./types";

export const LANGS: Record<string, string> = { mal: "Malayalam", eng: "English", tam: "Tamil", hin: "Hindi", kan: "Kannada", tel: "Telugu", und: "Not specified" };
export const CODECS: Record<string, string> = {
  h264: "H.264", hevc: "H.265", av1: "AV1", vp9: "VP9", vp8: "VP8", prores: "ProRes",
  aac: "AAC", ac3: "Dolby Digital", mp3: "MP3", opus: "Opus", flac: "FLAC", pcm: "PCM", vorbis: "Vorbis", alac: "ALAC",
  srt: "SRT", pgs: "PGS image", ass: "ASS", mov_text: "MP4 text", webvtt: "WebVTT",
};
export const codec = (c: string) => CODECS[c] ?? c.toUpperCase();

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
export const channels = (n?: number) => (n === 1 ? "Mono" : n === 2 ? "Stereo" : n === 6 ? "5.1 surround" : n === 8 ? "7.1 surround" : n ? `${n} channels` : "");
export const resolution = (s?: Stream) => (s?.width && s.height ? `${s.width} × ${s.height}` : "");
export const count = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const of = (f: MediaFile, k: Stream["kind"]) => f.streams.filter((s) => s.kind === k);
export const isVideo = (f: MediaFile) => f.streams.some((s) => s.kind === "video");
export const splitName = (n: string) => { const i = n.lastIndexOf("."); return i > 0 ? [n.slice(0, i), n.slice(i + 1)] : [n, ""]; };

export function streamDetail(s: Stream) {
  if (s.kind === "video") return [codec(s.codec), resolution(s)].filter(Boolean).join(", ");
  if (s.kind === "audio") return [codec(s.codec), s.channels === 6 ? "5.1" : channels(s.channels)].filter(Boolean).join(", ");
  return codec(s.codec);
}
/** Same rules Windows applies to file names. */
export function nameError(n: string): string | undefined {
  if (!n.trim()) return "Enter a file name.";
  if (/[<>:"/\\|?*\x00-\x1f]/.test(n)) return 'A file name can\'t contain < > : " / \\ | ? *';
  if (/[. ]$/.test(n)) return "A file name can't end with a dot or a space.";
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n.split(".")[0]!)) return "Windows reserves this name. Choose another.";
  if (n.length > 200) return "This name is too long.";
}
