<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="design/brand/logo-dark.svg">
    <img src="design/brand/logo-light.svg" alt="MediaKit" width="340">
  </picture>
</p>

<p align="center">A modern, lightweight, offline-first multimedia toolkit for Windows.</p>

MediaKit edits, converts and compresses video, edits and mixes audio, edits subtitles, and rearranges the tracks inside a file. Before anything runs, it shows what will happen to every track. Your files never leave your computer.

![Cutting a video into two parts](docs/screenshots/edit-video.png)

## Status

Version 0.1.0, in active development. The tools below work and are covered by integration tests. There is no installer or packaged download yet, so you need to build the app from source. [STATUS.md](STATUS.md) lists what has and hasn't been tested.

## Features

- **Edit video:** cut one or more parts, crop, resize, rotate, mirror and change speed. All edits go into one export, so the video is encoded only once.
- **Cut without quality loss:** Fast cutting copies the video and starts at a keyframe. Precise cutting starts exactly where you choose.
- **Convert and compress:** H.264, H.265, AV1, VP9, ProRes and MPEG-4 in MP4, MKV, MOV, WebM, AVI and MPEG-TS, by quality, by bitrate or to a file size.
- **Try a sample:** encode 5 or 10 seconds and compare it with the original before the full export.
- **Preview:** play and step through the video, with a thumbnail timeline. Files the window can't play are shown through FFmpeg.
- **Join videos:** without re-encoding when the files match, otherwise converted to one size and frame rate.
- **GIFs and pictures:** make a GIF, or save one frame, one every few seconds, or all of them.
- **Graphics card encoding:** offered only after a short test shows that it works. Decoding stays on the CPU.
- **Edit audio:** select, trim, split, reorder and remove parts on a waveform. Listen to the result or the original at any time, with undo.
- **Improve sound:** loudness to a target (measured first), peak level, 10-band equalizer with your own saved curves, compressor, limiter, reduction of steady noise, fades, echo, balance, speed and pitch. These are ordinary filters, not AI.
- **Remove silence:** see the quiet gaps on the waveform before you shorten or remove them, or mute them and keep the timing.
- **Join audio:** with a crossfade or silence in between, or without re-encoding when the files match.
- **Mix and dub:** line up new voice or music tracks with a video, use mute and solo, and lower music under speech. Export one mix, or keep every language as its own track.
- **Edit subtitles:** SRT, WebVTT and ASS files, or text tracks inside a video. Change text and times on the timeline, move or stretch everything, find and replace, and fix overlaps.
- **Burn in subtitles:** choose the font, size, colours and position. MediaKit suggests a font that has every letter, and complex scripts such as Malayalam are shaped correctly.
- **Manage tracks:** reorder, add, remove, rename and shift tracks, set languages and defaults, and edit details, cover art, attachments and chapters without re-encoding.
- **Extract subtitles:** text tracks as SRT, WebVTT or ASS.
- **Extract audio:** save one or more tracks as an exact copy, or convert them. A track can be lined up with the video, ready for dubbing.
- **Convert audio:** MP3, M4A (AAC), Opus, OGG (Vorbis), FLAC, ALAC and WAV, from audio or video files.
- **Replace audio:** add one or more new tracks with a language, name and sync offset. Keep or remove the originals.
- **Remove audio:** take out selected tracks or all of them.
- **Change container:** move between MKV, MP4, MOV and WebM where the formats allow it. This tool never re-encodes video, and tracks that don't fit are never dropped without asking.
- **Inspect files:** see tracks, languages, codecs, bitrates and chapters.
- **Batches and queue:** run one to three jobs at once, with live progress, cancel and retry.
- **Safe output:** source files are never modified and existing files are never replaced. Every result is checked before it gets its final name.
- **Light, dark and system themes**, with keyboard shortcuts.

| Crop, dark theme | Compare a sample | Replace audio |
| --- | --- | --- |
| ![Cropping a video to an upright shape](docs/screenshots/crop-dark.png) | ![Original and new version side by side](docs/screenshots/sample.png) | ![Replacing the audio of a video](docs/screenshots/replace-audio.png) |

| Add a dubbed track | Find silence | Edit subtitles |
| --- | --- | --- |
| ![A new voice track lined up with a video](docs/screenshots/dubbing.png) | ![Quiet gaps marked on a waveform](docs/screenshots/silence.png) | ![Editing Malayalam subtitles on a timeline](docs/screenshots/subtitles.png) |

The screenshots show generated demo media.

## Requirements

- 64-bit Windows with the WebView2 runtime. Development and testing used Windows 11.
- FFmpeg and FFprobe from the same build. Testing used FFmpeg 9.0.

MediaKit does not include or download FFmpeg. Install it yourself, for example with `winget install Gyan.FFmpeg`. MediaKit finds common installations, or you can choose the location in Settings.

## Build from source

You need [Node.js](https://nodejs.org) 24 with Corepack, [Rust](https://rustup.rs) stable for MSVC, and the Visual Studio C++ build tools with a Windows SDK.

```
git clone https://github.com/salmanulharis/mediakit.git
cd mediakit
corepack pnpm install
corepack pnpm app:build
```

The app is created at `src-tauri\target\release\mediakit.exe`. `Open-MediaKit.cmd` starts it. On a computer with little free memory, set `CARGO_BUILD_JOBS=4` before building.

## Development

```
corepack pnpm tauri dev          run with live reload
corepack pnpm build              check types and build the interface
corepack pnpm test:app           test the compiled app, including native dialogs
```

In `src-tauri`:

```
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --test scenarios -- --test-threads 3
cargo test --test video
cargo test --test studio
```

The tests generate their own media and need FFmpeg on `PATH`. The app test also needs a finished release build.

| Path | Contents |
| --- | --- |
| `src/` | Interface |
| `src-tauri/src/` | Backend: engine discovery, planning, previews, queue, output safety |
| `src-tauri/tests/`, `tests/` | Integration tests |
| `design/` | Brand assets and the earlier interactive prototype |
| `docs/architecture.md` | How MediaKit works, and why |

## Technology

Tauri 2, Rust, React, TypeScript, Vite and Tailwind CSS. FFmpeg and FFprobe run as separate programs.

## Known limitations

- Windows only.
- The queue is not kept after the app closes.
- Styled (ASS) subtitles lose their styling in MP4 and MOV.
- Extracting a track that starts late drops the silence before it, unless "Line up with video" is on.
- Raw AC3 and DTS files can't store a title or language. MKA can.
- DTS, TrueHD, E-AC3 and image subtitles have rules in place but haven't been tested with real files.
- A fast cut starts at the keyframe before the chosen point. The app shows where that is.
- A file size target is an aim, not a promise. Very small targets can't be reached, and the app says so.
- HDR is kept only in 10-bit formats that support it. Otherwise it's converted to standard colour, and the app says so.
- Graphics card encoding was tested on one AMD computer. NVIDIA and Intel are detected but untested.
- Cropping, cutting, sound effects, subtitles and tracks are edited one file at a time.
- Subtitles stored as pictures can be kept, moved or removed, but not turned into text.
- Burned-in subtitles are shown while the preview is paused, not during playback.
- Removing details clears the tags MediaKit shows. It isn't a guarantee that a file holds no personal information.
- Reverse works on up to 20 minutes of sound.
- Measuring loudness takes about two minutes for each hour of sound.

## Roadmap

- Wider testing of formats, FFmpeg versions, display scaling and screen readers
- Choice of a project licence, and a review of FFmpeg licensing for distribution
- Signed installer

## Licence

No licence has been chosen for MediaKit yet. The source is published for viewing, and all rights are reserved until a licence is added. Third-party components keep their own licences.

## Acknowledgements

- [FFmpeg](https://ffmpeg.org), used as a separately installed program under the licence of the build you install
- [Tauri](https://tauri.app) and its dialog and opener plugins (MIT or Apache 2.0)
- [React](https://react.dev), [Vite](https://vite.dev) and [Tailwind CSS](https://tailwindcss.com) (MIT)
- [Lucide](https://lucide.dev) icons (ISC)
- [TypeScript](https://www.typescriptlang.org) and [Playwright](https://playwright.dev), used in development (Apache 2.0)
- [Inter](https://rsms.me/inter/), used for the lettering in the logo (SIL Open Font License)

The complete dependency lists are in `pnpm-lock.yaml` and `src-tauri/Cargo.lock`.
