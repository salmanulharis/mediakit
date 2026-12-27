import type { AudioOpts, Focus, MediaFile, OpId, Preset } from "./types";
import { isVideo, langCode, LANGS, of, trackName } from "./format";
import { TOOLS, type Tool } from "./ops";

/** What a search result opens. Nothing here starts processing. */
export type Aim =
  | { kind: "tool"; tool: string }
  | { kind: "preset"; id: string }
  | { kind: "page"; page: "home" | "tools" | "presets" | "queue" | "settings" | "engine" | "run" }
  /** Opens an editor with settings already chosen. */
  | { kind: "video"; focus: Focus; recipe: Fill }
  | { kind: "audio"; focus: Focus; steps?: { id: string; values: Record<string, number | string> }[]; gain?: number }
  | { kind: "sound"; op: OpId; track?: number; lang?: string; audio?: Partial<AudioOpts> };
export interface Fill { short?: number; targetMb?: number; vertical?: boolean; container?: string; family?: string; mute?: boolean; speed?: number; every?: number; output?: "gif" | "images"; filter?: string; smaller?: boolean; rotate?: number }
export interface Hit { id: string; title: string; text: string; aim: Aim; score: number }

const NAMES: Record<string, string> = Object.fromEntries(Object.entries(LANGS).filter(([k]) => k !== "und").map(([k, v]) => [v.toLowerCase(), k]));
const FORMAT: Record<string, string> = { mp3: "mp3", m4a: "m4a", aac: "m4a", wav: "wav", flac: "flac", opus: "opus", ogg: "ogg", vorbis: "ogg", alac: "alac" };
const TYPE: Record<string, string> = { mp4: "mp4", mkv: "mkv", mov: "mov", webm: "webm", avi: "avi" };
const CODEC: Record<string, string> = { "h.264": "h264", h264: "h264", x264: "h264", "h.265": "hevc", h265: "hevc", x265: "hevc", hevc: "hevc", av1: "av1", vp9: "vp9", prores: "prores" };
const HEIGHT: Record<string, number> = { "4k": 2160, "2160p": 2160, "2k": 1440, "1440p": 1440, "1080p": 1080, "full hd": 1080, fhd: 1080, "720p": 720, hd: 720, "480p": 480, sd: 480, "360p": 360, "240p": 240 };
/** Words that mean the same thing here. */
const SAME: [RegExp, string][] = [
  [/\b(shrink|smaller|reduce (the )?(file )?size|less space|lighter|too (big|large))\b/g, "smaller"], [/\b(sound ?track|sound|voice ?track|audio track)\b/g, "audio"], [/\b(movie|film|clip|footage)\b/g, "video"],
  [/\b(get rid of|delete|strip|take out|drop|without)\b/g, "remove"], [/\b(rip|pull out|save the|get the|take the)\b/g, "extract"], [/\b(turn into|change to|make it an?|transcode( to)?|into|as an?)\b/g, "convert to"], [/\b(captions?|subs|srt)\b/g, "subtitles"],
  [/\b(louder|boost|raise)\b/g, "increase volume"], [/\b(quieter|softer|lower the volume)\b/g, "decrease volume"], [/\b(portrait|upright|reels?|shorts|tiktok|stories|9:16)\b/g, "vertical"], [/\b(scale|downscale|upscale)\b/g, "resize"], [/\b(hiss|hum|background noise)\b/g, "noise"], [/\b(pictures?|images?|stills?|screenshots?|snapshots?)\b/g, "frames"],
];
const tidy = (q: string) => { let t = ` ${q.toLowerCase().normalize("NFKC").replace(/[,;!?]+/g, " ").replace(/\s+/g, " ").trim()} `; for (const [r, w] of SAME) t = t.replace(r, w); return t.trim(); };
const num = (s: string) => parseFloat(s.replace(",", "."));

/** Reads a request in plain words with fixed rules. No guessing beyond them. */
export function understand(query: string, files: MediaFile[]): Hit[] {
  const q = tidy(query), out: Hit[] = [], has = (...w: string[]) => w.every((x) => new RegExp(`(^|\\W)${x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|\\W)`).test(q));
  if (q.length < 3) return out;
  const add = (id: string, title: string, text: string, aim: Aim, score = 100) => { if (!out.some((h) => h.id === id)) out.push({ id, title, text, aim, score }); };
  const media = files.filter((f) => f.state === "ready"), first = media[0], onlySound = !!first && !isVideo(first) && of(first, "audio").length > 0;

  const mb = q.match(/(\d+(?:[.,]\d+)?)\s*(kb|mb|gb|megabytes?|gigabytes?)\b/);
  if (mb) { const u = mb[2]![0], v = num(mb[1]!) * (u === "k" ? 1 / 1024 : u === "g" ? 1024 : 1); if (v >= 0.05) add("size", `Compress to ${+mb[1]!.replace(",", ".")} ${u === "k" ? "KB" : u === "g" ? "GB" : "MB"}`, "Opens the export page with this target size.", { kind: "video", focus: "compress", recipe: { targetMb: v } }, 130); }
  else if (has("smaller") || has("compress")) add("smaller", "Make the video smaller", "Opens the export page set to a smaller file.", { kind: "video", focus: "compress", recipe: { smaller: true } }, 110);

  const height = Object.entries(HEIGHT).find(([k]) => has(k)) ?? (() => { const m = q.match(/\b(\d{3,4})\s?p\b/); return m ? ([m[1] + "p", +m[1]!] as [string, number]) : undefined; })();
  if (height && height[1] >= 120 && height[1] <= 4320) add("resize", `Resize to ${height[1]}p`, "Opens the size page with this height chosen.", { kind: "video", focus: "size", recipe: { short: height[1] } }, 120);

  // Sound out of a file, in one language, or all of it.
  const code = Object.keys(NAMES).find((n) => has(n)), wants = Object.keys(FORMAT).find((f) => has(f)), audio = wants ? { format: FORMAT[wants]! } : undefined;
  if (code && has("audio") && !has("remove")) {
    const l = NAMES[code]!, name = LANGS[l]!, found = media.flatMap((f) => of(f, "audio").filter((s) => langCode(s.lang) === l).map((s) => ({ f, s })));
    // Several matching tracks are a question for the person, not a guess.
    if (media.length === 1 && found.length) found.forEach(({ f, s }, i) => add(`lang${s.index}`, `Extract ${name} audio${found.length > 1 ? `: ${trackName(f, s)}` : ""}`, found.length > 1 ? `Track ${of(f, "audio").indexOf(s) + 1} of ${f.name}. Several tracks match.` : `From ${f.name}.`, { kind: "sound", op: "extract", track: s.index, audio }, 140 - i));
    else add("lang", `Extract ${name} audio`, media.length > 1 ? `Uses the ${name} track in each file.` : first ? `${first.name} has no track marked as ${name}.` : "Choose a file, then its track.", { kind: "sound", op: "extract", lang: l, audio }, 125);
  } else if (wants && !has("remove")) {
    if (has("extract") && !onlySound) add("extractas", `Extract audio as ${wants.toUpperCase()}`, "Opens Extract audio with this format.", { kind: "sound", op: "extract", audio }, 126);
    add("convertas", `Convert to ${wants.toUpperCase()}`, "Opens Convert audio with this format.", { kind: "sound", op: "convert", audio }, 124);
  } else if (has("extract", "audio")) add("extract", "Extract audio", "Saves the sound as its own file.", { kind: "sound", op: "extract" }, 110);

  if ((has("remove", "audio") || has("mute") || has("silent")) && !code) add("mute", "Remove the sound", "Opens Remove audio, where you choose the tracks.", { kind: "sound", op: "remove" }, 120);
  if (has("vertical")) add("vertical", "Make the video vertical", "Opens the size page with a 1080 × 1920 frame that fills the screen.", { kind: "video", focus: "size", recipe: { vertical: true } }, 118);
  if (has("square") || has("1:1")) add("square", "Make the video square", "Opens the crop page.", { kind: "tool", tool: "crop" }, 80);
  if (has("noise")) add("noise", "Reduce steady noise", "Opens the sound filters with noise reduction added. It can't separate voices from other sounds.", { kind: "audio", focus: "chain", steps: [{ id: "hiss", values: {} }] }, 118);

  const pct = q.match(/(\d+(?:[.,]\d+)?)\s*(%|percent)/), dbs = q.match(/(\d+(?:[.,]\d+)?)\s*db\b/), up = has("increase", "volume") || has("increase volume"), down = has("decrease", "volume") || has("decrease volume") || has("reduce", "volume");
  if (up || down || (has("volume") && (pct || dbs))) {
    const f = pct ? (down ? 1 - num(pct[1]!) / 100 : up ? 1 + num(pct[1]!) / 100 : num(pct[1]!) / 100) : 0, gain = dbs ? num(dbs[1]!) * (down ? -1 : 1) : pct && f > 0 ? 20 * Math.log10(f) : undefined;
    add("volume", gain === undefined ? (down ? "Lower the volume" : up ? "Raise the volume" : "Change the volume") : `${gain < 0 ? "Lower" : "Raise"} the volume ${pct ? (up || down ? `by ${num(pct[1]!)}%` : `to ${num(pct[1]!)}%`) : `by ${num(dbs![1]!)} dB`}`, gain === undefined ? "Opens the volume page." : `Opens the volume page at ${gain > 0 ? "+" : ""}${gain.toFixed(1)} dB.`, { kind: "audio", focus: "enhance", gain: gain === undefined ? undefined : Math.min(30, Math.max(-40, +gain.toFixed(2))) }, 120);
  }

  if (has("frames")) { const m = q.match(/every\s+(\d+(?:[.,]\d+)?)?\s*(s|sec|seconds?|min|minutes?)\b/), s = m ? (m[1] ? num(m[1]) : 1) * (m[2]![0] === "m" ? 60 : 1) : undefined; add("frames", s ? `Save a picture every ${s === 1 ? "second" : `${s} seconds`}` : "Save frames as pictures", "Opens the export page for pictures.", { kind: "video", focus: "images", recipe: { output: "images", every: s } }, 112); }
  if (has("gif")) add("gif", "Make a GIF", "Opens the cut page, set to create a GIF.", { kind: "video", focus: "gif", recipe: { output: "gif" } }, 112);
  if (has("subtitles") && (has("add") || has("embed"))) { add("addsubs", "Add subtitles as a track", "They can be turned on and off. Opens the stream manager.", { kind: "tool", tool: "streams" }, 112); add("burnsubs", "Draw subtitles into the picture", "They always show. Opens the subtitles page.", { kind: "tool", tool: "burn" }, 111); }
  const codec = Object.keys(CODEC).find((c) => has(c)), type = Object.keys(TYPE).find((c) => has(c));
  if (!wants && (codec || (type && (has("convert") || has("convert to") || q.split(" ").length <= 2)))) add("convertvideo", `Convert video to ${[codec && CODEC_NAME[CODEC[codec]!], type?.toUpperCase()].filter(Boolean).join(" in ")}`, "Opens the export page with this format.", { kind: "video", focus: "convert", recipe: { family: codec && CODEC[codec], container: type } }, 115);
  const fast = q.match(/(\d+(?:[.,]\d+)?)\s*(?:x|×|times)\b/);
  if (has("slow motion") || has("slow") || has("faster") || has("speed up") || (fast && has("speed"))) add("speed", fast ? `Change speed to ${num(fast[1]!)}×` : has("faster") || has("speed up") ? "Make the video faster" : "Slow the video down", "Opens the speed page.", { kind: "video", focus: "speed", recipe: { speed: Math.min(16, Math.max(0.1, fast ? num(fast[1]!) : has("faster") || has("speed up") ? 1.5 : 0.5)) } }, 105);
  const turn = q.match(/\b(90|180|270)\b/);
  if (has("rotate") || (has("turn") && turn)) add("rotate", `Turn the video${turn ? ` ${turn[1]}°` : ""}`, "Opens the turn page.", { kind: "video", focus: "turn", recipe: { rotate: turn ? +turn[1]! : 90 } }, 105);
  const look: [string[], string, string][] = [[["watermark", "logo"], "overlay", "Add a picture or text"], [["black and white", "grayscale", "greyscale"], "gray", "Make the video black and white"], [["shaky", "stabilize", "stabilise", "steady"], "stabilize", "Steady a shaky video"], [["sharpen", "sharper", "blurry"], "sharpen", "Sharpen the picture"], [["blur"], "blur", "Blur the picture or a part of it"], [["brighter", "too dark", "brightness"], "light", "Change brightness and contrast"], [["grain", "grainy", "noisy video"], "denoise", "Reduce picture noise"]];
  for (const [w, id, title] of look) if (w.some((x) => has(x))) add(id, title, id === "overlay" ? "Opens the overlay page." : "Opens the filters page with this filter added.", id === "overlay" ? { kind: "tool", tool: "overlay" } : { kind: "video", focus: "filters", recipe: { filter: id } }, 108);
  return out.sort((a, b) => b.score - a.score);
}
const CODEC_NAME: Record<string, string> = { h264: "H.264", hevc: "H.265", av1: "AV1", vp9: "VP9", prores: "ProRes" };

const match = (text: string, words: string[]) => { const t = text.toLowerCase(); return words.every((w) => t.includes(w)) ? words.reduce((n, w) => n + (t.startsWith(w) ? 30 : new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(t) ? 15 : 5), 0) : 0; };
export const toolHit = (t: Tool, score = 0): Hit => ({ id: `tool:${t.id}`, title: t.title, text: t.text, aim: { kind: "tool", tool: t.id }, score });
export const presetHit = (p: Preset, score = 0): Hit => ({ id: `preset:${p.id}`, title: p.name, text: p.text || `${p.stages.length} steps`, aim: { kind: "preset", id: p.id }, score });
export const PAGES: [Extract<Aim, { kind: "page" }>["page"], string, string, string][] = [["home", "Home", "Open files", "start"], ["tools", "Tools", "Every tool", "list"], ["presets", "Presets", "Presets and workflows", "library templates"], ["run", "Process many files", "One preset for a whole batch", "batch bulk folder rename"], ["queue", "Queue", "Running, waiting and finished jobs", "history jobs"], ["settings", "Settings", "Folders, names, theme and engine", "options preferences dark light"], ["engine", "Engine capabilities", "What the installed FFmpeg can do", "ffmpeg codecs encoders filters formats"]];
/** Everything that matches: understood requests first, then names. */
export function search(query: string, files: MediaFile[], presets: Preset[]): Hit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const named = [
    ...TOOLS.map((t) => toolHit(t, match(t.title, words) * 2 || match(`${t.title} ${t.text} ${t.words}`, words))),
    ...presets.map((p) => presetHit(p, match(p.name, words) * 2 || match(`${p.name} ${p.text} ${p.category}`, words))),
    ...PAGES.map(([page, title, text, more]): Hit => ({ id: `page:${page}`, title, text, aim: { kind: "page", page }, score: match(title, words) * 2 || match(`${title} ${text} ${more}`, words) })),
  ].filter((h) => h.score > 0).sort((a, b) => b.score - a.score);
  return [...understand(query, files), ...named].slice(0, 30);
}
