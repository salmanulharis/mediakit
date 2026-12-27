import { api, asError } from "./api";
import { checkEngine, get, go, set, toast } from "./store";
import type { EngineStep, EngineView } from "./types";

/* Which engine is used, and setting one up. Shared by the first start, Settings and the notice on other pages. */
export const mb = (n: number) => `${n < 1e7 ? (n / 1e6).toFixed(1) : Math.round(n / 1e6)} MB`;
const STAGE: Record<string, string> = { connecting: "Connecting", downloading: "Downloading", checking: "Checking the download", unpacking: "Unpacking", testing: "Testing it on this computer", waiting: "Waiting for a running job to finish", finishing: "Finishing" };
export const stageText = (s: EngineStep) => (s.stage === "downloading" ? `Downloading, ${mb(s.done)} of ${mb(s.total)}` : (STAGE[s.stage] ?? "Working"));
/** Only the download has a known length. */
export const stageValue = (s: EngineStep) => (s.stage === "downloading" && s.total ? s.done / s.total : null);

export async function loadEngine(): Promise<EngineView | undefined> {
  try { const engineView = await api.engineView(); set({ engineView, ...(engineView.engine ? {} : { engineError: engineView.error ?? undefined }) }); return engineView; } catch { return undefined; }
}
const changed = async (run: () => ReturnType<typeof api.engine>, keep = true) => { const ok = await checkEngine(run, keep); await loadEngine(); return ok; };

/** Downloads and installs MediaKit's own engine, after a click. Also repairs and updates it. */
export async function setUpEngine() {
  if (get().setup) return;
  set({ setup: { stage: "connecting", done: 0, total: 0 }, setupError: undefined });
  try {
    const engine = await api.installEngine();
    set({ engine, engineError: undefined, hardware: undefined });
    toast(`FFmpeg ${engine.version.split("-")[0]} is ready.`, "ok");
  } catch (e) { const x = asError(e); if (x.code !== "cancelled") { set({ setupError: x }); if (get().route.name !== "settings" && get().route.name !== "home") toast(x.message, "bad", { label: "Settings", run: () => go({ name: "settings", focus: "engine" }) }); } } finally { set({ setup: undefined }); void loadEngine(); }
}
export const useOwnEngine = () => changed(() => api.useEngine("managed"));
export const useFoundEngine = () => changed(() => api.useEngine("found"));
export async function chooseEngine() {
  const f = (await api.pick("ffmpeg").catch(() => []))[0];
  if (f && (await changed(() => api.setEngine(f, null)))) { set({ setupError: undefined }); toast("Media engine changed.", "ok"); }
}
export async function chooseProbe() {
  const f = (await api.pick("ffprobe").catch(() => []))[0], e = get().engine;
  if (f && e && (await changed(() => api.setEngine(e.ffmpeg, f)))) toast("Media engine changed.", "ok");
}
/** Looks for an engine again, from the start. */
export async function searchEngine() { const ok = await changed(() => api.engine(true), false); if (ok) toast(`FFmpeg ${get().engine!.version.split("-")[0]} is ready.`, "ok"); else toast("No usable FFmpeg was found.", "bad"); }
export async function testEngine() { if (await changed(() => api.checkEngine(), false)) toast("The media engine works.", "ok"); }
export async function removeEngine() { try { await api.removeEngine(); toast("MediaKit's media engine was removed."); } catch (e) { toast(asError(e).message, "bad"); } await checkEngine(() => api.engine()); await loadEngine(); }
