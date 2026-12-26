# MediaKit

An offline Windows app for working with audio in media files. It extracts, converts, replaces and removes audio, and changes containers without re-encoding video. Files never leave the computer.

## Open the app

Double-click `Open-MediaKit.cmd`. It starts `src-tauri\target\release\mediakit.exe`; no development server is needed.

FFmpeg and FFprobe must be installed as a matching pair. MediaKit finds common installations by itself, or choose the location in Settings. It never downloads or bundles them.

## Build

Requires Node 24, Rust stable (MSVC) and the Visual Studio C++ build tools.

```
corepack pnpm install
corepack pnpm app:build
```

On a computer with little free memory, set `CARGO_BUILD_JOBS=4` first. For development with live reload, run `corepack pnpm tauri dev`.

## Check

```
corepack pnpm build                                          types and frontend
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test --test scenarios -- --test-threads 3              processing, safety and recovery
cd ..
corepack pnpm test:app                                       the compiled app, including native dialogs
```

All tests generate their own media. The app test briefly opens MediaKit windows and needs the release build.

## Where things are

| Folder | Contents |
| --- | --- |
| `src/` | React interface |
| `src-tauri/src/` | Rust backend: engine, planner, queue, output safety |
| `src-tauri/tests/`, `tests/` | Integration scenarios |
| `design/` | Approved brand files, prototype and screenshots, kept for reference |
| `docs/architecture.md` | How it works and why |

Settings, the log and the engine cache are stored in `%LOCALAPPDATA%\app.mediakit.desktop`. See `STATUS.md` for what is done and what is pending.
