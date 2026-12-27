import { ChevronLeft, ChevronRight, LoaderCircle, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { api } from "../lib/api";
import { clock as showClock, of } from "../lib/format";
import type { Edit, MediaFile, Rect, Segment } from "../lib/types";
import { cx, IconButton } from "./kit";

/** The playhead changes many times a second, so only the parts that show it listen. */
export class Clock {
  t = 0;
  private subs = new Set<() => void>();
  set(t: number) { this.t = t; this.subs.forEach((f) => f()); }
  on = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
}
export const useClock = (c: Clock) => useSyncExternalStore(c.on, () => c.t);

/** Sound the window can decode. Anything else would play silently without an error. */
const HEARD = /^(aac|mp3|opus|vorbis|flac|pcm_[su](8|16|24).*)$/;
const CHUNK = 10;
/** The volume chosen last, shared by every preview. */
export const sharedVolume = { volume: 1, silent: false };

export type Player = ReturnType<typeof usePlayer>;
/** What the transport and timelines need. Sound previews offer the same. */
export type Deck = Pick<Player, "clock" | "length" | "fps" | "playing" | "busy" | "mark" | "seek" | "play" | "pause" | "step" | "vol" | "setVol">;
/** Plays the file itself when the window can. Otherwise shows single frames, and makes short clips only while playing. */
export function usePlayer(file: MediaFile, speed: number) {
  const video = useRef<HTMLVideoElement>(null), clock = useMemo(() => new Clock(), []), length = file.duration ?? 0, stream = of(file, "video")[0]!, fps = stream.fps ?? 30;
  const [mode, setMode] = useState<"loading" | "direct" | "proxy">("loading"), [playing, setPlaying] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const [still, setStill] = useState<string>(), [mark, setMark] = useState(0), [vol, setVol] = useState(() => ({ ...sharedVolume })), [src, setSrc] = useState<string>();
  const live = useRef({ base: 0, chunk: -1, want: 0, seq: 0, timer: 0, stopAt: Infinity, alive: true, playing: false }).current;
  const chunks = useRef(new Map<number, Promise<string>>()).current;

  const proxy = () => { setMode("proxy"); setSrc(undefined); live.playing = false; setPlaying(false); void frame(clock.t); };
  useEffect(() => {
    live.alive = true;
    const sound = of(file, "audio")[0];
    if (sound && !HEARD.test(sound.codec)) proxy();
    else api.previewOpen(file.path).then((u) => { if (live.alive) setSrc(u); }, proxy);
    return () => { live.alive = false; clearTimeout(live.timer); video.current?.removeAttribute("src"); video.current?.load(); void api.previewClose(); };
  }, [file.path]);
  useEffect(() => { const v = video.current; if (v) { v.playbackRate = Math.min(16, Math.max(0.0625, speed)); v.defaultPlaybackRate = v.playbackRate; } }, [speed, src, mode]);
  useEffect(() => { const v = video.current; if (v) { v.volume = vol.volume; v.muted = vol.silent; } Object.assign(sharedVolume, vol); }, [vol, src, mode]);
  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const tick = () => {
      const v = video.current;
      if (v && !v.seeking && v.readyState > 1 && !v.paused) { clock.set(Math.min(length, live.base + v.currentTime)); if (clock.t >= live.stopAt) { pause(); seek(live.stopAt); } }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing]);

  /** Waits a moment while dragging, then asks for the newest position only. */
  function frame(t: number) {
    const n = ++live.seq;
    clearTimeout(live.timer);
    live.timer = window.setTimeout(() => {
      setBusy(true);
      api.previewFrame(file.path, t).then((u) => { if (live.alive && n === live.seq) { setStill(u); setError(undefined); } }, (e) => { if (live.alive && n === live.seq && e?.message !== "Cancelled") setError(e?.message); }).finally(() => { if (live.alive && n === live.seq) setBusy(false); });
    }, 70);
  }
  const chunk = (n: number) => {
    let p = chunks.get(n);
    if (!p) { p = api.previewChunk(file.path, n); chunks.set(n, p); p.catch(() => chunks.delete(n)); if (chunks.size > 20) chunks.delete(chunks.keys().next().value!); }
    return p;
  };
  async function playChunk(t: number) {
    const n = Math.floor(t / CHUNK), v = video.current!, turn = ++live.want;
    setBusy(true);
    try {
      const u = await chunk(n);
      if (!live.alive || turn !== live.want) return;
      if (live.chunk !== n || v.getAttribute("src") !== u) { v.src = u; live.chunk = n; }
      live.base = n * CHUNK;
      v.currentTime = t - live.base;
      await v.play();
      setStill(undefined);
      if ((n + 1) * CHUNK < length) void chunk(n + 1).catch(() => {});
    } catch (e) {
      if (live.alive && turn === live.want && (e as { message?: string }).message !== "Cancelled") { live.playing = false; setPlaying(false); setError("This part can't be played here. Editing and exporting still work."); }
    } finally { if (live.alive && turn === live.want) setBusy(false); }
  }
  function seek(t: number) {
    t = Math.min(Math.max(0, t), Math.max(0, length - 0.5 / fps));
    clock.set(t); setMark(t);
    if (mode === "direct") { if (video.current) video.current.currentTime = t; }
    else if (live.playing) void playChunk(t); else frame(t);
  }
  /** Stops by itself at `until`, so a selected part can be checked. */
  function play(until = Infinity) {
    if (mode === "loading") return;
    if (clock.t >= length - 1 / fps) seek(0);
    live.stopAt = until; live.playing = true; setPlaying(true);
    if (mode === "direct") void video.current?.play().catch(proxy); else void playChunk(clock.t);
  }
  function pause() {
    live.playing = false; live.want++; setPlaying(false); setBusy(false); video.current?.pause(); setMark(clock.t);
    if (mode === "proxy") frame(clock.t);
  }
  const step = (n: number) => { if (playing) pause(); seek((Math.round(clock.t * fps) + n) / fps); };

  const media = <>
    <video ref={video} src={mode === "proxy" ? undefined : src} preload="auto" playsInline disablePictureInPicture className="absolute inset-0 h-full w-full" style={{ objectFit: "fill" }}
      onLoadedMetadata={(e) => {
        if (mode === "proxy") return;
        // No picture, or a turn the window ignored: frames from FFmpeg are right where this isn't.
        const v = e.currentTarget, upright = (stream.viewWidth ?? 1) >= (stream.viewHeight ?? 1);
        if (!v.videoWidth || (v.videoWidth !== v.videoHeight && v.videoWidth > v.videoHeight !== upright && stream.viewWidth !== stream.viewHeight)) proxy(); else { setMode("direct"); v.currentTime = clock.t; }
      }}
      onError={() => { if (mode !== "proxy" && src) proxy(); }}
      onEnded={() => { const n = (live.chunk + 1) * CHUNK; if (mode === "proxy" && n < length - 0.1) void playChunk(n); else pause(); }} />
    {mode === "proxy" && still && <img src={still} alt="" draggable={false} className={cx("absolute inset-0 h-full w-full", playing && "hidden")} />}</>;
  return { clock, length, fps, mode, playing, busy: busy || mode === "loading", error, mark, seek, play, pause, step, media, vol, setVol, width: stream.viewWidth ?? 16, height: stream.viewHeight ?? 9 };
}

/* Stage ------------------------------------------------------------------ */
export function useBox() {
  const ref = useRef<HTMLDivElement>(null), [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current!, f = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    const o = new ResizeObserver(f);
    o.observe(el); f();
    return () => o.disconnect();
  }, []);
  return [ref, box] as const;
}
export const fit = (w: number, h: number, box: { w: number; h: number }) => { const k = Math.min(box.w / w, box.h / h); return { w: w * k, h: h * k }; };

/** Shows the edited picture. While cropping, the whole picture with the crop on top. */
export function Stage({ player: p, edit, crop, children }: { player: Player; edit: Edit; crop?: { ratio: number | null; onChange: (r: Rect) => void }; children?: ReactNode }) {
  const [ref, box] = useBox(), W = p.width, H = p.height;
  let view: ReactNode = null;
  if (box.w) {
    // One structure for both views, so the video element keeps playing when the crop opens.
    const e = crop ? { crop: null, rotate: 0, flipH: false, flipV: false, resize: null } : edit, c = e.crop ?? { x: 0, y: 0, w: W, h: H }, side = e.rotate % 180 !== 0, [tw, th] = side ? [c.h, c.w] : [c.w, c.h], r = e.resize;
    const area = crop ? { w: box.w - 24, h: box.h - 24 } : box, framed = r?.kind === "box" && r.width > 0 && r.height > 0 && r.mode !== "fit", out = framed ? fit(r.width, r.height, area) : fit(tw, th, area);
    const k = !framed ? out.w / tw : r.mode === "fill" ? Math.max(out.w / tw, out.h / th) : Math.min(out.w / tw, out.h / th);
    const [cw, ch] = framed && r.mode === "stretch" ? [out.w, out.h] : [tw * k, th * k], [iw, ih] = side ? [ch, cw] : [cw, ch];
    view = <div className="relative bg-black" style={{ width: out.w, height: out.h }}><div className="absolute inset-0 overflow-hidden">
      <div className="absolute top-1/2 left-1/2 overflow-hidden" style={{ width: iw, height: ih, transform: `translate(-50%, -50%) scale(${e.flipH ? -1 : 1}, ${e.flipV ? -1 : 1}) rotate(${e.rotate}deg)` }}>
        <div className="absolute" style={{ width: `${(W / c.w) * 100}%`, height: `${(H / c.h) * 100}%`, left: `${(-c.x / c.w) * 100}%`, top: `${(-c.y / c.h) * 100}%` }}>{p.media}</div></div></div>
      {crop && <CropBox W={W} H={H} scale={out.w / W} rect={edit.crop ?? { x: 0, y: 0, w: W, h: H }} {...crop} />}</div>;
  }
  return <div ref={ref} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg bg-[#0c0c0f]" onDoubleClick={() => !crop && (p.playing ? p.pause() : p.play())}>{view}
    {p.busy && <LoaderCircle size={26} className="absolute animate-spin text-white/80" aria-label="Loading preview" />}
    {p.error && !p.busy && <p className="absolute bottom-3 rounded-md bg-black/75 px-3 py-1.5 text-xs text-white">{p.error}</p>}{children}</div>;
}

const EDGES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]] as const;
const CURSOR: Record<string, string> = { "-1-1": "nwse-resize", "11": "nwse-resize", "1-1": "nesw-resize", "-11": "nesw-resize", "0-1": "ns-resize", "01": "ns-resize", "10": "ew-resize", "-10": "ew-resize" };
const snap = (n: number) => Math.round(n / 2) * 2;
/** Moves one edge or corner. With a ratio, the opposite corner stays where it is. */
export function resizeRect(r: Rect, ex: number, ey: number, dx: number, dy: number, W: number, H: number, ratio: number | null): Rect {
  const MIN = 32, right = r.x + r.w, bottom = r.y + r.h;
  let w = ex ? r.w + ex * dx : r.w, h = ey ? r.h + ey * dy : r.h;
  const maxW = ex < 0 ? right : ex > 0 ? W - r.x : W, maxH = ey < 0 ? bottom : ey > 0 ? H - r.y : H;
  if (ratio) {
    if (!ey || (ex && Math.abs(dx) * r.h >= Math.abs(dy) * r.w)) h = w / ratio; else w = h * ratio;
    const k = Math.min(1, maxW / w, maxH / h), g = Math.max(1, MIN / (w * k), MIN / (h * k));
    w *= k * g; h *= k * g;
  }
  w = Math.min(maxW, Math.max(MIN, w)); h = Math.min(maxH, Math.max(MIN, h));
  const x = ex < 0 ? right - w : ex > 0 ? r.x : Math.min(W - w, Math.max(0, r.x + (r.w - w) / 2)), y = ey < 0 ? bottom - h : ey > 0 ? r.y : Math.min(H - h, Math.max(0, r.y + (r.h - h) / 2));
  return tidyRect({ x, y, w, h }, W, H);
}
export function tidyRect(r: Rect, W: number, H: number): Rect {
  const w = Math.min(W & ~1, Math.max(16, snap(r.w))), h = Math.min(H & ~1, Math.max(16, snap(r.h)));
  return { w, h, x: Math.min(W - w, Math.max(0, snap(r.x))) & ~1, y: Math.min(H - h, Math.max(0, snap(r.y))) & ~1 };
}
function CropBox({ W, H, scale, rect: r, ratio, onChange }: { W: number; H: number; scale: number; rect: Rect; ratio: number | null; onChange: (r: Rect) => void }) {
  const drag = (ex: number, ey: number) => (e: React.PointerEvent) => {
    if (e.button) return;
    e.preventDefault(); e.stopPropagation();
    const el = e.currentTarget as HTMLElement, x0 = e.clientX, y0 = e.clientY;
    el.setPointerCapture(e.pointerId); el.focus({ preventScroll: true });
    const move = (m: PointerEvent) => { const dx = (m.clientX - x0) / scale, dy = (m.clientY - y0) / scale; onChange(ex || ey ? resizeRect(r, ex, ey, dx, dy, W, H, ratio) : tidyRect({ ...r, x: r.x + dx, y: r.y + dy }, W, H)); };
    const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  };
  const keys = (ex: number, ey: number) => (e: React.KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const n = e.shiftKey ? 20 : 2, dx = d[0]! * n, dy = d[1]! * n;
    onChange(ex || ey ? resizeRect(r, ex, ey, dx, dy, W, H, ratio) : tidyRect({ ...r, x: r.x + dx, y: r.y + dy }, W, H));
  };
  const name = (x: number, y: number) => [y < 0 ? "top" : y > 0 ? "bottom" : "", x < 0 ? "left" : x > 0 ? "right" : ""].filter(Boolean).join(" ");
  return <div className="absolute inset-0 touch-none overflow-visible">
    <div className="absolute inset-0 overflow-hidden"><div className="absolute" style={{ left: r.x * scale, top: r.y * scale, width: r.w * scale, height: r.h * scale, boxShadow: "0 0 0 9999px rgb(0 0 0 / .62)" }} /></div>
    <div tabIndex={0} role="group" aria-label={`Crop area, ${r.w} by ${r.h}. Arrow keys move it.`} onPointerDown={drag(0, 0)} onKeyDown={keys(0, 0)} className="absolute cursor-move border border-white outline-white!" style={{ left: r.x * scale, top: r.y * scale, width: r.w * scale, height: r.h * scale }}>
      <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3 opacity-40" aria-hidden>{Array.from({ length: 9 }, (_, i) => <i key={i} className={cx("border-white", i % 3 < 2 && "border-r", i < 6 && "border-b")} />)}</div>
      {EDGES.map(([x, y]) => <button key={`${x}${y}`} type="button" aria-label={`Move ${name(x, y)} of the crop`} onPointerDown={drag(x, y)} onKeyDown={keys(x, y)} className="absolute flex size-6 -translate-1/2 items-center justify-center outline-offset-0!" style={{ left: `${(x + 1) * 50}%`, top: `${(y + 1) * 50}%`, cursor: CURSOR[`${x}${y}`] }}><i className={cx("bg-white shadow-[0_0_0_1px_rgb(0_0_0/.45)]", x && y ? "size-2.5" : x ? "h-5 w-1.5" : "h-1.5 w-5")} /></button>)}
    </div></div>;
}

/* Transport and timeline ------------------------------------------------- */
const Now = ({ player: p }: { player: Deck }) => <span className="w-24 tabular-nums" aria-hidden>{showClock(useClock(p.clock), 2)}</span>;
export function Transport({ player: p, until, frames = true, children }: { player: Deck; until?: () => number; frames?: boolean; children?: ReactNode }) {
  const unit = frames ? "frame" : "moment";
  return <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-1">
    <IconButton label={p.playing ? "Pause" : "Play"} tip={`${p.playing ? "Pause" : "Play"} (Space)`} className="text-fg!" onClick={() => (p.playing ? p.pause() : p.play(until?.()))}>{p.playing ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} />}</IconButton>
    <IconButton label={`Previous ${unit}`} tip={`${frames ? "Previous frame" : "Back 10 ms"} (←)`} onClick={() => p.step(-1)}><ChevronLeft size={18} /></IconButton>
    <IconButton label={`Next ${unit}`} tip={`${frames ? "Next frame" : "Forward 10 ms"} (→)`} onClick={() => p.step(1)}><ChevronRight size={18} /></IconButton>
    <Now player={p} /><span className="hidden whitespace-nowrap text-faint tabular-nums @min-[440px]:inline">of {showClock(p.length, 2)}</span>
    <div className="ml-auto flex items-center gap-1">{children}
      <IconButton label={p.vol.silent ? "Unmute" : "Mute"} onClick={() => p.setVol({ ...p.vol, silent: !p.vol.silent })}>{p.vol.silent || !p.vol.volume ? <VolumeX size={17} /> : <Volume2 size={17} />}</IconButton>
      <input type="range" aria-label="Volume" min={0} max={1} step={0.05} value={p.vol.silent ? 0 : p.vol.volume} onChange={(e) => p.setVol({ volume: +e.target.value, silent: false })} className="hidden w-20 accent-(--accent) @min-[500px]:block" /></div></div>;
}

export function Timeline({ player: p, strip, segments, active, onSelect, onChange }: { player: Player; strip?: string; segments: Segment[]; active: number; onSelect?: (i: number) => void; onChange?: (s: Segment) => void }) {
  const ref = useRef<HTMLDivElement>(null), at = (x: number) => { const r = ref.current!.getBoundingClientRect(); return Math.min(1, Math.max(0, (x - r.left) / r.width)) * p.length; };
  const pct = (t: number) => `${(p.length ? t / p.length : 0) * 100}%`, cur = segments[active], least = 1 / p.fps;
  const follow = (e: React.PointerEvent, f: (t: number) => void) => {
    if (e.button) return;
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement, move = (m: PointerEvent) => f(at(m.clientX));
    el.setPointerCapture(e.pointerId);
    const up = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    f(at(e.clientX));
  };
  const put = (side: "start" | "end", t: number) => { if (!cur || !onChange) return; const s = side === "start" ? { ...cur, start: Math.min(t, cur.end - least) } : { ...cur, end: Math.max(t, cur.start + least) }; s.start = Math.max(0, s.start); s.end = Math.min(p.length, s.end); onChange(s); p.seek(side === "start" ? s.start : s.end - least); };
  // Called, not rendered as a component: a new component each time would drop the pointer in the middle of a drag.
  const handle = (side: "start" | "end") => <button type="button" role="slider" aria-label={side === "start" ? "Start of the part" : "End of the part"} aria-valuemin={0} aria-valuemax={p.length} aria-valuenow={cur![side]} aria-valuetext={showClock(cur![side])}
    onPointerDown={(e) => follow(e, (t) => put(side, t))} onKeyDown={(e) => { const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (d) { e.preventDefault(); e.stopPropagation(); put(side, cur![side] + d * (e.shiftKey ? 1 : least)); } }}
    className={cx("absolute inset-y-0 z-10 flex w-3.5 cursor-ew-resize touch-none items-center justify-center bg-accent text-on-accent", side === "start" ? "-translate-x-full rounded-l-md" : "rounded-r-md")} style={{ left: pct(cur![side]) }}><i className="h-4 w-0.5 rounded-full bg-current opacity-80" /></button>;
  return <div className="shrink-0 px-3.5"><div ref={ref} onPointerDown={(e) => { if (p.playing) p.pause(); follow(e, p.seek); }} className="relative h-14 touch-none select-none">
    <div className="absolute inset-0 overflow-hidden rounded-sm bg-pressed">{strip && <img src={strip} alt="" draggable={false} className="h-full w-full object-fill" />}</div>
    {segments.length > 0 && <>{dim(segments, p.length).map(([a, b]) => <div key={a} className="absolute inset-y-0 bg-canvas/75" style={{ left: pct(a), width: pct(b - a) }} />)}
      {segments.map((s, i) => <div key={i} onPointerDown={() => onSelect?.(i)} className={cx("absolute inset-y-0 border-y-2", i === active ? "border-accent" : "border-accent/45")} style={{ left: pct(s.start), width: pct(s.end - s.start) }}>{segments.length > 1 && <span className="absolute top-0.5 left-1 rounded-sm bg-accent px-1 text-xs text-on-accent">{i + 1}</span>}</div>)}</>}
    {cur && onChange && <>{handle("start")}{handle("end")}</>}
    <Head player={p} /></div>
    <div className="mt-1 flex justify-between text-xs text-faint tabular-nums" aria-hidden><span>0:00</span><span>{showClock(p.length / 2, 0)}</span><span>{showClock(p.length, 0)}</span></div></div>;
}
/** The stretches no part covers. */
function dim(list: Segment[], length: number): [number, number][] {
  const out: [number, number][] = [];
  let at = 0;
  for (const s of [...list].sort((a, b) => a.start - b.start)) { if (s.start > at) out.push([at, s.start]); at = Math.max(at, s.end); }
  if (at < length) out.push([at, length]);
  return out;
}
function Head({ player: p }: { player: Deck }) {
  const t = useClock(p.clock);
  return <div role="slider" tabIndex={0} aria-label="Playhead" aria-valuemin={0} aria-valuemax={p.length} aria-valuenow={+t.toFixed(2)} aria-valuetext={showClock(t, 2)} className="absolute -inset-y-1 z-20 w-0.5 -translate-x-1/2 rounded-full bg-fg shadow-[0_0_0_1px_var(--canvas)]" style={{ left: `${p.length ? (t / p.length) * 100 : 0}%` }} />;
}

/** Space, arrows, Home and End, unless something else needs the key. */
export function usePlayerKeys(p: Deck, extra: (key: string) => boolean, until?: () => number) {
  const now = useRef({ p, extra, until });
  now.current = { p, extra, until };
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const el = e.target as Element, { p, extra, until } = now.current;
      if (e.defaultPrevented || e.ctrlKey || e.altKey || document.querySelector("dialog[open]") || el.closest("textarea, input:not([type=radio]):not([type=checkbox]), [role=combobox], [role=listbox], [role=dialog]")) return;
      if (e.key === " ") { if (el.closest("button")) return; if (p.playing) p.pause(); else p.play(until?.()); }
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { const d = e.key === "ArrowLeft" ? -1 : 1; if (e.shiftKey) p.seek(p.clock.t + d); else p.step(d); }
      else if (e.key === "Home") p.seek(0); else if (e.key === "End") p.seek(p.length);
      else if (!extra(e.key.toLowerCase())) return;
      e.preventDefault();
    };
    addEventListener("keydown", f);
    return () => removeEventListener("keydown", f);
  }, []);
}
