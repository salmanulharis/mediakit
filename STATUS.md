# Status

Version 0.1.0, local development build. No packaged release yet.

## Implemented and tested

- Extract, convert, replace, remove audio, and change container, on single files and batches
- Video editor: cut (fast and precise, several parts), crop, resize, rotate, mirror, speed, all in one encode
- Convert and compress: H.264, H.265, AV1, VP9 and others, by quality, bitrate or target size with two passes
- Join videos by copying when they match, or by converting to one size, frame rate and sound layout
- GIFs, single frames and frame series
- Preview: direct playback, FFmpeg fallback, timeline, frame steps, 5 or 10 second samples with comparison
- AMD graphics encoding (H.264 and H.265, 8-bit)
- Queue with one to three jobs at once, progress, cancel, retry and crash cleanup
- File safety: sources unchanged, existing files never replaced, results checked before they get their name
- Native window controls, file and folder dialogs, themes, saved settings, engine detection
- Integration scenarios for processing and safety (`src-tauri/tests/scenarios.rs`, `video.rs`) and for the compiled app (`tests/app.mjs`, `editor.mjs`)

## Implemented, not fully tested

- Dragging files from Explorer: the app's handler was tested with a simulated drop, not a real mouse drag
- Open file uses the default Windows player. Open folder was tested, Open file was not
- Full disk: detected before and during jobs, but a full drive was not simulated
- Switching to the CPU when a graphics encoder fails during a job: implemented for Automatic, but no failure was simulated
- NVIDIA and Intel graphics encoding: detected by a test encode, but no such hardware was available
- Long and 4K sources: only short synthetic clips were used
- DTS, TrueHD, E-AC3 and image subtitles: rules exist, no test media was generated
- Screen readers, high contrast, and display scaling other than the one on the development computer

## Known limits

- The tested engine is FFmpeg 9.0. Older versions are accepted if the pair matches, but are unverified
- Extracting a track that starts late drops the silence before it. The app says so
- Styled subtitles (ASS) lose their styling in MP4 and MOV. The app says so
- Raw surround files (AC3, DTS) can't store a title or language. The app says so
- The queue is not kept after closing
- Fast cuts start at a keyframe. Any other edit makes the cut precise
- The size of a target-size export can differ slightly. A result that is too large is encoded once more
- AV1 graphics encoding and 10-bit graphics encoding don't work on the development computer, so the CPU is used
- Under heavy load from other programs, jobs slow down a lot, because they run at below-normal priority

## Pending

- Hands-on check of dragging files from Explorer
- A project licence, and a review of FFmpeg licensing
- Code signing and an installer before any public release
