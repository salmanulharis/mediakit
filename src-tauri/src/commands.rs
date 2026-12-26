//! The complete interface between the window and the backend. None of these accepts a command line.
use crate::{
    core::*,
    domain::*,
    engine::{fonts::Font, hw::Hardware, Engine},
    settings::Settings,
};
use serde::Serialize;
use std::{path::Path, sync::Arc};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

type App<'a> = State<'a, Arc<Core>>;
const VIDEO: [&str; 15] = [
    "mkv", "mp4", "m4v", "mov", "webm", "avi", "ts", "m2ts", "mts", "mpg", "mpeg", "wmv", "flv",
    "3gp", "ogv",
];
const AUDIO: [&str; 16] = [
    "wav", "mp3", "m4a", "aac", "flac", "opus", "ogg", "oga", "mka", "wma", "aiff", "aif", "ac3",
    "eac3", "dts", "m4b",
];
const TEXT: [&str; 4] = ["srt", "ass", "ssa", "vtt"];

async fn work<T: Send + 'static>(f: impl FnOnce() -> Res<T> + Send + 'static) -> Res<T> {
    spawn_blocking(f).await.unwrap_or_else(|e| {
        Err(AppError::with(
            "Something unexpected went wrong.",
            e.to_string(),
        ))
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Boot {
    settings: Settings,
    jobs: Vec<JobView>,
    version: String,
    files: Vec<String>,
}
#[tauri::command]
pub async fn boot(app: AppHandle, core: App<'_>) -> Res<Boot> {
    let files = std::env::args_os()
        .skip(1)
        .filter_map(|a| std::path::absolute(a).ok())
        .filter(|p| p.exists())
        .filter_map(|p| p.to_str().map(String::from))
        .collect();
    Ok(Boot {
        settings: core.settings(),
        jobs: core.jobs(),
        version: app.package_info().version.to_string(),
        files,
    })
}
#[tauri::command]
pub async fn engine(core: App<'_>, refresh: bool) -> Res<Engine> {
    let c = core.inner().clone();
    work(move || c.engine(refresh).map(|e| (*e).clone())).await
}
#[tauri::command]
pub async fn set_engine(
    core: App<'_>,
    ffmpeg: Option<String>,
    ffprobe: Option<String>,
) -> Res<Engine> {
    let c = core.inner().clone();
    work(move || c.set_engine(ffmpeg, ffprobe).map(|e| (*e).clone())).await
}
#[tauri::command]
pub async fn save_settings(core: App<'_>, settings: Settings) -> Res<Settings> {
    core.save_settings(settings)
}

/// Turns dropped or chosen paths into files. A folder adds the media directly inside it.
#[tauri::command]
pub async fn expand(paths: Vec<String>) -> Res<Vec<String>> {
    work(move || {
        let mut out = vec![];
        for p in paths {
            if !Path::new(&p).is_dir() {
                out.push(p);
                continue;
            }
            let list = std::fs::read_dir(&p)
                .map_err(|e| AppError::with("This folder couldn't be opened.", e.to_string()))?;
            let mut found: Vec<_> = list
                .flatten()
                .map(|e| e.path())
                .filter(|f| {
                    f.is_file()
                        && f.extension().and_then(|x| x.to_str()).is_some_and(|x| {
                            let x = x.to_lowercase();
                            VIDEO.contains(&&*x) || AUDIO.contains(&&*x) || TEXT.contains(&&*x)
                        })
                })
                .filter_map(|f| f.to_str().map(String::from))
                .collect();
            found.sort();
            out.extend(found);
        }
        out.truncate(500);
        Ok(out)
    })
    .await
}
#[tauri::command]
pub async fn inspect(core: App<'_>, path: String) -> Res<MediaInfo> {
    let c = core.inner().clone();
    work(move || c.inspect(&path).map(|m| (*m).clone())).await
}
#[tauri::command]
pub async fn close_file(core: App<'_>, path: String) -> Res<()> {
    core.close(&path);
    Ok(())
}
#[tauri::command]
pub async fn thumbnail(core: App<'_>, path: String) -> Res<Option<String>> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let c = core.inner().clone();
    work(move || {
        Ok(c.thumbnail(&path)?
            .map(|b| format!("data:image/jpeg;base64,{}", STANDARD.encode(b))))
    })
    .await
}

/* Editor previews. Paths reach the window only through the asset scope, one opened file at a time. */
fn data(b: Vec<u8>) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    format!("data:image/jpeg;base64,{}", STANDARD.encode(b))
}
fn allow(app: &AppHandle, p: &Path) -> Res<()> {
    app.asset_protocol_scope()
        .allow_file(p)
        .map_err(|e| AppError::with("This file can't be shown here.", e.to_string()))
}
#[tauri::command]
pub async fn preview_open(app: AppHandle, core: App<'_>, path: String) -> Res<()> {
    if !core.known(&path) {
        return Err(AppError::new("This file isn't open."));
    }
    allow(&app, Path::new(&path))
}
#[tauri::command]
pub async fn preview_close(core: App<'_>) -> Res<()> {
    let c = core.inner().clone();
    work(move || {
        c.close_preview();
        Ok(())
    })
    .await
}
#[tauri::command]
pub async fn preview_frame(core: App<'_>, path: String, at: f64) -> Res<String> {
    let c = core.inner().clone();
    work(move || c.frame(&path, at).map(data)).await
}
#[tauri::command]
pub async fn preview_strip(core: App<'_>, path: String) -> Res<Option<String>> {
    let c = core.inner().clone();
    work(move || Ok(c.strip(&path)?.map(data))).await
}
#[tauri::command]
pub async fn preview_chunk(app: AppHandle, core: App<'_>, path: String, n: u32) -> Res<String> {
    let c = core.inner().clone();
    let p = work(move || c.chunk(&path, n)).await?;
    allow(&app, &p)?;
    Ok(p.to_string_lossy().into_owned())
}
#[tauri::command]
pub async fn sample(
    app: AppHandle,
    core: App<'_>,
    request: Request,
    at: f64,
    seconds: f64,
) -> Res<Sample> {
    let c = core.inner().clone();
    let s = work(move || c.sample(&request, at, seconds)).await?;
    allow(&app, Path::new(&s.path))?;
    Ok(s)
}
#[tauri::command]
pub async fn sample_cancel(core: App<'_>) -> Res<()> {
    core.stop_preview("sample");
    Ok(())
}
#[tauri::command]
pub async fn sample_compare(core: App<'_>, at: f64) -> Res<Vec<String>> {
    let c = core.inner().clone();
    work(move || Ok(c.compare(at)?.into_iter().map(data).collect())).await
}
#[tauri::command]
pub async fn sample_open(app: AppHandle, core: App<'_>) -> Res<()> {
    let p = core
        .sample_path()
        .ok_or_else(|| AppError::new("Create a sample first."))?;
    app.opener()
        .open_path(p.to_string_lossy(), None::<&str>)
        .map_err(|e| {
            AppError::with(
                "Windows couldn't open this. Check that an app is set for this file type.",
                e.to_string(),
            )
        })
}
#[tauri::command]
pub async fn hardware(core: App<'_>) -> Res<Vec<Hardware>> {
    let c = core.inner().clone();
    work(move || c.hardware()).await
}

/* Sound */
#[tauri::command]
pub async fn wave(
    core: App<'_>,
    path: String,
    track: u32,
    from: f64,
    to: f64,
    columns: usize,
) -> Res<WaveView> {
    let c = core.inner().clone();
    work(move || c.wave(&path, track, from, to, columns)).await
}
#[tauri::command]
pub async fn silences(
    core: App<'_>,
    path: String,
    track: u32,
    level: f64,
    least: f64,
) -> Res<Vec<Segment>> {
    let c = core.inner().clone();
    work(move || c.silences(&path, track, level, least)).await
}
/// Raw samples, sent without turning them into text. `ahead` prepares the next stretch without replacing the current one.
#[tauri::command]
pub async fn listen(core: App<'_>, what: Listen, ahead: bool) -> Res<tauri::ipc::Response> {
    let c = core.inner().clone();
    work(move || c.listen(&what, if ahead { "listen-ahead" } else { "listen" }))
        .await
        .map(tauri::ipc::Response::new)
}
#[tauri::command]
pub async fn measure(
    core: App<'_>,
    path: String,
    track: u32,
    fx: Fx,
    segments: Vec<Segment>,
    mute: bool,
) -> Res<Loudness> {
    let c = core.inner().clone();
    work(move || c.measure(&path, track, &fx, &segments, mute)).await
}

/* Subtitles and chapters */
#[tauri::command]
pub async fn subtitles(core: App<'_>, path: String, stream: Option<u32>) -> Res<SubDoc> {
    let c = core.inner().clone();
    work(move || c.subtitles(&path, stream)).await
}
#[tauri::command]
pub async fn fonts(core: App<'_>, text: String) -> Res<Vec<Font>> {
    let c = core.inner().clone();
    work(move || Ok(c.fonts(&text))).await
}
#[tauri::command]
pub async fn drawn(core: App<'_>, request: Request, at: f64) -> Res<String> {
    let c = core.inner().clone();
    work(move || c.drawn(&request, at).map(data)).await
}
#[tauri::command]
pub async fn chapters(core: App<'_>, path: String) -> Res<Vec<Chapter>> {
    let c = core.inner().clone();
    work(move || c.chapters(&path)).await
}

/// One result per request, so a single unsuitable file doesn't hide the others.
#[derive(Serialize)]
pub struct Planned {
    plan: Option<PlanView>,
    error: Option<AppError>,
}
#[tauri::command]
pub async fn plan(core: App<'_>, requests: Vec<Request>) -> Res<Vec<Planned>> {
    let c = core.inner().clone();
    work(move || {
        Ok(c.plan(&requests)
            .into_iter()
            .map(|r| match r {
                Ok(p) => Planned {
                    plan: Some(p),
                    error: None,
                },
                Err(e) => Planned {
                    plan: None,
                    error: Some(e),
                },
            })
            .collect())
    })
    .await
}
#[tauri::command]
pub async fn start(core: App<'_>, requests: Vec<Request>) -> Res<Started> {
    let c = core.inner().clone();
    work(move || c.start(requests)).await
}
#[tauri::command]
pub async fn cancel(core: App<'_>, id: u64) -> Res<()> {
    core.cancel(id);
    Ok(())
}
#[tauri::command]
pub async fn retry(core: App<'_>, id: u64) -> Res<()> {
    core.retry(id);
    Ok(())
}
/// Without an id, clears everything that finished or was cancelled. Failed jobs stay until dismissed.
#[tauri::command]
pub async fn remove(core: App<'_>, id: Option<u64>) -> Res<()> {
    core.remove(id);
    Ok(())
}

#[tauri::command]
pub async fn open_result(app: AppHandle, core: App<'_>, id: u64, reveal: bool) -> Res<()> {
    let p = core.result(id)?;
    let r = if reveal {
        app.opener().reveal_item_in_dir(&p)
    } else {
        app.opener().open_path(p.to_string_lossy(), None::<&str>)
    };
    r.map_err(|e| {
        AppError::with(
            "Windows couldn't open this. Check that an app is set for this file type.",
            e.to_string(),
        )
    })
}
#[tauri::command]
pub async fn reveal_source(app: AppHandle, core: App<'_>, path: String) -> Res<()> {
    if !core.known(&path) {
        return Err(AppError::new("This file isn't open."));
    }
    app.opener()
        .reveal_item_in_dir(&path)
        .map_err(|e| AppError::with("The folder couldn't be opened.", e.to_string()))
}
#[tauri::command]
pub async fn open_logs(app: AppHandle, core: App<'_>) -> Res<()> {
    app.opener()
        .open_path(core.dir.to_string_lossy(), None::<&str>)
        .map_err(|e| AppError::with("The folder couldn't be opened.", e.to_string()))
}

/// Native dialogs. `kind` is `media`, `audio`, `subtitle`, `picture`, `chapters`, `folder`, `ffmpeg` or `ffprobe`.
#[tauri::command]
pub async fn pick(window: WebviewWindow, kind: String, multiple: bool) -> Res<Vec<String>> {
    work(move || {
        let d = window.app_handle().dialog().file().set_parent(&window);
        let all: Vec<&str> = VIDEO.iter().chain(&AUDIO).copied().collect();
        let d = match kind.as_str() {
            "audio" => d
                .set_title("Choose the new audio")
                .add_filter("Audio", &AUDIO)
                .add_filter("Audio and video", &all)
                .add_filter("All files", &["*"]),
            "subtitle" => d
                .set_title("Choose subtitles")
                .add_filter("Subtitles", &TEXT)
                .add_filter(
                    "Subtitles and video",
                    &TEXT.iter().chain(&VIDEO).copied().collect::<Vec<_>>(),
                )
                .add_filter("All files", &["*"]),
            "picture" => d
                .set_title("Choose a cover picture")
                .add_filter("Pictures", &["jpg", "jpeg", "png"]),
            "chapters" => d
                .set_title("Choose a chapter list")
                .add_filter("Text", &["txt", "ffmeta", "ffmetadata", "ogm"])
                .add_filter("All files", &["*"]),
            "ffmpeg" | "ffprobe" => d
                .set_title(format!("Choose {kind}.exe"))
                .add_filter("Programs", &["exe"]),
            "folder" => d.set_title("Choose a folder"),
            _ => d
                .set_title("Open media")
                .add_filter("Video and audio", &all)
                .add_filter("Video", &VIDEO)
                .add_filter("Audio", &AUDIO)
                .add_filter("Subtitles", &TEXT)
                .add_filter("All files", &["*"]),
        };
        let r = if kind == "folder" {
            d.blocking_pick_folder().map(|f| vec![f])
        } else if multiple {
            d.blocking_pick_files()
        } else {
            d.blocking_pick_file().map(|f| vec![f])
        };
        Ok(r.unwrap_or_default()
            .into_iter()
            .filter_map(|f| f.into_path().ok())
            .filter_map(|p| p.to_str().map(String::from))
            .collect())
    })
    .await
}

/// Stops running jobs, waits for their unfinished files to be removed, then closes.
#[tauri::command]
pub async fn quit(app: AppHandle, core: App<'_>) -> Res<()> {
    let c = core.inner().clone();
    work(move || {
        c.cancel_all();
        for _ in 0..100 {
            if c.active() == 0 {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        c.close_preview();
        Ok(())
    })
    .await?;
    app.exit(0);
    Ok(())
}
