//! Engines that MediaKit installs for itself. Each one lives in its own folder below `engines`, so an engine
//! installed by the user is never touched. A download is used only if its size and SHA-256 match the values
//! that are compiled into MediaKit, and an installation counts only once its record has been written.
use super::discover;
use crate::{
    domain::{AppError, Res},
    output, place,
    process::Cancel,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{mpsc, Arc},
    thread,
    time::{Duration, Instant},
};

/// One build that was tested with this version of MediaKit.
pub struct Package {
    pub id: &'static str,
    pub provider: &'static str,
    pub version: &'static str,
    /// Tried in this order. They all have to deliver the same file.
    pub urls: &'static [&'static str],
    /// Servers that may answer, also after a redirect.
    pub hosts: &'static [&'static str],
    pub sha256: &'static str,
    pub size: u64,
    /// The most that may come out of the archive.
    pub unpacked: u64,
    pub license: &'static str,
    pub page: &'static str,
    pub source: &'static str,
}

/// A program MediaKit can use for processing. FFmpeg is the only one so far.
pub trait Kind: Sync {
    fn id(&self) -> &'static str;
    fn name(&self) -> &'static str;
    fn packages(&self) -> &'static [Package];
    /// Files to take from an archive: where they are below its top folder, and whether they're required.
    fn files(&self) -> &'static [(&'static str, bool)];
    /// Runs the engine from its folder. Returns its own version text.
    fn validate(&self, dir: &Path) -> Res<String>;
}
pub struct Ffmpeg;
impl Kind for Ffmpeg {
    fn id(&self) -> &'static str {
        "ffmpeg"
    }
    fn name(&self) -> &'static str {
        "FFmpeg"
    }
    fn packages(&self) -> &'static [Package] {
        &FFMPEG
    }
    fn files(&self) -> &'static [(&'static str, bool)] {
        &[
            ("bin/ffmpeg.exe", true),
            ("bin/ffprobe.exe", true),
            ("LICENSE", true),
            ("README.txt", false),
        ]
    }
    fn validate(&self, dir: &Path) -> Res<String> {
        let (a, b) = pair(dir);
        discover::check(&a, &b, discover::Source::Managed).map(|e| e.version)
    }
}
pub fn pair(dir: &Path) -> (PathBuf, PathBuf) {
    let b = dir.join("bin");
    (b.join(discover::FF), b.join(discover::FP))
}
/// Newest first. The hash is the one published on gyan.dev, and the same as that of the file on GitHub.
static FFMPEG: [Package; 1] = [Package {
    id: "9.1-gyan-essentials",
    provider: "gyan.dev",
    version: "9.1",
    urls: &[
        "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip",
        "https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.1-essentials_build.zip",
    ],
    hosts: &[
        "github.com",
        "release-assets.githubusercontent.com",
        "objects.githubusercontent.com",
        "www.gyan.dev",
    ],
    sha256: "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd",
    size: 119_467_219,
    unpacked: 260_000_000,
    license: "GPL version 3",
    page: "https://www.gyan.dev/ffmpeg/builds/",
    source: "https://github.com/FFmpeg/FFmpeg/commit/74e4393595",
}];

/// Written last, so a folder without it is never used.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Record {
    pub id: String,
    pub engine: String,
    pub provider: String,
    pub version: String,
    pub installed: u64,
    /// Name and SHA-256 of every file, for checking the installation later.
    pub files: Vec<(String, String)>,
}
#[derive(Clone, Debug)]
pub struct Installed {
    pub dir: PathBuf,
    pub record: Record,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Step {
    /// `connecting`, `downloading`, `checking`, `unpacking`, `testing`, `waiting` or `finishing`.
    pub stage: &'static str,
    pub done: u64,
    pub total: u64,
}

const RECORD: &str = "engine.json";
fn root(data: &Path, kind: &dyn Kind) -> PathBuf {
    data.join("engines").join(kind.id())
}
/// The installation in use: the newest complete one.
pub fn installed(data: &Path, kind: &dyn Kind) -> Option<Installed> {
    fs::read_dir(root(data, kind))
        .ok()?
        .flatten()
        .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .filter_map(|e| {
            let b = fs::read(e.path().join(RECORD)).ok()?;
            Some(Installed {
                dir: e.path(),
                record: serde_json::from_slice(&b).ok()?,
            })
        })
        .max_by_key(|i| i.record.installed)
}
pub fn size(dir: &Path) -> u64 {
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| match e.metadata() {
            Ok(m) if m.is_dir() => size(&e.path()),
            Ok(m) => m.len(),
            Err(_) => 0,
        })
        .sum()
}

fn problem(m: &str, d: impl Into<String>) -> AppError {
    AppError::with(m, d)
}
fn disk(e: std::io::Error) -> AppError {
    problem(
        "The media engine couldn't be saved. Check the free space, then try again. Nothing else was changed.",
        e.to_string(),
    )
}
fn stopped(c: &Cancel) -> Res<()> {
    if c.is_cancelled() {
        Err(AppError::new("Cancelled").code("cancelled"))
    } else {
        Ok(())
    }
}
fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}
fn hash(p: &Path, cancel: &Cancel) -> Res<String> {
    let (mut f, mut h, mut b) = (
        fs::File::open(p).map_err(disk)?,
        Sha256::new(),
        vec![0u8; 1 << 20],
    );
    loop {
        stopped(cancel)?;
        match f.read(&mut b).map_err(disk)? {
            0 => return Ok(hex(&h.finalize())),
            n => h.update(&b[..n]),
        }
    }
}

/// HTTPS from the named servers only. A test server on this computer is the one exception, and no
/// package in the list above names it.
fn allowed(url: &reqwest::Url, hosts: &[&str]) -> bool {
    let host = url.host_str().unwrap_or("");
    hosts.contains(&host)
        && url.username().is_empty()
        && (url.scheme() == "https" || (url.scheme() == "http" && host == "127.0.0.1"))
}

const OFFLINE: &str = "The download stopped. Check your internet connection, then try again.";
/// No data for this long counts as a lost connection.
const QUIET: Duration = Duration::from_secs(40);

fn fetch(
    p: &'static Package,
    url: &'static str,
    to: &Path,
    cancel: &Arc<Cancel>,
    say: &dyn Fn(Step),
) -> Res<()> {
    // Read on another thread, so cancelling doesn't wait for the network.
    let (tx, rx) = mpsc::sync_channel::<Result<Vec<u8>, String>>(8);
    thread::spawn(move || {
        let run = || -> Result<(), String> {
            let full = |e: &dyn std::error::Error| {
                let mut s = e.to_string();
                let mut c = e.source();
                while let Some(x) = c {
                    s += &format!(": {x}");
                    c = x.source();
                }
                s
            };
            let start = reqwest::Url::parse(url).map_err(|e| e.to_string())?;
            if !allowed(&start, p.hosts) {
                return Err("This address isn't allowed.".into());
            }
            let mut r = reqwest::blocking::Client::builder()
                .user_agent("MediaKit")
                .connect_timeout(Duration::from_secs(15))
                .timeout(None)
                .redirect(reqwest::redirect::Policy::custom(|a| {
                    if a.previous().len() > 5 || !allowed(a.url(), p.hosts) {
                        a.error("The server pointed to an address that isn't allowed.")
                    } else {
                        a.follow()
                    }
                }))
                .build()
                .and_then(|c| c.get(start).send())
                .map_err(|e| full(&e))?;
            if !r.status().is_success() {
                return Err(format!("The server answered {}.", r.status()));
            }
            if r.content_length().is_some_and(|n| n != p.size) {
                return Err("size".into());
            }
            loop {
                let mut b = vec![0u8; 256 * 1024];
                match r.read(&mut b).map_err(|e| full(&e))? {
                    0 => return Ok(()),
                    n => b.truncate(n),
                }
                if tx.send(Ok(b)).is_err() {
                    return Ok(());
                }
            }
        };
        if let Err(e) = run() {
            let _ = tx.send(Err(e));
        }
    });
    let wrong = |d: String| {
        problem(
            "The download isn't the file MediaKit expects, so it was deleted. Nothing was installed.",
            d,
        )
        .code("integrity")
    };
    let mut f = fs::File::create(to).map_err(disk)?;
    let (mut h, mut done, mut last, mut told) =
        (Sha256::new(), 0u64, Instant::now(), Instant::now());
    loop {
        stopped(cancel)?;
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(Ok(b)) => {
                done += b.len() as u64;
                if done > p.size {
                    return Err(wrong(format!("More than {} bytes arrived.", p.size)));
                }
                h.update(&b);
                f.write_all(&b).map_err(disk)?;
                last = Instant::now();
                if told.elapsed() > Duration::from_millis(150) || done == p.size {
                    told = last;
                    say(Step {
                        stage: "downloading",
                        done,
                        total: p.size,
                    });
                }
            }
            Ok(Err(e)) if e == "size" => {
                return Err(wrong("The size is different.".into()));
            }
            Ok(Err(e)) => return Err(problem(OFFLINE, e).code("network")),
            Err(mpsc::RecvTimeoutError::Timeout) if last.elapsed() > QUIET => {
                return Err(problem(OFFLINE, "No data arrived.").code("network"));
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    if done < p.size {
        return Err(
            problem(OFFLINE, format!("{done} of {} bytes arrived.", p.size)).code("network"),
        );
    }
    let got = hex(&h.finalize());
    if got != p.sha256 {
        return Err(wrong(format!("SHA-256 {got} instead of {}.", p.sha256)));
    }
    f.sync_all().map_err(disk)
}

/// Takes only the files this engine needs. Names in the archive never decide where something is written.
fn unpack(
    kind: &dyn Kind,
    p: &Package,
    zip: &Path,
    to: &Path,
    cancel: &Cancel,
    say: &dyn Fn(Step),
) -> Res<Vec<(String, String)>> {
    let bad = |d: String| {
        problem(
            "The downloaded archive can't be used. Nothing was installed.",
            d,
        )
        .code("integrity")
    };
    let mut z =
        zip::ZipArchive::new(fs::File::open(zip).map_err(disk)?).map_err(|e| bad(e.to_string()))?;
    let (mut left, mut files) = (p.unpacked, vec![]);
    for (n, (name, needed)) in kind.files().iter().enumerate() {
        say(Step {
            stage: "unpacking",
            done: n as u64,
            total: kind.files().len() as u64,
        });
        // The top folder has any name, everything below it has to match.
        let at: Vec<usize> = (0..z.len())
            .filter(|i| {
                z.name_for_index(*i)
                    .and_then(Result::ok)
                    .is_some_and(|x| x.split_once('/').is_some_and(|(_, rest)| rest == *name))
            })
            .collect();
        let &[i] = &at[..] else {
            if at.is_empty() && !needed {
                continue;
            }
            return Err(bad(format!("{name} is there {} times.", at.len())));
        };
        let mut from = z.by_index(i).map_err(|e| bad(e.to_string()))?;
        if !from.is_file() {
            return Err(bad(format!("{name} isn't a file.")));
        }
        let out = to.join(name);
        fs::create_dir_all(out.parent().unwrap_or(to)).map_err(disk)?;
        let (mut f, mut h, mut b) = (
            fs::File::create(&out).map_err(disk)?,
            Sha256::new(),
            vec![0u8; 1 << 20],
        );
        loop {
            stopped(cancel)?;
            let n = from.read(&mut b).map_err(|e| bad(e.to_string()))?;
            if n == 0 {
                break;
            }
            // Counted while reading, because the size an archive states can be wrong.
            left = left
                .checked_sub(n as u64)
                .ok_or_else(|| bad("The contents are larger than expected.".into()))?;
            h.update(&b[..n]);
            f.write_all(&b[..n]).map_err(disk)?;
        }
        f.sync_all().map_err(disk)?;
        files.push((name.to_string(), hex(&h.finalize())));
    }
    Ok(files)
}

/// Removes a folder, also when Windows needs a moment to let go of a program that just ended.
fn discard(p: &Path) {
    for _ in 0..20 {
        if !p.exists() || fs::remove_dir_all(p).is_ok() {
            return;
        }
        thread::sleep(Duration::from_millis(100));
    }
}
fn shift(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut r = Ok(());
    for _ in 0..20 {
        r = fs::rename(from, to);
        if r.is_ok() {
            break;
        }
        thread::sleep(Duration::from_millis(100));
    }
    r
}
fn guard(root: &Path) -> Res<fs::File> {
    fs::create_dir_all(root).map_err(disk)?;
    place::exclusive(&root.join(".lock"))
        .ok_or_else(|| AppError::new("Another MediaKit window is changing the media engine."))
}

/// Puts things in order after MediaKit was closed in the middle of an installation.
pub fn recover(data: &Path, kind: &dyn Kind) {
    let root = root(data, kind);
    if !root.is_dir() {
        return;
    }
    let Ok(_held) = guard(&root) else { return };
    for e in fs::read_dir(&root).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if let Some(id) = name.strip_prefix(".old-") {
            // The earlier installation was moved away, but the new one never took its place.
            if !root.join(id).join(RECORD).is_file() {
                let _ = fs::remove_dir_all(root.join(id));
                let _ = fs::rename(e.path(), root.join(id));
                continue;
            }
        }
        if name.starts_with(".old-") || name.starts_with(".new-") {
            discard(&e.path());
        }
    }
}

/// Downloads, checks, unpacks and tests a package, then puts it in place. Until the last step the current
/// installation stays as it is. `ready` is asked right before that step, and may wait.
pub fn install(
    data: &Path,
    kind: &dyn Kind,
    p: &'static Package,
    cancel: &Arc<Cancel>,
    say: &dyn Fn(Step),
    ready: &dyn Fn() -> Res<()>,
) -> Res<Installed> {
    let root = root(data, kind);
    let _held = guard(&root)?;
    if output::free_space(&root).is_some_and(|n| n < p.size + p.unpacked + (50 << 20)) {
        return Err(AppError::new(format!(
            "There isn't enough free space. The media engine needs about {} MB while it's being installed.",
            (p.size + p.unpacked) / 1_000_000 + 50
        )));
    }
    let new = root.join(format!(".new-{}", p.id));
    discard(&new);
    fs::create_dir_all(&new).map_err(disk)?;
    let r = build(kind, p, &new, cancel, say).and_then(|record| {
        ready()?;
        stopped(cancel)?;
        say(Step {
            stage: "finishing",
            done: 0,
            total: 0,
        });
        let (dir, old) = (root.join(p.id), root.join(format!(".old-{}", p.id)));
        discard(&old);
        let busy = |e: std::io::Error| {
            problem(
                "The media engine is in use and couldn't be replaced. Close previews, then try again.",
                e.to_string(),
            )
        };
        if dir.exists() {
            shift(&dir, &old).map_err(busy)?;
        }
        if let Err(e) = shift(&new, &dir) {
            let _ = shift(&old, &dir);
            return Err(busy(e));
        }
        discard(&old);
        Ok(Installed { dir, record })
    });
    if r.is_err() {
        discard(&new);
    }
    r
}
fn build(
    kind: &dyn Kind,
    p: &'static Package,
    new: &Path,
    cancel: &Arc<Cancel>,
    say: &dyn Fn(Step),
) -> Res<Record> {
    let zip = new.join("download.zip");
    let mut r = Err(AppError::new(OFFLINE));
    for url in p.urls {
        say(Step {
            stage: "connecting",
            done: 0,
            total: p.size,
        });
        r = fetch(p, url, &zip, cancel, say);
        if r.is_ok() || cancel.is_cancelled() {
            break;
        }
    }
    r?;
    let files = unpack(kind, p, &zip, new, cancel, say)?;
    fs::remove_file(&zip).map_err(disk)?;
    say(Step {
        stage: "testing",
        done: 0,
        total: 0,
    });
    let version = kind.validate(new)?;
    stopped(cancel)?;
    if version.split(['-', ' ']).next() != Some(p.version) {
        return Err(problem(
            "The downloaded media engine has another version than expected. Nothing was installed.",
            version,
        )
        .code("integrity"));
    }
    let record = Record {
        id: p.id.into(),
        engine: kind.id().into(),
        provider: p.provider.into(),
        version,
        installed: crate::core::now(),
        files,
    };
    fs::write(
        new.join(RECORD),
        serde_json::to_vec_pretty(&record).unwrap_or_default(),
    )
    .map_err(disk)?;
    Ok(record)
}

/// Compares every file with what was installed, then runs the engine.
pub fn verify(kind: &dyn Kind, i: &Installed, cancel: &Cancel) -> Res<()> {
    let broken = |d: String| {
        problem(
            "Files of the media engine are missing or were changed. Repair it to download them again.",
            d,
        )
        .code("invalid")
    };
    for (name, want) in &i.record.files {
        let got = hash(&i.dir.join(name), cancel).map_err(|e| {
            if e.code.is_some() {
                e
            } else {
                broken(format!("{name}: {}", e.detail.unwrap_or_default()))
            }
        })?;
        if got != *want {
            return Err(broken(format!("{name} is different.")));
        }
    }
    kind.validate(&i.dir).map(|_| ())
}

/// Removes every installation MediaKit made for this engine, except the one to keep.
pub fn remove(data: &Path, kind: &dyn Kind, keep: Option<&str>) -> Res<()> {
    let root = root(data, kind);
    let _held = guard(&root)?;
    for e in fs::read_dir(&root).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || Some(&*name) == keep || !e.path().join(RECORD).is_file() {
            continue;
        }
        // Renamed first: either the whole installation goes, or none of it.
        let gone = root.join(format!(".new-gone-{name}"));
        discard(&gone);
        shift(&e.path(), &gone).map_err(|e| {
            problem(
                "The media engine is in use and couldn't be removed. Close previews, then try again.",
                e.to_string(),
            )
        })?;
        discard(&gone);
    }
    Ok(())
}
