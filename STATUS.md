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
- Queue with one to three jobs at once, progress, cancel, retry and crash cleanup
- File safety: sources unchanged, existing files never replaced, results checked before they get their name
- Native window controls, file and folder dialogs, themes, saved settings, engine detection
- Integration scenarios for processing and safety (`src-tauri/tests/scenarios.rs`, `video.rs`, `studio.rs`) and for the compiled app (`tests/app.mjs`, `editor.mjs`, `studio.mjs`)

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

One hour of stereo MP3: waveform ready in 3.3 s, 395 MB in the editor including WebView2, 467 MB while playing, about 1% of one core while paused. Measuring loudness took 129 s, exporting with a volume change 7 s.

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
- The queue is not kept after closing
- Fast cuts start at a keyframe. Any other edit makes the cut precise
- The size of a target-size export can differ slightly. A result that is too large is encoded once more
- AV1 graphics encoding and 10-bit graphics encoding don't work on the development computer, so the CPU is used
- Under heavy load from other programs, jobs slow down a lot, because they run at below-normal priority

## Pending

- Hands-on check of dragging files from Explorer
- A project licence, and a review of FFmpeg licensing
- Code signing and an installer before any public release
