//! The complete interface between the window and the backend. None of these accepts a command line.
use crate::{
    core::{State as State_, *},
    domain::*,
    engine::{caps, filters::Def, fonts::Font, hw::Hardware, Engine},
    presets::{Imported, Preset},
    settings::Settings,
    update,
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
    queue: State_,
    about: update::About,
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
        queue: core.queue_state(),
        about: update::about(&app),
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
pub async fn use_engine(core: App<'_>, which: String) -> Res<Engine> {
    let c = core.inner().clone();
    work(move || c.use_engine(&which).map(|e| (*e).clone())).await
}
#[tauri::command]
pub async fn engine_view(core: App<'_>) -> Res<EngineView> {
    let c = core.inner().clone();
    work(move || Ok(c.engine_view())).await
}
/// Downloads and installs the engine named in the program, and no other. Only called for a click.
#[tauri::command]
pub async fn install_engine(core: App<'_>) -> Res<Engine> {
    let c = core.inner().clone();
    work(move || c.install_engine().map(|e| (*e).clone())).await
}
#[tauri::command]
pub async fn cancel_engine(core: App<'_>) -> Res<()> {
    core.cancel_engine();
    Ok(())
}
#[tauri::command]
pub async fn check_engine(core: App<'_>) -> Res<Engine> {
    let c = core.inner().clone();
    work(move || c.check_engine().map(|e| (*e).clone())).await
}
#[tauri::command]
pub async fn remove_engine(core: App<'_>) -> Res<()> {
    let c = core.inner().clone();
    work(move || c.remove_engine()).await
}

/* Updates of MediaKit */
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Res<Option<update::Release>> {
    update::check(&app).await
}
#[tauri::command]
pub async fn update_download(app: AppHandle) -> Res<()> {
    update::download(&app).await
}
#[tauri::command]
pub async fn update_cancel(app: AppHandle) -> Res<()> {
    update::cancel(&app).await;
    Ok(())
}
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Res<()> {
    work(move || update::install(&app)).await
}
/// Opens one of a few fixed pages in the browser, or the notices that come with MediaKit.
#[tauri::command]
pub async fn open_page(app: AppHandle, page: String) -> Res<()> {
    let repo = "https://github.com/salmanulharis/mediakit";
    let p = &engine_package();
    let url = match page.as_str() {
        "repository" => repo.into(),
        "releases" => format!("{repo}/releases"),
        "engine" => p.page.into(),
        "engine-source" => p.source.into(),
        "notices" => app
            .path()
            .resource_dir()
            .map(|d| d.join("THIRD-PARTY-NOTICES.txt"))
            .ok()
            .filter(|p| p.is_file())
            .ok_or_else(|| AppError::new("The file with the notices is missing."))?
            .to_string_lossy()
            // Windows can't open files by the longer form of a path.
            .trim_start_matches(r"\\?\")
            .to_string(),
        _ => return Err(AppError::new("This page isn't known.")),
    };
    let r = if page == "notices" {
        app.opener().open_path(url, None::<&str>)
    } else {
        app.opener().open_url(url, None::<&str>)
    };
    r.map_err(|e| AppError::with("Windows couldn't open this.", e.to_string()))
}
#[tauri::command]
pub async fn save_settings(core: App<'_>, settings: Settings) -> Res<Settings> {
    core.save_settings(settings)
}

/// The media in a folder, and in the folders inside it when `deep` is set. Links aren't followed.
fn media_in(dir: &Path, deep: usize, out: &mut Vec<String>) -> std::io::Result<()> {
    let mut list: Vec<_> = std::fs::read_dir(dir)?.flatten().collect();
    list.sort_by_key(|e| e.path());
    let mut inside = vec![];
    for e in list {
        if out.len() >= MOST_FILES {
            return Ok(());
        }
        let (p, Ok(kind)) = (e.path(), e.file_type()) else {
            continue;
        };
        if kind.is_dir() {
            inside.push(p);
        } else if kind.is_file()
            && p.extension().and_then(|x| x.to_str()).is_some_and(|x| {
                let x = x.to_lowercase();
                VIDEO.contains(&&*x) || AUDIO.contains(&&*x) || TEXT.contains(&&*x)
            })
        {
            out.extend(p.to_str().map(String::from));
        }
    }
    if deep > 0 {
        for d in inside {
            // A folder that can't be opened doesn't stop the others.
            let _ = media_in(&d, deep - 1, out);
        }
    }
    Ok(())
}
const MOST_FILES: usize = 500;
/// Turns dropped or chosen paths into files. A folder adds the media inside it.
#[tauri::command]
pub async fn expand(paths: Vec<String>, deep: bool) -> Res<Vec<String>> {
    work(move || {
        let mut out = vec![];
        for p in paths {
            if Path::new(&p).is_dir() {
                media_in(Path::new(&p), if deep { 12 } else { 0 }, &mut out).map_err(|e| {
                    AppError::with("This folder couldn't be opened.", e.to_string())
                })?;
            } else {
                out.push(p);
            }
        }
        out.truncate(MOST_FILES);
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

/* Looking and presets */
#[tauri::command]
pub async fn bars(core: App<'_>, path: String) -> Res<Option<Rect>> {
    let c = core.inner().clone();
    work(move || c.bars(&path)).await
}
#[tauri::command]
pub async fn spectrum(core: App<'_>, path: String, track: u32) -> Res<String> {
    let c = core.inner().clone();
    work(move || c.spectrum(&path, track).map(data)).await
}
/// Width and height of a picture chosen for an overlay.
#[tauri::command]
pub async fn picture_size(core: App<'_>, path: String) -> Res<(u32, u32)> {
    let c = core.inner().clone();
    work(move || c.picture_size(&path)).await
}
/// How much room a text overlay takes on a picture of this size.
#[tauri::command]
pub async fn text_box(
    core: App<'_>,
    overlay: Overlay,
    width: u32,
    height: u32,
) -> Res<Option<[f64; 4]>> {
    let c = core.inner().clone();
    work(move || c.text_box(&overlay, width, height)).await
}
/// MediaKit's own filters, for building their controls.
#[tauri::command]
pub async fn filters() -> Res<&'static [Def]> {
    Ok(crate::engine::filters::DEFS)
}
#[tauri::command]
pub async fn capabilities(core: App<'_>) -> Res<Arc<caps::Registry>> {
    let c = core.inner().clone();
    work(move || c.capabilities()).await
}
#[tauri::command]
pub async fn capability(core: App<'_>, kind: String, name: String) -> Res<Arc<caps::Detail>> {
    let c = core.inner().clone();
    work(move || c.capability(&kind, &name)).await
}
#[tauri::command]
pub async fn check_capability(core: App<'_>, kind: String, name: String) -> Res<()> {
    let c = core.inner().clone();
    work(move || c.check_capability(&kind, &name)).await
}
#[tauri::command]
pub async fn tunable(core: App<'_>, encoder: String) -> Res<Vec<caps::Opt>> {
    let c = core.inner().clone();
    work(move || c.tunable(&encoder)).await
}
#[tauri::command]
pub async fn presets(core: App<'_>) -> Res<Vec<Preset>> {
    Ok(core.presets())
}
#[tauri::command]
pub async fn put_preset(core: App<'_>, preset: Preset) -> Res<Preset> {
    core.put_preset(preset)
}
#[tauri::command]
pub async fn favourite_preset(core: App<'_>, id: String, on: bool) -> Res<()> {
    core.favourite_preset(&id, on)
}
#[tauri::command]
pub async fn delete_preset(core: App<'_>, id: String) -> Res<()> {
    core.delete_preset(&id)
}
#[tauri::command]
pub async fn restore_presets(core: App<'_>) -> Res<()> {
    core.restore_presets()
}
/// Asks where to save. Returns false when the dialog was closed.
#[tauri::command]
pub async fn export_presets(
    window: WebviewWindow,
    core: App<'_>,
    ids: Vec<String>,
    name: String,
) -> Res<bool> {
    let c = core.inner().clone();
    work(move || {
        let f = window
            .app_handle()
            .dialog()
            .file()
            .set_parent(&window)
            .set_title("Export presets")
            .set_file_name(crate::output::tidy(&name) + ".json")
            .add_filter("MediaKit presets", &["json"])
            .blocking_save_file();
        let Some(p) = f.and_then(|f| f.into_path().ok()) else {
            return Ok(false);
        };
        c.export_presets(&ids, &p).map(|_| true)
    })
    .await
}
#[tauri::command]
pub async fn import_presets(core: App<'_>, path: String) -> Res<Imported> {
    let c = core.inner().clone();
    work(move || c.import_presets(Path::new(&path))).await
}
#[tauri::command]
pub async fn apply_preset(core: App<'_>, preset: Preset, files: Vec<Chosen>) -> Res<Vec<Ready>> {
    let c = core.inner().clone();
    work(move || Ok(c.apply(&preset, &files))).await
}
#[tauri::command]
pub async fn capture_preset(core: App<'_>, operation: Operation, source: String) -> Res<Captured> {
    let c = core.inner().clone();
    work(move || c.capture(&operation, &source)).await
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
pub async fn queue_state(core: App<'_>) -> Res<State_> {
    Ok(core.queue_state())
}
#[tauri::command]
pub async fn pause(core: App<'_>, on: bool) -> Res<State_> {
    core.pause(on);
    Ok(core.queue_state())
}
#[tauri::command]
pub async fn reorder(core: App<'_>, id: u64, before: Option<u64>) -> Res<()> {
    core.reorder(id, before);
    Ok(())
}
#[tauri::command]
pub async fn duplicate(core: App<'_>, id: u64) -> Res<Started> {
    let c = core.inner().clone();
    work(move || c.duplicate(id)).await
}
#[tauri::command]
pub async fn change_job(
    core: App<'_>,
    id: u64,
    name: Option<String>,
    folder: Option<String>,
) -> Res<()> {
    let c = core.inner().clone();
    work(move || c.change(id, name, folder)).await
}
#[tauri::command]
pub async fn job_request(core: App<'_>, id: u64) -> Res<Request> {
    core.request(id)
}
/// Flashes the taskbar button when MediaKit isn't in front.
#[tauri::command]
pub async fn attention(window: WebviewWindow) -> Res<()> {
    if !window.is_focused().unwrap_or(true) {
        let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
    }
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
            "overlay" => d
                .set_title("Choose a picture")
                .add_filter("Pictures", &["png", "jpg", "jpeg", "webp", "bmp"]),
            "lut" => d
                .set_title("Choose a colour lookup table")
                .add_filter("Lookup tables", &["cube"]),
            "presets" => d
                .set_title("Import presets")
                .add_filter("MediaKit presets", &["json"]),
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

/// Stops running jobs, waits for their unfinished files to be removed, then closes. Waiting jobs stay in
/// the queue for next time.
#[tauri::command]
pub async fn quit(app: AppHandle, core: App<'_>) -> Res<()> {
    let c = core.inner().clone();
    work(move || {
        c.suspend();
        for _ in 0..100 {
            if c.running() == 0 {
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
