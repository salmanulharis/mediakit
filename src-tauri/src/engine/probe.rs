//! Reads stream details with FFprobe. Only headers are read, never the whole file.
use super::{discover::quick, Engine, LOCAL_ONLY};
use crate::{domain::*, process::Cancel};
use serde_json::Value;
use std::{path::Path, sync::Arc};

/// File type that holds a codec unchanged, plus what the user should know about it.
fn native(codec: &str) -> (&'static str, Option<&'static str>) {
    const RAW: &str = "A raw audio file. Many apps can't play it, and it can't store a title or language. MKA keeps those, and MP3 or M4A plays almost everywhere.";
    match codec {
        "aac" | "alac" => ("m4a", None),
        "mp3" => ("mp3", None),
        "opus" => ("opus", None),
        "vorbis" => ("ogg", None),
        "flac" => ("flac", None),
        "ac3" => ("ac3", Some(RAW)),
        "eac3" => ("eac3", Some(RAW)),
        "dts" => ("dts", Some(RAW)),
        "truehd" => ("thd", Some(RAW)),
        "pcm_u8" | "pcm_s16le" | "pcm_s24le" | "pcm_s32le" | "pcm_f32le" | "pcm_f64le" => ("wav", None),
        "pcm_s16be" | "pcm_s24be" => ("aiff", None),
        _ => ("mka", Some("This audio type needs a Matroska file (MKA). Convert it if your player can't open that.")),
    }
}

fn txt(v: &Value, k: &str) -> Option<String> {
    v[k].as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "unknown" && *s != "N/A")
        .map(str::to_string)
}
fn num(v: &Value, k: &str) -> Option<f64> {
    v[k].as_f64()
        .or_else(|| v[k].as_str().and_then(|s| s.parse().ok()))
        .filter(|n: &f64| n.is_finite() && *n > 0.0)
}
fn tag(v: &Value, k: &str) -> Option<String> {
    v["tags"]
        .as_object()?
        .iter()
        .find(|(n, _)| n.eq_ignore_ascii_case(k))
        .and_then(|(_, v)| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}
/// Details people can read and change. What the file format writes for itself is left out.
fn tags(v: &Value) -> std::collections::BTreeMap<String, String> {
    v["tags"]
        .as_object()
        .into_iter()
        .flatten()
        .filter_map(|(k, v)| Some((k.to_lowercase(), v.as_str()?.trim().to_string())))
        .filter(|(k, v)| {
            !v.is_empty()
                && ![
                    "major_brand",
                    "minor_version",
                    "compatible_brands",
                    "encoder",
                    "duration",
                ]
                .contains(&k.as_str())
        })
        .collect()
}
fn clock(s: &str) -> Option<f64> {
    s.split(':')
        .try_fold(0.0, |t, p| p.parse::<f64>().ok().map(|n| t * 60.0 + n))
        .filter(|n| *n > 0.0)
}
fn ratio(s: &str) -> Option<f64> {
    let (a, b) = s.split_once('/')?;
    Some(a.parse::<f64>().ok()? / b.parse::<f64>().ok()?).filter(|n| n.is_finite() && *n > 0.0)
}

/// Text subtitle files that can be opened by themselves.
pub const SUBS: [&str; 5] = ["srt", "vtt", "ass", "ssa", "sub"];

/// Turn, colour depth and similar facts that decide how a picture must be handled.
fn picture(s: &Value, i: &mut StreamInfo) {
    let sides = || s["side_data_list"].as_array().into_iter().flatten();
    let turn = sides()
        .find_map(|d| d["rotation"].as_f64())
        .or_else(|| tag(s, "rotate").and_then(|r| r.parse::<f64>().ok().map(|r| -r)))
        .unwrap_or(0.0);
    // FFprobe counts anticlockwise.
    i.rotation = ((-turn / 90.0).round() as i64).rem_euclid(4) as u32 * 90;
    i.rate = s["avg_frame_rate"]
        .as_str()
        .filter(|r| ratio(r).is_some())
        .map(String::from);
    i.sar = s["sample_aspect_ratio"]
        .as_str()
        .map(|r| r.replace(':', "/"))
        .and_then(|r| ratio(&r))
        .filter(|r| (r - 1.0).abs() > 0.001);
    i.pix_fmt = txt(s, "pix_fmt");
    i.depth = i.pix_fmt.as_deref().map(|p| {
        [16, 14, 12, 10, 9]
            .into_iter()
            .find(|d| {
                p.ends_with(&format!("{d}le"))
                    || p.ends_with(&format!("{d}be"))
                    || (*d == 10 && (p.starts_with("p010") || p.starts_with("p210")))
            })
            .unwrap_or(8)
    });
    i.transfer = txt(s, "color_transfer");
    i.primaries = txt(s, "color_primaries");
    i.hdr = if sides().any(|d| {
        d["side_data_type"]
            .as_str()
            .is_some_and(|t| t.starts_with("DOVI"))
    }) {
        Some("Dolby Vision".into())
    } else {
        match i.transfer.as_deref() {
            Some("smpte2084") => Some("HDR10".into()),
            Some("arib-std-b67") => Some("HLG".into()),
            _ => None,
        }
    };
    i.interlaced = matches!(s["field_order"].as_str(), Some("tt" | "bb" | "tb" | "bt"));
    if let (Some(w), Some(h)) = (i.width, i.height) {
        let w = (f64::from(w) * i.sar.unwrap_or(1.0)).round() as u32;
        let (w, h) = if i.rotation % 180 == 90 {
            (h, w)
        } else {
            (w, h)
        };
        (i.view_width, i.view_height) = (Some(w), Some(h));
    }
}

fn stream(s: &Value) -> StreamInfo {
    let d = &s["disposition"];
    let on = |k: &str| d[k].as_i64() == Some(1);
    let codec = txt(s, "codec_name").unwrap_or_else(|| "unknown".into());
    let kind = match s["codec_type"].as_str() {
        Some("video") if on("attached_pic") => Kind::Cover,
        Some("video") => Kind::Video,
        Some("audio") => Kind::Audio,
        Some("subtitle") => Kind::Subtitle,
        Some("attachment") => Kind::Attachment,
        _ => Kind::Data,
    };
    let (ext, note) = native(&codec);
    let audio = kind == Kind::Audio;
    let mut i = StreamInfo {
        setup: txt(s, "extradata_hash"),
        index: s["index"].as_u64().unwrap_or(0) as u32,
        kind: Some(kind),
        profile: txt(s, "profile"),
        title: tag(s, "title").or_else(|| {
            (kind == Kind::Attachment)
                .then(|| tag(s, "filename"))
                .flatten()
        }),
        lang: tag(s, "language")
            .filter(|l| l != "und")
            .map(|l| l.to_lowercase()),
        kbps: num(s, "bit_rate")
            .or_else(|| tag(s, "BPS").and_then(|b| b.parse().ok()))
            .map(|b| b / 1000.0),
        channels: num(s, "channels").map(|n| n as u32),
        channel_layout: txt(s, "channel_layout"),
        sample_rate: num(s, "sample_rate").map(|n| n as u32),
        bit_depth: audio
            .then(|| {
                num(s, "bits_per_raw_sample")
                    .or_else(|| num(s, "bits_per_sample"))
                    .map(|n| n as u32)
            })
            .flatten(),
        width: num(s, "width").map(|n| n as u32),
        height: num(s, "height").map(|n| n as u32),
        fps: (kind == Kind::Video)
            .then(|| s["avg_frame_rate"].as_str().and_then(ratio))
            .flatten(),
        is_default: on("default"),
        forced: on("forced"),
        flags: d
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(_, v)| v.as_i64() == Some(1))
            .map(|(k, _)| k.clone())
            .collect(),
        image: matches!(
            codec.as_str(),
            "hdmv_pgs_subtitle" | "dvd_subtitle" | "dvb_subtitle" | "xsub"
        ),
        duration: num(s, "duration").or_else(|| tag(s, "DURATION").and_then(|t| clock(&t))),
        attached: (kind == Kind::Attachment).then(|| {
            (
                tag(s, "filename").unwrap_or_else(|| "attachment".into()),
                tag(s, "mimetype").unwrap_or_else(|| "application/octet-stream".into()),
            )
        }),
        start: num(s, "start_time").unwrap_or(0.0),
        native_ext: audio.then(|| ext.to_string()),
        native_note: if audio {
            note.map(str::to_string)
        } else {
            None
        },
        codec,
        ..Default::default()
    };
    if kind == Kind::Video {
        picture(s, &mut i);
    }
    i
}

fn container(format: &str, brand: Option<String>, ext: &str) -> (String, String) {
    let id = if format.contains("matroska") {
        match ext {
            "webm" => "webm",
            "mka" => "mka",
            _ => "mkv",
        }
    } else if format.contains("mp4") {
        if brand.is_some_and(|b| b.starts_with("qt")) || ext == "mov" {
            "mov"
        } else if ext == "m4a" {
            "m4a"
        } else {
            "mp4"
        }
    } else {
        format.split(',').next().unwrap_or("")
    };
    let label = match id {
        "mkv" => "Matroska (MKV)",
        "mka" => "Matroska audio (MKA)",
        "webm" => "WebM",
        "mp4" => "MP4",
        "m4a" => "MPEG-4 audio (M4A)",
        "mov" => "QuickTime (MOV)",
        "mpegts" => "MPEG transport stream",
        "avi" => "AVI",
        "asf" => "Windows Media",
        other => return (id.into(), other.to_uppercase()),
    };
    (id.into(), label.into())
}

fn explain(err: &str) -> &'static str {
    if err.contains("moov atom not found") {
        "This file is incomplete. The recording or copy was probably interrupted before it finished."
    } else if err.contains("Permission denied") {
        "Windows didn't allow MediaKit to read this file. Another app may be using it."
    } else if err.contains("No such file") {
        "This file was moved, renamed or deleted."
    } else {
        "This isn't a media file MediaKit can read, or it's damaged."
    }
}

pub fn probe(e: &Engine, path: &Path, cancel: &Arc<Cancel>) -> Res<MediaInfo> {
    let m = read(e, path, cancel)?;
    if m.container == "gif" || m.container == "image" {
        return Err(AppError::with(
            "There's no video or audio in this file.",
            format!("Detected format: {}", m.container),
        ));
    }
    Ok(m)
}
/// Some files name their HDR colours only inside the frames. Missing that would show and export
/// them washed out, so for deep colour without a named range the first frame is asked.
fn colours(e: &Engine, path: &str, s: &mut Value, cancel: &Arc<Cancel>) {
    let deep = |p: String| p.contains("10") || p.contains("12");
    if s["codec_type"] != "video"
        || txt(s, "color_transfer").is_some()
        || !txt(s, "pix_fmt").is_some_and(deep)
    {
        return;
    }
    let Some(n) = s["index"].as_u64() else { return };
    let n = n.to_string();
    let args: Vec<String> = ["-v", "error"]
        .iter()
        .chain(&LOCAL_ONLY)
        .chain(&["-select_streams", &n, "-read_intervals", "%+#1"])
        .chain(&[
            "-show_entries",
            "frame=color_transfer,color_primaries,color_space",
        ])
        .chain(&["-of", "json", "-i", path])
        .map(|s| s.to_string())
        .collect();
    let Ok((out, f)) = quick(&e.ffprobe, &args, cancel, 15, 1 << 20) else {
        return;
    };
    let v: Value = serde_json::from_slice(&out).unwrap_or(Value::Null);
    if !f.ok {
        return;
    }
    for k in ["color_transfer", "color_primaries", "color_space"] {
        if let Some(x) = txt(&v["frames"][0], k) {
            s[k] = x.into();
        }
    }
}
/// Like `probe`, but also accepts pictures, which some exports create.
pub fn read(e: &Engine, path: &Path, cancel: &Arc<Cancel>) -> Res<MediaInfo> {
    let meta = std::fs::metadata(path).map_err(|x| {
        AppError::with(
            if x.kind() == std::io::ErrorKind::NotFound {
                "This file was moved, renamed or deleted."
            } else {
                "Windows didn't allow MediaKit to read this file."
            },
            x.to_string(),
        )
    })?;
    if !meta.is_file() {
        return Err(AppError::new("This is a folder, not a file."));
    }
    if meta.len() == 0 {
        return Err(AppError::new("This file is empty."));
    }
    let p = path
        .to_str()
        .ok_or_else(|| AppError::new("This file name contains characters MediaKit can't use."))?;
    let mut args: Vec<String> = ["-v", "error"]
        .iter()
        .chain(&LOCAL_ONLY)
        .chain(&[
            "-show_format",
            "-show_streams",
            "-show_chapters",
            "-show_data_hash",
            "md5",
            "-of",
            "json",
            "-i",
        ])
        .map(|s| s.to_string())
        .collect();
    args.push(p.into());
    let (out, f) = quick(&e.ffprobe, &args, cancel, 30, 16 << 20)?;
    if cancel.is_cancelled() {
        return Err(AppError::new("Reading this file was cancelled."));
    }
    if f.timed_out {
        return Err(AppError::new(
            "This file took too long to read. The drive may be slow or disconnected.",
        ));
    }
    let mut v: Value = serde_json::from_slice(&out).unwrap_or(Value::Null);
    if !f.ok || !v["streams"].is_array() {
        return Err(AppError::with(explain(&f.stderr), f.stderr));
    }
    for s in v["streams"].as_array_mut().into_iter().flatten() {
        colours(e, p, s, cancel);
    }
    let fmt = &v["format"];
    let format = txt(fmt, "format_name").unwrap_or_default();
    // These only point at other files, which would then be read without having been chosen.
    if format
        .split(',')
        .any(|x| ["hls", "dash", "concat", "imf", "applehttp"].contains(&x))
    {
        return Err(AppError::with(
            "This is a playlist that points to other files. Open the video or audio files themselves.",
            format!("Detected format: {format}"),
        ));
    }
    let chapter_list: Vec<Chapter> = v["chapters"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|c| Chapter {
            start: num(c, "start_time").unwrap_or(0.0),
            end: num(c, "end_time").unwrap_or(0.0),
            title: tag(c, "title").unwrap_or_default(),
        })
        .collect();
    let chapters = chapter_list.len();
    // MP4 stores chapter names as a hidden data track; chapters are handled separately.
    let streams: Vec<_> = v["streams"]
        .as_array()
        .into_iter()
        .flatten()
        .map(stream)
        .filter(|s| !(s.is(Kind::Data) && s.codec == "bin_data" && chapters > 0))
        .collect();
    let ext = path
        .extension()
        .and_then(|x| x.to_str())
        .unwrap_or("")
        .to_lowercase();
    let text = SUBS.contains(&ext.as_str()) && streams.iter().any(|s| s.is(Kind::Subtitle));
    let media = text
        || streams
            .iter()
            .any(|s| s.is(Kind::Video) || s.is(Kind::Audio));
    if format == "tty" || !media {
        return Err(AppError::with(
            "There's no video or audio in this file.",
            format!("Detected format: {format}"),
        ));
    }
    let (container, container_label) = if format.ends_with("_pipe") || format == "image2" {
        ("image".into(), "Picture".into())
    } else if text {
        (ext.clone(), format!("Subtitles ({})", ext.to_uppercase()))
    } else {
        container(&format, tag(fmt, "major_brand"), &ext)
    };
    let s = |x: Option<&std::ffi::OsStr>| x.and_then(|x| x.to_str()).unwrap_or("").to_string();
    let mut words = tags(fmt);
    // Ogg files keep their details on the sound track.
    if fmt["format_name"].as_str() == Some("ogg") {
        for (k, x) in v["streams"].as_array().into_iter().flatten().flat_map(tags) {
            if !["language", "handler_name", "vendor_id"].contains(&k.as_str()) {
                words.entry(k).or_insert(x);
            }
        }
    }
    // Picture subtitles without an end can claim to last for weeks. Sound and picture know better.
    let (mut duration, mut kbps) = (
        num(fmt, "duration"),
        num(fmt, "bit_rate").map(|b| b / 1000.0),
    );
    let real = streams
        .iter()
        .filter(|s| s.is(Kind::Video) || s.is(Kind::Audio))
        .map(|s| s.duration)
        .try_fold(0.0, |n: f64, d| d.map(|d| n.max(d)))
        .filter(|d| *d > 0.0 && duration.is_some_and(|x| x > d * 2.0 + 60.0));
    if let Some(d) = real {
        (duration, kbps) = (Some(d), Some(meta.len() as f64 / 125.0 / d));
    }
    Ok(MediaInfo {
        path: p.into(),
        name: s(path.file_name()),
        folder: s(path.parent().map(Path::as_os_str)),
        size: meta.len(),
        modified: meta.modified().ok(),
        duration,
        start: num(fmt, "start_time").unwrap_or(0.0),
        container,
        container_label,
        kbps,
        chapters,
        chapter_list,
        tags: words,
        streams,
    })
}

/// One small JPEG from a keyframe near the start, or the cover art of an audio file.
pub fn thumbnail(e: &Engine, m: &MediaInfo, cancel: &Arc<Cancel>) -> Res<Option<Vec<u8>>> {
    let Some(s) = m
        .of(Kind::Video)
        .next()
        .or_else(|| m.of(Kind::Cover).next())
    else {
        return Ok(None);
    };
    let mut a: Vec<String> = ["-v", "error", "-nostdin"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    if s.is(Kind::Video) {
        a.extend([
            "-skip_frame".into(),
            "nokey".into(),
            "-noaccurate_seek".into(),
            "-ss".into(),
            format!("{:.2}", m.duration.unwrap_or(0.0) * 0.1),
        ]);
    }
    a.extend(LOCAL_ONLY.iter().map(|s| s.to_string()));
    a.extend([
        "-i".into(),
        m.path.clone(),
        "-map".into(),
        format!("0:{}", s.index),
    ]);
    a.extend(["-frames:v", "1", "-vf", "setpts=PTS-STARTPTS,scale=352:198:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuvj420p", "-c:v", "mjpeg", "-q:v", "4", "-f", "image2pipe", "pipe:1"].iter().map(|s| s.to_string()));
    let (out, f) = quick(&e.ffmpeg, &a, cancel, 15, 2 << 20)?;
    Ok((f.ok && out.starts_with(&[0xff, 0xd8])).then_some(out))
}
