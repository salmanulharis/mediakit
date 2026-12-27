/** Mirrors src-tauri/src/domain.rs. */
export type Kind = "video" | "audio" | "subtitle" | "cover" | "attachment" | "data";
export type OpId = "extract" | "convert" | "replace" | "remove" | "container" | "video" | "merge" | "frames" | "audio" | "join" | "mix" | "streams" | "track" | "text";
/** Where a tool opens inside a shared screen. */
export type Focus = "subtitles" | "cut" | "crop" | "size" | "turn" | "speed" | "convert" | "compress" | "gif" | "images" | "burn" | "edit" | "silence" | "enhance" | "dub" | "sync" | "details" | "chapters" | "filters" | "overlay" | "chain";
export type Route = { name: "home" | "tools" | "presets" | "queue" | "engine" } | { name: "settings"; focus?: "engine" | "about" } | { name: "run"; preset?: string } | { name: "op"; op: OpId; focus?: Focus };
export interface AppError { message: string; detail?: string | null; code?: string }

export interface Stream {
  index: number; kind: Kind; codec: string; profile: string | null; title: string | null; lang: string | null;
  kbps: number | null; channels: number | null; channelLayout: string | null; sampleRate: number | null; bitDepth: number | null;
  width: number | null; height: number | null; fps: number | null; pixFmt: string | null; depth: number | null; hdr: string | null; rotation: number; viewWidth: number | null; viewHeight: number | null; isDefault: boolean; forced: boolean; image: boolean;
  duration: number | null; start: number; nativeExt: string | null; nativeNote: string | null;
}
export interface MediaInfo {
  path: string; name: string; folder: string; size: number; duration: number | null; container: string; containerLabel: string;
  kbps: number | null; chapters: number; chapterList: Chapter[]; tags: Record<string, string>; streams: Stream[];
}
export interface MediaFile extends MediaInfo { state: "reading" | "ready" | "error"; error?: AppError; thumb?: string }

export interface AudioOpts { format: string; kbps: number; rate: number; channels: number; depth: number }
export interface Addition { path: string; stream: number | null; lang: string; title: string; offsetMs: number }
export type Length = "full" | "trim" | "loop";
export type Unfit = "ask" | "convert" | "leave";
export interface Rect { x: number; y: number; w: number; h: number }
export interface Resize { kind: "short" | "percent" | "box"; value: number; width: number; height: number; mode: "fit" | "fill" | "pad" | "stretch"; upscale: boolean }
export interface Edit { crop: Rect | null; rotate: number; flipH: boolean; flipV: boolean; resize: Resize | null }
export interface Segment { start: number; end: number }
export interface Encode {
  copy: boolean; processor: string; family: string; mode: "quality" | "bitrate" | "size"; level: number; native: number | null; kbps: number; target: number;
  speed: number; fps: number; pixFmt: string; profile: string; tier: string; twoPass: boolean; extra: Setting[];
}
export interface Sound { mode: "auto" | "convert" | "none"; format: string; kbps: number; channels: number; tracks: number[] | null }
export interface Recipe {
  container: string; edit: Edit; segments: Segment[]; precise: boolean; speed: number; encode: Encode; sound: Sound;
  subtitles: boolean; metadata: boolean; burn: Burn | null; gifLoop: boolean; gifColors: number;
  filters: Step[]; overlays: Overlay[]; audio: Step[]; hdr: "" | "sdr"; embed: { path: string; lang: string; doc: SubDoc | null } | null;
}
export type Value = string | number | boolean | string[];
export interface Setting { name: string; value: Value }
/** One filter in a chain. */
export interface Step { id: string; on: boolean; values: Record<string, Value>; start: number; end: number }
export interface Overlay { kind: "image" | "text" | "time"; on: boolean; path: string; text: string; anchor: number; x: number; y: number; width: number; opacity: number; start: number; end: number; style: Style }
export interface Param { id: string; name: string; tech: string; kind: "number" | "choice" | "switch" | "color" | "file"; min: number; max: number; step: number; value: number; unit: string; options: [string, string][]; text: string; help: string }
export interface Def { id: string; name: string; kind: "video" | "audio"; group: string; help: string; uses: string[]; params: Param[]; timed: boolean; cost: number; eight: boolean; last: boolean; words: string }

/* What the installed FFmpeg reports about itself. */
export interface Part { name: string; text: string; io: string; read: boolean; write: boolean; device: boolean; timeline: boolean; status: "direct" | "controls" | "reference" | "unresolved" | ""; note: string; usable: number; options: number }
export interface Registry {
  engine: string; license: string; build: string[]; encoders: Part[]; decoders: Part[]; formats: Part[]; filters: Part[]; protocols: string[]; hwaccels: string[]; pixFmts: string[]; sampleFmts: string[]; layouts: string[]; missing: string[];
  counts: { encoders: number; decoders: number; filters: number; muxers: number; demuxers: number; direct: number; controls: number; reference: number; unresolved: number; encodersDirect: number; settingsUsable: number; settingsOther: number };
}
export interface Opt { name: string; kind: string; text: string; default: string; min: number | null; max: number | null; choices: { name: string; text: string }[]; aliases: string[]; usable: boolean; why: string }
export interface Detail { kind: string; name: string; text: string; io: string; timeline: boolean; facts: string[]; options: Opt[] }

/* Presets and workflows. */
export type Stage =
  | { do: "tracks"; pick: "all" | "first" | "default" | "lang"; langs: string[] }
  | { do: "crop"; bars: boolean; area: [number, number, number, number] }
  | { do: "turn"; rotate: number; flipH: boolean; flipV: boolean }
  | { do: "resize"; resize: Resize }
  | { do: "speed"; speed: number }
  | { do: "filters"; steps: Step[] }
  | { do: "overlays"; items: Overlay[] }
  | { do: "subtitles"; mode: "embed" | "burn"; style: Style }
  | { do: "audio"; steps: Step[] }
  | { do: "export"; container: string; encode: Encode; sound: Sound; subtitles: boolean; metadata: boolean; hdr: "" | "sdr"; soundOnly: AudioOpts | null; gifLoop: boolean; gifColors: number }
  | { do: "sound"; audio: AudioOpts; timeline: boolean };
export interface Preset { id: string; name: string; text: string; category: string; favourite: boolean; builtin: boolean; stages: Stage[]; template: string }
export interface Ready { operations: Operation[]; matches: number[]; error: AppError | null }
export interface Imported { added: string[]; refused: [string, string][]; incomplete: string[] }
export interface QueueState { paused: boolean; reason: string | null }
export interface Chapter { start: number; end: number; title: string }
export interface Fx {
  gain: number; protect: boolean; normalize: "none" | "peak" | "loudness"; peak: number; lufs: number; range: number; preamp: number; eq: number[]; bass: number; treble: number; highpass: number; lowpass: number;
  denoise: number; deess: number; even: number; compress: boolean; threshold: number; ratio: number; attack: number; release: number; makeup: number; limit: number; fadeIn: number; fadeOut: number; reverse: boolean;
  echo: number; decay: number; balance: number; layout: "" | "mono" | "stereo" | "left" | "right" | "swap"; speed: number; pitch: number; linked: boolean; chain: Step[];
}
export interface MixTrack { path: string; stream: number; gain: number; mute: boolean; solo: boolean; offsetMs: number; start: number; end: number; fadeIn: number; fadeOut: number; role: "" | "voice" | "music"; lang: string; title: string }
export interface Mixer { tracks: MixTrack[]; master: number; protect: boolean; duck: number; output: "audio" | "video" | "tracks"; defaultTrack: number; lang: string; title: string }
export interface Loudness { lufs: number; peak: number; range: number }
export interface Report { before: Loudness; after: Loudness | null; dynamic: boolean }
export interface Cue { start: number; end: number; text: string; extra: string; name: string }
export interface SubDoc { format: string; header: string; footer: string; cues: Cue[]; notes: string[] }
export interface Style { keep: boolean; font: string; size: number; bold: boolean; color: string; outlineColor: string; outline: number; shadow: number; background: boolean; backgroundColor: string; backgroundOpacity: number; position: number; marginV: number; marginH: number }
export interface Burn { path: string; stream: number | null; doc: SubDoc | null; style: Style }
export interface Item { path: string | null; stream: number; doc: SubDoc | null; convert: string; kbps: number; lang: string; title: string; isDefault: boolean; forced: boolean; offsetMs: number }
export interface Layout { container: string; items: Item[]; tags: Record<string, string>; clear: boolean; chapters: Chapter[] | null; cover: string | null }
export interface WaveView { data: number[]; ready: number; done: boolean }
export type Listen =
  | { kind: "edit"; path: string; track: number; fx: Fx; mask: Segment[]; ranges: Segment[]; at: number; total: number; whole: Segment[] }
  | { kind: "mix"; mix: Mixer; from: number; length: number };
export interface Font { name: string; missing: number }
export interface Curve { name: string; preamp: number; bands: number[] }
export type Operation =
  | { op: "audio"; track: number; segments: Segment[]; mute: boolean; timeline: boolean; fx: Fx; audio: AudioOpts; into: boolean; part: number | null }
  | { op: "join"; others: string[]; crossfade: number; gap: number; audio: AudioOpts }
  | { op: "mix"; mix: Mixer; audio: AudioOpts }
  | { op: "streams"; layout: Layout }
  | { op: "track"; stream: number; format: string }
  | { op: "text"; doc: SubDoc | null; chapters: Chapter[]; format: string }
  | { op: "video"; recipe: Recipe }
  | { op: "merge"; others: string[]; container: string; encode: Encode; sound: Sound; width: number; height: number }
  | { op: "frames"; edit: Edit; mode: "one" | "every" | "all"; start: number; end: number; every: number; format: string; quality: number }
  | { op: "extract"; track: number; audio: AudioOpts; timeline: boolean }
  | { op: "convert"; track: number; audio: AudioOpts }
  | { op: "replace"; additions: Addition[]; keep: number[]; defaultTrack: number; length: Length }
  | { op: "remove"; tracks: number[] }
  | { op: "container"; container: string; skip: number[]; audioFit: Unfit; otherFit: Unfit; faststart: boolean; metadata: boolean };
export interface Request { source: string; folder: string | null; name: string | null; labelTrack: boolean; operation: Operation; template?: string | null; index?: number | null; preset?: string | null }

export type Outcome = "copy" | "convert" | "remove" | "add" | "blocked";
export interface Lane { id: string; kind: Kind; label: string; detail: string; outcome: Outcome; note: string | null; word: string | null; from: number; to: number }
export interface VideoView {
  encodes: boolean; why: string | null; width: number; height: number; fps: number; encoder: string; encoderLabel: string; hardware: boolean; kbps: number | null; audioKbps: number;
  native: { name: string; value: number; min: number; max: number } | null; twoPass: boolean; canTwoPass: boolean; modes: string[]; families: string[]; pixFmts: string[]; profiles: string[]; tiers: string[];
  suggest: number | null; starts: number[];
}
export interface Sample { path: string; seconds: number; size: number; kbps: number; estimate: number; encoder: string; width: number; height: number; took: number }
export interface Hardware { id: string; api: string; family: string; works: boolean; tenBit: boolean }
export interface Plan {
  source: string; lanes: Lane[]; quality: { tone: "same" | "info" | "loss" | "blocked"; title: string; text: string };
  ext: string; size: number; duration: number | null; total: number | null; blocked: string | null;
  needs: { audio: boolean; other: boolean; convertTo: string | null; useMkv: boolean };
  copy: boolean; changes: string[]; warnings: string[]; video: VideoView | null; images: number | null; command: string; folder: string; base: string; output: string; clash: "source" | "exists" | null;
}
export interface Planned { plan: Plan | null; error: AppError | null }

export type JobStatus = "waiting" | "inspecting" | "processing" | "verifying" | "completed" | "cancelled" | "failed" | "interrupted";
export interface Job {
  id: number; op: OpId; source: string; plan: Plan; status: JobStatus; progress: number | null; speed: number | null; eta: number | null;
  error: AppError | null; warning: AppError | null; took: number | null; resultSize: number | null; report: Report | null; added: number; ended: number | null; preset: string | null; restored: boolean; written: number | null;
}

export interface Settings {
  version: number; theme: "system" | "light" | "dark"; sidebar: "auto" | "open" | "closed"; folder: string | null;
  naming: "same" | "suffix"; existing: "number" | "ask" | "skip"; concurrency: number; ffmpeg: string | null; ffprobe: string | null; engine: "auto" | "managed" | "found"; greeted: boolean; curves: Curve[];
  template: string; history: boolean; keepDays: number; notify: boolean; battery: boolean; favourites: string[]; recent: string[]; expert: boolean;
}
export interface Engine { ffmpeg: string; ffprobe: string; version: string; license: string; source: "managed" | "found" | "chosen"; formats: string[]; encoders: string[]; filters: string[] }
export interface EngineView {
  state: "ready" | "missing" | "invalid" | "incompatible"; engine: Engine | null; error: AppError | null; installing: boolean;
  managed: { version: string; provider: string; folder: string; bytes: number; update: boolean } | null;
  offer: { name: string; version: string; provider: string; bytes: number; unpacked: number; license: string; folder: string };
  found: { version: string; path: string } | null;
}
export interface EngineStep { stage: string; done: number; total: number }
export interface About { version: string; channel: "beta" | "stable"; kind: "installed" | "portable" | "folder"; updates: boolean; temporary: boolean }
export interface Release { version: string; notes: string; date: string | null; installs: boolean }
export interface Toast { id: number; tone: "info" | "ok" | "bad"; text: string; action?: { label: string; run: () => void } }
export interface Confirm { title: string; text: string; confirm: string; cancel?: string; danger?: boolean; run: () => void }
