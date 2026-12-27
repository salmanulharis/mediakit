import { AudioLines, Bookmark, Cpu, FolderCog, House, Layers, List, Palette, Replace, Settings, ListFilter, Layers2, AudioWaveform, BookMarked, CaptionsOff, Clapperboard, ClockArrowUp, FileOutput, Languages, ListMusic, ListTree, SlidersHorizontal, SlidersVertical, Stamp, Tags, TextCursorInput, Combine, Crop, FileVideo, Gauge, ImagePlay, Images, Info, Minimize2, Music, Package, RefreshCw, RotateCwSquare, Scaling, Scissors, VolumeX, type LucideIcon } from "lucide-react";
import type { Focus, OpId } from "./types";

export const OPS: Record<OpId, { title: string; icon: LucideIcon; text: string; run: string; batch: string; doing: string; empty: string }> = {
  extract: { title: "Extract audio", icon: Music, text: "Save the sound from a video as its own file.", run: "Extract audio", batch: "Extract", doing: "Extracting audio", empty: "Choose a video to extract audio from" },
  convert: { title: "Convert audio", icon: RefreshCw, text: "Turn the sound in an audio or video file into MP3, M4A, FLAC, WAV and more.", run: "Convert audio", batch: "Convert", doing: "Converting audio", empty: "Choose audio or video files to convert" },
  replace: { title: "Replace audio", icon: Replace, text: "Put a different soundtrack on a video, or add another language.", run: "Replace audio", batch: "Replace", doing: "Replacing audio", empty: "Choose the video that needs new audio" },
  remove: { title: "Remove audio", icon: VolumeX, text: "Take out some or all audio tracks.", run: "Remove audio", batch: "Remove audio from", doing: "Removing audio", empty: "Choose a video to remove audio from" },
  container: { title: "Change container", icon: Package, text: "Change the file format, such as MKV to MP4, without re\u2011encoding the video.", run: "Change container", batch: "Change", doing: "Changing container", empty: "Choose a video to change" },
  video: { title: "Edit video", icon: Clapperboard, text: "Cut, crop, resize, turn, compress and convert in one export.", run: "Export", batch: "Export", doing: "Exporting", empty: "Choose a video to edit" },
  merge: { title: "Join videos", icon: Combine, text: "Put several videos one after another in a single file.", run: "Join videos", batch: "Join", doing: "Joining videos", empty: "Choose the videos to join" },
  frames: { title: "Save pictures", icon: Images, text: "Save single frames or a series of them.", run: "Save pictures", batch: "Save pictures from", doing: "Saving pictures", empty: "Choose a video" },
  audio: { title: "Edit audio", icon: AudioWaveform, text: "Cut, clean up and level the sound of an audio or video file.", run: "Export", batch: "Save", doing: "Exporting audio", empty: "Choose an audio or video file to edit" },
  join: { title: "Join audio", icon: ListMusic, text: "Put several sound files one after another.", run: "Join audio", batch: "Join", doing: "Joining audio", empty: "Choose the audio files to join" },
  mix: { title: "Mix audio", icon: SlidersVertical, text: "Combine voices, music and other tracks, and line them up.", run: "Export mix", batch: "Mix", doing: "Mixing", empty: "Choose a video or audio files to mix" },
  streams: { title: "Stream manager", icon: ListTree, text: "Reorder, rename, add, replace and remove tracks. The picture is never re\u2011encoded.", run: "Save file", batch: "Save", doing: "Saving tracks", empty: "Choose a file to see its tracks" },
  track: { title: "Extract subtitles", icon: FileOutput, text: "Save subtitle tracks as their own files.", run: "Extract subtitles", batch: "Extract", doing: "Extracting", empty: "Choose a video with subtitles" },
  text: { title: "Edit subtitles", icon: TextCursorInput, text: "Change words and times, then save or put them into a video.", run: "Save subtitles", batch: "Save", doing: "Saving", empty: "Choose a subtitle file, or a video with subtitles" },
};
export interface Tool { id: string; group: string; title: string; text: string; icon: LucideIcon; words: string; op?: OpId; focus?: Focus }
export const TOOLS: Tool[] = [
  { id: "cut", group: "Video", title: "Cut video", text: "Keep only the parts you want.", icon: Scissors, words: "trim split shorten clip segment lossless", op: "video", focus: "cut" },
  { id: "crop", group: "Video", title: "Crop video", text: "Cut away the edges, or make it square or upright.", icon: Crop, words: "aspect ratio 9:16 16:9 1:1 4:5 reel shorts black bars", op: "video", focus: "crop" },
  { id: "resize", group: "Video", title: "Resize video", text: "Change the picture size, such as 4K to 1080p.", icon: Scaling, words: "resolution scale 1080p 720p 480p 2160p dimensions", op: "video", focus: "size" },
  { id: "turn", group: "Video", title: "Turn or mirror", text: "Fix sideways video, or flip it.", icon: RotateCwSquare, words: "rotate flip 90 180 270 orientation upside down", op: "video", focus: "turn" },
  { id: "speed", group: "Video", title: "Change speed", text: "Slow motion or fast forward, with natural voices.", icon: Gauge, words: "slow fast timelapse pitch tempo", op: "video", focus: "speed" },
  { id: "filters", group: "Video", title: "Filters and colour", text: "Correct colours, sharpen, reduce noise, steady shaky video, blur and more.", icon: Palette, words: "brightness contrast saturation exposure lut cube grade vignette grain stabilize deinterlace fade freeze reverse border effect", op: "video", focus: "filters" },
  { id: "overlay", group: "Video", title: "Add a logo or text", text: "Put a picture, words or a running clock on top of the video.", icon: Layers2, words: "watermark overlay title caption timestamp timecode malayalam image png", op: "video", focus: "overlay" },
  { id: "merge", group: "Video", ...OPS.merge, words: "merge combine concat append", op: "merge" },
  { id: "compress", group: "Video", title: "Compress video", text: "Make a video smaller, or fit it to a file size.", icon: Minimize2, words: "reduce size mb target shrink email whatsapp quality", op: "video", focus: "compress" },
  { id: "convertvideo", group: "Video", title: "Convert video", text: "Change to H.264, H.265, AV1 and other formats.", icon: FileVideo, words: "transcode mp4 mkv mov webm avi ts hevc h265 codec encoder vp9 prores", op: "video", focus: "convert" },
  { id: "gif", group: "Video", title: "Make a GIF", text: "Turn a short part into a looping animation.", icon: ImagePlay, words: "animation loop meme", op: "video", focus: "gif" },
  { id: "images", group: "Video", title: "Save pictures", text: "Save one frame, or one every few seconds.", icon: Images, words: "frame screenshot still png jpg jpeg webp extract image thumbnail", op: "video", focus: "images" },
  { id: "editaudio", group: "Audio", ...OPS.audio, text: "Trim, split and remove parts on a waveform. Change volume, speed and pitch.", words: "trim cut waveform split fade reverse tempo pitch speed volume", op: "audio", focus: "edit" },
  { id: "enhance", group: "Audio", title: "Enhance audio", text: "Even out loudness, shape the tone and reduce steady noise.", icon: SlidersHorizontal, words: "normalize loudness lufs equalizer eq bass treble noise reduction compressor limiter de-esser filter clean gain", op: "audio", focus: "enhance" },
  { id: "soundfilters", group: "Audio", title: "Sound filters", text: "Build a chain of equalizer, noise, stereo and voice filters, and listen while you change it.", icon: ListFilter, words: "parametric eq gate exciter phase invert width channels headphones chorus repair clicks hum chain preset", op: "audio", focus: "chain" },
  { id: "silence", group: "Audio", title: "Remove silence", text: "Find quiet gaps, check them on the waveform, then shorten or remove them.", icon: AudioLines, words: "gap pause quiet trim dead air", op: "audio", focus: "silence" },
  { id: "mix", group: "Audio", ...OPS.mix, words: "music background ducking volume tracks combine layer solo mute", op: "mix" },
  { id: "dub", group: "Audio", title: "Add a dubbed track", text: "Line up a new voice track with the video, compare, and keep both languages.", icon: Languages, words: "dub dubbing language voice sync offset malayalam translate second audio", op: "mix", focus: "dub" },
  { id: "joinaudio", group: "Audio", ...OPS.join, words: "merge combine concat crossfade gap append", op: "join" },
  { id: "replace", group: "Audio", ...OPS.replace, words: "dub swap music soundtrack sync offset add audio language track", op: "replace" },
  { id: "remove", group: "Audio", ...OPS.remove, words: "mute silent delete track strip", op: "remove" },
  { id: "extract", group: "Audio", ...OPS.extract, words: "rip save sound video to mp3 m4a", op: "extract" },
  { id: "convert", group: "Audio", ...OPS.convert, words: "mp3 m4a aac opus ogg flac alac wav bitrate compress encode", op: "convert" },
  { id: "subs", group: "Subtitles", title: "Choose subtitle tracks", text: "Keep the languages you need and drop the rest.", icon: CaptionsOff, words: "srt captions remove language remux", op: "container", focus: "subtitles" },
  { id: "editsubs", group: "Subtitles", ...OPS.text, words: "srt vtt ass ssa cue text translate split merge replace spelling caption", op: "text", focus: "edit" },
  { id: "syncsubs", group: "Subtitles", title: "Synchronize subtitles", text: "Move or stretch the times until the words match the speech.", icon: ClockArrowUp, words: "delay offset shift timing early late sync stretch 23.976 25 fps", op: "text", focus: "sync" },
  { id: "burn", group: "Subtitles", title: "Burn in subtitles", text: "Draw subtitles onto the picture, so they show everywhere.", icon: Stamp, words: "hardcode hardsub font style malayalam open captions", op: "video", focus: "burn" },
  { id: "extractsubs", group: "Subtitles", ...OPS.track, words: "rip save srt ass vtt sup export", op: "track" },
  { id: "streams", group: "General", ...OPS.streams, words: "track language default forced order rename attachment font delay remux mux demux", op: "streams" },
  { id: "container", group: "General", ...OPS.container, words: "remux mkv mp4 mov webm change format rewrap", op: "container" },
  { id: "details", group: "General", title: "Edit details", text: "Change the title, artist, album and cover, or remove them.", icon: Tags, words: "metadata tags id3 artwork cover year genre comment copyright", op: "streams", focus: "details" },
  { id: "chapters", group: "General", title: "Edit chapters", text: "Add, rename, move, import and export chapters.", icon: BookMarked, words: "chapter marks youtube timestamps", op: "streams", focus: "chapters" },
  { id: "inspect", group: "General", title: "Inspect a file", text: "See the tracks, languages and technical details inside.", icon: Info, words: "info metadata codec details mediainfo" },
];
export const tool = (id: string) => TOOLS.find((t) => t.id === id)!;
/** The same icon for a page in the sidebar and in the search. */
export const PAGE_ICON = { home: House, tools: Layers, presets: Bookmark, run: FolderCog, queue: List, settings: Settings, engine: Cpu };
export const GROUPS = ["Video", "Audio", "Subtitles", "General"];
