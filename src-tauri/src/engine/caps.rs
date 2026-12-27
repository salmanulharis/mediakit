//! What the installed FFmpeg reports about itself: components, their options, and which of them can become
//! controls. One run of `-h full` answers nearly everything, so nothing is asked per component until its
//! details are opened. Being listed means "compiled in". Only a check run on this computer means "works".
use super::{discover, filters, Engine};
use crate::{
    domain::*,
    process::{capture, Cancel},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    fs,
    path::Path,
    sync::{Arc, Mutex},
    time::Duration,
};

const VERSION: u32 = 2;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Part {
    pub name: String,
    pub text: String,
    /// `video`, `audio`, `subtitle`, or a filter's inputs and outputs such as `V->V`.
    pub io: String,
    /// For formats: opens, saves, or is a device. For filters: can work during part of the video.
    pub read: bool,
    pub write: bool,
    pub device: bool,
    pub timeline: bool,
    /// How MediaKit uses it: `direct`, `controls`, `reference` or `unresolved`.
    pub status: String,
    /// Why it's only a reference.
    pub note: String,
    /// Settings that can become controls, and all that are reported.
    pub usable: usize,
    pub options: usize,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Counts {
    pub encoders: usize,
    pub decoders: usize,
    pub filters: usize,
    pub muxers: usize,
    pub demuxers: usize,
    /// Different FFmpeg filters behind MediaKit's own controls.
    pub direct: usize,
    /// Further filters whose settings can be turned into controls.
    pub controls: usize,
    pub reference: usize,
    pub unresolved: usize,
    pub encoders_direct: usize,
    /// Settings of those further filters that became controls, and the ones that didn't.
    pub settings_usable: usize,
    pub settings_other: usize,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Registry {
    pub version: u32,
    pub stamp: String,
    pub engine: String,
    pub license: String,
    pub build: Vec<String>,
    pub encoders: Vec<Part>,
    pub decoders: Vec<Part>,
    pub formats: Vec<Part>,
    pub filters: Vec<Part>,
    pub protocols: Vec<String>,
    pub hwaccels: Vec<String>,
    pub pix_fmts: Vec<String>,
    pub sample_fmts: Vec<String>,
    pub layouts: Vec<String>,
    pub counts: Counts,
    /// Lists that couldn't be read. The rest still works.
    pub missing: Vec<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Choice {
    pub name: String,
    pub text: String,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Opt {
    pub name: String,
    /// FFmpeg's own type name.
    pub kind: String,
    pub text: String,
    pub default: String,
    pub min: Option<f64>,
    pub max: Option<f64>,
    pub choices: Vec<Choice>,
    pub aliases: Vec<String>,
    /// It has a type MediaKit can check, so it can become a control.
    pub usable: bool,
    pub why: String,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Detail {
    pub kind: String,
    pub name: String,
    pub text: String,
    pub io: String,
    pub timeline: bool,
    pub facts: Vec<String>,
    pub options: Vec<Opt>,
}

/// Details read so far. Engines are compared and cloned without them.
#[derive(Default, Clone)]
pub struct Book {
    details: Arc<Mutex<HashMap<String, Arc<Detail>>>>,
    registry: Arc<Mutex<Option<Arc<Registry>>>>,
}
impl PartialEq for Book {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}
impl std::fmt::Debug for Book {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("Book")
    }
}

/// Runs a listing. A listing that fails or an option an older FFmpeg doesn't know gives nothing.
fn ask(e: &Engine, args: &[&str]) -> String {
    let mut a = vec!["-hide_banner"];
    a.extend(args);
    capture(
        &e.ffmpeg,
        &a,
        None,
        &Default::default(),
        Duration::from_secs(20),
        16 << 20,
    )
    .map(|(o, _)| String::from_utf8_lossy(&o).into_owned())
    .unwrap_or_default()
}
/// Rows under the dashed line of a listing: flags, name, rest.
fn rows(t: &str) -> impl Iterator<Item = (&str, &str, &str)> {
    let dashed = t.lines().any(|l| l.trim_start().starts_with("---"));
    t.lines()
        .skip_while(move |l| dashed && !l.trim_start().starts_with("---"))
        .skip(1)
        .filter_map(|l| {
            let l = l.trim_start();
            let (flags, rest) = l.split_once(' ')?;
            let rest = rest.trim_start();
            let (name, text) = rest.split_once(' ').unwrap_or((rest, ""));
            (!name.is_empty() && name != "=").then_some((flags, name, text.trim()))
        })
}
fn codecs(t: &str) -> Vec<Part> {
    rows(t)
        .filter(|r| r.0.len() >= 6)
        .map(|(f, name, text)| Part {
            name: name.into(),
            text: text.into(),
            io: match f.as_bytes()[0] {
                b'V' => "video",
                b'A' => "audio",
                b'S' => "subtitle",
                _ => "data",
            }
            .into(),
            ..Default::default()
        })
        .collect()
}
fn formats(t: &str) -> Vec<Part> {
    // The flag columns can be blank, so they are read by position.
    let mut on = false;
    let mut v = vec![];
    for l in t.lines() {
        if l.trim_start().starts_with("---") {
            on = true;
            continue;
        }
        if !on || l.len() < 6 || !l.is_char_boundary(4) {
            continue;
        }
        let (flags, rest) = l.split_at(4);
        let rest = rest.trim();
        let (name, text) = rest.split_once(' ').unwrap_or((rest, ""));
        if !name.is_empty() {
            v.push(Part {
                name: name.into(),
                text: text.trim().into(),
                read: flags.contains('D'),
                write: flags.contains('E'),
                device: flags.contains('d'),
                ..Default::default()
            });
        }
    }
    v
}
fn filter_list(t: &str) -> Vec<Part> {
    t.lines()
        .filter_map(|l| {
            let mut w = l.split_whitespace();
            let (flags, name, io) = (w.next()?, w.next()?, w.next()?);
            (io.contains("->")).then(|| Part {
                name: name.into(),
                io: io.into(),
                text: l
                    .split_once(io)
                    .map_or("", |x| x.1)
                    .trim()
                    .trim_end_matches('.')
                    .into(),
                timeline: flags.starts_with('T'),
                ..Default::default()
            })
        })
        .collect()
}

/* Options ----------------------------------------------------------------- */
fn limit(s: &str) -> Option<f64> {
    match s {
        "INT_MAX" | "UINT32_MAX" | "I64_MAX" | "FLT_MAX" | "DBL_MAX" | "INT_MIN" | "I64_MIN"
        | "-FLT_MAX" | "-DBL_MAX" | "FLT_MIN" | "DBL_MIN" => None,
        x => x.parse().ok(),
    }
}
/// Takes the last `(label ...)` off a description.
fn bracket(t: &mut String, label: &str) -> Option<String> {
    let i = t.rfind(&format!("({label}"))?;
    let end = t[i..].rfind(')')? + i;
    let v = t[i + label.len() + 1..end].trim().to_string();
    t.truncate(i);
    *t = t.trim_end().into();
    Some(v)
}
const TYPED: [&str; 14] = [
    "int",
    "int64",
    "uint64",
    "unsigned",
    "float",
    "double",
    "boolean",
    "flags",
    "duration",
    "rational",
    "color",
    "image_size",
    "video_rate",
    "pix_fmt",
];
/// Reads one block of options. Lines that don't look like options are ignored, so changed output costs
/// controls rather than correctness.
fn options(lines: &[&str]) -> Vec<Opt> {
    let mut v: Vec<Opt> = vec![];
    for l in lines {
        let deep = l.len() - l.trim_start().len();
        let t = l.trim();
        if t.is_empty() {
            continue;
        }
        let (first, rest) = t.split_once(char::is_whitespace).unwrap_or((t, ""));
        let rest = rest.trim_start();
        if let Some((kind, after)) = rest
            .strip_prefix('<')
            .and_then(|r| r.split_once('>'))
            .filter(|_| deep < 5)
        {
            let after = after.trim_start();
            let (flags, text) = after.split_once(' ').unwrap_or((after, ""));
            if !flags.contains('.') {
                continue;
            }
            let mut text = text.trim().to_string();
            let default = bracket(&mut text, "default").unwrap_or_default();
            let range = bracket(&mut text, "from").unwrap_or_default();
            let (min, max) = range
                .split_once(" to ")
                .map_or((None, None), |(a, b)| (limit(a), limit(b)));
            let kind = match kind {
                "sample_fmt" | "channel_layout" => kind,
                k if TYPED.contains(&k) => k,
                k => k,
            };
            let (usable, why) = match kind {
                "string" => (
                    false,
                    "Free text can hold expressions or file names, which can't be checked.",
                ),
                "binary" | "dictionary" => (false, "Raw data can't be checked."),
                "sample_fmt" | "channel_layout" => (true, ""),
                k if TYPED.contains(&k) => (true, ""),
                _ => (false, "MediaKit doesn't know this kind of value."),
            };
            v.push(Opt {
                name: first.trim_start_matches('-').into(),
                kind: kind.into(),
                text,
                default: default.trim_matches('"').into(),
                min,
                max,
                usable,
                why: why.into(),
                ..Default::default()
            });
        } else if deep >= 5 {
            let Some(o) = v.last_mut() else { continue };
            // Skips the number and the flags to reach the description.
            let text = rest
                .split_whitespace()
                .skip_while(|w| !(w.contains("..") && w.len() >= 9))
                .skip(1)
                .collect::<Vec<_>>()
                .join(" ");
            o.choices.push(Choice {
                name: first.into(),
                text,
            });
        }
    }
    // The short and long names of one setting are listed one after another.
    let mut out: Vec<Opt> = vec![];
    for o in v {
        match out.last_mut() {
            Some(p)
                if p.kind == o.kind
                    && !p.text.is_empty()
                    && p.text == o.text
                    && p.default == o.default
                    && p.choices == o.choices =>
            {
                if o.name.len() > p.name.len() {
                    let old = std::mem::replace(&mut p.name, o.name);
                    p.aliases.push(old);
                } else {
                    p.aliases.push(o.name);
                }
            }
            _ => out.push(o),
        }
    }
    for o in &mut out {
        if o.kind == "flags" && o.choices.is_empty() {
            (o.usable, o.why) = (false, "Its values aren't listed.".into());
        }
    }
    out
}
/// Every option block of `-h full`, by the name in its heading.
fn blocks(full: &str) -> BTreeMap<String, Vec<Opt>> {
    let mut m = BTreeMap::new();
    let (mut name, mut lines) = (None::<String>, vec![]);
    for l in full.lines() {
        if let Some(n) = l.strip_suffix("AVOptions:") {
            if let Some(n) = name.take() {
                m.entry(n).or_insert_with(|| options(&lines));
            }
            lines.clear();
            name = Some(n.trim().to_string());
        } else if name.is_some() {
            lines.push(l);
        }
    }
    if let Some(n) = name {
        m.entry(n).or_insert_with(|| options(&lines));
    }
    m
}
/// One heading can cover several filters, such as `(a)fade` or `bass/lowshelf`.
fn covers(heading: &str, name: &str) -> bool {
    heading.split('/').any(|h| {
        h == name
            || h.split_once('(').is_some_and(|(a, r)| {
                r.split_once(')')
                    .is_some_and(|(x, b)| format!("{a}{b}") == name || format!("{a}{x}{b}") == name)
            })
    })
}

/* Reading ----------------------------------------------------------------- */
pub fn registry(e: &Engine, cache: &Path) -> Res<Arc<Registry>> {
    let mut g = e.book.registry.lock().unwrap_or_else(|x| x.into_inner());
    if let Some(r) = &*g {
        return Ok(r.clone());
    }
    if let Some(r) = fs::read(cache)
        .ok()
        .and_then(|b| serde_json::from_slice::<Registry>(&b).ok())
        .filter(|r| r.version == VERSION && r.stamp == e.stamp)
    {
        let r = Arc::new(r);
        *g = Some(r.clone());
        return Ok(r);
    }
    let r = Arc::new(read(e)?);
    if r.missing.is_empty() {
        let tmp = cache.with_extension("json.tmp");
        let _ = fs::write(&tmp, serde_json::to_vec(&*r).unwrap_or_default())
            .and_then(|_| fs::rename(&tmp, cache));
    }
    *g = Some(r.clone());
    Ok(r)
}
fn read(e: &Engine) -> Res<Registry> {
    let mut r = Registry {
        version: VERSION,
        stamp: e.stamp.clone(),
        engine: e.version.clone(),
        license: e.license.clone(),
        ..Default::default()
    };
    let conf = ask(e, &["-buildconf"]);
    r.build = conf
        .split_whitespace()
        .filter(|w| w.starts_with("--"))
        // Build machines put folder names here, which say nothing about the engine.
        .filter(|w| !w.contains('=') || w.starts_with("--enable") || w.starts_with("--disable"))
        .map(String::from)
        .collect();
    r.encoders = codecs(&ask(e, &["-encoders"]));
    r.decoders = codecs(&ask(e, &["-decoders"]));
    r.formats = formats(&ask(e, &["-formats"]));
    r.filters = filter_list(&ask(e, &["-filters"]));
    let mut both = BTreeSet::new();
    for l in ask(e, &["-protocols"])
        .lines()
        .filter(|l| l.starts_with(' '))
    {
        both.insert(l.trim().to_string());
    }
    r.protocols = both.into_iter().collect();
    r.hwaccels = ask(e, &["-hwaccels"])
        .lines()
        .skip(1)
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();
    r.pix_fmts = rows(&ask(e, &["-pix_fmts"]))
        .filter(|r| r.0.len() == 5 && !r.0.contains('H'))
        .map(|r| r.1.to_string())
        .collect();
    r.sample_fmts = ask(e, &["-sample_fmts"])
        .lines()
        .skip(1)
        .filter_map(|l| l.split_whitespace().next().map(String::from))
        .collect();
    r.layouts = ask(e, &["-layouts"])
        .lines()
        .skip_while(|l| !l.starts_with("Standard"))
        .skip(2)
        .filter_map(|l| l.split_whitespace().next().map(String::from))
        .collect();
    let full = blocks(&ask(e, &["-h", "full"]));
    for (list, name) in [
        (r.encoders.len(), "encoders"),
        (r.decoders.len(), "decoders"),
        (r.formats.len(), "formats"),
        (r.filters.len(), "filters"),
        (r.pix_fmts.len(), "pixel formats"),
        (r.sample_fmts.len(), "sample formats"),
        (r.layouts.len(), "channel layouts"),
        (full.len(), "options"),
    ] {
        if list == 0 {
            r.missing.push(name.into());
        }
    }
    if r.filters.is_empty() && r.encoders.is_empty() {
        return Err(AppError::new(
            "This FFmpeg didn't answer when it was asked what it can do.",
        ));
    }
    let direct = filters::used();
    let c = &mut r.counts;
    for f in &mut r.filters {
        let found = full
            .get(&f.name)
            .or_else(|| full.iter().find(|(h, _)| covers(h, &f.name)).map(|x| x.1));
        if let Some(o) = found {
            (f.options, f.usable) = (o.len(), o.iter().filter(|o| o.usable).count());
        }
        let why = barred(&f.name, &f.io);
        (f.status, f.note) = if direct.contains(f.name.as_str()) {
            c.direct += 1;
            ("direct".into(), String::new())
        } else if let Some(w) = why {
            c.reference += 1;
            ("reference".into(), w.into())
        } else if found.is_none() {
            c.unresolved += 1;
            (
                "unresolved".into(),
                "FFmpeg lists no settings for it.".into(),
            )
        } else if f.usable == 0 {
            c.reference += 1;
            (
                "reference".into(),
                "None of its settings can be checked.".into(),
            )
        } else {
            c.controls += 1;
            c.settings_usable += f.usable;
            c.settings_other += f.options - f.usable;
            ("controls".into(), String::new())
        };
    }
    let known: BTreeSet<&str> = filters::ENCODERS.iter().copied().collect();
    for x in &mut r.encoders {
        x.status = if known.contains(x.name.as_str()) {
            c.encoders_direct += 1;
            "direct"
        } else {
            "reference"
        }
        .into();
    }
    c.encoders = r.encoders.len();
    c.decoders = r.decoders.len();
    c.filters = r.filters.len();
    c.muxers = r.formats.iter().filter(|f| f.write && !f.device).count();
    c.demuxers = r.formats.iter().filter(|f| f.read && !f.device).count();
    Ok(r)
}
/// Filters that must not be built from metadata, and why.
pub fn barred(name: &str, io: &str) -> Option<&'static str> {
    if io != "V->V" && io != "A->A" {
        return Some(if io.starts_with('|') || io.ends_with('|') {
            "It creates or ends a stream instead of changing one."
        } else {
            "It needs several inputs or outputs."
        });
    }
    const HARDWARE: [&str; 14] = [
        "_cuda",
        "_vulkan",
        "_opencl",
        "_qsv",
        "_vaapi",
        "_npp",
        "_amf",
        "_d3d11",
        "_d3d12",
        "_vt",
        "_videotoolbox",
        "_rkrga",
        "_mediacodec",
        "hwupload",
    ];
    if HARDWARE.iter().any(|h| name.contains(h)) || name.starts_with("hw") {
        return Some("It works on pictures in graphics memory, which MediaKit doesn't use.");
    }
    const FILES: [&str; 33] = [
        "ass",
        "subtitles",
        "drawtext",
        "lut3d",
        "lut1d",
        "sendcmd",
        "asendcmd",
        "zmq",
        "azmq",
        "metadata",
        "ametadata",
        "signature",
        "vidstabdetect",
        "vidstabtransform",
        "ladspa",
        "lv2",
        "frei0r",
        "ocr",
        "arnndn",
        "sofalizer",
        "dnn_detect",
        "dnn_classify",
        "dnn_processing",
        "derain",
        "sr",
        "removelogo",
        "find_rect",
        "cover_rect",
        "iccgen",
        "libplacebo",
        "aiir",
        "drawvg",
        "whisper",
    ];
    if FILES.contains(&name) {
        return Some("It reads or writes files, or runs code, by itself.");
    }
    const TIMING: [&str; 47] = [
        "trim",
        "atrim",
        "setpts",
        "asetpts",
        "settb",
        "asettb",
        "loop",
        "aloop",
        "tpad",
        "apad",
        "adelay",
        "select",
        "aselect",
        "fps",
        "framestep",
        "decimate",
        "mpdecimate",
        "dejudder",
        "reverse",
        "areverse",
        "atempo",
        "rubberband",
        "asetrate",
        "asetnsamples",
        "silenceremove",
        "minterpolate",
        "framerate",
        "telecine",
        "detelecine",
        "pullup",
        "fieldmatch",
        "separatefields",
        "weave",
        "doubleweave",
        "interlace",
        "tinterlace",
        "w3fdif",
        "freezeframes",
        "shuffleframes",
        "random",
        "photosensitivity",
        "realtime",
        "arealtime",
        "cue",
        "acue",
        "segment",
        "tile",
    ];
    if TIMING.contains(&name) {
        return Some("It changes the length, the timing or the number of frames.");
    }
    const SIZE: [&str; 26] = [
        "scale",
        "zscale",
        "scale2ref",
        "crop",
        "pad",
        "transpose",
        "rotate",
        "zoompan",
        "hqx",
        "xbr",
        "super2xsai",
        "epx",
        "il",
        "field",
        "fillborders",
        "setsar",
        "setdar",
        "untile",
        "framepack",
        "stereo3d",
        "v360",
        "aspect",
        "alphaextract",
        "extractplanes",
        "swaprect",
        "aresample",
    ];
    if SIZE.contains(&name) {
        return Some("It changes the size or layout. Use the editor's own tools for that.");
    }
    if name.contains("detect")
        || [
            "showinfo",
            "ashowinfo",
            "null",
            "anull",
            "bench",
            "abench",
            "perms",
            "aperms",
            "latency",
            "alatency",
            "graphmonitor",
            "agraphmonitor",
            "vfrdet",
            "idet",
            "astats",
            "psnr",
            "ssim",
            "ebur128",
            "replaygain",
            "volumedetect",
            "signalstats",
            "drmeter",
            "siti",
            "blurdetect",
            "copy",
            "acopy",
            "fifo",
            "afifo",
            "sidedata",
            "asidedata",
            "format",
            "noformat",
            "aformat",
            "setfield",
            "setrange",
            "setparams",
            "colordetect",
            "entropy",
            "bitplanenoise",
            "readeia608",
            "readvitc",
            "cas_",
            "buffersink",
            "repeatfields",
            "ccrepack",
            "qrencode",
        ]
        .contains(&name)
    {
        return Some("It measures or passes on, and doesn't change what you see or hear.");
    }
    None
}

/// Everything FFmpeg says about one component. Asked once per component, when it's first needed.
pub fn detail(e: &Engine, kind: &str, name: &str) -> Res<Arc<Detail>> {
    let ok = !name.is_empty()
        && name.len() < 60
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_-.".contains(c));
    if !ok || !["filter", "encoder", "decoder", "muxer", "demuxer"].contains(&kind) {
        return Err(AppError::new("This component doesn't exist."));
    }
    let key = format!("{kind}={name}");
    if let Some(d) = e
        .book
        .details
        .lock()
        .unwrap_or_else(|x| x.into_inner())
        .get(&key)
    {
        return Ok(d.clone());
    }
    let t = ask(e, &["-h", &key]);
    let mut d = Detail {
        kind: kind.into(),
        name: name.into(),
        ..Default::default()
    };
    let (mut lines, mut on) = (vec![], false);
    let mut io = [vec![], vec![]];
    let mut side = 0;
    for l in t.lines() {
        if l.contains("AVOptions:") {
            on = true;
        } else if l.starts_with("Exiting with") {
        } else if l.contains("support for timeline") {
            (d.timeline, on) = (true, false);
        } else if on {
            lines.push(l);
        } else if let Some(x) = l.trim().strip_prefix('#') {
            let v = if x.contains("(video)") {
                'V'
            } else if x.contains("(audio)") {
                'A'
            } else {
                'N'
            };
            io[side].push(v);
        } else if l.trim() == "Outputs:" {
            side = 1;
        } else if kind == "filter" && l.starts_with("  ") && !l.starts_with("   ") {
            d.text = l.trim().trim_end_matches('.').into();
        } else if kind != "filter" && l.starts_with("    ") {
            d.facts.push(l.trim().into());
        } else if kind != "filter" && l.contains('[') {
            d.text = l
                .split_once('[')
                .map_or("", |x| x.1)
                .trim_end_matches([']', ':'])
                .into();
        }
    }
    if t.lines().next().is_none_or(|l| l.starts_with("Unknown")) {
        return Err(AppError::new(format!(
            "The installed FFmpeg doesn't have {name}."
        )));
    }
    if kind == "filter" {
        d.io = format!(
            "{}->{}",
            io[0].iter().collect::<String>(),
            io[1].iter().collect::<String>()
        );
    }
    d.options = options(&lines);
    let d = Arc::new(d);
    let mut g = e.book.details.lock().unwrap_or_else(|x| x.into_inner());
    if g.len() > 300 {
        g.clear();
    }
    g.insert(key, d.clone());
    Ok(d)
}

/* Checking values --------------------------------------------------------- */
pub fn number(v: &Value) -> Option<f64> {
    v.as_f64()
        .or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
        .filter(|x| x.is_finite())
}
pub fn colour(v: &Value) -> Option<String> {
    let h = v.as_str()?.strip_prefix('#')?;
    (h.len() == 6 && h.chars().all(|c| c.is_ascii_hexdigit())).then(|| format!("0x{h}"))
}
fn plain(x: f64) -> String {
    let s = format!("{x:.6}");
    s.trim_end_matches('0').trim_end_matches('.').into()
}
/// Turns a value into FFmpeg's notation, or says why it can't be used. Nothing from outside is passed on
/// as text unless it matches a name FFmpeg itself listed.
pub fn value(e: &Engine, o: &Opt, v: &Value) -> Res<String> {
    let bad = |why: String| Err(AppError::new(format!("{}: {why}", o.name)));
    if !o.usable {
        return bad(o.why.clone());
    }
    let listed = |x: &str| o.choices.iter().any(|c| c.name == x);
    let words = |ask: &[&str], skip: usize| -> Vec<String> {
        // Only reached for formats and layouts, which change rarely enough to ask again.
        ask_list(e, ask, skip)
    };
    match o.kind.as_str() {
        "boolean" => match (v.as_bool(), v.as_str()) {
            (Some(b), _) => Ok(if b { "1" } else { "0" }.into()),
            (_, Some("auto")) => Ok("auto".into()),
            _ => bad("choose on or off.".into()),
        },
        "int" | "int64" | "uint64" | "unsigned" | "float" | "double" => {
            if let Some(s) = v.as_str().filter(|s| listed(s)) {
                return Ok(s.into());
            }
            let Some(n) = number(v) else {
                return bad("enter a number.".into());
            };
            let whole = !["float", "double"].contains(&o.kind.as_str());
            if whole && n.fract() != 0.0 {
                return bad("enter a whole number.".into());
            }
            let edge = if whole { 9.0e15 } else { 1.0e30 };
            let (a, b) = (o.min.unwrap_or(-edge), o.max.unwrap_or(edge));
            if n < a || n > b {
                return bad(match (o.min, o.max) {
                    (Some(a), Some(b)) => {
                        format!("enter a value from {} to {}.", plain(a), plain(b))
                    }
                    (Some(a), _) => format!("enter {} or more.", plain(a)),
                    (_, Some(b)) => format!("enter {} or less.", plain(b)),
                    _ => "this number is too large.".into(),
                });
            }
            Ok(plain(n))
        }
        "flags" => {
            let l: Vec<&str> = match v {
                Value::Array(a) => a.iter().filter_map(Value::as_str).collect(),
                Value::String(s) => s.split('+').filter(|s| !s.is_empty()).collect(),
                _ => vec![],
            };
            if l.is_empty() || !l.iter().all(|x| listed(x)) {
                return bad("choose from the listed values.".into());
            }
            Ok(l.join("+"))
        }
        "duration" => match number(v).filter(|n| (0.0..=1e6).contains(n)) {
            Some(n) => Ok(plain(n)),
            None => bad("enter a time in seconds.".into()),
        },
        "color" => colour(v).map_or_else(|| bad("choose a colour.".into()), Ok),
        "image_size" => {
            let s = v.as_str().unwrap_or("");
            match s
                .split_once('x')
                .and_then(|(a, b)| Some((a.parse::<u32>().ok()?, b.parse::<u32>().ok()?)))
                .filter(|(a, b)| (1..=16384).contains(a) && (1..=16384).contains(b))
            {
                Some((a, b)) => Ok(format!("{a}x{b}")),
                None => bad("enter a size such as 1280x720.".into()),
            }
        }
        "video_rate" | "rational" => {
            let s = match v {
                Value::Number(n) => n.to_string(),
                v => v.as_str().unwrap_or("").to_string(),
            };
            let ok = match s.split_once(['/', ':']) {
                Some((a, b)) => a.parse::<u32>().is_ok() && b.parse::<u32>().is_ok_and(|b| b > 0),
                None => s.parse::<f64>().is_ok_and(|x| (0.0..=1e5).contains(&x)),
            };
            if ok {
                // A colon would end the option.
                Ok(s.replace(':', "/"))
            } else {
                bad("enter a number or a fraction such as 16/9.".into())
            }
        }
        k => {
            let list = match k {
                "pix_fmt" => words(&["-pix_fmts"], 1),
                "sample_fmt" => words(&["-sample_fmts"], 0),
                _ => words(&["-layouts"], 0),
            };
            match v.as_str() {
                Some(s) if list.iter().any(|x| x == s) => Ok(s.into()),
                _ => bad("choose from the listed values.".into()),
            }
        }
    }
}
fn ask_list(e: &Engine, args: &[&str], column: usize) -> Vec<String> {
    if let Some(r) = &*e.book.registry.lock().unwrap_or_else(|x| x.into_inner()) {
        return match args[0] {
            "-pix_fmts" => r.pix_fmts.clone(),
            "-sample_fmts" => r.sample_fmts.clone(),
            _ => r.layouts.clone(),
        };
    }
    ask(e, args)
        .lines()
        .filter_map(|l| l.split_whitespace().nth(column).map(String::from))
        .collect()
}
/// Checks the settings of a filter built from metadata and writes it out.
pub fn raw(e: &Engine, name: &str, values: &BTreeMap<String, Value>) -> Res<(Arc<Detail>, String)> {
    let d = detail(e, "filter", name)?;
    if let Some(why) = barred(name, &d.io) {
        return Err(AppError::new(format!("{name} can't be used here. {why}")));
    }
    let mut a = vec![];
    for (k, v) in values.iter().filter(|(_, v)| !v.is_null()) {
        let o = d
            .options
            .iter()
            .find(|o| o.name == *k)
            .ok_or_else(|| AppError::new(format!("{name} has no setting called {k}.")))?;
        a.push(format!("{k}={}", value(e, o, v)?));
    }
    Ok((
        d,
        if a.is_empty() {
            name.into()
        } else {
            format!("{name}={}", a.join(":"))
        },
    ))
}

/// Options MediaKit sets itself. Allowing them here would fight with quality, size and stream choices.
const OWNED: [&str; 19] = [
    "crf",
    "qp",
    "cq",
    "b",
    "profile",
    "level",
    "tier",
    "preset",
    "passlogfile",
    "stats",
    "rc",
    "quality",
    "usage",
    "global_quality",
    "crf_max",
    "pass",
    "x264-params",
    "x265-params",
    "svtav1-params",
];
/// General settings most video encoders understand, which FFmpeg lists apart from the encoder's own.
pub fn general() -> Vec<Opt> {
    let o = |name: &str, text: &str, min: f64, max: f64| Opt {
        name: name.into(),
        kind: "int".into(),
        text: text.into(),
        min: Some(min),
        max: Some(max),
        usable: true,
        ..Default::default()
    };
    vec![
        o(
            "g",
            "Most frames between keyframes. Fewer makes seeking quicker and the file larger",
            1.0,
            1000.0,
        ),
        o("bf", "Most B-frames in a row", 0.0, 16.0),
        o(
            "refs",
            "Reference frames. More can save space, and some players allow only a few",
            1.0,
            16.0,
        ),
    ]
}
/// The settings of an encoder that can be changed by hand.
pub fn tunable(e: &Engine, encoder: &str) -> Res<Vec<Opt>> {
    let d = detail(e, "encoder", encoder)?;
    let mut v = general();
    v.extend(d.options.iter().cloned().map(|mut o| {
        if OWNED.contains(&o.name.as_str()) {
            (o.usable, o.why) = (
                false,
                "MediaKit sets this from the quality settings.".into(),
            );
        }
        if o.name == "tune" && ["libx264", "libx265"].contains(&encoder) {
            // The names are fixed by the encoder, but FFmpeg reports this as free text.
            let l: &[&str] = if encoder == "libx264" {
                &[
                    "film",
                    "animation",
                    "grain",
                    "stillimage",
                    "fastdecode",
                    "zerolatency",
                ]
            } else {
                &["grain", "animation", "fastdecode", "zerolatency"]
            };
            o.kind = "int".into();
            (o.usable, o.why, o.min, o.max) = (true, String::new(), Some(1.0), Some(0.0));
            o.choices = l
                .iter()
                .map(|n| Choice {
                    name: n.to_string(),
                    text: String::new(),
                })
                .collect();
        }
        o
    }));
    Ok(v)
}
/// Arguments for hand-made encoder settings.
pub fn extra(e: &Engine, encoder: &str, list: &[Setting]) -> Res<Vec<String>> {
    if list.is_empty() {
        return Ok(vec![]);
    }
    if list.len() > 40 {
        return Err(AppError::new("Use at most 40 encoder settings."));
    }
    let all = tunable(e, encoder)?;
    let (mut a, mut seen) = (vec![], BTreeSet::new());
    for s in list {
        let o = all.iter().find(|o| o.name == s.name).ok_or_else(|| {
            AppError::new(format!(
                "{encoder} has no setting called {}. Remove it, or choose another encoder.",
                s.name
            ))
        })?;
        if !seen.insert(&s.name) {
            return Err(AppError::new(format!("{} is set twice.", s.name)));
        }
        a.extend([format!("-{}:v:0", s.name), value(e, o, &s.value)?]);
    }
    Ok(a)
}

/// Runs a component on a moment of generated media. This is the only thing that proves it works here.
pub fn check(e: &Engine, kind: &str, name: &str, cancel: &Arc<Cancel>) -> Res<()> {
    let d = detail(e, kind, name)?;
    let mut a: Vec<String> = ["-v", "error", "-nostdin", "-f", "lavfi", "-i"]
        .map(String::from)
        .into();
    let (video, sound) = (
        "testsrc2=s=320x240:r=25:d=0.4,format=yuv420p",
        "sine=440:r=48000:d=0.4,aformat=channel_layouts=stereo",
    );
    match kind {
        "filter" => {
            if d.io != "V->V" && d.io != "A->A" {
                return Err(AppError::new(
                    "Only filters with one input and one output can be checked.",
                ));
            }
            if barred(name, &d.io).is_some_and(|w| w.contains("files") || w.contains("graphics")) {
                return Err(AppError::new(
                    "This filter needs files or graphics memory, so it can't be checked by itself.",
                ));
            }
            let v = d.io.starts_with('V');
            a.push(if v { video } else { sound }.into());
            a.extend([if v { "-vf" } else { "-af" }.into(), name.into()]);
        }
        "encoder" => {
            let r = ask(e, &["-encoders"]);
            let audio = codecs(&r)
                .iter()
                .find(|c| c.name == name)
                .map(|c| c.io.clone());
            match audio.as_deref() {
                Some("video") => {
                    a.push(video.into());
                    a.extend(["-c:v".into(), name.into(), "-strict".into(), "-2".into()]);
                }
                Some("audio") => {
                    a.push(sound.into());
                    a.extend(["-c:a".into(), name.into(), "-strict".into(), "-2".into()]);
                }
                _ => {
                    return Err(AppError::new(
                        "Only picture and sound encoders can be checked.",
                    ))
                }
            }
        }
        _ => return Err(AppError::new("Only filters and encoders can be checked.")),
    }
    a.extend(["-f", "null", "-"].map(String::from));
    let (_, f) = discover::quick(&e.ffmpeg, &a, cancel, 20, 1 << 16)?;
    if f.ok {
        Ok(())
    } else {
        Err(AppError::with(
            "It didn't work here with its default settings.",
            f.stderr,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_options_and_ignores_the_unknown() {
        let t = "   contrast          <string>     ..FV.....T. set it (default \"1.0\")\n   radius            <int>        ..FV.....T. set radius (from 0 to INT_MAX) (default 2)\n   r                 <int>        ..FV.....T. set radius (from 0 to INT_MAX) (default 2)\n   mode              <int>        ..FV....... pick (from 0 to 1) (default a)\n     a               0            ..FV....... first one\n     b               1            ..FV.......\nsomething new and strange\n   odd               <matrix>     ..FV....... new kind\n";
        let o = options(&t.lines().collect::<Vec<_>>());
        assert_eq!(o.len(), 4, "{o:?}");
        assert!(!o[0].usable && o[1].usable && !o[3].usable);
        assert_eq!(
            (o[1].name.as_str(), &o[1].aliases[..]),
            ("radius", &["r".to_string()][..])
        );
        assert_eq!((o[1].min, o[1].max), (Some(0.0), None));
        assert_eq!(o[2].choices.len(), 2);
        assert_eq!(o[2].choices[0].text, "first one");
        assert!(
            covers("(a)fade", "afade") && covers("(a)fade", "fade") && !covers("(a)fade", "xfade")
        );
    }
}
