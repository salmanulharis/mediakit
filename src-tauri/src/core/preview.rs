//! Pictures and short clips for the editor. Everything here is temporary, bounded and separate from exports:
//! exports always read the source file.
use super::*;
use crate::engine::{audio::Raw, video};

const CHUNK: f64 = 10.0;
const CHUNKS: usize = 24;
const CHUNK_BYTES: u64 = 300 << 20;

#[derive(Default)]
pub(super) struct Preview {
    folder: Mutex<Option<Temp>>,
    /// Oldest first.
    chunks: Mutex<Vec<(String, PathBuf, u64)>>,
    /// One task of each kind. A newer one replaces the older.
    busy: Mutex<HashMap<&'static str, Arc<Cancel>>>,
    sample: Mutex<Option<Taken>>,
    count: Mutex<u64>,
}
struct Taken {
    source: Arc<MediaInfo>,
    recipe: Recipe,
    from: f64,
    path: PathBuf,
}
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub path: String,
    pub seconds: f64,
    pub size: u64,
    pub kbps: f64,
    /// Expected size of the full export.
    pub estimate: f64,
    pub encoder: String,
    pub width: u32,
    pub height: u32,
    pub took: f64,
}

impl Core {
    pub(super) fn slot(&self, kind: &'static str) -> Arc<Cancel> {
        let c = Arc::new(Cancel::default());
        if let Some(old) = lock(&self.preview.busy).insert(kind, c.clone()) {
            old.cancel();
        }
        c
    }
    pub fn stop_preview(&self, kind: &str) {
        if let Some(c) = lock(&self.preview.busy).remove(kind) {
            c.cancel();
        }
    }
    pub(super) fn preview_folder(&self) -> Res<PathBuf> {
        let mut g = lock(&self.preview.folder);
        if g.is_none() {
            *g = Some(Temp::folder(&self.dir, "preview", &self.journal)?);
        }
        Ok(g.as_ref().unwrap().path.clone())
    }
    fn preview_file(&self, ext: &str) -> Res<PathBuf> {
        let mut n = lock(&self.preview.count);
        *n += 1;
        Ok(self.preview_folder()?.join(format!("{n}.{ext}")))
    }
    /// Stops preview work and deletes its files.
    pub fn close_preview(&self) {
        for (_, c) in lock(&self.preview.busy).drain() {
            c.cancel();
        }
        self.stop_sounds();
        *lock(&self.preview.sample) = None;
        lock(&self.preview.chunks).clear();
        *lock(&self.preview.folder) = None;
    }

    fn still(
        &self,
        m: &MediaInfo,
        at: f64,
        filter: &str,
        quality: &str,
        c: &Arc<Cancel>,
    ) -> Res<Vec<u8>> {
        self.still_in(m, at, filter, quality, c, None)
    }
    /// `folder` holds files that the filter names.
    pub(super) fn still_in(
        &self,
        m: &MediaInfo,
        at: f64,
        filter: &str,
        quality: &str,
        c: &Arc<Cancel>,
        folder: Option<&Path>,
    ) -> Res<Vec<u8>> {
        let e = self.engine(false)?;
        let mut a: Vec<String> = ["-v", "error", "-nostdin", "-ss"].map(String::from).into();
        a.push(format!("{:.6}", at.max(0.0)));
        a.extend(engine::LOCAL_ONLY.map(String::from));
        let index = m.of(Kind::Video).next().map_or(0, |s| s.index);
        a.extend([
            "-i".into(),
            m.path.clone(),
            "-map".into(),
            format!("0:{index}"),
        ]);
        a.extend(["-frames:v", "1", "-vf"].map(String::from));
        a.push(format!("{filter},scale=out_range=pc,format=yuvj420p"));
        a.extend(
            [
                "-c:v",
                "mjpeg",
                "-q:v",
                quality,
                "-f",
                "image2pipe",
                "pipe:1",
            ]
            .map(String::from),
        );
        let (out, f) = engine::discover::quick_in(&e.ffmpeg, &a, folder, c, 30, 32 << 20)?;
        if c.is_cancelled() {
            return Err(cancelled());
        }
        if !out.starts_with(&[0xff, 0xd8]) {
            return Err(AppError::with("There's no picture at this time.", f.stderr));
        }
        Ok(out)
    }
    /// One upright frame, for files the window can't play itself.
    pub fn frame(&self, path: &str, at: f64) -> Res<Vec<u8>> {
        let c = self.slot("frame");
        let m = self.inspect(path)?;
        let last = m.duration.unwrap_or(f64::MAX) - 0.05;
        let look =
            video::look(&*self.engine(false)?, &m, &Recipe::default()).unwrap_or("null".into());
        self.still(
            &m,
            at.min(last),
            &format!("{look},{}", within(&m, 960, 540)),
            "4",
            &c,
        )
    }
    /// A row of small pictures from keyframes across the file.
    pub fn strip(&self, path: &str) -> Res<Option<Vec<u8>>> {
        const N: usize = 12;
        let c = self.slot("strip");
        let (e, m) = (self.engine(false)?, self.inspect(path)?);
        let (Some(s), Some(d)) = (m.of(Kind::Video).next(), m.duration) else {
            return Ok(None);
        };
        let mut a: Vec<String> = ["-v", "error", "-nostdin"].map(String::from).into();
        let mut f = String::new();
        // A keyframe before the seek point has a negative time, and FFmpeg would drop it.
        for i in 0..N {
            a.extend(
                [
                    "-threads",
                    "1",
                    "-skip_frame",
                    "nokey",
                    "-noaccurate_seek",
                    "-ss",
                ]
                .map(String::from),
            );
            a.push(format!("{:.3}", d * (i as f64 + 0.5) / N as f64));
            a.extend(engine::LOCAL_ONLY.map(String::from));
            a.extend(["-i".into(), m.path.clone()]);
            f += &format!(
                "[{i}:{}]trim=end_frame=1,setpts=0,{},format=yuvj420p[p{i}];",
                s.index,
                within(&m, 240, 96)
            );
        }
        for i in 0..N {
            f += &format!("[p{i}]");
        }
        a.extend(["-filter_complex".into(), format!("{f}hstack=inputs={N}[o]")]);
        a.extend(
            [
                "-map",
                "[o]",
                "-frames:v",
                "1",
                "-c:v",
                "mjpeg",
                "-q:v",
                "5",
                "-f",
                "image2pipe",
                "pipe:1",
            ]
            .map(String::from),
        );
        let (out, _) = engine::discover::quick(&e.ffmpeg, &a, &c, 60, 8 << 20)?;
        Ok(out.starts_with(&[0xff, 0xd8]).then_some(out))
    }
    /// Ten seconds of the source as a small, widely playable clip. Made only when playback asks for it.
    pub fn chunk(&self, path: &str, n: u32) -> Res<PathBuf> {
        let (e, m) = (self.engine(false)?, self.inspect(path)?);
        let key = format!("{path}|{:?}|{n}", m.modified);
        {
            let mut g = lock(&self.preview.chunks);
            if let Some(i) = g.iter().position(|c| c.0 == key) {
                let c = g.remove(i);
                let p = c.1.clone();
                g.push(c);
                return Ok(p);
            }
        }
        let c = self.slot("chunk");
        let out = self.preview_file("mp4")?;
        let look = video::look(&e, &m, &Recipe::default()).unwrap_or("null".into());
        let index = m.of(Kind::Video).next().map_or(0, |s| s.index);
        let mut a: Vec<String> = ["-v", "error", "-nostdin", "-y", "-ss"]
            .map(String::from)
            .into();
        a.extend([
            format!("{:.3}", f64::from(n) * CHUNK),
            "-t".into(),
            CHUNK.to_string(),
        ]);
        a.extend(engine::LOCAL_ONLY.map(String::from));
        a.extend([
            "-i".into(),
            m.path.clone(),
            "-map".into(),
            format!("0:{index}"),
        ]);
        a.extend(["-map", "0:a:0?", "-vf"].map(String::from));
        a.push(format!("{look},{},format=yuv420p", within(&m, 854, 480)));
        a.extend(
            [
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-crf",
                "27",
                "-g",
                "30",
                "-c:a",
                "aac",
                "-b:a",
                "96k",
                "-ac",
                "2",
                "-movflags",
                "+faststart",
                "-f",
                "mp4",
            ]
            .map(String::from),
        );
        a.push(out.to_string_lossy().into_owned());
        let (_, f) = engine::discover::quick(&e.ffmpeg, &a, &c, 120, 1 << 16)?;
        if !f.ok || c.is_cancelled() {
            let _ = fs::remove_file(&out);
            return Err(if c.is_cancelled() {
                cancelled()
            } else {
                AppError::with("This part can't be played here.", f.stderr)
            });
        }
        let size = fs::metadata(&out).map_or(0, |m| m.len());
        let mut g = lock(&self.preview.chunks);
        g.push((key, out.clone(), size));
        while g.len() > CHUNKS || (g.len() > 1 && g.iter().map(|c| c.2).sum::<u64>() > CHUNK_BYTES)
        {
            let old = g.remove(0);
            let _ = fs::remove_file(old.1);
        }
        Ok(out)
    }

    /// Encodes a few seconds with the exact settings of a planned export.
    pub fn sample(&self, r: &Request, at: f64, seconds: f64) -> Res<Sample> {
        let r = &Request {
            operation: self.filled(&r.operation)?.into_owned(),
            ..r.clone()
        };
        let Operation::Video { recipe } = &r.operation else {
            return Err(AppError::new("Samples work with video exports."));
        };
        let c = self.slot("sample");
        let full = self.prepare(r)?.built;
        let v = full.video.as_ref().filter(|v| v.encodes).ok_or_else(|| {
            AppError::new("The video is copied without changes, so a sample would look the same.")
        })?;
        if let Some(b) = full.blocked {
            return Err(AppError::new(b));
        }
        let m = self.inspect(&r.source)?;
        let total = m.duration.unwrap_or(f64::MAX);
        let span = seconds.clamp(1.0, 15.0) * recipe.speed;
        let from = at.clamp(0.0, (total - span).max(0.0));
        let mut one = recipe.clone();
        one.segments = vec![Segment {
            start: from,
            end: (from + span).min(total),
        }];
        (one.precise, one.encode.copy) = (true, false);
        if one.encode.mode == "size" {
            (one.encode.mode, one.encode.kbps) = ("bitrate".into(), v.kbps.unwrap_or(1000.0));
        }
        let e = self.engine(false)?;
        let b = plan::build(
            &e,
            &m,
            &Operation::Video {
                recipe: one.clone(),
            },
            &[],
            &[],
        )?;
        let old = lock(&self.preview.sample).take();
        if let Some(t) = old {
            let _ = fs::remove_file(t.path);
        }
        let out = self.preview_file(&b.ext)?;
        let work = Temp::folder(&self.preview_folder()?, "work", &self.journal)?;
        let clock = Instant::now();
        let f = run(
            &e,
            &b,
            &out.to_string_lossy(),
            Some(&work.path),
            &c,
            |_, _, _, _| {},
        )?;
        if c.is_cancelled() || !f.ok {
            let _ = fs::remove_file(&out);
            return Err(if c.is_cancelled() {
                cancelled()
            } else {
                AppError::with(
                    "The sample couldn't be created with these settings.",
                    f.stderr,
                )
            });
        }
        let size = fs::metadata(&out).map_or(0, |m| m.len());
        let len = b.duration.unwrap_or(1.0).max(0.1);
        let w = b.video.clone().unwrap_or_default();
        let s = Sample {
            path: out.to_string_lossy().into_owned(),
            seconds: len,
            size,
            kbps: size as f64 / 125.0 / len,
            estimate: if recipe.encode.mode == "size" && b.ext != "gif" {
                recipe.encode.target
            } else {
                size as f64 / len * full.duration.unwrap_or(len)
            },
            encoder: w.encoder_label,
            width: w.width,
            height: w.height,
            took: clock.elapsed().as_secs_f64(),
        };
        *lock(&self.preview.sample) = Some(Taken {
            source: m,
            recipe: one,
            from,
            path: out,
        });
        Ok(s)
    }
    /// The same moment before and after, for a side-by-side look. `at` counts from the start of the sample.
    pub fn compare(&self, at: f64) -> Res<[Vec<u8>; 2]> {
        let c = self.slot("compare");
        let (source, recipe, from, path) = {
            let g = lock(&self.preview.sample);
            let t = g
                .as_ref()
                .ok_or_else(|| AppError::new("Create a sample first."))?;
            (t.source.clone(), t.recipe.clone(), t.from, t.path.clone())
        };
        let e = self.engine(false)?;
        let made = probe::read(&e, &path, &c)?;
        let at = at.clamp(0.0, (made.duration.unwrap_or(1.0) - 0.1).max(0.0));
        let look = video::look(&e, &source, &recipe)?;
        let size = within(&made, 1600, 1200);
        let tone = video::look(&e, &made, &Recipe::default()).unwrap_or("null".into());
        Ok([
            self.still(
                &source,
                from + at * recipe.speed,
                &format!("{look},{size}"),
                "2",
                &c,
            )?,
            self.still(&made, at, &format!("{tone},{size}"), "2", &c)?,
        ])
    }
    pub fn sample_path(&self) -> Option<PathBuf> {
        lock(&self.preview.sample).as_ref().map(|t| t.path.clone())
    }
}

/// Scales down to fit, with square pixels. Never enlarges.
fn within(m: &MediaInfo, w: u32, h: u32) -> String {
    let s = m.of(Kind::Video).next();
    let (vw, vh) = s
        .and_then(|s| s.view_width.zip(s.view_height))
        .unwrap_or((w, h));
    // Tall videos use the box turned the same way.
    let (w, h) = if vh > vw { (h, w) } else { (w, h) };
    let k = (f64::from(w) / f64::from(vw))
        .min(f64::from(h) / f64::from(vh))
        .min(1.0);
    let even = |x: u32| ((f64::from(x) * k / 2.0).round() as u32 * 2).max(2);
    format!("scale={}:{},setsar=1", even(vw), even(vh))
}

/// Finds the keyframe a fast cut has to begin at.
pub(super) fn keyframe(e: &Engine, m: &MediaInfo, at: f64) -> Res<f64> {
    if at <= 0.0 {
        return Ok(0.0);
    }
    let index = m.of(Kind::Video).next().map_or(0, |s| s.index);
    let look = |from: f64, range: String| -> Res<Option<f64>> {
        let mut a: Vec<String> = ["-v", "error"].map(String::from).into();
        a.extend(engine::LOCAL_ONLY.map(String::from));
        a.extend(["-select_streams".into(), index.to_string()]);
        a.extend(
            [
                "-show_entries",
                "packet=pts_time,flags",
                "-of",
                "csv=p=0",
                "-read_intervals",
            ]
            .map(String::from),
        );
        a.push(format!("{:.6}%{range}", (from + m.start).max(0.0)));
        a.extend(["-i".into(), m.path.clone()]);
        let (out, _) = engine::discover::quick(&e.ffprobe, &a, &Default::default(), 30, 4 << 20)?;
        Ok(String::from_utf8_lossy(&out)
            .lines()
            .filter_map(|l| {
                let (t, flags) = l.split_once(',')?;
                (flags.starts_with('K'))
                    .then(|| t.parse::<f64>().ok())
                    .flatten()
            })
            .map(|t| t - m.start)
            .rfind(|t| *t <= at + 0.001))
    };
    if let Some(t) = look(at, "+#1".into())? {
        return Ok(t.max(0.0));
    }
    // Transport streams have no index, so read a stretch before the point instead.
    let end = format!("{:.6}", at + m.start + 0.05);
    for back in [15.0, 120.0] {
        if let Some(t) = look((at - back).max(0.0), end.clone())? {
            return Ok(t.max(0.0));
        }
    }
    Ok(0.0)
}

/// Runs every pass of a plan. Progress covers all of them together.
pub(super) fn run(
    engine: &Engine,
    b: &plan::Built,
    output: &str,
    work: Option<&Path>,
    cancel: &Arc<Cancel>,
    mut tell: impl FnMut(Option<f64>, Option<f64>, Option<f64>, Option<u64>),
) -> Res<process::Finished> {
    let start =
        |e: std::io::Error| AppError::with("The media engine couldn't be started.", e.to_string());
    if let Some(w) = work {
        for (name, text) in &b.files {
            fs::write(w.join(name), text).map_err(|e| output::explain(&e, w))?;
        }
        for (name, from) in &b.assets {
            fs::copy(from, w.join(name)).map_err(|e| {
                AppError::with(
                    format!(
                        "{} couldn't be read. Check that it still exists.",
                        from.file_name().unwrap_or_default().to_string_lossy()
                    ),
                    e.to_string(),
                )
            })?;
        }
    }
    let last = plan::Pass {
        args: b.args.iter().cloned().chain([output.to_string()]).collect(),
        weight: 1.0,
    };
    let all: f64 = b.before.iter().map(|p| p.weight).sum::<f64>() + 1.0;
    let mut raws: Vec<(usize, Raw)> = vec![];
    let (clock, mut done, mut noise) = (Instant::now(), 0.0, String::new());
    for (i, pass) in b.before.iter().chain([&last]).enumerate() {
        // -y applies only to files this job reserved or placed in its own work folder.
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
        args.extend(pass.args.iter().map(|a| {
            raws.iter().fold(a.clone(), |a, (n, r)| {
                if a.contains('<') {
                    r.fill_for(*n, &a)
                } else {
                    a
                }
            })
        }));
        let (mut time, mut speed, mut ended) = (None::<f64>, None::<f64>, false);
        let mut written = None;
        let mut f = process::lines(&engine.ffmpeg, &args, work, cancel, |l| {
            match l.split_once('=') {
                Some(("out_time_us", v)) => time = v.trim().parse::<f64>().ok().map(|t| t / 1e6),
                Some(("total_size", v)) if i == b.before.len() => written = v.trim().parse().ok(),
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
                    let part = b.duration.zip(time).map(|(d, t)| (t / d).clamp(0.0, 1.0));
                    let progress = part.map(|p| (done + p * pass.weight) / all);
                    let eta = if b.before.is_empty() {
                        b.duration
                            .zip(time)
                            .zip(speed)
                            .map(|((d, t), s)| ((d - t) / s).max(0.0))
                    } else {
                        progress
                            .filter(|p| *p > 0.02)
                            .map(|p| clock.elapsed().as_secs_f64() * (1.0 - p) / p)
                    };
                    tell(progress, speed, eta, written);
                }
                _ => {}
            }
        })
        .map_err(start)?;
        f.ok &= ended;
        if !f.stderr.is_empty() {
            noise = f.stderr.clone();
        }
        if !f.ok || cancel.is_cancelled() || i == b.before.len() {
            f.stderr = noise;
            return Ok(f);
        }
        done += pass.weight;
        // A measuring run leaves its numbers in a file, and the next runs need them.
        for n in 0..32 {
            if raws.iter().any(|r| r.0 == n) {
                continue;
            }
            let Some(mut r) = work
                .map(|w| w.join(video::loud_file(n)))
                .and_then(|p| fs::read_to_string(p).ok())
                .and_then(|t| Raw::parse(&t))
            else {
                break;
            };
            if r.silent() {
                if !b.silent_ok {
                    return Err(AppError::new(
                        "There's no sound to normalize in this selection.",
                    ));
                }
                r.quiet();
            }
            for (name, text) in b
                .files
                .iter()
                .filter(|f| f.1.contains("<input_") || f.1.contains("<peak:"))
            {
                let w = work.unwrap_or(Path::new("."));
                fs::write(w.join(name), r.fill(text)).map_err(|e| output::explain(&e, w))?;
            }
            raws.push((n, r));
        }
    }
    unreachable!()
}
