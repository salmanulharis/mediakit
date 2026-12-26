//! The Stream Manager, single tracks as files, and text files. Tracks are copied whenever the new file can hold them.
use super::{plan::*, subs, video::*, Engine};
use crate::domain::*;
use std::sync::Arc;

/// File types that hold only sound, besides the video containers.
const SOUND: [&str; 7] = ["mp3", "m4a", "flac", "ogg", "opus", "wav", "mka"];
const CHAPTERS: [&str; 9] = [
    "mkv", "mka", "webm", "mp4", "m4v", "mov", "m4a", "mp3", "opus",
];
const COVERS: [&str; 8] = ["mkv", "mka", "mp4", "m4v", "mov", "m4a", "mp3", "flac"];
/// Details each family of files is known to keep.
fn keeps(id: &str, key: &str) -> bool {
    match id {
        "mkv" | "mka" | "webm" | "flac" | "ogg" | "opus" => true,
        "wav" => [
            "title",
            "artist",
            "album",
            "date",
            "genre",
            "comment",
            "copyright",
            "track",
        ]
        .contains(&key),
        "mp3" => true,
        _ => [
            "title",
            "artist",
            "album",
            "album_artist",
            "composer",
            "genre",
            "date",
            "comment",
            "copyright",
            "track",
            "disc",
            "description",
            "synopsis",
            "show",
            "episode_id",
            "network",
            "lyrics",
            "grouping",
        ]
        .contains(&key),
    }
}
fn own(m: &MediaInfo) -> String {
    let ext = m.name.rsplit('.').next().unwrap_or("").to_lowercase();
    if SOUND.contains(&ext.as_str()) {
        ext
    } else if m.has(Kind::Video) {
        target(m).0
    } else {
        "mka".into()
    }
}
fn holds(id: &str, c: Option<&Container>, s: &StreamInfo) -> Fit {
    match c {
        Some(c) => fit(id, c, s),
        None => match s.kind {
            Some(Kind::Audio) if id == "mka" || s.native_ext.as_deref() == Some(id) => Fit::Copy,
            Some(Kind::Audio) => Fit::Audio,
            Some(Kind::Cover) if COVERS.contains(&id) => Fit::Copy,
            Some(Kind::Subtitle | Kind::Attachment) if id == "mka" => Fit::Copy,
            _ => Fit::No,
        },
    }
}
/// Moves a track in time without decoding it. What would fall before the start is dropped or shortened.
fn shift(ms: i64, text: bool) -> String {
    let d = ms.unsigned_abs() as f64 / 1000.0;
    match (ms > 0, text) {
        (true, _) => format!("setts=ts=TS+{d}/TB"),
        (false, false) => format!("noise=drop='lt(pts*tb\\,{d})',setts=ts=TS-{d}/TB"),
        (false, true) => format!("noise=drop='lte((pts+duration)*tb\\,{d})',setts=ts=max(0\\,TS-{d}/TB):duration=min(DURATION\\,PTS+DURATION-{d}/TB)"),
    }
}
pub fn ffmeta(list: &[Chapter]) -> String {
    let esc = |t: &str| {
        t.chars()
            .flat_map(|c| {
                if "=;#\\\n".contains(c) {
                    vec!['\\', c]
                } else {
                    vec![c]
                }
            })
            .collect::<String>()
    };
    let mut s = ";FFMETADATA1\n".to_string();
    for c in list {
        s += &format!(
            "[CHAPTER]\nTIMEBASE=1/1000\nSTART={:.0}\nEND={:.0}\ntitle={}\n",
            c.start * 1000.0,
            c.end * 1000.0,
            esc(&c.title)
        );
    }
    s
}
fn ordered(list: &[Chapter], total: Option<f64>) -> Res<Vec<Chapter>> {
    let mut v = list.to_vec();
    if v.iter().any(|c| !c.start.is_finite() || c.start < 0.0) {
        return err("A chapter has no valid start time.");
    }
    v.sort_by(|a, b| a.start.total_cmp(&b.start));
    for i in 0..v.len() {
        let next = v
            .get(i + 1)
            .map(|c| c.start)
            .or(total.filter(|t| *t > v[i].start))
            .unwrap_or(v[i].start + 1.0);
        if next <= v[i].start {
            return err(format!("Two chapters start at {}.", clock(v[i].start)));
        }
        // Chapters without their own end last until the next one.
        if !(v[i].end > v[i].start && v[i].end <= next) {
            v[i].end = next;
        }
        if total.is_some_and(|t| v[i].start >= t) {
            return err(format!(
                "The chapter at {} starts after the end of the file.",
                clock(v[i].start)
            ));
        }
    }
    Ok(v)
}

/// `info` has one entry per item, and the cover picture last when there is one.
pub fn arrange(e: &Engine, m: &MediaInfo, info: &[Arc<MediaInfo>], l: &Layout) -> Res<Built> {
    let id = if l.container.is_empty() {
        own(m)
    } else {
        l.container.clone()
    };
    let c = container(&id);
    if c.is_none() && !SOUND.contains(&id.as_str()) {
        return err("Choose a file type.");
    }
    let name = c
        .as_ref()
        .map_or(id.to_uppercase(), |c| c.label.to_string());
    let ext = if id == "mp4" && m.name.to_lowercase().ends_with(".m4v") {
        "m4v".into()
    } else {
        id.clone()
    };
    let mp4 = ["mp4", "mov", "m4a"].contains(&id.as_str());
    let total = m.duration;
    let room = |s: &StreamInfo| match &c {
        Some(c) => no_room(c, s),
        None => format!("{name} can't hold this track"),
    };
    let mut b = Builder::new(m);
    b.mkv = ["mkv", "mka"].contains(&id.as_str());
    let (mut paths, mut meta, mut flags, mut files, mut needs) = (
        vec![m.path.clone()],
        vec![],
        vec![],
        vec![],
        Needs::default(),
    );
    let (mut blocked, mut warnings, mut size, mut end) = (None, vec![], 0.0, 0.0f64);
    let (mut styled, mut converted) = (false, false);
    let mut sound = 0;
    for (n, (it, i)) in l.items.iter().zip(info).enumerate() {
        let mut s = i
            .streams
            .iter()
            .find(|s| s.index == it.stream)
            .ok_or_else(|| AppError::new(format!("A track of {} is missing.", i.name)))?
            .clone();
        if it.doc.is_some() && !s.is(Kind::Subtitle) {
            // Subtitles written from nothing have no track to start from.
            s = StreamInfo {
                kind: Some(Kind::Subtitle),
                codec: "subrip".into(),
                ..Default::default()
            };
        }
        if s.is(Kind::Cover) && l.cover.is_some() {
            b.lanes.push(noted(
                lane(i, &s, Outcome::Remove),
                "Replaced by the new picture",
            ));
            continue;
        }
        let external = it.path.is_some();
        /* Where it's read from */
        let input = if let Some(d) = &it.doc {
            subs::check(d)?;
            let ass = ["ass", "ssa"].contains(&d.format.as_str());
            // Matroska can keep the styles, everything else starts from plain text.
            let f = if ass && b.mkv {
                d.format.as_str()
            } else if d.format == "vtt" && id == "webm" {
                "vtt"
            } else {
                "srt"
            };
            styled |= subs::styled(d) && f == "srt";
            let file = format!("sub{n}.{f}");
            files.push((file.clone(), subs::write(d, f)));
            b.input(&[], &file);
            s.codec = match f {
                "ass" | "ssa" => "ass",
                "vtt" => "webvtt",
                _ => "subrip",
            }
            .into();
            s.index = 0;
            paths.push(String::new());
            paths.len() - 1
        } else {
            let p = it.path.as_ref().unwrap_or(&m.path);
            paths.iter().position(|x| x == p).unwrap_or_else(|| {
                b.input(&[], p);
                paths.push(p.clone());
                paths.len() - 1
            })
        };
        let title = it.title.trim();
        let mut ln = lane(
            i,
            &s,
            if external {
                Outcome::Add
            } else {
                Outcome::Copy
            },
        );
        ln.id = format!("i{n}");
        if !title.is_empty() && !s.is(Kind::Video) {
            ln.label = title.into();
        } else if !it.lang.is_empty() && it.lang != "und" && !s.is(Kind::Video) {
            ln.label = lang_name(&it.lang);
        }
        /* What happens to it */
        let at = b.expect.len();
        let fits = holds(&id, c.as_ref(), &s);
        let audio = s.is(Kind::Audio);
        let mut stop = |b: &mut Builder, mut ln: Lane, why: String| {
            ln.outcome = Outcome::Blocked;
            ln.note = Some(why.clone());
            blocked.get_or_insert(format!("{why}. Convert it, remove it, or choose MKV."));
            b.lanes.push(ln);
        };
        let slot;
        if audio && !it.convert.is_empty() {
            let o = AudioOpts {
                format: it.convert.clone(),
                kbps: if it.kbps > 0 {
                    it.kbps
                } else if s.channels.unwrap_or(2) > 2 {
                    320
                } else {
                    192
                },
                rate: 0,
                channels: 0,
                depth: 0,
            };
            let mut x = encode(e, &s, &o, sound)?;
            let made = StreamInfo {
                codec: x.codec.clone(),
                native_ext: Some(x.ext.into()),
                ..s.clone()
            };
            if holds(&id, c.as_ref(), &made) != Fit::Copy {
                stop(
                    &mut b,
                    ln,
                    format!("{name} can't hold {} audio", codec_name(&x.codec)),
                );
                continue;
            }
            if it.offset_ms != 0 {
                let d = it.offset_ms as f64 / 1000.0;
                let f = if d > 0.0 {
                    format!("adelay={}:all=1", it.offset_ms)
                } else {
                    format!("atrim=start={},asetpts=PTS-STARTPTS", -d)
                };
                x.filter = Some(
                    [
                        Some("aresample=async=1:first_pts=0".to_string()),
                        Some(f),
                        x.filter.take(),
                    ]
                    .into_iter()
                    .flatten()
                    .collect::<Vec<_>>()
                    .join(","),
                );
            }
            slot = b.convert(input, &s, &x);
            ln.outcome = Outcome::Convert;
            ln.note = Some(x.label);
            size += bytes(x.kbps, total.unwrap_or(0.0));
            converted = true;
        } else if s.is(Kind::Subtitle)
            && !s.image
            && (fits == Fit::Text
                || (!it.convert.is_empty()
                    && c.as_ref()
                        .is_some_and(|c| !c.text.0.is_empty() && c.text.0 != s.codec)))
        {
            let t = c.as_ref().unwrap().text;
            slot = b.map(input, &s, t.0, None, None);
            b.codecs.extend([format!("-c:s:{slot}"), t.1.into()]);
            styled |= ["ass", "ssa"].contains(&s.codec.as_str());
            ln.outcome = Outcome::Convert;
            ln.word = Some(format!("To {}", codec_name(t.0)));
        } else if fits == Fit::Copy {
            slot = b.copy(input, &s);
            size += size_of(&s, total.unwrap_or(0.0));
        } else {
            needs.audio |= fits == Fit::Audio;
            needs.other |= fits == Fit::No;
            stop(&mut b, ln, room(&s));
            continue;
        }
        if external {
            ln.word.get_or_insert("Added".into());
        }
        if audio {
            sound += 1;
        }
        if b.expect.len() == at {
            b.lanes.push(ln);
            continue; // a cover kept as an attached file
        }
        /* Its details */
        if s.is(Kind::Audio) || s.is(Kind::Subtitle) || s.is(Kind::Video) {
            let mut set =
                |k: &str, v: &str| meta.extend([format!("-metadata:s:{at}"), format!("{k}={v}")]);
            set(
                "language",
                if it.lang.is_empty() { "und" } else { &it.lang },
            );
            set("title", title);
            if mp4 {
                set(
                    "handler_name",
                    if title.is_empty() {
                        match s.kind {
                            Some(Kind::Audio) => "SoundHandler",
                            Some(Kind::Video) => "VideoHandler",
                            _ => "SubtitleHandler",
                        }
                    } else {
                        title
                    },
                );
            }
            let mut f: Vec<String> = s
                .flags
                .iter()
                .filter(|f| !["default", "forced"].contains(&f.as_str()))
                .cloned()
                .collect();
            if it.is_default {
                f.push("default".into());
            }
            if it.forced {
                f.push("forced".into());
            }
            flags.extend([
                format!("-disposition:{at}"),
                if f.is_empty() {
                    "0".into()
                } else {
                    f.join("+")
                },
            ]);
        }
        if it.offset_ms != 0 && (audio || s.is(Kind::Subtitle)) {
            if !(audio && !it.convert.is_empty()) {
                flags.extend([
                    format!("-bsf:{}:{slot}", if audio { "a" } else { "s" }),
                    shift(it.offset_ms, !audio),
                ]);
            }
            let t = format!(
                "Starts {} ms {}",
                it.offset_ms.abs(),
                if it.offset_ms > 0 { "later" } else { "earlier" }
            );
            ln.note = Some(ln.note.map_or(t.clone(), |n| format!("{n}. {t}")));
        }
        if audio || s.is(Kind::Video) {
            end = end.max(
                s.duration.or(i.duration).unwrap_or(0.0)
                    + if audio {
                        it.offset_ms as f64 / 1000.0
                    } else {
                        0.0
                    },
            );
        }
        b.lanes.push(ln);
    }
    let used = |x: &StreamInfo| {
        l.items.iter().any(|it| {
            (it.path.is_none() || it.path.as_ref() == Some(&m.path)) && it.stream == x.index
        })
    };
    let gone: Vec<&StreamInfo> = m.streams.iter().filter(|x| !used(x)).collect();
    for x in &gone {
        b.lanes.push(lane(m, x, Outcome::Remove));
    }
    if b.expect.is_empty() && blocked.is_none() {
        blocked = Some("Keep at least one track.".into());
    }
    let mut changes = vec![];
    let new = l.items.iter().filter(|i| i.path.is_some()).count();
    for (n, one, many) in [
        (gone.len(), "Leave out 1 track", "Leave out {} tracks"),
        (new, "Add 1 track", "Add {} tracks"),
    ] {
        if n > 0 {
            changes.push(if n == 1 {
                one.into()
            } else {
                many.replace("{}", &n.to_string())
            });
        }
    }

    /* Cover */
    let mut cover_args = vec![];
    if let (Some(p), Some(i)) = (&l.cover, info.last()) {
        let pic = i
            .streams
            .iter()
            .find(|s| s.is(Kind::Video) || s.is(Kind::Cover))
            .ok_or_else(|| AppError::new("Choose a picture for the cover."))?;
        let ready = ["mjpeg", "png"].contains(&pic.codec.as_str());
        if !COVERS.contains(&id.as_str()) {
            blocked = Some(format!("{name} can't hold cover art."));
        } else if b.mkv {
            if !ready {
                return err("Choose a JPEG or PNG picture for the cover.");
            }
            let (x, t) = if pic.codec == "png" {
                ("png", "png")
            } else {
                ("jpg", "jpeg")
            };
            let at = b.count[3];
            cover_args = vec![
                "-attach".into(),
                p.clone(),
                format!("-metadata:s:t:{at}"),
                format!("mimetype=image/{t}"),
                format!("-metadata:s:t:{at}"),
                format!("filename=cover.{x}"),
            ];
        } else {
            b.input(&[], p);
            paths.push(p.clone());
            let s = StreamInfo {
                kind: Some(Kind::Cover),
                codec: if ready {
                    pic.codec.clone()
                } else {
                    "mjpeg".into()
                },
                index: pic.index,
                ..Default::default()
            };
            let n = b.copy(paths.len() - 1, &s);
            if !ready {
                b.codecs.extend([
                    format!("-c:v:{n}"),
                    "mjpeg".into(),
                    format!("-q:v:{n}"),
                    "2".into(),
                ]);
            }
        }
        changes.push("Use a new cover picture".into());
    }

    /* Chapters */
    let can = CHAPTERS.contains(&ext.as_str());
    let list = match &l.chapters {
        None => m.chapter_list.clone(),
        Some(v) => ordered(v, total)?,
    };
    let mut chapters = "0".to_string();
    if !list.is_empty() && !can {
        if l.chapters.is_some() {
            blocked = Some(format!(
                "{name} can't hold chapters. Remove them, or choose MKV, MP4 or MP3."
            ));
        } else {
            warnings.push(format!("{name} can't hold chapters, so they're left out."));
        }
        chapters = "-1".into();
    } else if l.chapters.is_some() {
        if list.is_empty() {
            chapters = "-1".into();
            if m.chapters > 0 {
                changes.push("Remove chapters".into());
            }
        } else {
            files.push(("chapters.txt".into(), ffmeta(&list)));
            b.input(&strs(&["-f", "ffmetadata"]), "chapters.txt");
            chapters = paths.len().to_string();
            if list != m.chapter_list {
                changes.push(format!(
                    "Save {} chapter{}",
                    list.len(),
                    if list.len() == 1 { "" } else { "s" }
                ));
            }
        }
    }

    /* Details */
    let mut extra = strs(&[
        "-map_metadata",
        if l.clear { "-1" } else { "0" },
        "-map_chapters",
    ]);
    extra.push(chapters);
    if l.clear {
        extra.extend(strs(&["-fflags", "+bitexact"]));
        changes.push("Remove stored details".into());
        warnings.push("This removes the details listed here. The tracks themselves, attached files and cover pictures can still carry information, such as the name of the encoder.".into());
    }
    let mut lost = vec![];
    for (k, v) in &l.tags {
        let k: String = k
            .trim()
            .to_lowercase()
            .chars()
            .filter(|c| *c != '=' && !c.is_control())
            .collect();
        if k.is_empty() {
            continue;
        }
        if !v.trim().is_empty() && !keeps(&id, &k) {
            lost.push(k.replace('_', " "));
        }
        let v = v.trim();
        extra.extend(["-metadata".into(), format!("{k}={v}")]);
        // Ogg files keep these on the track.
        if ["ogg", "opus"].contains(&id.as_str()) {
            extra.extend(["-metadata:s:a:0".into(), format!("{k}={v}")]);
        }
    }
    let edits = l
        .tags
        .iter()
        .filter(|(k, v)| m.tags.get(*k).map(String::as_str).unwrap_or("") != v.trim())
        .count();
    if edits > 0 {
        changes.push(format!(
            "Change {edits} detail{}",
            if edits == 1 { "" } else { "s" }
        ));
    }
    if !lost.is_empty() {
        warnings.push(format!("{name} may not keep: {}.", lost.join(", ")));
    }
    if styled {
        warnings.push("Fonts, colours and positions of the subtitles are lost in this format. The words and times stay. MKV keeps everything.".into());
    }
    extra.extend(meta);
    extra.extend(flags);
    extra.extend(hevc_tag(m, &id));
    extra.extend(cover_args);
    if ext == "mp3" {
        extra.extend(strs(&["-id3v2_version", "3"]));
    }
    extra.extend(faststart(&ext));
    if changes.is_empty() {
        changes.push("Copy tracks without re-encoding".into());
    }
    let quality = if blocked.is_some() && (needs.audio || needs.other) {
        Quality {
            tone: "blocked",
            title: "Some tracks don't fit".into(),
            text: format!("{name} can't hold every track. Convert or remove them, or use MKV."),
        }
    } else if converted {
        Quality {
            tone: "info",
            title: "Some sound is converted".into(),
            text: "Everything else is copied exactly as it is.".into(),
        }
    } else {
        original("Every track is copied exactly as it is, without re-encoding.")
    };
    needs.use_mkv = needs.other || needs.audio;
    let len = if end > 0.0 { Some(end) } else { total };
    let expected = can.then_some(list.len());
    let (args, streams, lanes, copy) = b.finish(&ext, extra, None);
    Ok(Built {
        args,
        expect: Expect {
            streams,
            duration: len,
            strict: false,
            chapters: expected,
            ..Default::default()
        },
        lanes,
        quality,
        ext,
        size: if gone.is_empty() && !converted {
            m.size as f64
        } else {
            size
        },
        duration: len,
        total: len,
        blocked,
        needs,
        copy,
        files,
        changes,
        warnings,
        suffix: Some(" - edited".into()),
        ..Default::default()
    })
}

/// One track by itself. Sound has its own tool with more formats.
pub fn single(m: &MediaInfo, index: u32, format: &str) -> Res<Built> {
    let s = m
        .streams
        .iter()
        .find(|s| s.index == index)
        .ok_or_else(|| AppError::new("Choose a track."))?;
    let mut b = Builder::new(m);
    let (mut before, mut warnings) = (vec![], vec![]);
    let mut expect = Expect {
        raw: true,
        ..Default::default()
    };
    let mut outcome = Outcome::Copy;
    let mut name = label(m, s);
    let ext;
    let args = match s.kind {
        Some(Kind::Attachment) => {
            let file = s.attached.as_ref().map_or("attachment", |a| &a.0);
            let (stem, x) = file.rsplit_once('.').unwrap_or((file, "bin"));
            ext = Some(x.to_lowercase())
                .filter(|x| {
                    !x.is_empty() && x.len() < 6 && x.chars().all(|c| c.is_ascii_alphanumeric())
                })
                .unwrap_or("bin".into());
            name = stem.to_string();
            let mut a = vec![format!("-dump_attachment:{index}"), "attached.bin".into()];
            a.extend(strs(&super::LOCAL_ONLY));
            a.extend(["-i".into(), m.path.clone()]);
            let any = m
                .streams
                .iter()
                .find(|x| !x.is(Kind::Attachment) && !x.is(Kind::Data))
                .map_or(0, |x| x.index);
            a.extend(["-map".into(), format!("0:{any}")]);
            a.extend(strs(&["-c", "copy", "-t", "0", "-f", "null", NULL]));
            before.push(Pass {
                args: a,
                weight: 0.5,
            });
            plain("attached.bin")
        }
        Some(Kind::Cover) => {
            ext = if s.codec == "png" { "png" } else { "jpg" }.to_string();
            let mut a = b.inputs.clone();
            a.extend(["-map".into(), format!("0:{index}")]);
            a.extend(strs(&["-c", "copy", "-frames:v", "1", "-f", "image2pipe"]));
            a
        }
        Some(Kind::Subtitle) if s.image => {
            let pgs = s.codec == "hdmv_pgs_subtitle";
            ext = if pgs { "sup" } else { "mks" }.to_string();
            warnings.push("These subtitles are pictures. They're saved as they are and can't be turned into text here.".into());
            b.copy(0, s);
            b.finish(&ext, vec![], None)
                .0
                .into_iter()
                .map(|a| {
                    if pgs && a == "matroska" {
                        "sup".into()
                    } else {
                        a
                    }
                })
                .collect()
        }
        Some(Kind::Subtitle) => {
            let native = match s.codec.as_str() {
                "ass" | "ssa" => "ass",
                "webvtt" => "vtt",
                _ => "srt",
            };
            let want = if ["srt", "vtt", "ass"].contains(&format) {
                format
            } else {
                native
            };
            let (codec, enc, mux) = match want {
                "ass" => ("ass", "ass", "ass"),
                "vtt" => ("webvtt", "webvtt", "webvtt"),
                _ => ("subrip", "srt", "srt"),
            };
            ext = want.to_string();
            let same = s.codec == codec || (codec == "ass" && s.codec == "ssa");
            if native == "ass" && want != "ass" {
                warnings.push("Fonts, colours and positions are lost in this format. The words and times stay.".into());
            }
            if !same {
                outcome = Outcome::Convert;
            }
            let mut a = b.inputs.clone();
            a.extend([
                "-map".into(),
                format!("0:{index}"),
                "-c:s".into(),
                if same { "copy" } else { enc }.into(),
                "-f".into(),
                mux.into(),
            ]);
            expect = Expect {
                streams: vec![Expected {
                    kind: Kind::Subtitle,
                    codec: codec.into(),
                    channels: None,
                    rate: None,
                }],
                ..Default::default()
            };
            a
        }
        Some(Kind::Video) => {
            let (id, x, c) = target(m);
            if fit(&id, &c, s) != Fit::Copy {
                return err(format!("{}.", no_room(&c, s)));
            }
            ext = x;
            b.copy(0, s);
            expect = Expect {
                duration: s.duration.or(m.duration),
                ..Default::default()
            };
            let (a, st, ..) = b.finish(
                &ext,
                strs(&["-map_metadata", "0", "-map_chapters", "-1"]),
                None,
            );
            expect.streams = st;
            a
        }
        _ => return err("This track can't be saved by itself."),
    };
    let len = s.duration.or(m.duration);
    Ok(Built {
        args,
        expect,
        lanes: m
            .streams
            .iter()
            .map(|x| {
                lane(
                    m,
                    x,
                    if x.index == index {
                        outcome
                    } else {
                        Outcome::Remove
                    },
                )
            })
            .collect(),
        quality: if outcome == Outcome::Copy {
            original("This track is copied exactly as it is.")
        } else {
            Quality {
                tone: "info",
                title: "The words and times stay".into(),
                text: "The track is converted to another text format.".into(),
            }
        },
        ext,
        size: if s.is(Kind::Video) {
            size_of(s, len.unwrap_or(0.0))
        } else {
            50_000.0
        },
        duration: len,
        total: len,
        copy: outcome == Outcome::Copy,
        track_label: Some(name),
        before,
        changes: vec!["Save one track by itself".into()],
        warnings,
        suffix: Some(" - track".into()),
        ..Default::default()
    })
}
/// Copies a small file from the work folder byte for byte.
fn plain(file: &str) -> Vec<String> {
    strs(&[
        "-f", "data", "-i", file, "-map", "0", "-c", "copy", "-f", "data",
    ])
}

pub fn text(doc: Option<&SubDoc>, chapters: &[Chapter], format: &str) -> Res<Built> {
    let mut b = Built {
        copy: true,
        expect: Expect {
            raw: true,
            ..Default::default()
        },
        suffix: Some(String::new()),
        ..Default::default()
    };
    let (n, body) = if let Some(d) = doc {
        subs::check(d)?;
        if !["srt", "vtt", "ass", "ssa"].contains(&format) {
            return err("Choose a subtitle format.");
        }
        let ass = |f: &str| f == "ass" || f == "ssa";
        if subs::styled(d) && !ass(format) && format != d.format {
            b.warnings.push("Fonts, colours and positions are lost in this format. Bold, italic and underline stay.".into());
        }
        if ass(&d.format) && ass(format) && d.format != format {
            return err("Save these subtitles in the same ASS version, or as SRT or WebVTT.");
        }
        b.ext = format.into();
        b.changes.push(format!(
            "Save {} subtitles as {}",
            d.cues.len(),
            format.to_uppercase()
        ));
        b.changes.push("Text is stored as UTF-8".into());
        b.lanes.push(Lane {
            id: "text".into(),
            kind: Kind::Subtitle,
            label: "Subtitles".into(),
            detail: format.to_uppercase(),
            outcome: Outcome::Add,
            word: Some("Saved".into()),
            note: None,
            from: 0.0,
            to: 1.0,
        });
        (d.cues.len(), subs::write(d, format))
    } else {
        if chapters.is_empty() {
            return err("There are no chapters to save.");
        }
        let list = ordered(chapters, None)?;
        b.ext = "txt".into();
        b.changes
            .push(format!("Save {} chapters as a text file", list.len()));
        b.lanes.push(Lane {
            id: "text".into(),
            kind: Kind::Data,
            label: "Chapters".into(),
            detail: "Text".into(),
            outcome: Outcome::Add,
            word: Some("Saved".into()),
            note: None,
            from: 0.0,
            to: 1.0,
        });
        let body = if format == "ffmetadata" {
            ffmeta(&list)
        } else {
            // The simple format that MKVToolNix and most tools read.
            list.iter()
                .enumerate()
                .map(|(i, c)| {
                    let ms = (c.start * 1000.0).round() as u64;
                    format!(
                        "CHAPTER{0:02}={1:02}:{2:02}:{3:02}.{4:03}\nCHAPTER{0:02}NAME={5}\n",
                        i + 1,
                        ms / 3_600_000,
                        ms / 60_000 % 60,
                        ms / 1000 % 60,
                        ms % 1000,
                        c.title.replace('\n', " ")
                    )
                })
                .collect()
        };
        (list.len(), body)
    };
    b.quality = original(&format!(
        "{n} entries, saved as text. The source file isn't changed."
    ));
    b.size = body.len() as f64;
    b.files.push(("text.txt".into(), body));
    b.args = plain("text.txt");
    Ok(b)
}
/// Chapters from FFmpeg metadata, the CHAPTER01= format, or lines such as `1:02:03 Title`.
pub fn read_chapters(text: &str) -> Vec<Chapter> {
    let time = |t: &str| -> Option<f64> {
        let p: Vec<&str> = t.trim().split(':').collect();
        if !(2..=3).contains(&p.len()) {
            return None;
        }
        p.iter().try_fold(0.0, |s, x| {
            x.replace(',', ".")
                .parse::<f64>()
                .ok()
                .filter(|n| *n >= 0.0)
                .map(|n| s * 60.0 + n)
        })
    };
    let mut v: Vec<Chapter> = vec![];
    if text.trim_start().starts_with(";FFMETADATA") {
        let (mut on, mut base) = (false, 1e-9);
        for l in text.lines() {
            if l.trim() == "[CHAPTER]" {
                on = true;
                base = 1e-9;
                v.push(Chapter::default());
            } else if l.starts_with('[') {
                on = false;
            } else if let (true, Some((k, x)), Some(c)) = (on, l.split_once('='), v.last_mut()) {
                let n = x.trim().parse::<f64>().unwrap_or(0.0);
                match k.trim().to_uppercase().as_str() {
                    "TIMEBASE" => {
                        if let Some((a, b)) = x.split_once('/') {
                            base = a.trim().parse::<f64>().unwrap_or(1.0)
                                / b.trim().parse::<f64>().unwrap_or(1e9).max(1.0);
                        }
                    }
                    "START" => c.start = n * base,
                    "END" => c.end = n * base,
                    "TITLE" => {
                        let mut t = String::new();
                        let mut esc = false;
                        for ch in x.chars() {
                            if ch == '\\' && !esc {
                                esc = true;
                            } else {
                                t.push(ch);
                                esc = false;
                            }
                        }
                        c.title = t;
                    }
                    _ => {}
                }
            }
        }
        return v;
    }
    for l in text.lines().map(str::trim) {
        if let Some((k, x)) = l
            .split_once('=')
            .filter(|(k, _)| k.to_uppercase().starts_with("CHAPTER"))
        {
            if k.to_uppercase().ends_with("NAME") {
                if let Some(c) = v.last_mut() {
                    c.title = x.trim().into();
                }
            } else if let Some(start) = time(x) {
                v.push(Chapter {
                    start,
                    ..Default::default()
                });
            }
        } else if let Some((t, x)) = l.split_once(char::is_whitespace) {
            if let Some(start) = time(t) {
                v.push(Chapter {
                    start,
                    end: 0.0,
                    title: x.trim_start_matches(['-', ' ', '\u{2013}']).trim().into(),
                });
            }
        }
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chapters_survive_a_round_trip() {
        let v = vec![
            Chapter {
                start: 0.0,
                end: 3.5,
                title: "A=b; #1".into(),
            },
            Chapter {
                start: 3.5,
                end: 9.0,
                title: "ഒന്ന്".into(),
            },
        ];
        assert_eq!(read_chapters(&ffmeta(&v)), v);
        let v = read_chapters("0:00 Start\n1:02:03 - Later on\n");
        assert_eq!(
            (v.len(), v[1].start, v[1].title.as_str()),
            (2, 3723.0, "Later on")
        );
    }
}
