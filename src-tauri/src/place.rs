//! Where MediaKit keeps its own data. The installed app uses the user's local app data. The portable app,
//! recognised by a marker file beside the program, keeps everything in a `data` folder of its own.
use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::OnceLock,
};

/// The file that makes a copy portable. It is part of the ZIP.
pub const MARKER: &str = "portable.txt";

#[derive(Clone, Debug, PartialEq)]
pub struct Place {
    /// Unset for the installed app, which asks Windows for its folder.
    pub data: Option<PathBuf>,
    /// The folder of a portable copy. Paths inside it are stored without it, so the folder can move.
    pub home: Option<PathBuf>,
    /// The portable folder can't be changed, so this session is forgotten afterwards.
    pub temporary: bool,
}
static PLACE: OnceLock<Place> = OnceLock::new();
pub fn place() -> &'static Place {
    PLACE.get_or_init(|| {
        find(
            env::var_os("MEDIAKIT_DATA_DIR").map(PathBuf::from),
            env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(Path::to_path_buf)),
            &env::temp_dir(),
        )
    })
}

fn writable(dir: &Path) -> bool {
    let probe = dir.join(format!(".write-test-{}", std::process::id()));
    let ok = fs::create_dir_all(dir)
        .and_then(|_| fs::write(&probe, b"ok"))
        .is_ok();
    let _ = fs::remove_file(probe);
    ok
}
pub fn find(fixed: Option<PathBuf>, exe: Option<PathBuf>, temp: &Path) -> Place {
    let home = exe.filter(|d| fixed.is_none() && d.join(MARKER).is_file());
    let mut p = Place {
        data: fixed.or_else(|| home.as_ref().map(|h| h.join("data"))),
        home,
        temporary: false,
    };
    if p.home.is_some() && !p.data.as_deref().is_some_and(writable) {
        // Never the installed app's folder. What an earlier session left here is removed first,
        // unless a running copy still uses it.
        let d = temp.join("MediaKit portable session");
        if exclusive(&d.join("queue.lock")).is_some() || !d.join("queue.lock").exists() {
            let _ = fs::remove_dir_all(&d);
        }
        (p.data, p.temporary) = (Some(d), true);
    }
    p
}

/// Opens a file that only one MediaKit can hold at a time.
pub fn exclusive(path: &Path) -> Option<fs::File> {
    let mut o = fs::OpenOptions::new();
    o.write(true).create(true).truncate(false);
    #[cfg(windows)]
    std::os::windows::fs::OpenOptionsExt::share_mode(&mut o, 0);
    o.open(path).ok()
}

/// A path as it is stored: inside a portable folder it starts at that folder.
pub fn stored(path: &str, home: Option<&Path>) -> String {
    home.and_then(|h| Path::new(path).strip_prefix(h).ok())
        .and_then(|p| p.to_str())
        .map_or_else(|| path.into(), String::from)
}
/// The full path of a stored one.
pub fn full(path: &str, home: Option<&Path>) -> String {
    match home {
        Some(h) if !Path::new(path).is_absolute() => h.join(path).to_string_lossy().into_owned(),
        _ => path.into(),
    }
}

#[test]
fn places() {
    let root = env::temp_dir().join(format!("mediakit-place-{}", std::process::id()));
    let (home, temp) = (root.join("പോർട്ടബിൾ app"), root.join("temp"));
    fs::create_dir_all(&home).unwrap();
    fs::create_dir_all(&temp).unwrap();
    // Without the marker nothing is portable.
    assert_eq!(find(None, Some(home.clone()), &temp).data, None);
    fs::write(home.join(MARKER), "x").unwrap();
    let p = find(None, Some(home.clone()), &temp);
    assert_eq!(p.data, Some(home.join("data")));
    assert!(!p.temporary);
    // A file where the folder should be stands for a place that can't be written to.
    fs::remove_dir_all(home.join("data")).unwrap();
    fs::write(home.join("data"), "x").unwrap();
    let p = find(None, Some(home.clone()), &temp);
    assert!(p.temporary && p.data.unwrap().starts_with(&temp));
    let inside = home.join(r"tools\ffmpeg.exe");
    let s = stored(inside.to_str().unwrap(), Some(&home));
    assert_eq!(s, r"tools\ffmpeg.exe");
    assert_eq!(
        full(&s, Some(&root.join("moved"))),
        root.join(r"moved\tools\ffmpeg.exe").to_str().unwrap()
    );
    assert_eq!(stored(r"C:\x\ffmpeg.exe", Some(&home)), r"C:\x\ffmpeg.exe");
    fs::remove_dir_all(&root).unwrap();
}
