//! Application state and the processing queue. Independent of Tauri, so tests drive it directly.
use crate::{
    domain::*,
    engine::{self, plan, probe, Engine},
    log::Log,
    output::{self, Journal, Temp},
    process::{self, Cancel},
    settings::Settings,
};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    panic::{catch_unwind, AssertUnwindSafe},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
    thread,
    time::{Instant, SystemTime},
};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub id: u64,
    pub progress: Option<f64>,
    pub speed: Option<f64>,
    pub eta: Option<f64>,
}
pub enum Event {
    Jobs(Vec<JobView>),
    Progress(Progress),
}

#[derive(Serialize, Debug)]
pub struct Started {
    pub ids: Vec<u64>,
    /// Names left alone because the user chose to skip existing files.
    pub skipped: Vec<String>,
}

type Stamp = (String, u64, Option<SystemTime>);
struct Job {
    view: JobView,
    request: Request,
    /// Sources as they were when the job was planned. `None` after a retry, which plans again.
    stamps: Option<Vec<Stamp>>,
    cancel: Arc<Cancel>,
}
impl Job {
    fn target(&self) -> PathBuf {
        Path::new(&self.view.plan.folder).join(&self.view.plan.output)
    }
}
struct Prepared {
    media: Arc<MediaInfo>,
    extra: Vec<Arc<MediaInfo>>,
    built: plan::Built,
}
impl Prepared {
    fn stamps(&self) -> Vec<Stamp> {
        std::iter::once(&self.media)
            .chain(&self.extra)
            .map(|m| (m.path.clone(), m.size, m.modified))
            .collect()
    }
}

pub struct Core {
    pub dir: PathBuf,
    pub log: Log,
    journal: Journal,
    settings: Mutex<Settings>,
    engine: Mutex<Option<Res<Arc<Engine>>>>,
    files: Mutex<HashMap<String, Arc<MediaInfo>>>,
    reading: Mutex<HashMap<String, Arc<Cancel>>>,
    jobs: Mutex<(u64, Vec<Job>)>,
    emit: Box<dyn Fn(Event) + Send + Sync>,
}

/// A panic elsewhere must not lock the user out of their queue.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
fn cancelled() -> AppError {
    AppError::new("Cancelled")
}

impl Core {
    pub fn new(dir: &Path, emit: impl Fn(Event) + Send + Sync + 'static) -> Res<Arc<Self>> {
        let fail = |e: std::io::Error| {
            AppError::with("MediaKit can't use its data folder.", e.to_string())
        };
        fs::create_dir_all(dir).map_err(fail)?;
        Ok(Arc::new(Self {
            dir: dir.into(),
            log: Log::new(dir),
            journal: Journal::open(dir).map_err(fail)?,
            settings: Mutex::new(Settings::load(&dir.join("settings.json"))),
            engine: Mutex::default(),
            files: Mutex::default(),
            reading: Mutex::default(),
            jobs: Mutex::default(),
            emit: Box::new(emit),
        }))
    }

    /* Settings and engine */
    pub fn settings(&self) -> Settings {
        lock(&self.settings).clone()
    }
    /// Engine locations are changed only through `set_engine`, which checks them first.
    pub fn save_settings(self: &Arc<Self>, mut new: Settings) -> Res<Settings> {
        let mut s = lock(&self.settings);
        (new.ffmpeg, new.ffprobe) = (s.ffmpeg.clone(), s.ffprobe.clone());
        *s = new.save(&self.dir.join("settings.json"))?;
        let saved = s.clone();
        drop(s);
        self.pump();
        Ok(saved)
    }
    fn find(&self, ffmpeg: Option<&str>, ffprobe: Option<&str>) -> Res<Arc<Engine>> {
        let r = engine::discover::discover(ffmpeg, ffprobe, &self.dir.join("engine-cache.json"))
            .map(Arc::new);
        match &r {
            Ok(e) => self
                .log
                .write(&format!("engine {} ({})", e.version, e.license)),
            Err(e) => self
                .log
                .write(&format!("engine unavailable: {}", e.message)),
        }
        r
    }
    pub fn engine(&self, refresh: bool) -> Res<Arc<Engine>> {
        let mut g = lock(&self.engine);
        if refresh {
            let _ = fs::remove_file(self.dir.join("engine-cache.json"));
        }
        if refresh || !matches!(&*g, Some(Ok(e)) if e.ffmpeg.is_file() && e.ffprobe.is_file()) {
            let s = self.settings();
            *g = Some(self.find(s.ffmpeg.as_deref(), s.ffprobe.as_deref()));
        }
        g.clone().unwrap()
    }
    pub fn set_engine(&self, ffmpeg: Option<String>, ffprobe: Option<String>) -> Res<Arc<Engine>> {
        let e = self.find(ffmpeg.as_deref(), ffprobe.as_deref())?;
        let mut s = lock(&self.settings);
        *s = Settings {
            ffmpeg,
            ffprobe,
            ..s.clone()
        }
        .save(&self.dir.join("settings.json"))?;
        drop(s);
        *lock(&self.engine) = Some(Ok(e.clone()));
        Ok(e)
    }

    /* Files */
    pub fn inspect(&self, path: &str) -> Res<Arc<MediaInfo>> {
        let p = Path::new(path);
        if !p.is_absolute() {
            return Err(AppError::new("This file location isn't valid."));
        }
        let meta = fs::metadata(p).ok();
        if let Some(m) = lock(&self.files).get(path).filter(|m| {
            meta.as_ref()
                .is_some_and(|x| x.len() == m.size && x.modified().ok() == m.modified)
        }) {
            return Ok(m.clone());
        }
        let e = self.engine(false)?;
        let cancel = Arc::new(Cancel::default());
        lock(&self.reading).insert(path.into(), cancel.clone());
        let r = probe::probe(&e, p, &cancel);
        lock(&self.reading).remove(path);
        let m = Arc::new(r?);
        lock(&self.files).insert(path.into(), m.clone());
        Ok(m)
    }
    pub fn close(&self, path: &str) {
        if let Some(c) = lock(&self.reading).remove(path) {
            c.cancel();
        }
        lock(&self.files).remove(path);
    }
    pub fn known(&self, path: &str) -> bool {
        lock(&self.files).contains_key(path)
    }
    pub fn thumbnail(&self, path: &str) -> Res<Option<Vec<u8>>> {
        probe::thumbnail(
            &*self.engine(false)?,
            &*self.inspect(path)?,
            &Default::default(),
        )
    }

    /* Planning */
    fn prepare(&self, r: &Request) -> Res<Prepared> {
        let e = self.engine(false)?;
        let media = self.inspect(&r.source)?;
        let extra = match &r.operation {
            Operation::Replace { additions, .. } => additions
                .iter()
                .map(|a| self.inspect(&a.path))
                .collect::<Res<Vec<_>>>()?,
            _ => vec![],
        };
        let built = plan::build(&e, &media, &r.operation, &extra)?;
        Ok(Prepared {
            media,
            extra,
            built,
        })
    }
    /// Chooses a name nothing else uses: not on disk, not a pending job, not earlier in this batch.
    fn view(
        &self,
        r: &Request,
        p: &Prepared,
        jobs: &[Job],
        batch: &mut HashSet<String>,
    ) -> Res<PlanView> {
        let folder = r.folder.clone().unwrap_or_else(|| p.media.folder.clone());
        let dir = PathBuf::from(&folder);
        if !dir.is_absolute() {
            return Err(AppError::new("Choose an output folder."));
        }
        let base = match &r.name {
            Some(n) => n.trim().to_string(),
            None => {
                let stem = Path::new(&p.media.name)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Output");
                let suffix = if self.settings().naming == "suffix" {
                    match r.operation.id() {
                        "extract" => " - audio",
                        "convert" => " - converted",
                        "replace" => " - new audio",
                        "remove" => " - no audio",
                        _ => " - new container",
                    }
                } else {
                    ""
                };
                let track = p
                    .built
                    .track_label
                    .as_ref()
                    .filter(|_| r.label_track)
                    .map(|l| format!(" - {l}"))
                    .unwrap_or_default();
                output::tidy(&format!("{stem}{track}{suffix}"))
            }
        };
        if let Some(e) = output::name_error(&base) {
            return Err(AppError::new(e));
        }
        let b = &p.built;
        let is_source = |x: &Path| {
            p.stamps()
                .iter()
                .any(|s| output::same_path(Path::new(&s.0), x))
        };
        let on_disk = |x: &Path| {
            output::occupied(x)
                || jobs.iter().any(|j| {
                    !matches!(j.view.status, Status::Failed | Status::Cancelled)
                        && output::same_path(&j.target(), x)
                })
        };
        let wanted = dir.join(format!("{base}.{}", b.ext));
        let clash = if is_source(&wanted) {
            Some("source")
        } else if on_disk(&wanted) {
            Some("exists")
        } else {
            None
        };
        let output = output::free_name(&dir, &base, &b.ext, |x| {
            on_disk(x) || is_source(x) || batch.contains(&x.to_string_lossy().to_lowercase())
        });
        let target = dir.join(&output).to_string_lossy().into_owned();
        batch.insert(target.to_lowercase());
        let quote = |a: &String| {
            if a.is_empty() || a.contains([' ', '&', '(', ')', '\'', ';']) {
                format!("\"{a}\"")
            } else {
                a.clone()
            }
        };
        let command = std::iter::once("ffmpeg".to_string())
            .chain(b.args.iter().chain([&target]).map(quote))
            .collect::<Vec<_>>()
            .join(" ");
        Ok(PlanView {
            source: r.source.clone(),
            lanes: b.lanes.clone(),
            quality: b.quality.clone(),
            ext: b.ext.clone(),
            size: b.size,
            duration: b.duration,
            total: b.total,
            blocked: b.blocked.clone(),
            needs: b.needs.clone(),
            copy: b.copy,
            command,
            folder,
            base,
            output,
            clash,
        })
    }
    pub fn plan(&self, requests: &[Request]) -> Vec<Res<PlanView>> {
        let ready: Vec<_> = requests.iter().map(|r| self.prepare(r)).collect();
        let jobs = lock(&self.jobs);
        let mut batch = HashSet::new();
        requests
            .iter()
            .zip(ready)
            .map(|(r, p)| self.view(r, &p?, &jobs.1, &mut batch))
            .collect()
    }

    /* Queue */
    pub fn start(self: &Arc<Self>, requests: Vec<Request>) -> Res<Started> {
        let ready = requests
            .iter()
            .map(|r| self.prepare(r))
            .collect::<Res<Vec<_>>>()?;
        let skip = self.settings().existing == "skip";
        let mut out = Started {
            ids: vec![],
            skipped: vec![],
        };
        let mut g = lock(&self.jobs);
        let (mut batch, mut made) = (HashSet::new(), vec![]);
        for (r, p) in requests.into_iter().zip(ready) {
            let v = self.view(&r, &p, &g.1, &mut batch)?;
            if let Some(b) = &v.blocked {
                return Err(AppError::new(b.clone()));
            }
            if skip && v.clash == Some("exists") {
                out.skipped.push(format!("{}.{}", v.base, v.ext));
                continue;
            }
            g.0 += 1;
            out.ids.push(g.0);
            let view = JobView {
                id: g.0,
                op: r.operation.id(),
                source: p.media.name.clone(),
                plan: v,
                status: Status::Waiting,
                progress: None,
                speed: None,
                eta: None,
                error: None,
                warning: None,
                took: None,
                result_size: None,
            };
            made.push(Job {
                view,
                stamps: Some(p.stamps()),
                request: r,
                cancel: Arc::default(),
            });
        }
        g.1.extend(made);
        drop(g);
        self.pump();
        Ok(out)
    }
    pub fn jobs(&self) -> Vec<JobView> {
        lock(&self.jobs).1.iter().map(|j| j.view.clone()).collect()
    }
    pub fn active(&self) -> usize {
        lock(&self.jobs)
            .1
            .iter()
            .filter(|j| !j.view.status.done())
            .count()
    }
    fn changed(&self) {
        (self.emit)(Event::Jobs(self.jobs()));
    }
    fn update(&self, id: u64, f: impl FnOnce(&mut JobView)) {
        if let Some(j) = lock(&self.jobs).1.iter_mut().find(|j| j.view.id == id) {
            f(&mut j.view);
        }
        self.changed();
    }
    /// Starts waiting jobs up to the chosen limit. Called whenever something could have freed a slot.
    fn pump(self: &Arc<Self>) {
        let limit = self.settings().concurrency;
        let mut start = vec![];
        {
            let mut g = lock(&self.jobs);
            let running =
                g.1.iter()
                    .filter(|j| !j.view.status.done() && j.view.status != Status::Waiting)
                    .count();
            let free = limit.saturating_sub(running);
            for j in
                g.1.iter_mut()
                    .filter(|j| j.view.status == Status::Waiting)
                    .take(free)
            {
                j.view.status = Status::Inspecting;
                start.push((
                    j.view.id,
                    j.request.clone(),
                    j.stamps.clone(),
                    j.cancel.clone(),
                ));
            }
        }
        self.changed();
        for (id, request, stamps, cancel) in start {
            let me = self.clone();
            thread::spawn(move || {
                let clock = Instant::now();
                let r = catch_unwind(AssertUnwindSafe(|| {
                    me.process(id, &request, stamps, &cancel)
                }))
                .unwrap_or_else(|_| {
                    Err(AppError::new(
                        "Something unexpected went wrong. Retry, or check the log.",
                    ))
                });
                let took = clock.elapsed().as_secs_f64();
                let status = match &r {
                    Ok(_) => Status::Completed,
                    Err(_) if cancel.is_cancelled() => Status::Cancelled,
                    Err(_) => Status::Failed,
                };
                me.log.write(&match &r {
                    Err(e) if status == Status::Failed => format!(
                        "job {id} {} failed: {} {}",
                        request.operation.id(),
                        e.message,
                        e.detail.as_deref().unwrap_or("")
                    ),
                    _ => format!(
                        "job {id} {} {status:?} in {took:.1}s",
                        request.operation.id()
                    ),
                });
                me.update(id, |v| {
                    (v.status, v.took, v.eta, v.speed) = (status, Some(took), None, None);
                    match r {
                        Ok((path, size, warning)) => {
                            v.plan.output = path
                                .file_name()
                                .unwrap_or_default()
                                .to_string_lossy()
                                .into_owned();
                            (v.progress, v.result_size, v.warning) =
                                (Some(1.0), Some(size), warning);
                        }
                        Err(e) if status == Status::Failed => v.error = Some(e),
                        Err(_) => {}
                    }
                });
                me.pump();
            });
        }
    }

    fn process(
        &self,
        id: u64,
        request: &Request,
        stamps: Option<Vec<Stamp>>,
        cancel: &Arc<Cancel>,
    ) -> Res<(PathBuf, u64, Option<AppError>)> {
        // Inspect again: files can change or disappear while a job waits.
        let p = self.prepare(request)?;
        let before = p.stamps();
        if stamps.is_some_and(|s| s != before) {
            return Err(AppError::new("The source file changed after this job was added. Check it, then retry to use the new version."));
        }
        if let Some(b) = &p.built.blocked {
            return Err(AppError::new(b.clone()));
        }
        let engine = self.engine(false)?;
        let (folder, base) = {
            let g = lock(&self.jobs);
            let v =
                &g.1.iter()
                    .find(|j| j.view.id == id)
                    .ok_or_else(cancelled)?
                    .view
                    .plan;
            (PathBuf::from(&v.folder), v.base.clone())
        };
        fs::read_dir(&folder).map_err(|e| output::explain(&e, &folder))?;
        if output::free_space(&folder).is_some_and(|f| (f as f64) < p.built.size + 10e6) {
            return Err(output::explain(
                &std::io::ErrorKind::StorageFull.into(),
                &folder,
            ));
        }
        let b = &p.built;
        let temp = Temp::reserve(&folder, &b.ext, &self.journal)?;
        if cancel.is_cancelled() {
            return Err(cancelled());
        }
        self.update(id, |v| v.status = Status::Processing);
        // -y applies only to the temporary file reserved above.
        let mut args: Vec<String> = [
            "-hide_banner",
            "-nostdin",
            "-v",
            "error",
            "-nostats",
            "-progress",
            "pipe:1",
            "-stats_period",
            "0.25",
            "-y",
        ]
        .map(String::from)
        .into();
        args.extend(b.args.iter().cloned());
        args.push(temp.path.to_string_lossy().into_owned());
        let (mut time, mut speed, mut ended) = (None::<f64>, None::<f64>, false);
        let done = process::lines(&engine.ffmpeg, &args, cancel, |l| match l.split_once('=') {
            Some(("out_time_us", v)) => time = v.trim().parse::<f64>().ok().map(|t| t / 1e6),
            Some(("speed", v)) => {
                speed = v
                    .trim()
                    .trim_end_matches('x')
                    .parse()
                    .ok()
                    .filter(|s| *s > 0.0)
            }
            Some(("progress", v)) => {
                ended = v.trim() == "end";
                let progress = b.duration.zip(time).map(|(d, t)| (t / d).clamp(0.0, 1.0));
                let eta = b
                    .duration
                    .zip(time)
                    .zip(speed)
                    .map(|((d, t), s)| ((d - t) / s).max(0.0));
                if let Some(j) = lock(&self.jobs).1.iter_mut().find(|j| j.view.id == id) {
                    (j.view.progress, j.view.speed, j.view.eta) = (progress, speed, eta);
                }
                (self.emit)(Event::Progress(Progress {
                    id,
                    progress,
                    speed,
                    eta,
                }));
            }
            _ => {}
        })
        .map_err(|e| AppError::with("The media engine couldn't be started.", e.to_string()))?;
        if cancel.is_cancelled() {
            return Err(cancelled());
        }
        if !done.ok || !ended {
            return Err(self.failure(&done, &folder));
        }
        self.update(id, |v| (v.status, v.eta) = (Status::Verifying, None));
        let mut warning = verify(&engine, &temp.path, &b.expect, cancel)?;
        if cancel.is_cancelled() {
            return Err(cancelled());
        }
        for (path, size, modified) in &before {
            if !fs::metadata(path).is_ok_and(|m| m.len() == *size && m.modified().ok() == *modified)
            {
                return Err(AppError::new("The source file changed while it was being used, so the result was discarded. Retry when the file is no longer changing."));
            }
        }
        if !done.stderr.is_empty() {
            warning = Some(AppError::with("The file was created, but parts of the source couldn't be read cleanly. Check the result.", done.stderr));
        }
        let size = fs::metadata(&temp.path)
            .map_err(|e| output::explain(&e, &folder))?
            .len();
        let used = |x: &Path| {
            output::occupied(x)
                || lock(&self.jobs).1.iter().any(|j| {
                    j.view.id != id && !j.view.status.done() && output::same_path(&j.target(), x)
                })
        };
        let path = temp.finalize(&folder, &base, &b.ext, used)?;
        Ok((path, size, warning))
    }
    fn failure(&self, f: &process::Finished, folder: &Path) -> AppError {
        let e = &f.stderr;
        let has = |s: &str| e.contains(s);
        if has("No space left") || output::free_space(folder).is_some_and(|n| n < 1 << 20) {
            return AppError {
                detail: Some(e.clone()),
                ..output::explain(&std::io::ErrorKind::StorageFull.into(), folder)
            };
        }
        let m = if !folder.is_dir() {
            "The output folder is no longer available. Reconnect the drive or choose another folder."
        } else if has("Permission denied") {
            "Windows blocked reading or writing a file. Another app may be using it."
        } else if has("not currently supported in container")
            || has("Could not write header")
            || has("incorrect codec parameters")
        {
            "One of the tracks can't be stored in this file type. MKV holds almost everything."
        } else if has("Invalid data found") || has("Error opening input") {
            "The source file is damaged or incomplete, so it couldn't be processed."
        } else {
            "The file couldn't be created."
        };
        AppError::with(
            m,
            if e.is_empty() {
                format!("FFmpeg ended with code {:?}", f.code)
            } else {
                e.clone()
            },
        )
    }

    pub fn cancel(&self, id: u64) {
        {
            let mut g = lock(&self.jobs);
            let Some(j) =
                g.1.iter_mut()
                    .find(|j| j.view.id == id && !j.view.status.done())
            else {
                return;
            };
            j.cancel.cancel();
            if j.view.status == Status::Waiting {
                j.view.status = Status::Cancelled;
            }
        }
        self.changed();
    }
    pub fn cancel_all(&self) {
        // Waiting jobs first, so none starts while the running ones stop.
        let mut list = self.jobs();
        list.sort_by_key(|j| j.status != Status::Waiting);
        list.iter().for_each(|j| self.cancel(j.id));
    }
    pub fn retry(self: &Arc<Self>, id: u64) {
        if let Some(j) = lock(&self.jobs).1.iter_mut().find(|j| {
            j.view.id == id && matches!(j.view.status, Status::Failed | Status::Cancelled)
        }) {
            (j.stamps, j.cancel) = (None, Arc::default());
            let v = &mut j.view;
            (v.status, v.progress, v.error, v.warning, v.took) =
                (Status::Waiting, None, None, None, None);
        }
        self.pump();
    }
    pub fn remove(&self, id: Option<u64>) {
        lock(&self.jobs).1.retain(|j| {
            !j.view.status.done()
                || id.is_some_and(|i| i != j.view.id)
                || (id.is_none() && j.view.status == Status::Failed)
        });
        self.changed();
    }
    /// The finished file of a completed job.
    pub fn result(&self, id: u64) -> Res<PathBuf> {
        let p = lock(&self.jobs)
            .1
            .iter()
            .find(|j| j.view.id == id && j.view.status == Status::Completed)
            .map(Job::target);
        p.filter(|p| p.is_file())
            .ok_or_else(|| AppError::new("This file was moved, renamed or deleted."))
    }
}

/// Reads the headers of the new file. An exit code alone never counts as success.
fn verify(
    e: &Engine,
    path: &Path,
    want: &plan::Expect,
    cancel: &Arc<Cancel>,
) -> Res<Option<AppError>> {
    let bad = |d: String| {
        AppError::with("The new file didn't pass its check, so it was discarded. The source file wasn't changed.", d)
    };
    let got = probe::probe(e, path, cancel).map_err(|x| bad(x.detail.unwrap_or(x.message)))?;
    let main = |k: Kind| {
        matches!(
            k,
            Kind::Video | Kind::Audio | Kind::Subtitle | Kind::Attachment
        )
    };
    let same =
        |a: &str, b: &str| a == b || (["ass", "ssa"].contains(&a) && ["ass", "ssa"].contains(&b));
    let a: Vec<_> = want.streams.iter().filter(|s| main(s.kind)).collect();
    let b: Vec<_> = got
        .streams
        .iter()
        .filter(|s| s.kind.is_some_and(main))
        .collect();
    let fits = a.len() == b.len()
        && a.iter().zip(&b).all(|(w, g)| {
            g.is(w.kind)
                && same(&w.codec, &g.codec)
                && (w.channels.is_none() || w.channels == g.channels)
                && (w.rate.is_none() || w.rate == g.sample_rate)
        });
    if !fits {
        let list = |v: Vec<String>| v.join(", ");
        return Err(bad(format!(
            "Expected {}. Found {}.",
            list(
                a.iter()
                    .map(|s| format!("{} {:?} {:?}", s.codec, s.channels, s.rate))
                    .collect()
            ),
            list(
                b.iter()
                    .map(|s| format!("{} {:?} {:?}", s.codec, s.channels, s.sample_rate))
                    .collect()
            )
        )));
    }
    let Some(d) = want.duration else {
        return Ok(None);
    };
    let unsure = |t: &str, x: String| Ok(Some(AppError::with(t, x)));
    let Some(g) = got.duration else {
        return unsure("The file was created, but its length couldn't be checked. Play it to make sure it's complete.", String::new());
    };
    let gap = (d * 0.015).max(1.5);
    let text = format!("Expected {d:.1} s, found {g:.1} s.");
    if g < d - want.slack - gap {
        return if want.strict {
            Err(bad(text))
        } else {
            unsure(
                "The file was created, but it's shorter than expected. Check that it's complete.",
                text,
            )
        };
    }
    if g > d + gap {
        return unsure(
            "The file was created, but it's longer than expected. Check the result.",
            text,
        );
    }
    Ok(None)
}
