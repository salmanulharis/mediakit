//! Helpers shared by the scenario tests.
#![allow(dead_code, unused_imports)]
pub use mediakit_lib::{core::*, domain::*, output};
pub use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex, OnceLock},
    thread::sleep,
    time::{Duration, Instant, SystemTime},
};

pub struct Lab {
    pub core: Arc<Core>,
    pub dir: PathBuf,
    pub seen: Arc<Mutex<HashMap<u64, Vec<Status>>>>,
    pub progress: Arc<Mutex<Vec<Progress>>>,
    pub before: Vec<(PathBuf, u64, SystemTime, String)>,
}
pub fn engine() -> Arc<mediakit_lib::engine::Engine> {
    static E: OnceLock<Arc<mediakit_lib::engine::Engine>> = OnceLock::new();
    E.get_or_init(|| {
        let d = Path::new(env!("CARGO_TARGET_TMPDIR")).join("engine");
        Core::new(&d, |_| {})
            .unwrap()
            .engine(false)
            .expect("FFmpeg must be installed")
    })
    .clone()
}
pub fn ff(dir: &Path, args: &[&str]) {
    let o = Command::new(&engine().ffmpeg)
        .current_dir(dir)
        .args(["-hide_banner", "-v", "error", "-nostdin", "-y"])
        .args(args)
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
}
/// Hashes the stored packets of the selected streams, so two files can be compared without decoding.
pub fn packets(f: &Path, map: &str) -> Vec<String> {
    let o = Command::new(&engine().ffmpeg)
        .args(["-v", "error", "-nostdin", "-i"])
        .arg(f)
        .args([
            "-map",
            map,
            "-c",
            "copy",
            "-f",
            "streamhash",
            "-hash",
            "md5",
            "-",
        ])
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    String::from_utf8_lossy(&o.stdout)
        .lines()
        // FFmpeg 9.0 writes `0,a,MD5=…`. FFmpeg 9.1 writes a header and `0, size, …`.
        .filter(|l| !l.starts_with('#'))
        .map(|l| l.rsplit([',', '=']).next().unwrap().trim().to_string())
        .collect()
}
pub fn whole(f: &Path) -> String {
    use std::hash::Hasher;
    let mut h = std::hash::DefaultHasher::new();
    h.write(&fs::read(f).unwrap());
    format!("{:x}", h.finish())
}
impl Lab {
    pub fn new(name: &str) -> Self {
        let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
        let _ = fs::remove_dir_all(&root);
        let dir = root.join("മീഡിയ test & files");
        fs::create_dir_all(&dir).unwrap();
        let (seen, progress) = (
            Arc::new(Mutex::new(HashMap::<u64, Vec<Status>>::new())),
            Arc::new(Mutex::new(vec![])),
        );
        let (s, p) = (seen.clone(), progress.clone());
        let note = move |j: &JobView| {
            let mut g = s.lock().unwrap();
            let v = g.entry(j.id).or_default();
            if v.last() != Some(&j.status) {
                v.push(j.status)
            }
        };
        let core = Core::new(&root.join("data"), move |e| match e {
            Event::Jobs(j) => j.iter().for_each(&note),
            Event::Job(j) => note(&j),
            Event::Queue(_) | Event::Engine(_) => {}
            Event::Progress(x) => p.lock().unwrap().push(x),
        })
        .unwrap();
        Self {
            core,
            dir,
            seen,
            progress,
            before: vec![],
        }
    }
    pub fn make(&self, name: &str, args: &[&str]) -> PathBuf {
        ff(&self.dir, &[args, &[name]].concat());
        self.dir.join(name)
    }
    /// Records every source so `finish` can prove none of them changed.
    pub fn watch(&mut self) {
        self.before = fs::read_dir(&self.dir)
            .unwrap()
            .flatten()
            .filter(|e| e.path().is_file())
            .map(|e| {
                (
                    e.path(),
                    e.metadata().unwrap().len(),
                    e.metadata().unwrap().modified().unwrap(),
                    whole(&e.path()),
                )
            })
            .collect();
    }
    pub fn info(&self, p: &Path) -> Arc<MediaInfo> {
        self.core
            .inspect(p.to_str().unwrap())
            .unwrap_or_else(|e| panic!("{e:?}"))
    }
    pub fn req(&self, p: &Path, operation: Operation) -> Request {
        Request {
            source: p.to_str().unwrap().into(),
            folder: Some(self.out().to_str().unwrap().into()),
            name: None,
            label_track: false,
            template: None,
            index: None,
            preset: None,
            operation,
        }
    }
    pub fn out(&self) -> PathBuf {
        let o = self.dir.join("out");
        fs::create_dir_all(&o).unwrap();
        o
    }
    pub fn job(&self, id: u64) -> JobView {
        self.core.jobs().into_iter().find(|j| j.id == id).unwrap()
    }
    /// Fails when a job stops making progress. Total time depends on what else the computer is doing.
    pub fn wait(&self, id: u64) -> JobView {
        let (mut since, mut last) = (Instant::now(), None);
        loop {
            let j = self.job(id);
            if j.status.done() {
                return j;
            }
            let now = Some((j.status, j.progress));
            if now != last {
                (since, last) = (Instant::now(), now);
            }
            assert!(
                since.elapsed() < Duration::from_secs(60),
                "job {id} stalled at {last:?}"
            );
            sleep(Duration::from_millis(20));
        }
    }
    pub fn wait_for(&self, id: u64, s: Status) {
        let t = Instant::now();
        while self.job(id).status != s {
            assert!(
                t.elapsed() < Duration::from_secs(20) && !self.job(id).status.done(),
                "never reached {s:?}: {:?}",
                self.job(id)
            );
            sleep(Duration::from_millis(5));
        }
    }
    pub fn run(&self, r: Request) -> (PathBuf, Arc<MediaInfo>) {
        let id = self
            .core
            .start(vec![r])
            .unwrap_or_else(|e| panic!("{e:?}"))
            .ids[0];
        let j = self.wait(id);
        assert_eq!(j.status, Status::Completed, "{:?}", j.error);
        assert!(j.warning.is_none(), "{:?}", j.warning);
        let p = self.core.result(id).unwrap();
        let i = self.info(&p);
        (p, i)
    }
    /// Like `run`, for results the inspector doesn't open as media.
    pub fn run_picture(&self, r: Request) -> (PathBuf, MediaInfo) {
        let id = self
            .core
            .start(vec![r])
            .unwrap_or_else(|e| panic!("{e:?}"))
            .ids[0];
        let j = self.wait(id);
        assert_eq!(j.status, Status::Completed, "{:?}", j.error);
        let p = self.core.result(id).unwrap();
        let i = mediakit_lib::engine::probe::read(&engine(), &p, &Default::default()).unwrap();
        (p, i)
    }
    pub fn finish(self) {
        assert!(!self.before.is_empty());
        for (p, len, time, hash) in &self.before {
            let m = fs::metadata(p).unwrap();
            assert_eq!(
                (m.len(), m.modified().unwrap(), whole(p)),
                (*len, *time, hash.clone()),
                "{} changed",
                p.display()
            );
        }
        assert_eq!(temps(&self.dir), 0, "temporary files left behind");
        assert_eq!(self.core.active(), 0);
    }
}
pub fn temps(d: &Path) -> usize {
    fs::read_dir(d)
        .unwrap()
        .flatten()
        .map(|e| {
            if e.file_name().to_string_lossy().starts_with(".mediakit-") {
                1
            } else if e.path().is_dir() {
                temps(&e.path())
            } else {
                0
            }
        })
        .sum()
}
pub fn opts(format: &str) -> AudioOpts {
    AudioOpts {
        format: format.into(),
        kbps: 192,
        rate: 0,
        channels: 0,
        depth: 0,
    }
}
pub fn codecs(m: &MediaInfo) -> Vec<&str> {
    m.streams.iter().map(|s| s.codec.as_str()).collect()
}
pub fn near(a: Option<f64>, b: f64) {
    assert!((a.unwrap() - b).abs() < 0.3, "{a:?} is not about {b}");
}

/// H.264, three languages in three codecs, three subtitle tracks, chapters and a font attachment.
pub fn movie(l: &Lab, name: &str) -> PathBuf {
    fs::write(
        l.dir.join("a.srt"),
        "1\n00:00:01,000 --> 00:00:03,000\nനമസ്കാരം\n\n2\n00:00:06,000 --> 00:00:09,000\nWorld\n",
    )
    .unwrap();
    fs::write(l.dir.join("ch.txt"), ";FFMETADATA1\ntitle=Test ചിത്രം\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=5000\ntitle=Start\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=5000\nEND=12000\ntitle=End\n").unwrap();
    fs::write(l.dir.join("font.ttf"), [0u8, 1, 0, 0, 0, 0, 0, 0]).unwrap();
    let p = l.make(
        name,
        &[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=640x360:r=25:d=12",
            "-f",
            "lavfi",
            "-i",
            "sine=440:d=12",
            "-f",
            "lavfi",
            "-i",
            "sine=660:d=12",
            "-f",
            "lavfi",
            "-i",
            "sine=880:d=12",
            "-i",
            "a.srt",
            "-i",
            "ch.txt",
            "-map",
            "0",
            "-map",
            "1",
            "-map",
            "2",
            "-map",
            "3",
            "-map",
            "4",
            "-map",
            "4",
            "-map",
            "4",
            "-map_metadata",
            "5",
            "-map_chapters",
            "5",
            "-attach",
            "font.ttf",
            "-metadata:s:t",
            "mimetype=font/ttf",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-bf",
            "2",
            "-c:a:0",
            "aac",
            "-ac:a:0",
            "2",
            "-c:a:1",
            "ac3",
            "-ac:a:1",
            "6",
            "-c:a:2",
            "libopus",
            "-c:s",
            "srt",
            "-c:s:2",
            "ass",
            "-metadata:s:a:0",
            "language=mal",
            "-metadata:s:a:0",
            "title=മലയാളം: Stereo?",
            "-metadata:s:a:1",
            "language=eng",
            "-metadata:s:a:2",
            "language=tam",
            "-metadata:s:s:0",
            "language=mal",
            "-metadata:s:s:1",
            "language=eng",
            "-disposition:a:0",
            "default",
            "-disposition:s:1",
            "forced",
        ],
    );
    for f in ["a.srt", "ch.txt", "font.ttf"] {
        fs::remove_file(l.dir.join(f)).unwrap();
    }
    p
}
