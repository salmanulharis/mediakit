import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { FORMATS } from "../lib/format";
import { chooseFolder, folderOptions } from "../lib/folders";
import { chooseEngine, chooseProbe, loadEngine, mb, removeEngine, setUpEngine, testEngine, useFoundEngine, useOwnEngine } from "../lib/engine";
import { ask, attempt, checkHardware, DEFAULTS, go, isRunning, setSettings, toast, useStore } from "../lib/store";
import { Button, Disclosure, Popover, Segmented, Select, Switch, type Action } from "../ui/kit";
import { EngineSetup, SetupError, SetupProgress } from "../ui/setup";
import { TextBox } from "../ui/shell";
import { Identity, Updates } from "./About";

export async function copyText(t: string, done: string) { try { await navigator.clipboard.writeText(t); toast(done, "ok"); } catch { toast("Copying didn't work. Select the text and press Ctrl+C.", "bad"); } }

function Section({ title, children, id }: { title: string; children: ReactNode; id?: string }) { return <section aria-label={title} data-focus={id} className="grid gap-x-6 border-t border-line py-3 @min-[760px]:grid-cols-[176px_minmax(0,1fr)]"><h2 className="py-3 text-base font-semibold">{title}</h2><div className="max-w-[680px] min-w-0">{children}</div></section>; }
export function Row({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-6 gap-y-2 py-2.5"><div className="min-w-[220px] flex-1"><div>{title}</div>{text && <p className="text-xs text-muted [overflow-wrap:anywhere]">{text}</p>}</div>{children}</div>;
}

export function Settings({ focus }: { focus?: string }) {
  useEffect(() => { if (focus) document.querySelector(`[data-focus="${focus}"]`)?.scrollIntoView({ block: "start" }); }, []);
  const p = useStore((s) => s.settings), about = useStore((s) => s.about), hw = useStore((s) => s.hardware), engine = useStore((s) => s.engine), bad = useStore((s) => s.engineError);
  const report = () => [`MediaKit ${about?.version} (${about?.channel}, ${about?.kind})`, `Windows: ${navigator.userAgent.match(/Edg\/([\d.]+)/)?.[1] ? `WebView2 ${navigator.userAgent.match(/Edg\/([\d.]+)/)![1]}` : "unknown WebView2"}`, `FFmpeg: ${bad ? `unavailable (${bad.code ?? "error"})` : `${engine?.version} (${engine?.source})`}`, `FFmpeg licence: ${engine?.license ?? "Unknown"}`, `Graphics encoders: ${hw ? hw.filter((h) => h.works).map((h) => h.id).join(", ") || "none" : "not tested"}`, `Audio formats: ${engine?.formats.join(", ") ?? "None"}`, `Theme: ${p.theme}`, `Jobs at once: ${p.concurrency}`, `Existing files: ${p.existing}`].join("\n");
  const pick = "w-64 max-w-full";
  return <div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:p-8"><h1 className="mb-5 text-xl font-semibold">Settings</h1>
    <Section title="Appearance"><Row title="Theme"><Segmented label="Theme" value={p.theme} onChange={(v) => setSettings({ theme: v as never })} options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} /></Row></Section>
    <Section title="Saving files">
      <Row title="Save new files to" text={p.folder ?? undefined}><div className={pick}><Select label="Save new files to" value={p.folder ?? ""} onChange={(v) => void chooseFolder(v, (folder) => setSettings({ folder }))} options={folderOptions(p.folder)} /></div></Row>
      <Row title="File names" text={p.template ? "Your own pattern is used" : p.naming === "same" ? "Holiday.mkv becomes Holiday.m4a" : "Holiday.mkv becomes Holiday - audio.m4a"}><div className={pick}><Select label="File names" value={p.template ? "own" : p.naming} onChange={(v) => setSettings(v === "own" ? { template: "{name} - {resolution}" } : { naming: v as never, template: "" })} options={[{ value: "same", label: "Same as the original" }, { value: "suffix", label: "Add what was done" }, { value: "own", label: "My own pattern" }]} /></div></Row>
      {p.template && <Naming value={p.template} />}
      <Row title="When a file already exists" text="MediaKit never replaces a file that's already there."><div className={pick}><Select label="When a file already exists" value={p.existing} onChange={(v) => setSettings({ existing: v as never })} options={[{ value: "number", label: "Add a number", hint: "Holiday (1).m4a" }, { value: "ask", label: "Ask me first" }, { value: "skip", label: "Skip that file" }]} /></div></Row></Section>
    <Section title="Processing">
      <Row title="Jobs at once" text="More jobs can slow down everything else on your computer."><Segmented label="Jobs at once" value={String(p.concurrency)} onChange={(v) => setSettings({ concurrency: +v })} options={[1, 2, 3].map((n) => ({ value: String(n), label: String(n) }))} /></Row>
      <Row title="Wait on battery" text="New jobs start only when the computer is plugged in. A running job goes on."><Switch label="Wait on battery" checked={p.battery} onChange={(battery) => setSettings({ battery })} /></Row>
      <Row title="Tell me when the queue is done" text="Flashes the taskbar button when MediaKit is in the background."><Switch label="Tell me when the queue is done" checked={p.notify} onChange={(notify) => setSettings({ notify })} /></Row></Section>
    <Section title="History">
      <Row title="Remember finished jobs" text="Kept only on this computer, with file names and folders. Waiting jobs are always kept."><Switch label="Remember finished jobs" checked={p.history} onChange={(history) => setSettings({ history })} /></Row>
      {p.history && <Row title="Keep them for"><div className={pick}><Select label="Keep them for" value={String(p.keepDays)} onChange={(v) => setSettings({ keepDays: +v })} options={[...new Set([7, 30, 90, 365, 0, p.keepDays])].map((n) => ({ value: String(n), label: n ? `${n} days` : "Until I remove them" }))} /></div></Row>}</Section>
    <Section title="Expert">
      <Row title="Show expert settings" text="Technical names, every encoder option and technical filters. MediaKit still controls files, tracks and safety."><Switch label="Show expert settings" checked={p.expert} onChange={(expert) => setSettings({ expert })} /></Row></Section>
    <EngineSection />
    <Section title="Help and diagnostics">
      <Row title="Copy diagnostic report" text="Versions and settings, without file names or folders."><Button onClick={() => void copyText(report(), "Diagnostic report copied.")}>Copy report</Button></Row>
      <Row title="Logs" text="Kept only on this computer. They can include file names."><Button onClick={() => void attempt(api.openLogs())}>Open log folder</Button></Row>
      <Row title="Reset settings" text="Appearance, saving and processing go back to their defaults."><Button kind="danger" onClick={() => ask({ title: "Reset all settings?", text: "Appearance, saving and processing options go back to their defaults. Your queue and files stay as they are.", confirm: "Reset settings", danger: true, run: () => { setSettings({ ...DEFAULTS, greeted: true, curves: p.curves, favourites: p.favourites }); toast("Settings reset."); } })}>Reset settings</Button></Row></Section>
    <Section id="about" title="About MediaKit"><Identity /><Updates />
      <Row title="Media engine" text={bad ? "Not set up" : engine ? `FFmpeg ${engine.version.split("-")[0]}, a separate program` : "Checking"}>{null}</Row>
      <Row title="Source code" text="github.com/salmanulharis/mediakit"><Button aria-label="Open the project on GitHub" onClick={() => void attempt(api.openPage("repository"))}>Open GitHub</Button></Row>
      <Row title="Licences" text="No licence has been chosen for MediaKit yet, so all rights are reserved. The parts it's built from keep their own licences."><Button onClick={() => void attempt(api.openPage("notices"))}>Third-party notices</Button></Row></Section>
  </div>;
}

const SAMPLE: Record<string, string> = { name: "Holiday", extension: "mkv", format: "MP4", codec: "H.264", resolution: "1080p", width: "1920", height: "1080", language: "English", track: "1", index: "1", date: "2026-01-31", preset: "Web-compatible MP4" };
/** Edits a copy, so an unfinished pattern is never saved. */
function Naming({ value }: { value: string }) {
  const [v, setV] = useState(value), wrong = [...v.matchAll(/\{([^}:]*)(?::(\d+))?\}/g)].find((m) => !(m[1]! in SAMPLE) || +(m[2] ?? 0) > 8), rest = v.replace(/\{[^}]*\}/g, "");
  const error = !v.trim() ? "Enter a pattern, or choose another way to name files." : wrong ? `${wrong[0]} isn't a known part.` : /[{}<>:"/\\|?*]/.test(rest) ? 'Text around the parts can\'t contain { } < > : " / \\ | ? *' : undefined;
  const shown = v.replace(/\{([^}:]*)(?::(\d+))?\}/g, (_, k: string, n?: string) => (k === "index" ? "1".padStart(+(n ?? 0), "0") : (SAMPLE[k] ?? "")));
  useEffect(() => { if (error || v === value) return; const t = setTimeout(() => setSettings({ template: v }), 500); return () => clearTimeout(t); }, [v, error]);
  return <div className="pb-2.5"><TextBox label="Name pattern" value={v} onChange={(x) => setV(x.slice(0, 200))} /><p role={error ? "alert" : undefined} className={error ? "mt-1 text-xs text-bad" : "mt-1 text-xs text-muted"}>{error ?? `Holiday.mkv becomes ${shown}.mp4. If a value isn't known, it's left out.`}</p><p className="mt-1 text-xs text-faint">Parts: {Object.keys(SAMPLE).map((k) => `{${k}}`).join(" ")}. {"{index:3}"} gives 001.</p></div>;
}

const SOURCE = { managed: "Installed and managed by MediaKit", found: "Installed on this computer, not by MediaKit", chosen: "Chosen by you" };
const API: Record<string, string> = { amf: "AMD", nvenc: "NVIDIA", qsv: "Intel" };
const FAMILY: Record<string, string> = { h264: "H.264", hevc: "H.265", av1: "AV1" };
function EngineSection() {
  const e = useStore((s) => s.engine), bad = useStore((s) => s.engineError), busy = useStore((s) => s.engineBusy), v = useStore((s) => s.engineView), setup = useStore((s) => s.setup), hw = useStore((s) => s.hardware), running = useStore((s) => s.jobs.some(isRunning)), [testing, setTesting] = useState(false);
  useEffect(() => { void loadEngine(); }, []);
  const wait = busy ? "Checking now." : setup ? "The media engine is being set up." : false, locked = wait || (running && "Wait until the running jobs are done."), own = v?.managed, o = v?.offer, using = e?.source;
  if (bad || (!e && setup)) return <Section id="engine" title="Media engine"><h3 className="pt-3 font-semibold">{{ missing: "No media engine yet", incompatible: "This FFmpeg doesn't fit", invalid: "The media engine doesn't work" }[bad?.code ?? "missing"] ?? "The media engine doesn't work"}</h3><EngineSetup />{own && !setup && <Row title="Remove MediaKit's engine" text={own.folder}><Button kind="danger" off={locked} onClick={dropEngine}>Remove</Button></Row>}</Section>;
  const works = hw?.filter((h) => h.works), ways: Action[] = [
    ...(own ? (using === "managed" ? [] : [{ label: "Use MediaKit's own engine", run: () => void useOwnEngine() }]) : o ? [{ label: `Let MediaKit install FFmpeg ${o.version} (${mb(o.bytes)})`, run: () => void setUpEngine() }] : []),
    ...(v?.found && using !== "found" ? [{ label: `Use installed FFmpeg ${v.found.version.split("-")[0]}`, run: () => void useFoundEngine() }] : []),
    { label: "Choose ffmpeg.exe", run: () => void chooseEngine() }, { label: "Choose ffprobe.exe separately", run: () => void chooseProbe() }];
  return <Section id="engine" title="Media engine">
    <Row title={e ? `FFmpeg ${e.version.split("-")[0]}` : "Checking FFmpeg"} text={using && `${SOURCE[using]}. Works on this computer.`}><Button off={wait} onClick={() => void testEngine()}>Check installation</Button></Row>
    {setup && <SetupProgress />}<SetupError />
    <Row title="Location" text={e?.ffmpeg}><Popover menu width={320} label="Choose another engine" trigger={(p) => <Button {...p} onClick={p.onClick} off={locked}>Choose another</Button>}>{(close) => ways.map((w) => <button key={w.label} type="button" role="menuitem" onClick={() => { close(); w.run(); }} className="flex min-h-8 w-full items-center rounded-md px-2.5 py-1 text-left hover:bg-hover focus-visible:-outline-offset-2">{w.label}</button>)}</Popover></Row>
    {own && o && <Row title={own.update ? `FFmpeg ${o.version} is available` : "MediaKit's own engine"} text={`${own.update ? `Installed: ${own.version.split("-")[0]}. ` : ""}From ${own.provider}, ${mb(own.bytes)}${using === "managed" ? "" : ", not used now"}.`}><div className="flex gap-2">{own.update ? <Button kind="primary" off={locked} onClick={() => void setUpEngine()}>Update</Button> : <Button off={locked} onClick={() => ask({ title: "Repair the media engine?", text: `FFmpeg ${o.version} is downloaded again (${mb(o.bytes)}) and takes the place of the installed one.`, confirm: "Repair", run: () => void setUpEngine() })}>Repair</Button>}<Button kind="danger" off={locked} onClick={dropEngine}>Remove</Button></div></Row>}
    <Row title="Engine updates" text={own ? "Separate from updates of MediaKit. Each version of MediaKit offers the engine it was tested with." : "MediaKit doesn't change an FFmpeg that it didn't install. Update it the way you installed it."}><Button off={wait || (!own && "This FFmpeg isn't managed by MediaKit.")} onClick={async () => { const n = await loadEngine(); toast(n?.managed?.update ? `FFmpeg ${n.offer.version} is available.` : `FFmpeg ${n?.offer.version} is the newest one tested with this MediaKit.`, "ok"); }}>Check for engine updates</Button></Row>
    <Row title="Graphics card encoding" text={!hw ? "Tested with a short encode on this computer." : works!.length ? `Works: ${works!.map((h) => `${FAMILY[h.family] ?? h.family} (${API[h.api] ?? h.api}${h.tenBit ? ", also 10-bit" : ""})`).join(", ")}` : "No graphics encoder works with this engine. The CPU does the work."}>{!hw && <Button off={wait || (testing && "Testing now.")} onClick={async () => { setTesting(true); await checkHardware(); setTesting(false); }}>{testing ? "Testing" : "Test"}</Button>}</Row>
    <Row title="Engine capabilities" text="Search the encoders, filters and formats of this engine."><Button off={!e && "Set up the media engine first."} aria-label="Open engine capabilities" onClick={() => go({ name: "engine" })}>Open</Button></Row>
    {e && <Disclosure bare title="Technical details" summary={`${e.formats.length} audio formats`}><dl className="selectable grid grid-cols-[160px_minmax(0,1fr)] gap-y-1.5 [&>dd]:[overflow-wrap:anywhere] [&>dt]:text-muted"><dt>Build</dt><dd>{e.version}</dd><dt>FFprobe</dt><dd>{e.ffprobe}</dd><dt>Audio formats</dt><dd>{e.formats.map((f) => FORMATS[f]?.label ?? f).join(", ")}</dd><dt>Licence of this build</dt><dd>{e.license}</dd></dl></Disclosure>}
  </Section>;
}
const dropEngine = () => ask({ title: "Remove MediaKit's media engine?", text: "Only the FFmpeg that MediaKit installed is deleted. One that you installed yourself stays, and is used next if there is one.", confirm: "Remove", danger: true, run: () => void removeEngine() });
