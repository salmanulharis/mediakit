//! A small local log. Two files of at most 512 KB each; nothing leaves the computer.
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

const LIMIT: u64 = 512 * 1024;
pub struct Log(Mutex<PathBuf>);
impl Log {
    pub fn new(dir: &Path) -> Self {
        Self(Mutex::new(dir.join("mediakit.log")))
    }
    pub fn write(&self, text: &str) {
        let Ok(p) = self.0.lock() else { return };
        if fs::metadata(&*p).is_ok_and(|m| m.len() > LIMIT) {
            let _ = fs::rename(&*p, p.with_extension("old.log"));
        }
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(&*p) {
            let t = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| d.as_secs());
            let line: String = text
                .chars()
                .take(4000)
                .collect::<String>()
                .replace(['\r', '\n'], " | ");
            let _ = writeln!(f, "{} {line}", utc(t));
        }
    }
}
fn utc(t: u64) -> String {
    let (d, s) = ((t / 86400) as i64 + 719_468, t % 86400);
    let (era, doe) = (d.div_euclid(146_097), d.rem_euclid(146_097));
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (day, month) = (
        doy - (153 * mp + 2) / 5 + 1,
        if mp < 10 { mp + 3 } else { mp - 9 },
    );
    format!(
        "{:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        yoe + era * 400 + i64::from(month <= 2),
        s / 3600,
        s / 60 % 60,
        s % 60
    )
}
#[test]
fn dates() {
    assert_eq!(utc(0), "1970-01-01T00:00:00Z");
    assert_eq!(utc(1_709_210_096), "2024-02-29T12:34:56Z");
}
