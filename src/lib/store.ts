import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect, useSyncExternalStore } from "react";
import { api, asError } from "./api";
import { count, fileName, isVideo, langCode, of } from "./format";
import type { Fill } from "./intent";
import type { About, AppError, AudioOpts, Confirm, Def, Engine, EngineStep, EngineView, Focus, Fx, Hardware, Job, MediaFile, OpId, Plan, Planned, Preset, QueueState, Recipe, Release, Request, Route, Settings, Step, Toast } from "./types";

export const DEFAULTS: Settings = { version: 1, theme: "system", sidebar: "auto", folder: null, naming: "same", existing: "number", concurrency: 1, ffmpeg: null, ffprobe: null, engine: "auto", greeted: false, curves: [], template: "", history: true, keepDays: 30, notify: true, battery: false, favourites: [], recent: [], expert: false };
/** One new audio track for Replace audio. */
export interface Added { key: number; file: MediaFile; stream: number; lang: string; title: string; offset: number }

export type Pour = { op: "video"; fill: Fill } | { op: "video"; recipe: Recipe } | { op: "audio"; steps?: Step[]; gain?: number; fx?: Fx; audio?: AudioOpts; track?: number } | { op: "sound"; track?: number; lang?: string; audio?: Partial<AudioOpts> };

/** A page to come back to, with how far it was scrolled. */
interface Stop { route: Route; at: Record<string, number> }
interface State {
  route: Route; trail: Stop[]; files: MediaFile[]; selected?: string; off: string[]; added: Added[]; drafts: Record<string, unknown>;
  jobs: Job[]; settings: Settings; engine?: Engine; engineError?: AppError; engineBusy: boolean; hardware?: Hardware[]; about?: About;
  engineView?: EngineView; setup?: EngineStep; setupError?: AppError;
  /** A newer MediaKit. `done` is set while it's being downloaded. */
  update?: { release: Release; done?: number; total?: number | null; ready?: boolean };
  toasts: Toast[]; confirm?: Confirm; shortcuts: boolean; palette: boolean; dropping: boolean; ready: boolean;
  /** Settings on their way to an editor. The editor takes them once it has a file. */
  fill?: Pour;
  queue: QueueState; presets?: Preset[]; defs?: Def[];
}
let state: State = { route: { name: "home" }, trail: [], files: [], off: [], added: [], drafts: {}, jobs: [], settings: DEFAULTS, engineBusy: true, toasts: [], shortcuts: false, palette: false, dropping: false, ready: false, queue: { paused: false, reason: null } };
const subs = new Set<() => void>();
export const get = () => state;
export function set(p: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof p === "function" ? p(state) : p) };
  subs.forEach((f) => f());
}
export function useStore<T>(pick: (s: State) => T): T {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => pick(state));
}

/* Navigation and messages ------------------------------------------------ */
const scrolled = () => Object.fromEntries([...document.querySelectorAll<HTMLElement>("main [data-keep]")].map((e) => [e.dataset.keep!, e.scrollTop]));
/** Pages in the sidebar start afresh. Everything else remembers where it was opened from; one tool takes the place of another. */
const trail = (to: Route): Stop[] => to.name !== "op" && to.name !== "run" && to.name !== "engine" ? [] : state.route.name === "op" || state.route.name === to.name ? state.trail : [...state.trail, { route: state.route, at: scrolled() }].slice(-6);
export const go = (route: Route) => set((s) => ({ trail: trail(route), route, fill: undefined, ...(route.name === "tools" ? { drafts: { ...s.drafts, tools: undefined } } : {}) }));
export const openOp = (op: OpId, focus?: Focus, fill?: Pour) => { const route: Route = { name: "op", op, focus }; set({ trail: trail(route), route, fill }); };
/** Returns to the page this one was opened from, as it was left. */
export function back() {
  const last = state.trail[state.trail.length - 1];
  set({ route: last?.route ?? { name: state.files.length ? "home" : "tools" }, trail: state.trail.slice(0, -1), fill: undefined });
  if (!last) return;
  const place = () => document.querySelectorAll<HTMLElement>("main [data-keep]").forEach((e) => { e.scrollTop = last.at[e.dataset.keep!] ?? 0; });
  requestAnimationFrame(() => { place(); requestAnimationFrame(place); });
}
/** The sidebar page the current one belongs to. */
export const section = (s: State) => (s.trail[0]?.route ?? s.route).name;
let nextId = 0;
export function toast(text: string, tone: Toast["tone"] = "info", action?: Toast["action"]) {
  const t = { id: ++nextId, tone, text, action };
  set((s) => ({ toasts: [...s.toasts.filter((x) => x.text !== text), t].slice(-3) }));
  setTimeout(() => dismiss(t.id), action || tone === "bad" ? 8000 : 4500);
}
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
export const ask = (confirm?: Confirm) => set({ confirm });
/** Runs a backend call and shows its error, if any. */
export async function attempt<T>(p: Promise<T>): Promise<T | undefined> {
  try { return await p; } catch (e) { toast(asError(e).message, "bad"); }
}

/* Settings and engine ---------------------------------------------------- */
let saving = Promise.resolve();
export function setSettings(p: Partial<Settings>) {
  set((s) => ({ settings: { ...s.settings, ...p } }));
  // One save at a time, always with the newest values.
  saving = saving.then(async () => { await attempt(api.saveSettings(state.settings)); });
}
/** `keep` leaves the working engine in place when a newly chosen one is rejected. */
export async function checkEngine(run: () => Promise<Engine>, keep = false) {
  set({ engineBusy: true });
  try {
    const engine = await run();
    set(() => ({ engine, hardware: undefined, engineError: undefined }));
    return true;
  } catch (e) { if (keep) toast(asError(e).message, "bad"); else set({ engineError: asError(e) }); return false; } finally { set({ engineBusy: false }); }
}

let testing = false;
/** Tests the graphics encoders the first time a screen needs them. */
export async function checkHardware() {
  if (state.hardware || testing) return;
  testing = true;
  try { set({ hardware: await api.hardware() }); } catch { set({ hardware: [] }); } finally { testing = false; }
}

/* Presets and filter descriptions, read when a screen first needs them ---- */
export async function loadPresets() { const presets = await attempt(api.presets()); if (presets) set({ presets }); }
let asking = false;
export async function loadDefs() { if (state.defs || asking) return; asking = true; const defs = await attempt(api.filters()); asking = false; if (defs) set({ defs }); }
export const usePresets = () => { const p = useStore((s) => s.presets); useEffect(() => { if (!get().presets) void loadPresets(); }, []); return p; };
export const useDefs = () => { const d = useStore((s) => s.defs); useEffect(() => { void loadDefs(); }, []); return d; };
/** `tool:cut` or `preset:web`, newest first. */
export const remember = (id: string) => setSettings({ recent: [id, ...state.settings.recent.filter((x) => x !== id)].slice(0, 8) });
export const favourite = (id: string) => setSettings({ favourites: state.settings.favourites.includes(id) ? state.settings.favourites.filter((x) => x !== id) : [...state.settings.favourites, id] });

/* Files ------------------------------------------------------------------ */
/** Files read at once. Each one starts a short FFprobe run. */
const READERS = 4;
/** `newest` serves the latest request first, so rows scrolled into view don't wait for those already passed. */
function limit(max: number, newest = false) {
  let running = 0; const queue: (() => void)[] = [];
  return async <T,>(f: () => Promise<T>): Promise<T> => {
    if (running >= max) await new Promise<void>((r) => queue.push(r));
    running++;
    try { return await f(); } finally { running--; (newest ? queue.pop() : queue.shift())?.(); }
  };
}
const reading = limit(READERS), drawing = limit(2, true);
const blank = (path: string): MediaFile => ({ path, name: fileName(path), folder: path.slice(0, -fileName(path).length - 1), size: 0, duration: null, container: "", containerLabel: "", kbps: null, chapters: 0, chapterList: [], tags: {}, streams: [], state: "reading" });
const isOpen = (path: string) => state.files.some((f) => f.path === path);
let news = new Map<string, Partial<MediaFile>>(), due = 0;
/** Changes to files are shown together, because hundreds of them can arrive in a second. */
function patch(path: string, p: Partial<MediaFile>) {
  news.set(path, { ...news.get(path), ...p });
  due ||= window.setTimeout(() => { const n = news; news = new Map(); due = 0; set((s) => ({ files: s.files.map((f) => { const p = n.get(f.path); return p ? { ...f, ...p } : f; }) })); }, 40);
}

async function readNow(path: string): Promise<MediaFile> {
  try { return { ...(await api.inspect(path)), state: "ready" }; } catch (e) { return { ...blank(path), state: "error", error: asError(e) }; }
}
export const read = (path: string) => reading(() => readNow(path));
async function load(path: string) {
  // Files closed while they waited aren't read at all.
  const f = await reading(() => (isOpen(path) ? readNow(path) : Promise.resolve(undefined)));
  if (f && isOpen(path)) patch(path, f);
}
const pictured = new Set<string>();
/** Makes the small picture of a file the first time it comes into view. */
export async function picture(f: MediaFile) {
  if (f.thumb || f.state !== "ready" || !isOpen(f.path) || !(isVideo(f) || of(f, "cover").length) || pictured.has(f.path)) return;
  pictured.add(f.path);
  const thumb = await drawing(() => (isOpen(f.path) ? api.thumbnail(f.path) : Promise.resolve(null))).catch(() => null);
  if (thumb && isOpen(f.path)) patch(f.path, { thumb });
}
/** A screen that adds dropped files to its own work, such as new tracks. */
export const receiver: { take?: (files: MediaFile[]) => void } = {};
/** Opens files or folders. On Replace audio, files without video become new tracks for the open video. */
export async function openPaths(paths: string[], replace = false, deep = false) {
  const list = [...new Set((await attempt(api.expand(paths, deep))) ?? [])];
  if (!list.length) { if (paths.length) toast("There are no video, audio or subtitle files in this folder."); return; }
  const { route } = state;
  if (!replace && route.name === "op" && route.op === "replace" && state.files.some(isVideo) && list.length <= 8) {
    const files = await Promise.all(list.map(read));
    if (files.every((f) => f.state === "ready" && !isVideo(f))) { addTracks(files); return; }
  }
  if (!replace && route.name === "op" && receiver.take && list.length <= 16) { const files = await Promise.all(list.map(read)); if (files.every((f) => f.state === "ready" && !isVideo(f))) { receiver.take(files); return; } }
  if (replace) closeAll();
  const fresh = list.filter((p) => !isOpen(p));
  if (!fresh.length) { toast(list.length === 1 ? "This file is already open." : "These files are already open."); return; }
  set((s) => ({ files: [...s.files, ...fresh.map(blank)], selected: s.route.name === "op" && s.selected && s.files.length ? s.selected : fresh[0], route: s.route.name === "op" || s.route.name === "run" ? s.route : { name: "home" } }));
  await Promise.all(fresh.map(load));
}
export async function pickFiles(replace = false) {
  const p = await attempt(api.pick("media", true));
  if (p?.length) await openPaths(p, replace);
}
export async function pickFolder(): Promise<string | undefined> { return (await attempt(api.pick("folder")))?.[0]; }
export function closeFile(path: string) {
  void api.close(path); pictured.delete(path); news.delete(path);
  set((s) => {
    const files = s.files.filter((f) => f.path !== path);
    return { files, selected: s.selected === path ? files[0]?.path : s.selected, off: s.off.filter((x) => x !== path) };
  });
}
export function closeAll() {
  state.files.forEach((f) => void api.close(f.path));
  pictured.clear(); news.clear();
  set({ files: [], off: [], selected: undefined, added: [] });
}

export function addTracks(files: MediaFile[]) {
  const good = files.filter((f) => f.state === "ready" && of(f, "audio").length);
  files.filter((f) => !good.includes(f)).forEach((f) => toast(`${f.name}: ${f.error?.message ?? "This file has no audio."}`, "bad"));
  set((s) => ({ added: [...s.added, ...good.map((file): Added => { const a = of(file, "audio")[0]!; return { key: ++nextId, file, stream: a.index, lang: langCode(a.lang), title: "", offset: 0 }; })] }));
}
export async function pickTracks() {
  const p = await attempt(api.pick("audio", true));
  if (p?.length) addTracks(await Promise.all(p.map(read)));
}
export const editTrack = (key: number, p: Partial<Added>) => set((s) => ({ added: s.added.map((a) => (a.key === key ? { ...a, ...p } : a)) }));
export const dropTrack = (key: number) => set((s) => ({ added: s.added.filter((a) => a.key !== key) }));

/* Plans and jobs --------------------------------------------------------- */
let plans: { sig: string; items: Planned[] } = { sig: "", items: [] };
let planSeq = 0;
const planSubs = new Set<() => void>();
/** Asks the backend what each request would do. Keeps the previous answer on screen while a new one is prepared. */
export function usePlans(requests: Request[]): Planned[] | undefined {
  // Names depend on which outputs are taken, not on how far their jobs are. Asking again for every step of every job would keep a long batch busy with itself.
  const world = useStore((s) => s.jobs.map((j) => (["cancelled", "failed", "interrupted"].includes(j.status) ? "" : j.id)).join() + s.settings.naming + s.engine?.version);
  const sig = JSON.stringify(requests), key = sig + world;
  const value = useSyncExternalStore((f) => { planSubs.add(f); return () => planSubs.delete(f); }, () => plans);
  useEffect(() => {
    if (plans.sig === key) return;
    const n = ++planSeq;
    const t = setTimeout(async () => {
      const items = await api.plan(requests).catch((e): Planned[] => requests.map(() => ({ plan: null, error: asError(e) })));
      if (n === planSeq) { plans = { sig: key, items }; planSubs.forEach((f) => f()); }
    }, plans.sig ? 90 : 0);
    return () => clearTimeout(t);
  }, [key]);
  // A previous answer is usable only when it describes the same files in the same order.
  const fits = value.items.length === requests.length && value.items.every((p, i) => !p.plan || p.plan.source === requests[i]!.source);
  return fits ? value.items : undefined;
}
export const isDone = (j: Job) => ["completed", "cancelled", "failed", "interrupted"].includes(j.status);
export const isRunning = (j: Job) => !isDone(j) && j.status !== "waiting";
export const target = (p: Plan) => `${p.folder}\\${p.output}`;
export const openFolder = (j: Job) => attempt(api.openResult(j.id, true));

function onJobs(jobs: Job[]) {
  const before = new Map(state.jobs.map((j) => [j.id, j.status]));
  set({ jobs });
  const live = (l: Iterable<string>) => [...l].some((x) => !["completed", "cancelled", "failed", "interrupted"].includes(x));
  if (live(before.values()) && !live(jobs.map((j) => j.status)) && state.settings.notify && jobs.some((j) => before.get(j.id) !== j.status && (j.status === "completed" || j.status === "failed"))) void api.attention().catch(() => {});
  const { route } = state;
  for (const j of jobs) {
    if (before.get(j.id) === j.status || !before.has(j.id) || !isDone(j)) continue;
    const watching = route.name === "queue" || (route.name === "op" && route.op === (j.op === "frames" ? "video" : j.op === "text" && route.op === "streams" ? "streams" : j.op === "track" && route.op === "streams" ? "streams" : j.op === "streams" && route.op === "text" ? "text" : j.op));
    if (j.status === "failed") { if (route.name !== "queue") toast(`${j.plan.output} couldn't be created.`, "bad", { label: "View queue", run: () => go({ name: "queue" }) }); }
    else if (j.status === "completed" && !watching) toast(`${j.plan.output} is ready.`, "ok", { label: "Open folder", run: () => void openFolder(j) });
  }
}

let started = false;
export async function connect() {
  if (started) return;
  started = true;
  await Promise.all([
    listen<Job[]>("jobs", (e) => onJobs(e.payload)),
    listen<Job>("job", ({ payload: n }) => onJobs(state.jobs.map((j) => (j.id === n.id ? n : j)))),
    listen<QueueState>("queue-state", (e) => set({ queue: e.payload })),
    listen<Pick<Job, "id" | "progress" | "speed" | "eta" | "written">>("job-progress", ({ payload: p }) => set((s) => ({ jobs: s.jobs.map((j) => (j.id === p.id && j.status === "processing" ? { ...j, ...p } : j)) }))),
    listen<EngineStep>("engine-progress", ({ payload: p }) => state.setup && set({ setup: p })),
    listen<[number, number | null]>("update-progress", ({ payload: [done, total] }) => state.update?.done !== undefined && set({ update: { ...state.update, done, total } })),
    listen<number>("confirm-close", ({ payload: n }) => ask({ title: `Stop ${count(n, "job")} and close?`, text: "Unfinished files are discarded, and these jobs are marked as interrupted. Waiting jobs stay in the queue. Your original files aren't changed.", confirm: "Stop and close", cancel: "Keep working", danger: true, run: () => void api.quit() })),
    getCurrentWebview().onDragDropEvent(({ payload: p }) => {
      if (p.type === "drop") { set({ dropping: false }); if (!state.confirm) void openPaths(p.paths); }
      else if (p.type === "leave") set({ dropping: false }); else if (p.type === "enter") set({ dropping: true });
    }),
  ]);
  const b = await attempt(api.boot());
  if (b) set({ settings: b.settings, jobs: b.jobs, queue: b.queue, about: b.about });
  set({ ready: true });
  if ((await checkEngine(() => api.engine())) && b && !b.settings.greeted) {
    setSettings({ greeted: true });
    if (state.engine!.source === "found") toast(`MediaKit uses FFmpeg ${state.engine!.version.split("-")[0]}, found on this computer.`, "info", { label: "Change", run: () => go({ name: "settings", focus: "engine" }) });
  }
  if (b?.files.length) void openPaths(b.files);
}
