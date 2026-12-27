//! Application state and the processing queue. Independent of Tauri, so tests drive it directly.
mod look;
mod preview;
mod queue;
mod sound;
use crate::{
    domain::*,
    engine::{self, audio::Raw, hw::Hardware, plan, probe, video, Engine},
    log::Log,
    names,
    output::{self, Journal, Temp},
    process::{self, Cancel},
    settings::Settings,
};
pub use look::{Captured, Chosen, Ready};
pub use preview::Sample;
pub use queue::State;
use serde::Serialize;
pub use sound::{Listen, WaveView};
use std::{
    borrow::Cow,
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
    /// Bytes in the new file so far.
    pub written: Option<u64>,
}
pub enum Event {
    Jobs(Vec<JobView>),
    /// One job changed. The others stay as they are, so a long list isn't sent again each time.
    Job(Box<JobView>),
    Queue(State),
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
    /// Encodes video. One of these already uses the whole computer.
    heavy: bool,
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
            .chain(self.built.assets.iter().filter_map(|(_, p)| {
                let m = fs::metadata(p).ok()?;
                Some((p.to_string_lossy().into_owned(), m.len(), m.modified().ok()))
            }))
            .collect()
    }
}

pub struct Core {
    pub dir: PathBuf,
    pub log: Log,
    journal: Arc<Journal>,
    preview: preview::Preview,
    sounds: sound::Sounds,
    /// Keyframes found for fast cuts, by file, size and time.
    keys: Mutex<HashMap<(String, u64, u64), f64>>,
    settings: Mutex<Settings>,
    engine: Mutex<Option<Res<Arc<Engine>>>>,
    files: Mutex<HashMap<String, Arc<MediaInfo>>>,
    reading: Mutex<HashMap<String, Arc<Cancel>>>,
    jobs: Mutex<(u64, Vec<Job>)>,
    keeper: Mutex<queue::Keeper>,
    /// Held while the preset file is read or changed.
    library: Mutex<()>,
    bars_seen: Mutex<HashMap<String, Option<Rect>>>,
    emit: Box<dyn Fn(Event) + Send + Sync>,
    /// Held from reading the jobs until they're sent, so an older state never arrives after a newer one.
    telling: Mutex<()>,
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
        let (keeper, jobs) = queue::Keeper::open(dir);
        Ok(Arc::new(Self {
            dir: dir.into(),
            log: Log::new(dir),
            journal: Arc::new(Journal::open(dir).map_err(fail)?),
            preview: Default::default(),
            sounds: Default::default(),
            keys: Mutex::default(),
            settings: Mutex::new(Settings::load(&dir.join("settings.json"))),
            engine: Mutex::default(),
            files: Mutex::default(),
            reading: Mutex::default(),
            jobs: Mutex::new(jobs),
            keeper: Mutex::new(keeper),
            library: Mutex::default(),
            bars_seen: Mutex::default(),
            emit: Box::new(emit),
            telling: Mutex::default(),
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
        // What may be remembered can have changed, so the stored list follows at once.
        self.changed();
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
        lock(&self.keys).retain(|k, _| k.0 != path);
        self.forget_sounds(path);
    }
    /// Which graphics encoders work here. The first call tests them.
    pub fn hardware(&self) -> Res<Vec<Hardware>> {
        let e = self.engine(false)?;
        Ok(e.hardware
            .get_or_init(|| {
                let v = engine::hw::detect(&e, &self.dir.join("hardware-cache.json"));
                self.log.write(&format!("graphics encoders {v:?}"));
                v
            })
            .clone())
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
    /// Subtitles named by a request are read here, so the planner only ever sees text.
    fn filled<'a>(&self, op: &'a Operation) -> Res<Cow<'a, Operation>> {
        let mut op = Cow::Borrowed(op);
        match &*op {
            Operation::Video { recipe }
                if recipe.burn.as_ref().is_some_and(|b| b.doc.is_none())
                    || recipe.embed.as_ref().is_some_and(|b| b.doc.is_none()) =>
            {
                if let Operation::Video { recipe } = op.to_mut() {
                    if let Some(b) = recipe.burn.as_mut().filter(|b| b.doc.is_none()) {
                        b.doc = Some(self.subtitles(&b.path, b.stream)?);
                    }
                    if let Some(b) = recipe.embed.as_mut().filter(|b| b.doc.is_none()) {
                        b.doc = Some(self.subtitles(&b.path, None)?);
                    }
                }
            }
            Operation::Streams { layout } => {
                // FFmpeg reads UTF-8 only. Other encodings are decoded here first.
                let odd: Vec<usize> = layout
                    .items
                    .iter()
                    .enumerate()
                    .filter(|(_, i)| {
                        i.doc.is_none()
                            && i.path.as_ref().is_some_and(|p| {
                                let x = p.rsplit('.').next().unwrap_or("").to_lowercase();
                                ["srt", "vtt", "ass", "ssa"].contains(&x.as_str())
                                    && fs::read(p).is_ok_and(|b| std::str::from_utf8(&b).is_err())
                            })
                    })
                    .map(|x| x.0)
                    .collect();
                if let (false, Operation::Streams { layout }) = (odd.is_empty(), op.to_mut()) {
                    for n in odd {
                        let i = &mut layout.items[n];
                        i.doc = Some(self.subtitles(i.path.as_deref().unwrap_or(""), None)?);
                    }
                }
            }
            _ => {}
        }
        Ok(op)
    }
    fn prepare(&self, r: &Request) -> Res<Prepared> {
        let e = self.engine(false)?;
        let media = self.inspect(&r.source)?;
        let operation = self.filled(&r.operation)?;
        let extra = match &*operation {
            Operation::Replace { additions, .. } => additions
                .iter()
                .map(|a| self.inspect(&a.path))
                .collect::<Res<Vec<_>>>()?,
            Operation::Merge { others, .. } => others
                .iter()
                .map(|p| self.inspect(p))
                .collect::<Res<Vec<_>>>()?,
            Operation::Join { others, .. } => others
                .iter()
                .map(|p| self.inspect(p))
                .collect::<Res<Vec<_>>>()?,
            Operation::Mix { mix, .. } => mix
                .tracks
                .iter()
                .map(|t| self.inspect(&t.path))
                .collect::<Res<Vec<_>>>()?,
            Operation::Streams { layout } => {
                let mut v = layout
                    .items
                    .iter()
                    .map(|i| match &i.path {
                        Some(p) => self.inspect(p),
                        None => Ok(media.clone()),
                    })
                    .collect::<Res<Vec<_>>>()?;
                if let Some(p) = &layout.cover {
                    v.push(Arc::new(probe::read(
                        &e,
                        Path::new(p),
                        &Default::default(),
                    )?));
                }
                v
            }
            _ => vec![],
        };
        if let Operation::Video {
            recipe: Recipe { encode, .. },
        }
        | Operation::Merge { encode, .. } = &r.operation
        {
            let auto = encode.processor == "auto";
            if encode.processor != "cpu" && (!auto || encode.speed >= 5) {
                self.hardware()?;
            }
        }
        let keys = match &r.operation {
            Operation::Video { recipe } => video::fast_starts(&media, recipe)
                .into_iter()
                .map(|t| self.keyframe(&e, &media, t))
                .collect::<Res<Vec<_>>>()?,
            _ => vec![],
        };
        let built = plan::build(&e, &media, &operation, &extra, &keys)?;
        Ok(Prepared {
            media,
            extra,
            built,
        })
    }
    fn keyframe(&self, e: &Engine, m: &MediaInfo, at: f64) -> Res<f64> {
        let key = (m.path.clone(), m.size, (at * 1000.0) as u64);
        if let Some(t) = lock(&self.keys).get(&key) {
            return Ok(*t);
        }
        let t = preview::keyframe(e, m, at)?;
        let mut g = lock(&self.keys);
        if g.len() > 500 {
            g.clear();
        }
        g.insert(key, t);
        Ok(t)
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
            None if r.template.as_ref().is_some_and(|t| !t.trim().is_empty()) => {
                // Room for the folder, a number and the ending within what Windows apps can open.
                let room =
                    245usize.saturating_sub(folder.encode_utf16().count() + p.built.ext.len());
                if room < 12 {
                    return Err(AppError::new("The path of this folder is too long. Choose a folder closer to the start of the drive."));
                }
                names::expand(
                    r.template.as_deref().unwrap_or(""),
                    r,
                    &p.media,
                    &p.built,
                    room.min(190),
                )?
            }
            None => {
                let stem = Path::new(&p.media.name)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Output");
                let suffix = if let Some(s) = p
                    .built
                    .suffix
                    .as_deref()
                    .filter(|_| self.settings().naming == "suffix" || p.built.images.is_some())
                {
                    s
                } else if self.settings().naming == "suffix" {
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
                || jobs
                    .iter()
                    .any(|j| !j.view.status.done() && output::same_path(&j.target(), x))
        };
        let wanted = dir.join(output::free_name(&dir, &base, &b.ext, |_| false));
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
            if a.is_empty() || a.contains(['<', ' ', '&', '(', ')', '\'', ';']) {
                format!("\"{a}\"")
            } else {
                a.clone()
            }
        };
        let command = std::iter::once("ffmpeg".to_string())
            .chain(b.args.iter().chain([&target]).map(quote))
            .collect::<Vec<_>>()
            .join(" ");
        let command = b
            .before
            .iter()
            .map(|p| {
                format!(
                    "ffmpeg {}",
                    p.args.iter().map(quote).collect::<Vec<_>>().join(" ")
                )
            })
            .chain([command])
            .collect::<Vec<_>>()
            .join("\n");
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
            changes: b.changes.clone(),
            warnings: b.warnings.clone(),
            video: b.video.clone(),
            images: b.images,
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
                out.skipped
                    .push(output::free_name(Path::new(""), &v.base, &v.ext, |_| false));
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
                added: queue::now(),
                ended: None,
                preset: r.preset.clone(),
                restored: false,
                written: None,
                report: None,
            };
            made.push(Job {
                view,
                stamps: Some(p.stamps()),
                request: r,
                cancel: Arc::default(),
                heavy: p.built.heavy,
            });
        }
        g.1.extend(made);
        drop(g);
        self.changed();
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
        self.keep();
        let _g = lock(&self.telling);
        (self.emit)(Event::Jobs(self.jobs()));
    }
    /// Sends the state of one job.
    fn tell(&self, id: u64) {
        let _g = lock(&self.telling);
        let now = lock(&self.jobs)
            .1
            .iter()
            .find(|j| j.view.id == id)
            .map(|j| j.view.clone());
        if let Some(j) = now {
            (self.emit)(Event::Job(Box::new(j)));
        }
    }
    fn update(&self, id: u64, f: impl FnOnce(&mut JobView)) {
        if let Some(j) = lock(&self.jobs).1.iter_mut().find(|j| j.view.id == id) {
            f(&mut j.view);
        }
        self.keep();
        self.tell(id);
    }
    /// Starts waiting jobs up to the chosen limit. Called whenever something could have freed a slot.
    fn pump(self: &Arc<Self>) {
        let limit = self.settings().concurrency;
        let held = |waiting| self.held(waiting);
        let mut start = vec![];
        {
            let mut g = lock(&self.jobs);
            let running =
                g.1.iter()
                    .filter(|j| !j.view.status.done() && j.view.status != Status::Waiting)
                    .count();
            let waiting = g.1.iter().any(|j| j.view.status == Status::Waiting);
            let free = if held(waiting) {
                0
            } else {
                limit.saturating_sub(running)
            };
            let mut busy =
                g.1.iter()
                    .any(|j| j.heavy && !j.view.status.done() && j.view.status != Status::Waiting);
            // A video encode waits for the previous one, while light jobs may pass it.
            let ready = |j: &&mut Job| {
                let ok = j.view.status == Status::Waiting && !(j.heavy && busy);
                busy |= ok && j.heavy;
                ok
            };
            for j in g.1.iter_mut().filter(ready).take(free) {
                j.view.status = Status::Inspecting;
                start.push((
                    j.view.id,
                    j.request.clone(),
                    j.stamps.clone(),
                    j.cancel.clone(),
                ));
            }
        }
        if !start.is_empty() {
            self.keep();
        }
        for (id, request, stamps, cancel) in start {
            self.tell(id);
            let me = self.clone();
            thread::spawn(move || {
                process::stay_awake();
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
                    Err(_) if cancel.is_cancelled() && lock(&me.keeper).closing => {
                        Status::Interrupted
                    }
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
                    (v.ended, v.written) = (Some(queue::now()), None);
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

    /// Runs a job. If the graphics encoder MediaKit chose itself fails, the CPU does the work and the result says so.
    fn process(
        &self,
        id: u64,
        request: &Request,
        stamps: Option<Vec<Stamp>>,
        cancel: &Arc<Cancel>,
    ) -> Res<(PathBuf, u64, Option<AppError>)> {
        let mut graphics = false;
        let r = self.attempt(id, request, stamps, cancel, &mut graphics);
        let Err(e) = r else { return r };
        let mut again = request.clone();
        match &mut again.operation {
            Operation::Video {
                recipe: Recipe { encode, .. },
            }
            | Operation::Merge { encode, .. }
                if graphics && encode.processor == "auto" && !cancel.is_cancelled() =>
            {
                encode.processor = "cpu".into()
            }
            _ => return Err(e),
        }
        self.log.write(&format!(
            "job {id} graphics encoder failed, using the CPU: {}",
            e.detail.unwrap_or_default()
        ));
        self.update(id, |v| (v.progress, v.eta) = (Some(0.0), None));
        let (p, n, w) = self.attempt(id, &again, None, cancel, &mut false)?;
        Ok((p, n, w.or_else(|| Some(AppError::new("The graphics card couldn't encode this video, so the CPU did it with the same quality level. The file is complete.")))))
    }
    /// `graphics` is set when the graphics encoder itself failed.
    fn attempt(
        &self,
        id: u64,
        request: &Request,
        stamps: Option<Vec<Stamp>>,
        cancel: &Arc<Cancel>,
        graphics: &mut bool,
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
        if output::free_space(&folder).is_some_and(|f| {
            (f as f64)
                < p.built.size
                    * if p.built.copy && !p.built.before.is_empty() {
                        2.0
                    } else {
                        1.0
                    }
                    + 10e6
        }) {
            return Err(output::explain(
                &std::io::ErrorKind::StorageFull.into(),
                &folder,
            ));
        }
        let b = &p.built;
        // A set of pictures is written to a folder that gets its final name when it's complete.
        let temp = if b.pattern.is_some() {
            Temp::folder(&folder, "frames", &self.journal)?
        } else {
            Temp::reserve(&folder, &b.ext, &self.journal)?
        };
        let work = if b.before.is_empty() && b.files.is_empty() && b.assets.is_empty() {
            None
        } else {
            Some(Temp::folder(&folder, "work", &self.journal)?)
        };
        if cancel.is_cancelled() {
            return Err(cancelled());
        }
        self.update(id, |v| v.status = Status::Processing);
        let (target, place) = match &b.pattern {
            Some(p) => (p.clone(), Some(temp.path.as_path())),
            None => (
                temp.path.to_string_lossy().into_owned(),
                work.as_ref().map(|w| w.path.as_path()),
            ),
        };
        let tell = |progress, speed, eta, written| {
            if let Some(j) = lock(&self.jobs).1.iter_mut().find(|j| j.view.id == id) {
                (j.view.progress, j.view.speed, j.view.eta) = (progress, speed, eta);
                j.view.written = written;
            }
            (self.emit)(Event::Progress(Progress {
                id,
                progress,
                speed,
                eta,
                written,
            }));
        };
        let mut done = preview::run(&engine, b, &target, place, cancel, tell)?;
        // Encoders can miss a target size on difficult pictures. Repeat the last run with what was learned.
        if let Some(limit) = b.limit {
            let mut last = b.clone();
            last.before.clear();
            for _ in 0..2 {
                let size = fs::metadata(&temp.path).map_or(0, |m| m.len()) as f64;
                if !done.ok || cancel.is_cancelled() || size <= limit {
                    break;
                }
                plan::scale_bitrate(&mut last.args, limit / size * 0.985);
                done = preview::run(&engine, &last, &target, place, cancel, tell)?;
            }
        }
        if cancel.is_cancelled() {
            return Err(cancelled());
        }
        if !done.ok {
            let mut e = self.failure(&done, &folder);
            if b.video.as_ref().is_some_and(|v| v.hardware)
                && e.message == "The file couldn't be created."
            {
                *graphics = true;
                e.message =
                    "The graphics card couldn't encode this video. Choose CPU, then try again."
                        .into();
            }
            return Err(e);
        }
        self.update(id, |v| (v.status, v.eta) = (Status::Verifying, None));
        if let Some(w) = &work {
            let read = |n: &str| {
                fs::read_to_string(w.path.join(n))
                    .ok()
                    .and_then(|t| Raw::parse(&t))
            };
            if let Some(r) = read("loud.json") {
                let end = read("out.json");
                let report = Report {
                    before: r.side("input"),
                    dynamic: end.as_ref().is_some_and(Raw::dynamic),
                    after: end.map(|x| x.side("output")),
                };
                self.update(id, |v| v.report = Some(report));
            }
        }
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
        let size = if b.pattern.is_some() {
            pictures(&temp.path).iter().map(|p| p.1).sum()
        } else {
            fs::metadata(&temp.path)
                .map_err(|e| output::explain(&e, &folder))?
                .len()
        };
        if let Some(l) = b.limit.filter(|l| size as f64 > l * 1.02) {
            warning = warning.or_else(|| Some(AppError::new(format!("The file is {:.1} MB, a little over the {:.1} MB you asked for. Choose a smaller target if it has to fit.", size as f64 / 1_048_576.0, l / 1_048_576.0))));
        }
        drop(work);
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
        self.keep();
        self.tell(id);
    }
    pub fn cancel_all(&self) {
        // Waiting jobs first, so none starts while the running ones stop.
        let mut list = self.jobs();
        list.sort_by_key(|j| j.status != Status::Waiting);
        list.iter().for_each(|j| self.cancel(j.id));
    }
    pub fn retry(self: &Arc<Self>, id: u64) {
        if let Some(j) = lock(&self.jobs).1.iter_mut().find(|j| {
            j.view.id == id
                && matches!(
                    j.view.status,
                    Status::Failed | Status::Cancelled | Status::Interrupted
                )
        }) {
            (j.stamps, j.cancel) = (None, Arc::default());
            let v = &mut j.view;
            (v.status, v.progress, v.error, v.warning, v.took) =
                (Status::Waiting, None, None, None, None);
            v.report = None;
            v.ended = None;
        }
        self.changed();
        self.pump();
    }
    pub fn remove(&self, id: Option<u64>) {
        lock(&self.jobs).1.retain(|j| {
            !j.view.status.done()
                || id.is_some_and(|i| i != j.view.id)
                || (id.is_none() && matches!(j.view.status, Status::Failed | Status::Interrupted))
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
        p.filter(|p| p.exists())
            .ok_or_else(|| AppError::new("This file was moved, renamed or deleted."))
    }
}

/// Name and size of every picture in a finished set.
fn pictures(folder: &Path) -> Vec<(PathBuf, u64)> {
    let mut v: Vec<_> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|f| Some((f.path(), f.metadata().ok()?.len())))
        .collect();
    v.sort();
    v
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
    if want.raw {
        return match fs::metadata(path).map(|m| m.len()) {
            Ok(n) if n > 0 => Ok(None),
            _ => Err(bad("The file is empty.".into())),
        };
    }
    let mut path = path.to_path_buf();
    if let Some((count, spare)) = want.images {
        let all = pictures(&path);
        let n = all.len() as u64;
        if n == 0 || n + spare < count || all.iter().any(|p| p.1 == 0) {
            return Err(bad(format!("Expected about {count} pictures, found {n}.")));
        }
        path = all[all.len() - 1].0.clone();
    }
    let got = probe::read(e, &path, cancel).map_err(|x| bad(x.detail.unwrap_or(x.message)))?;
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
    if let Some(n) = want.chapters.filter(|n| *n != got.chapters) {
        return Err(bad(format!(
            "Expected {n} chapters, found {}.",
            got.chapters
        )));
    }
    let picture = got.of(Kind::Video).next();
    if let (Some((w, h)), Some(p)) = (want.size, picture) {
        if (p.width, p.height) != (Some(w), Some(h)) {
            return Err(bad(format!(
                "Expected {w} × {h}, found {:?} × {:?}.",
                p.width, p.height
            )));
        }
    }
    if want.transfer.is_some() && picture.is_some_and(|p| p.transfer != want.transfer) {
        return Err(bad("The HDR colour information is missing.".into()));
    }
    let Some(d) = want.duration else {
        return Ok(None);
    };
    let unsure = |t: &str, x: String| Ok(Some(AppError::with(t, x)));
    let Some(g) = got.duration else {
        return unsure("The file was created, but its length couldn't be checked. Play it to make sure it's complete.", String::new());
    };
    let gap = (d * 0.015).max(want.gap.unwrap_or(1.5));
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
