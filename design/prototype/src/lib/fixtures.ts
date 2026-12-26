import kerala from "../assets/kerala.png";
import type { MediaFile, Stream } from "./types";

const svg = (b: string) => "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180">${b}</svg>`);
const riverbank = svg(`<rect width="320" height="180" fill="#22304a"/><rect y="70" width="320" height="50" fill="#b8694a"/><rect y="52" width="320" height="26" fill="#6d4c5c"/><circle cx="222" cy="98" r="17" fill="#f3c98b"/><path d="M0 104q50-26 104-8t92 4 124-8v30H0z" fill="#1c2438"/><rect y="116" width="320" height="64" fill="#2b3550"/><path d="M196 126h54M206 136h34M200 147h44M212 158h22" stroke="#e0a676" stroke-width="3"/><path d="M58 138q34 15 84 0l-9 13H70z" fill="#0c111d"/><path d="M98 138v-23M90 115q8-9 16 0z" stroke="#0c111d" stroke-width="4" fill="#0c111d"/>`);
const lesson = (n: number) => svg(`<rect width="320" height="180" fill="#e9ecef"/><rect x="26" y="24" width="180" height="112" fill="#29423b"/><path d="M44 52h${70 + n * 14}M44 72h120M44 92h${60 + n * 18}" stroke="#dfe9e4" stroke-width="5"/><circle cx="254" cy="82" r="20" fill="#7a543f"/><path d="M214 180q2-66 40-66t40 66z" fill="#54628a"/>`);

const v = (codec: string, w: number, h: number, kbps: number, fps = 25): Stream => ({ id: "v0", kind: "video", codec, title: "Video", width: w, height: h, kbps, fps });
const a = (n: number, title: string, lang: string, codec: string, ch: number, kbps: number, x: Partial<Stream> = {}): Stream => ({ id: "a" + n, kind: "audio", title, lang, codec, channels: ch, kbps, sampleRate: 48000, main: n === 0, ...x });
const s = (n: number, title: string, lang: string, codec: string, image = false): Stream => ({ id: "s" + n, kind: "subtitle", title, lang, codec, image });
const GB = 1024 ** 3, MB = 1024 ** 2;

export const MOVIE: MediaFile = {
  id: "movie", name: "പുഴയോരം (2024).mkv", folder: "D:\\Movies", container: "mkv", size: 8.42 * GB, duration: 8076, thumb: riverbank,
  streams: [v("hevc", 1920, 1080, 7770, 24), a(0, "മലയാളം", "mal", "ac3", 6, 640), a(1, "മലയാളം (stereo)", "mal", "aac", 2, 192), a(2, "தமிழ்", "tam", "aac", 2, 192), a(3, "Director's commentary", "eng", "opus", 2, 96),
    s(0, "മലയാളം", "mal", "srt"), s(1, "English", "eng", "srt"), s(2, "English (signs)", "eng", "pgs", true)],
};
export const VIDEO: MediaFile = {
  id: "video", name: "Kerala Backwaters.mp4", folder: "C:\\Users\\You\\Videos", container: "mp4", size: 1.2 * GB, duration: 1458, thumb: kerala,
  streams: [v("h264", 1920, 1080, 6870), a(0, "മലയാളം", "mal", "aac", 2, 192)],
};
export const WAV: MediaFile = {
  id: "wav", name: "അഭിമുഖം – റെക്കോർഡിംഗ് 03.wav", folder: "C:\\Users\\You\\Recordings", container: "wav", size: 694 * MB, duration: 2527,
  streams: [a(0, "Recording", "mal", "pcm", 2, 2304, { bitDepth: 24 })],
};
export const MP3: MediaFile = {
  id: "mp3", name: "Monsoon Theme.mp3", folder: "C:\\Users\\You\\Music", container: "mp3", size: 8.7 * MB, duration: 228,
  streams: [a(0, "Monsoon Theme", "und", "mp3", 2, 320, { sampleRate: 44100 })],
};
export const DUB: MediaFile = {
  id: "dub", name: "Backwaters narration (English).wav", folder: "C:\\Users\\You\\Recordings", container: "wav", size: 392 * MB, duration: 1426,
  streams: [a(0, "Narration", "eng", "pcm", 2, 2304, { bitDepth: 24 })],
};
export const BROKEN: MediaFile = {
  id: "broken", name: "Wedding clip 07.mp4", folder: "E:\\DCIM", container: "mp4", size: 212 * MB, duration: 0, streams: [],
  error: "The end of this file is missing, so MediaKit can't find its tracks. This usually happens when a recording or copy was interrupted.",
};
const course = (n: number, name: string, c: string, vc: string, ac: string, mins: number, subs = false): MediaFile => ({
  id: "lesson" + n, name, folder: "D:\\Course", container: c, duration: mins * 60 + n * 7, size: mins * 60 * 420 * 1024, thumb: lesson(n),
  streams: [v(vc, 1280, 720, 3200, 30), a(0, "മലയാളം", "mal", ac, 2, 160), ...(subs ? [s(0, "മലയാളം", "mal", "srt")] : [])],
});
export const BATCH: MediaFile[] = [
  course(1, "പാഠം 01 – ആമുഖം.mp4", "mp4", "h264", "aac", 18),
  course(2, "പാഠം 02 – അടിസ്ഥാനങ്ങൾ.mkv", "mkv", "h264", "aac", 26, true),
  course(3, "പാഠം 03 – പരിശീലനം.mkv", "mkv", "hevc", "opus", 31, true),
  course(4, "പാഠം 04 – സംഗ്രഹം.mov", "mov", "h264", "aac", 12),
];
export const SAMPLES = [
  { id: "movie", label: "Movie", hint: "4 audio and 3 subtitle tracks", files: [MOVIE] },
  { id: "video", label: "MP4 video", hint: "One audio track", files: [VIDEO] },
  { id: "wav", label: "WAV recording", hint: "Uncompressed, 24-bit", files: [WAV] },
  { id: "mp3", label: "MP3 song", hint: "320 kbps", files: [MP3] },
  { id: "batch", label: "Four lessons", hint: "Mixed formats, for batch work", files: BATCH },
  { id: "broken", label: "Damaged video", hint: "Shows how errors look", files: [BROKEN] },
];
/** Files that pretend to exist on disk, so name collisions can be tried. */
export const ON_DISK = ["C:\\Users\\You\\Videos\\Kerala Backwaters.m4a"];
