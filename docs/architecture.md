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
| `engine/plan.rs` | The only place that knows formats, containers and FFmpeg arguments |
| `core.rs` | Settings, open files, queue, verification |
| `output.rs` | Names, temporary files, crash journal, final rename |
| `process.rs` | Child processes, cancellation, Job Object |
| `commands.rs` | The complete interface available to the window |

`core.rs` does not depend on Tauri, so the integration scenarios exercise the same code as the app.

## Decisions

- **Existing files are never replaced.** The prototype offered "Replace". Now the choices are add a number, ask, or skip. The final rename uses `MoveFileExW` without the replace flag, so a file that appears mid-job is also safe.
- **Exit codes are not trusted.** FFmpeg returns success for truncated input and after a cancelled run. Success requires the end marker, the expected codecs, channels and track count, and a plausible length. A length that can only be estimated gives a warning instead of a failure.
- **Nothing is dropped or re-encoded silently.** Tracks that don't fit a container block the job until the user chooses. Video is never re-encoded.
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
