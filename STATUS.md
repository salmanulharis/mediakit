# Status

Version 0.1.0, local development build. No packaged release yet.

## Implemented and tested

- Extract, convert, replace, remove audio, and change container, on single files and batches
- Queue with one to three jobs at once, progress, cancel, retry and crash cleanup
- File safety: sources unchanged, existing files never replaced, results checked before they get their name
- Native window controls, file and folder dialogs, themes, saved settings, engine detection
- Integration scenarios for processing and safety (`src-tauri/tests/scenarios.rs`) and for the compiled app (`tests/app.mjs`)

## Implemented, not fully tested

- Dragging files from Explorer: the app's handler was tested with a simulated drop, not a real mouse drag
- Open file uses the default Windows player. Open folder was tested, Open file was not
- Full disk: detected before and during jobs, but a full drive was not simulated
- DTS, TrueHD, E-AC3, ProRes and image subtitles: rules exist, no test media was generated
- Screen readers, high contrast, and display scaling other than the one on the development computer

## Known limits

- The tested engine is FFmpeg 9.0. Older versions are accepted if the pair matches, but are unverified
- Extracting a track that starts late drops the silence before it. The app says so
- Styled subtitles (ASS) lose their styling in MP4 and MOV. The app says so
- Raw surround files (AC3, DTS) can't store a title or language. The app says so
- The queue is not kept after closing
- Under heavy load from other programs, jobs slow down a lot, because they run at below-normal priority

## Pending

- Hands-on check of dragging files from Explorer
- A project licence, and a review of FFmpeg licensing
- Code signing and an installer before any public release
