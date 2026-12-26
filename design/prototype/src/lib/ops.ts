import { AudioLines, Captions, LayoutGrid, Music, Package, RefreshCw, VolumeX, type LucideIcon } from "lucide-react";
import type { OpId } from "./types";

export const OPS: Record<OpId, { title: string; icon: LucideIcon; text: string; run: string; doing: string; empty: string }> = {
  extract: { title: "Extract audio", icon: Music, text: "Save the sound from a video as its own file.", run: "Extract audio", doing: "Extracting audio", empty: "Choose a video to extract audio from" },
  convert: { title: "Convert audio", icon: RefreshCw, text: "Turn an audio file into MP3, M4A, Opus, FLAC or WAV.", run: "Convert audio", doing: "Converting audio", empty: "Choose audio files to convert" },
  replace: { title: "Replace audio", icon: AudioLines, text: "Put a different soundtrack on a video.", run: "Replace audio", doing: "Replacing audio", empty: "Choose the video that needs new audio" },
  remove: { title: "Remove audio", icon: VolumeX, text: "Take out some or all audio tracks.", run: "Remove audio", doing: "Removing audio", empty: "Choose a video to remove audio from" },
  remux: { title: "Remux", icon: Package, text: "Change MKV to MP4, or pick tracks, without re-encoding video.", run: "Remux", doing: "Remuxing", empty: "Choose a video to remux" },
};
export interface Tool { id: string; group: string; title: string; text: string; icon: LucideIcon; words: string; op?: OpId; focus?: "subtitles" }
export const TOOLS: Tool[] = [
  { id: "replace", group: "Video", ...OPS.replace, words: "dub swap music soundtrack sync offset add audio", op: "replace" },
  { id: "remove", group: "Video", ...OPS.remove, words: "mute silent delete track strip", op: "remove" },
  { id: "extract", group: "Audio", ...OPS.extract, words: "rip save sound video to mp3 m4a", op: "extract" },
  { id: "convert", group: "Audio", ...OPS.convert, words: "mp3 m4a aac opus flac wav bitrate compress encode", op: "convert" },
  { id: "subs", group: "Subtitles", title: "Choose subtitle tracks", text: "Keep the languages you need and drop the rest.", icon: Captions, words: "srt captions remove language remux", op: "remux", focus: "subtitles" },
  { id: "remux", group: "General", ...OPS.remux, words: "container mkv mp4 mov webm change format rewrap", op: "remux" },
  { id: "inspect", group: "General", title: "Inspect a file", text: "See the tracks, languages and technical details inside.", icon: LayoutGrid, words: "info metadata codec details mediainfo" },
];
export const GROUPS = ["Video", "Audio", "Subtitles", "General"];
