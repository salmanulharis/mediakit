//! Looks at media to suggest settings, and the preset library with everything it needs from a file.
use super::*;
use crate::{
    engine::caps,
    presets::{self, Applied, Found, Preset, Stage},
};

/// What a preset becomes for one file.
#[derive(Serialize, Debug)]
pub struct Ready {
    pub operations: Vec<Operation>,
    pub matches: Vec<u32>,
    pub error: Option<AppError>,
}
#[derive(serde::Deserialize, Clone, Debug)]
pub struct Chosen {
    pub path: String,
    #[serde(default)]
    pub track: Option<u32>,
}
#[derive(Serialize, Debug)]
pub struct Captured {
    pub stages: Vec<Stage>,
    /// What belongs to this file only and was left out.
    pub lost: Vec<String>,
}

impl Core {
    pub fn capabilities(&self) -> Res<Arc<caps::Registry>> {
        caps::registry(&*self.engine(false)?, &self.dir.join("capabilities.json"))
    }
    pub fn capability(&self, kind: &str, name: &str) -> Res<Arc<caps::Detail>> {
        caps::detail(&*self.engine(false)?, kind, name)
    }
    pub fn tunable(&self, encoder: &str) -> Res<Vec<caps::Opt>> {
        caps::tunable(&*self.engine(false)?, encoder)
    }
    pub fn check_capability(&self, kind: &str, name: &str) -> Res<()> {
        let c = self.slot("check");
        caps::check(&*self.engine(false)?, kind, name, &c)
    }

    /// The picture without black bars, or `None` when there are none. Six moments across the video are
    /// checked, and the largest area wins, so a dark scene can't cut into the picture.
    pub fn bars(&self, path: &str) -> Res<Option<Rect>> {
        let (e, m) = (self.engine(false)?, self.inspect(path)?);
        let s = m
            .of(Kind::Video)
            .next()
            .ok_or_else(|| AppError::new("This tool works with video files."))?;
        if !e.filters.contains("cropdetect") {
            return Err(AppError::new("The installed FFmpeg can't find black bars."));
        }
        let (w, h) = (s.view_width.unwrap_or(0), s.view_height.unwrap_or(0));
        let c = self.slot("bars");
        let len = m.duration.unwrap_or(0.0);
        let look = video::look(&e, &m, &Recipe::default())?;
        // Anamorphic video is measured with square pixels, as crops count them.
        let look = if s.sar.is_some() {
            format!("scale={w}:{h},{look}")
        } else {
            look
        };
        let mut all: Option<(u32, u32, u32, u32)> = None;
        for i in 0..6 {
            let mut a: Vec<String> = ["-hide_banner", "-nostdin", "-nostats", "-ss"]
                .map(String::from)
                .into();
            a.push(format!("{:.3}", len * (f64::from(i) + 0.5) / 6.0));
            a.extend(engine::LOCAL_ONLY.map(String::from));
            a.extend([
                "-i".into(),
                m.path.clone(),
                "-map".into(),
                format!("0:{}", s.index),
            ]);
            a.extend(["-frames:v".into(), "12".into(), "-vf".into()]);
            a.push(format!("{look},cropdetect=limit=24:round=2:reset=0:skip=0"));
            a.extend(["-f", "null", "-"].map(String::from));
            let (_, f) = engine::discover::quick(&e.ffmpeg, &a, &c, 60, 1 << 16)?;
            if c.is_cancelled() {
                return Err(cancelled());
            }
            let found = f.stderr.lines().rev().find_map(|l| {
                let v: Vec<u32> = l
                    .split_once("crop=")?
                    .1
                    .split_whitespace()
                    .next()?
                    .split(':')
                    .map(|x| x.parse().ok())
                    .collect::<Option<_>>()?;
                (v.len() == 4 && v[0] > 0 && v[1] > 0)
                    .then(|| (v[2], v[3], v[2] + v[0], v[3] + v[1]))
            });
            if let Some(b) = found {
                all = Some(match all {
                    None => b,
                    Some(a) => (a.0.min(b.0), a.1.min(b.1), a.2.max(b.2), a.3.max(b.3)),
                });
            }
        }
        let Some((x, y, r, b)) = all else {
            return Ok(None);
        };
        // An odd edge moves inwards, so no line of the bar stays.
        let (x, y) = ((x + 1) & !1, (y + 1) & !1);
        let rect = Rect {
            x,
            y,
            w: (r.min(w).saturating_sub(x)) & !1,
            h: (b.min(h).saturating_sub(y)) & !1,
        };
        let little = rect.w + 8 > w && rect.h + 8 > h;
        Ok((!little && rect.w * 4 > w && rect.h * 4 > h).then_some(rect))
    }
    pub fn picture_size(&self, path: &str) -> Res<(u32, u32)> {
        let e = self.engine(false)?;
        let (p, _) = engine::filters::image(path)?;
        let m = engine::probe::read(&e, &p, &Default::default())?;
        m.streams
            .iter()
            .find_map(|s| Some((s.width?, s.height?)))
            .ok_or_else(|| AppError::new("This picture couldn't be read."))
    }
    /// The edges of a drawn text around its anchor point, as parts of the picture's width and height: left, top, right, bottom.
    pub fn text_box(&self, o: &Overlay, w: u32, h: u32) -> Res<Option<[f64; 4]>> {
        let ass = engine::filters::text_room(o, w, h)?;
        let (e, c) = (self.engine(false)?, self.slot("textbox"));
        let work = Temp::folder(&self.preview_folder()?, "text", &self.journal)?;
        fs::write(work.path.join("text.ass"), ass).map_err(|e| output::explain(&e, &work.path))?;
        let k = 960.0 / f64::from(w.max(h));
        let side = |n: u32| ((f64::from(n) * k).round() as usize).max(8) * 2;
        let (fw, fh) = (side(w), side(h));
        let a = [
            "-v",
            "error",
            "-nostdin",
            "-f",
            "lavfi",
            "-i",
            &format!("color=c=black:s={fw}x{fh}:r=1:d=1"),
            "-vf",
            "ass=text.ass",
            "-frames:v",
            "1",
            "-pix_fmt",
            "gray",
            "-f",
            "rawvideo",
            "pipe:1",
        ]
        .map(String::from);
        let (out, f) =
            engine::discover::quick_in(&e.ffmpeg, &a, Some(&work.path), &c, 20, 32 << 20)?;
        if c.is_cancelled() {
            return Err(cancelled());
        }
        if out.len() < fw * fh {
            return Err(AppError::with("The text couldn't be measured.", f.stderr));
        }
        let mut b: Option<(usize, usize, usize, usize)> = None;
        for (y, line) in out[..fw * fh].chunks_exact(fw).enumerate() {
            let (Some(l), Some(r)) = (
                line.iter().position(|p| *p > 60),
                line.iter().rposition(|p| *p > 60),
            ) else {
                continue;
            };
            b = Some(match b {
                None => (l, y, r + 1, y + 1),
                Some(o) => (o.0.min(l), o.1, o.2.max(r + 1), y + 1),
            });
        }
        let at = |v: usize, all: usize| (v as f64 - all as f64 / 2.0) / (all as f64 / 2.0);
        // A shadow falls to the lower right, and is dark, so it's added rather than seen.
        let drop = if o.style.background {
            0.0
        } else {
            f64::from(w.min(h)) * o.style.size / 100.0 * o.style.shadow.clamp(0.0, 30.0) / 100.0
        };
        Ok(b.map(|(l, t, r, b)| {
            [
                at(l, fw),
                at(t, fh),
                at(r, fw) + drop / f64::from(w),
                at(b, fh) + drop / f64::from(h),
            ]
        }))
    }
    /// A picture of how loud each frequency is over time.
    pub fn spectrum(&self, path: &str, track: u32) -> Res<Vec<u8>> {
        let (e, m) = (self.engine(false)?, self.inspect(path)?);
        let s = m
            .of(Kind::Audio)
            .find(|s| s.index == track)
            .ok_or_else(|| AppError::new("Choose an audio track."))?;
        let c = self.slot("spectrum");
        let mut a: Vec<String> = ["-v", "error", "-nostdin"].map(String::from).into();
        a.extend(engine::LOCAL_ONLY.map(String::from));
        a.extend(["-i".into(), m.path.clone(), "-filter_complex".into()]);
        // FFmpeg keeps everything it draws in memory. A long file is sampled evenly, ten minutes in all.
        const MOST: f64 = 600.0;
        let long = s.duration.or(m.duration).unwrap_or(0.0);
        let thin = if long > MOST {
            let (every, keep) = (long / 1200.0, MOST / 1200.0);
            format!("aselect='lt(mod(t,{every:.4}),{keep:.4})',asetpts=N/SR/TB,")
        } else {
            String::new()
        };
        a.push(format!(
            "[0:{}]{thin}aformat=channel_layouts=mono,showspectrumpic=s=1200x320:legend=0:scale=log:fscale=log:color=intensity:start=20:stop={}[o]",
            s.index,
            (s.sample_rate.unwrap_or(48000) / 2).clamp(1000, 20000)
        ));
        a.extend(
            [
                "-map",
                "[o]",
                "-frames:v",
                "1",
                "-c:v",
                "mjpeg",
                "-pix_fmt",
                "yuvj420p",
                "-q:v",
                "4",
                "-f",
                "image2pipe",
                "pipe:1",
            ]
            .map(String::from),
        );
        let (out, f) = engine::discover::quick(&e.ffmpeg, &a, &c, 600, 8 << 20)?;
        if c.is_cancelled() {
            return Err(cancelled());
        }
        if !out.starts_with(&[0xff, 0xd8]) {
            return Err(AppError::with("The spectrum couldn't be drawn.", f.stderr));
        }
        Ok(out)
    }

    /* Presets */
    fn library(&self) -> PathBuf {
        self.dir.join("presets.json")
    }
    pub fn presets(&self) -> Vec<Preset> {
        let _g = lock(&self.library);
        presets::list(&self.library())
    }
    pub fn put_preset(&self, p: Preset) -> Res<Preset> {
        let _g = lock(&self.library);
        presets::put(&self.library(), p)
    }
    pub fn favourite_preset(&self, id: &str, on: bool) -> Res<()> {
        let _g = lock(&self.library);
        presets::favourite(&self.library(), id, on)
    }
    pub fn delete_preset(&self, id: &str) -> Res<()> {
        let _g = lock(&self.library);
        presets::delete(&self.library(), id)
    }
    pub fn restore_presets(&self) -> Res<()> {
        let _g = lock(&self.library);
        presets::restore(&self.library())
    }
    pub fn export_presets(&self, ids: &[String], to: &Path) -> Res<()> {
        let text = {
            let _g = lock(&self.library);
            presets::export(&self.library(), ids)?
        };
        // The save dialog has already asked about replacing.
        fs::write(to, text).map_err(|e| output::explain(&e, to.parent().unwrap_or(to)))
    }
    pub fn import_presets(&self, from: &Path) -> Res<presets::Imported> {
        if fs::metadata(from).map_or(0, |m| m.len()) > 2 << 20 {
            return Err(AppError::new(
                "This file is too large to be a list of presets.",
            ));
        }
        let t = fs::read_to_string(from)
            .map_err(|e| AppError::with("This isn't a MediaKit preset file.", e.to_string()))?;
        // A technical filter that MediaKit wouldn't run isn't kept either.
        let engine = self.engine(false).ok();
        let allow = |p: &presets::Preset| -> Res<()> {
            let Some(e) = &engine else { return Ok(()) };
            for s in p.stages.iter().flat_map(|s| match s {
                Stage::Filters { steps } | Stage::Audio { steps } => steps.as_slice(),
                _ => &[],
            }) {
                if let Some(name) = s.id.strip_prefix("ffmpeg:") {
                    engine::caps::raw(e, name, &s.values)?;
                }
            }
            Ok(())
        };
        let _g = lock(&self.library);
        presets::import(&self.library(), &t, &allow)
    }
    /// Builds the operations for each file. A file that doesn't fit gets a reason and doesn't stop the others.
    pub fn apply(&self, p: &Preset, files: &[Chosen]) -> Vec<Ready> {
        let (bars, beside) = presets::needs(p);
        let one = |f: &Chosen| -> Res<Applied> {
            let m = self.inspect(&f.path)?;
            let mut found = Found {
                track: f.track,
                ..Default::default()
            };
            if beside {
                found.beside = ["srt", "ass", "ssa", "vtt"]
                    .iter()
                    .map(|x| Path::new(&f.path).with_extension(x))
                    .find(|p| p.is_file())
                    .and_then(|p| p.to_str().map(String::from));
            }
            if bars && m.has(Kind::Video) {
                let key = format!("{}|{:?}", m.path, m.modified);
                let known = lock(&self.bars_seen).get(&key).copied();
                found.bars = match known {
                    Some(b) => b,
                    None => {
                        let b = self.bars(&f.path)?;
                        let mut g = lock(&self.bars_seen);
                        if g.len() > 300 {
                            g.clear();
                        }
                        g.insert(key, b);
                        b
                    }
                };
            }
            presets::apply(p, &m, &found)
        };
        files
            .iter()
            .map(|f| match one(f) {
                Ok(a) => Ready {
                    operations: a.operations,
                    matches: a.matches,
                    error: None,
                },
                Err(e) => Ready {
                    operations: vec![],
                    matches: vec![],
                    error: Some(e),
                },
            })
            .collect()
    }
    pub fn capture(&self, op: &Operation, source: &str) -> Res<Captured> {
        let (stages, lost) = presets::capture(op, &*self.inspect(source)?)?;
        Ok(Captured { stages, lost })
    }
}
