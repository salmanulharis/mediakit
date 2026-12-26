/** Mirrors src-tauri/src/domain.rs. */
export type Kind = "video" | "audio" | "subtitle" | "cover" | "attachment" | "data";
export type OpId = "extract" | "convert" | "replace" | "remove" | "container";
export type Route = { name: "home" | "tools" | "queue" | "settings" } | { name: "op"; op: OpId; focus?: "subtitles" };
export interface AppError { message: string; detail?: string | null }

export interface Stream {
  index: number; kind: Kind; codec: string; profile: string | null; title: string | null; lang: string | null;
  kbps: number | null; channels: number | null; channelLayout: string | null; sampleRate: number | null; bitDepth: number | null;
  width: number | null; height: number | null; fps: number | null; isDefault: boolean; forced: boolean; image: boolean;
  duration: number | null; start: number; nativeExt: string | null; nativeNote: string | null;
}
export interface MediaInfo {
  path: string; name: string; folder: string; size: number; duration: number | null; container: string; containerLabel: string;
  kbps: number | null; chapters: number; streams: Stream[];
}
export interface MediaFile extends MediaInfo { state: "reading" | "ready" | "error"; error?: AppError; thumb?: string }

export interface AudioOpts { format: string; kbps: number; rate: number; channels: number; depth: number }
export interface Addition { path: string; stream: number | null; lang: string; title: string; offsetMs: number }
export type Length = "full" | "trim" | "loop";
export type Unfit = "ask" | "convert" | "leave";
export type Operation =
  | { op: "extract" | "convert"; track: number; audio: AudioOpts }
  | { op: "replace"; additions: Addition[]; keep: number[]; defaultTrack: number; length: Length }
  | { op: "remove"; tracks: number[] }
  | { op: "container"; container: string; skip: number[]; audioFit: Unfit; otherFit: Unfit; faststart: boolean; metadata: boolean };
export interface Request { source: string; folder: string | null; name: string | null; labelTrack: boolean; operation: Operation }

export type Outcome = "copy" | "convert" | "remove" | "add" | "blocked";
export interface Lane { id: string; kind: Kind; label: string; detail: string; outcome: Outcome; note: string | null; word: string | null; from: number; to: number }
export interface Plan {
  source: string; lanes: Lane[]; quality: { tone: "same" | "info" | "loss" | "blocked"; title: string; text: string };
  ext: string; size: number; duration: number | null; total: number | null; blocked: string | null;
  needs: { audio: boolean; other: boolean; convertTo: string | null; useMkv: boolean };
  copy: boolean; command: string; folder: string; base: string; output: string; clash: "source" | "exists" | null;
}
export interface Planned { plan: Plan | null; error: AppError | null }

export type JobStatus = "waiting" | "inspecting" | "processing" | "verifying" | "completed" | "cancelled" | "failed";
export interface Job {
  id: number; op: OpId; source: string; plan: Plan; status: JobStatus; progress: number | null; speed: number | null; eta: number | null;
  error: AppError | null; warning: AppError | null; took: number | null; resultSize: number | null;
}

export interface Settings {
  version: number; theme: "system" | "light" | "dark"; sidebar: "auto" | "open" | "closed"; folder: string | null;
  naming: "same" | "suffix"; existing: "number" | "ask" | "skip"; concurrency: number; ffmpeg: string | null; ffprobe: string | null;
}
export interface Engine { ffmpeg: string; ffprobe: string; version: string; license: string; custom: boolean; formats: string[] }
export interface Toast { id: number; tone: "info" | "ok" | "bad"; text: string; action?: { label: string; run: () => void } }
export interface Confirm { title: string; text: string; confirm: string; cancel?: string; danger?: boolean; run: () => void }
