# Status

Version 0.9.0-beta.1, published as a [beta pre-release](https://github.com/salmanulharis/mediakit/releases/tag/v0.9.0-beta.1) with an installer and a portable ZIP. There is no stable release yet.

## Implemented and tested

- Extract, convert, replace, remove audio, and change container, on single files and batches
- Video editor: cut (fast and precise, several parts), crop, resize, rotate, mirror, speed, all in one encode
- Convert and compress: H.264, H.265, AV1, VP9 and others, by quality, bitrate or target size with two passes
- Join videos by copying when they match, or by converting to one size, frame rate and sound layout
- GIFs, single frames and frame series
- Preview: direct playback, FFmpeg fallback, timeline, frame steps, 5 or 10 second samples with comparison
- AMD graphics encoding (H.264 and H.265, 8-bit), with a visible switch to the CPU if it fails in Automatic
- Audio editor: waveform, selection, trim, split, reorder, silence, volume, loudness, equalizer, effects, speed and pitch, with undo
- Joining audio, with crossfade or silence, or by copying
- Mixing and dubbing on a timeline, with offsets, mute, solo, ducking, and separate tracks or one mix
- Subtitle editor (SRT, WebVTT, ASS), synchronizing, and saving as a file or into the video
- Burned-in subtitles. Malayalam conjuncts and chillu letters were checked by eye in an exported frame
- Stream manager: track order, names, languages, flags, offsets, attachments, details, cover art and chapters
- 30 picture filters and 30 sound filters in chains that can be reordered, switched off, limited in time and saved
- Overlays: pictures, text (also Malayalam) and a clock, dragged and resized on the picture
- Presets and workflows: built in or your own, with import and export. Imported files are checked as untrusted data
- Batches: folders, subfolders, file types, own settings per file, name patterns
- Search with Ctrl+K, including 13 kinds of plain requests. Nothing starts from a search
- Engine capabilities: read once per FFmpeg version, searchable, with a real test on demand
- Expert settings for encoders and technical filters, checked for type and range
- Queue with one to three jobs at once, progress, cancel, retry, order, pause, copy and crash cleanup
- Queue and history after a restart: a job cut off by a crash is marked as interrupted, and nothing starts by itself
- One set of controls, sliders, menus and footers for every tool, in light and dark, from 720 by 540 to 1920 by 1080
- File safety: sources unchanged, existing files never replaced, results checked before they get their name
- Media engine: found, chosen, or downloaded after a click and checked by size and SHA-256. Cancelling, lost connections, wrong files, a crash in the middle, damage, repair, update and removal were tested with stand-in programs, and one full setup with the real download
- Installer, for the current user: a clean install, an update from an older test version, refusing an older one, closing a running copy, and removal with and without the data
- Portable ZIP: Malayalam and long paths, moving the folder, and a folder that can't be changed
- App updates against a local service with disposable keys: wrong signatures, an old version named as new, lost connections, cancelling, a running job, and a real update that keeps settings, presets and history
- Native window controls, file and folder dialogs, Open file and Open folder, themes, saved settings, engine detection
- Integration scenarios for processing and safety (`src-tauri/tests/scenarios.rs`, `video.rs`, `studio.rs`, `flow.rs`, `formats.rs`, `engines.rs`) and for the compiled app (`tests/app.mjs`, `editor.mjs`, `studio.mjs`, `flow.mjs`, `batch.mjs`, `access.mjs`, `endurance.mjs`, `setup.mjs`, `portable.mjs`, `installer.mjs`)
- Less common media, generated: DTS, E-AC3 and TrueHD in 5.1, Blu-ray and DVD picture subtitles, HDR10, uneven frame times, turned pictures, damaged files, odd names, paths over 260 characters
- A full disk and a crashing FFmpeg, with a stand-in engine that fails while it writes. Nothing is left behind, and a retry works
- Keyboard use, a name on every control, and focus that returns after a dialog

## Implemented, not fully tested

- Dragging files from Explorer: the app's handler was tested with a simulated drop, not a real mouse drag
- NVIDIA and Intel graphics encoding: detected by a test encode, but no such hardware was available
- Long and 4K video: tested with a generated 65-minute video and 15 seconds of 4K, not with real films
- Real speech and music: levels, timing and formats were measured on generated sound, but how the effects sound on recordings was not judged
- DTS, TrueHD, E-AC3 and picture subtitles from real discs. Dolby Atmos, DTS:X and Dolby Vision were not tested at all
- Setup on a freshly installed Windows, on Windows 10 and on Windows on ARM. The tests ran on the development computer with separate folders
- A computer without WebView2: the message at the start was tested by hiding WebView2 from MediaKit, but not its installation by setup
- Screen readers. High contrast and display scaling were simulated in the web view, not set in Windows

## Measured on the development computer

| | |
| --- | --- |
| Start, first picture | 0.8 s, or 1 s with an empty profile |
| Memory with nothing open | 180 MB private, 360 MB working set, WebView2 included |
| Idle | under 0.5% of one core |
| 500 files, all details read | 11.5 s, with 300 MB of private memory |
| One hour of sound, whole waveform | 4 s |

[docs/performance.md](docs/performance.md) has the full comparison with the version before, the method, encoders and long use.

See [docs/feature-coverage.md](docs/feature-coverage.md) for the complete list of features.

## Known limits

- The tested engines are FFmpeg 9.0 (full build) and 9.1 (essentials build, which MediaKit offers). Versions from 5.1 are accepted after a short trial, but are unverified
- The essentials build has no SVT-AV1, so AV1 uses a much slower encoder there
- Updates are built in but not connected, because they need the owner's signing key and an address
- The program and the installer aren't signed, so Windows warns about them
- Extracting a track that starts late drops the silence before it, unless "Line up with video" is on. The app says so
- Subtitles stored as pictures can't be turned into text
- While editing subtitles, the words on the picture are approximate. The burn-in preview is exact, but only while paused
- Mixing and chapters show single frames when the window can't play the video
- In a mix, the overall volume doesn't apply to tracks saved separately
- Noise reduction is a conventional filter for steady noise. It doesn't separate voices
- Reverse is limited to 20 minutes
- Styled subtitles (ASS) lose their styling in MP4 and MOV. The app says so
- Raw surround files (AC3, DTS) can't store a title or language. The app says so
- A job that was cut off starts again from the beginning
- Technical filters are checked for type and range, not for a sensible result
- Fast cuts start at a keyframe. Any other edit makes the cut precise
- The size of a target-size export can differ slightly. A result that is too large is encoded once more
- AV1 graphics encoding and 10-bit graphics encoding don't work on the development computer, so the CPU is used
- Under heavy load from other programs, jobs slow down a lot, because they run at below-normal priority

## Pending

- Hands-on check of dragging files from Explorer
- Decisions before a stable release: a project licence, a legal review of how FFmpeg is offered, code signing, the update key and address. See [docs/distribution.md](docs/distribution.md)
