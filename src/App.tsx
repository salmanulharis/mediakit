import { getCurrentWindow } from "@tauri-apps/api/window";
import { Bookmark, Copy, House, Layers, List, Minus, PanelLeft, Settings as Gear, Square, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import logoDark from "./assets/logo-dark.svg";
import logoLight from "./assets/logo-light.svg";
import { api } from "./lib/api";
import { count } from "./lib/format";
import { checkEngine, connect, get, go, isDone, isRunning, pickFiles, set, setSettings, useStore } from "./lib/store";
import type { Route } from "./lib/types";
import { Button, cx, Dialogs, IconButton, Toasts, Tooltips } from "./ui/kit";
import { Home } from "./screens/Home";
import { Operation } from "./screens/Operation";
import { Queue } from "./screens/Queue";
import { Settings } from "./screens/Settings";
import { Tools } from "./screens/Tools";

// Loaded when first opened, so starting stays quick.
const Presets = lazy(() => import("./screens/Presets")), Run = lazy(() => import("./screens/Run")), Engine = lazy(() => import("./screens/Engine")), Palette = lazy(() => import("./ui/palette"));

const win = getCurrentWindow();
function useMedia(q: string) {
  const [m, setM] = useState(() => matchMedia(q).matches);
  useEffect(() => { const l = matchMedia(q), f = () => setM(l.matches); f(); l.addEventListener("change", f); return () => l.removeEventListener("change", f); }, [q]);
  return m;
}

export function App() {
  const route = useStore((s) => s.route), prefs = useStore((s) => s.settings), over = useStore((s) => s.dropping), palette = useStore((s) => s.palette), ready = useStore((s) => s.ready);
  const osDark = useMedia("(prefers-color-scheme: dark)"), narrow = useMedia("(max-width: 1023px)");
  const dark = prefs.theme === "dark" || (prefs.theme === "system" && osDark);
  const open = prefs.sidebar === "auto" ? !narrow : prefs.sidebar === "open";
  const toggle = () => setSettings({ sidebar: open ? "closed" : "open" });
  useEffect(() => { void connect(); }, []);
  useEffect(() => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, [dark]);
  // Native dialogs and the window frame follow the same choice.
  useEffect(() => { if (ready) void win.setTheme(prefs.theme === "system" ? null : prefs.theme).catch(() => {}); }, [prefs.theme, ready]);
  useKeys(toggle);
  return <div className="flex h-full flex-col">
    <TitleBar dark={dark} open={open} toggle={toggle} />
    <div className="flex min-h-0 flex-1"><Sidebar route={route} open={open} />
      <main key={route.name === "op" ? route.op + (route.op === "container" ? (route.focus ?? "") : "") : route.name} className="@container relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-tl-lg border-t border-l border-line bg-canvas">
        <EngineNotice />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Suspense>{route.name === "home" ? <Home /> : route.name === "tools" ? <Tools /> : route.name === "queue" ? <Queue /> : route.name === "op" ? <Operation op={route.op} focus={route.focus} /> : route.name === "presets" ? <Presets /> : route.name === "run" ? <Run preset={route.preset} /> : route.name === "engine" ? <Engine /> : <Settings />}</Suspense>
        </div>
      </main></div>
    {over && <div className="pointer-events-none fixed inset-2 z-50 flex items-center justify-center rounded-lg border-2 border-accent bg-tint/90"><p className="text-xl font-semibold text-accent">Drop to open</p></div>}
    {palette && <Suspense><Palette /></Suspense>}<Toasts /><Dialogs /><Tooltips />
  </div>;
}

function EngineNotice() {
  const e = useStore((s) => s.engineError), busy = useStore((s) => s.engineBusy), route = useStore((s) => s.route);
  if (!e || route.name === "settings") return null;
  return <div role="alert" className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line bg-warn-tint px-6 py-2.5"><TriangleAlert size={17} className="shrink-0 text-warn" aria-hidden /><p className="min-w-0 flex-1">{e.message}</p>
    <Button kind="quiet" onClick={() => go({ name: "settings" })}>Open settings</Button><Button off={busy && "Checking now."} onClick={() => void checkEngine(() => api.engine(true))}>Check again</Button></div>;
}

function TitleBar({ dark, open, toggle }: { dark: boolean; open: boolean; toggle: () => void }) {
  const [max, setMax] = useState(false);
  useEffect(() => {
    const f = () => void win.isMaximized().then(setMax);
    f(); const off = win.onResized(f);
    return () => void off.then((x) => x());
  }, []);
  const b = "h-11! w-11! rounded-none!";
  return <header data-tauri-drag-region className="flex h-11 shrink-0 items-center gap-1 pl-4">
    <img src={dark ? logoDark : logoLight} alt="MediaKit" width={114} height={15} draggable={false} className="pointer-events-none" />
    <IconButton label={open ? "Hide sidebar" : "Show sidebar"} tip={`${open ? "Hide" : "Show"} sidebar (Ctrl+B)`} aria-expanded={open} className="ml-9" onClick={toggle}><PanelLeft size={16} /></IconButton>
    <div className="ml-auto flex h-full items-center">
      <IconButton label="Minimize" className={b} onClick={() => void win.minimize()}><Minus size={15} /></IconButton>
      <IconButton label={max ? "Restore" : "Maximize"} className={b} onClick={() => void win.toggleMaximize()}>{max ? <Copy size={13} className="-scale-x-100" /> : <Square size={12} />}</IconButton>
      <IconButton label="Close" className={cx(b, "hover:bg-[#c42b1c]! hover:text-white!")} onClick={() => void win.close()}><X size={16} /></IconButton></div>
  </header>;
}

function Sidebar({ route, open }: { route: Route; open: boolean }) {
  const jobs = useStore((s) => s.jobs), files = useStore((s) => s.files.length);
  const live = jobs.filter((j) => !isDone(j)), pct = jobs.find(isRunning)?.progress ?? 0;
  const Item = ({ to, icon: I, label, note, on }: { to: Route; icon: LucideIcon; label: string; note?: string; on: boolean }) => <button type="button" aria-label={note ? `${label}, ${note}` : label} aria-current={on ? "page" : undefined} data-tip={open ? undefined : label} onClick={() => go(to)}
    className={cx("relative flex h-9 w-full items-center gap-3 rounded-md px-2.5 transition-colors", on ? "bg-tint font-semibold text-accent" : "text-muted hover:bg-hover hover:text-fg", !open && "justify-center px-0!")}>
    <I size={18} strokeWidth={1.75} aria-hidden className="shrink-0" />{open && <span>{label}</span>}{note && (open ? <span className="ml-auto text-xs font-normal tabular-nums">{note}</span> : label === "Queue" && <span className="absolute top-1.5 right-2 size-2 rounded-full bg-accent" />)}</button>;
  return <nav aria-label="Main" className={cx("flex shrink-0 flex-col px-2 pt-1 pb-2 transition-[width] duration-150", open ? "w-52" : "w-14")}>
    <div className="space-y-0.5"><Item to={{ name: "home" }} icon={House} label="Home" on={route.name === "home"} note={files && route.name !== "home" ? count(files, "file") : undefined} /><Item to={{ name: "tools" }} icon={Layers} label="Tools" on={route.name === "tools" || route.name === "op"} /><Item to={{ name: "presets" }} icon={Bookmark} label="Presets" on={route.name === "presets" || route.name === "run"} /><Item to={{ name: "queue" }} icon={List} label="Queue" on={route.name === "queue"} note={live.length ? count(live.length, "job") : undefined} /></div>
    {live.length > 0 && <div className="mx-2.5 mt-1 h-0.5 overflow-hidden rounded-full bg-pressed" aria-hidden><div className="h-full bg-accent transition-[width] duration-200 ease-linear" style={{ width: `${pct * 100}%` }} /></div>}
    <div className="mt-auto border-t border-line pt-2"><Item to={{ name: "settings" }} icon={Gear} label="Settings" on={route.name === "settings" || route.name === "engine"} /></div>
  </nav>;
}

function useKeys(toggle: () => void) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      // A desktop window has no use for the browser's reload, print and find.
      if (k === "f5" || k === "f7" || (e.ctrlKey && "rpfgjhu".includes(k))) { e.preventDefault(); return; }
      if (document.querySelector("dialog[open]")) return;
      const typing = (e.target as Element).matches?.("textarea, input:not([type=radio]):not([type=checkbox]):not([type=range])"), s = get();
      const hit = (fn: () => void) => { e.preventDefault(); fn(); };
      if (e.ctrlKey && !e.altKey && !e.shiftKey) {
        if (k === "o") hit(() => void pickFiles()); else if (k === "k") hit(() => set({ palette: true }));
        else if (k === ",") hit(() => go({ name: "settings" })); else if (k === "b") hit(toggle);
        else if (k === "enter") hit(() => document.querySelector<HTMLButtonElement>("[data-main]")?.click());
      } else if (e.altKey && !e.ctrlKey && "1234".includes(k)) hit(() => go({ name: (["home", "tools", "presets", "queue"] as const)[+k - 1]! }));
      else if (k === "?" && !typing) hit(() => set({ shortcuts: true }));
      else if (k === "escape" && s.route.name === "engine") hit(() => go({ name: "settings" }));
      else if (k === "escape" && s.route.name === "run") hit(() => go({ name: "presets" }));
      else if (k === "escape" && s.route.name === "op") hit(() => go({ name: s.files.length ? "home" : "tools" }));
    };
    const menu = (e: Event) => { if (!(e.target as Element).closest("input, textarea, .selectable")) e.preventDefault(); };
    addEventListener("keydown", f); addEventListener("contextmenu", menu);
    return () => { removeEventListener("keydown", f); removeEventListener("contextmenu", menu); };
  }, [toggle]);
}
