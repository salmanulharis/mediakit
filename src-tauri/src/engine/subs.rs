//! Reads and writes subtitle text. Whatever the editor doesn't understand is kept as it was.
use super::{discover::quick, Engine, LOCAL_ONLY};
use crate::{domain::*, process::Cancel};
use std::{fmt::Write, path::Path, sync::Arc};

const LIMIT: u64 = 32 << 20;

/// The text and, when it wasn't UTF-8, a note about how it was read.
pub fn decode(b: &[u8]) -> (String, Option<String>) {
    let wide = |b: &[u8], big: bool| {
        let v: Vec<u16> = b
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| {
                if big {
                    u16::from_be_bytes([c[0], c[1]])
                } else {
                    u16::from_le_bytes([c[0], c[1]])
                }
            })
            .collect();
        String::from_utf16_lossy(&v)
    };
    let (s, note) = match b {
        [0xef, 0xbb, 0xbf, r @ ..] => (String::from_utf8_lossy(r).into_owned(), None),
        [0xff, 0xfe, r @ ..] => (wide(r, false), None),
        [0xfe, 0xff, r @ ..] => (wide(r, true), None),
        _ => match std::str::from_utf8(b) {
            Ok(s) => (s.to_string(), None),
            // Windows-1252, the usual encoding of old Western subtitle files.
            Err(_) => (
                b.iter().map(|c| western(*c)).collect(),
                Some("This file isn't Unicode, so it was read as Western text. Check the letters. The new file will be UTF-8.".to_string()),
            ),
        },
    };
    (s.replace("\r\n", "\n").replace('\r', "\n"), note)
}
fn western(c: u8) -> char {
    const HIGH: [char; 32] = [
        '€', ' ', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', ' ', 'Ž', ' ', ' ', '‘',
        '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', ' ', 'ž', 'Ÿ',
    ];
    match c {
        0x80..=0x9f => HIGH[usize::from(c - 0x80)],
        c => c as char,
    }
}

/// 01:02:03,456 or 02:03.456, with any number of decimals.
fn time(s: &str) -> Option<f64> {
    let mut t = 0.0;
    let p: Vec<&str> = s.trim().split(':').collect();
    if !(2..=3).contains(&p.len()) {
        return None;
    }
    for x in p {
        let n: f64 = x.trim().replace(',', ".").parse().ok()?;
        t = t * 60.0 + n;
    }
    Some(t).filter(|t: &f64| t.is_finite() && *t >= 0.0)
}
fn stamp(t: f64, dot: char) -> String {
    let ms = (t.max(0.0) * 1000.0).round() as u64;
    format!(
        "{:02}:{:02}:{:02}{dot}{:03}",
        ms / 3_600_000,
        ms / 60_000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}
fn short(t: f64) -> String {
    let cs = (t.max(0.0) * 100.0).round() as u64;
    format!(
        "{}:{:02}:{:02}.{:02}",
        cs / 360_000,
        cs / 6000 % 60,
        cs / 100 % 60,
        cs % 100
    )
}

fn timing(l: &str) -> Option<(f64, f64, String)> {
    let (a, r) = l.split_once("-->")?;
    let r = r.trim();
    let (b, x) = r.split_once(char::is_whitespace).unwrap_or((r, ""));
    Some((time(a)?, time(b)?, x.trim().to_string()))
}
fn blocks(text: &str, vtt: bool) -> SubDoc {
    let lines: Vec<&str> = text.lines().collect();
    let mut d = SubDoc {
        format: if vtt { "vtt" } else { "srt" }.into(),
        ..Default::default()
    };
    let starts = |i: usize| {
        lines.get(i).is_some_and(|l| timing(l).is_some())
            || (lines.get(i).is_some_and(|l| !l.trim().is_empty())
                && lines.get(i + 1).is_some_and(|l| timing(l).is_some()))
    };
    let mut i = 0;
    while i < lines.len() && !starts(i) {
        i += 1;
    }
    d.header = lines[..i].join("\n").trim().to_string();
    let mut skipped = 0;
    while i < lines.len() {
        if !starts(i) {
            skipped += usize::from(!lines[i].trim().is_empty());
            i += 1;
            continue;
        }
        let mut c = Cue::default();
        if timing(lines[i]).is_none() {
            let id = lines[i].trim();
            if vtt && id.parse::<u64>().is_err() {
                c.name = id.into();
            }
            i += 1;
        }
        let (a, b, extra) = timing(lines[i]).unwrap_or_default();
        (c.start, c.end, c.extra) = (a, b, extra);
        i += 1;
        let from = i;
        // A blank line ends a cue only when another cue or nothing follows, so blank lines inside text survive.
        while i < lines.len() && !(lines[i].trim().is_empty() && (vtt || rest(&lines, i, &starts)))
        {
            if timing(lines[i]).is_some() {
                break;
            }
            i += 1;
        }
        c.text = lines[from..i].join("\n").trim_end().to_string();
        d.cues.push(c);
    }
    if skipped > 0 {
        d.notes.push(format!(
            "{skipped} lines didn't belong to any subtitle and were left out."
        ));
    }
    d
}
fn rest(lines: &[&str], mut i: usize, starts: &impl Fn(usize) -> bool) -> bool {
    while i < lines.len() && lines[i].trim().is_empty() {
        i += 1;
    }
    i >= lines.len() || starts(i)
}

/// Cue text keeps its codes. `\N` becomes a real line break for editing.
fn ass(text: &str, ssa: bool) -> SubDoc {
    let mut d = SubDoc {
        format: if ssa { "ssa" } else { "ass" }.into(),
        ..Default::default()
    };
    let (mut events, mut count, mut a, mut b) = (false, 10, 1, 2);
    let (mut head, mut foot) = (String::new(), String::new());
    for l in text.lines() {
        let t = l.trim();
        if t.starts_with('[') && t.ends_with(']') {
            let now = t.eq_ignore_ascii_case("[events]");
            if !d.cues.is_empty() || (events && !now) {
                events = now;
                foot += &format!("{l}\n");
                continue;
            }
            events = now;
        }
        let low = t.to_lowercase();
        if events && low.starts_with("format:") {
            let f: Vec<String> = low[7..].split(',').map(|x| x.trim().to_string()).collect();
            count = f.len();
            a = f.iter().position(|x| x == "start").unwrap_or(1);
            b = f.iter().position(|x| x == "end").unwrap_or(2);
        }
        if events && low.starts_with("dialogue:") {
            let v: Vec<&str> = t[9..].trim_start().splitn(count.max(3), ',').collect();
            if let (Some(s), Some(e), true) = (
                v.get(a).and_then(|x| time(x)),
                v.get(b).and_then(|x| time(x)),
                v.len() == count,
            ) {
                d.cues.push(Cue {
                    start: s,
                    end: e,
                    text: v[count - 1].replace("\\N", "\n"),
                    extra: v[..count - 1].join(","),
                    name: String::new(),
                });
                continue;
            }
        }
        if d.cues.is_empty() {
            head += &format!("{l}\n");
        } else {
            foot += &format!("{l}\n");
        }
    }
    d.header = head.trim_end().to_string();
    d.footer = foot.trim_end().to_string();
    d
}

pub fn parse(text: &str, format: &str) -> SubDoc {
    if text.to_lowercase().contains("[events]") {
        return ass(text, format == "ssa");
    }
    blocks(text, text.trim_start().starts_with("WEBVTT"))
}

/// Reads a subtitle file, or one track of a media file.
pub fn read(
    e: &Engine,
    path: &str,
    stream: Option<&StreamInfo>,
    cancel: &Arc<Cancel>,
) -> Res<SubDoc> {
    let ext = Path::new(path)
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or("")
        .to_lowercase();
    if stream.is_some_and(|s| s.image) || ["sup", "idx"].contains(&ext.as_str()) {
        return Err(AppError::new("These subtitles are stored as pictures, not text, so they can't be edited or drawn here. They can still be kept, moved or extracted."));
    }
    let direct = ["srt", "vtt", "ass", "ssa"].contains(&ext.as_str());
    let (raw, format) = if direct {
        let size = std::fs::metadata(path).map_or(0, |m| m.len());
        if size > LIMIT {
            return Err(AppError::new("This subtitle file is too large to open."));
        }
        let b = std::fs::read(path)
            .map_err(|x| AppError::with("This file couldn't be read.", x.to_string()))?;
        (b, ext)
    } else {
        let s = stream.ok_or_else(|| AppError::new("Choose a subtitle track."))?;
        let (how, mux): (&[&str], &str) = match s.codec.as_str() {
            "ass" | "ssa" => (&["-c:s", "copy"], "ass"),
            "webvtt" => (&["-c:s", "copy"], "webvtt"),
            "subrip" => (&["-c:s", "copy"], "srt"),
            _ => (&["-c:s", "srt"], "srt"),
        };
        let mut a: Vec<String> = ["-v", "error", "-nostdin"].map(String::from).into();
        a.extend(LOCAL_ONLY.map(String::from));
        a.extend([
            "-i".into(),
            path.into(),
            "-map".into(),
            format!("0:{}", s.index),
        ]);
        a.extend(how.iter().map(|x| x.to_string()));
        a.extend(["-f".into(), mux.into(), "pipe:1".into()]);
        let (b, f) = quick(&e.ffmpeg, &a, cancel, 900, LIMIT)?;
        if cancel.is_cancelled() {
            return Err(AppError::new("Cancelled"));
        }
        if !f.ok {
            return Err(AppError::with(
                "These subtitles couldn't be read.",
                f.stderr,
            ));
        }
        (b, if mux == "webvtt" { "vtt" } else { mux }.into())
    };
    let (text, note) = decode(&raw);
    let mut d = parse(&text, &format);
    if d.cues.is_empty() && direct && !text.trim().is_empty() {
        return Err(AppError::new(
            "No subtitles were found in this file. Check that it isn't damaged.",
        ));
    }
    d.notes.extend(note);
    Ok(d)
}

/* Writing ----------------------------------------------------------------- */
pub fn check(d: &SubDoc) -> Res<()> {
    if d.cues.is_empty() {
        return Err(AppError::new("There are no subtitles to save."));
    }
    let bad =
        |c: &Cue| !c.start.is_finite() || !c.end.is_finite() || c.start < 0.0 || c.end <= c.start;
    match d.cues.iter().position(bad) {
        Some(i) => Err(AppError::new(format!(
            "Subtitle {} ends before it starts. Correct its times first.",
            i + 1
        ))),
        None => Ok(()),
    }
}
fn is_ass(f: &str) -> bool {
    f == "ass" || f == "ssa"
}
/// Colours, fonts or positions that a simpler format can't hold.
pub fn styled(d: &SubDoc) -> bool {
    is_ass(&d.format) || (d.format == "vtt" && d.header.contains("STYLE"))
}
/// Basic bold, italic and underline survive in both directions. Everything else needs ASS.
fn plain(text: &str) -> String {
    let (mut out, mut rest) = (String::new(), text);
    let mut open: Vec<char> = vec![];
    while let Some(i) = rest.find('{') {
        out += &rest[..i];
        let Some(n) = rest[i..].find('}') else {
            out += &rest[i..];
            rest = "";
            break;
        };
        for t in rest[i + 1..i + n].split('\\').skip(1) {
            let (Some(k), v) = (t.chars().next(), t.get(1..).unwrap_or("")) else {
                continue;
            };
            if !"biu".contains(k) || !v.chars().all(|c| c.is_ascii_digit()) {
                continue;
            }
            let on = !["", "0"].contains(&v);
            if on && !open.contains(&k) {
                open.push(k);
                let _ = write!(out, "<{k}>");
            } else if !on {
                if let Some(p) = open.iter().position(|o| *o == k) {
                    open.remove(p);
                    let _ = write!(out, "</{k}>");
                }
            }
        }
        rest = &rest[i + n + 1..];
    }
    out += rest;
    for k in open.into_iter().rev() {
        let _ = write!(out, "</{k}>");
    }
    out.replace("\\n", "\n").replace("\\h", "\u{a0}")
}
fn coded(text: &str) -> String {
    let (mut out, mut rest) = (String::new(), text);
    // SRT files sometimes carry ASS codes such as {\an8}, which stay valid here.
    while let Some(i) = rest.find('<') {
        out += &rest[..i];
        let Some(n) = rest[i..].find('>') else { break };
        let t = rest[i + 1..i + n].trim().to_lowercase();
        match t.as_str() {
            "b" | "i" | "u" => {
                let _ = write!(out, "{{\\{t}1}}");
            }
            "/b" | "/i" | "/u" => {
                let _ = write!(out, "{{\\{}0}}", &t[1..]);
            }
            "/font" => out += "{\\c}",
            t if t.starts_with("font") => {
                if let Some(c) = t.split("color=").nth(1) {
                    let c = c.trim_start_matches(['"', '\'']).trim_start_matches('#');
                    if let Some(c) = c
                        .get(..6)
                        .filter(|c| c.chars().all(|x| x.is_ascii_hexdigit()))
                    {
                        let _ = write!(out, "{{\\c&H{}{}{}&}}", &c[4..6], &c[2..4], &c[..2]);
                    }
                }
            }
            t if t.starts_with(['/', 'c', 'v', 'l', 'r'])
                || t.starts_with(|c: char| c.is_ascii_digit()) => {}
            _ => out += &rest[i..=i + n],
        }
        rest = &rest[i + n + 1..];
    }
    out += rest;
    out.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", "\u{a0}")
        .replace("&amp;", "&")
}
/// Words without any codes, for glyph checks.
pub fn words(text: &str) -> String {
    let (mut out, mut skip) = (String::new(), 0u32);
    for c in coded(text).chars() {
        match c {
            '{' => skip += 1,
            '}' => skip = skip.saturating_sub(1),
            c if skip == 0 => out.push(c),
            _ => {}
        }
    }
    out
}
const EVENTS: &str =
    "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text";
const STYLES: &str = "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding";
const BLANK: &str = "0,0:00:00.00,0:00:00.00,Default,,0,0,0,";

fn events(d: &SubDoc) -> String {
    let fmt = d
        .header
        .lines()
        .rev()
        .find(|l| l.to_lowercase().trim_start().starts_with("format:"))
        .unwrap_or("format: layer, start, end")
        .to_lowercase();
    let f: Vec<&str> = fmt["format:".len()..].split(',').map(str::trim).collect();
    let at = |k: &str, d: usize| f.iter().position(|x| *x == k).unwrap_or(d);
    let (a, b) = (at("start", 1), at("end", 2));
    let base = d
        .cues
        .iter()
        .find(|c| c.extra.matches(',').count() + 2 == f.len())
        .map_or(BLANK, |c| c.extra.as_str());
    let mut s = String::new();
    for c in &d.cues {
        let own = c.extra.matches(',').count() + 2 == f.len();
        let mut v: Vec<String> = if own { &c.extra } else { base }
            .split(',')
            .map(String::from)
            .collect();
        for (i, t) in [(a, c.start), (b, c.end)] {
            if let Some(x) = v.get_mut(i) {
                *x = short(t);
            }
        }
        let _ = writeln!(
            s,
            "Dialogue: {},{}",
            v.join(","),
            c.text.replace('\n', "\\N")
        );
    }
    s
}
pub fn write(d: &SubDoc, format: &str) -> String {
    let mut s = String::new();
    let text = |c: &Cue| {
        if is_ass(&d.format) {
            plain(&c.text)
        } else {
            c.text.clone()
        }
    };
    match format {
        "ass" | "ssa" if is_ass(&d.format) => {
            s = format!("{}\n{}", d.header, events(d));
            if !d.footer.is_empty() {
                s += &d.footer;
                s.push('\n');
            }
        }
        "ass" | "ssa" => return styled_ass(d, &Style::default(), 1920, 1080),
        "vtt" => {
            if d.format == "vtt" && !d.header.is_empty() {
                s += &d.header;
            } else {
                s += "WEBVTT";
            }
            s += "\n\n";
            for c in &d.cues {
                if !c.name.is_empty() {
                    let _ = writeln!(s, "{}", c.name);
                }
                let set = if d.format == "vtt" && !c.extra.is_empty() {
                    format!(" {}", c.extra)
                } else {
                    String::new()
                };
                let body = strip_codes(&text(c));
                let _ = writeln!(
                    s,
                    "{} --> {}{set}\n{}\n",
                    stamp(c.start, '.'),
                    stamp(c.end, '.'),
                    tight(&body)
                );
            }
        }
        _ => {
            for (i, c) in d.cues.iter().enumerate() {
                let body = if d.format == "vtt" {
                    back(&coded(&text(c)))
                } else {
                    text(c)
                };
                let _ = writeln!(
                    s,
                    "{}\n{} --> {}\n{}\n",
                    i + 1,
                    stamp(c.start, ','),
                    stamp(c.end, ','),
                    tight(&body)
                );
            }
        }
    }
    s
}
fn back(t: &str) -> String {
    plain(t)
}
/// An empty line would end the cue early.
fn tight(t: &str) -> String {
    t.lines()
        .map(|l| if l.trim().is_empty() { "\u{a0}" } else { l })
        .collect::<Vec<_>>()
        .join("\n")
}
fn strip_codes(t: &str) -> String {
    let mut s = String::new();
    let mut rest = t;
    while let Some(i) = rest.find("{\\") {
        s += &rest[..i];
        match rest[i..].find('}') {
            Some(n) => rest = &rest[i + n + 1..],
            None => break,
        }
    }
    s + rest
}

/* Drawing ----------------------------------------------------------------- */
/// #rrggbb to the order ASS uses, with 0 as opaque.
pub fn color(c: &str, opacity: f64) -> String {
    let h = c.trim_start_matches('#');
    let h = if h.len() == 6 && h.chars().all(|x| x.is_ascii_hexdigit()) {
        h
    } else {
        "ffffff"
    };
    let a = ((1.0 - (opacity / 100.0).clamp(0.0, 1.0)) * 255.0).round() as u8;
    format!("&H{a:02X}{}{}{}", &h[4..6], &h[2..4], &h[..2]).to_uppercase()
}
/// A complete ASS file in one look, sized for the finished picture.
pub fn styled_ass(d: &SubDoc, st: &Style, w: u32, h: u32) -> String {
    let base = f64::from(w.min(h));
    let size = (base * st.size.clamp(1.0, 30.0) / 100.0).max(6.0);
    let font: String = st.font.chars().filter(|c| *c != ',' && *c >= ' ').collect();
    let (outline, border, edge) = if st.background {
        (
            size * 0.18,
            3,
            color(&st.background_color, st.background_opacity),
        )
    } else {
        (
            size * st.outline.clamp(0.0, 30.0) / 100.0,
            1,
            color(&st.outline_color, 100.0),
        )
    };
    let shadow = if st.background {
        0.0
    } else {
        size * st.shadow.clamp(0.0, 30.0) / 100.0
    };
    let pos = if (1..=9).contains(&st.position) {
        st.position
    } else {
        2
    };
    let mut s = format!(
        "[Script Info]\nScriptType: v4.00+\nPlayResX: {w}\nPlayResY: {h}\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n{STYLES}\nStyle: Default,{font},{size:.1},{},&H000000FF,{edge},{},{},0,0,0,100,100,0,0,{border},{outline:.2},{shadow:.2},{pos},{mh},{mh},{:.0},1\n\n{EVENTS}\n",
        color(&st.color, 100.0),
        color("#000000", 50.0),
        if st.bold { -1 } else { 0 },
        f64::from(h) * st.margin_v.clamp(0.0, 45.0) / 100.0,
        mh = (f64::from(w) * st.margin_h.clamp(0.0, 45.0) / 100.0).round(),
    );
    for c in &d.cues {
        let t = if is_ass(&d.format) {
            plain(&c.text)
        } else {
            c.text.clone()
        };
        let _ = writeln!(
            s,
            "Dialogue: 0,{},{},Default,,0,0,0,,{}",
            short(c.start),
            short(c.end),
            coded(&t).replace('\n', "\\N")
        );
    }
    s
}
/// The subtitles as they fall on a video made of these parts, one after another.
pub fn remap(d: &SubDoc, parts: &[(f64, f64)]) -> SubDoc {
    let (mut at, mut cues) = (0.0, vec![]);
    for (a, b) in parts {
        for c in &d.cues {
            let (s, e) = (c.start.max(*a), c.end.min(*b));
            if e - s > 0.01 {
                cues.push(Cue {
                    start: s - a + at,
                    end: e - a + at,
                    ..c.clone()
                });
            }
        }
        at += b - a;
    }
    SubDoc { cues, ..d.clone() }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn text_survives_a_round_trip() {
        let srt = "1\n00:00:01,000 --> 00:00:02,500\nനമസ്കാരം\nലോകം\n\n2\n00:00:03,000 --> 00:00:04,000\n<i>Hi</i> {\\an8}there\n\n";
        let d = parse(srt, "srt");
        assert_eq!((d.cues.len(), write(&d, "srt").as_str()), (2, srt));
        let vtt = "WEBVTT\n\nSTYLE\n::cue { color: red }\n\nintro\n00:00:01.000 --> 00:00:02.000 align:start\n<b>A</b>\n\n00:00:03.000 --> 00:00:04.000\nB\n\n";
        let d = parse(vtt, "vtt");
        assert_eq!(write(&d, "vtt"), vtt);
        let ass = "[Script Info]\nTitle: x\n\n[V4+ Styles]\nFormat: Name\nStyle: Big\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 3,0:00:01.00,0:00:02.00,Big,Me,1,2,3,fx,{\\pos(1,2)\\b1}Hi, there\\Nyou\nComment: 0,0:00:00.00,0:00:01.00,Big,,0,0,0,,note\n";
        let d = parse(ass, "ass");
        assert_eq!(
            (write(&d, "ass").as_str(), d.cues[0].text.as_str()),
            (ass, "{\\pos(1,2)\\b1}Hi, there\nyou")
        );
        assert_eq!(
            write(&d, "srt"),
            "1\n00:00:01,000 --> 00:00:02,000\n<b>Hi, there\nyou</b>\n\n"
        );
        assert_eq!(
            parse(
                "1\n00:00:01,000 --> 00:00:02,000\na\n\nb\n\n2\n00:00:03,000 --> 00:00:04,000\nc",
                "srt"
            )
            .cues[0]
                .text,
            "a\n\nb"
        );
    }
}
