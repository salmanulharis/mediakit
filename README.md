<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="design/brand/logo-dark.svg">
    <img src="design/brand/logo-light.svg" alt="MediaKit" width="340">
  </picture>
</p>

<p align="center">A modern, lightweight, offline-first multimedia toolkit for Windows.</p>

<p align="center"><a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-3600F5" alt="Licence: MIT"></a></p>

MediaKit edits, converts and compresses video, edits and mixes audio, edits subtitles, and rearranges the tracks inside a file. Before anything runs, it shows what will happen to every track. Your files never leave your computer.

## Download for Windows

**[Download Windows Installer](https://github.com/salmanulharis/mediakit/releases/download/v0.9.0-beta.1/MediaKit-0.9.0-beta.1-Setup-x64.exe)** (recommended, 6 MB)

[Download Portable ZIP](https://github.com/salmanulharis/mediakit/releases/download/v0.9.0-beta.1/MediaKit-0.9.0-beta.1-Portable-x64.zip) | [All Releases](https://github.com/salmanulharis/mediakit/releases)

This is version 0.9.0-beta.1, a beta for 64-bit Windows. It isn't code-signed, so Windows will probably warn you before the first start. The [release page](https://github.com/salmanulharis/mediakit/releases/tag/v0.9.0-beta.1) has installation steps, checksums and known limitations.

MediaKit needs FFmpeg, which isn't included. It uses the one you have, or offers to download it.

![Cutting a video into two parts](docs/screenshots/edit-video.png)

## Status

Version 0.9.0-beta.1, in active development. The tools below work and are covered by integration tests. This beta is published as a pre-release, and there is no stable release yet. [STATUS.md](STATUS.md) lists what has and hasn't been tested.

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
- **Filters:** 30 for the picture and 30 for sound, such as colour, lookup tables, sharpening, noise, stabilising, blur, equalizer and compressor. Stack them in any order, compare before and after, and save the chain.
- **Overlays:** drag a logo, text or a running clock onto the picture, with opacity and a time range.
- **Presets and workflows:** 20 built-in presets, and your own made from current settings or step by step. All steps go into one export. Share them as a file.
- **Many files at once:** one preset for a whole folder, with other settings for single files and a name pattern such as `{index:2} {name} {resolution}`.
- **Search everything:** press Ctrl+K and type a tool, a preset or a request such as "compress to 25 MB" or "extract malayalam audio". It opens the right tool with the settings filled in, and never starts anything.
- **Expert settings, if you want them:** options of the chosen encoder, 150 technical filters, the exact command, and a searchable list of what your FFmpeg can do.
- **Extract subtitles:** text tracks as SRT, WebVTT or ASS.
- **Extract audio:** save one or more tracks as an exact copy, or convert them. A track can be lined up with the video, ready for dubbing.
- **Convert audio:** MP3, M4A (AAC), Opus, OGG (Vorbis), FLAC, ALAC and WAV, from audio or video files.
- **Replace audio:** add one or more new tracks with a language, name and sync offset. Keep or remove the originals.
- **Remove audio:** take out selected tracks or all of them.
- **Change container:** move between MKV, MP4, MOV and WebM where the formats allow it. This tool never re-encodes video, and tracks that don't fit are never dropped without asking.
- **Inspect files:** see tracks, languages, codecs, bitrates and chapters.
- **Queue and history:** one to three jobs at once, with live progress, pause, reorder, change, copy and retry. Waiting jobs are still there after a restart, and wait for you to start them.
- **Safe output:** source files are never modified and existing files are never replaced. Every result is checked before it gets its final name.
- **Media engine without setup work:** MediaKit finds an installed FFmpeg. Without one, it downloads a tested build after you agree, checks it, and can repair or remove it.
- **Installed or portable:** the portable version keeps settings, history and engine in its own folder.
- **Light, dark and system themes**, with keyboard shortcuts.

| Crop, dark theme | Compare a sample | Replace audio |
| --- | --- | --- |
| ![Cropping a video to an upright shape](docs/screenshots/crop-dark.png) | ![Original and new version side by side](docs/screenshots/sample.png) | ![Replacing the audio of a video](docs/screenshots/replace-audio.png) |

| Add a dubbed track | Find silence | Edit subtitles |
| --- | --- | --- |
| ![A new voice track lined up with a video](docs/screenshots/dubbing.png) | ![Quiet gaps marked on a waveform](docs/screenshots/silence.png) | ![Editing Malayalam subtitles on a timeline](docs/screenshots/subtitles.png) |

| Overlays | One preset for many files | Search |
| --- | --- | --- |
| ![A logo and Malayalam text on a filtered picture](docs/screenshots/overlays.png) | ![Four files with new names from a pattern](docs/screenshots/batch.png) | ![Searching for compress to 25 MB](docs/screenshots/search.png) |

The screenshots show generated demo media.

## Requirements

- 64-bit Windows with the WebView2 runtime. Development and testing used Windows 11.
- FFmpeg and FFprobe 5.1 or newer, from the same build. Testing used FFmpeg 9.0 and 9.1.

MediaKit doesn't include FFmpeg. It finds common installations, or you can choose the files in Settings. If there is none, MediaKit offers to download a fixed, checked build from gyan.dev (about 120 MB). It never downloads anything without being asked.

## Build from source

You need [Node.js](https://nodejs.org) 24 with Corepack, [Rust](https://rustup.rs) stable for MSVC, and the Visual Studio C++ build tools with a Windows SDK.

```
git clone https://github.com/salmanulharis/mediakit.git
cd mediakit
corepack pnpm install
corepack pnpm app:build
```

The app is created at `src-tauri\target\release\mediakit.exe`. `Open-MediaKit.cmd` starts it. On a computer with little free memory, set `CARGO_BUILD_JOBS=4` before building.

`corepack pnpm app:dist` also makes the installer and the portable ZIP. See [docs/distribution.md](docs/distribution.md).

## Development

```
corepack pnpm tauri dev          run with live reload
corepack pnpm build              check types and build the interface
corepack pnpm test:app           test the compiled app, including native dialogs
node tests/access.mjs            keyboard, names, contrast and scaling
node tests/endurance.mjs         repeated use, watching memory and processes
node tests/setup.mjs             first start without FFmpeg, and the engine settings
node tests/portable.mjs <folder> <zip>      the portable ZIP
node tests/installer.mjs <folder> [build]   setup, updates and removal, with a test copy of its own
```

In `src-tauri`:

```
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --test scenarios -- --test-threads 3
cargo test --test video
cargo test --test studio
cargo test --test flow -- --test-threads 3
cargo test --test formats
cargo test --test engines
```

The tests generate their own media and need FFmpeg on `PATH`. The app test also needs a finished release build.

| Path | Contents |
| --- | --- |
| `src/` | Interface |
| `src-tauri/src/` | Backend: engine discovery, planning, previews, queue, output safety |
| `src-tauri/tests/`, `tests/` | Integration tests |
| `design/` | Brand assets and the earlier interactive prototype |
| `docs/architecture.md` | How MediaKit works, and why |
| `docs/distribution.md` | Packaging, engine, updates, signing, data locations and licences |
| `docs/performance.md` | Measurements, and how to repeat them |
| `docs/feature-coverage.md` | What MediaKit offers of what FFmpeg can do |

## Technology

Tauri 2, Rust, React, TypeScript, Vite and Tailwind CSS. FFmpeg and FFprobe run as separate programs.

## Known limitations

- Windows only. The packages aren't signed, so Windows warns before the first start.
- Updates are built in, but not connected to a service yet.
- A job that was running when the app closed starts again from the beginning. The queue can be paused, a running job can't.
- Overlays and filters are shown while the preview is paused, not during playback. Use a sample to see them in motion.
- Requests in the search are understood in English, by fixed rules.
- Styled (ASS) subtitles lose their styling in MP4 and MOV.
- Extracting a track that starts late drops the silence before it, unless "Line up with video" is on.
- Raw AC3 and DTS files can't store a title or language. MKA can.
- DTS, TrueHD, E-AC3 and picture subtitles were tested with generated files only, not with files from discs or broadcasts.
- A fast cut starts at the keyframe before the chosen point. The app shows where that is.
- A file size target is an aim, not a promise. Very small targets can't be reached, and the app says so.
- HDR is kept only in 10-bit formats that support it. Otherwise it's converted to standard colour, and the app says so.
- Graphics card encoding was tested on one AMD computer. NVIDIA and Intel are detected but untested.
- Cropping, cutting, subtitles and tracks are edited one file at a time. Presets cover the rest for many files.
- Subtitles stored as pictures can be kept, moved or removed, but not turned into text.
- Burned-in subtitles are shown while the preview is paused, not during playback.
- Removing details clears the tags MediaKit shows. It isn't a guarantee that a file holds no personal information.
- Reverse works on up to 20 minutes of sound.
- Exports that set the loudness read the sound twice, which takes about two minutes for each hour of sound.

## Roadmap

- Wider testing of formats, FFmpeg versions, display scaling and screen readers
- A legal review of how FFmpeg is offered
- Code signing and an update service, then a stable release

## Contributing

Issues and suggestions are welcome, and code comes in through pull requests. The owner, [@salmanulharis](https://github.com/salmanulharis), has the final say on merges, product direction and official releases. [CONTRIBUTING.md](CONTRIBUTING.md) has the details.

## Licence

MediaKit's original source code is open source under the [MIT licence](LICENSE). Copyright (c) 2026 Salmanul Haris.

Two things are separate from it:

- **Third-party components** keep their own licences. FFmpeg isn't part of MediaKit, and has its own licence.
- **The MediaKit name and logo** are covered by [BRANDING.md](BRANDING.md). Forks are welcome, and published versions of your own should have their own name and logo.

## Acknowledgements

- [FFmpeg](https://ffmpeg.org), used as a separate program under the licence of its build
- [Tauri](https://tauri.app) and its dialog, opener and updater plugins (MIT or Apache 2.0)
- [React](https://react.dev), [Vite](https://vite.dev) and [Tailwind CSS](https://tailwindcss.com) (MIT)
- [Lucide](https://lucide.dev) icons (ISC)
- [TypeScript](https://www.typescriptlang.org) and [Playwright](https://playwright.dev), used in development (Apache 2.0)
- [Inter](https://rsms.me/inter/), used for the lettering in the logo (SIL Open Font License)

Licence texts are in [THIRD-PARTY-NOTICES.txt](src-tauri/THIRD-PARTY-NOTICES.txt). The complete dependency lists are in `pnpm-lock.yaml` and `src-tauri/Cargo.lock`.
