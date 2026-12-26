# Architecture and decisions

## Flow

The interface describes what the user wants as a `Request` (source, folder, name, operation). It never sees or builds a command.

1. `plan` turns requests into a `PlanView`: what happens to every track, quality, size, final name, and anything that blocks the job.
2. `start` plans the same requests again and adds jobs. The preview and the job therefore cannot disagree.
3. Each job inspects its sources again, writes to a reserved temporary file, checks the result with FFprobe, and only then gives it the final name.
4. Rust sends `jobs` (full list, on state changes) and `job-progress` (about four times a second per job). The interface does not poll.

| Module | Responsibility |
| --- | --- |
| `engine/discover.rs` | Finds FFmpeg and FFprobe, checks that they match, records encoders |
| `engine/probe.rs` | Reads stream details and thumbnails |
| `engine/plan.rs` | Knows formats, containers and FFmpeg arguments for audio and containers, and what `video.rs` shares with them |
| `engine/video.rs` | Video edits, encoder settings, size budgets, cuts, joins, GIFs and frames |
| `engine/audio.rs` | Sound edits, effects, levels, joins and mixes, for exports and for listening |
| `engine/subs.rs`, `engine/fonts.rs` | Reads and writes subtitles, builds the burn-in style, finds fonts that have the letters |
| `engine/streams.rs` | Track order, flags, attachments, details and chapters |
| `core/sound.rs` | Waveforms, silence search, measuring and short pieces to listen to |
| `engine/hw.rs` | Tests graphics encoders once and remembers the result per driver and FFmpeg version |
| `core/preview.rs` | Frames, timeline strip, playback clips and samples |
| `core.rs` | Settings, open files, queue, verification |
| `output.rs` | Names, temporary files, crash journal, final rename |
| `process.rs` | Child processes, cancellation, Job Object |
| `commands.rs` | The complete interface available to the window |

`core.rs` does not depend on Tauri, so the integration scenarios exercise the same code as the app.

## Decisions

- **Existing files are never replaced.** The prototype offered "Replace". Now the choices are add a number, ask, or skip. The final rename uses `MoveFileExW` without the replace flag, so a file that appears mid-job is also safe.
- **Exit codes are not trusted.** FFmpeg returns success for truncated input and after a cancelled run. Success requires the end marker, the expected codecs, channels and track count, and a plausible length. A length that can only be estimated gives a warning instead of a failure.
- **Nothing is dropped or re-encoded silently.** Tracks that don't fit a container block the job until the user chooses. The audio and container tools never re-encode video.
- **One recipe, one encode.** All video edits are parts of a single `Recipe`. Cutting, cropping, scaling and speed become one filter graph, so quality is lost at most once. Without edits, the video is copied.
- **Fast and precise cuts are separate choices.** Copying can only begin at a keyframe. The app shows the real start instead of moving the cut silently.
- **Target size** uses two passes in a private work folder. If the result is too large, the last pass runs again with a lower bitrate.
- **Graphics encoders must prove themselves** with a short test encode. Automatic uses them only for the Fast preset, because the CPU gives smaller files. If one fails, Automatic continues on the CPU with a visible note. An encoder the user picked fails with an explanation instead. Hardware decoding is not used.
- **Sound edits follow the same rule.** Parts, effects, speed and level form one filter chain. Loudness is measured in a first pass on the edited sound, then set in the only encode, and the report shows the levels of the finished file.
- **Listening uses the export filters.** The backend renders pieces of a few seconds and the window keeps only a few of them, so an hour of sound never sits in memory. Waveforms are summarized in the backend, and the window asks for one value per pixel.
- **Subtitles have one model.** The editor, the file writer and burn-in share it. Burn-in uses libass, also for the paused preview, so text shaping in the preview and the export is the same.
- **A subtitle track that didn't change is copied.** Only edited text is written again.
- **Previews are separate from exports.** The window may read only the opened file and preview clips, granted one at a time. Exports always start from the source. Clips are made only during playback, limited to 24 clips and 300 MB, and deleted on closing.
- **One video encode at a time.** An encoder already uses all cores, so parallel encodes would only compete.
- **Replacement audio that doesn't fit is converted, and the interface says so.** For example, WAV into MP4 becomes AAC.
- **Negative offsets skip into the audio** (`-ss`) instead of using negative timestamps, which would shift the video.
- **Cancelling ends the process** instead of asking it to finish, because the unfinished file is discarded anyway.
- **Every child process joins a Windows Job Object.** If MediaKit crashes, Windows ends its FFmpeg processes. Unrelated FFmpeg processes are never touched.
- **Temporary files are listed in a per-process journal.** Leftovers from a crash are removed at the next start, and only if the name matches MediaKit's own pattern.
- **Inputs are limited to local files** (`-protocol_whitelist`), so a crafted playlist cannot open network addresses.
- **Raw surround formats** (AC3, E-AC3, DTS, TrueHD) stay the default for an exact extraction, with a note about players and lost titles. MKA is offered beside them.
- **The window has no file, shell or process permission.** Only window controls and events are granted; everything else goes through `commands.rs`.
- **Icon:** neutral tile with a contrasting edge, and a simplified mark at 16 to 24 px. `scripts/make-icon.mjs` builds it from the unchanged brand master, with 32 px as the first layer for Tauri.

## FFmpeg and licensing

MediaKit runs the FFmpeg already installed on the computer. The build used in development is GPL version 3. It is not included in this repository or in the app. Licensing for public distribution has not been reviewed.
