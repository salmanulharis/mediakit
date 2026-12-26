import { Ban, ChevronRight, CircleAlert, CircleCheck, Clock, FolderOpen, Play, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "../lib/api";
import { count, fileName, left, size, time } from "../lib/format";
import { OPS } from "../lib/ops";
import { ask, attempt, go, isDone, isRunning, openFolder, useStore } from "../lib/store";
import type { Job } from "../lib/types";
import { Button, cx, IconButton, Progress } from "../ui/kit";
import { Lanes } from "../ui/media";
import { Levels } from "./Audio";
import { CommandPreview } from "./Operation";
import { Changes } from "./Export";

export function Queue() {
  const jobs = useStore((s) => s.jobs);
  if (!jobs.length) return <div className="flex min-h-full flex-col items-center justify-center p-8 text-center"><h1 className="text-xl font-semibold">Nothing in the queue</h1><p className="mt-1 text-base text-muted">Files you process appear here, and keep going while you work elsewhere.</p><div className="mt-5"><Button kind="primary" big onClick={() => go({ name: "tools" })}>Choose a tool</Button></div></div>;
  const run = jobs.filter(isRunning), wait = jobs.filter((j) => j.status === "waiting"), done = jobs.filter(isDone).reverse();
  const pending = run.length + wait.length, clear = done.filter((j) => j.status !== "failed").length;
  const cancelAll = () => ask({ title: `Cancel ${count(pending, "job")}?`, text: "Unfinished files are discarded. Your original files aren't changed.", confirm: "Cancel jobs", danger: true, run: () => [...wait, ...run].forEach((j) => void attempt(api.cancel(j.id))) });
  return <div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:p-8">
    <div className="flex flex-wrap items-center gap-2"><div className="mr-auto"><h1 className="text-xl font-semibold">Queue</h1><p className="text-muted" aria-live="polite">{pending ? [run.length && `${run.length} processing`, wait.length && `${wait.length} waiting`].filter(Boolean).join(", ") : "All jobs are finished"}</p></div>
      <Button off={!clear && "There are no completed jobs to clear."} onClick={() => void attempt(api.remove(null))}>Clear completed</Button>
      <Button kind="quiet" off={!pending && "Nothing is running or waiting."} onClick={cancelAll}>Cancel all</Button></div>
    {([["Processing", run], ["Waiting", wait], ["Finished", done]] as const).map(([name, list]) => list.length ? <section key={name} aria-label={name} className="mt-6"><h2 className="pb-1.5 font-semibold text-muted">{name}</h2><ul className="border-t border-line">{list.map((j) => <Row key={j.id} job={j} />)}</ul></section> : null)}
  </div>;
}

const RUN = { inspecting: "Checking the file", processing: "Processing", verifying: "Checking the result" } as const;
export const phase = (j: Job) => (j.status === "processing" && j.eta !== null && j.progress !== null && j.progress > 0.02 ? left(j.eta) : isRunning(j) ? RUN[j.status as keyof typeof RUN] : "");
const said = (j: Job) => (j.status === "waiting" ? `From ${j.source}` : j.status === "completed" ? `Completed in ${time(Math.max(1, j.took ?? 0))}, ${size(j.resultSize ?? 0)}` : j.status === "cancelled" ? "Cancelled" : `Failed. ${j.error?.message ?? ""}`);

function Row({ job: j }: { job: Job }) {
  const [open, setOpen] = useState(false), o = OPS[j.op], running = isRunning(j), name = j.plan.output;
  const S = running ? o.icon : j.status === "waiting" ? Clock : j.status === "completed" ? (j.warning ? CircleAlert : CircleCheck) : j.status === "failed" ? CircleAlert : Ban;
  const detail = j.error?.detail ?? j.warning?.detail;
  return <li className="border-b border-line" data-status={j.status}><div className="flex items-center gap-3 py-2.5">
    <IconButton label={open ? "Hide job details" : "Show job details"} aria-expanded={open} className="size-6!" onClick={() => setOpen(!open)}><ChevronRight size={15} className={cx("transition-transform", open && "rotate-90")} /></IconButton>
    <S size={18} strokeWidth={1.75} aria-hidden className={cx("shrink-0", j.status === "completed" ? (j.warning ? "text-warn" : "text-ok") : j.status === "failed" ? "text-bad" : running ? "text-accent" : "text-faint")} />
    <div className="min-w-0 flex-1"><div className="flex items-baseline gap-3"><span className="truncate font-semibold">{name}</span><span className="hidden shrink-0 text-xs text-faint @min-[640px]:inline">{o.title}</span></div>
      {running ? <div className="mt-1.5 flex items-center gap-3"><Progress value={j.progress} label={`Progress for ${name}`} /><span className="w-9 shrink-0 text-right tabular-nums">{j.progress === null ? "" : `${Math.floor(j.progress * 100)}%`}</span><span className="w-36 shrink-0 text-xs text-muted tabular-nums">{phase(j)}</span></div>
        : <p className={cx("text-xs", j.status === "failed" ? "text-bad" : "truncate text-muted")}>{said(j)}</p>}
      {j.warning && <p className="text-xs text-warn">{j.warning.message}</p>}</div>
    <div className="flex shrink-0 items-center">{!isDone(j) ? <Button kind="quiet" onClick={() => void attempt(api.cancel(j.id))}>Cancel</Button> : <>
      {j.status === "completed" ? <>{j.plan.ext && <IconButton label="Open file" onClick={() => void attempt(api.openResult(j.id, false))}><Play size={16} /></IconButton>}<IconButton label="Open folder" onClick={() => void openFolder(j)}><FolderOpen size={16} /></IconButton></> : <Button kind={j.status === "failed" ? "plain" : "quiet"} onClick={() => void attempt(api.retry(j.id))}><RotateCcw size={14} aria-hidden />Retry</Button>}
      <IconButton label="Remove from list" onClick={() => void attempt(api.remove(j.id))}><Trash2 size={16} /></IconButton></>}</div></div>
    {open && <div className="grid gap-6 pt-1 pb-5 pl-9 @min-[760px]:grid-cols-2"><div className="min-w-0"><dl className="selectable mb-4 grid grid-cols-[84px_minmax(0,1fr)] gap-y-1 [&>dd]:[overflow-wrap:anywhere] [&>dt]:text-muted"><dt>Source</dt><dd>{fileName(j.plan.source)}</dd><dt>Saves to</dt><dd>{j.plan.folder}</dd><dt>Quality</dt><dd>{j.plan.quality.title}</dd>{j.speed !== null && <><dt>Speed</dt><dd className="tabular-nums">{j.speed.toFixed(1)}× playback</dd></>}</dl>
      {detail && <div className="mb-4"><p className="text-muted">Technical detail</p><pre className="selectable mt-1 max-h-40 overflow-y-auto rounded-md bg-well p-3 font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap">{detail}</pre></div>}{j.plan.changes.length > 0 && <Changes plan={j.plan} />}{j.plan.command && <CommandPreview text={j.plan.command} />}</div><div><Lanes plan={j.plan} total={j.plan.total} />{j.report && <Levels report={j.report} />}</div></div>}
  </li>;
}
