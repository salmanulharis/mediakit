//! End-to-end scenarios against the installed FFmpeg, using only media generated here.
//! Run with: cargo test --test scenarios -- --test-threads 3
use mediakit_lib::{core::*, domain::*, output};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex, OnceLock},
    thread::sleep,
    time::{Duration, Instant, SystemTime},
};

struct Lab {
    core: Arc<Core>,
    dir: PathBuf,
    seen: Arc<Mutex<HashMap<u64, Vec<Status>>>>,
    progress: Arc<Mutex<Vec<Progress>>>,
    before: Vec<(PathBuf, u64, SystemTime, String)>,
}
fn engine() -> Arc<mediakit_lib::engine::Engine> {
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
fn ff(dir: &Path, args: &[&str]) {
    let o = Command::new(&engine().ffmpeg)
        .current_dir(dir)
        .args(["-hide_banner", "-v", "error", "-nostdin", "-y"])
        .args(args)
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
}
/// Hashes the stored packets of the selected streams, so two files can be compared without decoding.
fn packets(f: &Path, map: &str) -> Vec<String> {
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
        .map(|l| l.split_once(',').unwrap().1.to_string())
        .collect()
}
fn whole(f: &Path) -> String {
    use std::hash::Hasher;
    let mut h = std::hash::DefaultHasher::new();
    h.write(&fs::read(f).unwrap());
    format!("{:x}", h.finish())
}
impl Lab {
    fn new(name: &str) -> Self {
        let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
        let _ = fs::remove_dir_all(&root);
        let dir = root.join("മീഡിയ test & files");
        fs::create_dir_all(&dir).unwrap();
        let (seen, progress) = (
            Arc::new(Mutex::new(HashMap::<u64, Vec<Status>>::new())),
            Arc::new(Mutex::new(vec![])),
        );
        let (s, p) = (seen.clone(), progress.clone());
        let core = Core::new(&root.join("data"), move |e| match e {
            Event::Jobs(j) => j.iter().for_each(|j| {
                let mut g = s.lock().unwrap();
                let v = g.entry(j.id).or_default();
                if v.last() != Some(&j.status) {
                    v.push(j.status)
                }
            }),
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
    fn make(&self, name: &str, args: &[&str]) -> PathBuf {
        ff(&self.dir, &[args, &[name]].concat());
        self.dir.join(name)
    }
    /// Records every source so `finish` can prove none of them changed.
    fn watch(&mut self) {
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
    fn info(&self, p: &Path) -> Arc<MediaInfo> {
        self.core
            .inspect(p.to_str().unwrap())
            .unwrap_or_else(|e| panic!("{e:?}"))
    }
    fn req(&self, p: &Path, operation: Operation) -> Request {
        Request {
            source: p.to_str().unwrap().into(),
            folder: Some(self.out().to_str().unwrap().into()),
            name: None,
            label_track: false,
            operation,
        }
    }
    fn out(&self) -> PathBuf {
        let o = self.dir.join("out");
        fs::create_dir_all(&o).unwrap();
        o
    }
    fn job(&self, id: u64) -> JobView {
        self.core.jobs().into_iter().find(|j| j.id == id).unwrap()
    }
    /// Fails when a job stops making progress. Total time depends on what else the computer is doing.
    fn wait(&self, id: u64) -> JobView {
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
    fn wait_for(&self, id: u64, s: Status) {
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
    fn run(&self, r: Request) -> (PathBuf, Arc<MediaInfo>) {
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
    fn finish(self) {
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
fn temps(d: &Path) -> usize {
    fs::read_dir(d)
        .unwrap()
        .flatten()
        .map(|e| {
            if e.path().is_dir() {
                temps(&e.path())
            } else {
                usize::from(e.file_name().to_string_lossy().starts_with(".mediakit-"))
            }
        })
        .sum()
}
fn opts(format: &str) -> AudioOpts {
    AudioOpts {
        format: format.into(),
        kbps: 192,
        rate: 0,
        channels: 0,
        depth: 0,
    }
}
fn codecs(m: &MediaInfo) -> Vec<&str> {
    m.streams.iter().map(|s| s.codec.as_str()).collect()
}
fn near(a: Option<f64>, b: f64) {
    assert!((a.unwrap() - b).abs() < 0.3, "{a:?} is not about {b}");
}

/// H.264, three languages in three codecs, three subtitle tracks, chapters and a font attachment.
fn movie(l: &Lab, name: &str) -> PathBuf {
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

#[test]
fn a_inspect_and_extract() {
    let mut l = Lab::new("a");
    let src = movie(&l, "ചിത്രം (final) 100%.mkv");
    l.watch();
    let m = l.info(&src);
    assert_eq!(
        codecs(&m),
        ["h264", "aac", "ac3", "opus", "subrip", "subrip", "ass", "unknown"]
    );
    assert_eq!(
        (
            m.container.as_str(),
            m.chapters,
            m.streams[1].lang.as_deref(),
            m.streams[1].is_default,
            m.streams[2].channels,
            m.streams[5].forced
        ),
        ("mkv", 2, Some("mal"), true, Some(6), true)
    );
    assert_eq!(
        (m.streams[0].width, m.streams[0].fps),
        (Some(640), Some(25.0))
    );
    near(m.duration, 12.0);
    assert!(l.core.thumbnail(&m.path).unwrap().unwrap().len() > 500);

    // All three tracks at once, each in the file type that holds it unchanged.
    let reqs: Vec<_> = [1, 2, 3]
        .iter()
        .map(|t| Request {
            label_track: true,
            ..l.req(
                &src,
                Operation::Extract {
                    track: *t,
                    audio: opts("original"),
                },
            )
        })
        .collect();
    let ids = l.core.start(reqs).unwrap().ids;
    for (id, (ext, idx)) in ids.iter().zip([("m4a", 1), ("ac3", 2), ("opus", 3)]) {
        let j = l.wait(*id);
        assert_eq!(j.status, Status::Completed, "{:?}", j.error);
        let p = l.core.result(*id).unwrap();
        assert_eq!(p.extension().unwrap(), ext);
        assert_eq!(
            packets(&p, "0:a"),
            packets(&src, &format!("0:{idx}")),
            "{ext} is not an exact copy"
        );
        assert_eq!(
            l.seen.lock().unwrap()[id]
                .iter()
                .copied()
                .filter(|s| *s != Status::Waiting)
                .collect::<Vec<_>>(),
            [
                Status::Inspecting,
                Status::Processing,
                Status::Verifying,
                Status::Completed
            ]
        );
    }
    assert_eq!(
        l.job(ids[0]).plan.output,
        "ചിത്രം (final) 100% - മലയാളം Stereo.m4a"
    );
    assert_eq!(
        l.info(&l.core.result(ids[0]).unwrap()).streams[0]
            .lang
            .as_deref(),
        Some("mal")
    );
    // MKA keeps the language that a raw AC3 file loses; conversion is explicit.
    let (_, i) = l.run(l.req(
        &src,
        Operation::Extract {
            track: 2,
            audio: opts("original-mka"),
        },
    ));
    assert_eq!(
        (codecs(&i), i.streams[0].lang.as_deref()),
        (vec!["ac3"], Some("eng"))
    );
    let (_, i) = l.run(l.req(
        &src,
        Operation::Extract {
            track: 2,
            audio: opts("mp3"),
        },
    ));
    assert_eq!((codecs(&i), i.streams[0].channels), (vec!["mp3"], Some(2)));

    // A path beyond the classic 260 character limit.
    let deep = l
        .dir
        .join("ദീർഘം ".trim().repeat(12))
        .join("x".repeat(120))
        .join("y".repeat(60));
    fs::create_dir_all(&deep).unwrap();
    let r = Request {
        folder: Some(deep.to_str().unwrap().into()),
        ..l.req(
            &src,
            Operation::Extract {
                track: 1,
                audio: opts("original"),
            },
        )
    };
    let (p, _) = l.run(r);
    assert!(p.to_str().unwrap().encode_utf16().count() > 260);
    l.finish();
}

#[test]
fn b_batch_convert() {
    let mut l = Lab::new("b");
    let tone = ["-f", "lavfi", "-i", "sine=500:d=8:r=96000"];
    let wav = l.make(
        "അഭിമുഖം & talk.wav",
        &[&tone[..], &["-c:a", "pcm_s24le", "-ac", "2"]].concat(),
    );
    let mp3 = l.make(
        "Song [live] #1.mp3",
        &[
            "-f",
            "lavfi",
            "-i",
            "sine=500:d=8",
            "-ac",
            "2",
            "-metadata",
            "title=ഗാനം",
        ],
    );
    let sur = l.make("surround.flac", &["-f", "lavfi", "-i", "aevalsrc=sin(500*t)|sin(600*t)|sin(700*t)|sin(80*t)|sin(900*t)|sin(300*t):c=5.1(side):d=8"]);
    let vid = l.make(
        "clip.mp4",
        &[
            "-f",
            "lavfi",
            "-i",
            "testsrc=d=8",
            "-f",
            "lavfi",
            "-i",
            "sine=300:d=8",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
        ],
    );
    l.watch();
    assert_eq!(
        l.core
            .save_settings(Default::default())
            .unwrap()
            .concurrency,
        1
    );
    l.core
        .save_settings(mediakit_lib::settings::Settings {
            concurrency: 3,
            ..l.core.settings()
        })
        .unwrap();
    let mut reqs = vec![];
    for f in ["mp3", "m4a", "opus", "ogg", "flac", "alac", "wav"] {
        for s in [&wav, &mp3, &sur, &vid] {
            let track = l.info(s).of(Kind::Audio).next().unwrap().index;
            reqs.push(l.req(
                s,
                Operation::Convert {
                    track,
                    audio: opts(f),
                },
            ));
        }
    }
    let n = reqs.len();
    let plans: Vec<_> = l.core.plan(&reqs).into_iter().map(|p| p.unwrap()).collect();
    let s = l.core.start(reqs).unwrap();
    assert_eq!((s.ids.len(), s.skipped.len()), (n, 0));
    let mut names = std::collections::HashSet::new();
    let mut most = 0;
    while l.core.active() > 0 {
        most = most.max(
            l.core
                .jobs()
                .iter()
                .filter(|j| !j.status.done() && j.status != Status::Waiting)
                .count(),
        );
        sleep(Duration::from_millis(5));
    }
    assert!(most <= 3 && most > 1, "{most} ran at once");
    for (id, plan) in s.ids.iter().zip(plans) {
        let j = l.job(*id);
        assert_eq!(
            j.status,
            Status::Completed,
            "{} {:?}",
            j.plan.output,
            j.error
        );
        assert!(j.warning.is_none(), "{} {:?}", j.plan.output, j.warning);
        assert_eq!(
            j.plan.output, plan.output,
            "the preview must match the result"
        );
        assert!(
            names.insert(j.plan.output.to_lowercase()),
            "two jobs wrote {}",
            j.plan.output
        );
        near(l.info(&l.core.result(*id).unwrap()).duration, 8.0);
    }
    // ALAC and AAC share an extension, so the second one is numbered.
    assert!(names.contains("clip.m4a") && names.contains("clip (1).m4a"));
    let info = |n: &str| l.info(&l.out().join(n));
    assert_eq!(
        (
            info("അഭിമുഖം & talk.flac").streams[0].bit_depth,
            info("അഭിമുഖം & talk.flac").streams[0].sample_rate
        ),
        (Some(24), Some(96000))
    );
    assert_eq!(
        (
            info("അഭിമുഖം & talk.mp3").streams[0].sample_rate,
            info("surround.opus").streams[0].channels,
            info("surround.mp3").streams[0].channels
        ),
        (Some(48000), Some(6), Some(2))
    );
    // Explicit settings are applied, and lossless really is lossless.
    let (p, i) = l.run(l.req(
        &wav,
        Operation::Convert {
            track: 0,
            audio: AudioOpts {
                rate: 44100,
                channels: 1,
                depth: 16,
                ..opts("wav")
            },
        },
    ));
    assert_eq!(
        (
            i.streams[0].codec.as_str(),
            i.streams[0].sample_rate,
            i.streams[0].channels
        ),
        ("pcm_s16le", Some(44100), Some(1))
    );
    assert!(p.ends_with("അഭിമുഖം & talk (1).wav"));
    let pcm = |f: &Path| {
        Command::new(&engine().ffmpeg)
            .args(["-v", "error", "-i"])
            .arg(f)
            .args(["-map", "0:a", "-c:a", "pcm_s24le", "-f", "md5", "-"])
            .output()
            .unwrap()
            .stdout
    };
    assert_eq!(pcm(&wav), pcm(&l.out().join("അഭിമുഖം & talk.flac")));
    // Skip mode leaves existing files alone and says so.
    l.core
        .save_settings(mediakit_lib::settings::Settings {
            existing: "skip".into(),
            ..l.core.settings()
        })
        .unwrap();
    let r = l
        .core
        .start(vec![l.req(
            &wav,
            Operation::Convert {
                track: 0,
                audio: opts("mp3"),
            },
        )])
        .unwrap();
    assert_eq!(
        (r.ids.len(), r.skipped),
        (0, vec!["അഭിമുഖം & talk.mp3".to_string()])
    );
    l.finish();
}

#[test]
fn c_replace_and_add() {
    let mut l = Lab::new("c");
    let src = movie(&l, "movie.mkv");
    let mp4 = l.make(
        "plain.mp4",
        &[
            "-i",
            "movie.mkv",
            "-map",
            "0:v",
            "-map",
            "0:1",
            "-map",
            "0:4",
            "-c",
            "copy",
            "-c:s",
            "mov_text",
            "-map_chapters",
            "0",
        ],
    );
    let dub = l.make("ഡബ്.wav", &["-f", "lavfi", "-i", "sine=300:d=6"]);
    let song = l.make(
        "song.m4a",
        &["-f", "lavfi", "-i", "sine=200:d=20", "-c:a", "aac"],
    );
    let flac = l.make(
        "tone.flac",
        &["-f", "lavfi", "-i", "sine=250:d=12", "-ar", "48000"],
    );
    l.watch();
    let add = |p: &Path, lang: &str, title: &str, offset_ms: i64| Addition {
        path: p.to_str().unwrap().into(),
        stream: None,
        lang: lang.into(),
        title: title.into(),
        offset_ms,
    };
    let rep = |additions, keep, default_track, length| Operation::Replace {
        additions,
        keep,
        default_track,
        length,
    };
    let video = packets(&src, "0:v");
    let intact = |p: &Path| assert_eq!(packets(p, "0:v"), video, "video packets changed");

    // Two new languages, one original kept, the second new track plays first.
    let (p, i) = l.run(l.req(
        &src,
        rep(
            vec![
                add(&dub, "hin", "", 2500),
                add(&song, "kan", "ಕನ್ನಡ mix", -3000),
            ],
            vec![2],
            1,
            Length::Full,
        ),
    ));
    assert_eq!(
        codecs(&i),
        [
            "h264",
            "pcm_s16le",
            "aac",
            "ac3",
            "subrip",
            "subrip",
            "ass",
            "unknown"
        ]
    );
    intact(&p);
    near(i.duration, 12.0);
    let a: Vec<_> = i.of(Kind::Audio).collect();
    assert_eq!(
        a.iter()
            .map(|s| (s.lang.as_deref().unwrap(), s.is_default))
            .collect::<Vec<_>>(),
        [("hin", false), ("kan", true), ("eng", false)]
    );
    assert_eq!(
        (a[1].title.as_deref(), i.chapters, i.streams[5].forced),
        (Some("ಕನ್ನಡ mix"), 2, true)
    );
    near(Some(a[0].start), 2.5);
    assert!(a[1].start < 0.1);
    // Extracting a late track is not mistaken for a failure.
    let id = l
        .core
        .start(vec![l.req(
            &p,
            Operation::Extract {
                track: 1,
                audio: opts("mp3"),
            },
        )])
        .unwrap()
        .ids[0];
    assert_eq!(
        l.wait(id).status,
        Status::Completed,
        "{:?}",
        l.job(id).error
    );

    // Shorter audio never shortens the video unless that is chosen.
    let (p, i) = l.run(l.req(
        &mp4,
        rep(vec![add(&dub, "mal", "", 0)], vec![], 0, Length::Full),
    ));
    assert_eq!(
        codecs(&i)
            .iter()
            .filter(|c| **c != "bin_data")
            .copied()
            .collect::<Vec<_>>(),
        ["h264", "aac", "mov_text"]
    );
    intact(&p);
    near(i.duration, 12.0);
    near(i.streams[0].duration, 12.0);
    assert_eq!(i.chapters, 2);
    let (p, i) = l.run(l.req(
        &mp4,
        rep(
            vec![add(&flac, "mal", "Clean", 0)],
            vec![1],
            0,
            Length::Full,
        ),
    ));
    assert_eq!(
        i.of(Kind::Audio)
            .map(|s| s.codec.as_str())
            .collect::<Vec<_>>(),
        ["flac", "aac"]
    );
    assert_eq!(packets(&p, "0:a:0"), packets(&flac, "0:a"));
    let (_, i) = l.run(l.req(
        &src,
        rep(vec![add(&dub, "mal", "", 0)], vec![], 0, Length::Trim),
    ));
    near(i.duration, 6.0);
    let (p, i) = l.run(l.req(
        &src,
        rep(vec![add(&dub, "mal", "", 0)], vec![], 0, Length::Loop),
    ));
    near(i.duration, 12.0);
    near(i.streams[1].duration, 12.0);
    intact(&p);

    // The same offset in both directions, measured in the decoded sound.
    for (off, want) in [(1500i64, 4.5), (-1500, 1.5)] {
        let beep = l.dir.join("out").join("beep.wav");
        ff(
            &l.dir,
            &[
                "-f",
                "lavfi",
                "-i",
                "aevalsrc=if(gte(t\\,3)\\,sin(3000*t)\\,0):d=10",
                beep.to_str().unwrap(),
            ],
        );
        let (p, _) = l.run(l.req(
            &src,
            rep(vec![add(&beep, "und", "", off)], vec![], 0, Length::Full),
        ));
        let o = Command::new(&engine().ffmpeg)
            .args(["-i"])
            .arg(&p)
            .args([
                "-map",
                "0:a",
                "-af",
                "aresample=async=1:first_pts=0,silencedetect=n=-40dB:d=0.5",
                "-f",
                "null",
                "-",
            ])
            .output()
            .unwrap();
        let log = String::from_utf8_lossy(&o.stderr).into_owned();
        let at: f64 = log
            .split("silence_end: ")
            .nth(1)
            .unwrap_or_else(|| panic!("{log}"))
            .split([' ', '|', '\r', '\n'])
            .next()
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        assert!(
            (at - want).abs() < 0.06,
            "offset {off}: sound starts at {at}, expected {want}"
        );
    }
    // Settings that make no sense are blocked instead of guessed.
    for op in [
        rep(vec![add(&dub, "mal", "", 13000)], vec![], 0, Length::Full),
        rep(vec![add(&dub, "mal", "", -6500)], vec![], 0, Length::Full),
        rep(vec![], vec![], 0, Length::Full),
    ] {
        assert!(l.core.plan(&[l.req(&src, op)])[0]
            .as_ref()
            .unwrap()
            .blocked
            .is_some());
    }
    l.finish();
}

#[test]
fn d_remove_and_change_container() {
    let mut l = Lab::new("d");
    let src = movie(&l, "movie.mkv");
    let webm = l.make(
        "web.webm",
        &[
            "-f",
            "lavfi",
            "-i",
            "testsrc=s=320x180:d=6",
            "-f",
            "lavfi",
            "-i",
            "sine=300:d=6",
            "-c:v",
            "libvpx-vp9",
            "-deadline",
            "realtime",
            "-cpu-used",
            "8",
            "-c:a",
            "libopus",
        ],
    );
    let hevc = l.make(
        "hevc.mkv",
        &[
            "-f",
            "lavfi",
            "-i",
            "testsrc=s=320x180:d=6",
            "-f",
            "lavfi",
            "-i",
            "sine=300:d=6",
            "-c:v",
            "libx265",
            "-preset",
            "ultrafast",
            "-x265-params",
            "log-level=error",
            "-c:a",
            "aac",
        ],
    );
    let avi = l.make(
        "old.avi",
        &[
            "-f",
            "lavfi",
            "-i",
            "testsrc=s=320x180:d=6",
            "-f",
            "lavfi",
            "-i",
            "sine=300:d=6",
            "-c:v",
            "mpeg4",
            "-c:a",
            "mp3",
        ],
    );
    l.watch();
    let video = packets(&src, "0:v");
    // Removing the default track hands "default" to the next one.
    let (p, i) = l.run(l.req(&src, Operation::Remove { tracks: vec![1, 3] }));
    assert_eq!(
        codecs(&i),
        ["h264", "ac3", "subrip", "subrip", "ass", "unknown"]
    );
    assert!(i.streams[1].is_default && i.chapters == 2);
    assert_eq!(
        (packets(&p, "0:v"), packets(&p, "0:a")),
        (video.clone(), packets(&src, "0:2"))
    );
    let (p, i) = l.run(l.req(
        &src,
        Operation::Remove {
            tracks: vec![1, 2, 3],
        },
    ));
    assert!(!i.has(Kind::Audio));
    assert_eq!(packets(&p, "0:v"), video);

    let to = |c: &str, skip: &[u32], audio_fit, other_fit| Operation::Container {
        container: c.into(),
        skip: skip.to_vec(),
        audio_fit,
        other_fit,
        faststart: true,
        metadata: true,
    };
    // Attachments survive even when other metadata is dropped.
    let bare = Operation::Container {
        container: "mkv".into(),
        skip: vec![],
        audio_fit: Unfit::Ask,
        other_fit: Unfit::Ask,
        faststart: true,
        metadata: false,
    };
    let (_, i) = l.run(l.req(&src, bare));
    assert_eq!(
        (
            i.of(Kind::Attachment).count(),
            i.chapters,
            i.streams[1].lang.as_deref()
        ),
        (1, 0, Some("mal"))
    );
    // The font doesn't fit in MP4: blocked until someone decides, and refused if forced.
    let r = l.req(&src, to("mp4", &[], Unfit::Ask, Unfit::Ask));
    let v = l.core.plan(std::slice::from_ref(&r))[0].clone().unwrap();
    assert!(v.blocked.is_some() && v.needs.other && !v.needs.audio);
    assert!(l.core.start(vec![r]).is_err());
    let (p, i) = l.run(l.req(&src, to("mp4", &[], Unfit::Ask, Unfit::Leave)));
    assert_eq!(
        codecs(&i)
            .into_iter()
            .filter(|c| *c != "bin_data")
            .collect::<Vec<_>>(),
        ["h264", "aac", "ac3", "opus", "mov_text", "mov_text", "mov_text"]
    );
    assert_eq!(
        (packets(&p, "0:v"), i.chapters, i.streams[1].lang.as_deref()),
        (video.clone(), 2, Some("mal"))
    );
    // MOV can't hold Opus: convert or leave out, never silently.
    let v = l
        .core
        .plan(&[l.req(&src, to("mov", &[7], Unfit::Ask, Unfit::Ask))])[0]
        .clone()
        .unwrap();
    assert!(v.needs.audio && v.blocked.is_some());
    let (p, i) = l.run(l.req(&src, to("mov", &[2, 7], Unfit::Convert, Unfit::Ask)));
    assert_eq!(
        i.of(Kind::Audio)
            .map(|s| s.codec.as_str())
            .collect::<Vec<_>>(),
        ["aac", "aac"]
    );
    assert_eq!(
        packets(&p, "0:a:0"),
        packets(&src, "0:1"),
        "the fitting track must stay a copy"
    );
    let (_, i) = l.run(l.req(&src, to("mov", &[], Unfit::Leave, Unfit::Leave)));
    assert_eq!(i.of(Kind::Audio).count(), 2);
    // H.264 can't go into WebM, whatever is chosen.
    let v = l
        .core
        .plan(&[l.req(&src, to("webm", &[], Unfit::Convert, Unfit::Leave))])[0]
        .clone()
        .unwrap();
    assert!(v.needs.use_mkv && v.blocked.unwrap().contains("H.264"));
    // Everything goes to MKV, and compatible files go back.
    for (s, c, want) in [
        (&webm, "mkv", "vp9"),
        (&webm, "mp4", "vp9"),
        (&hevc, "mp4", "hevc"),
        (&avi, "mkv", "mpeg4"),
        (&avi, "mp4", "mpeg4"),
    ] {
        let (_, i) = l.run(l.req(s, to(c, &[], Unfit::Ask, Unfit::Ask)));
        assert_eq!(
            (i.streams[0].codec.as_str(), i.container.as_str()),
            (want, c)
        );
    }
    l.finish();
}

#[test]
fn e_failures_and_safety() {
    let mut l = Lab::new("e");
    let long = l.make(
        "long.wav",
        &[
            "-f",
            "lavfi",
            "-i",
            "anoisesrc=d=1500:r=48000:a=0.3",
            "-ac",
            "2",
        ],
    );
    let clip = l.make(
        "clip.mp4",
        &[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=640x360:d=20",
            "-f",
            "lavfi",
            "-i",
            "anoisesrc=d=20",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-movflags",
            "+faststart",
        ],
    );
    let bytes = fs::read(&clip).unwrap();
    fs::write(l.dir.join("cut.mp4"), &bytes[..bytes.len() / 2]).unwrap();
    fs::write(l.dir.join("junk.mkv"), vec![7u8; 50_000]).unwrap();
    fs::write(l.dir.join("empty.mp4"), b"").unwrap();
    fs::write(l.dir.join("notes.mp3"), "just text").unwrap();
    l.watch();
    let (dir, out) = (l.dir.clone(), l.out());
    let conv = |f: &str| Operation::Convert {
        track: 0,
        audio: opts(f),
    };

    for f in ["junk.mkv", "empty.mp4", "notes.mp3", "missing.mkv"] {
        let e = l.core.inspect(dir.join(f).to_str().unwrap()).unwrap_err();
        assert!(!e.message.is_empty(), "{f}");
        assert!(l
            .core
            .start(vec![l.req(&dir.join(f), conv("mp3"))])
            .is_err());
    }
    // FFmpeg exits with success on a truncated file. MediaKit must not.
    let id = l
        .core
        .start(vec![l.req(
            &dir.join("cut.mp4"),
            Operation::Container {
                container: "mkv".into(),
                skip: vec![],
                audio_fit: Unfit::Ask,
                other_fit: Unfit::Ask,
                faststart: false,
                metadata: true,
            },
        )])
        .unwrap()
        .ids[0];
    let j = l.wait(id);
    assert_eq!(j.status, Status::Failed, "{j:?}");
    assert!(!out.join("cut.mkv").exists());

    // Cancel a running job, a waiting job, then retry. An unrelated FFmpeg keeps running.
    struct Unrelated(std::process::Child);
    impl Drop for Unrelated {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let mut other = Unrelated(
        Command::new(&engine().ffmpeg)
            .args([
                "-v", "quiet", "-re", "-f", "lavfi", "-i", "anullsrc", "-f", "null", "-",
            ])
            .stdin(Stdio::null())
            .spawn()
            .unwrap(),
    );
    let ids = l
        .core
        .start(vec![l.req(&long, conv("opus")), l.req(&long, conv("flac"))])
        .unwrap()
        .ids;
    l.wait_for(ids[0], Status::Processing);
    assert_eq!(l.job(ids[1]).status, Status::Waiting);
    assert_eq!(temps(&out), 1);
    let t = Instant::now();
    while l
        .progress
        .lock()
        .unwrap()
        .iter()
        .filter(|p| p.id == ids[0] && p.progress.is_some_and(|x| x > 0.0) && p.speed.is_some())
        .count()
        < 2
    {
        assert!(t.elapsed() < Duration::from_secs(20));
        sleep(Duration::from_millis(10));
    }
    l.core.cancel(ids[1]);
    l.core.cancel(ids[0]);
    let t = Instant::now();
    assert_eq!(
        (l.wait(ids[0]).status, l.job(ids[1]).status),
        (Status::Cancelled, Status::Cancelled)
    );
    assert!(
        t.elapsed() < Duration::from_secs(3),
        "cancelling took {:?}",
        t.elapsed()
    );
    assert_eq!((temps(&out), fs::read_dir(&out).unwrap().count()), (0, 0));
    assert!(
        other.0.try_wait().unwrap().is_none(),
        "an unrelated FFmpeg was stopped"
    );
    l.core.retry(ids[1]);
    l.wait_for(ids[1], Status::Processing);
    // Another app takes the name while the job runs. Its file survives.
    fs::write(out.join("long.flac"), "someone else's file").unwrap();
    assert_eq!(
        l.wait(ids[1]).status,
        Status::Completed,
        "{:?}",
        l.job(ids[1]).error
    );
    assert_eq!(l.job(ids[1]).plan.output, "long (1).flac");
    assert_eq!(
        fs::read_to_string(out.join("long.flac")).unwrap(),
        "someone else's file"
    );

    // A folder that refuses new files.
    let locked = dir.join("locked");
    fs::create_dir_all(&locked).unwrap();
    let acl = |a: &[&str]| {
        assert!(Command::new("icacls")
            .arg(&locked)
            .args(a)
            .stdout(Stdio::null())
            .status()
            .unwrap()
            .success())
    };
    acl(&["/deny", "*S-1-1-0:(WD)"]);
    let id = l
        .core
        .start(vec![Request {
            folder: Some(locked.to_str().unwrap().into()),
            ..l.req(&clip, Operation::Remove { tracks: vec![1] })
        }])
        .unwrap()
        .ids[0];
    let j = l.wait(id);
    acl(&["/remove:d", "*S-1-1-0"]);
    assert_eq!(j.status, Status::Failed);
    assert!(j.error.unwrap().message.contains("doesn't allow"));
    l.core.retry(id);
    assert_eq!(
        l.wait(id).status,
        Status::Completed,
        "retry works once the cause is fixed"
    );
    // A folder that isn't there, and an output next to its source.
    let r = Request {
        folder: Some(dir.join("gone").to_str().unwrap().into()),
        ..l.req(&clip, Operation::Remove { tracks: vec![1] })
    };
    let id = l.core.start(vec![r]).unwrap().ids[0];
    assert_eq!(l.wait(id).status, Status::Failed);
    let r = Request {
        folder: None,
        ..l.req(&clip, Operation::Remove { tracks: vec![1] })
    };
    assert_eq!(
        l.core.plan(std::slice::from_ref(&r))[0]
            .as_ref()
            .unwrap()
            .clash,
        Some("source")
    );
    let (p, _) = l.run(r);
    assert!(p.ends_with("clip (1).mp4"));
    for n in ["CON", "a/b", "..", "x?", " ", "end."] {
        assert!(
            l.core.plan(&[Request {
                name: Some(n.into()),
                ..l.req(&clip, conv("mp3"))
            }])[0]
                .is_err(),
            "{n} was accepted"
        );
    }
    // The source changes after planning.
    let copy = dir.join("out").join("changing.mp4");
    fs::copy(&clip, &copy).unwrap();
    let ids = l
        .core
        .start(vec![
            l.req(&long, conv("mp3")),
            l.req(
                &copy,
                Operation::Convert {
                    track: 1,
                    audio: opts("mp3"),
                },
            ),
        ])
        .unwrap()
        .ids;
    fs::write(&copy, &bytes[..bytes.len() - 10]).unwrap();
    l.core.cancel(ids[0]);
    assert_eq!(l.wait(ids[1]).status, Status::Failed);
    assert!(l.job(ids[1]).error.unwrap().message.contains("changed"));

    // Leftovers of a crashed run are cleaned, but only files with our own name pattern.
    let data = l.core.dir.clone();
    let (ours, theirs) = (
        dir.join(".mediakit-0123456789abcdef.mkv"),
        dir.join("holiday.mkv"),
    );
    fs::write(&ours, "x").unwrap();
    fs::write(&theirs, "x").unwrap();
    fs::write(
        data.join("dead.temps"),
        format!("{}\n{}\n", ours.display(), theirs.display()),
    )
    .unwrap();
    drop(output::Journal::open(&data).unwrap());
    assert!(!ours.exists() && theirs.exists() && !data.join("dead.temps").exists());

    assert!(other.0.try_wait().unwrap().is_none());
    drop(other);
    l.finish();
}

#[test]
fn settings_survive_damage() {
    let d = Path::new(env!("CARGO_TARGET_TMPDIR")).join("settings");
    let _ = fs::remove_dir_all(&d);
    let c = Core::new(&d, |_| {}).unwrap();
    c.save_settings(mediakit_lib::settings::Settings {
        theme: "dark".into(),
        concurrency: 99,
        ..Default::default()
    })
    .unwrap();
    drop(c);
    let c = Core::new(&d, |_| {}).unwrap();
    assert_eq!(
        (c.settings().theme.as_str(), c.settings().concurrency),
        ("dark", 3)
    );
    fs::write(d.join("settings.json"), "{ broken").unwrap();
    assert_eq!(Core::new(&d, |_| {}).unwrap().settings().theme, "system");
    assert!(d.join("settings.unreadable.json").exists());
    // A wrong engine choice is refused and the working one stays.
    let good = c.engine(false).unwrap();
    assert!(c
        .set_engine(Some(r"C:\Windows\System32\where.exe".into()), None)
        .is_err());
    assert_eq!(c.engine(false).unwrap().ffmpeg, good.ffmpeg);
}
