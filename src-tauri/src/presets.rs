//! Presets and workflows. Both are an ordered list of plain steps that is turned into one operation for each
//! file, so a workflow of six steps still ends in one encode. A preset never stores commands, output folders
//! or track numbers: tracks are chosen again for every file.
use crate::{domain::*, engine::filters, names};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeSet, fs, path::Path};

pub const VERSION: u32 = 1;
const MOST: usize = 300;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "do", rename_all = "lowercase", rename_all_fields = "camelCase")]
#[allow(clippy::large_enum_variant)]
pub enum Stage {
    /// Which sound tracks are used: `all`, `first`, `default` or `lang`.
    Tracks {
        pick: String,
        #[serde(default)]
        langs: Vec<String>,
    },
    /// `bars` finds and removes black bars. Otherwise the area counts in fractions of the picture.
    Crop {
        #[serde(default)]
        bars: bool,
        #[serde(default)]
        area: [f64; 4],
    },
    Turn {
        rotate: u32,
        #[serde(default)]
        flip_h: bool,
        #[serde(default)]
        flip_v: bool,
    },
    Resize {
        resize: Resize,
    },
    Speed {
        speed: f64,
    },
    Filters {
        steps: Vec<Step>,
    },
    Overlays {
        items: Vec<Overlay>,
    },
    /// Uses a subtitle file with the same name next to the video: `embed` or `burn`.
    Subtitles {
        mode: String,
        #[serde(default)]
        style: Style,
    },
    Audio {
        steps: Vec<Step>,
    },
    /// Ends in a video. A file without a picture becomes `sound_only`, or is refused without it.
    Export {
        /// A file type, or `same`.
        container: String,
        encode: Encode,
        sound: Sound,
        #[serde(default = "yes")]
        subtitles: bool,
        #[serde(default = "yes")]
        metadata: bool,
        #[serde(default)]
        hdr: String,
        #[serde(default)]
        sound_only: Option<AudioOpts>,
        #[serde(default = "yes")]
        gif_loop: bool,
        #[serde(default = "most")]
        gif_colors: u32,
    },
    /// Ends in a sound file.
    Sound {
        audio: AudioOpts,
        #[serde(default)]
        timeline: bool,
    },
}
fn yes() -> bool {
    true
}
fn most() -> u32 {
    256
}
impl Stage {
    fn ends(&self) -> bool {
        matches!(self, Self::Export { .. } | Self::Sound { .. })
    }
    fn picture(&self) -> bool {
        matches!(
            self,
            Self::Crop { .. }
                | Self::Turn { .. }
                | Self::Resize { .. }
                | Self::Speed { .. }
                | Self::Filters { .. }
                | Self::Overlays { .. }
                | Self::Subtitles { .. }
        )
    }
    fn name(&self) -> &'static str {
        match self {
            Self::Tracks { .. } => "Choose tracks",
            Self::Crop { .. } => "Crop",
            Self::Turn { .. } => "Turn",
            Self::Resize { .. } => "Resize",
            Self::Speed { .. } => "Speed",
            Self::Filters { .. } => "Filters",
            Self::Overlays { .. } => "Overlays",
            Self::Subtitles { .. } => "Subtitles",
            Self::Audio { .. } => "Sound filters",
            Self::Export { .. } => "Save as video",
            Self::Sound { .. } => "Save as sound",
        }
    }
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct Preset {
    pub id: String,
    pub name: String,
    pub text: String,
    pub category: String,
    pub favourite: bool,
    pub builtin: bool,
    pub stages: Vec<Stage>,
    /// A name pattern, or empty for the usual name.
    pub template: String,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
struct Library {
    version: u32,
    presets: Vec<Preset>,
    /// Built-in presets that are marked as favourites or hidden.
    favourites: BTreeSet<String>,
    hidden: BTreeSet<String>,
}
/// What an exported file looks like.
#[derive(Serialize, Deserialize)]
struct Shared {
    app: String,
    version: u32,
    presets: Vec<Preset>,
}
fn err<T>(m: impl Into<String>) -> Res<T> {
    Err(AppError::new(m))
}

/// Checks everything that can be checked without a file. Anything from outside goes through here.
pub fn check(p: &Preset) -> Res<()> {
    if p.name.trim().is_empty()
        || p.name.chars().count() > 80
        || p.name.chars().any(char::is_control)
    {
        return err("Give the preset a name of up to 80 characters.");
    }
    if p.text.chars().count() > 500 || p.category.chars().count() > 40 {
        return err("The description or category is too long.");
    }
    if p.stages.is_empty() || p.stages.len() > 30 {
        return err("A preset needs 1 to 30 steps.");
    }
    names::check(&p.template)?;
    let ends = p.stages.iter().filter(|s| s.ends()).count();
    if ends > 1 || (ends == 1 && !p.stages.last().unwrap().ends()) {
        return err("The step that saves the file has to come last, and only once.");
    }
    let mut seen = BTreeSet::new();
    for s in &p.stages {
        let again = !seen.insert(s.name());
        match s {
            Stage::Filters { steps } => filters::check(steps, "video")?,
            Stage::Audio { steps } => filters::check(steps, "audio")?,
            Stage::Overlays { items } => {
                if items.len() > 20 {
                    return err("Use at most 20 overlays.");
                }
                items.iter().try_for_each(filters::check_overlay)?
            }
            _ if again => return err(format!("{} can be used only once.", s.name())),
            Stage::Crop { bars, area } => {
                let [x, y, w, h] = *area;
                let ok = area
                    .iter()
                    .all(|v| v.is_finite() && (0.0..=1.0).contains(v))
                    && w > 0.02
                    && h > 0.02
                    && x + w < 1.001
                    && y + h < 1.001;
                if !bars && !ok {
                    return err("The crop area isn't valid.");
                }
            }
            Stage::Turn { rotate, .. } if ![0, 90, 180, 270].contains(rotate) => {
                return err("Turn the video by 90, 180 or 270 degrees.")
            }
            Stage::Speed { speed } if !(0.1..=16.0).contains(speed) => {
                return err("Enter a speed between 0.1 and 16.")
            }
            Stage::Tracks { pick, langs } => {
                if !["all", "first", "default", "lang"].contains(&pick.as_str())
                    || langs.len() > 10
                    || langs
                        .iter()
                        .any(|l| l.len() > 8 || !l.chars().all(|c| c.is_ascii_alphabetic()))
                    || (pick == "lang" && langs.is_empty())
                {
                    return err("Choose which sound tracks to use.");
                }
            }
            Stage::Subtitles { mode, .. } if !["embed", "burn"].contains(&mode.as_str()) => {
                return err("Subtitles can be added as a track or drawn into the picture.")
            }
            Stage::Export {
                container, encode, ..
            } => {
                if !["same", "mp4", "mkv", "mov", "webm", "avi", "ts", "gif"]
                    .contains(&container.as_str())
                {
                    return err("This file type doesn't exist.");
                }
                let n = [encode.level, encode.kbps, encode.target, encode.fps];
                if n.iter().any(|x| !x.is_finite() || *x < 0.0) || encode.extra.len() > 40 {
                    return err("The export settings aren't valid.");
                }
            }
            _ => {}
        }
    }
    if matches!(p.stages.last(), Some(Stage::Sound { .. })) {
        if let Some(s) = p.stages.iter().find(|s| s.picture()) {
            return err(format!(
                "{} changes the picture, but this preset saves only the sound.",
                s.name()
            ));
        }
    }
    Ok(())
}

/* The library ------------------------------------------------------------- */
fn load(path: &Path) -> Library {
    let Ok(b) = fs::read(path) else {
        return Library::default();
    };
    let v: Option<serde_json::Value> = serde_json::from_slice(&b).ok();
    let newer = v
        .as_ref()
        .and_then(|v| v["version"].as_u64())
        .is_some_and(|n| n > u64::from(VERSION));
    let Some(v) = v.filter(|v| v.is_object() && !newer) else {
        // Never overwritten: an older MediaKit must not destroy what a newer one saved.
        let _ = fs::rename(path, path.with_extension("unreadable.json"));
        return Library::default();
    };
    let set = |k: &str| serde_json::from_value(v[k].clone()).unwrap_or_default();
    Library {
        version: VERSION,
        // One damaged entry doesn't cost the others.
        presets: v["presets"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|p| serde_json::from_value::<Preset>(p.clone()).ok())
            .filter(|p| check(p).is_ok())
            .take(MOST)
            .collect(),
        favourites: set("favourites"),
        hidden: set("hidden"),
    }
}
fn save(path: &Path, l: &Library) -> Res<()> {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(l).unwrap_or_default())
        .and_then(|_| fs::rename(&tmp, path))
        .map_err(|e| AppError::with("The presets couldn't be saved.", e.to_string()))
}
pub fn list(path: &Path) -> Vec<Preset> {
    let l = load(path);
    let mut v: Vec<Preset> = builtin()
        .into_iter()
        .filter(|p| !l.hidden.contains(&p.id))
        .map(|p| Preset {
            favourite: l.favourites.contains(&p.id),
            ..p
        })
        .collect();
    v.extend(l.presets);
    v
}
fn fresh(l: &Library, name: &str) -> (String, String) {
    let id = (1..)
        .map(|n| format!("own-{n}"))
        .find(|i| !l.presets.iter().any(|p| p.id == *i))
        .unwrap();
    let taken = |n: &str| {
        l.presets
            .iter()
            .map(|p| p.name.clone())
            .chain(builtin().into_iter().map(|p| p.name))
            .any(|p| p.to_lowercase() == n.to_lowercase())
    };
    let base: String = name.trim().chars().take(70).collect();
    let name = (1..)
        .map(|n| {
            if n == 1 {
                base.clone()
            } else {
                format!("{base} {n}")
            }
        })
        .find(|n| !taken(n))
        .unwrap();
    (id, name)
}
/// Creates a preset, or changes the one with the same id. Built-in presets become a copy.
pub fn put(path: &Path, mut p: Preset) -> Res<Preset> {
    p.name = p.name.trim().into();
    p.builtin = false;
    check(&p)?;
    let mut l = load(path);
    if let Some(old) = l.presets.iter_mut().find(|x| x.id == p.id) {
        *old = p.clone();
    } else {
        if l.presets.len() >= MOST {
            return err(format!(
                "MediaKit keeps up to {MOST} presets. Delete one first."
            ));
        }
        (p.id, p.name) = fresh(&l, &p.name);
        l.presets.push(p.clone());
    }
    save(path, &l)?;
    Ok(p)
}
pub fn favourite(path: &Path, id: &str, on: bool) -> Res<()> {
    let mut l = load(path);
    if let Some(p) = l.presets.iter_mut().find(|p| p.id == id) {
        p.favourite = on;
    } else if on {
        l.favourites.insert(id.into());
    } else {
        l.favourites.remove(id);
    }
    save(path, &l)
}
/// Deletes an own preset, or hides a built-in one.
pub fn delete(path: &Path, id: &str) -> Res<()> {
    let mut l = load(path);
    if builtin().iter().any(|p| p.id == id) {
        l.hidden.insert(id.into());
    } else {
        l.presets.retain(|p| p.id != id);
    }
    save(path, &l)
}
/// Brings back every built-in preset. Own presets stay.
pub fn restore(path: &Path) -> Res<()> {
    let mut l = load(path);
    l.hidden.clear();
    l.favourites.clear();
    save(path, &l)
}
/// Takes out what only means something on this computer. Returns whether anything was removed.
fn clean(p: &mut Preset) -> bool {
    let mut lost = false;
    for s in &mut p.stages {
        match s {
            // Also true when the location was already left out by the export.
            Stage::Overlays { items } => {
                for o in items.iter_mut().filter(|o| o.kind == "image") {
                    o.path.clear();
                    lost = true;
                }
            }
            Stage::Filters { steps } => {
                for s in steps.iter_mut().filter(|s| s.id == "lut") {
                    s.values.remove("file");
                    lost = true;
                }
            }
            _ => {}
        }
    }
    lost
}
pub fn export(path: &Path, ids: &[String]) -> Res<String> {
    let mut v: Vec<Preset> = list(path)
        .into_iter()
        .filter(|p| ids.contains(&p.id))
        .collect();
    if v.is_empty() {
        return err("Choose at least one preset.");
    }
    for p in &mut v {
        clean(p);
        (p.builtin, p.favourite) = (false, false);
        p.id.clear();
    }
    serde_json::to_string_pretty(&Shared {
        app: "mediakit".into(),
        version: VERSION,
        presets: v,
    })
    .map_err(|e| AppError::with("The presets couldn't be saved.", e.to_string()))
}
#[derive(Serialize, Debug, Default)]
pub struct Imported {
    pub added: Vec<String>,
    /// Name and reason for each one that was refused.
    pub refused: Vec<(String, String)>,
    /// These need a picture or lookup table to be chosen again.
    pub incomplete: Vec<String>,
}
/// Nothing in an imported file is trusted. Every value has to fit a known type and range, and file
/// locations are always dropped. `allow` checks what only the installed engine can answer.
pub fn import(path: &Path, text: &str, allow: &dyn Fn(&Preset) -> Res<()>) -> Res<Imported> {
    if text.len() > 2 << 20 {
        return err("This file is too large to be a list of presets.");
    }
    let v: serde_json::Value = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|e| AppError::with("This isn't a MediaKit preset file.", e.to_string()))?;
    if v["app"] != "mediakit" {
        return err("This isn't a MediaKit preset file.");
    }
    if v["version"].as_u64().is_none_or(|n| n > u64::from(VERSION)) {
        return err("This file was made by a newer MediaKit.");
    }
    let mut l = load(path);
    let mut out = Imported::default();
    for x in v["presets"].as_array().into_iter().flatten().take(MOST) {
        let name: String = x["name"]
            .as_str()
            .unwrap_or("Unnamed")
            .chars()
            .take(80)
            .collect();
        let p = serde_json::from_value::<Preset>(x.clone())
            .map_err(|e| AppError::with("Its settings aren't valid.", e.to_string()))
            .and_then(|p| check(&p).and_then(|_| allow(&p)).map(|_| p));
        match p {
            Ok(mut p) if l.presets.len() < MOST => {
                let lost = clean(&mut p);
                (p.builtin, p.favourite) = (false, false);
                (p.id, p.name) = fresh(&l, &p.name);
                if lost {
                    out.incomplete.push(p.name.clone());
                }
                out.added.push(p.name.clone());
                l.presets.push(p);
            }
            Ok(_) => out.refused.push((name, "The list is full.".into())),
            Err(e) => out.refused.push((
                name,
                e.detail
                    .map_or(e.message.clone(), |d| format!("{} {d}", e.message)),
            )),
        }
    }
    if out.added.is_empty() && out.refused.is_empty() {
        return err("There are no presets in this file.");
    }
    save(path, &l)?;
    Ok(out)
}

/* Using ------------------------------------------------------------------- */
/// What had to be looked up for one file before a preset can be applied.
#[derive(Default)]
pub struct Found {
    pub bars: Option<Rect>,
    pub beside: Option<String>,
    /// A track chosen by hand.
    pub track: Option<u32>,
}
#[derive(Debug)]
pub struct Applied {
    pub operations: Vec<Operation>,
    /// Sound tracks that fit the choice equally well.
    pub matches: Vec<u32>,
}
fn choose(m: &MediaInfo, pick: &str, langs: &[String], only: Option<u32>) -> Res<Vec<u32>> {
    let all: Vec<&StreamInfo> = m.of(Kind::Audio).collect();
    let v: Vec<u32> = match pick {
        _ if only.is_some() => all
            .iter()
            .map(|s| s.index)
            .filter(|i| Some(*i) == only)
            .collect(),
        "first" => all.iter().take(1).map(|s| s.index).collect(),
        "default" => all
            .iter()
            .find(|s| s.is_default)
            .or(all.first())
            .map(|s| s.index)
            .into_iter()
            .collect(),
        "lang" => {
            let same = |a: &str, b: &str| {
                crate::engine::plan::lang_name(a) == crate::engine::plan::lang_name(b)
            };
            let v: Vec<u32> = all
                .iter()
                .filter(|s| {
                    s.lang
                        .as_deref()
                        .is_some_and(|l| langs.iter().any(|w| same(l, w)))
                })
                .map(|s| s.index)
                .collect();
            if v.is_empty() {
                let l: Vec<_> = langs
                    .iter()
                    .map(|l| crate::engine::plan::lang_name(l))
                    .collect();
                return err(format!(
                    "This file has no track marked as {}.",
                    l.join(" or ")
                ));
            }
            v
        }
        _ => all.iter().map(|s| s.index).collect(),
    };
    if v.is_empty() {
        return err("This file has no sound track.");
    }
    Ok(v)
}
pub fn needs(p: &Preset) -> (bool, bool) {
    (
        p.stages
            .iter()
            .any(|s| matches!(s, Stage::Crop { bars: true, .. })),
        p.stages
            .iter()
            .any(|s| matches!(s, Stage::Subtitles { .. })),
    )
}
/// Turns the steps into operations for one file.
pub fn apply(p: &Preset, m: &MediaInfo, found: &Found) -> Res<Applied> {
    check(p)?;
    let video = m.of(Kind::Video).next();
    let mut r = Recipe {
        encode: Encode::default(),
        ..Default::default()
    };
    let (mut pick, mut langs) = ("all".to_string(), vec![]);
    let mut chosen = false;
    let mut steps: Vec<Step> = vec![];
    if video.is_none() {
        if let Some(s) = p.stages.iter().find(|s| s.picture()) {
            return err(format!(
                "{} needs a video, and this file has only sound.",
                s.name()
            ));
        }
    }
    for s in &p.stages {
        match s {
            Stage::Tracks { pick: a, langs: b } => {
                (pick, langs, chosen) = (a.clone(), b.clone(), true)
            }
            Stage::Crop { bars: true, .. } => r.edit.crop = found.bars,
            Stage::Crop {
                area: [x, y, w, h], ..
            } => {
                let v = video.unwrap();
                let (vw, vh) = (
                    f64::from(v.view_width.unwrap_or(0)),
                    f64::from(v.view_height.unwrap_or(0)),
                );
                let e = |n: f64| (n / 2.0).round() as u32 * 2;
                r.edit.crop = Some(Rect {
                    x: e(vw * x),
                    y: e(vh * y),
                    w: e(vw * w).max(16),
                    h: e(vh * h).max(16),
                });
            }
            Stage::Turn {
                rotate,
                flip_h,
                flip_v,
            } => (r.edit.rotate, r.edit.flip_h, r.edit.flip_v) = (*rotate, *flip_h, *flip_v),
            Stage::Resize { resize } => r.edit.resize = Some(resize.clone()),
            Stage::Speed { speed } => r.speed = *speed,
            Stage::Filters { steps } => r.filters.extend(steps.iter().cloned()),
            Stage::Overlays { items } => r.overlays.extend(items.iter().cloned()),
            Stage::Audio { steps: s } => steps.extend(s.iter().cloned()),
            Stage::Subtitles { mode, style } => {
                let path = found.beside.clone().ok_or_else(|| {
                    AppError::new("There's no subtitle file with the same name next to this video.")
                })?;
                if mode == "burn" {
                    r.burn = Some(Burn {
                        path,
                        style: style.clone(),
                        ..Default::default()
                    });
                } else {
                    r.embed = Some(Embed {
                        path,
                        ..Default::default()
                    });
                }
            }
            Stage::Export { .. } | Stage::Sound { .. } => {}
        }
    }
    let sound = |audio: &AudioOpts, timeline: bool| -> Res<Applied> {
        let pick = if chosen { pick.as_str() } else { "default" };
        let tracks = choose(m, pick, &langs, found.track)?;
        let mut fx = Fx::default();
        for s in steps.iter().filter(|s| s.on) {
            if s.id == "loudness" {
                let n = |k: &str, d: f64| {
                    s.values
                        .get(k)
                        .and_then(serde_json::Value::as_f64)
                        .unwrap_or(d)
                };
                fx.normalize = "loudness".into();
                (fx.lufs, fx.peak, fx.range) =
                    (n("lufs", -16.0), n("peak", -1.5), n("range", 11.0));
            } else {
                fx.chain.push(s.clone());
            }
        }
        let plain = fx == Fx::default();
        // Several tracks in one language are a question, not a request for several files.
        let list = if pick == "lang" {
            &tracks[..1]
        } else {
            &tracks[..]
        };
        Ok(Applied {
            operations: list
                .iter()
                .map(|t| {
                    if !plain {
                        Operation::Audio {
                            track: *t,
                            segments: vec![],
                            mute: false,
                            timeline,
                            fx: fx.clone(),
                            audio: audio.clone(),
                            into: false,
                            part: None,
                        }
                    } else if video.is_some() {
                        Operation::Extract {
                            track: *t,
                            audio: audio.clone(),
                            timeline,
                        }
                    } else {
                        Operation::Convert {
                            track: *t,
                            audio: audio.clone(),
                        }
                    }
                })
                .collect(),
            matches: if pick == "lang" && tracks.len() > 1 {
                tracks
            } else {
                vec![]
            },
        })
    };
    match p.stages.last() {
        Some(Stage::Sound { audio, timeline }) => sound(audio, *timeline),
        Some(Stage::Export {
            container,
            encode,
            sound: s,
            subtitles,
            metadata,
            hdr,
            sound_only,
            gif_loop,
            gif_colors,
        }) => {
            if video.is_none() {
                return match sound_only {
                    Some(a) => sound(a, false),
                    None => err("This preset needs a video, and this file has only sound."),
                };
            }
            r.container = if container == "same" {
                match m.container.as_str() {
                    c @ ("mp4" | "mkv" | "mov" | "webm") => c.into(),
                    _ => "mkv".into(),
                }
            } else {
                container.clone()
            };
            (r.encode, r.sound) = (encode.clone(), s.clone());
            (r.subtitles, r.metadata, r.hdr) = (*subtitles, *metadata, hdr.clone());
            (r.gif_loop, r.gif_colors) = (*gif_loop, *gif_colors);
            r.audio = steps.clone();
            r.sound.tracks = None;
            let mut matches = vec![];
            if (chosen || found.track.is_some()) && r.sound.mode != "none" {
                let t = choose(m, &pick, &langs, found.track)?;
                if pick == "lang" && t.len() > 1 {
                    matches = t.clone();
                }
                r.sound.tracks = Some(t);
            }
            if !m.has(Kind::Audio) {
                r.audio.clear();
            }
            Ok(Applied {
                operations: vec![Operation::Video { recipe: r }],
                matches,
            })
        }
        _ => err("This is a set of filters without a file type. Use it inside the editor, or add a last step that saves the file."),
    }
}
/// Steps that describe an operation, and what couldn't be kept because it belongs to one file.
pub fn capture(op: &Operation, m: &MediaInfo) -> Res<(Vec<Stage>, Vec<String>)> {
    let (mut v, mut lost) = (vec![], vec![]);
    let track = |t: u32| -> Stage {
        let s = m.of(Kind::Audio).find(|s| s.index == t);
        match s.and_then(|s| s.lang.clone()).filter(|l| l != "und") {
            Some(l) if m.of(Kind::Audio).count() > 1 => Stage::Tracks {
                pick: "lang".into(),
                langs: vec![l],
            },
            _ if s.is_some_and(|s| s.is_default) => Stage::Tracks {
                pick: "default".into(),
                langs: vec![],
            },
            _ => Stage::Tracks {
                pick: "first".into(),
                langs: vec![],
            },
        }
    };
    match op {
        Operation::Video { recipe: r } => {
            if let Some(c) = r.edit.crop {
                let s = m.of(Kind::Video).next();
                if let Some((w, h)) = s.and_then(|s| s.view_width.zip(s.view_height)) {
                    let (w, h) = (f64::from(w), f64::from(h));
                    v.push(Stage::Crop {
                        bars: false,
                        area: [
                            f64::from(c.x) / w,
                            f64::from(c.y) / h,
                            f64::from(c.w) / w,
                            f64::from(c.h) / h,
                        ],
                    });
                }
            }
            if r.edit.rotate > 0 || r.edit.flip_h || r.edit.flip_v {
                v.push(Stage::Turn {
                    rotate: r.edit.rotate,
                    flip_h: r.edit.flip_h,
                    flip_v: r.edit.flip_v,
                });
            }
            if let Some(resize) = &r.edit.resize {
                v.push(Stage::Resize {
                    resize: resize.clone(),
                });
            }
            if (r.speed - 1.0).abs() > 1e-6 {
                v.push(Stage::Speed { speed: r.speed });
            }
            if !r.filters.is_empty() {
                v.push(Stage::Filters {
                    steps: r.filters.clone(),
                });
            }
            if !r.overlays.is_empty() {
                v.push(Stage::Overlays {
                    items: r.overlays.clone(),
                });
            }
            if !r.audio.is_empty() {
                v.push(Stage::Audio {
                    steps: r.audio.clone(),
                });
            }
            if !r.segments.is_empty() {
                lost.push("the parts you kept".into());
            }
            if r.burn.is_some() || r.embed.is_some() {
                lost.push("the subtitles".into());
            }
            let mut sound = r.sound.clone();
            if let Some(t) = sound.tracks.take() {
                if t.len() == 1 {
                    v.insert(0, track(t[0]));
                } else if t.len() < m.of(Kind::Audio).count() {
                    lost.push("the choice of several sound tracks".into());
                }
            }
            v.push(Stage::Export {
                container: r.container.clone(),
                encode: r.encode.clone(),
                sound,
                subtitles: r.subtitles,
                metadata: r.metadata,
                hdr: r.hdr.clone(),
                sound_only: None,
                gif_loop: r.gif_loop,
                gif_colors: r.gif_colors,
            });
        }
        Operation::Extract {
            track: t,
            audio,
            timeline,
        } => {
            v.push(track(*t));
            v.push(Stage::Sound {
                audio: audio.clone(),
                timeline: *timeline,
            });
        }
        Operation::Convert { audio, .. } => v.push(Stage::Sound {
            audio: audio.clone(),
            timeline: false,
        }),
        Operation::Audio {
            track: t,
            segments,
            timeline,
            fx,
            audio,
            ..
        } => {
            v.push(track(*t));
            if !segments.is_empty() {
                lost.push("the parts you kept".into());
            }
            let (s, other) = steps(fx);
            if other {
                lost.push("speed, pitch and playing backwards".into());
            }
            if !s.is_empty() {
                v.push(Stage::Audio { steps: s });
            }
            v.push(Stage::Sound {
                audio: audio.clone(),
                timeline: *timeline,
            });
        }
        _ => {
            return err(
                "Presets can be made from video, sound extraction and sound editing settings.",
            )
        }
    }
    Ok((v, lost))
}
/// The sound editor's sliders as a chain of filters, and whether something has no matching filter.
pub fn steps(fx: &Fx) -> (Vec<Step>, bool) {
    let mut v: Vec<Step> = vec![];
    let mut add = |id: &str, vals: &[(&str, serde_json::Value)]| {
        v.push(Step {
            id: id.into(),
            values: vals
                .iter()
                .map(|(k, x)| (k.to_string(), x.clone()))
                .collect(),
            ..Default::default()
        })
    };
    let layout = match fx.layout.as_str() {
        "" => None,
        "stereo" => Some("stereo"),
        x => Some(x),
    };
    if let Some(l) = layout {
        add("channels", &[("pick", l.into())]);
    }
    if fx.denoise > 0.0 {
        add("hiss", &[("db", fx.denoise.clamp(1.0, 40.0).into())]);
    }
    if fx.highpass > 0.0 {
        add("lowcut", &[("hz", fx.highpass.clamp(10.0, 2000.0).into())]);
    }
    if fx.lowpass > 0.0 {
        add(
            "highcut",
            &[("hz", fx.lowpass.clamp(500.0, 20000.0).into())],
        );
    }
    if fx.deess > 0.0 {
        add(
            "deess",
            &[("amount", (fx.deess * 100.0).clamp(1.0, 100.0).into())],
        );
    }
    if fx.preamp.abs() > 0.05 {
        add("volume", &[("db", fx.preamp.into())]);
    }
    for (hz, g) in crate::engine::audio::BANDS
        .iter()
        .zip(&fx.eq)
        .filter(|b| b.1.abs() > 0.05)
    {
        // An octave wide, as in the graphic equalizer.
        add(
            "band",
            &[
                ("hz", (*hz).into()),
                ("db", g.clamp(-30.0, 30.0).into()),
                ("q", 1.4.into()),
            ],
        );
    }
    if fx.bass.abs() > 0.05 {
        add("lowshelf", &[("db", fx.bass.clamp(-24.0, 24.0).into())]);
    }
    if fx.treble.abs() > 0.05 {
        add(
            "highshelf",
            &[
                ("db", fx.treble.clamp(-24.0, 24.0).into()),
                ("hz", 3000.0.into()),
            ],
        );
    }
    if fx.compress {
        add(
            "compress",
            &[
                ("threshold", fx.threshold.clamp(-60.0, 0.0).into()),
                ("ratio", fx.ratio.clamp(1.0, 20.0).into()),
                ("attack", fx.attack.clamp(0.1, 500.0).into()),
                ("release", fx.release.clamp(1.0, 5000.0).into()),
                ("makeup", fx.makeup.clamp(0.0, 24.0).into()),
            ],
        );
    }
    if fx.even > 0.0 {
        add(
            "even",
            &[("amount", (fx.even * 100.0).clamp(1.0, 100.0).into())],
        );
    }
    v.extend(fx.chain.iter().cloned());
    let mut add = |id: &str, vals: &[(&str, serde_json::Value)]| {
        v.push(Step {
            id: id.into(),
            values: vals
                .iter()
                .map(|(k, x)| (k.to_string(), x.clone()))
                .collect(),
            ..Default::default()
        })
    };
    if fx.echo > 0.0 {
        add(
            "echo",
            &[
                ("ms", fx.echo.clamp(10.0, 5000.0).into()),
                ("decay", (fx.decay * 100.0).clamp(5.0, 95.0).into()),
            ],
        );
    }
    if fx.gain.abs() > 0.01 {
        add("volume", &[("db", fx.gain.clamp(-60.0, 40.0).into())]);
    }
    if fx.balance.abs() > 0.005 {
        add("balance", &[("side", (fx.balance * 100.0).into())]);
    }
    if fx.normalize == "loudness" {
        add(
            "loudness",
            &[
                ("lufs", fx.lufs.clamp(-40.0, -8.0).into()),
                ("peak", fx.peak.clamp(-9.0, 0.0).into()),
                ("range", fx.range.clamp(1.0, 50.0).into()),
            ],
        );
    }
    if fx.limit < 0.0 {
        add("limit", &[("ceiling", fx.limit.clamp(-24.0, 0.0).into())]);
    }
    if fx.fade_in > 0.0 {
        add(
            "soundin",
            &[("seconds", fx.fade_in.clamp(0.1, 60.0).into())],
        );
    }
    if fx.fade_out > 0.0 {
        add(
            "soundout",
            &[("seconds", fx.fade_out.clamp(0.1, 60.0).into())],
        );
    }
    let other = (fx.speed - 1.0).abs() > 1e-6
        || fx.pitch.abs() > 0.005
        || fx.reverse
        || fx.normalize == "peak";
    (v, other)
}

/* Built in ---------------------------------------------------------------- */
fn step(id: &str, vals: &[(&str, serde_json::Value)]) -> Step {
    Step {
        id: id.into(),
        values: vals
            .iter()
            .map(|(k, v)| (k.to_string(), v.clone()))
            .collect(),
        ..Default::default()
    }
}
fn audio(format: &str, kbps: u32, rate: u32, depth: u32) -> AudioOpts {
    AudioOpts {
        format: format.into(),
        kbps,
        rate,
        channels: 0,
        depth,
    }
}
fn out(audio: AudioOpts) -> Vec<Stage> {
    vec![Stage::Sound {
        audio,
        timeline: false,
    }]
}
fn save_as(container: &str, encode: Encode, sound: &str) -> Stage {
    Stage::Export {
        container: container.into(),
        encode,
        sound: Sound {
            mode: if sound.is_empty() { "auto" } else { "convert" }.into(),
            format: sound.into(),
            ..Default::default()
        },
        subtitles: true,
        metadata: true,
        hdr: String::new(),
        sound_only: None,
        gif_loop: true,
        gif_colors: 256,
    }
}
fn coded(family: &str, level: f64, speed: usize) -> Encode {
    Encode {
        copy: false,
        family: family.into(),
        level,
        speed,
        ..Default::default()
    }
}
fn short(value: u32) -> Stage {
    Stage::Resize {
        resize: Resize {
            kind: "short".into(),
            value,
            mode: "fit".into(),
            ..Default::default()
        },
    }
}
fn own_kind(stages: Vec<Step>) -> Vec<Stage> {
    let mut e = save_as("same", Encode::default(), "");
    if let Stage::Export { sound_only, .. } = &mut e {
        *sound_only = Some(audio("m4a", 192, 0, 0));
    }
    vec![Stage::Audio { steps: stages }, e]
}
pub fn builtin() -> Vec<Preset> {
    let p = |id: &str, category: &str, name: &str, text: &str, stages: Vec<Stage>| Preset {
        id: id.into(),
        name: name.into(),
        text: text.into(),
        category: category.into(),
        builtin: true,
        stages,
        ..Default::default()
    };
    let mobile = |mut s: Stage| {
        if let Stage::Export {
            sound, encode, hdr, ..
        } = &mut s
        {
            (sound.kbps, sound.channels) = (128, 2);
            encode.pix_fmt = "yuv420p".into();
            *hdr = "sdr".into();
        }
        s
    };
    vec![
        p("original-audio", "Sound", "Original audio extraction", "Copies the sound out of a video without encoding it again.", out(audio("original", 0, 0, 0))),
        p("dubbing-wav", "Sound", "Dubbing preparation WAV", "24-bit, 48 kHz WAV that starts and ends with the video, so it lines up in an audio editor.", vec![Stage::Sound { audio: audio("wav", 0, 48000, 24), timeline: true }]),
        p("wav-high", "Sound", "High quality WAV", "Uncompressed 24-bit WAV at the original sample rate.", out(audio("wav", 0, 0, 24))),
        p("mp3-high", "Sound", "High quality MP3", "MP3 at 320 kbps.", out(audio("mp3", 320, 0, 0))),
        p("speech", "Sound", "Speech enhancement", "Cuts rumble, lowers steady noise, evens out the voice and sets it to -16 LUFS. The picture of a video is copied.", own_kind(vec![
            step("lowcut", &[("hz", 80.into())]),
            step("hiss", &[("db", 10.into())]),
            step("band", &[("hz", 3000.into()), ("db", 2.5.into()), ("q", 1.0.into())]),
            step("compress", &[("threshold", (-22).into()), ("ratio", 2.5.into())]),
            step("loudness", &[("lufs", (-16).into())]),
        ])),
        p("podcast", "Sound", "Podcast loudness", "Measures the sound, then sets it to -16 LUFS with peaks under -1.5 dBTP. The picture of a video is copied.", own_kind(vec![step("loudness", &[("lufs", (-16).into()), ("peak", (-1.5).into())])])),
        p("mobile", "Video", "Video for mobile", "H.264 MP4 at up to 720p with stereo sound, a size most phones play smoothly.", vec![short(720), mobile(save_as("mp4", coded("h264", 50.0, 3), "m4a"))]),
        p("web", "Video", "Web-compatible MP4", "H.264 and AAC in an MP4 that begins playing before it's fully loaded.", vec![mobile(save_as("mp4", coded("h264", 60.0, 3), "m4a"))]),
        p("smaller", "Video", "Smaller video", "H.264 with stronger compression. Some detail is lost.", vec![save_as("mp4", coded("h264", 35.0, 2), "")]),
        p("archive", "Video", "High quality archive", "H.265 at high quality in an MKV that keeps every track it can. Slow.", vec![save_as("mkv", coded("hevc", 85.0, 2), "")]),
        p("vertical", "Video", "Vertical social video", "Fills a 1080 × 1920 frame, cutting off the sides of a wide picture.", vec![Stage::Resize { resize: Resize { kind: "box".into(), width: 1080, height: 1920, mode: "fill".into(), upscale: true, value: 0 } }, mobile(save_as("mp4", coded("h264", 60.0, 3), "m4a"))]),
        p("h264-720", "Video", "720p H.264", "H.264 MP4 at 720p. Smaller pictures aren't enlarged.", vec![short(720), save_as("mp4", coded("h264", 60.0, 3), "")]),
        p("h264-1080", "Video", "1080p H.264", "H.264 MP4 at 1080p. Smaller pictures aren't enlarged.", vec![short(1080), save_as("mp4", coded("h264", 60.0, 3), "")]),
        p("hevc", "Video", "H.265 efficient storage", "H.265 at good quality. Often clearly smaller than H.264, and needs a newer player.", vec![save_as("mkv", coded("hevc", 60.0, 3), "")]),
        p("size", "Video", "Custom target size", "Works out the bitrate for 25 MB. Change the size in the last step.", vec![save_as("mp4", Encode { mode: "size".into(), target: 25.0 * 1_048_576.0, ..coded("h264", 60.0, 3) }, "")]),
        p("gif", "Video", "Animated GIF", "480 pixels, 12 frames per second, repeating. Best for a few seconds.", vec![short(480), save_as("gif", Encode { fps: 12.0, ..coded("h264", 60.0, 3) }, "")]),
        p("flow-share", "Workflow", "Resize, compress and set loudness", "720p H.264 with the sound at -14 LUFS, in one export.", vec![short(720), Stage::Audio { steps: vec![step("loudness", &[("lufs", (-14).into())])] }, mobile(save_as("mp4", coded("h264", 45.0, 3), "m4a"))]),
        p("flow-subtitles", "Workflow", "Convert and add subtitles", "Makes an MP4 and adds the subtitle file with the same name as a track.", vec![Stage::Subtitles { mode: "embed".into(), style: Style::default() }, save_as("mp4", coded("h264", 60.0, 3), "")]),
        p("flow-malayalam", "Workflow", "Keep only Malayalam sound", "Copies the picture and the Malayalam tracks, and leaves out the other languages.", vec![Stage::Tracks { pick: "lang".into(), langs: vec!["mal".into()] }, save_as("same", Encode::default(), "")]),
        p("flow-bars", "Workflow", "Remove black bars", "Finds black bars, crops them away and saves H.264.", vec![Stage::Crop { bars: true, area: [0.0; 4] }, save_as("mp4", coded("h264", 65.0, 3), "")]),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn built_in_presets_are_valid() {
        let mut ids = BTreeSet::new();
        for p in builtin() {
            check(&p).unwrap_or_else(|e| panic!("{}: {}", p.name, e.message));
            assert!(ids.insert(p.id));
            // What is saved can be read again.
            let t = serde_json::to_string(&p.stages).unwrap();
            assert_eq!(serde_json::from_str::<Vec<Stage>>(&t).unwrap(), p.stages);
        }
    }
}
