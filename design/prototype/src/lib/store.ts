import { useSyncExternalStore } from "react";
import { BATCH, MOVIE, MP3, ON_DISK, SAMPLES, VIDEO, WAV } from "./fixtures";
import { count, isVideo, of, splitName } from "./format";
import { command, planConvert, planExtract, planRemove, planRemux } from "./plan";
import type { Confirm, Job, MediaFile, OpId, Plan, Prefs, Route, Toast } from "./types";

export const DEFAULT_PREFS: Prefs = { theme: "system", sidebar: "auto", folder: "source", naming: "same", existing: "number", concurrency: 1, hardware: "auto" };
const KEY = "mediakit-prototype-prefs";
function loadPrefs(): Prefs {
  try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return DEFAULT_PREFS; }
}

interface State {
  route: Route; files: MediaFile[]; selected?: string; off: string[]; replacement: MediaFile | null;
  drafts: Record<string, unknown>; jobs: Job[]; prefs: Prefs; toasts: Toast[]; confirm?: Confirm;
  shortcuts: boolean; failNext: boolean; fast: boolean;
}
let state: State = { route: { name: "home" }, files: [], off: [], replacement: null, drafts: {}, jobs: [], prefs: loadPrefs(), toasts: [], shortcuts: false, failNext: false, fast: false };
const subs = new Set<() => void>();
export const get = () => state;
export function set(p: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof p === "function" ? p(state) : p) };
  subs.forEach((f) => f());
}
export function useStore<T>(pick: (s: State) => T): T {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => pick(state));
}

/* Preferences ------------------------------------------------------------ */
export function setPrefs(p: Partial<Prefs>) {
  set((s) => ({ prefs: { ...s.prefs, ...p } }));
  try { localStorage.setItem(KEY, JSON.stringify(state.prefs)); } catch { /* private window: keep in memory */ }
}

/* Navigation and messages ------------------------------------------------ */
export const go = (route: Route) => set({ route });
export const openOp = (op: OpId, focus?: "subtitles") => go({ name: "op", op, focus });
let toastId = 0;
export function toast(text: string, tone: Toast["tone"] = "info", action?: Toast["action"]) {
  const t = { id: ++toastId, tone, text, action };
  set((s) => ({ toasts: [...s.toasts.filter((x) => x.text !== text), t].slice(-3) }));
  setTimeout(() => dismiss(t.id), action || tone === "bad" ? 8000 : 4500);
}
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
export const ask = (confirm?: Confirm) => set({ confirm });

/* Files ------------------------------------------------------------------ */
export function addFiles(list: MediaFile[], replace = false) {
  if (!list.length) return;
  const { route, files } = state;
  if (route.name === "op" && route.op === "replace" && files.some(isVideo) && list.every((f) => !f.error && !isVideo(f))) { set({ replacement: list[0]! }); return; }
  const base = replace ? [] : files;
  const fresh = list.filter((f) => !base.some((b) => b.id === f.id));
  if (!fresh.length) { toast(list.length === 1 ? "This file is already open." : "These files are already open."); return; }
  const next = [...base, ...fresh];
  set({ files: next, selected: fresh[0]!.id, off: replace ? [] : state.off, replacement: replace ? null : state.replacement, route: route.name === "op" ? route : { name: "home" } });
}
export function removeFile(id: string) {
  set((s) => {
    const files = s.files.filter((f) => f.id !== id);
    return { files, selected: s.selected === id ? files[0]?.id : s.selected, off: s.off.filter((x) => x !== id) };
  });
}
export const closeAll = () => set({ files: [], off: [], selected: undefined, replacement: null });
export function loadSample(id: string) {
  const s = SAMPLES.find((x) => x.id === id);
  if (s) addFiles(s.files, true);
}
export const active = (s: State) => s.files.filter((f) => !s.off.includes(f.id));

/* Output names ----------------------------------------------------------- */
const SUFFIX: Record<OpId, string> = { extract: " - audio", convert: " - converted", replace: " - new audio", remove: " - no audio", remux: " - remux" };
export function folderFor(f: MediaFile, choice: string) { return choice === "source" ? f.folder : choice; }
export function baseName(f: MediaFile, op: OpId) { return splitName(f.name)[0] + (state.prefs.naming === "suffix" ? SUFFIX[op] : ""); }
export function taken(path: string): "source" | "exists" | undefined {
  const p = path.toLowerCase(), eq = (x: string) => x.toLowerCase() === p;
  if (state.files.some((f) => eq(`${f.folder}\\${f.name}`)) || (state.replacement && eq(`${state.replacement.folder}\\${state.replacement.name}`))) return "source";
  if (ON_DISK.some(eq) || state.jobs.some((j) => !["failed", "cancelled"].includes(j.status) && eq(`${j.folder}\\${j.output}`))) return "exists";
}
export function freeName(folder: string, base: string, ext: string, extra: string[] = []) {
  let name = `${base}.${ext}`;
  for (let n = 1; taken(`${folder}\\${name}`) || extra.includes(`${folder}\\${name}`.toLowerCase()); n++) name = `${base} (${n}).${ext}`;
  return name;
}

/* Queue simulation ------------------------------------------------------- */
let jobId = 0;
export interface JobInput { op: OpId; file: MediaFile; plan: Plan; output: string; folder: string }
export function addJobs(list: JobInput[]): string[] {
  const made = list.map(({ op, file, plan, output, folder }, i): Job => ({
    id: `job${++jobId}`, op, source: file.name, output, folder, plan, command: command(file, plan, `${folder}\\${output}`),
    status: "waiting", progress: 0, willFail: i === 0 && state.failNext,
    seconds: (plan.work === "copy" ? 7 : 14) + Math.min(10, plan.duration / 900),
  }));
  set((s) => ({ jobs: [...s.jobs, ...made], failNext: false }));
  return made.map((j) => j.id);
}
export const patchJob = (id: string, p: Partial<Job>) => set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...p } : j)) }));
export const cancelJob = (id: string) => { patchJob(id, { status: "cancelled", eta: undefined }); toast("Cancelled. The unfinished file was discarded."); };
export function retryJob(id: string) {
  const j = state.jobs.find((x) => x.id === id)!;
  const output = taken(`${j.folder}\\${j.output}`) ? freeName(j.folder, ...(splitName(j.output) as [string, string])) : j.output;
  patchJob(id, { status: "waiting", progress: 0, error: undefined, willFail: false, took: undefined, output });
}
export const removeJob = (id: string) => set((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) }));
export const isDone = (j: Job) => !["waiting", "processing"].includes(j.status);
export const openFolder = (folder: string) => toast(`The desktop app would open ${folder}`);

export function startSimulation() {
  let last = performance.now();
  const id = setInterval(() => {
    const now = performance.now(), dt = Math.min(2, (now - last) / 1000) * (state.fast ? 6 : 1);
    last = now;
    if (!state.jobs.some((j) => !isDone(j))) return;
    let running = state.jobs.filter((j) => j.status === "processing").length;
    const finished: Job[] = [];
    const jobs = state.jobs.map((j): Job => {
      if (j.status === "waiting" && running < state.prefs.concurrency) { running++; return { ...j, status: "processing", progress: 0, took: 0, eta: j.seconds }; }
      if (j.status !== "processing") return j;
      const wobble = 0.75 + 0.5 * Math.abs(Math.sin(now / 900 + j.seconds));
      const progress = Math.min(1, j.progress + (dt * wobble) / j.seconds), took = (j.took ?? 0) + dt;
      if (j.willFail && progress > 0.55) { const n: Job = { ...j, status: "failed", took, eta: undefined, error: "There isn't enough free space in the output folder. Free up some space or choose another folder, then retry." }; finished.push(n); return n; }
      if (progress >= 1) { const n: Job = { ...j, status: "completed", progress: 1, took, eta: undefined }; finished.push(n); return n; }
      return { ...j, progress, took, eta: progress > 0.06 ? ((1 - progress) * took) / progress : undefined };
    });
    set({ jobs });
    for (const j of finished) {
      const watching = state.route.name === "queue" || (state.route.name === "op" && state.route.op === j.op);
      if (j.status === "failed") toast(`${j.output} couldn't be created.`, "bad", { label: "View queue", run: () => go({ name: "queue" }) });
      else if (!watching) toast(`${j.output} is ready.`, "ok", { label: "Open folder", run: () => openFolder(j.folder) });
    }
  }, 160);
  return () => clearInterval(id);
}

/** One job in every state, for reviewing the queue without waiting. */
export function loadExampleQueue() {
  const audio = { kbps: 192, rate: 0, ch: 0, depth: 0 };
  const mk = (op: OpId, file: MediaFile, plan: Plan): JobInput => ({ op, file, plan, folder: file.folder, output: freeName(file.folder, baseName(file, op) + (plan.ext === file.container ? " - edited" : ""), plan.ext) });
  const ids = addJobs([
    mk("extract", MOVIE, planExtract(MOVIE, { ...audio, track: "a0", format: "original" })),
    mk("convert", WAV, planConvert(WAV, { ...audio, format: "mp3" })),
    mk("remove", VIDEO, planRemove(VIDEO, { mode: "all", ids: [] })),
    mk("remux", BATCH[1]!, planRemux(BATCH[1]!, { container: "mp4", skip: [], subs: true, unfit: "convert", faststart: true, metadata: true })),
    mk("convert", MP3, planConvert(MP3, { ...audio, format: "opus" })),
    mk("remux", MOVIE, planRemux(MOVIE, { container: "mp4", skip: [], subs: true, unfit: "convert", faststart: true, metadata: true })),
  ]);
  patchJob(ids[0]!, { status: "completed", progress: 1, took: 9 });
  patchJob(ids[1]!, { status: "failed", progress: 0.56, took: 10, error: "There isn't enough free space in the output folder. Free up some space or choose another folder, then retry." });
  patchJob(ids[2]!, { status: "cancelled", progress: 0.3, took: 3 });
  go({ name: "queue" });
}

/* Real local files: basic details only, read in the browser. -------------- */
const EXT: Record<string, [string, string?]> = { mkv: ["h264", "aac"], mp4: ["h264", "aac"], m4v: ["h264", "aac"], mov: ["h264", "aac"], webm: ["vp9", "opus"], wav: ["", "pcm"], mp3: ["", "mp3"], m4a: ["", "aac"], aac: ["", "aac"], flac: ["", "flac"], opus: ["", "opus"], ogg: ["", "vorbis"], mka: ["", "aac"] };
export const ACCEPT = Object.keys(EXT).map((e) => "." + e).join(",");
function probe(file: File, video: boolean): Promise<{ duration: number; w: number; h: number }> {
  return new Promise((done) => {
    const el = document.createElement(video ? "video" : "audio"), url = URL.createObjectURL(file);
    const end = () => { clearTimeout(t); const e = el as HTMLVideoElement; const r = { duration: Number.isFinite(e.duration) ? e.duration : 0, w: e.videoWidth || 0, h: e.videoHeight || 0 }; el.onloadedmetadata = el.onerror = null; el.removeAttribute("src"); URL.revokeObjectURL(url); done(r); };
    const t = setTimeout(end, 4000);
    el.preload = "metadata"; el.onloadedmetadata = end; el.onerror = end; el.src = url;
  });
}
export async function importLocal(list: Iterable<File>) {
  const all = [...list], ok = all.filter((f) => splitName(f.name)[1]!.toLowerCase() in EXT);
  if (ok.length < all.length) toast(all.length === 1 ? `${all[0]!.name} isn't a video or audio file.` : `${count(all.length - ok.length, "item")} skipped. Only video and audio files can be opened.`, "bad");
  const files = await Promise.all(ok.map(async (f): Promise<MediaFile> => {
    const ext = splitName(f.name)[1]!.toLowerCase(), [vc, ac] = EXT[ext]!;
    const m = await probe(f, !!vc);
    return {
      id: `local:${f.name}:${f.size}:${f.lastModified}`, name: f.name, folder: "C:\\Your folder", size: f.size, duration: m.duration || 60, container: ext === "m4v" ? "mp4" : ext, local: true,
      note: "The browser preview can read only basic details, so this track list is a guess. The desktop app will read the real tracks. Your file stays on this computer and isn't changed.",
      streams: [...(vc ? [{ id: "v0", kind: "video" as const, codec: vc, title: "Video", width: m.w || undefined, height: m.h || undefined, kbps: 4000 }] : []), ...(ac ? [{ id: "a0", kind: "audio" as const, codec: ac, title: "Audio 1", lang: "und", channels: 2, sampleRate: 48000, kbps: ac === "pcm" ? 1536 : 192, main: true }] : [])],
    };
  }));
  return files;
}
export async function importAndAdd(list: Iterable<File>) { addFiles(await importLocal(list)); }
export const hasAudio = (f: MediaFile) => of(f, "audio").length > 0;
