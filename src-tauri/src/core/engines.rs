//! Which engine is used, and changing it: installing, repairing and removing the one MediaKit manages.
use super::*;
use crate::{
    engine::{
        discover::{self, Source},
        manage::{self, Ffmpeg, Kind as _, Package, Step},
    },
    place,
};
use std::{
    sync::atomic::{AtomicBool, Ordering::SeqCst},
    time::Duration,
};

#[derive(Default)]
pub(super) struct Changing {
    /// Set while an installation runs.
    cancel: Mutex<Option<Arc<Cancel>>>,
    /// Set during the short moment in which files are exchanged. No job may start then.
    swap: AtomicBool,
}

/// What Settings and the first start show about the engine.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EngineView {
    /// `ready`, `missing`, `invalid` or `incompatible`.
    pub state: String,
    pub engine: Option<Arc<Engine>>,
    pub error: Option<AppError>,
    pub managed: Option<Managed>,
    /// The engine MediaKit can install.
    pub offer: Offer,
    /// An engine the user installed, found in a usual place.
    pub found: Option<Found>,
    /// True while an installation runs.
    pub installing: bool,
}
#[derive(Serialize, Debug)]
pub struct Managed {
    pub version: String,
    pub provider: String,
    pub folder: PathBuf,
    pub bytes: u64,
    /// This MediaKit offers another build than the installed one.
    pub update: bool,
}
#[derive(Serialize, Debug)]
pub struct Offer {
    pub name: &'static str,
    pub version: &'static str,
    pub provider: &'static str,
    pub bytes: u64,
    pub unpacked: u64,
    pub license: &'static str,
    pub folder: PathBuf,
}
#[derive(Serialize, Debug)]
pub struct Found {
    pub version: String,
    pub path: PathBuf,
}

const KIND: Ffmpeg = Ffmpeg;
/// A file with this name in the folder of a managed engine: a check found changed files.
const DAMAGED: &str = "damaged";
fn broken(detail: String) -> AppError {
    AppError::with(
        "The media engine that MediaKit installed is damaged. Repair it to go on.",
        detail,
    )
    .code("invalid")
}
/// The engine this version of MediaKit can install.
pub fn engine_package() -> &'static Package {
    newest()
}
fn newest() -> &'static Package {
    &KIND.packages()[0]
}

impl Core {
    fn cache(&self) -> PathBuf {
        self.dir.join("engine-cache.json")
    }
    fn find(&self, s: &Settings) -> Res<Arc<Engine>> {
        let cache = self.cache();
        let own = manage::installed(&self.dir, &KIND);
        let full = |p: &Option<String>| p.as_deref().map(|p| place::full(p, self.home.as_deref()));
        let r = match (full(&s.ffmpeg), own) {
            (Some(f), _) => discover::chosen(&f, full(&s.ffprobe).as_deref(), &cache),
            (None, Some(i)) if s.engine != "found" => {
                if i.dir.join(DAMAGED).is_file() {
                    Err(broken("Its files have changed.".into()))
                } else {
                    discover::managed(&i.dir, &cache)
                        .map_err(|e| broken(e.detail.unwrap_or(e.message)))
                }
            }
            _ => discover::found(&cache),
        }
        .map(Arc::new);
        match &r {
            Ok(e) => self.log.write(&format!(
                "engine {} ({}, {:?})",
                e.version, e.license, e.source
            )),
            Err(e) => self
                .log
                .write(&format!("engine unavailable: {}", e.message)),
        }
        r
    }
    pub fn engine(&self, refresh: bool) -> Res<Arc<Engine>> {
        let mut g = lock(&self.engine);
        if refresh {
            let _ = fs::remove_file(self.cache());
        }
        if refresh || !matches!(&*g, Some(Ok(e)) if e.ffmpeg.is_file() && e.ffprobe.is_file()) {
            *g = Some(self.find(&self.settings()));
        }
        g.clone().unwrap()
    }
    /// Uses this engine from now on. A choice that doesn't work changes nothing.
    fn choose(&self, change: impl FnOnce(&mut Settings)) -> Res<Arc<Engine>> {
        self.idle()?;
        let mut s = self.settings();
        change(&mut s);
        let e = self.find(&s)?;
        self.adopt(&s, Some(Ok(e.clone())))?;
        Ok(e)
    }
    /// Stores the choice in `s`, and nothing else from it.
    fn adopt(&self, s: &Settings, e: Option<Res<Arc<Engine>>>) -> Res<()> {
        let mut g = lock(&self.settings);
        *g = Settings {
            engine: s.engine.clone(),
            ffmpeg: s.ffmpeg.clone(),
            ffprobe: s.ffprobe.clone(),
            ..g.clone()
        }
        .save(&self.dir.join("settings.json"))?;
        drop(g);
        *lock(&self.engine) = e;
        Ok(())
    }
    /// With a file, uses that one. Without, goes back to finding an engine.
    pub fn set_engine(&self, ffmpeg: Option<String>, ffprobe: Option<String>) -> Res<Arc<Engine>> {
        let keep = |p: Option<String>| p.map(|p| place::stored(&p, self.home.as_deref()));
        self.choose(|s| {
            s.engine = "auto".into();
            (s.ffmpeg, s.ffprobe) = (keep(ffmpeg), keep(ffprobe));
        })
    }
    /// `managed` or `found`.
    pub fn use_engine(&self, which: &str) -> Res<Arc<Engine>> {
        let e = self.choose(|s| {
            s.engine = which.into();
            (s.ffmpeg, s.ffprobe) = (None, None);
        })?;
        Ok(e)
    }
    fn idle(&self) -> Res<()> {
        if self.running() > 0 {
            return Err(AppError::new(
                "The media engine can't be changed while a job is running. Try again when it's done.",
            )
            .code("busy"));
        }
        Ok(())
    }
    pub(super) fn swapping(&self) -> bool {
        self.changing.swap.load(SeqCst)
    }

    pub fn engine_view(&self) -> EngineView {
        let r = self.engine(false);
        let own = manage::installed(&self.dir, &KIND);
        let p = newest();
        let found = match &r {
            Ok(e) if e.source == Source::Found => Ok((**e).clone()),
            _ => discover::found(&self.cache()),
        };
        EngineView {
            state: r.as_ref().err().map_or("ready".into(), |e| {
                e.code.clone().unwrap_or_else(|| "invalid".into())
            }),
            error: r.as_ref().err().cloned(),
            engine: r.ok(),
            managed: own.map(|i| Managed {
                update: i.record.id != p.id,
                version: i.record.version,
                provider: i.record.provider,
                bytes: manage::size(&i.dir),
                folder: i.dir,
            }),
            offer: Offer {
                name: KIND.name(),
                version: p.version,
                provider: p.provider,
                bytes: p.size,
                unpacked: p.unpacked,
                license: p.license,
                folder: self.dir.join("engines"),
            },
            found: found.ok().map(|e| Found {
                version: e.version,
                path: e.ffmpeg,
            }),
            installing: lock(&self.changing.cancel).is_some(),
        }
    }
    /// Installs the newest engine this version of MediaKit was tested with. Also repairs it.
    pub fn install_engine(self: &Arc<Self>) -> Res<Arc<Engine>> {
        self.install_package(newest())
    }
    pub fn install_package(self: &Arc<Self>, p: &'static Package) -> Res<Arc<Engine>> {
        self.idle()?;
        let cancel = Arc::new(Cancel::default());
        {
            let mut g = lock(&self.changing.cancel);
            if g.is_some() {
                return Err(AppError::new(
                    "The media engine is already being installed.",
                ));
            }
            *g = Some(cancel.clone());
        }
        self.log.write(&format!("engine setup {}", p.id));
        let r = catch_unwind(AssertUnwindSafe(|| self.put_in_place(p, &cancel)))
            .unwrap_or_else(|_| Err(AppError::new("Something unexpected went wrong.")));
        self.changing.swap.store(false, SeqCst);
        *lock(&self.changing.cancel) = None;
        self.log.write(&match &r {
            Ok(e) => format!("engine setup done: {}", e.version),
            Err(e) => format!(
                "engine setup ended: {} {}",
                e.message,
                e.detail.as_deref().unwrap_or("")
            ),
        });
        self.pump();
        r
    }
    fn put_in_place(
        self: &Arc<Self>,
        p: &'static Package,
        cancel: &Arc<Cancel>,
    ) -> Res<Arc<Engine>> {
        let say = |s: Step| (self.emit)(Event::Engine(s));
        // Jobs may have started during the download. They finish with the engine they began with.
        let ready = || {
            self.changing.swap.store(true, SeqCst);
            while self.running() > 0 {
                if cancel.is_cancelled() {
                    return Err(AppError::new("Cancelled").code("cancelled"));
                }
                say(Step {
                    stage: "waiting",
                    done: 0,
                    total: 0,
                });
                thread::sleep(Duration::from_millis(250));
            }
            self.close_preview();
            Ok(())
        };
        let i = manage::install(&self.dir, &KIND, p, cancel, &say, &ready)?;
        let s = Settings {
            engine: "managed".into(),
            ffmpeg: None,
            ffprobe: None,
            ..self.settings()
        };
        let e = self.find(&s)?;
        self.adopt(&s, Some(Ok(e.clone())))?;
        // The new one works and is chosen, so earlier ones can go.
        if let Err(e) = manage::remove(&self.dir, &KIND, Some(&i.record.id)) {
            self.log.write(&format!("older engine kept: {}", e.message));
        }
        Ok(e)
    }
    pub fn cancel_engine(&self) {
        if let Some(c) = &*lock(&self.changing.cancel) {
            c.cancel();
        }
    }
    /// Reads every file of a managed engine again, and tries the engine in use from the start.
    pub fn check_engine(&self) -> Res<Arc<Engine>> {
        let s = self.settings();
        if let Some(i) = manage::installed(&self.dir, &KIND)
            .filter(|_| s.ffmpeg.is_none() && s.engine != "found")
        {
            let mark = i.dir.join(DAMAGED);
            match manage::verify(&KIND, &i, &Default::default()) {
                Ok(_) => {
                    let _ = fs::remove_file(mark);
                }
                Err(e) => {
                    self.log.write(&format!(
                        "engine check: {} {}",
                        e.message,
                        e.detail.as_deref().unwrap_or("")
                    ));
                    let _ = fs::write(mark, "");
                }
            }
        }
        self.engine(true)
    }
    /// Removes what MediaKit installed. An engine the user installed is used next, if there is one.
    pub fn remove_engine(self: &Arc<Self>) -> Res<()> {
        self.idle()?;
        if lock(&self.changing.cancel).is_some() {
            return Err(AppError::new("The media engine is being installed."));
        }
        self.changing.swap.store(true, SeqCst);
        self.close_preview();
        let r = manage::remove(&self.dir, &KIND, None).and_then(|_| {
            let s = Settings {
                engine: "auto".into(),
                ..self.settings()
            };
            self.adopt(&s, None)
        });
        self.changing.swap.store(false, SeqCst);
        self.pump();
        r
    }
}
