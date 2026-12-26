import type { ReactNode } from "react";
import { api } from "../lib/api";
import { FORMATS } from "../lib/format";
import { chooseFolder, folderOptions } from "../lib/folders";
import { ask, attempt, checkEngine, DEFAULTS, setSettings, toast, useStore } from "../lib/store";
import { Button, Disclosure, Segmented, Select } from "../ui/kit";

export async function copyText(t: string, done: string) { try { await navigator.clipboard.writeText(t); toast(done, "ok"); } catch { toast("Copying didn't work. Select the text and press Ctrl+C.", "bad"); } }

function Section({ title, children }: { title: string; children: ReactNode }) { return <section aria-label={title} className="grid gap-x-6 border-t border-line py-3 @min-[760px]:grid-cols-[176px_minmax(0,1fr)]"><h2 className="py-3 text-base font-semibold">{title}</h2><div className="min-w-0">{children}</div></section>; }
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
      <Row title="File names" text={p.naming === "same" ? "Holiday.mkv becomes Holiday.m4a" : "Holiday.mkv becomes Holiday - audio.m4a"}><div className={pick}><Select label="File names" value={p.naming} onChange={(v) => setSettings({ naming: v as never })} options={[{ value: "same", label: "Same as the original" }, { value: "suffix", label: "Add what was done" }]} /></div></Row>
      <Row title="When a file already exists" text="MediaKit never replaces a file that's already there."><div className={pick}><Select label="When a file already exists" value={p.existing} onChange={(v) => setSettings({ existing: v as never })} options={[{ value: "number", label: "Add a number", hint: "Holiday (1).m4a" }, { value: "ask", label: "Ask me first" }, { value: "skip", label: "Skip that file" }]} /></div></Row></Section>
    <Section title="Processing">
      <Row title="Jobs at once" text="More jobs can slow down everything else on your computer."><Segmented label="Jobs at once" value={String(p.concurrency)} onChange={(v) => setSettings({ concurrency: +v })} options={[1, 2, 3].map((n) => ({ value: String(n), label: String(n) }))} /></Row></Section>
    <EngineSection />
    <Section title="About and diagnostics">
      <Row title="Copy diagnostic report" text="Versions and settings, without file names."><Button onClick={() => void copyText(report(), "Diagnostic report copied.")}>Copy report</Button></Row>
      <Row title="Logs" text="Kept only on this computer. They can include file names."><Button onClick={() => void attempt(api.openLogs())}>Open log folder</Button></Row>
      <Row title="Reset settings" text="Appearance, saving and processing go back to their defaults."><Button kind="danger" onClick={() => ask({ title: "Reset all settings?", text: "Appearance, saving and processing options go back to their defaults. Your queue and files stay as they are.", confirm: "Reset settings", danger: true, run: () => { setSettings({ ...DEFAULTS, ffmpeg: p.ffmpeg, ffprobe: p.ffprobe }); toast("Settings reset."); } })}>Reset settings</Button></Row>
      {version && <p className="pt-2 text-xs text-faint">MediaKit {version}</p>}</Section>
  </div>;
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
