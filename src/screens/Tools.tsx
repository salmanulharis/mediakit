import { CornerDownLeft } from "lucide-react";
import { useEffect, useRef } from "react";
import { unsuitable } from "../lib/format";
import { GROUPS, PAGE_ICON, TOOLS, type Tool } from "../lib/ops";
import { go, openOp, set, useStore } from "../lib/store";
import { Button, cx, Kbd, Mark, SearchBox } from "../ui/kit";
import { useDraft } from "../ui/shell";

export function Tools() {
  const files = useStore((s) => s.files), [{ q }, put] = useDraft("tools", () => ({ q: "" })), input = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null), setQ = (v: string) => put({ q: v });
  useEffect(() => input.current?.focus({ preventScroll: true }), []);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), clear = () => { setQ(""); input.current?.focus(); };
  const hits = TOOLS.filter((t) => words.every((w) => `${t.title} ${t.text} ${t.words} ${t.group}`.toLowerCase().includes(w))), groups = GROUPS.map((g): [string, Tool[]] => [g, hits.filter((t) => t.group === g)]).filter((g) => g[1].length), first = q.trim() ? groups[0]?.[1][0] : undefined;
  const open = (t: Tool) => (t.op ? openOp(t.op, t.focus) : go({ name: "home" }));
  // Only worth saying when none of the open files can be used.
  const ready = files.filter((f) => f.state === "ready"), misfit = (t: Tool) => (t.op && ready.length && ready.every((f) => unsuitable(t.op!, f)) ? unsuitable(t.op, ready[0]!) : undefined);
  const arrows = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = [...box.current!.querySelectorAll<HTMLElement>("[data-tool]")], n = all.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1);
    e.preventDefault(); (n < 0 ? input.current : all[Math.min(n, all.length - 1)])?.focus();
  };
  return <div ref={box} onKeyDown={arrows} className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:p-8"><div className="flex items-center"><h1 className="mr-auto text-xl font-semibold">Tools</h1><Button kind="quiet" onClick={() => go({ name: "run" })}><PAGE_ICON.run size={16} aria-hidden />Process many files</Button></div>
    <div className="mt-4 flex items-center gap-3"><SearchBox ref={input} className="flex-1" value={q} onChange={setQ} label="Search tools" placeholder="What do you need to do? Try “mute” or “mp3”" onKeyDown={(e) => { if (e.key === "Enter" && !e.ctrlKey && (first ?? hits[0])) open(first ?? hits[0]!); if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); } }} />
      <button type="button" className="flex h-9 shrink-0 items-center gap-1 rounded-md px-2 text-muted hover:bg-hover @max-[560px]:hidden" data-tip="Search presets and pages too, or describe a task" aria-label="Search everything" onClick={() => set({ palette: true })}><span className="mr-1">Search everything</span><Kbd>Ctrl</Kbd><Kbd>K</Kbd></button></div>
    <p className="sr-only" aria-live="polite">{q && `${hits.length} results`}</p>
    <div className="mt-5 space-y-5">{groups.map(([g, list]) => <section key={g} aria-label={g}>
      <h2 className="border-b border-line pb-1.5 text-base font-semibold">{g}</h2><ul className="-mx-2.5 mt-1.5 grid gap-x-6 @min-[860px]:grid-cols-2">{list.map((t) => { const no = misfit(t); return <li key={t.id} className="min-w-0"><button type="button" data-tool onClick={() => open(t)} className={cx("flex w-full items-start gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-hover active:bg-pressed", t === first && "bg-hover")}><t.icon size={18} strokeWidth={1.75} className={cx("mt-px shrink-0", t === first ? "text-accent" : "text-muted")} aria-hidden /><span className="min-w-0 flex-1"><span className="block font-semibold"><Mark text={t.title} q={q} /></span><span className="block text-muted">{t.text}</span>{no && <span className="block text-xs text-faint">Not for the open {ready.length > 1 ? "files" : "file"}. {no}</span>}</span>{t === first && <CornerDownLeft size={14} className="mt-1 shrink-0 text-faint" aria-label="Enter opens this" />}</button></li>; })}</ul></section>)}
      {!hits.length && <div className="border-t border-line py-14 text-center"><p className="text-base font-semibold">No tool matches “{q}”</p><p className="mt-1 text-muted">Try a simpler word, such as audio, subtitles or MP4.</p><Button className="mt-4" onClick={clear}>Clear search</Button></div>}
    </div></div>;
}
