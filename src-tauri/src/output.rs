//! Output safety. Results are written under a reserved temporary name in the destination folder,
//! and only take their final name through a rename that refuses to replace anything.
use crate::domain::{AppError, Res};
use std::{
    fs::{self, File, OpenOptions},
    hash::{BuildHasher, Hasher},
    io::{self, ErrorKind, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

const MARK: &str = ".mediakit-";

pub fn name_error(n: &str) -> Option<&'static str> {
    let stem = n.split('.').next().unwrap_or("").trim().to_lowercase();
    let reserved = ["con", "prn", "aux", "nul"].contains(&stem.as_str())
        || (stem.len() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.ends_with(|c: char| c.is_ascii_digit()));
    if n.trim().is_empty() {
        Some("Enter a file name.")
    } else if n.chars().any(|c| c < ' ' || "<>:\"/\\|?*".contains(c)) {
        Some("A file name can't contain < > : \" / \\ | ? *")
    } else if n.ends_with(['.', ' ']) {
        Some("A file name can't end with a dot or a space.")
    } else if reserved {
        Some("Windows reserves this name. Choose another.")
    } else if n.encode_utf16().count() > 200 {
        Some("This name is too long.")
    } else {
        None
    }
}
/// Makes text from tags or long source names safe to use in a file name.
pub fn tidy(s: &str) -> String {
    let mut t: String = s
        .chars()
        .map(|c| {
            if c < ' ' || "<>:\"/\\|?*".contains(c) {
                ' '
            } else {
                c
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    while t.encode_utf16().count() > 190 {
        t.pop();
    }
    t.trim_end_matches(['.', ' ']).to_string()
}
pub fn same_path(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}
/// True for anything at this path, including broken links.
pub fn occupied(p: &Path) -> bool {
    !matches!(fs::symlink_metadata(p), Err(e) if e.kind() == ErrorKind::NotFound)
}
/// An empty `ext` names a folder.
pub fn free_name(folder: &Path, base: &str, ext: &str, used: impl Fn(&Path) -> bool) -> String {
    let dot = if ext.is_empty() { "" } else { "." };
    (0..)
        .map(|n| {
            if n == 0 {
                format!("{base}{dot}{ext}")
            } else {
                format!("{base} ({n}){dot}{ext}")
            }
        })
        .find(|x| !used(&folder.join(x)))
        .unwrap()
}

pub fn explain(e: &io::Error, folder: &Path) -> AppError {
    let m = match e.kind() {
        ErrorKind::PermissionDenied => format!("Windows doesn't allow saving in {}. Choose another folder.", folder.display()),
        ErrorKind::NotFound => format!("The folder {} doesn't exist or its drive is disconnected.", folder.display()),
        ErrorKind::StorageFull => "There isn't enough free space in the output folder. Free up some space or choose another folder, then retry.".into(),
        ErrorKind::ReadOnlyFilesystem => format!("{} is read-only. Choose another folder.", folder.display()),
        _ => format!("MediaKit couldn't save in {}.", folder.display()),
    };
    AppError::with(m, e.to_string())
}

/// Remembers temporary files on disk, so a crash can be cleaned up next time.
/// Each running copy holds its own journal open exclusively; only abandoned journals are processed.
pub struct Journal {
    file: Mutex<(File, PathBuf, Vec<PathBuf>)>,
}
fn exclusive(p: &Path) -> io::Result<File> {
    let mut o = OpenOptions::new();
    o.read(true).write(true).create(true).truncate(false);
    #[cfg(windows)]
    std::os::windows::fs::OpenOptionsExt::share_mode(&mut o, 0);
    o.open(p)
}
impl Journal {
    pub fn open(dir: &Path) -> io::Result<Self> {
        for f in fs::read_dir(dir)?
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|x| x == "temps"))
        {
            let Ok(mut h) = exclusive(&f) else { continue };
            let mut text = String::new();
            let _ = io::Read::read_to_string(&mut h, &mut text);
            for p in text.lines().map(Path::new).filter(|p| owned(p)) {
                let _ = delete(p);
            }
            drop(h);
            let _ = fs::remove_file(&f);
        }
        let p = dir.join(format!("{}.temps", token()));
        Ok(Self {
            file: Mutex::new((exclusive(&p)?, p, vec![])),
        })
    }
    fn change(&self, f: impl FnOnce(&mut Vec<PathBuf>)) -> io::Result<()> {
        let mut g = self.file.lock().unwrap();
        f(&mut g.2);
        let text =
            g.2.iter()
                .map(|p| p.to_string_lossy() + "\n")
                .collect::<String>();
        g.0.set_len(0)?;
        io::Seek::rewind(&mut g.0)?;
        g.0.write_all(text.as_bytes())
    }
}
impl Drop for Journal {
    fn drop(&mut self) {
        let g = self.file.get_mut().unwrap();
        if g.2.is_empty() {
            // Reopen shared so Windows releases the exclusive handle before deletion.
            if let Ok(n) = File::open(std::env::current_exe().unwrap_or_default()) {
                g.0 = n;
            }
            let _ = fs::remove_file(&g.1);
        }
    }
}
fn owned(p: &Path) -> bool {
    let n = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
    n.strip_prefix(MARK)
        .and_then(|r| r.split_once('.'))
        .is_some_and(|(t, _)| t.len() == 16 && t.chars().all(|c| c.is_ascii_hexdigit()))
}
/// Removes a file, or a folder with its contents. Only ever called for names `owned` accepts.
fn delete(p: &Path) -> io::Result<()> {
    if fs::symlink_metadata(p)?.is_dir() {
        fs::remove_dir_all(p)
    } else {
        fs::remove_file(p)
    }
}
fn token() -> String {
    let mut h = std::hash::RandomState::new().build_hasher();
    h.write_u32(std::process::id());
    h.write_u128(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos()),
    );
    format!("{:016x}", h.finish())
}

/// A temporary file or folder this app created. It is deleted unless it is given its final name.
pub struct Temp {
    pub path: PathBuf,
    journal: Arc<Journal>,
}
impl Temp {
    pub fn reserve(folder: &Path, ext: &str, journal: &Arc<Journal>) -> Res<Self> {
        Self::create(folder, ext, journal, |p| {
            OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(p)
                .map(drop)
        })
    }
    /// A folder for pass logs, palettes, parts or a set of pictures.
    pub fn folder(folder: &Path, kind: &str, journal: &Arc<Journal>) -> Res<Self> {
        Self::create(folder, kind, journal, |p| fs::create_dir(p))
    }
    fn create(
        folder: &Path,
        ext: &str,
        journal: &Arc<Journal>,
        make: impl FnOnce(&Path) -> io::Result<()>,
    ) -> Res<Self> {
        let path = folder.join(format!("{MARK}{}.{ext}", token()));
        journal.change(|v| v.push(path.clone())).map_err(|e| {
            AppError::with(
                "MediaKit couldn't record its temporary file.",
                e.to_string(),
            )
        })?;
        match make(&path) {
            Ok(()) => Ok(Self {
                path,
                journal: journal.clone(),
            }),
            Err(e) => {
                let _ = journal.change(|v| v.retain(|p| *p != path));
                Err(explain(&e, folder))
            }
        }
    }
    /// Takes the wanted name, or the next free one if something appeared there meanwhile.
    pub fn finalize(
        self,
        folder: &Path,
        base: &str,
        ext: &str,
        used: impl Fn(&Path) -> bool,
    ) -> Res<PathBuf> {
        for _ in 0..50 {
            let to = folder.join(free_name(folder, base, ext, &used));
            match rename_new(&self.path, &to) {
                Ok(()) => return Ok(to),
                Err(e) if occupied(&to) => {
                    let _ = e;
                }
                Err(e) => return Err(explain(&e, folder)),
            }
        }
        Err(AppError::new(
            "The output name kept being taken by another app.",
        ))
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        // After a successful rename there is nothing here. A virus scanner may hold a new file briefly.
        for _ in 0..20 {
            match delete(&self.path) {
                Err(e) if e.kind() != ErrorKind::NotFound => {
                    std::thread::sleep(std::time::Duration::from_millis(100))
                }
                _ => {
                    let _ = self.journal.change(|v| v.retain(|p| *p != self.path));
                    return;
                }
            }
        }
    }
}

#[cfg(windows)]
fn wide(p: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    let s = p.to_string_lossy();
    let prefix = if s.starts_with(r"\\?\") {
        ""
    } else if s.starts_with(r"\\") {
        r"\\?\UNC"
    } else {
        r"\\?\"
    };
    let skip = usize::from(prefix.ends_with("UNC"));
    prefix
        .encode_utf16()
        .chain(p.as_os_str().encode_wide().skip(skip))
        .chain([0])
        .collect()
}
/// Unlike `std::fs::rename`, this fails when the destination exists.
#[cfg(windows)]
fn rename_new(from: &Path, to: &Path) -> io::Result<()> {
    use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH};
    match unsafe {
        MoveFileExW(
            wide(from).as_ptr(),
            wide(to).as_ptr(),
            MOVEFILE_WRITE_THROUGH,
        )
    } {
        0 => Err(io::Error::last_os_error()),
        _ => Ok(()),
    }
}
#[cfg(not(windows))]
fn rename_new(from: &Path, to: &Path) -> io::Result<()> {
    fs::hard_link(from, to)?;
    fs::remove_file(from)
}
#[cfg(windows)]
pub fn free_space(folder: &Path) -> Option<u64> {
    let mut n = 0u64;
    let ok = unsafe {
        windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
            wide(&folder.join("")).as_ptr(),
            &mut n,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then_some(n)
}
#[cfg(not(windows))]
pub fn free_space(_: &Path) -> Option<u64> {
    None
}
