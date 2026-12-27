# Architecture and decisions

## Flow

The interface describes what the user wants as a `Request` (source, folder, name, operation). It never sees or builds a command.

1. `plan` turns requests into a `PlanView`: what happens to every track, quality, size, final name, and anything that blocks the job.
2. `start` plans the same requests again and adds jobs. The preview and the job therefore cannot disagree.
3. Each job inspects its sources again, writes to a reserved temporary file, checks the result with FFprobe, and only then gives it the final name.
4. Rust sends `job` (one job changed its state), `jobs` (the full list, when jobs are added, removed or reordered) and `job-progress` (about four times a second per job). The interface does not poll.

| Module | Responsibility |
| --- | --- |
| `engine/discover.rs` | Finds FFmpeg and FFprobe, checks that they match and can do what MediaKit needs, records encoders |
| `engine/manage.rs` | Downloads, checks, installs, repairs and removes the engine that MediaKit manages |
| `core/engines.rs` | Which engine is used, and keeping changes away from running jobs |
| `place.rs` | Where data is kept, for installed and portable copies |
| `update.rs` | Updates of MediaKit itself |
| `engine/probe.rs` | Reads stream details and thumbnails |
| `engine/plan.rs` | Knows formats, containers and FFmpeg arguments for audio and containers, and what `video.rs` shares with them |
| `engine/video.rs` | Video edits, encoder settings, size budgets, cuts, joins, GIFs and frames |
| `engine/audio.rs` | Sound edits, effects, levels, joins and mixes, for exports and for listening |
| `engine/subs.rs`, `engine/fonts.rs` | Reads and writes subtitles, builds the burn-in style, finds fonts that have the letters |
| `engine/streams.rs` | Track order, flags, attachments, details and chapters |
| `engine/caps.rs` | Reads everything FFmpeg reports about itself, and checks technical settings |
| `engine/filters.rs` | The table of picture and sound filters, and how they become a filter graph with overlays |
| `presets.rs` | Preset library, checks, and what a preset means for one file |
| `names.rs` | Name patterns |
| `core/queue.rs` | Keeps waiting jobs and history on disk |
| `core/look.rs` | Capabilities, black bars, spectrum and presets for the window |
| `core/sound.rs` | Waveforms, silence search, measuring and short pieces to listen to |
| `engine/hw.rs` | Tests graphics encoders once and remembers the result per driver and FFmpeg version |
| `core/preview.rs` | Frames, timeline strip, playback clips and samples |
| `core.rs` | Settings, open files, queue, verification |
| `output.rs` | Names, temporary files, crash journal, final rename |
| `process.rs` | Child processes, cancellation, Job Object |
| `commands.rs` | The complete interface available to the window |

The window is built from a small set of shared parts:

| Module | Responsibility |
| --- | --- |
| `styles.css` | Colours for both themes, sizes, and the look of native check boxes, radio buttons and sliders |
| `ui/kit.tsx` | Buttons, menus, search box, fields, dialogs, disclosures, notifications |
| `ui/shell.tsx` | Editor header, settings column and the one footer that every tool uses |
| `ui/player.tsx`, `ui/timeline.tsx`, `ui/wave.tsx` | Preview, picture timeline and waveform. A quiet waveform is drawn taller, which never changes the sound |
| `ui/media.tsx`, `screens/Export.tsx` | What happens to each track, and what an export will be |
| `lib/store.ts` | Open files, route, and the way back with its scroll position |
| `lib/ops.ts` | Every tool with its name, icon and search words |

`core.rs` does not depend on Tauri, so the integration scenarios exercise the same code as the app.

## Decisions

- **Existing files are never replaced.** The prototype offered "Replace". Now the choices are add a number, ask, or skip. The final rename uses `MoveFileExW` without the replace flag, so a file that appears mid-job is also safe.
- **Exit codes are not trusted.** FFmpeg returns success for truncated input and after a cancelled run. Success requires the end marker, the expected codecs, channels and track count, and a plausible length. A length that can only be estimated gives a warning instead of a failure.
- **Nothing is dropped or re-encoded silently.** Tracks that don't fit a container block the job until the user chooses. The audio and container tools never re-encode video.
- **One recipe, one encode.** All video edits are parts of a single `Recipe`. Cutting, cropping, scaling and speed become one filter graph, so quality is lost at most once. Without edits, the video is copied.
- **Fast and precise cuts are separate choices.** Copying can only begin at a keyframe. The app shows the real start instead of moving the cut silently.
- **Target size** uses two passes in a private work folder. If the result is too large, the last pass runs again with a lower bitrate.
- **Graphics encoders must prove themselves** with a short test encode. Automatic uses them only for the Fast preset, because the CPU gives smaller files. If one fails, Automatic continues on the CPU with a visible note. An encoder the user picked fails with an explanation instead. Hardware decoding is not used: on the development computer it gave identical pictures but took three to four times as long, because every frame has to be copied back. See [performance.md](performance.md).
- **Sound edits follow the same rule.** Parts, effects, speed and level form one filter chain. Loudness is measured in a first pass on the edited sound, then set in the only encode, and the report shows the levels of the finished file.
- **Listening uses the export filters.** The backend renders pieces of a few seconds and the window keeps only a few of them, so an hour of sound never sits in memory. Waveforms are summarized in the backend, and the window asks for one value per pixel.
- **Subtitles have one model.** The editor, the file writer and burn-in share it. Burn-in uses libass, also for the paused preview, so text shaping in the preview and the export is the same.
- **A subtitle track that didn't change is copied.** Only edited text is written again.
- **Filters are data, not text.** The window sends a filter's id and values. Rust has the table of names, types and ranges and builds the graph, so no text from the window or a preset reaches FFmpeg unchecked.
- **Technical controls come from FFmpeg's own description**, but only for filters with one input and one output that don't open files or change timing. Options MediaKit sets itself, such as quality, can't be set twice.
- **Capabilities are read when asked for** and remembered per FFmpeg version. Starting the app never waits for them.
- **A preset holds steps, not commands or track numbers.** Tracks are found again in each file, by language or position. An imported preset goes through the same checks, loses its file locations, and is refused as a whole if one step isn't allowed.
- **A workflow becomes one export.** Its steps are merged into a single recipe, so the picture is encoded at most once.
- **The search has fixed rules.** It fills in a tool and opens it. It can't start a job.
- **The queue is saved, but never resumed by itself.** Waiting jobs come back paused. A job that was running is marked as interrupted, because FFmpeg can't continue a half-written file.
- **Quick loudness numbers and exports use different filters.** Showing the loudness uses FFmpeg's meter (`ebur128`). Exports still measure and set it with `loudnorm`.
- **Pictures and lists are made for what is in view.** A row asks for its picture when it scrolls into view, and long lists draw only the visible rows. Changes to open files reach the window in groups, so opening a folder doesn't redraw it once per file.
- **Filters are not shown during playback.** A finished frame takes 0.1 to 1 second, and a smaller picture would show blur, sharpness and text differently from the export. The paused picture is exact, and a sample shows the result in motion.
- **Jobs keep the computer awake.** Windows may turn the screen off, but doesn't go to sleep while a job runs.
- **A length that can't be true is ignored.** Some picture subtitles claim to last for weeks. The length then comes from the picture and sound.
- **Previews are separate from exports.** The window may read only the opened file and preview clips, granted one at a time. Exports always start from the source. Clips are made only during playback, limited to 24 clips and 300 MB, and deleted on closing.
- **One video encode at a time.** An encoder already uses all cores, so parallel encodes would only compete.
- **Replacement audio that doesn't fit is converted, and the interface says so.** For example, WAV into MP4 becomes AAC.
- **Negative offsets skip into the audio** (`-ss`) instead of using negative timestamps, which would shift the video.
- **Cancelling ends the process** instead of asking it to finish, because the unfinished file is discarded anyway.
- **Every child process joins a Windows Job Object.** If MediaKit crashes, Windows ends its FFmpeg processes. Unrelated FFmpeg processes are never touched.
- **Temporary files are listed in a per-process journal.** Leftovers from a crash are removed at the next start, and only if the name matches MediaKit's own pattern.
- **Inputs are limited to local files** (`-protocol_whitelist`), so a crafted playlist cannot open network addresses. Playlists (HLS, DASH, concat) are refused, because they read other files that the user did not choose.
- **Raw surround formats** (AC3, E-AC3, DTS, TrueHD) stay the default for an exact extraction, with a note about players and lost titles. MKA is offered beside them.
- **The window has no file, shell or process permission.** Only window controls and events are granted; everything else goes through `commands.rs`.
- **Icon:** neutral tile with a contrasting edge, and a simplified mark at 16 to 24 px. `scripts/make-icon.mjs` builds it from the unchanged brand master, with 32 px as the first layer for Tauri.

## FFmpeg and licensing

MediaKit runs FFmpeg as a separate program. It isn't in this repository, the installer or the portable ZIP. MediaKit uses an installation it finds, or downloads one fixed build after the user agrees.

- **Trust is compiled in.** The address, size and SHA-256 of the build are part of MediaKit. Nothing that a server says can change them.
- **An installation counts only when it's complete.** It is unpacked and tried out in a staging folder, then moved into place, and its record is written last. The earlier engine works until then.
- **Only a folder with that record is ever changed or removed**, so FFmpeg installed by the user is safe.
- **Engine and app updates are separate.** Each version of MediaKit names the engine it was tested with.
- **An engine is exchanged only between jobs.** The download can run beside them. The exchange waits, and no new job starts during it.
- **AAC always uses the `twoloop` method**, because the new default of FFmpeg 9.1 never finishes with some sounds.

[distribution.md](distribution.md) covers packaging, data locations, licences and open questions. Nobody has reviewed the licensing legally.
