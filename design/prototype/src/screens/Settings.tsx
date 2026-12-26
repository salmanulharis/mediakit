import type { ReactNode } from "react";
import { FOLDERS } from "../lib/folders";
import { ask, DEFAULT_PREFS, setPrefs, toast, useStore } from "../lib/store";
import { Button, Disclosure, Help, Segmented, Select } from "../ui/kit";

export async function copyText(t: string, done: string) { try { await navigator.clipboard.writeText(t); toast(done, "ok"); } catch { toast("The browser blocked copying. Select the text and press Ctrl+C.", "bad"); } }

function Section({ title, children }: { title: string; children: ReactNode }) { return <section aria-label={title} className="grid gap-x-6 border-t border-line py-3 @min-[760px]:grid-cols-[176px_minmax(0,1fr)]"><h2 className="py-3 text-base font-semibold">{title}</h2><div className="min-w-0">{children}</div></section>; }
function Row({ title, text, help, children }: { title: string; text?: string; help?: string; children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-6 gap-y-2 py-2.5"><div className="min-w-[220px] flex-1"><div className="flex items-center gap-1">{title}{help && <Help text={help} />}</div>{text && <p className="text-xs text-muted">{text}</p>}</div>{children}</div>;
}
const ENGINE = [["Media engine", "FFmpeg 9.0"], ["Inspection", "FFprobe 9.0"], ["Hardware encoding", "AMD AMF, H.264 and H.265"], ["Hardware decoding", "Direct3D 11, H.264, H.265 and VP9"], ["License", "GPL version 3 or later"]];

export function Settings() {
  const p = useStore((s) => s.prefs);
  const report = () => ["MediaKit prototype diagnostics (example values)", ...ENGINE.map(([a, b]) => `${a}: ${b}`), `Theme: ${p.theme}`, `Jobs at once: ${p.concurrency}`, `Hardware acceleration: ${p.hardware}`, "File names and folders are not included."].join("\n");
  const pick = "w-64 max-w-full";
  return <div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:p-8"><h1 className="mb-5 text-xl font-semibold">Settings</h1>
    <Section title="Appearance"><Row title="Theme"><Segmented label="Theme" value={p.theme} onChange={(v) => setPrefs({ theme: v as never })} options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} /></Row></Section>
    <Section title="Saving files">
      <Row title="Save new files to"><div className={pick}><Select label="Save new files to" value={p.folder} onChange={(folder) => setPrefs({ folder })} options={FOLDERS} /></div></Row>
      <Row title="File names" text={p.naming === "same" ? "Holiday.mkv becomes Holiday.m4a" : "Holiday.mkv becomes Holiday - audio.m4a"}><div className={pick}><Select label="File names" value={p.naming} onChange={(v) => setPrefs({ naming: v as never })} options={[{ value: "same", label: "Same as the original" }, { value: "suffix", label: "Add what was done" }]} /></div></Row>
      <Row title="When a file already exists" text="Your original file is never replaced."><div className={pick}><Select label="When a file already exists" value={p.existing} onChange={(v) => setPrefs({ existing: v as never })} options={[{ value: "number", label: "Add a number", hint: "Holiday (1).m4a" }, { value: "ask", label: "Ask me" }, { value: "skip", label: "Skip that file" }]} /></div></Row></Section>
    <Section title="Processing">
      <Row title="Jobs at once" text="More jobs can slow down everything else on your computer."><Segmented label="Jobs at once" value={String(p.concurrency)} onChange={(v) => setPrefs({ concurrency: +v })} options={[1, 2, 3].map((n) => ({ value: String(n), label: String(n) }))} /></Row>
      <Row title="Hardware acceleration" help="Uses your graphics chip to encode video. Copying and audio work don't need it." text="Only used when video must be converted. None of the current tools do that."><Segmented label="Hardware acceleration" value={p.hardware} onChange={(v) => setPrefs({ hardware: v as never })} options={[{ value: "auto", label: "Automatic" }, { value: "off", label: "Off" }]} /></Row></Section>
    <Section title="About and diagnostics"><Row title="Copy diagnostic report" text="Versions and settings, without file names. Useful when asking for help."><Button onClick={() => copyText(report(), "Diagnostic report copied.")}>Copy report</Button></Row>
      <div className="mt-1"><Disclosure bare title="Media engine" summary="FFmpeg 9.0"><dl className="selectable grid grid-cols-[160px_minmax(0,1fr)] gap-y-1.5">{ENGINE.map(([a, b]) => <div key={a} className="contents"><dt className="text-muted">{a}</dt><dd>{b}</dd></div>)}</dl><p className="text-xs text-muted">Example values. The desktop app will check the engine on this computer.</p></Disclosure></div>
      <div className="mt-4"><Button kind="danger" onClick={() => ask({ title: "Reset all settings?", text: "Appearance, saving and processing options go back to their defaults. Your queue and files stay as they are.", confirm: "Reset settings", danger: true, run: () => { setPrefs(DEFAULT_PREFS); toast("Settings reset."); } })}>Reset settings</Button></div></Section>
  </div>;
}
