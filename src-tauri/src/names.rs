//! Output names built from parts such as `{name}` and `{resolution}`. Values from files are made safe, and a
//! name can never point to another folder.
use crate::{
    domain::*,
    engine::plan::{codec_name, lang_name, Built},
    output,
};
use std::path::Path;

pub const PARTS: [&str; 12] = [
    "name",
    "extension",
    "format",
    "codec",
    "resolution",
    "width",
    "height",
    "language",
    "track",
    "index",
    "date",
    "preset",
];

/// Splits a template into text and parts. `Err` names what's wrong.
fn parse(t: &str) -> Res<Vec<Result<(&str, usize), &str>>> {
    let (mut v, mut rest) = (vec![], t);
    while let Some(i) = rest.find('{') {
        if i > 0 {
            v.push(Err(&rest[..i]));
        }
        let end = rest[i..]
            .find('}')
            .ok_or_else(|| AppError::new("A { in the name pattern isn't closed."))?;
        let inner = &rest[i + 1..i + end];
        let (key, pad) = inner.split_once(':').unwrap_or((inner, "0"));
        let pad: usize = pad.parse().ok().filter(|p| *p <= 8).ok_or_else(|| {
            AppError::new("Use a number up to 8 after the colon, such as {index:3}.")
        })?;
        if !PARTS.contains(&key) {
            return Err(AppError::new(format!(
                "{{{key}}} isn't a part MediaKit knows. Use one from the list."
            )));
        }
        v.push(Ok((key, pad)));
        rest = &rest[i + end + 1..];
    }
    if !rest.is_empty() {
        v.push(Err(rest));
    }
    Ok(v)
}
pub fn check(t: &str) -> Res<()> {
    if t.chars().count() > 200 {
        return Err(AppError::new("This name pattern is too long."));
    }
    for p in parse(t)? {
        if let Err(text) = p {
            if text.chars().any(|c| c < ' ' || "<>:\"/\\|?*".contains(c)) {
                return Err(AppError::new(
                    "A file name can't contain < > : \" / \\ | ? *",
                ));
            }
        }
    }
    Ok(())
}
/// The name without its ending. `most` is how many characters the folder leaves for it.
pub fn expand(t: &str, r: &Request, m: &MediaInfo, b: &Built, most: usize) -> Res<String> {
    check(t)?;
    let stem = Path::new(&m.name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Output");
    let made = |k: Kind| b.expect.streams.iter().find(|s| s.kind == k);
    let v = m.of(Kind::Video).next();
    let size = b
        .expect
        .size
        .or_else(|| v.and_then(|v| v.view_width.zip(v.view_height)));
    // The sound the operation is about, or the first one.
    let id = match &r.operation {
        Operation::Extract { track, .. }
        | Operation::Convert { track, .. }
        | Operation::Audio { track, .. } => Some(*track),
        Operation::Video { recipe } => recipe
            .sound
            .tracks
            .as_ref()
            .and_then(|t| t.first().copied()),
        _ => None,
    };
    let sound = match id {
        Some(i) => m.of(Kind::Audio).find(|s| s.index == i),
        None => m.of(Kind::Audio).next(),
    };
    let one = |key: &str| -> String {
        match key {
            "name" => stem.into(),
            "extension" => b.ext.clone(),
            "format" => b.ext.to_uppercase(),
            "codec" => made(Kind::Video)
                .or_else(|| made(Kind::Audio))
                .map(|s| codec_name(&s.codec))
                .unwrap_or_default(),
            "resolution" => size
                .map(|s| format!("{}p", s.0.min(s.1)))
                .unwrap_or_default(),
            "width" => size.map(|s| s.0.to_string()).unwrap_or_default(),
            "height" => size.map(|s| s.1.to_string()).unwrap_or_default(),
            "language" => sound
                .and_then(|s| s.lang.as_deref())
                .map(lang_name)
                .unwrap_or_default(),
            "track" => b.track_label.clone().unwrap_or_default(),
            "index" => r.index.unwrap_or(1).to_string(),
            "date" => today(),
            _ => r.preset.clone().unwrap_or_default(),
        }
    };
    let mut out = String::new();
    for p in parse(t)? {
        match p {
            Err(text) => out += text,
            Ok((key, pad)) => out += &format!("{:0>pad$}", one(key)),
        }
    }
    let mut n = output::tidy(&out);
    // Parts that were empty leave separators behind.
    while let Some(x) = n.strip_suffix([' ', '-', '_', ',']) {
        n = x.into();
    }
    n = n.trim_start_matches([' ', '-', '_', ',']).into();
    while n.encode_utf16().count() > most {
        n.pop();
    }
    let n = n.trim_end_matches(['.', ' ']).to_string();
    if n.is_empty() {
        return Err(AppError::new(
            "This name pattern gives an empty name. Add {name}.",
        ));
    }
    // Windows reserves a few names completely.
    Ok(if output::name_error(&n).is_some() {
        format!("{n} file")
    } else {
        n
    })
}
#[cfg(windows)]
fn today() -> String {
    let mut t: windows_sys::Win32::Foundation::SYSTEMTIME = unsafe { std::mem::zeroed() };
    unsafe { windows_sys::Win32::System::SystemInformation::GetLocalTime(&mut t) };
    format!("{:04}-{:02}-{:02}", t.wYear, t.wMonth, t.wDay)
}
#[cfg(not(windows))]
fn today() -> String {
    String::new()
}
