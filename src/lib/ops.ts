import { AudioLines, Captions, Clapperboard, Combine, Crop, FileVideo, Gauge, ImagePlay, Images, Info, Minimize2, Music, Package, RefreshCw, RotateCwSquare, Scaling, Scissors, VolumeX, type LucideIcon } from "lucide-react";
import type { Focus, OpId } from "./types";

export const OPS: Record<OpId, { title: string; icon: LucideIcon; text: string; run: string; batch: string; doing: string; empty: string }> = {
  extract: { title: "Extract audio", icon: Music, text: "Save the sound from a video as its own file.", run: "Extract audio", batch: "Extract", doing: "Extracting audio", empty: "Choose a video to extract audio from" },
  convert: { title: "Convert audio", icon: RefreshCw, text: "Turn the sound in an audio or video file into MP3, M4A, FLAC, WAV and more.", run: "Convert audio", batch: "Convert", doing: "Converting audio", empty: "Choose audio or video files to convert" },
  replace: { title: "Replace audio", icon: AudioLines, text: "Put a different soundtrack on a video, or add another language.", run: "Replace audio", batch: "Replace", doing: "Replacing audio", empty: "Choose the video that needs new audio" },
  remove: { title: "Remove audio", icon: VolumeX, text: "Take out some or all audio tracks.", run: "Remove audio", batch: "Remove audio from", doing: "Removing audio", empty: "Choose a video to remove audio from" },
  container: { title: "Change container", icon: Package, text: "Change the file format, such as MKV to MP4, without re\u2011encoding the video.", run: "Change container", batch: "Change", doing: "Changing container", empty: "Choose a video to change" },
  video: { title: "Edit video", icon: Clapperboard, text: "Cut, crop, resize, turn, compress and convert in one export.", run: "Export", batch: "Export", doing: "Exporting", empty: "Choose a video to edit" },
  merge: { title: "Join videos", icon: Combine, text: "Put several videos one after another in a single file.", run: "Join videos", batch: "Join", doing: "Joining videos", empty: "Choose the videos to join" },
  frames: { title: "Save pictures", icon: Images, text: "Save single frames or a series of them.", run: "Save pictures", batch: "Save pictures from", doing: "Saving pictures", empty: "Choose a video" },
};
export interface Tool { id: string; group: string; title: string; text: string; icon: LucideIcon; words: string; op?: OpId; focus?: Focus }
export const TOOLS: Tool[] = [
  { id: "cut", group: "Edit", title: "Cut video", text: "Keep only the parts you want.", icon: Scissors, words: "trim split shorten clip segment lossless", op: "video", focus: "cut" },
  { id: "crop", group: "Edit", title: "Crop video", text: "Cut away the edges, or make it square or upright.", icon: Crop, words: "aspect ratio 9:16 16:9 1:1 4:5 reel shorts black bars", op: "video", focus: "crop" },
  { id: "resize", group: "Edit", title: "Resize video", text: "Change the picture size, such as 4K to 1080p.", icon: Scaling, words: "resolution scale 1080p 720p 480p 2160p dimensions", op: "video", focus: "size" },
  { id: "turn", group: "Edit", title: "Turn or mirror", text: "Fix sideways video, or flip it.", icon: RotateCwSquare, words: "rotate flip 90 180 270 orientation upside down", op: "video", focus: "turn" },
  { id: "speed", group: "Edit", title: "Change speed", text: "Slow motion or fast forward, with natural voices.", icon: Gauge, words: "slow fast timelapse pitch tempo", op: "video", focus: "speed" },
  { id: "merge", group: "Edit", ...OPS.merge, words: "merge combine concat append", op: "merge" },
  { id: "compress", group: "Convert", title: "Compress video", text: "Make a video smaller, or fit it to a file size.", icon: Minimize2, words: "reduce size mb target shrink email whatsapp quality", op: "video", focus: "compress" },
  { id: "convertvideo", group: "Convert", title: "Convert video", text: "Change to H.264, H.265, AV1 and other formats.", icon: FileVideo, words: "transcode mp4 mkv mov webm avi ts hevc h265 codec encoder vp9 prores", op: "video", focus: "convert" },
  { id: "container", group: "Convert", ...OPS.container, words: "remux mkv mp4 mov webm change format rewrap", op: "container" },
  { id: "gif", group: "Convert", title: "Make a GIF", text: "Turn a short part into a looping animation.", icon: ImagePlay, words: "animation loop meme", op: "video", focus: "gif" },
  { id: "images", group: "Convert", title: "Save pictures", text: "Save one frame, or one every few seconds.", icon: Images, words: "frame screenshot still png jpg jpeg webp extract image thumbnail", op: "video", focus: "images" },
  { id: "replace", group: "Audio", ...OPS.replace, words: "dub swap music soundtrack sync offset add audio language track", op: "replace" },
  { id: "remove", group: "Audio", ...OPS.remove, words: "mute silent delete track strip", op: "remove" },
  { id: "extract", group: "Audio", ...OPS.extract, words: "rip save sound video to mp3 m4a", op: "extract" },
  { id: "convert", group: "Audio", ...OPS.convert, words: "mp3 m4a aac opus ogg flac alac wav bitrate compress encode", op: "convert" },
  { id: "subs", group: "Subtitles", title: "Choose subtitle tracks", text: "Keep the languages you need and drop the rest.", icon: Captions, words: "srt captions remove language remux", op: "container", focus: "subtitles" },
  { id: "inspect", group: "General", title: "Inspect a file", text: "See the tracks, languages and technical details inside.", icon: Info, words: "info metadata codec details mediainfo" },
];
export const tool = (id: string) => TOOLS.find((t) => t.id === id)!;
export const GROUPS = ["Edit", "Convert", "Audio", "Subtitles", "General"];
