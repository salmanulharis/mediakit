import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { FORMATS } from "../lib/format";
import { chooseFolder, folderOptions } from "../lib/folders";
import { ask, attempt, checkEngine, DEFAULTS, go, setSettings, toast, useStore } from "../lib/store";
import { Button, Disclosure, Segmented, Select, Switch } from "../ui/kit";
import { TextBox } from "../ui/shell";

export async function copyText(t: string, done: string) { try { await navigator.clipboard.writeText(t); toast(done, "ok"); } catch { toast("Copying didn't work. Select the text and press Ctrl+C.", "bad"); } }

function Section({ title, children }: { title: string; children: ReactNode }) { return <section aria-label={title} className="grid gap-x-6 border-t border-line py-3 @min-[760px]:grid-cols-[176px_minmax(0,1fr)]"><h2 className="py-3 text-base font-semibold">{title}</h2><div className="max-w-[680px] min-w-0">{children}</div></section>; }
function Row({ title, text, children }: { title: string; text?: string; children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-6 gap-y-2 py-2.5"><div className="min-w-[220px] flex-1"><div>{title}</div>{text && <p className="text-xs text-muted [overflow-wrap:anywhere]">{text}</p>}</div>{children}</div>;
}

export function Settings() {
  const p = useStore((s) => s.settings), version = useStore((s) => s.version), engine = useStore((s) => s.engine), bad = useStore((s) => s.engineError);
  const report = () => [`MediaKit ${version}`, `FFmpeg: ${bad ? `unavailable (${bad.message})` : engine?.version}`, `License: ${engine?.license ?? "Unknown"}`, `Audio formats: ${engine?.formats.join(", ") ?? "None"}`, `Theme: ${p.theme}`, `Jobs at once: ${p.concurrency}`, `Existing files: ${p.existing}`].join("\n");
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
      <Row title="Show expert settings" text="Technical names, every encoder option and technical filters. MediaKit still controls files, tracks and safety."><Switch label="Show expert settings" checked={p.expert} onChange={(expert) => setSettings({ expert })} /></Row>
      <Row title="Engine capabilities" text="Search the encoders, filters and formats of the installed FFmpeg."><Button off={!engine && "FFmpeg isn't available."} aria-label="Open engine capabilities" onClick={() => go({ name: "engine" })}>Open</Button></Row></Section>
    <EngineSection />
    <Section title="About and diagnostics">
      <Row title="Copy diagnostic report" text="Versions and settings, without file names."><Button onClick={() => void copyText(report(), "Diagnostic report copied.")}>Copy report</Button></Row>
      <Row title="Logs" text="Kept only on this computer. They can include file names."><Button onClick={() => void attempt(api.openLogs())}>Open log folder</Button></Row>
      <Row title="Reset settings" text="Appearance, saving and processing go back to their defaults."><Button kind="danger" onClick={() => ask({ title: "Reset all settings?", text: "Appearance, saving and processing options go back to their defaults. Your queue and files stay as they are.", confirm: "Reset settings", danger: true, run: () => { setSettings({ ...DEFAULTS, ffmpeg: p.ffmpeg, ffprobe: p.ffprobe, curves: p.curves, favourites: p.favourites }); toast("Settings reset."); } })}>Reset settings</Button></Row>
      {version && <p className="pt-2 text-xs text-faint">MediaKit {version}</p>}</Section>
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

function EngineSection() {
  const e = useStore((s) => s.engine), bad = useStore((s) => s.engineError), busy = useStore((s) => s.engineBusy);
  const wait = busy && "Checking now.";
  const choose = async (kind: "ffmpeg" | "ffprobe") => {
    const f = (await attempt(api.pick(kind)))?.[0];
    // Choosing FFmpeg looks for FFprobe beside it. Choosing FFprobe keeps the current FFmpeg.
    if (f && (await checkEngine(() => (kind === "ffmpeg" ? api.setEngine(f, null) : api.setEngine(e!.ffmpeg, f)), true))) toast("Media engine changed.", "ok");
  };
  return <Section title="Media engine">
    <Row title={bad ? "FFmpeg isn't available" : e ? `FFmpeg ${e.version}` : "Checking FFmpeg"} text={bad?.message ?? (e ? `${e.custom ? "Chosen by you" : "Found automatically"}. FFprobe matches.` : undefined)}><Button off={wait} onClick={async () => { if (await checkEngine(() => api.engine(true))) toast("The media engine works.", "ok"); }}>Check again</Button></Row>
    <Row title="FFmpeg location" text={e?.ffmpeg}><div className="flex gap-2">{e?.custom && <Button kind="quiet" off={wait} onClick={() => void checkEngine(() => api.setEngine(null, null), true)}>Find automatically</Button>}<Button off={wait} onClick={() => void choose("ffmpeg")}>Choose</Button></div></Row>
    <Row title="FFprobe location" text={e?.ffprobe}><Button off={wait || (!e && "Choose FFmpeg first.")} onClick={() => void choose("ffprobe")}>Choose</Button></Row>
    {e && <Disclosure bare title="What this engine can do" summary={`${e.formats.length} audio formats`}><dl className="selectable grid grid-cols-[160px_minmax(0,1fr)] gap-y-1.5 [&>dt]:text-muted"><dt>Audio formats</dt><dd>{e.formats.map((f) => FORMATS[f]?.label ?? f).join(", ")}</dd><dt>License of this build</dt><dd>{e.license}</dd></dl></Disclosure>}
  </Section>;
}
