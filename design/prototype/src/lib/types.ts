export type Kind = "video" | "audio" | "subtitle";
export type OpId = "extract" | "convert" | "replace" | "remove" | "remux";
export type Route = { name: "home" | "tools" | "queue" | "settings" } | { name: "op"; op: OpId; focus?: "subtitles" };

export interface Stream {
  id: string; kind: Kind; codec: string; title: string; lang?: string;
  kbps?: number; channels?: number; sampleRate?: number; bitDepth?: number;
  width?: number; height?: number; fps?: number; image?: boolean; main?: boolean;
}
export interface MediaFile {
  id: string; name: string; folder: string; size: number; duration: number; container: string;
  streams: Stream[]; thumb?: string; error?: string; local?: boolean; note?: string;
}

export type Outcome = "copy" | "convert" | "remove" | "add" | "blocked";
export interface Lane { id: string; kind: Kind; label: string; detail: string; outcome: Outcome; note?: string; word?: string; from?: number; to?: number }
export interface Quality { tone: "same" | "info" | "loss" | "blocked"; title: string; text: string }
export interface Plan { lanes: Lane[]; ext: string; size: number; quality: Quality; blocked?: string; args: string[]; work: "copy" | "convert"; duration: number }

export type JobStatus = "waiting" | "processing" | "completed" | "cancelled" | "failed";
export interface Job {
  id: string; op: OpId; source: string; output: string; folder: string; plan: Plan; command: string;
  status: JobStatus; progress: number; seconds: number; eta?: number; willFail?: boolean; error?: string; took?: number;
}

export interface Prefs {
  theme: "system" | "light" | "dark"; sidebar: "auto" | "open" | "closed";
  folder: string; naming: "same" | "suffix"; existing: "number" | "ask" | "skip";
  concurrency: number; hardware: "auto" | "off";
}
export interface Toast { id: number; tone: "info" | "ok" | "bad"; text: string; action?: { label: string; run: () => void } }
export interface Confirm { title: string; text: string; confirm: string; danger?: boolean; alt?: { label: string; run: () => void }; run: () => void }
