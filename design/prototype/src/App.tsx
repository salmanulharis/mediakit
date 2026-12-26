import { FlaskConical, House, Layers, List, Minus, PanelLeft, Settings as Gear, Square, X, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import logoDark from "../../brand/logo-dark.svg";
import logoLight from "../../brand/logo-light.svg";
import { count } from "./lib/format";
import { pickFiles } from "./lib/picker";
import { closeAll, get, go, importAndAdd, isDone, loadExampleQueue, set, setPrefs, startSimulation, toast, useStore } from "./lib/store";
import type { Route } from "./lib/types";
import { cx, Dialogs, IconButton, Popover, Switch, Toasts, Tooltips } from "./ui/kit";
import { SampleList } from "./ui/media";
import { Home } from "./screens/Home";
import { Operation } from "./screens/Operation";
import { Queue } from "./screens/Queue";
import { Settings } from "./screens/Settings";
import { Tools } from "./screens/Tools";

function useMedia(q: string) {
  const [m, setM] = useState(() => matchMedia(q).matches);
  useEffect(() => { const l = matchMedia(q), f = () => setM(l.matches); f(); l.addEventListener("change", f); return () => l.removeEventListener("change", f); }, [q]);
  return m;
}

export function App() {
  const route = useStore((s) => s.route), prefs = useStore((s) => s.prefs);
  const osDark = useMedia("(prefers-color-scheme: dark)"), narrow = useMedia("(max-width: 1023px)");
  const dark = prefs.theme === "dark" || (prefs.theme === "system" && osDark);
  const open = prefs.sidebar === "auto" ? !narrow : prefs.sidebar === "open";
  const toggle = () => setPrefs({ sidebar: open ? "closed" : "open" });
  useEffect(() => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, [dark]);
  useEffect(startSimulation, []);
  useKeys(toggle);
  const over = useDrop();
  return <div className="flex h-full flex-col">
    <TitleBar dark={dark} open={open} toggle={toggle} />
    <div className="flex min-h-0 flex-1"><Sidebar route={route} open={open} />
      <main key={route.name === "op" ? route.op + (route.focus ?? "") : route.name} className="@container relative min-w-0 flex-1 overflow-y-auto rounded-tl-lg border-t border-l border-line bg-canvas">
        {route.name === "home" ? <Home /> : route.name === "tools" ? <Tools /> : route.name === "queue" ? <Queue /> : route.name === "op" ? <Operation op={route.op} focus={route.focus} /> : <Settings />}
      </main></div>
    {over && <div className="pointer-events-none fixed inset-2 z-50 flex items-center justify-center rounded-lg border-2 border-accent bg-tint/90"><p className="text-xl font-semibold text-accent">Drop to open</p></div>}
    <Toasts /><Dialogs /><Tooltips />
  </div>;
}

function TitleBar({ dark, open, toggle }: { dark: boolean; open: boolean; toggle: () => void }) {
  const app = "Available in the desktop app.";
  return <header className="flex h-11 shrink-0 items-center gap-1 pl-4">
    <img src={dark ? logoDark : logoLight} alt="MediaKit" width={114} height={15} draggable={false} />
    <IconButton label={open ? "Hide sidebar" : "Show sidebar"} tip={`${open ? "Hide" : "Show"} sidebar (Ctrl+B)`} aria-expanded={open} className="ml-9" onClick={toggle}><PanelLeft size={16} /></IconButton>
    <div className="ml-auto flex h-full items-center"><Prototype />
      <span className="mx-2 h-4 w-px bg-line-strong" aria-hidden />
      <IconButton label="Minimize" off={app} className="h-11! w-11! rounded-none!"><Minus size={15} /></IconButton>
      <IconButton label="Full screen" className="h-11! w-11! rounded-none!" onClick={() => { const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); p.catch(() => toast("This browser doesn't allow full screen.", "bad")); }}><Square size={12} /></IconButton>
      <IconButton label="Close" off={app} className="h-11! w-11! rounded-none!"><X size={16} /></IconButton></div>
  </header>;
}

/** Everything about the simulation lives here, outside the product design. */
function Prototype() {
  const fail = useStore((s) => s.failNext), fast = useStore((s) => s.fast);
  const item = "flex h-8 w-full items-center rounded-md px-2 text-left hover:bg-hover";
  return <Popover label="Prototype controls" width={300} trigger={(p) => <button type="button" {...p} data-tip="Processing is simulated. No files are changed." className="flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted hover:bg-hover hover:text-fg"><FlaskConical size={14} aria-hidden />Prototype</button>}>
    {(close) => <><p className="px-2 pt-1.5 pb-2 text-xs text-muted">Processing is simulated. No files are changed or sent anywhere.</p>
      <h2 className="px-2 pb-1 font-semibold">Open sample files</h2><SampleList done={close} />
      <div className="my-1 border-t border-line" />
      <button type="button" className={item} onClick={() => { loadExampleQueue(); close(); }}>Load example queue</button>
      <label className={cx(item, "justify-between")}>Make the next job fail<Switch label="Make the next job fail" checked={fail} onChange={(v) => set({ failNext: v })} /></label>
      <label className={cx(item, "justify-between")}>Speed up processing<Switch label="Speed up processing" checked={fast} onChange={(v) => set({ fast: v })} /></label>
      <button type="button" className={item} onClick={() => { closeAll(); set({ jobs: [], drafts: {}, failNext: false }); go({ name: "home" }); close(); }}>Start over</button>
      <button type="button" className={item} onClick={() => { set({ shortcuts: true }); close(); }}>Keyboard shortcuts</button></>}
  </Popover>;
}

function Sidebar({ route, open }: { route: Route; open: boolean }) {
  const jobs = useStore((s) => s.jobs), files = useStore((s) => s.files.length);
  const live = jobs.filter((j) => !isDone(j)), pct = live.length ? jobs.find((j) => j.status === "processing")?.progress ?? 0 : 0;
  const Item = ({ to, icon: I, label, note, on }: { to: Route; icon: LucideIcon; label: string; note?: string; on: boolean }) => <button type="button" aria-label={note ? `${label}, ${note}` : label} aria-current={on ? "page" : undefined} data-tip={open ? undefined : label} onClick={() => go(to)}
    className={cx("relative flex h-9 w-full items-center gap-3 rounded-md px-2.5 transition-colors", on ? "bg-tint font-semibold text-accent" : "text-muted hover:bg-hover hover:text-fg", !open && "justify-center px-0!")}>
    <I size={18} strokeWidth={1.75} aria-hidden className="shrink-0" />{open && <span>{label}</span>}{note && (open ? <span className="ml-auto text-xs font-normal tabular-nums">{note}</span> : label === "Queue" && <span className="absolute top-1.5 right-2 size-2 rounded-full bg-accent" />)}</button>;
  return <nav aria-label="Main" className={cx("flex shrink-0 flex-col px-2 pt-1 pb-2 transition-[width] duration-150", open ? "w-52" : "w-14")}>
    <div className="space-y-0.5"><Item to={{ name: "home" }} icon={House} label="Home" on={route.name === "home"} note={files && route.name !== "home" ? count(files, "file") : undefined} /><Item to={{ name: "tools" }} icon={Layers} label="Tools" on={route.name === "tools" || route.name === "op"} /><Item to={{ name: "queue" }} icon={List} label="Queue" on={route.name === "queue"} note={live.length ? count(live.length, "job") : undefined} /></div>
    {live.length > 0 && <div className="mx-2.5 mt-1 h-0.5 overflow-hidden rounded-full bg-pressed" aria-hidden><div className="h-full bg-accent transition-[width] duration-200 ease-linear" style={{ width: `${pct * 100}%` }} /></div>}
    <div className="mt-auto border-t border-line pt-2"><Item to={{ name: "settings" }} icon={Gear} label="Settings" on={route.name === "settings"} /></div>
  </nav>;
}

function useKeys(toggle: () => void) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const typing = (e.target as Element).matches?.("input:not([type=radio]):not([type=checkbox])"), k = e.key.toLowerCase(), s = get();
      const hit = (fn: () => void) => { e.preventDefault(); fn(); };
      if (e.ctrlKey && !e.altKey && !e.shiftKey) {
        if (k === "o") hit(() => pickFiles()); else if (k === "k") hit(() => { go({ name: "tools" }); dispatchEvent(new Event("mk-search")); });
        else if (k === ",") hit(() => go({ name: "settings" })); else if (k === "b") hit(toggle);
        else if (k === "enter") hit(() => document.querySelector<HTMLButtonElement>("[data-main]")?.click());
      } else if (e.altKey && !e.ctrlKey && "123".includes(k)) hit(() => go({ name: (["home", "tools", "queue"] as const)[+k - 1]! }));
      else if (k === "?" && !typing) hit(() => set({ shortcuts: true }));
      else if (k === "escape" && s.route.name === "op") hit(() => go({ name: s.files.length ? "home" : "tools" }));
    };
    addEventListener("keydown", f); return () => removeEventListener("keydown", f);
  }, [toggle]);
}

function useDrop() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const files = (e: DragEvent) => e.dataTransfer?.types.includes("Files");
    const enter = (e: DragEvent) => { if (files(e)) { depth++; setOver(true); } }, leave = (e: DragEvent) => { if (files(e) && --depth <= 0) { depth = 0; setOver(false); } };
    const move = (e: DragEvent) => { if (files(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = "copy"; } };
    const drop = (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); depth = 0; setOver(false); const list = e.dataTransfer!.files; if (list.length) void importAndAdd(list); };
    addEventListener("dragenter", enter); addEventListener("dragleave", leave); addEventListener("dragover", move); addEventListener("drop", drop);
    return () => { removeEventListener("dragenter", enter); removeEventListener("dragleave", leave); removeEventListener("dragover", move); removeEventListener("drop", drop); };
  }, []);
  return over;
}
