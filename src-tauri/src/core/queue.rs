//! The queue on disk. One JSON file holds up to 500 jobs, which is far below the point where a database
//! would help. Only settings, names and results are kept, never media. A job that was running when MediaKit
//! ended is marked as interrupted and starts again only when asked, from the beginning.
use super::*;
use serde::Deserialize;
use std::fs::{File, OpenOptions};

const VERSION: u32 = 1;
const MOST: usize = 500;

/// Whether waiting jobs may start, and why not.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct State {
    pub paused: bool,
    /// Set while the scheduler itself holds jobs back.
    pub reason: Option<String>,
}
#[derive(Default)]
pub(super) struct Keeper {
    path: PathBuf,
    /// Held open so a second MediaKit doesn't write the same file.
    lock: Option<File>,
    last: String,
    pub(super) state: State,
    pub(super) closing: bool,
    pub(super) checking: bool,
}
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Saved {
    version: u32,
    next: u64,
    paused: bool,
    jobs: Vec<serde_json::Value>,
}
/// The part of a plan that still means something later.
#[derive(Serialize, Deserialize)]
struct Entry {
    id: u64,
    request: Request,
    status: Status,
    source: String,
    added: u64,
    ended: Option<u64>,
    took: Option<f64>,
    result_size: Option<u64>,
    error: Option<AppError>,
    warning: Option<AppError>,
    stamps: Option<Vec<Stamp>>,
    heavy: bool,
    ext: String,
    size: f64,
    duration: Option<f64>,
    folder: String,
    base: String,
    output: String,
    changes: Vec<String>,
    quality: String,
}
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}
fn restore(e: Entry) -> Job {
    let status = if e.status.done() || e.status == Status::Waiting {
        e.status
    } else {
        Status::Interrupted
    };
    Job {
        view: JobView {
            id: e.id,
            op: e.request.operation.id(),
            source: e.source,
            plan: PlanView {
                source: e.request.source.clone(),
                lanes: vec![],
                quality: Quality {
                    tone: "info",
                    title: e.quality,
                    text: String::new(),
                },
                ext: e.ext,
                size: e.size,
                duration: e.duration,
                total: e.duration,
                blocked: None,
                needs: Needs::default(),
                copy: !e.heavy,
                changes: e.changes,
                warnings: vec![],
                video: None,
                images: None,
                command: String::new(),
                folder: e.folder,
                base: e.base,
                output: e.output,
                clash: None,
            },
            status,
            progress: None,
            speed: None,
            eta: None,
            error: e.error,
            warning: e.warning,
            took: e.took,
            result_size: e.result_size,
            added: e.added,
            ended: e.ended,
            preset: e.request.preset.clone(),
            restored: true,
            written: None,
            report: None,
        },
        stamps: e.stamps,
        request: e.request,
        cancel: Arc::default(),
        heavy: e.heavy,
    }
}
impl Keeper {
    /// Reads what the last session left. Without the lock, this session keeps its queue to itself.
    pub(super) fn open(dir: &Path) -> (Self, (u64, Vec<Job>)) {
        let mut o = OpenOptions::new();
        o.write(true).create(true).truncate(false);
        #[cfg(windows)]
        std::os::windows::fs::OpenOptionsExt::share_mode(&mut o, 0);
        let mut k = Self {
            path: dir.join("queue.json"),
            lock: o.open(dir.join("queue.lock")).ok(),
            ..Default::default()
        };
        let Some(b) = k.lock.as_ref().and_then(|_| fs::read(&k.path).ok()) else {
            return (k, (0, vec![]));
        };
        let s = match serde_json::from_slice::<Saved>(&b) {
            Ok(s) if s.version <= VERSION => s,
            _ => {
                let _ = fs::rename(&k.path, k.path.with_extension("unreadable.json"));
                return (k, (0, vec![]));
            }
        };
        let jobs: Vec<Job> = s
            .jobs
            .into_iter()
            .filter_map(|j| serde_json::from_value::<Entry>(j).ok())
            .map(restore)
            .collect();
        // Nothing runs after a restart until the user says so.
        k.state.paused = jobs.iter().any(|j| j.view.status == Status::Waiting);
        let next = jobs
            .iter()
            .map(|j| j.view.id)
            .max()
            .unwrap_or(0)
            .max(s.next);
        (k, (next, jobs))
    }
}
#[cfg(windows)]
fn on_battery() -> bool {
    use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut s: SYSTEM_POWER_STATUS = unsafe { std::mem::zeroed() };
    unsafe { GetSystemPowerStatus(&mut s) != 0 && s.ACLineStatus == 0 }
}
#[cfg(not(windows))]
fn on_battery() -> bool {
    false
}

impl Core {
    /// Old entries go, then the file is written if anything in it changed.
    pub(super) fn keep(&self) {
        let s = self.settings();
        let mut g = lock(&self.jobs);
        if s.keep_days > 0 {
            let old = now().saturating_sub(u64::from(s.keep_days) * 86_400);
            g.1.retain(|j| {
                !j.view.restored
                    || !j.view.status.done()
                    || j.view.ended.unwrap_or(j.view.added) >= old
            });
        }
        let done = g.1.iter().filter(|j| j.view.status.done()).count();
        let mut spare = done.saturating_sub(MOST);
        g.1.retain(|j| {
            let go = spare > 0 && j.view.status.done();
            spare -= usize::from(go);
            !go
        });
        let jobs =
            g.1.iter()
                .filter(|j| {
                    s.history
                        || !matches!(
                            j.view.status,
                            Status::Completed | Status::Cancelled | Status::Failed
                        )
                })
                .filter_map(|j| {
                    let v = &j.view;
                    serde_json::to_value(Entry {
                        id: v.id,
                        request: j.request.clone(),
                        status: v.status,
                        source: v.source.clone(),
                        added: v.added,
                        ended: v.ended,
                        took: v.took,
                        result_size: v.result_size,
                        error: v.error.clone(),
                        warning: v.warning.clone(),
                        stamps: j.stamps.clone(),
                        heavy: j.heavy,
                        ext: v.plan.ext.clone(),
                        size: v.plan.size,
                        duration: v.plan.duration,
                        folder: v.plan.folder.clone(),
                        base: v.plan.base.clone(),
                        output: v.plan.output.clone(),
                        changes: v.plan.changes.clone(),
                        quality: v.plan.quality.title.clone(),
                    })
                    .ok()
                })
                .collect::<Vec<_>>();
        let next = g.0;
        // The keeper is locked first, so an older list can't be written over a newer one.
        let mut k = lock(&self.keeper);
        drop(g);
        if k.lock.is_none() {
            return;
        }
        let text = serde_json::to_string(&Saved {
            version: VERSION,
            next,
            paused: k.state.paused,
            jobs,
        })
        .unwrap_or_default();
        if text == k.last {
            return;
        }
        let tmp = k.path.with_extension("json.tmp");
        match fs::write(&tmp, &text).and_then(|_| fs::rename(&tmp, &k.path)) {
            Ok(()) => k.last = text,
            Err(e) => self.log.write(&format!("queue couldn't be saved: {e}")),
        }
    }
    pub fn queue_state(&self) -> State {
        lock(&self.keeper).state.clone()
    }
    /// Running jobs go on. Only waiting ones are held back.
    pub fn pause(self: &Arc<Self>, on: bool) {
        let state = {
            let mut k = lock(&self.keeper);
            k.state.paused = on;
            k.state.clone()
        };
        // Said here too, because starting jobs only reports a queue that is held back.
        (self.emit)(Event::Queue(state));
        self.pump();
    }
    /// True when no new job may start now.
    pub(super) fn held(self: &Arc<Self>, waiting: bool) -> bool {
        let battery = waiting && self.settings().battery && on_battery();
        let mut k = lock(&self.keeper);
        let swap = self.swapping();
        let reason = if swap {
            Some("Waiting for the media engine".to_string())
        } else {
            battery.then(|| "Waiting for mains power".to_string())
        };
        let held = k.state.paused || k.closing || battery || swap;
        let changed = k.state.reason != reason;
        k.state.reason = reason;
        let look = battery && !std::mem::replace(&mut k.checking, true);
        let state = k.state.clone();
        drop(k);
        if look {
            let me = Arc::downgrade(self);
            thread::spawn(move || {
                thread::sleep(std::time::Duration::from_secs(20));
                if let Some(c) = me.upgrade() {
                    lock(&c.keeper).checking = false;
                    c.pump();
                }
            });
        }
        if changed || state.paused {
            (self.emit)(Event::Queue(state));
        }
        held
    }
    /// Puts a waiting job in front of another one, or at the end.
    pub fn reorder(&self, id: u64, before: Option<u64>) {
        {
            let mut g = lock(&self.jobs);
            let Some(i) =
                g.1.iter()
                    .position(|j| j.view.id == id && j.view.status == Status::Waiting)
            else {
                return;
            };
            let j = g.1.remove(i);
            let at = before
                .and_then(|b| g.1.iter().position(|j| j.view.id == b))
                .unwrap_or(g.1.len());
            g.1.insert(at, j);
        }
        self.changed();
    }
    /// The settings of a job, exactly as they were when it was added.
    pub fn request(&self, id: u64) -> Res<Request> {
        lock(&self.jobs)
            .1
            .iter()
            .find(|j| j.view.id == id)
            .map(|j| j.request.clone())
            .ok_or_else(|| AppError::new("This job is no longer in the list."))
    }
    pub fn duplicate(self: &Arc<Self>, id: u64) -> Res<Started> {
        self.start(vec![self.request(id)?])
    }
    /// Changes where a waiting job saves its file.
    pub fn change(&self, id: u64, name: Option<String>, folder: Option<String>) -> Res<()> {
        let mut r = self.request(id)?;
        (r.name, r.folder) = (name, folder);
        let p = self.prepare(&r)?;
        {
            let mut g = lock(&self.jobs);
            let Some(i) =
                g.1.iter()
                    .position(|j| j.view.id == id && j.view.status == Status::Waiting)
            else {
                return Err(AppError::new("This job has already started."));
            };
            let old = g.1.remove(i);
            let v = self.view(&r, &p, &g.1, &mut HashSet::new());
            let (v, r) = match v {
                Ok(v) => (v, r),
                Err(e) => {
                    g.1.insert(i, old);
                    return Err(e);
                }
            };
            let view = JobView {
                plan: v,
                restored: false,
                ..old.view
            };
            g.1.insert(
                i,
                Job {
                    view,
                    request: r,
                    stamps: Some(p.stamps()),
                    ..old
                },
            );
        }
        self.changed();
        Ok(())
    }
    /// Stops running jobs for closing. They're kept as interrupted, and waiting ones stay waiting.
    pub fn suspend(&self) {
        lock(&self.keeper).closing = true;
        let g = lock(&self.jobs);
        for j in g.1.iter().filter(|j| j.view.status.running()) {
            j.cancel.cancel();
        }
    }
    /// Lets no further job start.
    pub fn hold(&self) {
        lock(&self.keeper).closing = true;
    }
    /// Starts jobs again after closing was called off.
    pub fn resume(self: &Arc<Self>) {
        lock(&self.keeper).closing = false;
        self.pump();
    }
    pub fn running(&self) -> usize {
        lock(&self.jobs)
            .1
            .iter()
            .filter(|j| j.view.status.running())
            .count()
    }
}
