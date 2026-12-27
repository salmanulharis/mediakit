import { FolderCog, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { GROUPS, TOOLS } from "../lib/ops";
import { go, openOp, set } from "../lib/store";
import { Button, IconButton, Kbd } from "../ui/kit";

export function Tools() {
  const [q, setQ] = useState(""), input = useRef<HTMLInputElement>(null);
  useEffect(() => { const f = () => input.current?.focus(); f(); }, []);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = TOOLS.filter((t) => words.every((w) => `${t.title} ${t.text} ${t.words} ${t.group}`.toLowerCase().includes(w)));
  const open = (t: (typeof TOOLS)[number]) => (t.op ? openOp(t.op, t.focus) : go({ name: "home" }));
  return <div className="mx-auto w-full max-w-[1160px] p-6 @min-[900px]:p-8"><div className="flex items-center"><h1 className="mr-auto text-xl font-semibold">Tools</h1><Button kind="quiet" onClick={() => go({ name: "run" })}><FolderCog size={15} aria-hidden />Process many files</Button></div>
    <div className="relative mt-4"><Search size={16} aria-hidden className="absolute top-2.5 left-3 text-faint" />
      <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.ctrlKey && hits[0]) open(hits[0]); if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); } }} aria-label="Search tools" placeholder="What do you need to do? Try “mute” or “mp3”" className="h-9 w-full rounded-md border border-line-strong bg-raised pr-20 pl-9 text-base placeholder:text-faint hover:border-control focus:border-accent focus:outline-1 focus:outline-offset-0" />
      <span className="absolute top-0.5 right-0.5 flex h-8 items-center gap-1 pr-2">{q ? <IconButton label="Clear search" className="-mr-2" onClick={() => { setQ(""); input.current?.focus(); }}><X size={15} /></IconButton> : <button type="button" className="flex items-center gap-1 rounded-sm" data-tip="Search everything, or describe a task" aria-label="Search everything" onClick={() => set({ palette: true })}><Kbd>Ctrl</Kbd><Kbd>K</Kbd></button>}</span></div>
    <p className="sr-only" aria-live="polite">{q && `${hits.length} results`}</p>
    <div className="mt-6">{GROUPS.map((g) => { const list = hits.filter((t) => t.group === g); return list.length ? <section key={g} aria-label={g} className="grid gap-x-6 border-t border-line py-3 @min-[640px]:grid-cols-[176px_minmax(0,1fr)]">
      <h2 className="py-2 text-base font-semibold">{g}</h2><ul>{list.map((t) => <li key={t.id}><button type="button" onClick={() => open(t)} className="flex w-full items-center gap-3.5 rounded-md px-3 py-2 text-left transition-colors hover:bg-hover active:bg-pressed"><t.icon size={20} strokeWidth={1.6} className="shrink-0 text-accent" aria-hidden /><span className="min-w-0"><span className="block text-base font-semibold">{t.title}</span><span className="block text-muted">{t.text}</span></span></button></li>)}</ul></section> : null; })}
      {!hits.length && <div className="border-t border-line py-14 text-center"><p className="text-base font-semibold">No tool matches “{q}”</p><p className="mt-1 text-muted">Try a simpler word, such as audio, subtitles or MP4.</p><Button className="mt-4" onClick={() => { setQ(""); input.current?.focus(); }}>Clear search</Button></div>}
    </div></div>;
}
