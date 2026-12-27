import { Ban, ChevronRight, CircleAlert, CircleCheck, Clock, Copy, FileInput, FolderOpen, GripVertical, Pause, Pencil, Play, RotateCcw, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { chooseFolder, folderOptions } from "../lib/folders";
import { count, fileName, left, nameError, size, time } from "../lib/format";
import { OPS } from "../lib/ops";
import { ask, attempt, go, isDone, isRunning, openFolder, openPaths, useStore } from "../lib/store";
import type { Job } from "../lib/types";
import { Button, Checkbox, cx, Disclosure, Field, IconButton, Menu, Modal, Progress, Select } from "../ui/kit";
import { Lanes } from "../ui/media";
import { TextBox, useSort } from "../ui/shell";
import { Levels } from "./Audio";
import { CommandPreview } from "./Operation";
import { Changes } from "./Export";
import { copyText } from "./Settings";

const RETRY = ["failed", "interrupted", "cancelled"];
export function Queue() {
  const jobs = useStore((s) => s.jobs), state = useStore((s) => s.queue), history = useStore((s) => s.settings.history), [show, setShow] = useState("all"), [most, setMost] = useState(40), [picked, setPicked] = useState<number[]>([]), [editing, setEditing] = useState<Job>();
  const run = jobs.filter(isRunning), wait = jobs.filter((j) => j.status === "waiting"), done = jobs.filter(isDone).reverse();
  // Moving is by position in the waiting list. The backend wants the job that should come next.
  const move = (from: number, to: number) => { const rest = wait.filter((_, i) => i !== from); void attempt(api.reorder(wait[from]!.id, rest[to]?.id ?? null)); };
  const sort = useSort(wait.length, move);
  if (!jobs.length) return <div className="flex min-h-full flex-col items-center justify-center p-8 text-center"><h1 className="text-xl font-semibold">Nothing in the queue</h1><p className="mt-1 text-base text-muted">Files you process appear here, and keep going while you work elsewhere.</p><div className="mt-5"><Button kind="primary" big onClick={() => go({ name: "tools" })}>Choose a tool</Button></div></div>;
  const pending = run.length + wait.length, clear = done.filter((j) => j.status !== "failed" && j.status !== "interrupted").length, cut = done.filter((j) => j.status === "interrupted").length, bad = done.filter((j) => j.status === "failed");
  const shown = done.filter((j) => show === "all" || j.status === show), chosen = picked.filter((id) => done.some((j) => j.id === id && RETRY.includes(j.status)));
  const tally = (["completed", "failed", "interrupted", "cancelled"] as const).map((s): [string, number] => [s, done.filter((j) => j.status === s).length]).filter((x) => x[1]), fine = done.every((j) => j.status === "completed");
  const cancelAll = () => ask({ title: `Cancel ${count(pending, "job")}?`, text: "Unfinished files are discarded. Your original files aren't changed.", confirm: "Cancel jobs", danger: true, run: () => [...wait, ...run].forEach((j) => void attempt(api.cancel(j.id))) });
  const retry = (ids: number[]) => { ids.forEach((id) => void attempt(api.retry(id))); setPicked([]); };
  return <div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:p-8">
    <div className="flex flex-wrap items-center gap-2"><div className="mr-auto"><h1 className="text-xl font-semibold">Queue</h1><p className="text-muted" aria-live="polite">{pending ? [run.length && `${run.length} processing`, wait.length && `${wait.length} waiting`].filter(Boolean).join(", ") : fine ? "All jobs are finished" : tally.map(([s, n]) => `${n} ${s}`).join(", ")}</p></div>
      {(wait.length > 0 || state.paused) && <Button kind={state.paused && wait.length ? "primary" : "plain"} title={state.paused ? undefined : "Stops waiting jobs from starting. A running job goes on to its end."} onClick={() => void attempt(api.pause(!state.paused))}>{state.paused ? <><Play size={14} aria-hidden />{wait.length ? "Start waiting jobs" : "Resume queue"}</> : <><Pause size={14} aria-hidden />Pause queue</>}</Button>}
      {pending > 0 && <Button kind="quiet" onClick={cancelAll}>Cancel all</Button>}</div>
    {(state.paused || state.reason) && wait.length > 0 && <p role="status" className="mt-4 flex items-center gap-2 rounded-md bg-warn-tint px-3 py-2"><Pause size={15} className="shrink-0 text-warn" aria-hidden />{state.reason ? `${state.reason}. ${count(wait.length, "job")} will start then.` : wait.some((j) => j.restored) ? "These jobs were waiting when MediaKit closed. Nothing starts until you choose Start waiting jobs." : `The queue is paused.${run.length ? " The running job goes on to its end." : ""}`}</p>}
    {state.paused && !wait.length && <p role="status" className="mt-4 flex items-center gap-2 rounded-md bg-warn-tint px-3 py-2"><Pause size={15} className="shrink-0 text-warn" aria-hidden />The queue is paused. New jobs wait until you resume it.</p>}
    {cut > 0 && <p role="status" className="mt-4 flex items-center gap-2 rounded-md bg-warn-tint px-3 py-2"><CircleAlert size={15} className="shrink-0 text-warn" aria-hidden /><span>{count(cut, "job was", "jobs were")} interrupted when MediaKit closed. The unfinished {cut === 1 ? "file was" : "files were"} discarded. Restarting begins again from the beginning.</span></p>}
    {run.length > 0 && <Part name="Processing"><ul className="border-t border-line">{run.map((j) => <Row key={j.id} job={j} />)}</ul></Part>}
    {wait.length > 0 && <Part name="Waiting"><ol ref={sort.list} className="border-t border-line">{wait.map((j, i) => <Row key={j.id} job={j} sort={wait.length > 1 ? { ...sort.row(i), grab: sort.grab(i), key: (d) => { const to = i + d; if (to >= 0 && to < wait.length) move(i, to); } } : undefined} edit={() => setEditing(j)} />)}</ol></Part>}
    {done.length > 0 && <Part name={history ? "History" : "Finished"} side={<>{chosen.length > 0 ? <Button onClick={() => retry(chosen)}><RotateCcw size={14} aria-hidden />Retry {chosen.length} selected</Button> : bad.length > 1 && <Button kind="quiet" onClick={() => retry(bad.map((j) => j.id))}>Retry all failed</Button>}
      {clear > 0 && !fine && <Button kind="quiet" title="Removes completed and cancelled jobs from this list" onClick={() => void attempt(api.remove(null))}>Clear completed</Button>}
      <Button kind="quiet" onClick={() => ask({ title: "Clear the whole list?", text: "Finished, failed and cancelled jobs are removed from this list. No media file is deleted.", confirm: "Clear list", danger: true, run: () => done.forEach((j) => void api.remove(j.id).catch(() => {})) })}>Clear all</Button>
      <div className="w-36"><Select label="Show jobs" value={show} onChange={setShow} options={[{ value: "all", label: "All" }, { value: "completed", label: "Completed" }, { value: "failed", label: "Failed" }, { value: "interrupted", label: "Interrupted" }, { value: "cancelled", label: "Cancelled" }]} /></div></>}>
      <ul className="border-t border-line">{shown.slice(0, most).map((j) => <Row key={j.id} job={j} pick={RETRY.includes(j.status) ? { on: chosen.includes(j.id), set: (v) => setPicked(v ? [...chosen, j.id] : chosen.filter((x) => x !== j.id)) } : undefined} />)}</ul>{!shown.length && <p className="py-4 text-muted">No job matches.</p>}{shown.length > most && <Button kind="quiet" className="mt-2 -ml-3" onClick={() => setMost(most + 100)}>Show older jobs ({shown.length - most})</Button>}</Part>}
    {editing && <EditJob job={editing} close={() => setEditing(undefined)} />}
  </div>;
}
function Part({ name, side, children }: { name: string; side?: ReactNode; children: ReactNode }) { return <section aria-label={name} className="mt-6"><div className="flex min-h-9 flex-wrap items-center gap-2 pb-1"><h2 className="mr-auto text-base font-semibold">{name}</h2>{side}</div>{children}</section>; }
/** Name and folder of a job that hasn't started. */
function EditJob({ job: j, close }: { job: Job; close: () => void }) {
  const [name, setName] = useState(j.plan.ext ? j.plan.output.replace(/\.[^.]*$/, "") : j.plan.output), [folder, setFolder] = useState<string | null>(j.plan.folder), bad = nameError(name);
  const save = async () => { if (bad) return; const r = await attempt(api.changeJob(j.id, name, folder).then(() => true)); if (r) close(); };
  return <Modal title="Change this job" onClose={close}><form className="@container mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}><p className="text-muted">From {fileName(j.plan.source)}. It keeps its other settings.</p><Field label="File name" error={bad}><TextBox label="New file name" value={name} onChange={setName} /></Field><Field label="Save to"><Select label="Folder for this job" value={folder ?? ""} onChange={(v) => void chooseFolder(v, setFolder)} options={folderOptions(folder)} /></Field><div className="flex justify-end gap-2 pt-2"><Button onClick={close}>Cancel</Button><Button kind="primary" type="submit" off={bad}>Change job</Button></div></form></Modal>;
}

const RUN = { inspecting: "Checking the file", processing: "Processing", verifying: "Checking the result" } as const;
export const phase = (j: Job) => (j.status === "processing" && j.eta !== null && j.progress !== null && j.progress > 0.02 ? left(j.eta) : isRunning(j) ? RUN[j.status as keyof typeof RUN] : "");
const said = (j: Job) => (j.status === "waiting" ? `From ${j.source}` : j.status === "completed" ? `Completed in ${time(Math.max(1, j.took ?? 0))}, ${size(j.resultSize ?? 0)}` : j.status === "cancelled" ? "Cancelled" : j.status === "interrupted" ? "Interrupted when MediaKit closed. Nothing was saved." : `Failed. ${j.error?.message ?? ""}`);
/** What to try next, from what went wrong. */
function advice(m: string) {
  if (/space/i.test(m)) return "Free some space, or save to another drive, then retry.";
  if (/permission|allowed|read-only|write/i.test(m)) return "Open the original again and save to a folder you can write to.";
  if (/moved|deleted|missing|no longer|found/i.test(m)) return "Put the original back where it was, then retry.";
  if (/graphics|hardware/i.test(m)) return "Open the original again and choose CPU as the encoder under Advanced.";
  if (/damaged|read|decod|invalid/i.test(m)) return "Play the original to check that it works. If it does, retry.";
  return "Retry once. If it fails the same way, the technical detail says why.";
}

const day = (s: number | null) => (s ? new Date(s * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
function Row({ job: j, sort, edit, pick }: { job: Job; sort?: { style: React.CSSProperties; className: string; grab: (e: React.PointerEvent) => void; key: (d: number) => void }; edit?: () => void; pick?: { on: boolean; set: (v: boolean) => void } }) {
  const [open, setOpen] = useState(false), o = OPS[j.op], running = isRunning(j), name = j.plan.output;
  const S = running ? o.icon : j.status === "waiting" ? Clock : j.status === "completed" ? (j.warning ? CircleAlert : CircleCheck) : j.status === "failed" || j.status === "interrupted" ? CircleAlert : Ban;
  const detail = j.error?.detail ?? j.warning?.detail;
  return <li className={sort?.className ?? "border-b border-line"} style={sort?.style} data-status={j.status}><div className="flex items-center gap-3 py-2.5">
    <span className="flex w-5 shrink-0 justify-center">{sort && <button type="button" aria-label={`Move ${name}. Use the up and down arrow keys.`} onPointerDown={sort.grab} onKeyDown={(e) => { const d = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0; if (d) { e.preventDefault(); sort.key(d); } }} className="flex h-8 w-5 cursor-grab touch-none items-center justify-center text-faint"><GripVertical size={14} aria-hidden /></button>}
      {pick && <Checkbox label={`Select ${name}`} checked={pick.on} onChange={pick.set} />}</span>
    <IconButton label={open ? "Hide job details" : "Show job details"} aria-expanded={open} className="-mr-1 -ml-1 size-6!" onClick={() => setOpen(!open)}><ChevronRight size={15} className={cx("transition-transform", open && "rotate-90")} /></IconButton>
    <S size={18} strokeWidth={1.75} aria-hidden className={cx("shrink-0", j.status === "completed" ? (j.warning ? "text-warn" : "text-ok") : j.status === "failed" ? "text-bad" : j.status === "interrupted" ? "text-warn" : running ? "text-accent" : "text-faint")} />
    <div className="min-w-0 flex-1"><div className="flex items-baseline gap-3"><span className="truncate font-semibold" data-tip={name.length > 40 ? name : undefined}>{name}</span><span className="hidden shrink-0 text-xs text-faint @min-[640px]:inline">{j.preset ? `${o.title}, ${j.preset}` : o.title}</span></div>
      {running ? <div className="mt-1.5 flex items-center gap-3"><Progress value={j.progress} label={`Progress for ${name}`} /><span className="w-9 shrink-0 text-right tabular-nums">{j.progress === null ? "" : `${Math.floor(j.progress * 100)}%`}</span>{j.written ? <span className="hidden w-16 shrink-0 text-right text-xs text-muted tabular-nums @min-[640px]:inline" data-tip="Written so far">{size(j.written)}</span> : null}<span className="w-36 shrink-0 text-xs text-muted tabular-nums">{phase(j)}</span></div>
        : <p className={cx("text-xs", j.status === "failed" ? "text-bad" : "truncate text-muted")}>{said(j)}</p>}
      {j.status === "failed" && <p className="text-xs text-muted">{advice(j.error?.message ?? "")}</p>}
      {j.warning && <p className="text-xs text-warn">{j.warning.message}</p>}</div>
    <span className="hidden w-24 shrink-0 text-right text-xs text-faint tabular-nums @min-[760px]:inline">{isDone(j) ? day(j.ended) : ""}</span>
    <div className="flex w-[148px] shrink-0 items-center justify-end">{edit && <IconButton label={`Change ${name}`} tip="Change name or folder" onClick={edit}><Pencil size={15} /></IconButton>}{!isDone(j) ? <Button kind="quiet" onClick={() => void attempt(api.cancel(j.id))}>Cancel</Button> : <>
      {j.status === "completed" ? <>{j.plan.ext && <IconButton label="Open file" onClick={() => void attempt(api.openResult(j.id, false))}><Play size={16} /></IconButton>}<IconButton label="Open folder" onClick={() => void openFolder(j)}><FolderOpen size={16} /></IconButton></> : <Button kind={j.status === "failed" || j.status === "interrupted" ? "plain" : "quiet"} onClick={() => void attempt(api.retry(j.id))}><RotateCcw size={14} aria-hidden />{j.status === "interrupted" ? "Restart" : "Retry"}</Button>}
    </>}
      {!running && <Menu label={`More for ${name}`} items={[{ label: "Open the original file", icon: FileInput, run: () => void openPaths([j.plan.source]).then(() => go({ name: "home" })) }, { label: "Add a copy to the queue", icon: Copy, run: () => void attempt(api.duplicate(j.id)) }, ...(isDone(j) ? [{ label: "Remove from list", icon: Trash2, run: () => void attempt(api.remove(j.id)) }] : [])]} />}</div></div>
    {open && <div className="grid gap-6 pt-1 pb-5 pl-[52px] @min-[760px]:grid-cols-2"><div className="min-w-0"><dl className="selectable mb-4 grid grid-cols-[84px_minmax(0,1fr)] gap-y-1 [&>dd]:[overflow-wrap:anywhere] [&>dt]:text-muted"><dt>Source</dt><dd>{fileName(j.plan.source)}</dd><dt>Saves to</dt><dd>{j.plan.folder}</dd><dt>Quality</dt><dd>{j.plan.quality.title}</dd>{j.speed !== null && <><dt>Speed</dt><dd className="tabular-nums">{j.speed.toFixed(1)}× playback</dd></>}</dl>
      {j.plan.changes.length > 0 && <Changes plan={j.plan} />}<div className="mt-3">{detail && <Disclosure bare title="Technical detail"><pre className="selectable max-h-40 overflow-y-auto rounded-md bg-well p-3 font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap">{detail}</pre><Button kind="quiet" className="-ml-3" onClick={() => void copyText(detail, "Technical detail copied.")}><Copy size={13} aria-hidden />Copy detail</Button></Disclosure>}{j.plan.command && <Disclosure bare title="Command"><CommandPreview text={j.plan.command} /></Disclosure>}</div></div><div>{j.plan.lanes.length > 0 ? <Lanes plan={j.plan} total={j.plan.total} /> : <p className="text-xs text-muted">Track details aren't kept after MediaKit closes.</p>}{j.report && <Levels report={j.report} />}</div></div>}
  </li>;
}
