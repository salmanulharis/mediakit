import { FileSearch, HardDriveDownload, MonitorCheck, TriangleAlert, type LucideIcon } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { api } from "../lib/api";
import { chooseEngine, loadEngine, mb, searchEngine, setUpEngine, stageText, stageValue, useFoundEngine } from "../lib/engine";
import { attempt, useStore } from "../lib/store";
import { Button, Disclosure, Progress } from "./kit";

/** What an installation is doing, with a way to stop it. */
export function SetupProgress() {
  const s = useStore((x) => x.setup);
  if (!s) return null;
  return <div className="py-3"><p role="status" className="mb-2 tabular-nums">{stageText(s)}</p><div className="flex items-center gap-4"><Progress value={stageValue(s)} label="Setting up the media engine" /><Button off={s.stage === "finishing" && "This only takes a moment."} onClick={() => void api.cancelEngine()}>Cancel</Button></div></div>;
}
export function SetupError() {
  const e = useStore((s) => s.setupError), busy = useStore((s) => s.setup);
  if (!e || busy) return null;
  return <div role="alert" className="my-3 rounded-lg bg-bad-tint p-3"><p>{e.message}</p>{e.detail && <Disclosure bare title="Technical detail"><p className="selectable font-mono text-xs [overflow-wrap:anywhere]">{e.detail}</p></Disclosure>}<Button className="mt-2" onClick={() => void setUpEngine()}>Try again</Button></div>;
}

function Way({ icon: I, title, note, children, action }: { icon: LucideIcon; title: string; note?: string; children: ReactNode; action: ReactNode }) {
  return <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line py-3"><I size={20} strokeWidth={1.75} className="shrink-0 self-start text-muted" aria-hidden /><div className="min-w-[220px] flex-1"><h3 className="font-semibold">{title}{note && <span className="ml-2 rounded-sm bg-tint px-1.5 py-0.5 text-xs text-accent">{note}</span>}</h3><div className="text-muted [overflow-wrap:anywhere]">{children}</div></div>{action}</li>;
}
/** Shown while there is no working engine: three ways to get one. */
export function EngineSetup() {
  const v = useStore((s) => s.engineView), bad = useStore((s) => s.engineError), setup = useStore((s) => s.setup), busy = useStore((s) => s.engineBusy);
  useEffect(() => { void loadEngine(); }, []);
  const wait = busy && "Checking now.", o = v?.offer, broken = !!v?.managed && v.state !== "ready";
  return <div>
    {bad && bad.code !== "missing" && <p role="alert" className="mt-2 flex gap-2 rounded-lg bg-warn-tint p-3"><TriangleAlert size={17} className="mt-0.5 shrink-0 text-warn" aria-hidden /><span className="min-w-0 [overflow-wrap:anywhere]">{bad.message}</span></p>}
    <p className="mt-2 mb-3 text-muted">MediaKit reads and changes media with FFmpeg, a free program that comes separately. Everything happens on this computer, and your files never leave it.</p>
    {setup ? <SetupProgress /> : <><SetupError /><ul>
      <Way icon={HardDriveDownload} title={broken ? "Repair automatically" : "Set up automatically"} note="Recommended" action={<Button kind="primary" big off={wait || (!o && "Checking now.")} onClick={() => void setUpEngine()}>{broken ? "Repair" : "Set up"}</Button>}>{o ? <>Downloads FFmpeg {o.version} from {o.provider}, about {mb(o.bytes)}. This needs an internet connection once, and no administrator rights. It takes up to {mb(o.unpacked)} in <span className="selectable">{o.folder}</span></> : "Checking what is needed."}</Way>
      <Way icon={MonitorCheck} title="Use installed FFmpeg" action={v?.found ? <Button off={wait} onClick={() => void useFoundEngine()}>Use it</Button> : <Button off={wait} onClick={() => void searchEngine()}>Look again</Button>}>{v?.found ? `FFmpeg ${v.found.version}, ${v.found.path}` : "MediaKit didn't find a usable one in the usual places."}</Way>
      <Way icon={FileSearch} title="Choose manually" action={<Button off={wait} onClick={() => void chooseEngine()}>Choose</Button>}>Show MediaKit where ffmpeg.exe is. ffprobe.exe from the same download has to be beside it.</Way></ul></>}
    {o && <div className="border-t border-line pt-2"><Disclosure bare title="About this download"><p className="text-muted">FFmpeg isn't part of MediaKit. It comes straight from {o.provider}, a provider that ffmpeg.org links to, under the {o.license}. MediaKit uses it only if it's exactly the file that was tested.</p><div className="flex gap-2"><Button onClick={() => void attempt(api.openPage("engine"))}>Provider's page</Button><Button onClick={() => void attempt(api.openPage("engine-source"))}>FFmpeg source code</Button></div></Disclosure></div>}
  </div>;
}
