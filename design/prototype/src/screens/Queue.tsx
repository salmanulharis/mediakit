import { Ban, ChevronRight, CircleAlert, CircleCheck, Clock, FolderOpen, RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { count, left, size, time } from "../lib/format";
import { OPS } from "../lib/ops";
import { ask, cancelJob, go, isDone, loadExampleQueue, openFolder, removeJob, retryJob, set, toast, useStore } from "../lib/store";
import type { Job } from "../lib/types";
import { Button, cx, IconButton, Progress } from "../ui/kit";
import { Lanes } from "../ui/media";
import { CommandPreview } from "./Operation";

export function Queue() {
  const jobs = useStore((s) => s.jobs);
  if (!jobs.length) return <div className="flex min-h-full flex-col items-center justify-center p-8 text-center"><h1 className="text-xl font-semibold">Nothing in the queue</h1><p className="mt-1 text-base text-muted">Files you process appear here, and keep going while you work elsewhere.</p><div className="mt-5 flex gap-2"><Button kind="primary" big onClick={() => go({ name: "tools" })}>Choose a tool</Button><Button kind="quiet" big onClick={loadExampleQueue}>Load example queue</Button></div></div>;
  const run = jobs.filter((j) => j.status === "processing"), wait = jobs.filter((j) => j.status === "waiting"), done = jobs.filter(isDone).reverse();
  const pending = run.length + wait.length, completed = jobs.filter((j) => j.status === "completed").length;
  const cancelAll = () => ask({ title: `Cancel ${count(pending, "job")}?`, text: "Unfinished files are discarded. Your original files aren't changed.", confirm: "Cancel jobs", danger: true, run: () => { set((s) => ({ jobs: s.jobs.map((j) => (isDone(j) ? j : { ...j, status: "cancelled", eta: undefined })) })); toast(`${count(pending, "job")} cancelled.`); } });
  return <div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:p-8">
    <div className="flex flex-wrap items-center gap-2"><div className="mr-auto"><h1 className="text-xl font-semibold">Queue</h1><p className="text-muted" aria-live="polite">{pending ? [run.length && `${run.length} processing`, wait.length && `${wait.length} waiting`].filter(Boolean).join(", ") : "All jobs are finished"}</p></div>
      <Button off={!completed && "There are no completed jobs to clear."} onClick={() => set((s) => ({ jobs: s.jobs.filter((j) => j.status !== "completed") }))}>Clear completed</Button>
      <Button kind="quiet" off={!pending && "Nothing is running or waiting."} onClick={cancelAll}>Cancel all</Button></div>
    {([["Processing", run], ["Waiting", wait], ["Finished", done]] as const).map(([name, list]) => list.length ? <section key={name} aria-label={name} className="mt-6"><h2 className="pb-1.5 font-semibold text-muted">{name}</h2><ul className="border-t border-line">{list.map((j) => <Row key={j.id} job={j} />)}</ul></section> : null)}
  </div>;
}

function Row({ job: j }: { job: Job }) {
  const [open, setOpen] = useState(false), o = OPS[j.op];
  const S = { waiting: Clock, processing: o.icon, completed: CircleCheck, cancelled: Ban, failed: CircleAlert }[j.status];
  return <li className="border-b border-line" data-status={j.status}><div className="flex items-center gap-3 py-2.5">
    <IconButton label={open ? "Hide job details" : "Show job details"} aria-expanded={open} className="size-6!" onClick={() => setOpen(!open)}><ChevronRight size={15} className={cx("transition-transform", open && "rotate-90")} /></IconButton>
    <S size={18} strokeWidth={1.75} aria-hidden className={cx("shrink-0", j.status === "completed" ? "text-ok" : j.status === "failed" ? "text-bad" : j.status === "processing" ? "text-accent" : "text-faint")} />
    <div className="min-w-0 flex-1"><div className="flex items-baseline gap-3"><span className="truncate font-semibold">{j.output}</span><span className="hidden shrink-0 text-xs text-faint @min-[640px]:inline">{o.title}</span></div>
      {j.status === "processing" ? <div className="mt-1.5 flex items-center gap-3"><Progress value={j.progress} label={`Progress for ${j.output}`} /><span className="w-9 shrink-0 text-right tabular-nums">{Math.floor(j.progress * 100)}%</span><span className="w-36 shrink-0 text-xs text-muted tabular-nums">{phase(j)}</span></div>
        : <p className={cx("truncate text-xs", j.status === "failed" && "whitespace-normal!", j.status === "failed" ? "text-bad" : "text-muted")}>{j.status === "waiting" ? `From ${j.source}` : j.status === "completed" ? `Completed in ${time(j.took ?? 0)}, ${size(j.plan.size)}` : j.status === "cancelled" ? "Cancelled" : `Failed. ${j.error}`}</p>}</div>
    <div className="flex shrink-0 items-center">{!isDone(j) ? <Button kind="quiet" onClick={() => cancelJob(j.id)}>Cancel</Button> : <>
      {j.status === "completed" ? <IconButton label="Open folder" onClick={() => openFolder(j.folder)}><FolderOpen size={16} /></IconButton> : <Button kind={j.status === "failed" ? "plain" : "quiet"} onClick={() => retryJob(j.id)}><RotateCcw size={14} aria-hidden />Retry</Button>}
      <IconButton label="Remove from list" onClick={() => removeJob(j.id)}><Trash2 size={16} /></IconButton></>}</div></div>
    {open && <div className="grid gap-6 pt-1 pb-5 pl-9 @min-[760px]:grid-cols-2"><div><dl className="mb-4 grid grid-cols-[84px_minmax(0,1fr)] gap-y-1"><dt className="text-muted">Source</dt><dd className="[overflow-wrap:anywhere]">{j.source}</dd><dt className="text-muted">Saves to</dt><dd className="[overflow-wrap:anywhere]">{j.folder}</dd><dt className="text-muted">Quality</dt><dd>{j.plan.quality.title}</dd></dl><CommandPreview text={j.command} /></div><Lanes plan={j.plan} total={j.plan.duration} /></div>}
  </li>;
}
export const phase = (j: Job) => (j.progress > 0.94 ? "Checking the result" : j.eta === undefined || j.progress < 0.06 ? "Starting" : left(j.eta));
