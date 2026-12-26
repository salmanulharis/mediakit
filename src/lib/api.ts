import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { AppError, Chapter, Engine, Font, Fx, Hardware, Job, Listen, Loudness, MediaInfo, Planned, Request, Sample, Segment, Settings, SubDoc, WaveView } from "./types";

/** A new preview waits until the last one has been cleaned up. */
let closing: Promise<unknown> = Promise.resolve();
const preview = <T>(name: string, args: Record<string, unknown>) => closing.then(() => invoke<T>(name, args));

/** Every call the window can make. The backend decides what runs. */
export const api = {
  boot: () => invoke<{ settings: Settings; jobs: Job[]; version: string; files: string[] }>("boot"),
  engine: (refresh = false) => invoke<Engine>("engine", { refresh }),
  setEngine: (ffmpeg: string | null, ffprobe: string | null) => invoke<Engine>("set_engine", { ffmpeg, ffprobe }),
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),
  expand: (paths: string[]) => invoke<string[]>("expand", { paths }),
  inspect: (path: string) => invoke<MediaInfo>("inspect", { path }),
  close: (path: string) => invoke<void>("close_file", { path }),
  thumbnail: (path: string) => invoke<string | null>("thumbnail", { path }),
  plan: (requests: Request[]) => invoke<Planned[]>("plan", { requests }),
  hardware: () => invoke<Hardware[]>("hardware"),
  /** Lets the window play one opened file. */
  previewOpen: (path: string) => preview<void>("preview_open", { path }).then(() => convertFileSrc(path)),
  previewClose: () => (closing = invoke<void>("preview_close").catch(() => {})),
  previewFrame: (path: string, at: number) => preview<string>("preview_frame", { path, at }),
  previewStrip: (path: string) => preview<string | null>("preview_strip", { path }),
  previewChunk: (path: string, n: number) => preview<string>("preview_chunk", { path, n }).then((p) => convertFileSrc(p)),
  sample: (request: Request, at: number, seconds: number) => invoke<Sample>("sample", { request, at, seconds }),
  sampleCancel: () => invoke<void>("sample_cancel"),
  sampleCompare: (at: number) => invoke<[string, string]>("sample_compare", { at }),
  sampleOpen: () => invoke<void>("sample_open"),
  /** Peak and average levels for each column of a stretch. */
  wave: (path: string, track: number, from: number, to: number, columns: number) => preview<WaveView>("wave", { path, track, from, to, columns }),
  silences: (path: string, track: number, level: number, least: number) => preview<Segment[]>("silences", { path, track, level, least }),
  /** 48 kHz stereo samples of one stretch, with every setting applied. */
  listen: (what: Listen, ahead: boolean) => preview<ArrayBuffer>("listen", { what, ahead }),
  measure: (path: string, track: number, fx: Fx, segments: Segment[], mute: boolean) => preview<Loudness>("measure", { path, track, fx, segments, mute }),
  subtitles: (path: string, stream: number | null) => preview<SubDoc>("subtitles", { path, stream }),
  fonts: (text: string) => invoke<Font[]>("fonts", { text }),
  drawn: (request: Request, at: number) => preview<string>("drawn", { request, at }),
  chapters: (path: string) => invoke<Chapter[]>("chapters", { path }),
  start: (requests: Request[]) => invoke<{ ids: number[]; skipped: string[] }>("start", { requests }),
  cancel: (id: number) => invoke<void>("cancel", { id }),
  retry: (id: number) => invoke<void>("retry", { id }),
  remove: (id: number | null) => invoke<void>("remove", { id }),
  openResult: (id: number, reveal: boolean) => invoke<void>("open_result", { id, reveal }),
  revealSource: (path: string) => invoke<void>("reveal_source", { path }),
  openLogs: () => invoke<void>("open_logs"),
  pick: (kind: "media" | "audio" | "subtitle" | "picture" | "chapters" | "folder" | "ffmpeg" | "ffprobe", multiple = false) => invoke<string[]>("pick", { kind, multiple }),
  quit: () => invoke<void>("quit"),
};
export const asError = (e: unknown): AppError => (e && typeof e === "object" && "message" in e ? (e as AppError) : { message: String(e) });
