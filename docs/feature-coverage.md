# Feature coverage

What MediaKit offers of what the installed FFmpeg can do. Counts were read by the app from FFmpeg 9.0 (Gyan full build) on the development computer. Another build gives other numbers. **Settings > Engine capabilities** shows the numbers for yours.

## Engine counts

| Part | In the engine | In MediaKit |
| --- | --- | --- |
| Filters | 579 | 81 behind MediaKit's own controls, 150 with technical controls, 342 for reference only, 6 unresolved |
| Encoders | 241 | 34 used by the export settings |
| Decoders | 554 | Chosen by FFmpeg for each file, on the CPU |
| Formats | 184 saved, 366 opened | The file types listed below |

- **Own controls** means the filter is part of a tool, with names, ranges and checks written for it. The 81 filters stand behind 30 picture filters, 30 sound filters and the editing tools.
- **Technical controls** are made from what FFmpeg reports about a filter: 845 settings can be changed, 106 can't. MediaKit checks type and range, but not whether the result makes sense. Only filters with one input and one output are offered, and none that open files or change timing.
- **Reference only** filters are listed but can't be used. They need several inputs, open files, only analyse, or need special hardware.
- **Unresolved** filters are listed by FFmpeg, but their description couldn't be read.

Being listed only means that a part was compiled in. **Test on this computer** runs an encoder or filter on a short signal to see if it works.

## Features

Status: **Yes**, tested with generated media. **Partly**, see the note. **Engine only**, FFmpeg can do it and MediaKit doesn't offer it. **No**, not available. **Untested**, built but not verified.

| Area | Feature | Status | Note |
| --- | --- | --- | --- |
| Video | Cut, crop, resize, turn, speed, join, GIF, frames | Yes | |
| Video | H.264, H.265, AV1, VP9, ProRes, MPEG-4 | Yes | Quality, bitrate or target size |
| Video | Colour: brightness, exposure, temperature, white balance, hue, vibrance, balance, curves, black and white, sepia, negative, lookup tables | Yes | |
| Video | Sharpen, noise reduction, banding, deinterlace, stabilise, smoother motion | Yes | Stabilising reads the video twice. Smoother motion is slow |
| Video | Blur, pixelate, vignette, grain, border, corners, fades, freeze, reverse | Yes | Reverse holds the video in memory, so its length is limited |
| Video | Black bar detection | Yes | |
| Video | Picture, text and clock overlays | Yes | Placed by dragging. Shown while paused, not during playback |
| Video | HDR | Partly | Kept in 10-bit formats, or converted to standard colour. Dolby Vision data isn't kept |
| Video | Chroma key, picture in picture, side by side | Engine only | Single-input keying filters are technical filters |
| Video | Transitions between joined videos | Engine only | |
| Video | Object removal, upscaling with AI, tracking | No | |
| Video | Graphics encoding, AMD | Yes | H.264 and H.265, 8-bit |
| Video | Graphics encoding, NVIDIA and Intel | Untested | No such hardware was available |
| Audio | Trim, split, join, silence, speed, pitch, mix, dub, ducking | Yes | |
| Audio | Equalizer, compressor, gate, limiter, de-esser, exciter, noise, clicks, clipping | Yes | Conventional filters, not AI |
| Audio | Channels, width, balance, phase, echo, chorus, flanger, phaser, tremolo, vibrato | Yes | |
| Audio | Loudness: measured, estimated and target | Yes | Exports still measure first, then set the level |
| Audio | Spectrum | Yes | Sounds over 10 minutes are sampled at even distances |
| Audio | Voice separation, transcription | No | |
| Subtitles | Edit, synchronise, burn in, add as a track, extract | Yes | SRT, WebVTT, ASS |
| Subtitles | Picture subtitles to text | No | They can be kept, moved or removed |
| Tracks | Order, names, languages, flags, offsets, details, cover art, chapters | Yes | |
| Tracks | DTS, TrueHD, E-AC3 | Untested | Rules exist, no test media |
| Filter chains | Add, reorder, switch off, duplicate, bypass, undo, time ranges, save | Yes | A list, not a node graph |
| Presets | 20 built in, own presets, favourites, copy, edit, import, export | Yes | Tracks are found again in each file |
| Workflows | Several steps in one export | Yes | One video encode at most. No conditions or scripts |
| Batches | Folders with subfolders, file types, own settings per file, name patterns | Yes | |
| Search | Ctrl+K, plain requests, favourites, recent | Yes | Fixed rules in English. Never starts a job |
| Queue | Kept after closing, history, order, pause, change, copy, retry | Yes | An interrupted job starts from the beginning |
| Queue | Pausing a running job | No | Pausing holds back the jobs that wait |
| Expert | Command preview, encoder settings, technical filters | Yes | No free-form commands, on purpose |
| Other | Streaming, capture devices, network sources, discs | Engine only | MediaKit only opens local files |
