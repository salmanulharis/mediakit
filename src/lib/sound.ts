import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, sharedVolume, type Deck } from "../ui/player";
import type { Segment } from "./types";

/** Something that can be heard. `out` counts seconds of the result, `shown` is where the playhead stands. */
export interface Source { key: string; total: number; render: (out: number, length: number, ahead: boolean) => Promise<ArrayBuffer>; show: (out: number) => number; find: (shown: number) => number }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Plays short stretches made by FFmpeg one after another, so a long file is never held in memory. */
export function useSound(length: number, src: Source): Deck & { error?: string } {
  const clock = useMemo(() => new Clock(), []), [playing, setPlaying] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string>(), [mark, setMark] = useState(0), [vol, setVol] = useState(() => ({ ...sharedVolume }));
  const now = useRef(src), live = useRef({ seq: 0, on: false, stop: Infinity, until: Infinity, ctx: undefined as AudioContext | undefined, gain: undefined as GainNode | undefined, list: [] as { at: number; out: number; node: AudioBufferSourceNode }[] }).current;
  now.current = src;
  useEffect(() => { Object.assign(sharedVolume, vol); if (live.gain) live.gain.gain.value = vol.silent ? 0 : vol.volume; }, [vol]);
  useEffect(() => () => { live.seq++; live.on = false; void live.ctx?.close(); live.ctx = undefined; }, []);
  // A changed setting is heard from the same place.
  useEffect(() => { if (!live.on) return; const t = setTimeout(() => live.on && void run(clock.t), 220); return () => clearTimeout(t); }, [src.key]);
  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const tick = () => {
      const t = live.ctx?.currentTime ?? 0, p = [...live.list].reverse().find((x) => x.at <= t);
      if (p && live.on) {
        const out = p.out + Math.min(t - p.at, p.node.buffer!.duration);
        if (out >= live.stop) { const end = live.until; pause(); clock.set(end); } else clock.set(now.current.show(out));
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing]);

  const hush = () => { for (const x of live.list) { try { x.node.stop(); } catch { /* already over */ } } live.list = []; };
  async function run(shown: number) {
    const turn = ++live.seq, s = now.current, mine = () => turn === live.seq;
    hush(); live.on = true; setPlaying(true); setBusy(true); setError(undefined);
    let out = s.find(shown), next = 0, first = true;
    if (out >= s.total - 0.01) out = 0;
    const stop = live.until === Infinity ? Infinity : s.find(live.until);
    live.stop = stop > out ? stop : Infinity;
    try {
      if (!live.ctx) { live.ctx = new AudioContext({ sampleRate: 48000 }); live.gain = live.ctx.createGain(); live.gain.gain.value = vol.silent ? 0 : vol.volume; live.gain.connect(live.ctx.destination); }
      const ctx = live.ctx;
      while (mine() && out < Math.min(s.total, live.stop) - 0.002) {
        const len = Math.min(first ? 4 : 12, s.total - out), raw = new Int16Array(await s.render(out, len, !first));
        if (!mine()) return;
        if (ctx.state !== "running") await ctx.resume();
        const n = raw.length >> 1;
        if (!n) break;
        const b = ctx.createBuffer(2, n, 48000), l = b.getChannelData(0), r = b.getChannelData(1);
        for (let i = 0; i < n; i++) { l[i] = raw[2 * i]! / 32768; r[i] = raw[2 * i + 1]! / 32768; }
        const node = ctx.createBufferSource(), at = Math.max(next, ctx.currentTime + 0.03);
        node.buffer = b; node.connect(live.gain!); node.start(at);
        live.list = [...live.list.slice(-3), { at, out, node }];
        next = at + b.duration; out += len; first = false; setBusy(false);
        while (mine() && next - ctx.currentTime > 8) await wait(150);
      }
      while (mine() && ctx.currentTime < next) await wait(30);
      if (mine()) { const end = Math.min(length, s.show(s.total)); pause(); clock.set(end); setMark(end); }
    } catch (e) { if (mine()) { pause(); if ((e as { message?: string }).message !== "Cancelled") setError((e as { message?: string }).message ?? "This part can't be played."); } }
  }
  function play(until = Infinity) { if (clock.t >= length - 0.02) clock.set(0); live.until = until; void run(clock.t); }
  function pause() { live.seq++; live.on = false; hush(); void live.ctx?.suspend(); setPlaying(false); setBusy(false); setMark(clock.t); }
  function seek(t: number) { t = Math.min(length, Math.max(0, t)); clock.set(t); setMark(t); if (live.on) void run(t); }
  return { clock, length, fps: 100, playing, busy, error, mark, seek, play, pause, step: (n) => { if (live.on) pause(); seek((Math.round(clock.t * 100) + n) / 100); }, vol, setVol };
}

/* Parts of a file --------------------------------------------------------- */
export const sum = (l: Segment[]) => l.reduce((n, s) => n + s.end - s.start, 0);
/** Cuts stretches out of the parts, without changing their order. */
export function without(parts: Segment[], cuts: Segment[]): Segment[] {
  const c = [...cuts].sort((a, b) => a.start - b.start);
  return parts.flatMap((p) => {
    const out: Segment[] = [];
    let at = p.start;
    for (const x of c) { if (x.end <= at || x.start >= p.end) continue; if (x.start > at) out.push({ start: at, end: x.start }); at = Math.max(at, x.end); }
    if (at < p.end) out.push({ start: at, end: p.end });
    return out;
  }).filter((s) => s.end - s.start >= 0.01);
}
export const within = (parts: Segment[], s: Segment) => parts.map((p) => ({ start: Math.max(p.start, s.start), end: Math.min(p.end, s.end) })).filter((p) => p.end - p.start >= 0.01);
/** Source stretches for a part of the joined result. */
export function pick(parts: Segment[], from: number, to: number): Segment[] {
  const out: Segment[] = [];
  let at = 0;
  for (const p of parts) { const n = p.end - p.start, a = Math.max(0, from - at), b = Math.min(n, to - at); if (b > a) out.push({ start: p.start + a, end: p.start + b }); at += n; if (at >= to) break; }
  return out;
}
export function toSource(parts: Segment[], t: number) { for (const p of parts) { const n = p.end - p.start; if (t <= n) return p.start + t; t -= n; } return parts[parts.length - 1]?.end ?? 0; }
/** Where a source time comes up in the result. A time that was cut leads to the next part that follows it. */
export function toResult(parts: Segment[], t: number) {
  let at = 0, best = Infinity, where = sum(parts);
  for (const p of parts) { if (t >= p.start && t < p.end) return at + t - p.start; if (p.start > t && p.start < best) { best = p.start; where = at; } at += p.end - p.start; }
  return where;
}
