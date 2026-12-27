//! Waveforms, listening and measuring. Sound is never held whole: a waveform keeps two bytes for each
//! short stretch, and listening fetches a few seconds at a time.
use super::*;
use crate::engine::{audio, fonts, streams, subs};
use serde::Deserialize;
use std::sync::atomic::{AtomicBool, Ordering};

const RATE: usize = 16_000;
const MOST: f64 = 2_000_000.0;
const WAVES: usize = 8;

/// Loudness of every stretch in steps of 3/8 dB, from -95.6 dB (0) to 0 dB (255).
pub struct Wave {
    /// Stretches per second.
    pub rate: usize,
    length: Option<f64>,
    peaks: Mutex<Vec<[u8; 2]>>,
    done: AtomicBool,
    error: Mutex<Option<AppError>>,
    cancel: Arc<Cancel>,
}
#[derive(Default)]
pub(super) struct Sounds {
    /// Oldest first.
    waves: Mutex<Vec<(String, Arc<Wave>)>>,
    raws: Mutex<Vec<(String, audio::Raw)>>,
    docs: Mutex<Vec<(String, SubDoc)>>,
}
#[derive(Serialize, Clone, Debug)]
pub struct WaveView {
    /// Pairs of peak and average for each column.
    pub data: Vec<u8>,
    /// Seconds that have been read so far.
    pub ready: f64,
    pub done: bool,
}
#[derive(Deserialize, Clone, Debug)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum Listen {
    Edit {
        path: String,
        track: u32,
        fx: Box<Fx>,
        /// Kept parts when the rest is only silenced.
        mask: Vec<Segment>,
        ranges: Vec<Segment>,
        at: f64,
        total: f64,
        /// The whole edit, measured when the level depends on it.
        whole: Vec<Segment>,
    },
    Mix {
        mix: Mixer,
        from: f64,
        length: f64,
    },
}

fn quiet(x: f32) -> u8 {
    if x <= 0.0 {
        return 0;
    }
    ((f64::from(x).log10() * 20.0 + 95.625) / 0.375)
        .round()
        .clamp(0.0, 255.0) as u8
}
/// Turns 16-bit stereo into one pair for each stretch.
struct Meter {
    size: usize,
    left: Vec<u8>,
    peak: i32,
    sum: f64,
    n: usize,
    out: Vec<[u8; 2]>,
}
impl Meter {
    fn new(size: usize) -> Self {
        Self {
            size,
            left: vec![],
            peak: 0,
            sum: 0.0,
            n: 0,
            out: vec![],
        }
    }
    fn add(&mut self, data: &[u8]) {
        let mut left = std::mem::take(&mut self.left);
        left.extend_from_slice(data);
        let whole = left.len() / 4 * 4;
        for f in left[..whole].as_chunks::<4>().0 {
            for s in [
                i16::from_le_bytes([f[0], f[1]]),
                i16::from_le_bytes([f[2], f[3]]),
            ] {
                self.peak = self.peak.max(i32::from(s).abs());
                self.sum += f64::from(s) * f64::from(s);
            }
            self.n += 1;
            if self.n == self.size {
                self.flush();
            }
        }
        left.drain(..whole);
        self.left = left;
    }
    fn flush(&mut self) {
        if self.n > 0 {
            let rms = (self.sum / (2 * self.n) as f64).sqrt() / 32768.0;
            self.out
                .push([quiet(self.peak as f32 / 32768.0), quiet(rms as f32)]);
        }
        (self.peak, self.sum, self.n) = (0, 0.0, 0);
    }
}
fn pcm_args(path: &str, track: u32, window: Option<(f64, f64)>) -> Vec<String> {
    let mut a: Vec<String> = ["-v", "error", "-nostdin"].map(String::from).into();
    if let Some((from, len)) = window {
        a.extend([
            "-ss".into(),
            format!("{from:.6}"),
            "-t".into(),
            format!("{len:.6}"),
        ]);
    }
    a.extend(engine::LOCAL_ONLY.map(String::from));
    a.extend([
        "-i".into(),
        path.into(),
        "-map".into(),
        format!("0:{track}"),
    ]);
    a.extend(
        [
            "-af",
            "aresample=async=1:first_pts=0",
            "-ac",
            "2",
            "-ar",
            "16000",
            "-f",
            "s16le",
            "pipe:1",
        ]
        .map(String::from),
    );
    a
}

impl Core {
    fn waveform(self: &Arc<Self>, path: &str, track: u32) -> Res<Arc<Wave>> {
        let m = self.inspect(path)?;
        let s = m
            .of(Kind::Audio)
            .find(|s| s.index == track)
            .ok_or_else(|| AppError::new("Choose an audio track."))?;
        let key = format!("{path}|{:?}|{track}", m.modified);
        let mut g = lock(&self.sounds.waves);
        if let Some(i) = g.iter().position(|w| w.0 == key) {
            let w = g.remove(i);
            let r = w.1.clone();
            g.push(w);
            return Ok(r);
        }
        let length = audio::span(&m, s);
        let rate = [200, 100, 50, 25, 10]
            .into_iter()
            .find(|r| length.unwrap_or(36_000.0) * *r as f64 <= MOST)
            .unwrap_or(10);
        let w = Arc::new(Wave {
            rate,
            length,
            peaks: Mutex::default(),
            done: AtomicBool::new(false),
            error: Mutex::default(),
            cancel: Arc::default(),
        });
        g.push((key, w.clone()));
        while g.len() > WAVES {
            g.remove(0).1.cancel.cancel();
        }
        drop(g);
        let (e, me, path, out) = (self.engine(false)?, w.clone(), m.path.clone(), w.clone());
        thread::spawn(move || {
            let mut meter = Meter::new(RATE / me.rate);
            let f = process::bytes(&e.ffmpeg, &pcm_args(&path, track, None), &me.cancel, |b| {
                meter.add(b);
                if meter.out.len() >= 512 {
                    let mut p = lock(&me.peaks);
                    // An unknown length must not grow without end.
                    if p.len() < 4 * MOST as usize {
                        p.append(&mut meter.out);
                    } else {
                        meter.out.clear();
                    }
                }
            });
            meter.flush();
            lock(&me.peaks).append(&mut meter.out);
            let fail = match f {
                Ok(f) if f.ok => None,
                Ok(f) => Some(AppError::with(
                    "This sound couldn't be read completely.",
                    f.stderr,
                )),
                Err(x) => Some(AppError::with(
                    "The media engine couldn't be started.",
                    x.to_string(),
                )),
            };
            if lock(&me.peaks).is_empty() {
                *lock(&me.error) =
                    Some(fail.unwrap_or_else(|| AppError::new("There's no sound in this track.")));
            }
            me.done.store(true, Ordering::SeqCst);
        });
        Ok(out)
    }
    /// The loudness of `n` columns between two times. Close-ups are read from the file again in detail.
    pub fn wave(
        self: &Arc<Self>,
        path: &str,
        track: u32,
        from: f64,
        to: f64,
        n: usize,
    ) -> Res<WaveView> {
        let w = self.waveform(path, track)?;
        if let Some(e) = lock(&w.error).clone() {
            return Err(e);
        }
        let n = n.clamp(1, 4000);
        let (from, to) = (from.max(0.0), to.max(from.max(0.0) + 0.001));
        let step = (to - from) / n as f64;
        let done = w.done.load(Ordering::SeqCst);
        if step < 0.7 / w.rate as f64 && to - from <= 30.0 {
            let c = self.slot("closeup");
            let size = ((step * RATE as f64).round() as usize).max(1);
            let mut meter = Meter::new(size);
            let e = self.engine(false)?;
            let f = process::bytes(
                &e.ffmpeg,
                &pcm_args(path, track, Some((from, to - from))),
                &c,
                |b| meter.add(b),
            );
            meter.flush();
            if c.is_cancelled() {
                return Err(cancelled());
            }
            if f.is_ok_and(|f| f.ok) {
                let got = meter.out.len();
                let data = (0..n)
                    .flat_map(|i| {
                        let at = (i as f64 * step * RATE as f64 / size as f64) as usize;
                        if at < got {
                            meter.out[at]
                        } else {
                            [0, 0]
                        }
                    })
                    .collect();
                return Ok(WaveView {
                    data,
                    ready: w.length.unwrap_or(to),
                    done: true,
                });
            }
        }
        let p = lock(&w.peaks);
        let data = (0..n)
            .flat_map(|i| {
                let a = ((from + i as f64 * step) * w.rate as f64) as usize;
                let b = (((from + (i + 1) as f64 * step) * w.rate as f64).ceil() as usize)
                    .max(a + 1)
                    .min(p.len());
                if a >= b {
                    return [0, 0];
                }
                let s = &p[a..b];
                let peak = s.iter().map(|x| x[0]).max().unwrap_or(0);
                [
                    peak,
                    (s.iter().map(|x| u32::from(x[1])).sum::<u32>() / s.len() as u32) as u8,
                ]
            })
            .collect();
        Ok(WaveView {
            data,
            ready: p.len() as f64 / w.rate as f64,
            done,
        })
    }
    /// Stretches that stay under the level for at least this long.
    pub fn silences(
        self: &Arc<Self>,
        path: &str,
        track: u32,
        db: f64,
        least: f64,
    ) -> Res<Vec<Segment>> {
        let w = self.waveform(path, track)?;
        while !w.done.load(Ordering::SeqCst) {
            if w.cancel.is_cancelled() {
                return Err(cancelled());
            }
            thread::sleep(std::time::Duration::from_millis(40));
        }
        if let Some(e) = lock(&w.error).clone() {
            return Err(e);
        }
        let line = quiet(10f64.powf(db.clamp(-90.0, -5.0) / 20.0) as f32);
        let (rate, least) = (w.rate as f64, least.max(0.05));
        let p = lock(&w.peaks);
        let (mut out, mut from) = (vec![], None);
        for i in 0..=p.len() {
            let low = p.get(i).is_some_and(|x| x[0] < line);
            match (low, from) {
                (true, None) => from = Some(i),
                (false, Some(a)) => {
                    if (i - a) as f64 / rate >= least {
                        out.push(Segment {
                            start: a as f64 / rate,
                            end: i as f64 / rate,
                        });
                    }
                    from = None;
                }
                _ => {}
            }
        }
        Ok(out)
    }

    /* Listening and measuring */
    fn infos(&self, mix: &Mixer) -> Res<Vec<Arc<MediaInfo>>> {
        mix.tracks.iter().map(|t| self.inspect(&t.path)).collect()
    }
    /// 48 kHz stereo in 16 bits.
    pub fn listen(&self, l: &Listen, slot: &'static str) -> Res<Vec<u8>> {
        let e = self.engine(false)?;
        let c = self.slot(slot);
        let a = match l {
            Listen::Edit {
                path,
                track,
                fx,
                mask,
                ranges,
                at,
                total,
                whole,
            } => {
                let m = self.inspect(path)?;
                let raw = if ["peak", "loudness"].contains(&fx.normalize.as_str()) {
                    Some(self.raw(
                        &m,
                        *track,
                        fx,
                        if mask.is_empty() { whole } else { mask },
                        !mask.is_empty(),
                        &c,
                    )?)
                } else {
                    None
                };
                audio::listen(&e, &m, *track, fx, mask, ranges, *at, *total, raw.as_ref())?
            }
            Listen::Mix { mix, from, length } => audio::listen_mix(
                &e,
                &self.infos(mix)?,
                mix,
                from.max(0.0),
                length.clamp(0.05, 60.0),
            )?,
        };
        let (out, f) = engine::discover::quick(&e.ffmpeg, &a, &c, 120, 24 << 20)?;
        if c.is_cancelled() {
            return Err(cancelled());
        }
        if !f.ok {
            return Err(AppError::with("This part can't be played.", f.stderr));
        }
        Ok(out)
    }
    /// Measures an edited sound before its level is set. Answers are kept, because playing asks again and again.
    fn raw(
        &self,
        m: &MediaInfo,
        track: u32,
        fx: &Fx,
        parts: &[Segment],
        mute: bool,
        c: &Arc<Cancel>,
    ) -> Res<audio::Raw> {
        let mut fx = fx.clone();
        // Fades and targets don't change what is measured.
        (
            fx.fade_in,
            fx.fade_out,
            fx.lufs,
            fx.peak,
            fx.range,
            fx.limit,
        ) = (0.0, 0.0, -16.0, -1.0, 11.0, 0.0);
        fx.normalize = "peak".into();
        let key = format!(
            "{}|{:?}|{track}|{fx:?}|{parts:?}|{mute}",
            m.path, m.modified
        );
        if let Some(r) = lock(&self.sounds.raws).iter().find(|r| r.0 == key) {
            return Ok(r.1.clone());
        }
        let e = self.engine(false)?;
        let b = plan::build(
            &e,
            m,
            &Operation::Audio {
                track,
                segments: parts.to_vec(),
                mute,
                timeline: true,
                fx,
                audio: AudioOpts {
                    format: "wav".into(),
                    kbps: 0,
                    rate: 0,
                    channels: 0,
                    depth: 0,
                },
                into: false,
                part: None,
            },
            &[],
            &[],
        )?;
        let work = Temp::folder(&self.preview_folder()?, "work", &self.journal)?;
        let last = b.before.last().cloned().ok_or_else(cancelled)?;
        let mut only = plan::Built {
            args: last.args,
            files: b.files,
            ..Default::default()
        };
        // Exports measure with the filter that also sets the level. For listening and looking, this
        // meter gives the same numbers about eight times faster.
        const SLOW: &str = "loudnorm=print_format=json:stats_file=loud.json";
        const FAST: &str = "ebur128=peak=true:framelog=quiet";
        let quick = e.filters.contains("ebur128");
        for (name, text) in &only.files {
            let text = if quick {
                text.replace(SLOW, FAST)
            } else {
                text.clone()
            };
            fs::write(work.path.join(name), text).map_err(|e| output::explain(&e, &work.path))?;
        }
        let mut a: Vec<String> = ["-hide_banner", "-nostdin", "-nostats", "-v", "info", "-y"]
            .map(String::from)
            .into();
        a.extend(
            only.args
                .drain(..)
                .map(|x| if quick { x.replace(SLOW, FAST) } else { x }),
        );
        let f = process::lines(&e.ffmpeg, &a, Some(&work.path), c, |_| {})
            .map_err(|e| AppError::with("The media engine couldn't be started.", e.to_string()))?;
        if c.is_cancelled() {
            return Err(cancelled());
        }
        let r = if quick {
            audio::Raw::meter(&f.stderr)
        } else {
            fs::read_to_string(work.path.join("loud.json"))
                .ok()
                .and_then(|t| audio::Raw::parse(&t))
        };
        let r = r
            .filter(|_| f.ok)
            .ok_or_else(|| AppError::with("The loudness couldn't be measured.", f.stderr))?;
        let mut g = lock(&self.sounds.raws);
        if g.len() > 30 {
            g.remove(0);
        }
        g.push((key, r.clone()));
        Ok(r)
    }
    /// Loudness of the sound with every edit except the final level.
    pub fn measure(
        &self,
        path: &str,
        track: u32,
        fx: &Fx,
        parts: &[Segment],
        mute: bool,
    ) -> Res<Loudness> {
        let c = self.slot("measure");
        let m = self.inspect(path)?;
        let r = self.raw(&m, track, fx, parts, mute, &c)?;
        if r.silent() {
            return Err(AppError::new("There's no sound to measure."));
        }
        Ok(r.side("input"))
    }

    /* Subtitles, chapters and fonts */
    pub fn subtitles(&self, path: &str, stream: Option<u32>) -> Res<SubDoc> {
        let m = self.inspect(path)?;
        let s = match stream {
            Some(n) => m.of(Kind::Subtitle).find(|s| s.index == n),
            None => m.of(Kind::Subtitle).next(),
        };
        let key = format!("{path}|{:?}|{:?}", m.modified, s.map(|s| s.index));
        if let Some(d) = lock(&self.sounds.docs).iter().find(|d| d.0 == key) {
            return Ok(d.1.clone());
        }
        let c = self.slot("subtitles");
        let d = subs::read(&*self.engine(false)?, path, s, &c)?;
        let mut g = lock(&self.sounds.docs);
        if g.len() > 7 {
            g.remove(0);
        }
        g.push((key, d.clone()));
        Ok(d)
    }
    pub fn fonts(&self, text: &str) -> Vec<fonts::Font> {
        let list = fonts::list(&subs::words(text));
        self.log.write(&format!("{} fonts", list.len()));
        list
    }
    pub fn chapters(&self, path: &str) -> Res<Vec<Chapter>> {
        if fs::metadata(path).map_or(0, |m| m.len()) > 4 << 20 {
            return Err(AppError::new(
                "This file is too large to be a chapter list.",
            ));
        }
        let b = fs::read(path)
            .map_err(|e| AppError::with("This file couldn't be read.", e.to_string()))?;
        let v = streams::read_chapters(&subs::decode(&b).0);
        if v.is_empty() {
            return Err(AppError::new("No chapters were found in this file. Use lines such as 1:02:03 Title, or a chapter file from another tool."));
        }
        Ok(v)
    }
    /// One finished frame with filters, overlays and subtitles, drawn exactly as the export draws them.
    pub fn drawn(&self, r: &Request, at: f64) -> Res<Vec<u8>> {
        let Operation::Video { recipe } = self.filled(&r.operation)?.into_owned() else {
            return Err(AppError::new("This works with video exports."));
        };
        let c = self.slot("frame");
        let (e, m) = (self.engine(false)?, self.inspect(&r.source)?);
        let at = at.clamp(0.0, (m.duration.unwrap_or(f64::MAX) - 0.05).max(0.0));
        let d = video::finished(&e, &m, &recipe, at)?;
        let work = Temp::folder(&self.preview_folder()?, "work", &self.journal)?;
        for (n, t) in &d.files {
            fs::write(work.path.join(n), t).map_err(|e| output::explain(&e, &work.path))?;
        }
        for (n, p) in &d.assets {
            fs::copy(p, work.path.join(n)).map_err(|e| output::explain(&e, &work.path))?;
        }
        for p in &d.before {
            let a: Vec<String> = ["-v", "error", "-nostdin", "-y"]
                .map(String::from)
                .into_iter()
                .chain(p.args.iter().cloned())
                .collect();
            process::lines(&e.ffmpeg, &a, Some(&work.path), &c, |_| {}).map_err(|e| {
                AppError::with("The media engine couldn't be started.", e.to_string())
            })?;
        }
        let (w, h) = (f64::from(d.width), f64::from(d.height));
        let k = (1280.0 / w).min(1280.0 / h).min(1.0);
        let f = format!(
            "{},scale={}:{}",
            d.filters.join(","),
            (w * k / 2.0).round() as u32 * 2,
            (h * k / 2.0).round() as u32 * 2
        );
        self.still_in(&m, at, &f, "3", &c, Some(&work.path))
    }
    pub(super) fn stop_sounds(&self) {
        for (_, w) in lock(&self.sounds.waves)
            .iter()
            .filter(|w| !w.1.done.load(Ordering::SeqCst))
        {
            w.cancel.cancel();
        }
        lock(&self.sounds.waves)
            .retain(|w| w.1.done.load(Ordering::SeqCst) && !w.1.cancel.is_cancelled());
    }
    pub(super) fn forget_sounds(&self, path: &str) {
        let k = format!("{path}|");
        lock(&self.sounds.waves).retain(|w| {
            let keep = !w.0.starts_with(&k);
            if !keep {
                w.1.cancel.cancel();
            }
            keep
        });
        lock(&self.sounds.docs).retain(|d| !d.0.starts_with(&k));
    }
}
