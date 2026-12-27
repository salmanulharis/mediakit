//! Finds a matching FFmpeg and FFprobe pair and records what it can do.
use crate::{
    domain::{AppError, Res},
    process::{capture, Cancel},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    env, fs,
    path::{Path, PathBuf},
    sync::OnceLock,
    time::Duration,
};

/// Who put the engine on this computer.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    /// Installed by MediaKit, and the only kind it may change or remove.
    Managed,
    /// Installed by the user and found in a usual place.
    Found,
    /// A file the user pointed at.
    Chosen,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Engine {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
    pub version: String,
    pub license: String,
    pub source: Source,
    /// Audio format ids this build can write.
    pub formats: Vec<String>,
    pub encoders: BTreeSet<String>,
    /// Every filter this build has.
    pub filters: BTreeSet<String>,
    #[serde(skip)]
    pub hardware: OnceLock<Vec<super::hw::Hardware>>,
    #[serde(skip)]
    pub(super) book: super::caps::Book,
    pub(super) stamp: String,
}

pub(super) const FF: &str = if cfg!(windows) {
    "ffmpeg.exe"
} else {
    "ffmpeg"
};
pub(super) const FP: &str = if cfg!(windows) {
    "ffprobe.exe"
} else {
    "ffprobe"
};
/// Format id and the encoder it needs.
pub const FORMATS: [(&str, &str); 7] = [
    ("mp3", "libmp3lame"),
    ("m4a", "aac"),
    ("opus", "libopus"),
    ("ogg", "libvorbis"),
    ("flac", "flac"),
    ("alac", "alac"),
    ("wav", "pcm_s16le"),
];

fn text(exe: &Path, args: &[&str]) -> Res<String> {
    let fail = |d: String| {
        AppError::with(format!("{} couldn't be started.", exe.display()), d).code("invalid")
    };
    let (out, f) = capture(
        exe,
        args,
        None,
        &Default::default(),
        Duration::from_secs(20),
        4 << 20,
    )
    .map_err(|e| fail(e.to_string()))?;
    if f.ok {
        Ok(String::from_utf8_lossy(&out).into_owned())
    } else {
        Err(fail(f.stderr))
    }
}

fn stamp(a: &Path, b: &Path) -> Option<String> {
    let one = |p: &Path| {
        fs::metadata(p)
            .ok()
            .map(|m| format!("{}:{}:{:?}", p.display(), m.len(), m.modified().ok()))
    };
    // The number at the end goes up when this file starts to record something new.
    Some(format!("{}|{}|6", one(a)?, one(b)?))
}

/// What MediaKit can't do without.
const NEEDED: ([&str; 4], [&str; 8]) = (
    ["aac", "pcm_s16le", "mjpeg", "png"],
    [
        "scale",
        "format",
        "overlay",
        "concat",
        "aresample",
        "amix",
        "volume",
        "loudnorm",
    ],
);
/// A short piece of real work. It also needs an option that FFmpeg has had since version 5.1, the
/// oldest one that can work here.
const TRIAL: [&str; 23] = [
    "-hide_banner",
    "-v",
    "error",
    "-nostdin",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=64x64:d=0.2",
    "-f",
    "lavfi",
    "-i",
    "sine=d=0.2",
    "-fps_mode",
    "cfr",
    "-vf",
    "scale=32:32",
    "-c:v",
    "mjpeg",
    "-c:a",
    "aac",
    "-f",
    "null",
    "-",
];

pub(super) fn check(ffmpeg: &Path, ffprobe: &Path, source: Source) -> Res<Engine> {
    for p in [ffmpeg, ffprobe] {
        if !p.is_file() {
            return Err(AppError::new(format!("{} was not found.", p.display())).code("missing"));
        }
    }
    let (a, b) = (text(ffmpeg, &["-version"])?, text(ffprobe, &["-version"])?);
    let version = |t: &str, name: &str| {
        t.lines()
            .next()
            .and_then(|l| l.strip_prefix(&format!("{name} version ")))
            .and_then(|l| l.split(' ').next())
            .map(str::to_string)
    };
    let config = |t: &str| {
        t.lines()
            .find(|l| l.trim_start().starts_with("configuration:"))
            .unwrap_or("")
            .trim()
            .to_string()
    };
    let v = version(&a, "ffmpeg").ok_or_else(|| {
        AppError::new(format!("{} isn't FFmpeg.", ffmpeg.display())).code("invalid")
    })?;
    let w = version(&b, "ffprobe").ok_or_else(|| {
        AppError::new(format!("{} isn't FFprobe.", ffprobe.display())).code("invalid")
    })?;
    if v != w || config(&a) != config(&b) {
        return Err(AppError::with(
            "FFmpeg and FFprobe are from different builds. Choose a matching pair.",
            format!("FFmpeg {v}, FFprobe {w}"),
        )
        .code("invalid"));
    }
    let encoders: BTreeSet<String> = text(ffmpeg, &["-hide_banner", "-encoders"])?
        .lines()
        .skip_while(|l| !l.contains("------"))
        .skip(1)
        .filter_map(|l| l.split_whitespace().nth(1).map(str::to_string))
        .collect();
    let filters: BTreeSet<String> = text(ffmpeg, &["-hide_banner", "-filters"])?
        .lines()
        .filter(|l| l.contains("->"))
        .filter_map(|l| l.split_whitespace().nth(1))
        .map(str::to_string)
        .collect();
    let old = |d: String| {
        AppError::with(
            format!("FFmpeg {v} can't do everything MediaKit needs. Use version 5.1 or newer, in a usual build."),
            d,
        )
        .code("incompatible")
    };
    let absent: Vec<&str> = NEEDED
        .0
        .into_iter()
        .filter(|x| !encoders.contains(*x))
        .chain(NEEDED.1.into_iter().filter(|x| !filters.contains(*x)))
        .collect();
    if !absent.is_empty() {
        return Err(old(format!("Missing: {}.", absent.join(", "))));
    }
    text(ffmpeg, &TRIAL).map_err(|e| old(e.detail.unwrap_or_default()))?;
    let c = config(&a);
    let license = match (
        c.contains("--enable-nonfree"),
        c.contains("--enable-gpl"),
        c.contains("--enable-version3"),
    ) {
        (true, ..) => "Nonfree build, not redistributable",
        (_, true, true) => "GPL version 3 or later",
        (_, true, _) => "GPL version 2 or later",
        (_, _, true) => "LGPL version 3 or later",
        _ => "LGPL version 2.1 or later",
    };
    Ok(Engine {
        ffmpeg: ffmpeg.into(),
        ffprobe: ffprobe.into(),
        version: v,
        license: license.into(),
        source,
        formats: FORMATS
            .iter()
            .filter(|(_, e)| encoders.contains(*e))
            .map(|(f, _)| f.to_string())
            .collect(),
        encoders,
        filters,
        hardware: OnceLock::new(),
        book: Default::default(),
        stamp: stamp(ffmpeg, ffprobe).unwrap_or_default(),
    })
}

/// Folders that may hold the pair, best first. Only known install locations are searched.
fn folders() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Some(d) = env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
    {
        v.push(d.join("ffmpeg"));
        v.push(d.join(r"ffmpeg\bin"));
    }
    v.extend(env::var_os("PATH").iter().flat_map(env::split_paths));
    let var = |k: &str| env::var_os(k).map(PathBuf::from);
    if let Some(l) = var("LOCALAPPDATA") {
        v.push(l.join(r"Microsoft\WinGet\Links"));
        // WinGet folders contain the version, so look one level down instead of hardcoding it.
        for pkg in fs::read_dir(l.join(r"Microsoft\WinGet\Packages"))
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().contains("FFmpeg"))
        {
            let mut builds: Vec<_> = fs::read_dir(pkg.path())
                .into_iter()
                .flatten()
                .flatten()
                .map(|e| e.path().join("bin"))
                .collect();
            builds.sort();
            v.extend(builds.into_iter().rev());
        }
    }
    v.extend(
        ["ProgramFiles", "ProgramFiles(x86)"]
            .iter()
            .filter_map(|k| var(k))
            .map(|p| p.join(r"ffmpeg\bin")),
    );
    v.extend(var("USERPROFILE").map(|p| p.join(r"scoop\shims")));
    v.extend(var("ProgramData").map(|p| p.join(r"chocolatey\bin")));
    v.push(r"C:\ffmpeg\bin".into());
    v
}

/// Checks one pair, or takes the answer from the last time if neither file has changed since.
fn load(a: &Path, b: &Path, source: Source, cache: &Path) -> Res<Engine> {
    let mut known: Vec<Engine> = fs::read(cache)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    if let Some(e) = known
        .iter()
        .find(|e| stamp(a, b).is_some_and(|s| s == e.stamp))
    {
        return Ok(Engine {
            source,
            ..e.clone()
        });
    }
    let e = check(a, b, source)?;
    known.retain(|x| x.ffmpeg != e.ffmpeg);
    known.insert(0, e.clone());
    known.truncate(6);
    let _ = fs::write(cache, serde_json::to_vec(&known).unwrap_or_default());
    Ok(e)
}
/// The engine MediaKit installed in this folder.
pub fn managed(dir: &Path, cache: &Path) -> Res<Engine> {
    let (a, b) = super::manage::pair(dir);
    load(&a, &b, Source::Managed, cache)
}
/// The pair the user pointed at. FFprobe is expected beside FFmpeg unless it was chosen too.
pub fn chosen(ffmpeg: &str, ffprobe: Option<&str>, cache: &Path) -> Res<Engine> {
    let f = Path::new(ffmpeg);
    let p = ffprobe
        .map(PathBuf::from)
        .unwrap_or_else(|| f.with_file_name(FP));
    load(f, &p, Source::Chosen, cache)
}
/// The first working pair in the usual places.
pub fn found(cache: &Path) -> Res<Engine> {
    let mut last = None;
    for d in folders() {
        let (a, b) = (d.join(FF), d.join(FP));
        if a.is_file() && b.is_file() {
            match load(&a, &b, Source::Found, cache) {
                Ok(e) => return Ok(e),
                Err(e) => last = Some(e),
            }
        }
    }
    Err(last.unwrap_or_else(|| {
        AppError::new("MediaKit needs the media engine FFmpeg, and it isn't on this computer yet.")
            .code("missing")
    }))
}

pub fn quick(
    exe: &Path,
    args: &[String],
    cancel: &std::sync::Arc<Cancel>,
    secs: u64,
    limit: u64,
) -> Res<(Vec<u8>, crate::process::Finished)> {
    quick_in(exe, args, None, cancel, secs, limit)
}
pub fn quick_in(
    exe: &Path,
    args: &[String],
    folder: Option<&Path>,
    cancel: &std::sync::Arc<Cancel>,
    secs: u64,
    limit: u64,
) -> Res<(Vec<u8>, crate::process::Finished)> {
    capture(exe, args, folder, cancel, Duration::from_secs(secs), limit)
        .map_err(|e| AppError::with("The media engine couldn't be started.", e.to_string()))
}
