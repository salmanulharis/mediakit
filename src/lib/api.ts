import { invoke } from "@tauri-apps/api/core";
import type { AppError, Engine, Job, MediaInfo, Planned, Request, Settings } from "./types";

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
  start: (requests: Request[]) => invoke<{ ids: number[]; skipped: string[] }>("start", { requests }),
  cancel: (id: number) => invoke<void>("cancel", { id }),
  retry: (id: number) => invoke<void>("retry", { id }),
  remove: (id: number | null) => invoke<void>("remove", { id }),
  openResult: (id: number, reveal: boolean) => invoke<void>("open_result", { id, reveal }),
  revealSource: (path: string) => invoke<void>("reveal_source", { path }),
  openLogs: () => invoke<void>("open_logs"),
  pick: (kind: "media" | "audio" | "folder" | "ffmpeg" | "ffprobe", multiple = false) => invoke<string[]>("pick", { kind, multiple }),
  quit: () => invoke<void>("quit"),
};
export const asError = (e: unknown): AppError => (e && typeof e === "object" && "message" in e ? (e as AppError) : { message: String(e) });
