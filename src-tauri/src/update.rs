//! Updates of MediaKit itself, through Tauri's updater. An update is installed only if its signature belongs
//! to the public key in `tauri.conf.json`. Without a key, which is how the repository ships, there is no
//! update service and the window says so. MediaKit looks for updates only when asked.
use crate::{
    core::Core,
    domain::{AppError, Res},
    place,
};
use serde::Serialize;
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

#[derive(Default)]
pub struct Updates {
    found: Mutex<Option<Update>>,
    /// Downloaded and checked, waiting for the user to install it.
    ready: Mutex<Option<Vec<u8>>>,
    stop: Mutex<Option<Arc<tauri::async_runtime::Mutex<bool>>>>,
}
fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    pub version: String,
    pub notes: String,
    pub date: Option<String>,
    /// False for a portable copy, which is replaced by hand.
    pub installs: bool,
}
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct About {
    pub version: String,
    /// `beta` for a version such as 0.9.0-beta.1, otherwise `stable`.
    pub channel: &'static str,
    /// `installed`, `portable` or `folder`.
    pub kind: &'static str,
    /// True once this build knows where updates come from and whose signature to trust.
    pub updates: bool,
    /// The portable folder can't be changed, so nothing is remembered.
    pub temporary: bool,
}

/// Only a copy with its own uninstaller was put there by the installer.
fn kind() -> &'static str {
    if place::place().home.is_some() {
        "portable"
    } else if std::env::current_exe().is_ok_and(|p| p.with_file_name("uninstall.exe").is_file()) {
        "installed"
    } else {
        "folder"
    }
}
fn configured(app: &AppHandle) -> bool {
    let c = app.config().plugins.0.get("updater");
    let has = |k: &str, f: fn(&serde_json::Value) -> bool| c.and_then(|c| c.get(k)).is_some_and(f);
    has("pubkey", |v| {
        v.as_str().is_some_and(|s| !s.trim().is_empty())
    }) && has("endpoints", |v| v.as_array().is_some_and(|a| !a.is_empty()))
}
pub fn about(app: &AppHandle) -> About {
    let v = &app.package_info().version;
    About {
        version: v.to_string(),
        channel: if v.pre.is_empty() { "stable" } else { "beta" },
        kind: kind(),
        updates: configured(app),
        temporary: place::place().temporary,
    }
}

fn explain(e: &Error) -> AppError {
    let (m, code) = match e {
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::MissingSignedVersion
        | Error::SignedVersionMismatch { .. } => (
            "This update isn't signed by MediaKit, so it was deleted. Nothing was installed.",
            "integrity",
        ),
        Error::ReleaseNotFound | Error::TargetNotFound(_) | Error::TargetsNotFound(_) => (
            "The update service didn't give a usable answer. Try again later.",
            "network",
        ),
        _ => (
            "MediaKit couldn't reach the update service. Check your internet connection, then try again.",
            "network",
        ),
    };
    AppError::with(m, e.to_string()).code(code)
}

pub async fn check(app: &AppHandle) -> Res<Option<Release>> {
    if !configured(app) {
        return Err(AppError::new(
            "This build has no update service yet. New versions are announced on GitHub.",
        )
        .code("unset"));
    }
    let u = app
        .updater_builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| explain(&e))?
        .check()
        .await
        .map_err(|e| explain(&e))?;
    let s = app.state::<Updates>();
    let r = u.as_ref().map(|u| Release {
        version: u.version.clone(),
        // Shown as plain text only.
        notes: u
            .body
            .clone()
            .unwrap_or_default()
            .chars()
            .take(6000)
            .collect(),
        date: u.date.map(|d| d.date().to_string()),
        installs: kind() == "installed",
    });
    let mut f = lock(&s.found);
    if f.as_ref().map(|x| &x.version) != u.as_ref().map(|x| &x.version) {
        *lock(&s.ready) = None;
    }
    *f = u;
    Ok(r)
}

/// An installer larger than this can't be one of ours.
const MOST: u64 = 300 << 20;

pub async fn download(app: &AppHandle) -> Res<()> {
    let s = app.state::<Updates>();
    let Some(u) = lock(&s.found).clone() else {
        return Err(AppError::new("Check for updates first."));
    };
    if kind() != "installed" {
        return Err(AppError::new(
            "Only an installed MediaKit can update itself.",
        ));
    }
    let stop = Arc::new(tauri::async_runtime::Mutex::new(false));
    {
        let mut g = lock(&s.stop);
        if g.is_some() {
            return Err(AppError::new("The update is already being downloaded."));
        }
        *g = Some(stop.clone());
    }
    let (mut done, mut told) = (0u64, Instant::now() - Duration::from_secs(1));
    let last = Arc::new(Mutex::new((Instant::now(), false)));
    let (seen, h) = (last.clone(), app.clone());
    let get = u.download(
        move |n, total| {
            done += n as u64;
            *lock(&seen) = (Instant::now(), done.max(total.unwrap_or(0)) > MOST);
            if told.elapsed() > Duration::from_millis(150) || Some(done) == total {
                told = Instant::now();
                let _ = h.emit("update-progress", (done, total));
            }
        },
        || {},
    );
    // Ends the download when it's cancelled, goes quiet or grows too large.
    let watch = async {
        loop {
            if tauri::async_runtime::spawn_blocking(|| {
                std::thread::sleep(Duration::from_millis(150))
            })
            .await
            .is_err()
                || *stop.lock().await
            {
                return AppError::new("Cancelled").code("cancelled");
            }
            let (at, large) = *lock(&last);
            if large {
                return AppError::new("The update is larger than expected, so it was stopped.")
                    .code("integrity");
            }
            if at.elapsed() > Duration::from_secs(40) {
                return explain(&Error::Network("No data arrived.".into()));
            }
        }
    };
    let r = race(get, watch).await;
    *lock(&s.stop) = None;
    match r {
        Ok(b) => {
            *lock(&s.ready) = Some(b);
            Ok(())
        }
        Err(e) => {
            app.state::<Arc<Core>>().log.write(&format!(
                "update: {} {}",
                e.message,
                e.detail.as_deref().unwrap_or("")
            ));
            Err(e)
        }
    }
}
/// The first of the two to finish. Dropping the download closes its connection.
async fn race(
    get: impl std::future::Future<Output = Result<Vec<u8>, Error>>,
    watch: impl std::future::Future<Output = AppError>,
) -> Res<Vec<u8>> {
    let (mut get, mut watch) = (std::pin::pin!(get), std::pin::pin!(watch));
    std::future::poll_fn(|c| {
        use std::task::Poll::*;
        if let Ready(r) = get.as_mut().poll(c) {
            return Ready(r.map_err(|e| explain(&e)));
        }
        watch.as_mut().poll(c).map(Err)
    })
    .await
}
pub async fn cancel(app: &AppHandle) {
    let s = lock(&app.state::<Updates>().stop).clone();
    if let Some(s) = s {
        *s.lock().await = true;
    }
}

/// Starts the installer and ends MediaKit. Refused while a job runs.
pub fn install(app: &AppHandle) -> Res<()> {
    let (s, core) = (app.state::<Updates>(), app.state::<Arc<Core>>());
    let (u, b) = (lock(&s.found).clone(), lock(&s.ready).clone());
    let (Some(u), Some(b)) = (u, b) else {
        return Err(AppError::new("Download the update first."));
    };
    // From here on no job starts, so none can be interrupted.
    core.hold();
    if core.running() > 0 {
        core.resume();
        return Err(
            AppError::new("A job is still running. Install the update when it's done.")
                .code("busy"),
        );
    }
    core.close_preview();
    core.log.write(&format!("installing update {}", u.version));
    u.install(b).map_err(|e| {
        core.resume();
        explain(&e)
    })
}
