//! MediaKit backend. See docs/architecture.md for how the pieces fit together.
mod commands;
pub mod core;
pub mod domain;
pub mod engine;
pub mod log;
pub mod names;
pub mod output;
pub mod place;
pub mod presets;
pub mod process;
pub mod settings;
mod update;

use crate::core::{Core, Event};
use tauri::{webview::PageLoadEvent, Emitter, Manager, RunEvent, WindowEvent};

/// Without WebView2 there is no window to show an error in, so Windows shows it.
#[cfg(windows)]
fn webview_missing() -> bool {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::*};
    if tauri::webview_version().is_ok() {
        return false;
    }
    let w = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (title, open) = (w("MediaKit"), w("open"));
    let text = w("MediaKit needs the Microsoft Edge WebView2 Runtime, which isn't on this computer. It's a free part of Windows from Microsoft.\n\nOpen Microsoft's download page now?");
    let page = w("https://developer.microsoft.com/microsoft-edge/webview2/");
    unsafe {
        if MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_YESNO | MB_ICONINFORMATION,
        ) == IDYES
        {
            ShellExecuteW(
                std::ptr::null_mut(),
                open.as_ptr(),
                page.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            );
        }
    }
    true
}
#[cfg(not(windows))]
fn webview_missing() -> bool {
    false
}

pub fn run() {
    // A portable copy keeps the window's own data beside it too. This has to be known before the window exists.
    let at = place::place();
    if let (Some(_), Some(d), None) = (
        &at.home,
        &at.data,
        std::env::var_os("WEBVIEW2_USER_DATA_FOLDER"),
    ) {
        std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", d.join("webview"));
    }
    if webview_missing() {
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let dir = place::place()
                .data
                .clone()
                .map_or_else(|| app.path().app_local_data_dir(), Ok)?;
            let h = app.handle().clone();
            let core = Core::new(&dir, move |e| {
                let _ = match e {
                    Event::Jobs(j) => h.emit("jobs", j),
                    Event::Job(j) => h.emit("job", j),
                    Event::Queue(s) => h.emit("queue-state", s),
                    Event::Progress(p) => h.emit("job-progress", p),
                    Event::Engine(s) => h.emit("engine-progress", s),
                };
            })
            .map_err(|e| format!("{} {}", e.message, e.detail.unwrap_or_default()))?;
            app.manage(core);
            app.manage(update::Updates::default());
            Ok(())
        })
        // The window starts hidden, so it never flashes white.
        .on_page_load(|w, p| {
            if p.event() == PageLoadEvent::Finished {
                let _ = w.window().show();
            }
        })
        .on_window_event(|w, e| {
            if let WindowEvent::CloseRequested { api, .. } = e {
                let n = w.state::<std::sync::Arc<Core>>().running();
                if n > 0 {
                    api.prevent_close();
                    let _ = w.emit("confirm-close", n);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::boot,
            commands::engine,
            commands::set_engine,
            commands::use_engine,
            commands::engine_view,
            commands::install_engine,
            commands::cancel_engine,
            commands::check_engine,
            commands::remove_engine,
            commands::update_check,
            commands::update_download,
            commands::update_cancel,
            commands::update_install,
            commands::open_page,
            commands::save_settings,
            commands::expand,
            commands::inspect,
            commands::close_file,
            commands::thumbnail,
            commands::preview_open,
            commands::preview_close,
            commands::preview_frame,
            commands::preview_strip,
            commands::preview_chunk,
            commands::sample,
            commands::sample_cancel,
            commands::sample_compare,
            commands::sample_open,
            commands::hardware,
            commands::wave,
            commands::silences,
            commands::listen,
            commands::measure,
            commands::subtitles,
            commands::fonts,
            commands::drawn,
            commands::chapters,
            commands::bars,
            commands::spectrum,
            commands::filters,
            commands::capabilities,
            commands::capability,
            commands::check_capability,
            commands::tunable,
            commands::presets,
            commands::put_preset,
            commands::favourite_preset,
            commands::delete_preset,
            commands::restore_presets,
            commands::export_presets,
            commands::import_presets,
            commands::apply_preset,
            commands::capture_preset,
            commands::queue_state,
            commands::pause,
            commands::reorder,
            commands::duplicate,
            commands::change_job,
            commands::job_request,
            commands::attention,
            commands::picture_size,
            commands::text_box,
            commands::plan,
            commands::start,
            commands::cancel,
            commands::retry,
            commands::remove,
            commands::open_result,
            commands::reveal_source,
            commands::open_logs,
            commands::pick,
            commands::quit
        ])
        .build(tauri::generate_context!())
        .expect("MediaKit couldn't start")
        .run(|app, e| {
            if let RunEvent::Exit = e {
                app.state::<std::sync::Arc<Core>>().close_preview();
            }
        });
}
