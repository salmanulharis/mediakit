//! Video editing. Every edit compiles into one filter chain and one final encode, however many are combined.
//! Order: straighten and square the picture, crop, turn, resize, change speed, set frame rate, convert colour.
use super::{caps, filters, plan::*, subs, Engine};
use crate::domain::*;
use std::sync::Arc;

/// Windows counts megabytes in steps of 1024, and so does the interface.
const MB: f64 = 1_048_576.0;
pub(super) const NULL: &str = if cfg!(windows) { "NUL" } else { "/dev/null" };

pub(super) fn err<T>(m: impl Into<String>) -> Res<T> {
    Err(AppError::new(m))
}
fn even(x: f64) -> u32 {
    ((x / 2.0).round() as u32 * 2).max(2)
}
pub(super) fn clock(t: f64) -> String {
    let t = (t.max(0.0) * 1000.0).round() / 1000.0;
    let (h, m) = ((t / 3600.0) as u32, (t / 60.0) as u32 % 60);
    let s = format!("{:06.3}", t % 60.0);
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if h > 0 {
        format!("{h}:{m:02}:{s}")
    } else {
        format!("{m}:{s}")
    }
}
pub(super) fn num(x: f64) -> String {
    let s = format!("{x:.3}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}
fn picture(m: &MediaInfo) -> Res<&StreamInfo> {
    m.of(Kind::Video)
        .next()
        .ok_or_else(|| AppError::new("This tool works with video files."))
}

/* Geometry --------------------------------------------------------------- */
struct Geometry {
    filters: Vec<String>,
    width: u32,
    height: u32,
    changes: Vec<String>,
    notes: Vec<String>,
}
impl Edit {
    fn is_empty(&self) -> bool {
        self.crop.is_none()
            && self.rotate % 360 == 0
            && !self.flip_h
            && !self.flip_v
            && self.resize.is_none()
    }
}
/// `square` forces square pixels even when nothing else changes, for GIFs and pictures.
fn geometry(s: &StreamInfo, e: &Edit, square: bool) -> Res<Geometry> {
    let (Some(sw), Some(sh)) = (s.width, s.height) else {
        return err("The size of this video couldn't be read.");
    };
    let mut g = Geometry {
        filters: vec![],
        width: 0,
        height: 0,
        changes: vec![],
        notes: vec![],
    };
    if s.interlaced {
        g.filters.push("bwdif=mode=send_frame".into());
        g.notes
            .push("This video is interlaced. The new one is progressive.".into());
    }
    if e.is_empty() && !square {
        // FFmpeg turns the picture upright by itself, and the pixel shape stays as it is.
        let (w, h) = if s.rotation % 180 == 90 {
            (sh, sw)
        } else {
            (sw, sh)
        };
        (g.width, g.height) = (w & !1, h & !1);
        if (g.width, g.height) != (w, h) {
            g.filters.push(format!("crop={}:{}:0:0", g.width, g.height));
        }
        return Ok(g);
    }
    let (vw, vh) = (s.view_width.unwrap_or(sw), s.view_height.unwrap_or(sh));
    if s.sar.is_some() {
        g.filters.push(format!("scale={vw}:{vh}"));
        g.filters.push("setsar=1".into());
    }
    let (mut w, mut h) = (vw, vh);
    if let Some(r) = e.crop {
        let (x, y) = (r.x.min(vw) & !1, r.y.min(vh) & !1);
        (w, h) = (r.w.min(vw - x) & !1, r.h.min(vh - y) & !1);
        if w < 16 || h < 16 {
            return err("The crop is too small. Keep at least 16 × 16 pixels.");
        }
        g.filters.push(format!("crop={w}:{h}:{x}:{y}"));
        g.changes.push(format!("Crop to {w} × {h}"));
    }
    match e.rotate % 360 {
        0 => {}
        90 => g.filters.push("transpose=1".into()),
        180 => g.filters.extend(strs(&["hflip", "vflip"])),
        270 => g.filters.push("transpose=2".into()),
        _ => return err("Turn the video by 90, 180 or 270 degrees."),
    }
    if e.rotate % 180 == 90 {
        (w, h) = (h, w);
    }
    match e.rotate % 360 {
        90 => g.changes.push("Turn 90° right".into()),
        180 => g.changes.push("Turn upside down".into()),
        270 => g.changes.push("Turn 90° left".into()),
        _ => {}
    }
    if e.flip_h {
        g.filters.push("hflip".into());
        g.changes.push("Mirror left to right".into());
    }
    if e.flip_v {
        g.filters.push("vflip".into());
        g.changes.push("Flip top to bottom".into());
    }
    if let Some(r) = &e.resize {
        let (fw, fh) = (f64::from(w), f64::from(h));
        let scale = |k: f64| {
            let k = if r.upscale { k } else { k.min(1.0) };
            (even(fw * k), even(fh * k))
        };
        let wanted = match r.kind.as_str() {
            "percent" => {
                if !(1..=800).contains(&r.value) {
                    return err("Enter a size between 1% and 800%.");
                }
                f64::from(r.value) / 100.0
            }
            "short" => {
                if !(16..=8192).contains(&r.value) {
                    return err("Enter a height between 16 and 8192 pixels.");
                }
                f64::from(r.value) / fw.min(fh)
            }
            _ => 0.0,
        };
        let before = (w, h);
        if wanted > 0.0 {
            (w, h) = scale(wanted);
            if wanted > 1.0 && !r.upscale {
                g.notes.push(format!(
                    "The picture is already smaller than that, so it stays at {w} × {h}."
                ));
            }
            g.filters.push(format!("scale={w}:{h}:flags=lanczos"));
        } else {
            let (bw, bh) = match (r.width, r.height) {
                (0, 0) => return err("Enter a width or a height."),
                (0, b) => (fw * f64::from(b) / fh, f64::from(b)),
                (a, 0) => (f64::from(a), fh * f64::from(a) / fw),
                (a, b) => (f64::from(a), f64::from(b)),
            };
            if bw.min(bh) < 16.0 || bw.max(bh) > 8192.0 {
                return err("Enter a size between 16 and 8192 pixels.");
            }
            // Without enlarging, the frame shrinks in proportion instead of the picture growing.
            let k = if r.upscale || r.mode == "pad" {
                1.0
            } else {
                (fw / bw).min(fh / bh).min(1.0)
            };
            let smaller = |g: &mut Geometry, w: u32, h: u32| {
                if k < 1.0 {
                    g.notes.push(format!("The picture isn't large enough for that size, so it becomes {w} × {h}. Allow enlarging to change this."));
                }
            };
            match r.mode.as_str() {
                "fill" => {
                    let (tw, th) = (even(bw * k), even(bh * k));
                    let s = (f64::from(tw) / fw).max(f64::from(th) / fh);
                    let (sw, sh) = (even(fw * s).max(tw), even(fh * s).max(th));
                    g.filters
                        .push(format!("scale={sw}:{sh}:flags=lanczos,crop={tw}:{th}"));
                    (w, h) = (tw, th);
                    smaller(&mut g, w, h);
                }
                "pad" => {
                    let (tw, th) = (even(bw), even(bh));
                    let (sw, sh) = scale((bw / fw).min(bh / fh));
                    let (sw, sh) = (sw.min(tw), sh.min(th));
                    g.filters.push(format!(
                        "scale={sw}:{sh}:flags=lanczos,pad={tw}:{th}:(ow-iw)/2:(oh-ih)/2"
                    ));
                    (w, h) = (tw, th);
                }
                "stretch" => {
                    (w, h) = (even(bw * k), even(bh * k));
                    g.filters.push(format!("scale={w}:{h}:flags=lanczos"));
                    smaller(&mut g, w, h);
                }
                _ => {
                    let s = (bw / fw).min(bh / fh);
                    (w, h) = scale(s);
                    if s > 1.0 && !r.upscale {
                        g.notes.push(format!(
                            "The picture is already smaller than that, so it stays at {w} × {h}."
                        ));
                    }
                    g.filters.push(format!("scale={w}:{h}:flags=lanczos"));
                }
            }
        }
        g.filters.push("setsar=1".into());
        if before != (w, h) {
            g.changes.push(format!("Resize to {w} × {h}"));
        }
    }
    if w % 2 + h % 2 > 0 {
        (w, h) = (w & !1, h & !1);
        g.filters.push(format!("crop={w}:{h}:0:0"));
    }
    if w < 2 || h < 2 {
        return err("The result would be too small.");
    }
    (g.width, g.height) = (w, h);
    Ok(g)
}

/// Brings HDR into the range of ordinary screens. Simply dropping it would leave grey, washed-out colours.
fn tone_map(e: &Engine) -> Res<String> {
    if !e.filters.contains("zscale") || !e.filters.contains("tonemap") {
        return err("This FFmpeg can't convert HDR colours. Choose H.265 or AV1, which keep them.");
    }
    Ok("zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv".into())
}

/* Encoders --------------------------------------------------------------- */
fn families(container: &str) -> &'static [&'static str] {
    match container {
        "mkv" => &["h264", "hevc", "av1", "vp9", "prores", "mpeg4"],
        "mp4" => &["h264", "hevc", "av1", "vp9", "mpeg4"],
        "mov" => &["h264", "hevc", "prores", "mpeg4"],
        "webm" => &["vp9", "av1"],
        "avi" => &["h264", "mpeg4"],
        "ts" => &["h264", "hevc"],
        _ => &[],
    }
}
fn software(e: &Engine, family: &str) -> Option<&'static str> {
    let list: &[&'static str] = match family {
        "h264" => &["libx264"],
        "hevc" => &["libx265"],
        "av1" => &["libsvtav1", "libaom-av1"],
        "vp9" => &["libvpx-vp9"],
        "prores" => &["prores_ks"],
        "mpeg4" => &["mpeg4"],
        _ => &[],
    };
    list.iter().find(|x| e.encoders.contains(**x)).copied()
}
/// Name, frame size and pixels per second each level allows.
const H264: [(&str, f64, f64); 9] = [
    ("3.0", 414_720.0, 10_368_000.0),
    ("3.1", 921_600.0, 27_648_000.0),
    ("4.0", 2_097_152.0, 62_914_560.0),
    ("4.1", 2_097_152.0, 62_914_560.0),
    ("4.2", 2_228_224.0, 133_693_440.0),
    ("5.0", 5_652_480.0, 150_994_944.0),
    ("5.1", 9_437_184.0, 251_658_240.0),
    ("5.2", 9_437_184.0, 530_841_600.0),
    ("6.0", 35_651_584.0, 1_069_547_520.0),
];
const HEVC: [(&str, f64, f64); 8] = [
    ("3.0", 552_960.0, 16_588_800.0),
    ("3.1", 983_040.0, 33_177_600.0),
    ("4.0", 2_228_224.0, 66_846_720.0),
    ("4.1", 2_228_224.0, 133_693_440.0),
    ("5.0", 8_912_896.0, 267_386_880.0),
    ("5.1", 8_912_896.0, 534_773_760.0),
    ("5.2", 8_912_896.0, 1_069_547_520.0),
    ("6.0", 35_651_584.0, 1_069_547_520.0),
];
fn tiers(family: &str, w: u32, h: u32, fps: f64) -> Vec<&'static str> {
    let size = f64::from(w) * f64::from(h);
    let table: &[_] = match family {
        "h264" => &H264,
        "hevc" => &HEVC,
        _ => &[],
    };
    table
        .iter()
        .filter(|(_, a, b)| size <= *a && size * fps <= *b * 1.001)
        .map(|(n, ..)| *n)
        .collect()
}

struct Shape {
    width: u32,
    height: u32,
    fps: f64,
}
struct Encoder {
    args: Vec<String>,
    /// Extra arguments for the first and second run.
    passes: Option<[Vec<String>; 2]>,
    pix: String,
    hdr: bool,
    kbps: f64,
    quality: Quality,
    view: VideoView,
    notes: Vec<String>,
    warnings: Vec<String>,
}

fn tag(family: &str, container: &str) -> Vec<String> {
    // Apple players only accept H.265 under this tag.
    if family == "hevc" && ["mp4", "mov"].contains(&container) {
        strs(&["-tag:v:0", "hvc1"])
    } else {
        vec![]
    }
}

/// `kbps` is set when a bitrate or file size was asked for.
fn encoder(
    e: &Engine,
    c: &Encode,
    container: &str,
    s: &StreamInfo,
    o: &Shape,
    kbps: Option<f64>,
) -> Res<Encoder> {
    let family = c.family.as_str();
    let name = codec_name(family);
    if !families(container).contains(&family) {
        return err(format!(
            "{} can't hold {name} video. Choose another file type or video format.",
            plan_label(container)
        ));
    }
    let (mut notes, mut warnings) = (vec![], vec![]);
    let hw = e.hardware.get().map_or(&[][..], |v| v);
    let find = |api: Option<&str>| {
        hw.iter()
            .find(|h| h.family == family && api.is_none_or(|a| h.api == a) && h.works)
    };
    // Graphics encoders reject very small pictures and, for H.264, anything wider than 4096.
    let limit = if family == "h264" { 4096 } else { 8192 };
    let fits = o.width.min(o.height) >= 256 && o.width.max(o.height) <= limit;
    let gpu = match c.processor.as_str() {
        "cpu" => None,
        "auto" if c.speed >= 5 && container != "avi" => find(None).filter(|_| fits),
        "auto" => None,
        api => match find(Some(api)) {
            Some(_) if !fits => {
                return err(format!(
                    "The graphics card can't encode {} × {} video. Choose CPU.",
                    o.width, o.height
                ))
            }
            Some(h) => Some(h),
            None => {
                return err(format!(
                    "This computer's graphics card can't encode {name}. Choose CPU."
                ))
            }
        },
    };
    let id = match gpu {
        Some(h) => h.id.clone(),
        None => software(e, family)
            .ok_or_else(|| {
                AppError::new(format!(
                    "The installed FFmpeg can't create {name} video. Choose another format."
                ))
            })?
            .to_string(),
    };
    let api = gpu.map(|h| h.api.as_str()).unwrap_or("");

    // Colour: keep what the encoder can hold, and say so when it can't.
    let ten_ok = match gpu {
        Some(h) => h.ten_bit,
        None => ["hevc", "av1", "vp9"].contains(&family),
    };
    let deep = s.depth.unwrap_or(8) > 8;
    let mut pix_fmts: Vec<&'static str> = vec!["yuv420p"];
    if ten_ok {
        pix_fmts.push("yuv420p10le");
    }
    match id.as_str() {
        "libx264" => pix_fmts.extend(["yuv422p", "yuv444p"]),
        "libx265" => pix_fmts.extend(["yuv422p10le", "yuv444p10le"]),
        "libvpx-vp9" => pix_fmts.push("yuv444p"),
        "prores_ks" => pix_fmts = vec!["yuv422p10le"],
        _ => {}
    }
    let pix = if c.pix_fmt.is_empty() {
        if family == "prores" {
            "yuv422p10le"
        } else if deep && ten_ok {
            "yuv420p10le"
        } else {
            "yuv420p"
        }
    } else {
        pix_fmts.iter().find(|p| **p == c.pix_fmt).ok_or_else(|| {
            AppError::new(format!(
                "{name} can't use this pixel format here. Choose Automatic."
            ))
        })?
    };
    let deep_out = pix.contains("10");
    let hdr = s.hdr.is_some() && deep_out;
    if let Some(h) = &s.hdr {
        if !deep_out {
            warnings.push(format!("This video is {h}. {name} with 8-bit colour can't hold it, so colours are converted for ordinary screens. Choose H.265 or AV1 to keep HDR."));
        } else if h == "Dolby Vision" {
            warnings.push("Dolby Vision information is lost when video is encoded again. The basic HDR picture is kept where the file has one.".into());
        }
    } else if deep && !deep_out {
        notes.push("Colour depth goes from 10-bit to 8-bit, which plays on more devices.".into());
    }
    let src = s.pix_fmt.as_deref().unwrap_or("");
    if (src.contains("444") || src.contains("422") || src.starts_with("gbr")) && pix.contains("420")
    {
        notes.push("Colour detail is stored as 4:2:0, which plays on more devices.".into());
    }

    // Quality number: lower is better on every scale.
    let l = c.level.clamp(0.0, 100.0);
    let (qname, qv, qmin, qmax) = match id.as_str() {
        "libx264" => ("CRF", 34.0 - 0.2 * l, 0.0, 51.0),
        "libx265" => ("CRF", 39.0 - 0.2 * l, 0.0, 51.0),
        "libsvtav1" | "libaom-av1" => ("CRF", 57.0 - 0.4 * l, 1.0, 63.0),
        "libvpx-vp9" => ("CRF", 53.0 - 0.4 * l, 0.0, 63.0),
        "mpeg4" => ("Quantizer", 14.0 - 0.12 * l, 1.0, 31.0),
        "prores_ks" => ("", 0.0, 0.0, 0.0),
        _ => {
            let add = match family {
                "h264" => 0.0,
                "hevc" => 2.0,
                _ => 8.0,
            };
            (
                match api {
                    "amf" => "QP",
                    "nvenc" => "CQ",
                    _ => "Global quality",
                },
                34.0 + add - 0.2 * l,
                1.0,
                51.0,
            )
        }
    };
    let q = c.native.unwrap_or(qv.round()).clamp(qmin, qmax);
    // The level this number stands for, so estimates follow a manual value.
    let l = if c.native.is_some() && !qname.is_empty() {
        let slope = match id.as_str() {
            "libsvtav1" | "libaom-av1" | "libvpx-vp9" => 0.4,
            "mpeg4" => 0.12,
            _ => 0.2,
        };
        (l + (qv - q) / slope).clamp(-40.0, 140.0)
    } else {
        l
    };
    if kbps.is_some() && family == "prores" {
        return err("ProRes doesn't work with a chosen size or bitrate. Use quality, or another video format.");
    }
    let sp = c.speed.clamp(1, 5) - 1;
    let qs = num(q);
    let mut a = strs(&["-c:v:0", &id, "-pix_fmt:v:0"]);
    a.push(match (gpu.is_some(), pix) {
        (true, "yuv420p10le") => "p010le".into(),
        (true, _) => "nv12".into(),
        _ => pix.into(),
    });
    let mut x265 = vec!["log-level=error".to_string()];
    let rate = kbps.map(|k| format!("{}k", k.round().max(1.0)));
    let vbr = |a: &mut Vec<String>, k: f64| {
        a.extend([
            "-b:v:0".into(),
            format!("{}k", k.round()),
            "-maxrate:v:0".into(),
            format!("{}k", (k * 1.5).round()),
            "-bufsize:v:0".into(),
            format!("{}k", (k * 2.0).round()),
        ])
    };
    match id.as_str() {
        "libx264" => a.extend(strs(&[
            "-preset",
            ["veryslow", "slow", "medium", "fast", "veryfast"][sp],
        ])),
        "libx265" => a.extend(strs(&[
            "-preset",
            ["slower", "slow", "medium", "fast", "veryfast"][sp],
        ])),
        "libsvtav1" => a.extend(strs(&["-preset", ["3", "5", "7", "9", "11"][sp]])),
        "libaom-av1" => a.extend(strs(&[
            "-cpu-used",
            ["2", "4", "5", "6", "8"][sp],
            "-row-mt",
            "1",
        ])),
        "libvpx-vp9" => a.extend(strs(&[
            "-deadline",
            "good",
            "-cpu-used",
            ["0", "1", "2", "4", "5"][sp],
            "-row-mt",
            "1",
            "-tile-columns",
            "2",
        ])),
        "prores_ks" => {}
        "mpeg4" => {}
        _ => match api {
            "amf" => a.extend(strs(&[
                "-usage",
                "transcoding",
                "-quality",
                ["quality", "quality", "balanced", "speed", "speed"][sp],
            ])),
            "nvenc" => a.extend(strs(&["-preset", ["p7", "p6", "p5", "p3", "p1"][sp]])),
            _ => a.extend(strs(&[
                "-preset",
                ["veryslow", "slow", "medium", "fast", "veryfast"][sp],
            ])),
        },
    }
    match (&rate, id.as_str(), api) {
        (
            Some(r),
            "libx264" | "libx265" | "libsvtav1" | "libaom-av1" | "libvpx-vp9" | "mpeg4",
            _,
        ) => a.extend(["-b:v:0".into(), r.clone()]),
        (Some(_), _, "amf") => {
            a.extend(strs(&["-rc", "vbr_peak"]));
            vbr(&mut a, kbps.unwrap_or(0.0));
        }
        (Some(_), _, _) => {
            if api == "nvenc" {
                a.extend(strs(&["-rc", "vbr"]));
            }
            vbr(&mut a, kbps.unwrap_or(0.0));
        }
        (None, "libx264" | "libx265" | "libsvtav1", _) => a.extend(strs(&["-crf", &qs])),
        (None, "libaom-av1" | "libvpx-vp9", _) => a.extend(strs(&["-crf", &qs, "-b:v:0", "0"])),
        (None, "mpeg4", _) => a.extend(strs(&["-q:v:0", &qs])),
        (None, "prores_ks", _) => {}
        (None, _, "amf") => a.extend(strs(&["-rc", "cqp", "-qp_i", &qs, "-qp_p", &qs])),
        (None, _, "nvenc") => a.extend(strs(&["-rc", "vbr", "-cq", &qs, "-b:v:0", "0"])),
        (None, ..) => a.extend(strs(&["-global_quality", &qs])),
    }
    if id == "libx264" && container == "avi" {
        a.extend(strs(&["-bf", "0"]));
    }
    if id == "mpeg4" && container == "avi" {
        a.extend(strs(&["-vtag", "xvid"]));
    }

    let profiles: Vec<&'static str> = match id.as_str() {
        "libx264" if pix == "yuv420p" => vec!["baseline", "main", "high"],
        "h264_amf" | "h264_nvenc" | "h264_qsv" => vec!["main", "high"],
        "prores_ks" => vec!["proxy", "lt", "standard", "hq"],
        _ => vec![],
    };
    if family == "prores" {
        let p = if !c.profile.is_empty() {
            c.profile.as_str()
        } else if l < 35.0 {
            "lt"
        } else if l < 75.0 {
            "standard"
        } else {
            "hq"
        };
        if !profiles.contains(&p) {
            return err("Choose a ProRes profile.");
        }
        a.extend(strs(&["-profile:v:0", p, "-vendor", "apl0"]));
    } else if !c.profile.is_empty() {
        if !profiles.contains(&c.profile.as_str()) {
            return err("This profile doesn't work with the chosen format. Choose Automatic.");
        }
        a.extend(strs(&["-profile:v:0", &c.profile]));
    }
    let tiers = if api.is_empty() || api == "amf" {
        tiers(family, o.width, o.height, o.fps)
    } else {
        vec![]
    };
    if !c.tier.is_empty() {
        if !tiers.contains(&c.tier.as_str()) {
            return err(format!("Level {} is too low for {} × {} at {} fps, or doesn't apply here. Choose Automatic.", c.tier, o.width, o.height, num(o.fps)));
        }
        if id == "libx265" {
            x265.push(format!("level-idc={}", c.tier));
        } else {
            a.extend(strs(&["-level:v:0", &c.tier]));
        }
    }

    // Two runs let the encoder spend a fixed budget where it matters.
    let can_two =
        ["libx264", "libx265", "libvpx-vp9", "libaom-av1", "mpeg4"].contains(&id.as_str());
    let two = can_two && kbps.is_some() && c.two_pass;
    let passes = two.then(|| {
        ["1", "2"].map(|n| {
            if id == "libx265" {
                strs(&[
                    "-x265-params",
                    &format!("{}:pass={n}:stats=x265.log", x265.join(":")),
                ])
            } else {
                strs(&["-pass:v:0", n, "-passlogfile:v:0", "pass"])
            }
        })
    });
    if id == "libx265" && !two {
        a.extend(["-x265-params".into(), x265.join(":")]);
    }
    a.extend(tag(family, container));

    // Bits per pixel. Rough by nature, because it depends on what's in the picture.
    let px = f64::from(o.width) * f64::from(o.height);
    let efficiency = match family {
        "h264" => 1.0,
        "hevc" => 0.62,
        "av1" => 0.5,
        "vp9" => 0.66,
        "mpeg4" => 1.8,
        _ => 1.0,
    } * if gpu.is_some() { 1.35 } else { 1.0 };
    let model = if family == "prores" {
        let p = [
            ("proxy", 45.0),
            ("lt", 102.0),
            ("standard", 147.0),
            ("hq", 220.0),
        ];
        let p = p
            .iter()
            .find(|x| a.iter().any(|v| v == x.0))
            .map_or(147.0, |x| x.1);
        p * 1000.0 * px / 2_073_600.0 * o.fps / 29.97
    } else {
        let mut k =
            0.075 * px * (2_073_600.0 / px).powf(0.25) * o.fps.powf(0.75) * 30f64.powf(0.25)
                / 1000.0
                * 2f64.powf((l - 60.0) / 30.0)
                * efficiency;
        // A re-encode rarely needs much more than the source had for the same picture.
        if let Some(sk) = s.kbps {
            let part = px / (f64::from(s.width.unwrap_or(1)) * f64::from(s.height.unwrap_or(1)));
            k = k.min(sk * part.min(1.0).powf(0.75) * 1.3);
        }
        k
    };
    let quality = match kbps {
        Some(k) => {
            let need = 0.05 * efficiency.min(1.0);
            let bpp = k * 1000.0 / (px * o.fps.clamp(1.0, 60.0)) * (px / 2_073_600.0).powf(0.25);
            let r = bpp / need;
            Quality {
                tone: if r < 0.45 { "loss" } else { "info" },
                title: if r < 0.45 {
                    "Expect visible quality loss"
                } else if r < 1.1 {
                    "Some detail is lost"
                } else {
                    "Should look close to the original"
                }
                .into(),
                text: if r < 0.45 {
                    "This bitrate is low for the picture size. Fast movement may look blocky. A smaller resolution or larger file looks better."
                } else if r < 1.1 {
                    "Fine for sharing and phones. Detailed or fast scenes may look softer."
                } else {
                    "There's enough data for this picture size."
                }
                .into(),
            }
        }
        None if family == "prores" => Quality {
            tone: "info",
            title: "Made for editing".into(),
            text: "Very large files that keep almost all detail.".into(),
        },
        None => {
            let (title, text) = if l >= 78.0 {
                (
                    "Hard to tell from the original",
                    "Best for keeping. The file is larger.",
                )
            } else if l >= 50.0 {
                (
                    "Small quality loss",
                    "Looks good on most screens. A sensible balance of size and quality.",
                )
            } else if l >= 25.0 {
                (
                    "Some detail is lost",
                    "Fine for sharing and phones. Detailed or fast scenes may look softer.",
                )
            } else {
                (
                    "Visible quality loss",
                    "Smallest file. Blocks and blur are easy to see.",
                )
            };
            Quality {
                tone: if l >= 50.0 { "info" } else { "loss" },
                title: title.into(),
                text: text.into(),
            }
        }
    };
    let place = match api {
        "amf" => "AMD graphics",
        "nvenc" => "NVIDIA graphics",
        "qsv" => "Intel graphics",
        _ => "CPU",
    };
    if gpu.is_some() && c.processor == "auto" {
        notes.push("Encoded by the graphics card for speed. Files are somewhat larger than from the CPU at the same quality.".into());
    }
    Ok(Encoder {
        passes,
        pix: pix.into(),
        hdr,
        kbps: kbps.unwrap_or(model),
        quality,
        view: VideoView {
            encodes: true,
            width: o.width,
            height: o.height,
            fps: o.fps,
            encoder_label: format!("{name}, {place}"),
            hardware: gpu.is_some(),
            kbps: Some(kbps.unwrap_or(model)),
            native: (!qname.is_empty()).then_some(Native {
                name: qname,
                value: q,
                min: qmin,
                max: qmax,
            }),
            two_pass: two,
            can_two_pass: can_two,
            modes: if family == "prores" {
                vec!["quality"]
            } else {
                vec!["quality", "bitrate", "size"]
            },
            families: families(container).to_vec(),
            pix_fmts,
            profiles,
            tiers,
            encoder: id,
            ..Default::default()
        },
        args: a,
        notes,
        warnings,
    })
}
fn plan_label(id: &str) -> &'static str {
    container(id).map_or("This file type", |c| c.label)
}

/* Size budget ------------------------------------------------------------ */
struct Budget {
    kbps: f64,
    suggest: Option<u32>,
}
/// Splits a target size between video, audio and the container itself.
fn budget(target: f64, sec: f64, audio: f64, tracks: usize, ext: &str, fps: f64) -> Res<f64> {
    if sec <= 0.0 {
        return err("The length of this video is unknown, so a target size can't be worked out.");
    }
    if target < 50_000.0 {
        return err("Enter a target size.");
    }
    let share = if ext == "ts" { 0.92 } else { 0.985 };
    let overhead = (fps + 47.0 * tracks as f64) * 0.1;
    let v = target * share / 125.0 / sec - audio - overhead;
    if v < 40.0 {
        let least = (40.0 + audio + overhead) * 125.0 * sec / share / MB;
        return err(format!("{} MB is too small for {} of video{}. The smallest possible is about {:.1} MB. Cut the video, or lower or remove the audio.", num(target / MB), clock(sec.round()), if audio > 0.0 { format!(" with {audio:.0} kbps audio") } else { String::new() }, least));
    }
    Ok(v)
}
fn suggest(kbps: f64, o: &Shape, family: &str) -> Option<u32> {
    let need = match family {
        "h264" | "mpeg4" => 0.045,
        _ => 0.028,
    };
    let bpp = |w: f64, h: f64| kbps * 1000.0 / (w * h * o.fps.clamp(1.0, 60.0));
    let (w, h) = (f64::from(o.width), f64::from(o.height));
    let short = w.min(h);
    if bpp(w, h) >= need * 0.8 {
        return None;
    }
    let sizes = [1440.0, 1080.0, 720.0, 480.0, 360.0];
    sizes
        .iter()
        .filter(|x| **x < short * 0.95)
        .find(|x| bpp(w * **x / short, h * **x / short) >= need)
        .or_else(|| sizes.iter().rfind(|x| **x < short * 0.95))
        .map(|x| *x as u32)
}

/* Time ------------------------------------------------------------------- */
/// The parts to keep, checked against the file. Empty means everything.
pub fn cuts(m: &MediaInfo, r: &Recipe) -> Res<Vec<(f64, f64)>> {
    let total = m.duration.unwrap_or(f64::MAX);
    if r.segments.len() > 50 {
        return err("Use at most 50 parts.");
    }
    let mut v = vec![];
    for (i, s) in r.segments.iter().enumerate() {
        let (a, b) = (s.start.max(0.0), s.end.min(total));
        if b.is_nan() || a.is_nan() || b - a < 0.04 {
            return err(if r.segments.len() == 1 {
                "The end must be after the start.".to_string()
            } else {
                format!("Part {} is empty. Its end must be after its start.", i + 1)
            });
        }
        v.push((a, b));
    }
    if v.len() == 1 && v[0].0 < 0.01 && v[0].1 > total - 0.01 {
        v.clear();
    }
    Ok(v)
}
/// Why the picture must be encoded, or `None` when it can be copied.
pub fn must_encode(m: &MediaInfo, r: &Recipe) -> Res<Option<String>> {
    let s = picture(m)?;
    Ok(if r.container == "gif" {
        Some("A GIF needs its own picture format.".into())
    } else if !r.encode.copy {
        Some(String::new())
    } else if r.burn.is_some() {
        Some(
            "Drawing subtitles into the picture changes its frames, so the video is encoded again."
                .into(),
        )
    } else if r.filters.iter().any(|f| f.on) || r.overlays.iter().any(|o| o.on) {
        Some("Filters and overlays change every frame, so the video is encoded again.".into())
    } else if r.hdr == "sdr" && s.hdr.is_some() {
        Some("Converting HDR colours changes every frame, so the video is encoded again.".into())
    } else if (r.audio.iter().any(|f| f.on) || r.embed.is_some()) && r.segments.len() > 1 {
        Some("Sound filters and added subtitles need exact cuts when parts are joined, so the video is encoded again.".into())
    } else if !r.edit.is_empty() {
        Some(
            "Cropping, turning and resizing change every frame, so the video is encoded again."
                .into(),
        )
    } else if (r.speed - 1.0).abs() > 1e-6 {
        Some("Changing the speed changes every frame, so the video is encoded again.".into())
    } else if r.precise && !cuts(m, r)?.is_empty() {
        Some("A precise cut can start on any frame, so the video is encoded again.".into())
    } else {
        let c = container(&r.container).ok_or_else(|| AppError::new("Choose a file type."))?;
        (fit(&r.container, &c, s) != Fit::Copy).then(|| {
            format!(
                "{} can't take {} video as it is, so the video is encoded again.",
                c.label,
                codec_name(&s.codec)
            )
        })
    })
}
/// Start times that a fast cut has to move back to a keyframe.
pub fn fast_starts(m: &MediaInfo, r: &Recipe) -> Vec<f64> {
    match (must_encode(m, r), cuts(m, r)) {
        (Ok(None), Ok(c)) => c.iter().map(|x| x.0).collect(),
        _ => vec![],
    }
}

pub(super) fn tempo(speed: f64) -> Vec<String> {
    let (mut left, mut v) = (speed, vec![]);
    while left > 2.0 {
        v.push("atempo=2".to_string());
        left /= 2.0;
    }
    while left < 0.5 {
        v.push("atempo=0.5".to_string());
        left /= 0.5;
    }
    if (left - 1.0).abs() > 1e-6 {
        v.push(format!("atempo={left:.6}"));
    }
    v
}

/* Export ----------------------------------------------------------------- */
fn describe(cuts: &[(f64, f64)], keys: &[f64], fast: bool) -> Option<String> {
    let at = |i: usize| if fast { keys[i] } else { cuts[i].0 };
    match cuts.len() {
        0 => None,
        1 => Some(format!(
            "Keep {} to {} ({} long)",
            clock(at(0)),
            clock(cuts[0].1),
            clock(cuts[0].1 - at(0))
        )),
        n => {
            let sum: f64 = (0..n).map(|i| cuts[i].1 - at(i)).sum();
            Some(format!(
                "Keep {n} parts and join them ({} long)",
                clock(sum)
            ))
        }
    }
}
pub(super) fn clean_stats(m: &MediaInfo, at: usize) -> Vec<String> {
    // Matroska files carry size and bitrate as text, which would now describe the old track.
    if m.container != "mkv" && m.container != "webm" {
        return vec![];
    }
    ["BPS", "NUMBER_OF_FRAMES", "NUMBER_OF_BYTES"]
        .iter()
        .flat_map(|k| [format!("-metadata:s:{at}"), format!("{k}=")])
        .collect()
}
pub(super) fn language(s: &StreamInfo, at: usize) -> Vec<String> {
    [("language", &s.lang), ("title", &s.title)]
        .iter()
        .filter_map(|(k, v)| v.as_ref().map(|v| (k, v)))
        .flat_map(|(k, v)| [format!("-metadata:s:{at}"), format!("{k}={v}")])
        .collect()
}
fn kbps_for(o: &Sound, s: &StreamInfo) -> u32 {
    if o.kbps > 0 {
        return o.kbps;
    }
    match if o.channels > 0 {
        o.channels
    } else {
        s.channels.unwrap_or(2)
    } {
        1 => 96,
        2 => 192,
        _ => 320,
    }
}
fn sound_opts(o: &Sound, s: &StreamInfo, c: &Container) -> Res<AudioOpts> {
    let format = if o.format.is_empty() {
        c.audio_format
    } else {
        o.format.as_str()
    };
    let codec = match format {
        "m4a" => "aac",
        "ogg" => "vorbis",
        "wav" => "pcm_s16le",
        x => x,
    };
    if !c.audio.is_empty() && !c.audio.contains(&codec) {
        return err(format!(
            "{} can't hold {} audio. Choose another audio format.",
            c.label,
            codec_name(codec)
        ));
    }
    Ok(AudioOpts {
        format: format.into(),
        kbps: kbps_for(o, s),
        rate: 0,
        channels: o.channels,
        depth: if format == "wav" && c.label == "AVI" {
            16
        } else {
            0
        },
    })
}
/// Where the measurement of the n-th kept sound track goes.
pub fn loud_file(n: usize) -> String {
    if n == 0 {
        "loud.json".into()
    } else {
        format!("loud{n}.json")
    }
}
fn joined(filters: &[String]) -> String {
    if filters.is_empty() {
        "null".into()
    } else {
        filters.join(",")
    }
}
pub(super) fn faststart(ext: &str) -> Vec<String> {
    if ["mp4", "mov"].contains(&ext) {
        strs(&["-movflags", "+faststart"])
    } else {
        vec![]
    }
}

pub fn video(e: &Engine, m: &MediaInfo, r: &Recipe, keys: &[f64]) -> Res<Built> {
    let s = picture(m)?;
    if !(0.1..=16.0).contains(&r.speed) {
        return err("Enter a speed between 0.1 and 16.");
    }
    let parts = cuts(m, r)?;
    let reason = must_encode(m, r)?;
    let ext = r.container.as_str();
    if ext == "gif" {
        return gif(e, m, s, r, &parts);
    }
    let c = container(ext).ok_or_else(|| AppError::new("Choose a file type."))?;
    let fast = reason.is_none();
    // Without a lookup, the asked time is the best known answer.
    let keys: Vec<f64> = (0..parts.len())
        .map(|i| keys.get(i).copied().unwrap_or(parts[i].0))
        .collect();
    let source_len = m.duration.unwrap_or(0.0);
    let kept: f64 = if parts.is_empty() {
        source_len
    } else {
        parts
            .iter()
            .enumerate()
            .map(|(i, p)| p.1 - if fast { keys[i] } else { p.0 })
            .sum()
    };
    let sped = (r.speed - 1.0).abs() > 1e-6;
    let multi = parts.len() > 1;
    let (mut changes, mut warnings) = (vec![], vec![]);
    changes.extend(describe(&parts, &keys, fast));

    let g = if fast {
        None
    } else {
        Some(geometry(s, &r.edit, false)?)
    };
    let source_fps = s.fps.unwrap_or(30.0);
    let pics = match &g {
        Some(g) => filters::video(
            &filters::Around {
                e,
                s,
                width: g.width,
                height: g.height,
                fps: source_fps,
                len: m.duration.map(|_| kept),
                parts: &parts,
                speed: r.speed,
                still: None,
            },
            &r.filters,
            &r.overlays,
        )?,
        None => Default::default(),
    };
    let len = (kept + pics.extra) / r.speed;
    // Subtitles and chapters can follow a cut or nothing at all, but not these.
    let retimed = sped || multi || pics.retimed;
    let fps = if let Some((f, _)) = &pics.fps {
        *f
    } else if r.encode.fps > 0.0 {
        r.encode.fps
    } else {
        source_fps
    };
    if !(1.0..=480.0).contains(&fps) && r.encode.fps > 0.0 {
        return err("Enter a frame rate between 1 and 480.");
    }

    /* Audio */
    let wanted = |x: &StreamInfo| {
        r.sound.mode != "none" && r.sound.tracks.as_ref().is_none_or(|t| t.contains(&x.index))
    };
    let tracks: Vec<&StreamInfo> = m.of(Kind::Audio).filter(|x| wanted(x)).collect();
    let effects = r.audio.iter().any(|f| f.on);
    let rebuilt = sped || (multi && !fast) || pics.retimed || effects;
    let by_size = r.encode.mode == "size" && !fast;
    let mut sound: Vec<Option<Encoded>> = vec![];
    let (mut probes, mut sound_said, mut sound_warned) = (vec![], vec![], vec![]);
    // With a size target, bulky audio would eat the video's share.
    let total_kbps = if by_size && len > 0.0 {
        r.encode.target / 125.0 / len
    } else {
        f64::MAX
    };
    let now: f64 = tracks.iter().map(|t| t.kbps.unwrap_or(160.0)).sum();
    let bulky = r.sound.mode == "auto" && now > total_kbps * 0.2 && now > 100.0;
    for (n, t) in tracks.iter().enumerate() {
        let copy = r.sound.mode == "auto" && !rebuilt && !bulky && fit(ext, &c, t) == Fit::Copy;
        if copy {
            sound.push(None);
            continue;
        }
        let made = if effects {
            filters::audio(
                e,
                &r.audio,
                t.channels.unwrap_or(2),
                t.sample_rate.unwrap_or(48000),
                m.duration.map(|_| len),
            )?
        } else {
            Default::default()
        };
        let shaped = StreamInfo {
            channels: if effects {
                Some(made.channels)
            } else {
                t.channels
            },
            ..(*t).clone()
        };
        let mut o = sound_opts(&r.sound, &shaped, &c)?;
        if by_size && r.sound.kbps == 0 {
            let share = (total_kbps * 0.15 / tracks.len() as f64).clamp(48.0, f64::from(o.kbps));
            o.kbps = (share / 8.0).round() as u32 * 8;
        }
        let mut x = encode(e, &shaped, &o, n)?;
        let mut f = made.filters;
        if let Some((at, lufs, peak, range)) = made.loud {
            let own = |k: &str| {
                if n == 0 {
                    format!("<{k}>")
                } else {
                    format!("<{n}|{k}>")
                }
            };
            let rate = t.sample_rate.unwrap_or(48000);
            let mut head = f[..at].to_vec();
            head.push(format!(
                "loudnorm=print_format=json:stats_file={}",
                loud_file(n)
            ));
            probes.push((n, t.index, head));
            f.insert(at, format!("loudnorm=I={}:TP={}:LRA={}:measured_I={}:measured_TP={}:measured_LRA={}:measured_thresh={}:offset={}:linear=true:print_format=json:stats_file={},aresample={rate}", num(lufs), num(peak), num(range), own("input_i"), own("input_tp"), own("input_lra"), own("input_thresh"), own("target_offset"), if n == 0 { "out.json".into() } else { format!("out{n}.json") }));
        } else if made.louder {
            // Boosted sound would clip in the encoder.
            f.push("alimiter=limit=0.89:level=0:latency=1".into());
        }
        if n == 0 {
            sound_said = made.changes;
            sound_warned = made.warnings;
        }
        f.extend(x.filter.take());
        x.filter = (!f.is_empty()).then(|| f.join(","));
        sound.push(Some(x));
    }
    let audio_kbps: f64 = tracks
        .iter()
        .zip(&sound)
        .map(|(t, x)| x.as_ref().map_or(t.kbps.unwrap_or(160.0), |x| x.kbps))
        .sum();

    /* Video */
    let shape = g.as_ref().map(|g| Shape {
        width: if pics.width > 0 { pics.width } else { g.width },
        height: if pics.height > 0 {
            pics.height
        } else {
            g.height
        },
        fps,
    });
    let plain = StreamInfo {
        hdr: None,
        transfer: None,
        primaries: None,
        ..s.clone()
    };
    let colours = if r.hdr == "sdr" { &plain } else { s };
    let mut plan = Budget {
        kbps: 0.0,
        suggest: None,
    };
    let mut blocked = None;
    let enc = match &shape {
        None => None,
        Some(o) => {
            let wanted = match r.encode.mode.as_str() {
                "bitrate" => {
                    if !(20.0..=400_000.0).contains(&r.encode.kbps) {
                        return err("Enter a video bitrate between 20 and 400,000 kbps.");
                    }
                    Some(r.encode.kbps)
                }
                "size" => match budget(r.encode.target, len, audio_kbps, tracks.len(), ext, fps) {
                    Ok(k) => Some(k),
                    Err(x) => {
                        blocked = Some(x.message);
                        Some(40.0)
                    }
                },
                _ => None,
            };
            let mut x = encoder(e, &r.encode, ext, colours, o, wanted)?;
            x.args
                .extend(caps::extra(e, &x.view.encoder, &r.encode.extra)?);
            if let Some(k) = wanted {
                plan.kbps = k;
                plan.suggest = suggest(k, o, &r.encode.family);
            }
            Some(x)
        }
    };
    if let Some(g) = &g {
        changes.extend(g.changes.iter().cloned());
        warnings.extend(g.notes.iter().cloned());
    }
    if sped {
        changes.push(format!(
            "Play at {}× speed{}",
            num(r.speed),
            if tracks.is_empty() {
                ""
            } else {
                ", with normal voice pitch"
            }
        ));
    }
    let mut chain = vec![];
    let mut steady = None;
    let mut drawn = Drawn::default();
    if let (Some(g), Some(x)) = (&g, &enc) {
        chain.extend(g.filters.iter().cloned());
        if s.hdr.is_some() && !x.hdr {
            // Everything after this works with ordinary colours.
            chain.push(tone_map(e)?);
            if r.hdr == "sdr" {
                changes.push("Convert HDR colours for ordinary screens".into());
            }
        }
        steady = pics.detect.as_ref().map(|(at, look)| {
            let mut f = chain.clone();
            f.extend(pics.filters[..*at].iter().cloned());
            f.push(look.clone());
            joined(&f)
        });
        chain.extend(pics.filters.iter().cloned());
        changes.extend(pics.changes.iter().cloned());
        warnings.extend(pics.warnings.iter().cloned());
        if let Some(u) = &r.burn {
            // Text is drawn after the size and colours are final, but before the speed changes.
            if x.hdr {
                warnings.push(
                    "Subtitle brightness can look different in an HDR video. Check a sample first."
                        .into(),
                );
            }
            drawn = draw(e, m, u, pics.width, pics.height, &parts, 1.0)?;
            chain.extend(drawn.filters.iter().cloned());
            changes.push("Draw subtitles into the picture".into());
            warnings.append(&mut drawn.notes);
            if r.subtitles && m.has(Kind::Subtitle) {
                warnings.push("The subtitle tracks are kept too, so a player may show the text twice. Turn off Keep subtitles to avoid that.".into());
            }
        }
        chain.extend(pics.last.iter().cloned());
        if sped {
            chain.push(format!("setpts=PTS/{}", num(r.speed)));
        }
        if let Some((_, f)) = &pics.fps {
            chain.push(f.clone());
        } else if r.encode.fps > 0.0 && (r.encode.fps - source_fps).abs() > 0.005 {
            chain.push(format!("fps={}", num(r.encode.fps)));
            changes.push(format!("{} frames per second", num(r.encode.fps)));
            if r.encode.fps > source_fps * 1.01 {
                warnings.push(
                    "A higher frame rate repeats frames. It doesn't make movement smoother. The Smoother motion filter does.".into(),
                );
            }
        } else if sped {
            chain.push(format!(
                "fps={}",
                s.rate.clone().unwrap_or_else(|| num(source_fps))
            ));
        }
        chain.push(format!("format={}", x.pix));
        warnings.extend(x.warnings.iter().cloned());
        warnings.extend(x.notes.iter().cloned());
        changes.push(format!(
            "Encode video as {}{}",
            x.view.encoder_label,
            match r.encode.mode.as_str() {
                "size" => format!(", about {:.0} kbps", x.kbps),
                "bitrate" => format!(", {:.0} kbps", x.kbps),
                _ => String::new(),
            }
        ));
    } else {
        changes.push("Copy video without re-encoding".into());
    }

    /* Streams */
    let mut b = Builder::new(m);
    b.mkv = ext == "mkv";
    let options = |a: f64, len: f64| {
        vec![
            "-ss".to_string(),
            format!("{a:.6}"),
            "-t".into(),
            format!("{len:.6}"),
        ]
    };
    let mut graph = None;
    let mut first_graph = None;
    let mut steady_graph = None;
    let mut limit = None;
    let mut parts_run: Vec<Vec<String>> = vec![];
    if fast && multi {
        for (i, p) in parts.iter().enumerate() {
            parts_run.push(options(keys[i] + 0.002, p.1 - keys[i]));
        }
    } else if multi {
        b.inputs.clear();
        for p in &parts {
            b.input(&options(p.0, p.1 - p.0), &m.path);
        }
        let n = parts.len();
        let make = |with_audio: bool, chain: &str| {
            let audio = if with_audio { &tracks[..] } else { &[] };
            let mut f = String::new();
            for i in 0..n {
                for (k, t) in audio.iter().enumerate() {
                    f += &format!("[{i}:{}]aresample=async=1:first_pts=0[s{i}_{k}];", t.index);
                }
            }
            for i in 0..n {
                f += &format!("[{i}:{}]", s.index);
                for k in 0..audio.len() {
                    f += &format!("[s{i}_{k}]");
                }
            }
            f += &format!("concat=n={n}:v=1:a={}[vj]", audio.len());
            for k in 0..audio.len() {
                f += &format!("[aj{k}]");
            }
            f += &format!(";[vj]{chain}[v]");
            for (k, x) in sound.iter().take(audio.len()).enumerate() {
                let mut a = pics.sound.clone();
                a.extend(tempo(r.speed));
                a.extend(x.as_ref().and_then(|x| x.filter.clone()));
                let a = if a.is_empty() {
                    "anull".into()
                } else {
                    a.join(",")
                };
                f += &format!(";[aj{k}]{a}[a{k}]");
            }
            f
        };
        graph = Some(make(true, &joined(&chain)));
        first_graph = Some(make(false, &joined(&chain)));
        steady_graph = steady.as_ref().map(|f| make(false, f));
    } else if let Some(p) = parts.first() {
        b.inputs.clear();
        let from = if fast { keys[0] } else { p.0 };
        // Slightly past the keyframe, so rounding can't select the one before it.
        let seek = if fast && from > 0.0 {
            from + 0.002
        } else {
            from
        };
        b.input(&["-ss".to_string(), format!("{seek:.6}")], &m.path);
        limit = Some(len);
    }

    let mut video_args = vec![];
    if let (Some(x), Some(o)) = (&enc, &shape) {
        let from = if multi {
            "[v]".into()
        } else {
            format!("0:{}", s.index)
        };
        b.converts = true;
        b.map_from(from, s, &r.encode.family, None, None);
        if !multi {
            video_args.extend(["-filter:v:0".into(), joined(&chain)]);
        }
        video_args.extend(x.args.iter().cloned());
        b.codecs.extend(video_args.iter().cloned());
        b.codecs.extend(clean_stats(m, 0));
        b.lanes.push(Lane {
            word: Some(format!("To {}", codec_name(&r.encode.family))),
            ..noted(
                lane(m, s, Outcome::Convert),
                format!(
                    "{} × {}, {} fps",
                    o.width,
                    o.height,
                    num((fps * 100.0).round() / 100.0)
                ),
            )
        });
    } else {
        b.copy(0, s);
        if ["mp4", "mov"].contains(&ext) && s.codec == "hevc" {
            b.codecs.extend(tag("hevc", ext));
        }
        b.lanes.push(lane(m, s, Outcome::Copy));
    }
    let (mut n, mut extra) = (0, vec![]);
    let cut = !parts.is_empty();
    for x in m.streams.iter().filter(|x| x.index != s.index) {
        let gone = |why: &str| noted(lane(m, x, Outcome::Remove), why);
        let l = if x.is(Kind::Audio) {
            if !wanted(x) {
                lane(m, x, Outcome::Remove)
            } else {
                let at = b.expect.len();
                n += 1;
                match &sound[n - 1] {
                    None => {
                        b.copy(0, x);
                        lane(m, x, Outcome::Copy)
                    }
                    Some(a) => {
                        b.converts = true;
                        if multi && !fast {
                            b.codecs.extend(a.args.iter().cloned());
                            b.map_from(
                                format!("[a{}]", n - 1),
                                x,
                                &a.codec,
                                Some(a.channels),
                                a.rate,
                            );
                            extra.extend(language(x, at));
                        } else if rebuilt {
                            b.codecs.extend(a.args.iter().cloned());
                            let k = b.map(0, x, &a.codec, Some(a.channels), a.rate);
                            let mut f = vec!["aresample=async=1:first_pts=0".to_string()];
                            f.extend(pics.sound.iter().cloned());
                            f.extend(tempo(r.speed));
                            f.extend(a.filter.clone());
                            b.codecs.extend([format!("-filter:a:{k}"), f.join(",")]);
                        } else {
                            b.convert(0, x, a);
                        }
                        extra.extend(clean_stats(m, at));
                        noted(lane(m, x, Outcome::Convert), a.label.clone())
                    }
                }
            }
        } else if x.is(Kind::Video) && !fast {
            gone("Only the main video is edited")
        } else if x.is(Kind::Subtitle) && !r.subtitles {
            lane(m, x, Outcome::Remove)
        } else if x.is(Kind::Subtitle) && retimed {
            gone(if sped {
                "Its timing wouldn't match the new speed"
            } else if pics.retimed {
                "Its timing wouldn't match any more"
            } else {
                "Its timing can't follow several parts"
            })
        } else if x.is(Kind::Cover) && cut {
            gone("Cover art isn't kept when cutting")
        } else {
            carry(&mut b, m, ext, &c, x);
            b.lanes.pop().unwrap()
        };
        b.lanes.push(l);
    }
    if r.sound.mode == "none" && m.has(Kind::Audio) {
        changes.push("Remove audio".into());
    } else if !tracks.is_empty() {
        let left = m.of(Kind::Audio).count() - tracks.len();
        let made: Vec<_> = sound.iter().flatten().collect();
        changes.push(match made.first() {
            None => "Copy audio without re-encoding".into(),
            Some(x) => format!("Convert audio to {}", x.label),
        });
        let at = changes.len() - 1;
        changes.splice(at..at, sound_said);
        warnings.append(&mut sound_warned);
        if left > 0 {
            changes.push(format!(
                "Leave out {left} audio track{}",
                if left > 1 { "s" } else { "" }
            ));
        }
        if made.iter().any(|x| x.channels < 6)
            && tracks.iter().any(|t| t.channels.unwrap_or(2) > 2)
            && r.sound.channels == 0
        {
            warnings.push(
                "Surround sound is mixed to stereo, because this audio format can't hold it."
                    .into(),
            );
        }
    }
    if m.has(Kind::Subtitle) && r.subtitles && retimed {
        warnings.push("Subtitles are left out, because their timing wouldn't match.".into());
    }
    let drop_chapters = !r.metadata || retimed;
    let mut added = None;
    if let Some(u) = &r.embed {
        let d = u
            .doc
            .as_ref()
            .ok_or_else(|| AppError::new("Choose the subtitles to add."))?;
        if c.text.0.is_empty() {
            return err(format!(
                "{} can't hold subtitles. Choose MP4 or MKV.",
                c.label
            ));
        }
        if pics.retimed {
            return err(
                "Added subtitles wouldn't match after a freeze frame or playing backwards.",
            );
        }
        subs::check(d)?;
        let mut d = if parts.is_empty() {
            d.clone()
        } else {
            subs::remap(d, &parts)
        };
        for q in &mut d.cues {
            (q.start, q.end) = (q.start / r.speed, q.end / r.speed);
        }
        let n = b.inputs.iter().filter(|a| *a == "-i").count();
        b.input(&strs(&["-f", "srt"]), "embed.srt");
        let like = StreamInfo {
            kind: Some(Kind::Subtitle),
            codec: "subrip".into(),
            ..Default::default()
        };
        let k = b.map_from(format!("{n}:0"), &like, c.text.0, None, None);
        b.codecs.extend([format!("-c:s:{k}"), c.text.1.into()]);
        if !u.lang.is_empty() {
            let l: String = u
                .lang
                .chars()
                .filter(char::is_ascii_alphabetic)
                .take(3)
                .collect();
            extra.extend([format!("-metadata:s:s:{k}"), format!("language={l}")]);
        }
        b.lanes.push(Lane {
            id: "embed".into(),
            kind: Kind::Subtitle,
            label: u
                .path
                .rsplit(['\\', '/'])
                .next()
                .unwrap_or("Subtitles")
                .into(),
            detail: codec_name(c.text.0),
            outcome: Outcome::Add,
            word: None,
            note: None,
            from: 0.0,
            to: 1.0,
        });
        changes.push("Add the subtitles as a track".into());
        added = Some(subs::write(&d, "srt"));
    }
    if m.chapters > 0 && r.metadata && drop_chapters {
        warnings.push("Chapters are left out, because their timing wouldn't match.".into());
    }
    if fast && cut {
        let early = parts
            .iter()
            .zip(&keys)
            .map(|(p, k)| p.0 - k)
            .fold(0.0, f64::max);
        if early > 0.05 {
            warnings.push(format!("A fast cut can only begin at a keyframe, so {} up to {} s earlier than you chose. Use a precise cut to start exactly there.", if multi { "some parts begin" } else { "the video begins" }, num((early * 100.0).ceil() / 100.0)));
        }
    }

    /* Runs */
    let meta = strs(&[
        "-map_metadata",
        if r.metadata { "0" } else { "-1" },
        "-map_chapters",
        if drop_chapters { "-1" } else { "0" },
    ]);
    let size = if by_size {
        r.encode.target
    } else if let Some(x) = &enc {
        (x.kbps + audio_kbps) * 125.0 * len
    } else {
        let gone: f64 = m
            .of(Kind::Audio)
            .filter(|x| !wanted(x))
            .map(|x| size_of(x, source_len))
            .sum();
        (m.size as f64 - gone).max(0.0)
            * if source_len > 0.0 {
                kept / source_len
            } else {
                1.0
            }
    };
    let mut before = drawn.before;
    let mut files = drawn.files;
    files.extend(pics.files.iter().cloned());
    files.extend(added.map(|t| ("embed.srt".to_string(), t)));
    if let Some(f) = steady {
        // Follows the camera through the whole video before anything is encoded.
        let mut a = b.inputs.clone();
        match steady_graph {
            Some(g) => a.extend(["-filter_complex".into(), g, "-map".into(), "[v]".into()]),
            None => a.extend([
                "-map".into(),
                format!("0:{}", s.index),
                "-filter:v:0".into(),
                f,
            ]),
        }
        if let Some(t) = limit {
            a.extend(["-t".into(), format!("{:.6}", t * r.speed)]);
        }
        a.extend(strs(&["-an", "-sn", "-dn", "-f", "null", NULL]));
        before.push(Pass {
            args: a,
            weight: 0.6,
        });
    }
    let measured = !probes.is_empty();
    for (_, index, head) in probes {
        let mut a = b.inputs.clone();
        let n = parts.len().max(1);
        let mut f = String::new();
        for i in 0..n {
            f += &format!("[{i}:{index}]aresample=async=1:first_pts=0[s{i}];");
        }
        for i in 0..n {
            f += &format!("[s{i}]");
        }
        f += &format!("concat=n={n}:v=0:a=1[j];[j]");
        let mut l = pics.sound.clone();
        l.extend(tempo(r.speed));
        l.extend(head);
        f += &format!("{}[o]", l.join(","));
        a.extend(["-filter_complex".into(), f, "-map".into(), "[o]".into()]);
        if let Some(t) = limit {
            a.extend(["-t".into(), format!("{t:.6}")]);
        }
        a.extend(strs(&["-f", "null", NULL]));
        before.push(Pass {
            args: a,
            weight: 0.1,
        });
    }
    let maps = b.maps.clone();
    let inputs = b.inputs.clone();
    let mut tail = vec![];
    if let Some(f) = &graph {
        tail.extend(["-filter_complex".into(), f.clone()]);
    }
    tail.extend(meta.iter().cloned());
    tail.extend(extra);
    if cut && fast {
        tail.extend(strs(&["-avoid_negative_ts", "make_zero"]));
    } else if cut && sound.iter().any(Option::is_none) && !sound.is_empty() {
        // Copied audio must begin with the first kept frame, not at the keyframe before it.
        tail.extend(strs(&["-copypriorss", "0"]));
    }
    if let Some(t) = limit.filter(|_| b.count[2] > 0) {
        // A subtitle that begins before the cut must not make the file longer than its picture.
        tail.extend([
            "-bsf:s".into(),
            format!("setts=duration=min(DURATION\\,max(1\\,{t:.3}/TB-PTS))"),
        ]);
    }
    tail.extend(faststart(ext));
    if let Some([one, two]) = enc.as_ref().and_then(|x| x.passes.clone()) {
        let mut a = inputs;
        if let Some(f) = &first_graph {
            a.extend(["-filter_complex".into(), f.clone()]);
        }
        a.extend(maps[..2].iter().cloned());
        a.extend(video_args.iter().cloned());
        a.extend(one);
        if let Some(t) = limit {
            a.extend(["-t".into(), format!("{t:.6}")]);
        }
        a.extend(strs(&["-an", "-sn", "-dn", "-f", "null", NULL]));
        before.push(Pass {
            args: a,
            weight: 0.6,
        });
        tail.extend(two);
    }
    if !parts_run.is_empty() {
        let part_ext = if ext == "webm" { "webm" } else { ext };
        let codecs = std::mem::take(&mut b.codecs);
        b.codecs = strs(&["-c", "copy"]);
        b.inputs.clear();
        let mut list = String::new();
        for (i, o) in parts_run.iter().enumerate() {
            let file = format!("part{i}.{part_ext}");
            let mut a = o.clone();
            a.extend(strs(&super::LOCAL_ONLY));
            a.extend(["-i".into(), m.path.clone()]);
            a.extend(b.maps.iter().cloned());
            a.extend(codecs.iter().cloned());
            a.extend(strs(&[
                "-map_chapters",
                "-1",
                "-avoid_negative_ts",
                "make_zero",
                "-f",
                muxer(ext),
                &file,
            ]));
            before.push(Pass {
                args: a,
                weight: 0.5 / parts.len() as f64,
            });
            list += &format!("file '{file}'\n");
        }
        files.push(("list.txt".into(), list));
        b.input(&strs(&["-f", "concat", "-safe", "0"]), "list.txt");
        b.input(&[], &m.path);
        b.maps = strs(&["-map", "0"]);
        if ["mp4", "mov"].contains(&ext) && s.codec == "hevc" {
            b.codecs.extend(tag("hevc", ext));
        }
        tail = strs(&[
            "-map_metadata",
            if r.metadata { "1" } else { "-1" },
            "-map_chapters",
            "-1",
        ]);
        let kept: Vec<&StreamInfo> = std::iter::once(s).chain(tracks.iter().copied()).collect();
        for (i, x) in kept.iter().enumerate() {
            tail.extend(language(x, i));
        }
        tail.extend(faststart(ext));
    }
    let known = m.duration.is_some();
    let (args, streams, lanes, copy) = b.finish(ext, tail, limit);
    let edited = cut
        || sped
        || !r.edit.is_empty()
        || r.burn.is_some()
        || effects
        || r.embed.is_some()
        || !pics.is_empty()
        || (r.hdr == "sdr" && s.hdr.is_some());
    let transfer = enc
        .as_ref()
        .filter(|x| x.hdr)
        .and(s.transfer.clone())
        .filter(|_| s.hdr.as_deref() != Some("Dolby Vision"));
    let mut view = enc.as_ref().map(|x| x.view.clone()).unwrap_or(VideoView {
        width: s.view_width.unwrap_or(0),
        height: s.view_height.unwrap_or(0),
        fps: source_fps,
        kbps: s.kbps,
        families: families(ext).to_vec(),
        ..Default::default()
    });
    view.audio_kbps = audio_kbps;
    view.why = reason.clone().filter(|w| r.encode.copy && !w.is_empty());
    view.suggest = plan.suggest;
    if fast {
        view.starts = keys;
    }
    if by_size && blocked.is_none() && r.encode.target >= m.size as f64 && !edited {
        warnings.push("The target is larger than the original. A bigger file can't look better than the source.".into());
    }
    let quality = match (&enc, &reason) {
        (Some(x), why) => Quality {
            text: match why.as_deref() {
                Some(w) if !w.is_empty() => format!("{} {w}", x.quality.text),
                _ => x.quality.text.clone(),
            },
            ..x.quality.clone()
        },
        _ if !copy => Quality {
            tone: "info",
            title: "Video keeps its quality".into(),
            text: "The video is copied exactly as it is. Only the audio is converted.".into(),
        },
        _ => copied(&lanes, cut),
    };
    if !edited && copy && m.container == ext && b_same(&lanes) {
        blocked = Some("Nothing would change yet. Choose an edit or different settings.".into());
    }
    Ok(Built {
        args,
        expect: Expect {
            streams,
            duration: known.then_some(len),
            strict: known,
            slack: 0.0,
            gap: edited.then_some(if fast { 1.5 } else { 0.6 }),
            size: g.as_ref().map(|_| (pics.width, pics.height)),
            transfer,
            ..Default::default()
        },
        lanes,
        quality,
        ext: ext.into(),
        size,
        duration: known.then_some(len),
        total: known.then_some(len),
        blocked,
        copy,
        before,
        files,
        assets: pics.assets,
        silent_ok: measured,
        heavy: !fast,
        changes,
        warnings,
        video: Some(view),
        limit: by_size.then_some(r.encode.target),
        suffix: Some(
            if edited {
                " - edited"
            } else if by_size {
                " - compressed"
            } else {
                " - converted"
            }
            .into(),
        ),
        ..Default::default()
    })
}
fn b_same(lanes: &[Lane]) -> bool {
    lanes.iter().all(|l| l.outcome == Outcome::Copy)
}

/* Subtitles in the picture -------------------------------------------------- */
#[derive(Default)]
pub struct Drawn {
    pub filters: Vec<String>,
    pub files: Vec<(String, String)>,
    pub before: Vec<Pass>,
    pub notes: Vec<String>,
}
/// Filters that draw text on frames of this size. `parts` are the kept parts of the source, and
/// `speed` applies when the frames already run at another speed. File names stay relative to the
/// work folder, so no path ever needs quoting inside a filter.
pub fn draw(
    e: &Engine,
    m: &MediaInfo,
    u: &Burn,
    w: u32,
    h: u32,
    parts: &[(f64, f64)],
    speed: f64,
) -> Res<Drawn> {
    if !e.filters.contains("ass") {
        return err("The installed FFmpeg can't draw subtitles. It needs a build with libass.");
    }
    let d = u
        .doc
        .as_ref()
        .ok_or_else(|| AppError::new("Choose the subtitles to draw."))?;
    subs::check(d)?;
    let mut o = Drawn::default();
    let doc = if parts.len() > 1 {
        subs::remap(d, parts)
    } else {
        d.clone()
    };
    let ass = ["ass", "ssa"].contains(&d.format.as_str());
    let own = u.style.keep && ass;
    let (name, text) = if own {
        (format!("burn.{}", d.format), subs::write(&doc, &d.format))
    } else {
        ("burn.ass".into(), subs::styled_ass(&doc, &u.style, w, h))
    };
    if ass && !own {
        o.notes.push(
            "The subtitles' own fonts, colours and positions are replaced by your style.".into(),
        );
    }
    o.files.push((name.clone(), text));
    let mut fonts = String::new();
    if own {
        let mut a = vec![];
        for (i, s) in m.of(Kind::Attachment).enumerate() {
            let (file, kind) = s.attached.clone().unwrap_or_default();
            let x = file.rsplit('.').next().unwrap_or("").to_lowercase();
            if kind.contains("font") || ["ttf", "otf", "ttc"].contains(&x.as_str()) {
                a.extend([
                    format!("-dump_attachment:{}", s.index),
                    format!("font{i}.ttf"),
                ]);
            }
        }
        if !a.is_empty() {
            a.extend(strs(&super::LOCAL_ONLY));
            a.extend([
                "-i".into(),
                m.path.clone(),
                "-map".into(),
                format!("0:{}", picture(m)?.index),
            ]);
            a.extend(strs(&["-c", "copy", "-t", "0", "-f", "null", NULL]));
            o.before.push(Pass {
                args: a,
                weight: 0.01,
            });
            fonts = ":fontsdir=.".into();
        }
    }
    let from = if parts.len() == 1 { parts[0].0 } else { 0.0 };
    let moved = from > 0.0 || (speed - 1.0).abs() > 1e-6;
    if moved {
        o.filters
            .push(format!("setpts=PTS*{}+{from:.6}/TB", num(speed)));
    }
    o.filters.push(format!("ass={name}{fonts}"));
    if moved {
        o.filters
            .push(format!("setpts=(PTS-{from:.6}/TB)/{}", num(speed)));
    }
    Ok(o)
}

/* GIF -------------------------------------------------------------------- */
/// Two runs: the first finds the best colours, so memory use stays flat however long the clip is.
fn gif(e: &Engine, m: &MediaInfo, s: &StreamInfo, r: &Recipe, parts: &[(f64, f64)]) -> Res<Built> {
    if !e.filters.contains("palettegen") || !e.encoders.contains("gif") {
        return err("The installed FFmpeg can't create GIFs.");
    }
    let g = geometry(s, &r.edit, true)?;
    let fps = if r.encode.fps > 0.0 {
        r.encode.fps.clamp(1.0, 50.0)
    } else {
        s.fps.unwrap_or(15.0).min(15.0)
    };
    let whole = [(0.0, m.duration.unwrap_or(0.0))];
    let list = if parts.is_empty() { &whole[..] } else { parts };
    let kept: f64 = list.iter().map(|p| p.1 - p.0).sum();
    let pics = filters::video(
        &filters::Around {
            e,
            s,
            width: g.width,
            height: g.height,
            fps: s.fps.unwrap_or(30.0),
            len: (kept > 0.0).then_some(kept),
            parts,
            speed: r.speed,
            still: None,
        },
        &r.filters,
        &r.overlays,
    )?;
    let (width, height) = (pics.width, pics.height);
    let plain = pics.is_empty();
    let fps = pics.fps.as_ref().map_or(fps, |f| f.0.min(50.0));
    let len = (kept + pics.extra) / r.speed;
    let colors = r.gif_colors.clamp(8, 256);
    let mut b = Builder::new(m);
    b.inputs.clear();
    for p in list {
        let mut o = vec!["-ss".to_string(), format!("{:.6}", p.0)];
        if p.1 > p.0 {
            o.extend(["-t".into(), format!("{:.6}", p.1 - p.0)]);
        }
        b.input(&o, &m.path);
    }
    let mut chain = vec![];
    let mut pace = vec![];
    if (r.speed - 1.0).abs() > 1e-6 {
        pace.push(format!("setpts=PTS/{}", num(r.speed)));
    }
    pace.extend(pics.fps.iter().map(|f| f.1.clone()));
    pace.push(format!("fps={}", num(fps)));
    if plain {
        // Dropping frames first saves resizing the ones that are thrown away.
        chain.append(&mut pace);
    }
    if s.interlaced {
        chain.splice(0..0, g.filters.iter().cloned());
    } else {
        chain.extend(g.filters.iter().cloned());
    }
    let mut warnings = g.notes.clone();
    if s.hdr.is_some() {
        chain.push(tone_map(e)?);
        warnings.push("HDR colours are converted for ordinary screens.".into());
    }
    let steady = pics.detect.as_ref().map(|(at, look)| {
        let mut f = chain.clone();
        f.extend(pics.filters[..*at].iter().cloned());
        f.push(look.clone());
        f.join(",")
    });
    chain.extend(pics.filters.iter().cloned());
    warnings.extend(pics.warnings.iter().cloned());
    let mut drawn = Drawn::default();
    if let Some(u) = &r.burn {
        let speed = if plain { r.speed } else { 1.0 };
        drawn = draw(e, m, u, width, height, parts, speed)?;
        chain.push("settb=1/1000000".into());
        chain.extend(drawn.filters.iter().cloned());
        warnings.append(&mut drawn.notes);
    }
    chain.extend(pics.last.iter().cloned());
    chain.append(&mut pace);
    let mut head = String::new();
    for i in 0..list.len() {
        head += &format!("[{i}:{}]", s.index);
    }
    if list.len() > 1 {
        head += &format!("concat=n={}:v=1:a=0,", list.len());
    }
    if let Some(f) = steady {
        let mut a = b.inputs.clone();
        a.extend([
            "-filter_complex".into(),
            format!("{head}{f}[o]"),
            "-map".into(),
            "[o]".into(),
        ]);
        a.extend(strs(&["-f", "null", NULL]));
        drawn.before.push(Pass {
            args: a,
            weight: 0.6,
        });
    }
    head += &chain.join(",");
    let mut one = b.inputs.clone();
    one.extend([
        "-filter_complex".into(),
        format!("{head},palettegen=max_colors={colors}:stats_mode=diff[p]"),
    ]);
    one.extend(strs(&[
        "-map",
        "[p]",
        "-frames:v",
        "1",
        "-update",
        "1",
        "-f",
        "image2",
        "palette.png",
    ]));
    b.input(&[], "palette.png");
    b.converts = true;
    b.map_from("[v]".into(), s, "gif", None, None);
    b.codecs = strs(&["-c:v:0", "gif"]);
    let tail = vec![
        "-filter_complex".into(),
        format!(
            "{head}[x];[x][{}:v]paletteuse=dither=sierra2_4a:diff_mode=rectangle[v]",
            list.len()
        ),
        "-loop".into(),
        if r.gif_loop { "0" } else { "-1" }.into(),
    ];
    b.lanes.push(Lane {
        word: Some("To GIF".into()),
        ..noted(
            lane(m, s, Outcome::Convert),
            format!("{width} × {height}, {} fps", num(fps)),
        )
    });
    for x in m.streams.iter().filter(|x| x.index != s.index) {
        b.lanes.push(if x.is(Kind::Audio) {
            noted(lane(m, x, Outcome::Remove), "GIFs have no sound")
        } else {
            lane(m, x, Outcome::Remove)
        });
    }
    let frames = len * fps;
    let size = f64::from(width)
        * f64::from(height)
        * frames
        * 0.28
        * (f64::from(colors) / 256.0).powf(0.4);
    if size > 50e6 {
        warnings.push("This GIF will be large. A shorter part, smaller size or fewer frames per second helps. An MP4 is usually 10 times smaller.".into());
    }
    let mut changes: Vec<String> = describe(parts, &[], false).into_iter().collect();
    changes.extend(g.changes.iter().cloned());
    changes.extend(pics.changes.iter().cloned());
    if (r.speed - 1.0).abs() > 1e-6 {
        changes.push(format!("Play at {}× speed", num(r.speed)));
    }
    changes.push(format!(
        "GIF with {} frames per second, {colors} colours, {}",
        num(fps),
        if r.gif_loop {
            "repeating"
        } else {
            "played once"
        }
    ));
    let known = len > 0.0;
    let (args, streams, lanes, copy) = b.finish("gif", tail, None);
    Ok(Built {
        args,
        expect: Expect {
            streams,
            duration: known.then_some(len),
            gap: Some(0.6),
            size: Some((width, height)),
            ..Default::default()
        },
        lanes,
        quality: Quality {
            tone: "info",
            title: "Made for short clips".into(),
            text: format!("GIFs hold at most 256 colours and no sound. About {} frames. The size is a rough estimate.", frames.round()),
        },
        ext: "gif".into(),
        size,
        duration: known.then_some(len),
        total: known.then_some(len),
        copy,
        before: drawn
            .before
            .into_iter()
            .chain([Pass {
                args: one,
                weight: 0.8,
            }])
            .collect(),
        files: drawn.files.into_iter().chain(pics.files).collect(),
        assets: pics.assets,
        heavy: true,
        changes,
        warnings,
        blocked: (frames > 20_000.0).then(|| "This GIF would have over 20,000 frames. Choose a shorter part.".into()),
        video: Some(VideoView {
            encodes: true,
            width,
            height,
            fps,
            encoder: "gif".into(),
            encoder_label: "GIF".into(),
            ..Default::default()
        }),
        suffix: Some(String::new()),
        ..Default::default()
    })
}

/* Pictures --------------------------------------------------------------- */
pub fn frames(e: &Engine, m: &MediaInfo, op: &Operation) -> Res<Built> {
    let Operation::Frames {
        edit,
        mode,
        start,
        end,
        every,
        format,
        quality,
    } = op
    else {
        unreachable!()
    };
    let s = picture(m)?;
    let (codec, encoder, name) = match format.as_str() {
        "png" => ("png", "png", "PNG"),
        "jpg" => ("mjpeg", "mjpeg", "JPEG"),
        "webp" => ("webp", "libwebp", "WebP"),
        _ => return err("Choose PNG, JPEG or WebP."),
    };
    if !e.encoders.contains(encoder) {
        return err(format!(
            "The installed FFmpeg can't create {name} pictures."
        ));
    }
    let g = geometry(s, edit, true)?;
    let total = m.duration.unwrap_or(0.0);
    let single = mode == "one";
    let fps = s.fps.unwrap_or(30.0);
    let from = start.max(0.0).min((total - 0.5 / fps).max(0.0));
    let to = if *end > 0.0 { end.min(total) } else { total };
    let len = to - from;
    if !single && len <= 0.0 {
        return err("The end must be after the start.");
    }
    if mode == "every" && !(0.04..=86_400.0).contains(every) {
        return err("Enter how many seconds apart the pictures should be.");
    }
    let mut chain = vec![];
    if mode == "every" {
        chain.push(format!("select='gte(t,{}*selected_n)'", num(*every)));
    }
    chain.extend(g.filters.iter().cloned());
    let mut warnings = g.notes.clone();
    if s.hdr.is_some() {
        chain.push(tone_map(e)?);
        warnings.push("HDR colours are converted for ordinary screens.".into());
    }
    chain.push(
        match format.as_str() {
            "png" => "format=rgb24",
            "jpg" => "scale=out_range=pc,format=yuvj420p",
            _ => "format=yuv420p",
        }
        .into(),
    );
    let q = (*quality).clamp(1, 100);
    let count = match mode.as_str() {
        "one" => 1,
        "every" => ((len - 0.001) / every).floor() as u64 + 1,
        _ => (len * fps).round().max(1.0) as u64,
    };
    let mut b = Builder::new(m);
    b.inputs.clear();
    let mut o = vec!["-ss".to_string(), format!("{from:.6}")];
    if !single {
        o.extend(["-t".into(), format!("{len:.6}")]);
    }
    b.input(&o, &m.path);
    b.converts = true;
    b.map(0, s, codec, None, None);
    b.codecs = strs(&["-c:v", encoder]);
    match format.as_str() {
        "jpg" => b.codecs.extend([
            "-q:v".into(),
            num((2.0 + f64::from(100 - q) * 0.18).round()),
        ]),
        "webp" => b.codecs.extend(["-quality".into(), q.to_string()]),
        _ => {}
    }
    let mut a = b.inputs;
    a.extend(b.maps);
    a.extend(["-vf".into(), chain.join(",")]);
    a.extend(b.codecs);
    a.extend(strs(&["-an", "-sn", "-dn", "-map_metadata", "-1"]));
    if single {
        a.extend(strs(&["-frames:v", "1", "-update", "1"]));
    } else {
        a.extend(strs(&["-fps_mode", "passthrough"]));
    }
    a.extend(strs(&["-f", "image2"]));
    b.lanes.push(Lane {
        word: Some(format!("To {name}")),
        from: if single || total <= 0.0 {
            0.0
        } else {
            from / total
        },
        to: if single || total <= 0.0 {
            1.0
        } else {
            to / total
        },
        ..noted(
            lane(m, s, Outcome::Convert),
            format!("{} × {}", g.width, g.height),
        )
    });
    let px = f64::from(g.width) * f64::from(g.height);
    let each = px
        * match format.as_str() {
            "png" => 1.3,
            "jpg" => 0.05 + 0.35 * (f64::from(q) / 100.0).powi(3),
            _ => 0.03 + 0.22 * (f64::from(q) / 100.0).powi(3),
        };
    let size = each * count as f64;
    if count > 1000 || size > 1e9 {
        warnings.push(format!(
            "This creates about {count} pictures, roughly {} MB. Increase the time between pictures or choose a shorter part if that's more than you need.",
            (size / MB).round()
        ));
    }
    let mut changes = vec![match mode.as_str() {
        "one" => format!("Save the frame at {}", clock(from)),
        "every" => format!(
            "Save a frame every {} s from {} to {}",
            num(*every),
            clock(from),
            clock(to)
        ),
        _ => format!("Save every frame from {} to {}", clock(from), clock(to)),
    }];
    changes.extend(g.changes.iter().cloned());
    changes.push(if single {
        format!("One {name} picture")
    } else {
        format!("About {count} {name} pictures in a new folder")
    });
    Ok(Built {
        args: a,
        expect: Expect {
            streams: b.expect,
            size: Some((g.width, g.height)),
            images: (!single).then_some((count, 2 + count / 50)),
            ..Default::default()
        },
        lanes: b.lanes,
        quality: if format == "png" {
            original("PNG keeps every detail of the frame. Files are larger.")
        } else {
            Quality {
                tone: "info",
                title: "Smaller pictures".into(),
                text: format!(
                    "{name} leaves out detail that's hard to see. Choose PNG to keep everything."
                ),
            }
        },
        ext: if single {
            format.clone()
        } else {
            String::new()
        },
        size,
        duration: (!single).then_some(len),
        total: m.duration,
        blocked: (count > 100_000).then(|| {
            "That's over 100,000 pictures. Choose a shorter part or more time between them.".into()
        }),
        pattern: (!single).then(|| format!("frame-%05d.{format}")),
        heavy: !single,
        changes,
        warnings,
        images: Some(count),
        suffix: Some(if single {
            format!(" - {}", clock(from).replace(':', "."))
        } else {
            " - frames".into()
        }),
        ..Default::default()
    })
}

/* Merge ------------------------------------------------------------------ */
/// Differences that make joining without encoding unsafe, in plain words.
fn differences(all: &[&MediaInfo]) -> Vec<String> {
    let v: Vec<_> = all.iter().map(|m| m.of(Kind::Video).next()).collect();
    let a: Vec<_> = all.iter().map(|m| m.of(Kind::Audio).next()).collect();
    let same = |f: &dyn Fn(usize) -> String| (1..all.len()).all(|i| f(i) == f(0));
    let vs = |f: &dyn Fn(&StreamInfo) -> String| same(&|i| v[i].map(f).unwrap_or_default());
    let aus = |f: &dyn Fn(&StreamInfo) -> String| same(&|i| a[i].map(f).unwrap_or_default());
    let mut d = vec![];
    if !vs(&|s| s.codec.clone()) {
        d.push("video format");
    }
    if !vs(&|s| format!("{:?}{:?}{}", s.width, s.height, s.rotation))
        || !vs(&|s| format!("{:?}", s.sar.map(|x| (x * 100.0).round())))
    {
        d.push("picture size or shape");
    }
    if !vs(&|s| format!("{:.2}", s.fps.unwrap_or(0.0))) {
        d.push("frame rate");
    }
    if !vs(&|s| format!("{:?}{:?}{:?}", s.pix_fmt, s.transfer, s.primaries)) {
        d.push("colour format");
    }
    if !same(&|i| a[i].is_some().to_string()) {
        d.push("audio, which some files don't have");
    } else if !aus(&|s| format!("{}{:?}{:?}", s.codec, s.sample_rate, s.channels)) {
        d.push("audio format");
    }
    if d.is_empty()
        && (!vs(&|s| format!("{:?}{:?}", s.setup, s.profile))
            || !aus(&|s| format!("{:?}{:?}", s.setup, s.profile)))
    {
        d.push("encoder settings");
    }
    d.into_iter().map(String::from).collect()
}

pub fn merge(e: &Engine, m: &MediaInfo, others: &[Arc<MediaInfo>], op: &Operation) -> Res<Built> {
    let Operation::Merge {
        container: ext,
        encode: c,
        sound,
        width,
        height,
        ..
    } = op
    else {
        unreachable!()
    };
    let all: Vec<&MediaInfo> = std::iter::once(m)
        .chain(others.iter().map(|x| x.as_ref()))
        .collect();
    if all.len() > 50 {
        return err("Join at most 50 files at a time.");
    }
    let mut lens = vec![];
    for x in &all {
        if !x.has(Kind::Video) {
            return err(format!("{} has no video. Remove it to continue.", x.name));
        }
        lens.push(x.duration.ok_or_else(|| {
            AppError::new(format!(
                "The length of {} is unknown, so it can't be joined.",
                x.name
            ))
        })?);
    }
    let len: f64 = lens.iter().sum();
    let k = container(ext).ok_or_else(|| AppError::new("Choose a file type."))?;
    let v: Vec<&StreamInfo> = all
        .iter()
        .filter_map(|x| x.of(Kind::Video).next())
        .collect();
    let a: Vec<Option<&StreamInfo>> = all.iter().map(|x| x.of(Kind::Audio).next()).collect();
    let has_audio = a.iter().any(Option::is_some) && sound.mode != "none";
    let diff = differences(&all);
    let first = v[0];
    let holds = fit(ext, &k, first) == Fit::Copy
        && (!has_audio || a[0].is_some_and(|x| fit(ext, &k, x) == Fit::Copy));
    let resized = *width > 0
        && *height > 0
        && (Some(*width), Some(*height)) != (first.view_width, first.view_height);
    let copy =
        c.copy && diff.is_empty() && holds && sound.mode != "convert" && !resized && c.fps == 0.0;
    let mut warnings = vec![];
    if all.iter().any(|x| x.of(Kind::Audio).count() > 1) && has_audio {
        warnings.push("Only the first audio track of each file is used.".into());
    }
    if all.iter().any(|x| x.has(Kind::Subtitle)) {
        warnings.push("Subtitles are left out when joining.".into());
    }
    let mut at = 0.0;
    let lanes: Vec<Lane> = all
        .iter()
        .zip(&v)
        .zip(&lens)
        .enumerate()
        .map(|(i, ((x, s), d))| {
            let from = at / len;
            at += d;
            Lane {
                id: format!("f{i}"),
                kind: Kind::Video,
                label: x.name.clone(),
                detail: format!(
                    "{} × {}, {} fps, {}",
                    s.view_width.unwrap_or(0),
                    s.view_height.unwrap_or(0),
                    num((s.fps.unwrap_or(0.0) * 100.0).round() / 100.0),
                    codec_name(&s.codec)
                ),
                outcome: if copy {
                    Outcome::Copy
                } else {
                    Outcome::Convert
                },
                word: None,
                note: None,
                from,
                to: at / len,
            }
        })
        .collect();
    let mut b = Builder::new(m);
    b.inputs.clear();
    let mut changes = vec![format!("Join {} files ({} long)", all.len(), clock(len))];
    let blocked = (all.len() < 2).then(|| "Add at least one more video.".to_string());
    let gap = Some(0.6 + 0.12 * all.len() as f64);
    let base = |b: Builder, tail: Vec<String>| {
        let (args, streams, _, copy) = b.finish(ext, tail, None);
        (args, streams, copy)
    };
    if copy {
        // Forward slashes are safest in a list file, and a quote inside a name must be escaped.
        let list: String = all
            .iter()
            .map(|x| {
                format!(
                    "file '{}'\n",
                    x.path.replace('\\', "/").replace('\'', r"'\''")
                )
            })
            .collect();
        b.input(&strs(&["-f", "concat", "-safe", "0"]), "list.txt");
        b.input(&[], &m.path);
        b.map(0, first, &first.codec, None, None);
        if let Some(x) = a[0].filter(|_| has_audio) {
            b.map(0, x, &x.codec, x.channels, None);
        }
        if ["mp4", "mov"].contains(&ext.as_str()) && first.codec == "hevc" {
            b.codecs.extend(tag("hevc", ext));
        }
        let mut tail = strs(&["-map_metadata", "1", "-map_chapters", "-1"]);
        tail.extend(faststart(ext));
        changes.push("Copy video and audio without re-encoding".into());
        let (args, streams, _) = base(b, tail);
        return Ok(Built {
            args,
            expect: Expect {
                streams,
                duration: Some(len),
                strict: true,
                gap,
                ..Default::default()
            },
            lanes,
            quality: original("These files match, so they're joined without re-encoding."),
            ext: ext.clone(),
            size: all.iter().map(|x| x.size as f64).sum(),
            duration: Some(len),
            total: Some(len),
            blocked,
            copy: true,
            files: vec![("list.txt".into(), list)],
            changes,
            warnings,
            video: Some(VideoView {
                width: first.view_width.unwrap_or(0),
                height: first.view_height.unwrap_or(0),
                fps: first.fps.unwrap_or(0.0),
                families: families(ext).to_vec(),
                ..Default::default()
            }),
            suffix: Some(" - joined".into()),
            ..Default::default()
        });
    }

    let fps = if c.fps > 0.0 {
        c.fps
    } else {
        v.iter()
            .filter_map(|s| s.fps)
            .fold(1.0, f64::max)
            .min(120.0)
    };
    let (w, h) = if *width > 0 && *height > 0 {
        (*width, *height)
    } else {
        (
            first.view_width.unwrap_or(1280),
            first.view_height.unwrap_or(720),
        )
    };
    let shape = Shape {
        width: even(f64::from(w)),
        height: even(f64::from(h)),
        fps,
    };
    if shape.width.min(shape.height) < 16 || shape.width.max(shape.height) > 8192 {
        return err("Enter a size between 16 and 8192 pixels.");
    }
    // HDR and ordinary clips can't share one file, so HDR is kept only when all of them match.
    let same_hdr = v
        .iter()
        .all(|s| s.transfer == first.transfer && s.hdr == first.hdr);
    let mut like = first.clone();
    like.kbps = None;
    if !same_hdr {
        (like.hdr, like.transfer) = (None, None);
        warnings.push(
            "Some files are HDR and others aren't. HDR colours are converted for ordinary screens."
                .into(),
        );
    }
    let channels =
        if a.iter().all(|x| x.is_some_and(|x| x.channels == Some(6))) && k.audio_format != "mp3" {
            6
        } else {
            2
        };
    let model = StreamInfo {
        kind: Some(Kind::Audio),
        channels: Some(channels),
        sample_rate: Some(48000),
        codec: "aac".into(),
        index: a.iter().flatten().next().map_or(0, |x| x.index),
        ..Default::default()
    };
    let audio = if has_audio {
        Some(encode(e, &model, &sound_opts(sound, &model, &k)?, 0)?)
    } else {
        None
    };
    let audio_kbps = audio.as_ref().map_or(0.0, |x| x.kbps);
    let (mut blocked, mut hint) = (blocked, None);
    let wanted = match c.mode.as_str() {
        "bitrate" => Some(c.kbps.clamp(20.0, 400_000.0)),
        "size" => match budget(c.target, len, audio_kbps, 1, ext, fps) {
            Ok(x) => {
                hint = suggest(x, &shape, &c.family);
                Some(x)
            }
            Err(x) => {
                blocked = Some(x.message);
                Some(40.0)
            }
        },
        _ => None,
    };
    let x = encoder(e, c, ext, &like, &shape, wanted)?;
    warnings.extend(x.warnings.iter().chain(&x.notes).cloned());
    let graph = |with_audio: bool| -> Res<String> {
        let mut f = String::new();
        for (i, s) in v.iter().enumerate() {
            let mut p: Vec<String> = vec![];
            if s.interlaced {
                p.push("bwdif=mode=send_frame".into());
            }
            let (vw, vh) = (
                f64::from(s.view_width.unwrap_or(w)),
                f64::from(s.view_height.unwrap_or(h)),
            );
            let z = (f64::from(shape.width) / vw).min(f64::from(shape.height) / vh);
            let (sw, sh) = (
                even(vw * z).min(shape.width),
                even(vh * z).min(shape.height),
            );
            p.push(format!("scale={sw}:{sh}"));
            p.push(format!(
                "pad={}:{}:(ow-iw)/2:(oh-ih)/2",
                shape.width, shape.height
            ));
            p.push("setsar=1".into());
            p.push(format!("fps={}", num(fps)));
            if s.hdr.is_some() && !(x.hdr && same_hdr) {
                p.push(tone_map(e)?);
            }
            p.push(format!("format={}", x.pix));
            f += &format!("[{i}:{}]{}[v{i}];", s.index, p.join(","));
        }
        if with_audio {
            let layout = if channels == 6 { "5.1" } else { "stereo" };
            for (i, t) in a.iter().enumerate() {
                f += &match t {
                    Some(t) => format!("[{i}:{}]aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts={layout}[a{i}];", t.index),
                    None => format!("anullsrc=r=48000:cl={layout},atrim=duration={:.6},aformat=sample_fmts=fltp:channel_layouts={layout}[a{i}];", lens[i]),
                };
            }
        }
        for i in 0..all.len() {
            f += &format!("[v{i}]");
            if with_audio {
                f += &format!("[a{i}]");
            }
        }
        f += &format!("concat=n={}:v=1:a={}[v]", all.len(), u8::from(with_audio));
        if with_audio {
            f += "[a]";
        }
        Ok(f)
    };
    for y in &all {
        b.input(&[], &y.path);
    }
    let inputs = b.inputs.clone();
    b.converts = true;
    b.map_from("[v]".into(), first, &c.family, None, None);
    b.codecs.extend(x.args.iter().cloned());
    if let Some(y) = &audio {
        b.map_from("[a]".into(), &model, &y.codec, Some(y.channels), y.rate);
        b.codecs.extend(y.args.iter().cloned());
        if let Some(l) = a[0].and_then(|s| s.lang.clone()) {
            b.codecs
                .extend(["-metadata:s:1".into(), format!("language={l}")]);
        }
    }
    let mut tail = vec!["-filter_complex".to_string(), graph(audio.is_some())?];
    tail.extend(strs(&["-map_metadata", "0", "-map_chapters", "-1"]));
    tail.extend(faststart(ext));
    let mut before = vec![];
    if let Some([one, two]) = x.passes.clone() {
        let mut p = inputs;
        p.extend(["-filter_complex".into(), graph(false)?]);
        p.extend(strs(&["-map", "[v]"]));
        p.extend(x.args.iter().cloned());
        p.extend(one);
        p.extend(strs(&["-an", "-f", "null", NULL]));
        before.push(Pass {
            args: p,
            weight: 0.6,
        });
        tail.extend(two);
    }
    changes.push(format!(
        "Make every file {} × {} at {} fps, with black bars where the shape differs",
        shape.width,
        shape.height,
        num((fps * 100.0).round() / 100.0)
    ));
    if has_audio && a.iter().any(Option::is_none) {
        changes.push("Add silence where a file has no audio".into());
    }
    changes.push(format!("Encode video as {}", x.view.encoder_label));
    if let Some(y) = &audio {
        changes.push(format!("Convert audio to {}", y.label));
    }
    let why = if !diff.is_empty() {
        format!(
            "These files have different {}, so they're converted to match.",
            list_words(&diff)
        )
    } else if !holds {
        format!(
            "{} can't take these tracks as they are, so they're converted.",
            k.label
        )
    } else {
        "You chose to encode, so every file is converted.".into()
    };
    let (args, streams, _) = base(b, tail);
    let transfer = if x.hdr && same_hdr {
        first.transfer.clone()
    } else {
        None
    };
    Ok(Built {
        args,
        expect: Expect {
            streams,
            duration: Some(len),
            strict: true,
            gap,
            size: Some((shape.width, shape.height)),
            transfer,
            ..Default::default()
        },
        lanes,
        quality: Quality {
            text: format!("{why} {}", x.quality.text),
            ..x.quality.clone()
        },
        ext: ext.clone(),
        size: if c.mode == "size" {
            c.target
        } else {
            (x.kbps + audio_kbps) * 125.0 * len
        },
        duration: Some(len),
        total: Some(len),
        blocked,
        copy: false,
        before,
        heavy: true,
        changes,
        warnings,
        video: Some(VideoView {
            audio_kbps,
            suggest: hint,
            ..x.view
        }),
        limit: (c.mode == "size").then_some(c.target),
        suffix: Some(" - joined".into()),
        ..Default::default()
    })
}
fn list_words(v: &[String]) -> String {
    match v {
        [a] => a.clone(),
        [a, b] => format!("{a} and {b}"),
        _ => format!("{} and {}", v[..v.len() - 1].join(", "), v[v.len() - 1]),
    }
}

/// Size of the finished picture.
pub fn sized(m: &MediaInfo, r: &Recipe) -> Res<(u32, u32)> {
    let g = geometry(picture(m)?, &r.edit, r.container == "gif")?;
    Ok((g.width, g.height))
}
/// The filters that turn a source frame into the edited picture, for comparing it with a sample.
/// Everything needed to draw one finished frame.
pub struct Finished {
    pub filters: Vec<String>,
    pub width: u32,
    pub height: u32,
    pub files: Vec<(String, String)>,
    pub assets: Vec<(String, std::path::PathBuf)>,
    pub before: Vec<Pass>,
}
/// The filters that make the frame at `at` look as it will in the export. Effects that need other frames
/// or change the timing are left out.
pub fn finished(e: &Engine, m: &MediaInfo, r: &Recipe, at: f64) -> Res<Finished> {
    let s = picture(m)?;
    let g = geometry(s, &r.edit, r.container == "gif")?;
    let pics = filters::video(
        &filters::Around {
            e,
            s,
            width: g.width,
            height: g.height,
            fps: s.fps.unwrap_or(30.0),
            len: m.duration,
            parts: &[],
            speed: 1.0,
            still: Some(at),
        },
        &r.filters,
        &r.overlays,
    )?;
    let mut f = g.filters;
    if s.hdr.is_some() {
        f.push(tone_map(e)?);
    }
    f.extend(pics.filters);
    let (mut files, mut before) = (pics.files, vec![]);
    if let Some(u) = &r.burn {
        let d = draw(e, m, u, pics.width, pics.height, &[(at, f64::MAX)], 1.0)?;
        f.extend(d.filters);
        files.extend(d.files);
        before = d.before;
    }
    if f.is_empty() {
        f.push("null".into());
    }
    Ok(Finished {
        filters: f,
        width: pics.width,
        height: pics.height,
        files,
        assets: pics.assets,
        before,
    })
}
/// The upright source, made small for quick previews. HDR is converted after scaling, which is many times
/// faster than converting every pixel of a large picture first.
pub fn small(e: &Engine, m: &MediaInfo, scale: &str) -> Res<String> {
    let s = picture(m)?;
    let mut f = geometry(s, &Edit::default(), false)?.filters;
    f.push(scale.into());
    if s.hdr.is_some() {
        f.push(tone_map(e)?);
    }
    Ok(f.join(","))
}
/// The cropped, turned and resized picture without filters, for comparing.
pub fn look(e: &Engine, m: &MediaInfo, r: &Recipe) -> Res<String> {
    let s = picture(m)?;
    let mut f = geometry(s, &r.edit, r.container == "gif")?.filters;
    if s.hdr.is_some() {
        f.push(tone_map(e)?);
    }
    Ok(joined(&f))
}
