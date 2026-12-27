import { CornerDownLeft, Search, Star, WandSparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { PAGES, presetHit, search, toolHit, type Aim, type Hit } from "../lib/intent";
import { PAGE_ICON, tool, TOOLS } from "../lib/ops";
import { favourite, get, go, openOp, remember, set, usePresets, useStore } from "../lib/store";
import { cx, IconButton, Kbd, Mark } from "./kit";
import { newStep } from "../screens/Filters";

/** Opens the right place with everything filled in. It never starts a job. */
export function follow(aim: Aim) {
  switch (aim.kind) {
    case "tool": { const t = tool(aim.tool); return t.op ? openOp(t.op, t.focus) : go({ name: "home" }); }
    case "preset": return go({ name: "run", preset: aim.id });
    case "page": return go({ name: aim.page });
    case "video": return openOp("video", aim.focus, { op: "video", fill: aim.recipe });
    case "audio": return openOp("audio", aim.focus, { op: "audio", gain: aim.gain, steps: aim.steps?.map((s) => newStep(s.id, s.values)) });
    case "sound": return openOp(aim.op, undefined, { op: "sound", track: aim.track, lang: aim.lang, audio: aim.audio });
  }
}
export default function Palette() {
  const files = useStore((s) => s.files), prefs = useStore((s) => s.settings), presets = usePresets(), [q, setQ] = useState(""), [at, setAt] = useState(0), ref = useRef<HTMLDialogElement>(null), list = useRef<HTMLDivElement>(null);
  const close = () => ref.current?.close();
  useEffect(() => { ref.current?.showModal(); }, []);
  const groups = useMemo((): [string, Hit[]][] => {
    if (q.trim()) { const all = search(q, files, presets ?? []), plain = all.filter((h) => !h.id.includes(":")); return [["Suggested", plain], ["Tools", all.filter((h) => h.id.startsWith("tool:"))], ["Presets and workflows", all.filter((h) => h.id.startsWith("preset:"))], ["Pages", all.filter((h) => h.id.startsWith("page:"))]]; }
    const find = (id: string): Hit[] => { const [k, v] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)]; if (k === "tool") { const t = TOOLS.find((t) => t.id === v); return t ? [toolHit(t)] : []; } if (k === "preset") { const p = presets?.find((p) => p.id === v); return p ? [presetHit(p)] : []; } const g = PAGES.find((x) => x[0] === v); return g ? [{ id, title: g[1], text: g[2], aim: { kind: "page", page: g[0] }, score: 0 }] : []; };
    const stars = prefs.favourites.flatMap(find), recent = prefs.recent.filter((x) => !prefs.favourites.includes(x)).flatMap(find), seen = [...prefs.favourites, ...prefs.recent];
    return [["Favourites", stars], ["Recent", recent], ["Tools", stars.length + recent.length > 6 ? [] : TOOLS.filter((t) => ["compress", "extract", "cut", "filters", "enhance", "convertvideo"].includes(t.id) && !seen.includes(`tool:${t.id}`)).map((t) => toolHit(t))], ["Pages", ["page:presets", "page:run", "page:queue"].flatMap(find)]];
  }, [q, files, presets, prefs.favourites, prefs.recent]);
  const flat = groups.flatMap((g) => g[1]), i = Math.min(at, flat.length - 1);
  useEffect(() => { list.current?.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" }); }, [i]);
  const open = (h?: Hit) => { if (!h) return; close(); if (h.id.includes(":") && !h.id.startsWith("page:home")) remember(h.id); follow(h.aim); };
  let n = -1;
  return <dialog ref={ref} aria-label="Search" onClose={() => set({ palette: false })} onClick={(e) => e.target === ref.current && close()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "ArrowDown") setAt((i + 1) % Math.max(1, flat.length)); else if (e.key === "ArrowUp") setAt((i - 1 + flat.length) % Math.max(1, flat.length)); else if (e.key === "Enter" && (e.target as Element).matches("input")) open(flat[i]); else if (e.ctrlKey && e.key.toLowerCase() === "k") close(); else return; e.preventDefault(); }}
    className="pop mx-auto mt-[12vh] w-[600px] max-w-[calc(100vw-32px)] overflow-hidden rounded-lg border border-line bg-raised p-0 text-fg shadow-pop">
    <div className="flex items-center gap-3 border-b border-line px-4"><Search size={17} className="shrink-0 text-faint" aria-hidden /><input autoFocus role="combobox" aria-expanded aria-controls="palette-list" aria-activedescendant={flat[i] ? `palette-${i}` : undefined} aria-label="Search tools, presets or describe a task" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} placeholder="Say what you need, such as “compress to 25 MB”" className="h-12 min-w-0 flex-1 bg-transparent text-base placeholder:text-faint outline-none!" /><Kbd>Esc</Kbd></div>
    <div ref={list} id="palette-list" role="listbox" aria-label="Results" className="max-h-[min(440px,60vh)] overflow-y-auto p-2">{groups.map(([name, hits]) => hits.length ? <div key={name} role="group" aria-label={name}><p className="px-2.5 pt-2 pb-1 text-xs font-semibold text-faint">{name}</p>{hits.map((h) => { n++; const k = n, I = h.aim.kind === "tool" ? tool(h.aim.tool).icon : h.aim.kind === "preset" ? PAGE_ICON.presets : h.aim.kind === "page" ? PAGE_ICON[h.aim.page] : WandSparkles, star = prefs.favourites.includes(h.id); return <div key={h.id} id={`palette-${k}`} data-i={k} role="option" aria-selected={k === i} onPointerMove={() => setAt(k)} onClick={() => open(h)} className={cx("group flex items-center gap-3 rounded-md px-2.5 py-1.5", k === i && "bg-hover")}><I size={17} strokeWidth={1.7} className={cx("shrink-0", k === i ? "text-accent" : "text-muted")} aria-hidden /><span className="min-w-0 flex-1"><span className="block truncate font-semibold"><Mark text={h.title} q={q} /></span><span className="block truncate text-xs text-muted">{h.text}</span></span>
      {(h.id.startsWith("tool:") || h.id.startsWith("preset:")) && <IconButton label={star ? `Remove ${h.title} from favourites` : `Add ${h.title} to favourites`} className={cx("size-7!", star ? "text-accent!" : k !== i && "invisible")} onClick={(e) => { e.stopPropagation(); favourite(h.id); }}><Star size={14} fill={star ? "currentColor" : "none"} /></IconButton>}{k === i && <CornerDownLeft size={14} className="shrink-0 text-faint" aria-hidden />}</div>; })}</div> : null)}
      {!flat.length && <p className="px-3 py-8 text-center text-muted">Nothing matches “{q}”. Try a simpler word, such as audio or MP4.</p>}</div>
    <p className="border-t border-line px-4 py-2 text-xs text-faint">{get().files.length ? "Opens the tool with your open files. Nothing starts until you confirm it there." : "Opens the tool. Nothing starts until you confirm it there."}</p></dialog>;
}
