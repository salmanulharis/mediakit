import { useState } from "react";
import logoDark from "../assets/logo-dark.svg";
import logoLight from "../assets/logo-light.svg";
import { api, asError } from "../lib/api";
import { mb } from "../lib/engine";
import { attempt, isRunning, set, useStore } from "../lib/store";
import { Button, Progress } from "../ui/kit";
import { Row } from "./Settings";

/** Name, version and channel, with the approved logo. */
export function Identity() {
  const a = useStore((s) => s.about);
  if (!a) return null;
  const how = a.kind === "portable" ? "Portable" : a.kind === "installed" ? "Installed for this user" : "Not installed";
  return <div className="py-2.5"><img src={logoLight} alt="MediaKit" width={152} height={20} draggable={false} className="[[data-theme=dark]_&]:hidden" /><img src={logoDark} alt="MediaKit" width={152} height={20} draggable={false} className="hidden [[data-theme=dark]_&]:block" />
    <p className="selectable mt-3">Version {a.version}</p><p className="text-xs text-muted">{a.channel === "beta" ? "Beta, for testing" : "Stable"}. {how}.</p></div>;
}

/** Looking for a new version, downloading it, and installing it when the user is ready. */
export function Updates() {
  const a = useStore((s) => s.about), u = useStore((s) => s.update), running = useStore((s) => s.jobs.some(isRunning)), [state, setState] = useState<"checking" | "none">(), [error, setError] = useState<{ text: string; again: () => void }>();
  if (!a) return null;
  const fail = (again: () => void) => (e: unknown) => { const x = asError(e); if (x.code !== "cancelled") setError({ text: x.message, again }); };
  const check = async () => { setError(undefined); setState("checking"); try { const release = await api.updateCheck(); set({ update: release ? { release } : undefined }); setState(release ? undefined : "none"); } catch (e) { setState(undefined); fail(check)(e); } };
  const download = async () => { const release = u!.release; setError(undefined); set({ update: { release, done: 0, total: null } }); try { await api.updateDownload(); set({ update: { release, ready: true } }); } catch (e) { set({ update: { release } }); fail(download)(e); } };
  const install = async () => { setError(undefined); try { await api.updateInstall(); } catch (e) { fail(install)(e); } };
  const r = u?.release, busy = u?.done !== undefined;
  return <div>
    <Row title={r ? `MediaKit ${r.version} is available` : "Updates"} text={!a.updates ? "This beta has no update service yet." : r ? (u!.ready ? "Downloaded and checked. MediaKit closes, installs it and opens again. Your settings, presets and queue stay." : r.installs ? r.date ? `Released ${r.date}` : undefined : "This copy isn't installed, so it can't replace itself. Download the new version from GitHub.") : state === "none" ? "This is the newest version." : "MediaKit looks for a new version only when you ask."}>
      {!a.updates || (r && !r.installs) ? <><Button onClick={() => void attempt(api.openPage("releases"))}>Releases on GitHub</Button>{!a.updates && <Button off="This beta has no update service yet.">Check for updates</Button>}</>
        : !r ? <Button off={state === "checking" && "Checking now."} onClick={() => void check()}>{state === "checking" ? "Checking" : "Check for updates"}</Button>
        : busy ? <Button onClick={() => void api.updateCancel()}>Cancel</Button>
        : <div className="flex gap-2"><Button kind="quiet" onClick={() => { set({ update: undefined }); setState(undefined); setError(undefined); }}>Later</Button>{u!.ready ? <Button kind="primary" off={running && "Wait until the running jobs are done."} onClick={() => void install()}>Install and restart</Button> : <Button kind="primary" onClick={() => void download()}>Download</Button>}</div>}</Row>
    {busy && <div className="pb-2.5"><p role="status" className="mb-2 text-xs text-muted tabular-nums">{u!.total ? `${mb(u!.done!)} of ${mb(u!.total)}` : "Connecting"}</p><Progress value={u!.total ? u!.done! / u!.total : null} label="Downloading the update" /></div>}
    {error && <div role="alert" className="mb-2.5 flex flex-wrap items-center gap-3 rounded-lg bg-bad-tint p-3"><p className="min-w-0 flex-1">{error.text}</p><Button onClick={error.again}>Try again</Button></div>}
    {r?.notes && <div className="mb-2.5 rounded-lg bg-well p-3"><h3 className="font-semibold">What's new</h3><p className="selectable mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap">{r.notes}</p></div>}
  </div>;
}
