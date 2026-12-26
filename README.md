<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="design/brand/logo-dark.svg">
    <img src="design/brand/logo-light.svg" alt="MediaKit" width="340">
  </picture>
</p>

<p align="center">A modern, lightweight, offline-first multimedia toolkit for Windows.</p>

MediaKit extracts, converts, replaces and removes audio in media files, and changes containers without re-encoding the video. Before anything runs, it shows what will happen to every track. Your files never leave your computer.

![Replacing the audio of a video while keeping the original tracks](docs/screenshots/replace-audio.png)

## Status

Version 0.1.0, in active development. The audio tools below work and are covered by integration tests. There is no installer or packaged download yet, so you need to build the app from source. [STATUS.md](STATUS.md) lists what has and hasn't been tested.

## Features

- **Extract audio:** save one or more tracks as an exact copy, or convert them.
- **Convert audio:** MP3, M4A (AAC), Opus, OGG (Vorbis), FLAC, ALAC and WAV, from audio or video files.
- **Replace audio:** add one or more new tracks with a language, name and sync offset. Keep or remove the originals.
- **Remove audio:** take out selected tracks or all of them.
- **Change container:** move between MKV, MP4, MOV and WebM where the formats allow it. Video is never re-encoded, and tracks that don't fit are never dropped without asking.
- **Inspect files:** see tracks, languages, codecs, bitrates and chapters.
- **Batches and queue:** run one to three jobs at once, with live progress, cancel and retry.
- **Safe output:** source files are never modified and existing files are never replaced. Every result is checked before it gets its final name.
- **Light, dark and system themes**, with keyboard shortcuts.

| Inspect a file | Change container | Queue, dark theme |
| --- | --- | --- |
| ![File details](docs/screenshots/inspect.png) | ![Change container](docs/screenshots/change-container.png) | ![Queue](docs/screenshots/queue-dark.png) |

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
```

The tests generate their own media and need FFmpeg on `PATH`. The app test also needs a finished release build.

| Path | Contents |
| --- | --- |
| `src/` | Interface |
| `src-tauri/src/` | Backend: engine discovery, planning, queue, output safety |
| `src-tauri/tests/`, `tests/` | Integration tests |
| `design/` | Brand assets and the earlier interactive prototype |
| `docs/architecture.md` | How MediaKit works, and why |

## Technology

Tauri 2, Rust, React, TypeScript, Vite and Tailwind CSS. FFmpeg and FFprobe run as separate programs.

## Known limitations

- Windows only.
- The queue is not kept after the app closes.
- Styled (ASS) subtitles lose their styling in MP4 and MOV.
- Extracting a track that starts late drops the silence before it.
- Raw AC3 and DTS files can't store a title or language. MKA can.
- DTS, TrueHD, E-AC3, ProRes and image subtitles have rules in place but haven't been tested with real files.
- There is no video conversion, hardware encoding or playback.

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
