# Status

Version 0.1.0, local development build. No packaged release yet.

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
- Native window controls, file and folder dialogs, themes, saved settings, engine detection
- Integration scenarios for processing and safety (`src-tauri/tests/scenarios.rs`, `video.rs`, `studio.rs`, `flow.rs`) and for the compiled app (`tests/app.mjs`, `editor.mjs`, `studio.mjs`, `flow.mjs`, `batch.mjs`)

## Implemented, not fully tested

- Dragging files from Explorer: the app's handler was tested with a simulated drop, not a real mouse drag
- Open file uses the default Windows player. Open folder was tested, Open file was not
- Full disk: detected before and during jobs, but a full drive was not simulated
- NVIDIA and Intel graphics encoding: detected by a test encode, but no such hardware was available
- Long and 4K video: only short synthetic clips were used. The audio editor was tested with one hour of generated sound
- Real speech and music: levels, timing and formats were measured on generated sound, but how the effects sound on recordings was not judged
- DTS, TrueHD, E-AC3 and image subtitles: rules exist, no test media was generated
- Screen readers, high contrast, and display scaling other than the one on the development computer

## Measured on the development computer

Compared with the previous milestone on the same day, two rounds each, including WebView2:

| | Before | Now |
| --- | --- | --- |
| Start to a usable window | 0.46 to 1.26 s | 0.44 to 1.08 s |
| Memory, nothing open | 374 and 375 MB | 382 and 372 MB |
| Memory, one hour of sound in the editor | 387 and 403 MB | 397 and 423 MB |

- Measuring the loudness of one hour of stereo MP3 takes 21.5 s. It took 129 s before. Exports still use the slower, two-pass measurement
- The first look at the engine capabilities takes 1.9 s, later ones 0.1 s
- The waveform of one hour is ready in 4.4 s, and the paused app uses 0 to 2% of one core

See [docs/feature-coverage.md](docs/feature-coverage.md) for the complete list of features.

## Known limits

- The tested engine is FFmpeg 9.0. Older versions are accepted if the pair matches, but are unverified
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
- A project licence, and a review of FFmpeg licensing
- Code signing and an installer before any public release
