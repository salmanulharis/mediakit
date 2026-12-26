import { AudioLines, Captions, LayoutGrid, Music, Package, RefreshCw, VolumeX, type LucideIcon } from "lucide-react";
import type { OpId } from "./types";

export const OPS: Record<OpId, { title: string; icon: LucideIcon; text: string; run: string; batch: string; doing: string; empty: string }> = {
  extract: { title: "Extract audio", icon: Music, text: "Save the sound from a video as its own file.", run: "Extract audio", batch: "Extract", doing: "Extracting audio", empty: "Choose a video to extract audio from" },
  convert: { title: "Convert audio", icon: RefreshCw, text: "Turn the sound in an audio or video file into MP3, M4A, FLAC, WAV and more.", run: "Convert audio", batch: "Convert", doing: "Converting audio", empty: "Choose audio or video files to convert" },
  replace: { title: "Replace audio", icon: AudioLines, text: "Put a different soundtrack on a video, or add another language.", run: "Replace audio", batch: "Replace", doing: "Replacing audio", empty: "Choose the video that needs new audio" },
  remove: { title: "Remove audio", icon: VolumeX, text: "Take out some or all audio tracks.", run: "Remove audio", batch: "Remove audio from", doing: "Removing audio", empty: "Choose a video to remove audio from" },
  container: { title: "Change container", icon: Package, text: "Change the file format, such as MKV to MP4, without re\u2011encoding the video.", run: "Change container", batch: "Change", doing: "Changing container", empty: "Choose a video to change" },
};
export interface Tool { id: string; group: string; title: string; text: string; icon: LucideIcon; words: string; op?: OpId; focus?: "subtitles" }
export const TOOLS: Tool[] = [
  { id: "replace", group: "Video", ...OPS.replace, words: "dub swap music soundtrack sync offset add audio language track", op: "replace" },
  { id: "remove", group: "Video", ...OPS.remove, words: "mute silent delete track strip", op: "remove" },
  { id: "container", group: "Video", ...OPS.container, words: "remux mkv mp4 mov webm change format rewrap", op: "container" },
  { id: "extract", group: "Audio", ...OPS.extract, words: "rip save sound video to mp3 m4a", op: "extract" },
  { id: "convert", group: "Audio", ...OPS.convert, words: "mp3 m4a aac opus ogg flac alac wav bitrate compress encode", op: "convert" },
  { id: "subs", group: "Subtitles", title: "Choose subtitle tracks", text: "Keep the languages you need and drop the rest.", icon: Captions, words: "srt captions remove language remux", op: "container", focus: "subtitles" },
  { id: "inspect", group: "General", title: "Inspect a file", text: "See the tracks, languages and technical details inside.", icon: LayoutGrid, words: "info metadata codec details mediainfo" },
];
export const GROUPS = ["Video", "Audio", "Subtitles", "General"];
