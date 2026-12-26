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

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Engine {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
    pub version: String,
    pub license: String,
    pub custom: bool,
    /// Audio format ids this build can write.
    pub formats: Vec<String>,
    pub encoders: BTreeSet<String>,
    /// The filters MediaKit can use that this build has.
    pub filters: BTreeSet<String>,
    #[serde(skip)]
    pub hardware: OnceLock<Vec<super::hw::Hardware>>,
    pub(super) stamp: String,
}

const FF: &str = if cfg!(windows) {
    "ffmpeg.exe"
} else {
    "ffmpeg"
};
const FP: &str = if cfg!(windows) {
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

const FILTERS: [&str; 24] = [
    "zscale",
    "tonemap",
    "bwdif",
    "atempo",
    "palettegen",
    "paletteuse",
    "loudnorm",
    "alimiter",
    "acompressor",
    "deesser",
    "dynaudnorm",
    "afftdn",
    "rubberband",
    "equalizer",
    "bass",
    "treble",
    "highpass",
    "lowpass",
    "aecho",
    "sidechaincompress",
    "amix",
    "acrossfade",
    "areverse",
    "ass",
];

fn text(exe: &Path, args: &[&str]) -> Res<String> {
    let fail = |d: String| AppError::with(format!("{} couldn't be started.", exe.display()), d);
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
    // The number of filters is part of it, so a new version of MediaKit looks again.
    Some(format!("{}|{}|{}", one(a)?, one(b)?, FILTERS.len()))
}

fn check(ffmpeg: &Path, ffprobe: &Path, custom: bool) -> Res<Engine> {
    for p in [ffmpeg, ffprobe] {
        if !p.is_file() {
            return Err(AppError::new(format!("{} was not found.", p.display())));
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
    let v = version(&a, "ffmpeg")
        .ok_or_else(|| AppError::new(format!("{} isn't FFmpeg.", ffmpeg.display())))?;
    let w = version(&b, "ffprobe")
        .ok_or_else(|| AppError::new(format!("{} isn't FFprobe.", ffprobe.display())))?;
    if v != w || config(&a) != config(&b) {
        return Err(AppError::with(
            "FFmpeg and FFprobe are from different builds. Choose a matching pair.",
            format!("FFmpeg {v}, FFprobe {w}"),
        ));
    }
    let encoders: BTreeSet<String> = text(ffmpeg, &["-hide_banner", "-encoders"])?
        .lines()
        .skip_while(|l| !l.contains("------"))
        .skip(1)
        .filter_map(|l| l.split_whitespace().nth(1).map(str::to_string))
        .collect();
    let filters = text(ffmpeg, &["-hide_banner", "-filters"])?
        .lines()
        .filter_map(|l| l.split_whitespace().nth(1))
        .filter(|f| FILTERS.contains(f))
        .map(str::to_string)
        .collect();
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
        custom,
        formats: FORMATS
            .iter()
            .filter(|(_, e)| encoders.contains(*e))
            .map(|(f, _)| f.to_string())
            .collect(),
        encoders,
        filters,
        hardware: OnceLock::new(),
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

pub fn discover(ffmpeg: Option<&str>, ffprobe: Option<&str>, cache: &Path) -> Res<Engine> {
    let cached: Option<Engine> = fs::read(cache)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok());
    let load = |a: &Path, b: &Path, custom: bool| -> Res<Engine> {
        if let Some(e) = cached
            .as_ref()
            .filter(|e| stamp(a, b).is_some_and(|s| s == e.stamp))
        {
            return Ok(Engine {
                custom,
                ..e.clone()
            });
        }
        let e = check(a, b, custom)?;
        let _ = fs::write(cache, serde_json::to_vec(&e).unwrap_or_default());
        Ok(e)
    };
    if let Some(f) = ffmpeg {
        let f = Path::new(f);
        let p = ffprobe
            .map(PathBuf::from)
            .unwrap_or_else(|| f.with_file_name(FP));
        return load(f, &p, true);
    }
    let mut last = None;
    for d in folders() {
        let (a, b) = (d.join(FF), d.join(FP));
        if a.is_file() && b.is_file() {
            match load(&a, &b, false) {
                Ok(e) => return Ok(e),
                Err(e) => last = Some(e),
            }
        }
    }
    Err(last.unwrap_or_else(|| AppError::new("FFmpeg isn't installed, or MediaKit can't find it. Install FFmpeg, or choose its location in Settings.")))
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
