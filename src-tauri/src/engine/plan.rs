//! Turns a request into FFmpeg arguments, the track lanes the user sees, and what the result must contain.
//! The audio and container tools live here; `video` builds on the same rules. All tools share the same encoding, compatibility and mapping rules.
use super::{Engine, LOCAL_ONLY};
use crate::domain::*;

/// What the finished file must look like. Checked with FFprobe before it gets its final name.
#[derive(Clone, Debug, Default)]
pub struct Expect {
    pub streams: Vec<Expected>,
    pub duration: Option<f64>,
    /// False when the source only gives an estimate, so a mismatch is a warning.
    pub strict: bool,
    /// Extra allowance for tracks that start late.
    pub slack: f64,
    /// Allowed difference in length, when the usual margin is too generous.
    pub gap: Option<f64>,
    pub size: Option<(u32, u32)>,
    /// Colour transfer that must survive, so HDR is never lost unnoticed.
    pub transfer: Option<String>,
    /// Number of pictures in a folder, with the allowed difference.
    pub images: Option<(u64, u64)>,
    /// Chapters that must be in the file.
    pub chapters: Option<usize>,
    /// Not a media file. Only its size can be checked.
    pub raw: bool,
}
#[derive(Clone, Debug)]
pub struct Expected {
    pub kind: Kind,
    pub codec: String,
    pub channels: Option<u32>,
    pub rate: Option<u32>,
}

/// An FFmpeg run before the last one. It writes only to the job's work folder.
#[derive(Clone, Debug)]
pub struct Pass {
    pub args: Vec<String>,
    /// Share of the total work, compared with 1 for the last run.
    pub weight: f64,
}

#[derive(Clone, Debug, Default)]
pub struct Built {
    /// Everything except the output path, which the queue appends.
    pub args: Vec<String>,
    pub expect: Expect,
    pub lanes: Vec<Lane>,
    pub quality: Quality,
    pub ext: String,
    pub size: f64,
    pub duration: Option<f64>,
    pub total: Option<f64>,
    pub blocked: Option<String>,
    pub needs: Needs,
    pub copy: bool,
    /// Name of the chosen track, used when several tracks come from one file.
    pub track_label: Option<String>,
    pub before: Vec<Pass>,
    /// Small text files the runs need, written to the work folder.
    pub files: Vec<(String, String)>,
    /// Files copied into the work folder, by the name the filters use.
    pub assets: Vec<(String, std::path::PathBuf)>,
    /// A silent track isn't a mistake here, so measuring it doesn't stop the export.
    pub silent_ok: bool,
    /// The output is a folder of pictures with this name pattern.
    pub pattern: Option<String>,
    /// Encodes video, so only one runs at a time.
    pub heavy: bool,
    pub changes: Vec<String>,
    pub warnings: Vec<String>,
    pub video: Option<VideoView>,
    pub images: Option<u64>,
    /// Size the user asked for.
    pub limit: Option<f64>,
    pub suffix: Option<String>,
}

pub fn codec_name(c: &str) -> String {
    match c {
        "h264" => "H.264",
        "hevc" => "H.265",
        "av1" => "AV1",
        "vp9" => "VP9",
        "vp8" => "VP8",
        "prores" => "ProRes",
        "mpeg4" => "MPEG-4",
        "mpeg2video" => "MPEG-2",
        "aac" => "AAC",
        "ac3" => "Dolby Digital",
        "eac3" => "Dolby Digital Plus",
        "dts" => "DTS",
        "truehd" => "Dolby TrueHD",
        "mp3" => "MP3",
        "opus" => "Opus",
        "vorbis" => "Vorbis",
        "flac" => "FLAC",
        "alac" => "ALAC",
        "subrip" => "SRT",
        "ass" | "ssa" => "ASS",
        "mov_text" => "MP4 text",
        "webvtt" => "WebVTT",
        "hdmv_pgs_subtitle" => "PGS image",
        "dvd_subtitle" => "DVD image",
        "dvb_subtitle" => "DVB image",
        "mjpeg" => "JPEG",
        "png" => "PNG",
        c if c.starts_with("pcm_") => "PCM",
        c => return c.to_uppercase(),
    }
    .into()
}
pub fn lang_name(l: &str) -> String {
    match l {
        "mal" | "ml" => "Malayalam",
        "eng" | "en" => "English",
        "tam" | "ta" => "Tamil",
        "hin" | "hi" => "Hindi",
        "kan" | "kn" => "Kannada",
        "tel" | "te" => "Telugu",
        "ben" => "Bengali",
        "mar" => "Marathi",
        "guj" => "Gujarati",
        "pan" => "Punjabi",
        "urd" => "Urdu",
        "ara" => "Arabic",
        "jpn" => "Japanese",
        "kor" => "Korean",
        "zho" | "chi" => "Chinese",
        "fra" | "fre" => "French",
        "deu" | "ger" => "German",
        "spa" => "Spanish",
        "ita" => "Italian",
        "por" => "Portuguese",
        "rus" => "Russian",
        l => return l.to_uppercase(),
    }
    .into()
}
fn channels(n: u32) -> String {
    match n {
        1 => "Mono".into(),
        2 => "Stereo".into(),
        6 => "5.1".into(),
        8 => "7.1".into(),
        n => format!("{n} channels"),
    }
}
fn detail(s: &StreamInfo) -> String {
    let c = codec_name(&s.codec);
    match (s.kind, s.width, s.height, s.channels) {
        (Some(Kind::Video), Some(w), Some(h), _) => format!("{c}, {w} × {h}"),
        (Some(Kind::Audio), _, _, Some(n)) => format!("{c}, {}", channels(n)),
        (Some(Kind::Attachment | Kind::Data), ..) => String::new(),
        _ => c,
    }
}
pub fn label(m: &MediaInfo, s: &StreamInfo) -> String {
    let kind = match s.kind.unwrap_or(Kind::Data) {
        Kind::Video => return "Video".into(),
        Kind::Cover => return "Cover art".into(),
        Kind::Data => return "Camera or timecode data".into(),
        Kind::Attachment => return s.title.clone().unwrap_or("Attached file".into()),
        Kind::Audio => "Audio",
        Kind::Subtitle => "Subtitle",
    };
    s.title
        .clone()
        .or_else(|| s.lang.as_deref().map(lang_name))
        .unwrap_or_else(|| {
            format!(
                "{kind} {}",
                m.streams
                    .iter()
                    .filter(|x| x.kind == s.kind)
                    .position(|x| x.index == s.index)
                    .unwrap_or(0)
                    + 1
            )
        })
}
pub(super) fn lane(m: &MediaInfo, s: &StreamInfo, outcome: Outcome) -> Lane {
    Lane {
        id: format!("t{}", s.index),
        kind: s.kind.unwrap_or(Kind::Data),
        label: label(m, s),
        detail: detail(s),
        outcome,
        word: None,
        note: None,
        from: 0.0,
        to: 1.0,
    }
}
pub(super) fn noted(mut l: Lane, n: impl Into<String>) -> Lane {
    l.note = Some(n.into());
    l
}

/* Containers ------------------------------------------------------------- */
pub(super) struct Container {
    pub(super) label: &'static str,
    pub(super) video: &'static [&'static str],
    pub(super) audio: &'static [&'static str],
    /// Text subtitle codec and the encoder that makes it.
    pub(super) text: (&'static str, &'static str),
    /// Audio format used when a track doesn't fit.
    pub(super) audio_format: &'static str,
}
pub(super) fn container(id: &str) -> Option<Container> {
    Some(match id {
        "mkv" => Container {
            label: "MKV",
            video: &[],
            audio: &[],
            text: ("subrip", "srt"),
            audio_format: "m4a",
        },
        "mp4" => Container {
            label: "MP4",
            video: &["h264", "hevc", "av1", "vp9", "mpeg4", "mpeg2video"],
            audio: &["aac", "mp3", "ac3", "eac3", "alac", "opus", "flac"],
            text: ("mov_text", "mov_text"),
            audio_format: "m4a",
        },
        "mov" => Container {
            label: "MOV",
            video: &["h264", "hevc", "prores", "mpeg4", "mjpeg", "dnxhd"],
            audio: &[
                "aac",
                "mp3",
                "ac3",
                "eac3",
                "alac",
                "pcm_s16le",
                "pcm_s24le",
                "pcm_s32le",
                "pcm_f32le",
                "pcm_s16be",
                "pcm_s24be",
            ],
            text: ("mov_text", "mov_text"),
            audio_format: "m4a",
        },
        "webm" => Container {
            label: "WebM",
            video: &["vp8", "vp9", "av1"],
            audio: &["opus", "vorbis"],
            text: ("webvtt", "webvtt"),
            audio_format: "opus",
        },
        // H.264 can be encoded for AVI, but copied tracks with reordered frames play badly there.
        "avi" => Container {
            label: "AVI",
            video: &["mpeg4", "mjpeg"],
            audio: &["mp3", "ac3", "pcm_s16le"],
            text: ("", ""),
            audio_format: "mp3",
        },
        "ts" => Container {
            label: "MPEG-TS",
            video: &["h264", "hevc", "mpeg2video"],
            audio: &["aac", "mp3", "ac3", "eac3"],
            text: ("", ""),
            audio_format: "m4a",
        },
        _ => return None,
    })
}
#[derive(PartialEq)]
pub(super) enum Fit {
    Copy,
    Text,
    Audio,
    No,
}
pub(super) fn fit(id: &str, c: &Container, s: &StreamInfo) -> Fit {
    let known = s.codec != "unknown";
    match s.kind.unwrap_or(Kind::Data) {
        Kind::Data => Fit::No,
        // FFmpeg doesn't recognise every font type, but Matroska stores any attachment.
        Kind::Attachment if id == "mkv" => Fit::Copy,
        Kind::Subtitle if s.codec == c.text.0 => Fit::Copy,
        Kind::Subtitle if c.text.0.is_empty() => Fit::No,
        Kind::Subtitle if id == "mkv" => match s.codec.as_str() {
            "mov_text" | "text" => Fit::Text,
            _ if known => Fit::Copy,
            _ => Fit::No,
        },
        Kind::Subtitle => {
            if ["subrip", "ass", "ssa", "mov_text", "webvtt", "text"].contains(&s.codec.as_str()) {
                Fit::Text
            } else {
                Fit::No
            }
        }
        _ if id == "mkv" => {
            if known {
                Fit::Copy
            } else {
                Fit::No
            }
        }
        Kind::Video => {
            if c.video.contains(&s.codec.as_str()) {
                Fit::Copy
            } else {
                Fit::No
            }
        }
        Kind::Audio => {
            if c.audio.contains(&s.codec.as_str()) {
                Fit::Copy
            } else {
                Fit::Audio
            }
        }
        Kind::Cover => {
            if !["webm", "avi", "ts"].contains(&id) && ["mjpeg", "png"].contains(&s.codec.as_str())
            {
                Fit::Copy
            } else {
                Fit::No
            }
        }
        Kind::Attachment => Fit::No,
    }
}
pub(super) fn muxer(ext: &str) -> &'static str {
    match ext {
        "mkv" | "mka" => "matroska",
        "mp4" | "m4v" => "mp4",
        "mov" => "mov",
        "webm" => "webm",
        "avi" => "avi",
        "ts" => "mpegts",
        "gif" => "gif",
        "m4a" => "ipod",
        "mp3" => "mp3",
        "opus" => "opus",
        "ogg" => "ogg",
        "flac" => "flac",
        "wav" => "wav",
        "ac3" => "ac3",
        "eac3" => "eac3",
        "dts" => "dts",
        "thd" => "truehd",
        "aiff" => "aiff",
        _ => "matroska",
    }
}

/* Audio encoding --------------------------------------------------------- */
pub(super) struct Encoded {
    pub(super) args: Vec<String>,
    pub(super) codec: String,
    pub(super) kbps: f64,
    pub(super) channels: u32,
    pub(super) rate: Option<u32>,
    pub(super) label: String,
    pub(super) reduced: bool,
    pub(super) filter: Option<String>,
    pub(super) ext: &'static str,
}
pub(super) fn lossless(codec: &str) -> bool {
    codec.starts_with("pcm_") || ["flac", "alac", "truehd"].contains(&codec)
}
pub(super) fn encode(e: &Engine, s: &StreamInfo, o: &AudioOpts, n: usize) -> Res<Encoded> {
    if !e.formats.contains(&o.format) {
        return Err(AppError::new(
            "The installed FFmpeg can't create this format. Choose another one.",
        ));
    }
    let src_ch = s.channels.unwrap_or(2);
    let mut ch = if o.channels > 0 { o.channels } else { src_ch };
    if o.format == "mp3" {
        ch = ch.min(2);
    }
    let src_rate = s.sample_rate.unwrap_or(48000);
    let wanted = if o.rate > 0 { o.rate } else { src_rate };
    let rate = match o.format.as_str() {
        "opus" => 48000,
        "mp3" => wanted.min(48000),
        "m4a" => wanted.min(96000),
        _ => wanted,
    };
    let src_depth = s.bit_depth.unwrap_or(16).max(16);
    let depth = if o.depth > 0 { o.depth } else { src_depth };
    let pcm = f64::from(rate) * f64::from(ch) * f64::from(depth) / 1000.0;
    let kbps = o.kbps.clamp(32, 320);
    let mut a: Vec<String> = Vec::new();
    let mut filter = None;
    let mut set = |k: &str, v: String| a.extend([format!("-{k}:a:{n}"), v]);
    let (codec, rate_kbps, name, ext): (String, f64, &str, &str) = match o.format.as_str() {
        "mp3" => {
            set("c", "libmp3lame".into());
            set("b", format!("{kbps}k"));
            ("mp3".into(), kbps.into(), "MP3", "mp3")
        }
        "m4a" => {
            set("c", "aac".into());
            // The default of FFmpeg 9.1 never ends with some sounds that start or stop suddenly. This is the
            // default of every version before it.
            set("aac_coder", "twoloop".into());
            set("b", format!("{kbps}k"));
            ("aac".into(), kbps.into(), "AAC", "m4a")
        }
        "opus" => {
            let b = kbps.min(256 * ch);
            set("c", "libopus".into());
            set("b", format!("{b}k"));
            ("opus".into(), b.into(), "Opus", "opus")
        }
        "ogg" => {
            // Quality mode never rejects a rate and channel combination, unlike a fixed Vorbis bitrate.
            let per_pair = f64::from(kbps) * 2.0 / f64::from(ch);
            let q = [
                (80.0, 0),
                (96.0, 1),
                (112.0, 2),
                (128.0, 3),
                (160.0, 4),
                (192.0, 5),
                (224.0, 6),
                (256.0, 7),
                (320.0, 8),
            ]
            .iter()
            .find(|(k, _)| per_pair < *k)
            .map_or(9, |(_, q)| *q);
            set("c", "libvorbis".into());
            set("q", q.to_string());
            ("vorbis".into(), kbps.into(), "Vorbis", "ogg")
        }
        "flac" | "alac" => {
            let planar = if o.format == "alac" { "p" } else { "" };
            set("c", o.format.clone());
            set(
                "sample_fmt",
                if depth > 16 {
                    format!("s32{planar}")
                } else {
                    format!("s16{planar}")
                },
            );
            (
                o.format.clone(),
                pcm * 0.6,
                if o.format == "alac" { "ALAC" } else { "FLAC" },
                if o.format == "alac" { "m4a" } else { "flac" },
            )
        }
        _ => {
            let c = if o.depth == 0 && s.codec.starts_with("pcm_f") {
                "pcm_f32le".into()
            } else {
                format!(
                    "pcm_s{}le",
                    if depth > 24 {
                        32
                    } else if depth > 16 {
                        24
                    } else {
                        16
                    }
                )
            };
            set("c", c.clone());
            (c, pcm, "WAV", "wav")
        }
    };
    if rate != src_rate {
        set("ar", rate.to_string());
    }
    if ch != src_ch {
        set("ac", ch.to_string());
    }
    // Decoders often report "5.1(side)", which several encoders reject.
    else if ch == 6 || ch == 8 {
        filter = Some(format!(
            "aformat=channel_layouts={}",
            if ch == 6 { "5.1" } else { "7.1" }
        ));
    }
    let lossy = !["flac", "alac", "wav"].contains(&o.format.as_str());
    Ok(Encoded {
        args: a,
        codec,
        kbps: rate_kbps,
        channels: ch,
        rate: Some(rate),
        ext,
        filter,
        label: if lossy {
            format!(
                "{name}, {}{} kbps",
                if o.format == "ogg" { "about " } else { "" },
                rate_kbps as u32
            )
        } else {
            format!("{name}, {depth}-bit")
        },
        reduced: ch < src_ch
            || rate < src_rate
            || (!lossy && lossless(&s.codec) && depth < src_depth),
    })
}
fn audio_quality(s: &StreamInfo, o: &AudioOpts, e: &Encoded) -> Quality {
    let from = codec_name(&s.codec);
    let q = |tone, title: &str, text: String| Quality {
        tone,
        title: title.into(),
        text,
    };
    let mix = if e.channels < s.channels.unwrap_or(2) && o.channels == 0 {
        " MP3 can't hold surround sound, so it's mixed to stereo."
    } else {
        ""
    };
    if !["flac", "alac", "wav"].contains(&o.format.as_str()) {
        return if lossless(&s.codec) {
            q("loss", "Smaller file, some detail lost", format!("Fine for listening and sharing. Keep the original if you plan to edit it.{mix}"))
        } else {
            q(
                "loss",
                "Slight quality loss",
                format!("{from} is already compressed, and this compresses it again.{mix}"),
            )
        };
    }
    if e.reduced {
        q("loss", "Some detail is reduced", "The format is lossless, but your advanced settings lower the channels, sample rate or bit depth.".into())
    } else if lossless(&s.codec) {
        q(
            "same",
            "No quality loss",
            "The new format keeps every detail of the source.".into(),
        )
    } else {
        q(
            "info",
            "No further quality loss",
            format!("The file gets larger, but it can't sound better than the {from} source."),
        )
    }
}

/* Building --------------------------------------------------------------- */
pub(super) fn original(text: &str) -> Quality {
    Quality {
        tone: "same",
        title: "Original quality".into(),
        text: text.into(),
    }
}
/// Says that tracks are copied, without claiming it for those that are left out.
pub(super) fn copied(lanes: &[Lane], cut: bool) -> Quality {
    let gone = lanes
        .iter()
        .filter(|l| l.outcome == Outcome::Remove)
        .count();
    let what = match (gone > 0, cut) {
        (true, _) => "The tracks you keep are copied without re-encoding.",
        (_, true) => "The parts you keep are copied without re-encoding.",
        _ => "Every track is copied exactly as it is, without re-encoding.",
    };
    original(&match gone {
        0 => what.to_string(),
        1 => format!("{what} 1 track is left out."),
        n => format!("{what} {n} tracks are left out."),
    })
}
pub(super) fn bytes(kbps: f64, sec: f64) -> f64 {
    kbps * 125.0 * sec
}
pub(super) fn size_of(s: &StreamInfo, sec: f64) -> f64 {
    bytes(
        s.kbps
            .unwrap_or(if s.is(Kind::Audio) { 160.0 } else { 0.0 }),
        sec,
    )
}
pub(super) fn strs(v: &[&str]) -> Vec<String> {
    v.iter().map(|s| s.to_string()).collect()
}

pub(super) struct Builder {
    pub(super) inputs: Vec<String>,
    pub(super) maps: Vec<String>,
    pub(super) codecs: Vec<String>,
    pub(super) lanes: Vec<Lane>,
    pub(super) expect: Vec<Expected>,
    pub(super) count: [usize; 4],
    pub(super) converts: bool,
    /// Matroska keeps covers as attached files, so they are attached instead of copied.
    pub(super) mkv: bool,
    covers: Vec<(u32, bool)>,
}
impl Builder {
    pub(super) fn new(m: &MediaInfo) -> Self {
        let mut b = Self {
            inputs: vec![],
            maps: vec![],
            codecs: strs(&["-c", "copy"]),
            lanes: vec![],
            expect: vec![],
            count: [0; 4],
            converts: false,
            mkv: false,
            covers: vec![],
        };
        b.input(&[], &m.path);
        b
    }
    pub(super) fn input(&mut self, opts: &[String], path: &str) {
        self.inputs.extend(opts.iter().cloned());
        self.inputs.extend(strs(&LOCAL_ONLY));
        self.inputs.extend(["-i".into(), path.into()]);
    }
    /// Maps one stream and returns its position among outputs of the same kind.
    pub(super) fn map(
        &mut self,
        input: usize,
        s: &StreamInfo,
        codec: &str,
        channels: Option<u32>,
        rate: Option<u32>,
    ) -> usize {
        self.map_from(format!("{input}:{}", s.index), s, codec, channels, rate)
    }
    /// `from` is a stream or the label of a filter output.
    pub(super) fn map_from(
        &mut self,
        from: String,
        s: &StreamInfo,
        codec: &str,
        channels: Option<u32>,
        rate: Option<u32>,
    ) -> usize {
        let k = s.kind.unwrap_or(Kind::Data);
        let slot = match k {
            Kind::Video | Kind::Cover => 0,
            Kind::Audio => 1,
            Kind::Subtitle => 2,
            _ => 3,
        };
        self.maps.extend(["-map".into(), from]);
        self.expect.push(Expected {
            kind: k,
            codec: codec.into(),
            channels,
            rate,
        });
        self.count[slot] += 1;
        self.count[slot] - 1
    }
    pub(super) fn copy(&mut self, input: usize, s: &StreamInfo) -> usize {
        if self.mkv && s.is(Kind::Cover) {
            self.covers.push((s.index, s.codec == "png"));
            return 0;
        }
        let n = self.map(input, s, &s.codec, s.channels, None);
        if s.is(Kind::Cover) {
            self.codecs
                .extend([format!("-disposition:v:{n}"), "attached_pic".into()]);
        }
        if let Some((name, mime)) = &s.attached {
            let at = self.expect.len() - 1;
            self.codecs.extend([
                format!("-metadata:s:{at}"),
                format!("filename={name}"),
                format!("-metadata:s:{at}"),
                format!("mimetype={mime}"),
            ]);
        }
        n
    }
    pub(super) fn convert(&mut self, input: usize, s: &StreamInfo, e: &Encoded) -> usize {
        self.converts = true;
        self.codecs.extend(e.args.iter().cloned());
        let n = self.map(input, s, &e.codec, Some(e.channels), e.rate);
        if let Some(f) = &e.filter {
            self.codecs.extend([format!("-filter:a:{n}"), f.clone()]);
        }
        n
    }
    pub(super) fn text(&mut self, s: &StreamInfo, c: &Container) {
        let n = self.map(0, s, c.text.0, None, None);
        self.codecs.extend([format!("-c:s:{n}"), c.text.1.into()]);
    }
    /// Keeps the other flags of a track while setting or clearing "default".
    pub(super) fn default_flag(&mut self, n: usize, flags: &[String], on: bool) {
        let mut f: Vec<_> = flags.iter().filter(|f| *f != "default").cloned().collect();
        if on {
            f.push("default".into());
        }
        self.codecs.extend([
            format!("-disposition:a:{n}"),
            if f.is_empty() {
                "0".into()
            } else {
                f.join("+")
            },
        ]);
    }
    pub(super) fn finish(
        self,
        ext: &str,
        extra: Vec<String>,
        limit: Option<f64>,
    ) -> (Vec<String>, Vec<Expected>, Vec<Lane>, bool) {
        let mut a = self.inputs;
        a.extend(self.maps);
        a.extend(self.codecs);
        for (i, (index, png)) in self.covers.iter().enumerate() {
            let (ext, mime) = if *png {
                ("png", "png")
            } else {
                ("jpg", "jpeg")
            };
            let at = self.count[3] + i;
            a.extend([
                "-attach".into(),
                format!("cover{index}.{ext}"),
                format!("-metadata:s:t:{at}"),
                format!("mimetype=image/{mime}"),
                format!("-metadata:s:t:{at}"),
                format!("filename=cover.{ext}"),
            ]);
        }
        a.extend(extra);
        if let Some(t) = limit {
            a.extend(["-t".into(), format!("{t:.3}")]);
        }
        if ext == "wav" {
            a.extend(strs(&["-rf64", "auto"]));
        }
        if ["mp4", "m4v", "mov", "m4a"].contains(&ext) {
            // FFmpeg's automatic time base can overflow with chapters, which loses the chapter track.
            a.extend(strs(&["-movie_timescale", "1000"]));
        }
        a.extend(["-f".into(), muxer(ext).into()]);
        (a, self.expect, self.lanes, !self.converts)
    }
}

/// Lowers or raises every video bitrate in finished arguments.
pub fn scale_bitrate(args: &mut [String], by: f64) {
    for i in 1..args.len() {
        if ["-b:v:0", "-maxrate:v:0", "-bufsize:v:0"].contains(&args[i - 1].as_str()) {
            if let Some(k) = args[i]
                .strip_suffix('k')
                .and_then(|k| k.parse::<f64>().ok())
            {
                args[i] = format!("{}k", (k * by).round().max(20.0));
            }
        }
    }
}

pub fn suitable(op: &Operation, m: &MediaInfo) -> Res<()> {
    let (v, a) = (m.has(Kind::Video), m.has(Kind::Audio));
    let no = |s: &str| Err(AppError::new(s));
    match op {
        Operation::Convert { .. } if !a => no("This file has no audio."),
        Operation::Convert { .. } => Ok(()),
        Operation::Audio { .. } | Operation::Join { .. } if !a => no("This file has no audio."),
        Operation::Audio { .. }
        | Operation::Join { .. }
        | Operation::Mix { .. }
        | Operation::Streams { .. }
        | Operation::Track { .. }
        | Operation::Text { .. } => Ok(()),
        _ if !v => no("This tool works with video files."),
        Operation::Extract { .. } | Operation::Remove { .. } if !a => {
            no("This video has no audio.")
        }
        _ => Ok(()),
    }
}

pub fn build(
    e: &Engine,
    m: &MediaInfo,
    op: &Operation,
    extra: &[std::sync::Arc<MediaInfo>],
    keys: &[f64],
) -> Res<Built> {
    suitable(op, m)?;
    let mut b = one(e, m, op, extra, keys)?;
    // Covers named by `finish` are written to the work folder first.
    let covers: Vec<String> = b
        .args
        .windows(2)
        .filter(|w| w[0] == "-attach" && w[1].starts_with("cover"))
        .map(|w| w[1].clone())
        .collect();
    for c in covers {
        let index = c
            .trim_start_matches("cover")
            .split('.')
            .next()
            .unwrap_or("0");
        let mut args = strs(&LOCAL_ONLY);
        args.extend([
            "-i".into(),
            m.path.clone(),
            "-map".into(),
            format!("0:{index}"),
        ]);
        args.extend(strs(&["-c", "copy", "-frames:v", "1", "-f", "image2pipe"]));
        args.push(c);
        b.before.insert(0, Pass { args, weight: 0.01 });
    }
    Ok(b)
}
fn one(
    e: &Engine,
    m: &MediaInfo,
    op: &Operation,
    extra: &[std::sync::Arc<MediaInfo>],
    keys: &[f64],
) -> Res<Built> {
    match op {
        Operation::Extract {
            track,
            audio,
            timeline: true,
        } if m.has(Kind::Video) && !audio.format.starts_with("original") => {
            super::audio::aligned(e, m, *track, audio)
        }
        Operation::Extract { track, audio, .. } | Operation::Convert { track, audio } => {
            audio_file(e, m, *track, audio)
        }
        Operation::Audio { .. } => super::audio::edit(e, m, op),
        Operation::Join { .. } => super::audio::join(e, m, extra, op),
        Operation::Mix { mix, audio } => super::audio::mix(e, m, extra, mix, audio),
        Operation::Streams { layout } => super::streams::arrange(e, m, extra, layout),
        Operation::Track { stream, .. } if m.of(Kind::Audio).any(|s| s.index == *stream) => {
            let format = "original".into();
            audio_file(
                e,
                m,
                *stream,
                &AudioOpts {
                    format,
                    kbps: 192,
                    rate: 0,
                    channels: 0,
                    depth: 0,
                },
            )
        }
        Operation::Track { stream, format } => super::streams::single(m, *stream, format),
        Operation::Text {
            doc,
            chapters,
            format,
        } => super::streams::text(doc.as_ref(), chapters, format),
        Operation::Replace {
            additions,
            keep,
            default_track,
            length,
        } => replace(e, m, extra, additions, keep, *default_track, *length),
        Operation::Remove { tracks } => remove(m, tracks),
        Operation::Container { .. } => change_container(e, m, op),
        Operation::Video { recipe } => super::video::video(e, m, recipe, keys),
        Operation::Merge { .. } => super::video::merge(e, m, extra, op),
        Operation::Frames { .. } => super::video::frames(e, m, op),
    }
}

fn audio_file(e: &Engine, m: &MediaInfo, track: u32, o: &AudioOpts) -> Res<Built> {
    let s = m
        .of(Kind::Audio)
        .find(|s| s.index == track)
        .ok_or_else(|| AppError::new("Choose an audio track."))?;
    let sec = s.duration.or(m.duration);
    let mut b = Builder::new(m);
    let (ext, quality, size, mut main): (String, Quality, f64, Lane);
    if o.format.starts_with("original") {
        ext = if o.format == "original-mka" {
            "mka".to_string()
        } else {
            s.native_ext.clone().unwrap_or("mka".into())
        };
        b.copy(0, s);
        quality = original("The audio is copied exactly as it is, without re-encoding.");
        size = size_of(s, sec.unwrap_or(0.0));
        main = lane(m, s, Outcome::Copy);
    } else {
        let x = encode(e, s, o, 0)?;
        b.convert(0, s, &x);
        ext = x.ext.to_string();
        size = bytes(x.kbps, sec.unwrap_or(0.0));
        quality = audio_quality(s, o, &x);
        main = noted(lane(m, s, Outcome::Convert), x.label);
    }
    if s.start > 0.1 && m.has(Kind::Video) {
        let late = format!(
            "Starts {:.1} s into the video. The new file begins at the sound",
            s.start
        );
        main.note = Some(main.note.map_or(late.clone(), |n| format!("{n}. {late}")));
    }
    let cover_ok = !m.has(Kind::Video) && ["mp3", "m4a", "flac"].contains(&ext.as_str());
    for x in &m.streams {
        let l = if x.index == s.index {
            main.clone()
        } else if x.is(Kind::Cover) && cover_ok && ["mjpeg", "png"].contains(&x.codec.as_str()) {
            b.copy(0, x);
            lane(m, x, Outcome::Copy)
        } else {
            lane(m, x, Outcome::Remove)
        };
        b.lanes.push(l);
    }
    let mut end = strs(&["-map_metadata", "0", "-map_chapters", "0"]);
    if ext == "mp3" {
        end.extend(strs(&["-id3v2_version", "3"]));
    }
    let (args, streams, lanes, copy) = b.finish(&ext, end, None);
    Ok(Built {
        args,
        expect: Expect {
            streams,
            duration: sec,
            strict: s.duration.is_some(),
            slack: s.start,
            ..Default::default()
        },
        lanes,
        quality,
        ext,
        size,
        duration: sec,
        total: sec,
        blocked: None,
        needs: Needs::default(),
        copy,
        track_label: Some(label(m, s)),
        ..Default::default()
    })
}

/// Same container when it can be written, otherwise MKV, which holds everything.
pub(super) fn target(m: &MediaInfo) -> (String, String, Container) {
    let id = if ["mkv", "mp4", "mov", "webm"].contains(&m.container.as_str()) {
        m.container.clone()
    } else {
        "mkv".into()
    };
    let ext = if id == "mp4" && m.name.to_lowercase().ends_with(".m4v") {
        "m4v".into()
    } else {
        id.clone()
    };
    let c = container(&id).unwrap();
    (id, ext, c)
}
pub(super) fn no_room(c: &Container, s: &StreamInfo) -> String {
    let what = match s.kind {
        Some(Kind::Attachment) => "attached files".into(),
        Some(Kind::Data) => return "This kind of track can't be copied".into(),
        Some(Kind::Cover) => "cover art".into(),
        _ if s.image => "image subtitles".to_string(),
        Some(Kind::Subtitle) => "these subtitles".into(),
        _ => codec_name(&s.codec),
    };
    format!("{} can't hold {what}", c.label)
}
/// Video, subtitles and extras for tools that keep the rest of the file as it is.
pub(super) fn carry(b: &mut Builder, m: &MediaInfo, id: &str, c: &Container, s: &StreamInfo) {
    let l = match fit(id, c, s) {
        Fit::Copy => {
            b.copy(0, s);
            lane(m, s, Outcome::Copy)
        }
        Fit::Text => {
            b.text(s, c);
            Lane {
                word: Some(format!("To {}", codec_name(c.text.0))),
                ..lane(m, s, Outcome::Convert)
            }
        }
        _ => noted(lane(m, s, Outcome::Remove), no_room(c, s)),
    };
    b.lanes.push(l);
}
pub(super) fn hevc_tag(m: &MediaInfo, id: &str) -> Vec<String> {
    // Apple players only accept H.265 in MP4 and MOV under this tag.
    let v = m.of(Kind::Video).next();
    if ["mp4", "mov"].contains(&id)
        && !["mp4", "mov"].contains(&m.container.as_str())
        && v.is_some_and(|s| s.codec == "hevc")
    {
        strs(&["-tag:v:0", "hvc1"])
    } else {
        vec![]
    }
}

fn replace(
    e: &Engine,
    m: &MediaInfo,
    new: &[std::sync::Arc<MediaInfo>],
    add: &[Addition],
    keep: &[u32],
    default_track: usize,
    length: Length,
) -> Res<Built> {
    let total = m.duration.ok_or_else(|| {
        AppError::new(
            "The length of this video is unknown, so new audio can't be lined up with it.",
        )
    })?;
    let (id, ext, c) = target(m);
    let mut b = Builder::new(m);
    b.mkv = id == "mkv";
    let mut blocked = add
        .is_empty()
        .then(|| "Choose the new audio first.".to_string());
    for s in m.of(Kind::Video) {
        carry(&mut b, m, &id, &c, s);
    }
    let (mut ends, mut spans) = (vec![], vec![]);
    let (mut size, mut meta, mut converted) = (0.0, vec![], None);
    for (i, (a, info)) in add.iter().zip(new).enumerate() {
        let s = info
            .of(Kind::Audio)
            .find(|s| a.stream.is_none_or(|x| x == s.index))
            .ok_or_else(|| AppError::new(format!("{} has no audio.", info.name)))?;
        let len = s
            .duration
            .or(info.duration)
            .ok_or_else(|| AppError::new(format!("The length of {} is unknown.", info.name)))?;
        let off = a.offset_ms as f64 / 1000.0;
        if off >= total {
            blocked = Some(format!("{} would start after the video ends.", info.name));
        }
        if -off >= len {
            blocked = Some(format!("{} would end before the video starts.", info.name));
        }
        if off < 0.0 && length == Length::Loop {
            blocked = Some("Repeating can't be combined with starting the audio earlier.".into());
        }
        let mut opts = vec![];
        if length == Length::Loop {
            opts.extend(strs(&["-stream_loop", "-1"]));
        }
        // Skipping into the audio avoids negative timestamps, which would shift the video instead.
        if off < 0.0 {
            opts.extend(["-ss".into(), format!("{:.3}", -off)]);
        }
        if off > 0.0 {
            opts.extend(["-itsoffset".into(), format!("{off:.3}")]);
        }
        b.input(&opts, &a.path);
        let end = if length == Length::Loop {
            total
        } else {
            (off + len).max(0.0)
        };
        ends.push(end);
        spans.push((off.max(0.0), end));
        let name = if !a.title.trim().is_empty() {
            a.title.trim().to_string()
        } else if a.lang != "und" {
            lang_name(&a.lang)
        } else {
            format!("New audio {}", i + 1)
        };
        let mut l = Lane {
            id: format!("n{i}"),
            label: name,
            ..lane(info, s, Outcome::Add)
        };
        if fit(&id, &c, s) == Fit::Copy {
            b.copy(i + 1, s);
            size += size_of(s, end.min(total));
            l.note = Some("Added without re-encoding".into());
        } else {
            let kbps = if s.channels.unwrap_or(2) > 2 {
                320
            } else {
                256
            };
            let x = encode(
                e,
                s,
                &AudioOpts {
                    format: c.audio_format.into(),
                    kbps,
                    rate: 0,
                    channels: 0,
                    depth: 0,
                },
                i,
            )?;
            b.convert(i + 1, s, &x);
            size += bytes(x.kbps, end.min(total));
            l.outcome = Outcome::Convert;
            l.note = Some(format!("Added as {}", x.label));
            converted = Some(codec_name(&s.codec));
        }
        b.default_flag(i, &[], i == default_track);
        meta.extend([
            format!("-metadata:s:a:{i}"),
            format!("language={}", a.lang),
            format!("-metadata:s:a:{i}"),
            format!("title={}", a.title.trim()),
        ]);
        if ["mp4", "mov"].contains(&id.as_str()) {
            meta.extend([
                format!("-metadata:s:a:{i}"),
                format!(
                    "handler_name={}",
                    if a.title.trim().is_empty() {
                        "SoundHandler"
                    } else {
                        a.title.trim()
                    }
                ),
            ]);
        }
        b.lanes.push(l);
    }
    let longest = ends.iter().copied().fold(0.0, f64::max);
    let end = if length == Length::Trim && !ends.is_empty() {
        longest.min(total)
    } else {
        total
    };
    let mut n = add.len();
    for s in m.of(Kind::Audio) {
        if !keep.contains(&s.index) {
            size -= size_of(s, total);
            b.lanes.push(lane(m, s, Outcome::Remove));
            continue;
        }
        match fit(&id, &c, s) {
            Fit::Copy => {
                b.copy(0, s);
                b.default_flag(n, &s.flags, n == default_track);
                n += 1;
                b.lanes.push(lane(m, s, Outcome::Copy));
            }
            _ => {
                blocked = Some(no_room(&c, s) + ".");
                b.lanes
                    .push(noted(lane(m, s, Outcome::Blocked), no_room(&c, s)));
            }
        }
    }
    for s in m
        .streams
        .iter()
        .filter(|s| !s.is(Kind::Video) && !s.is(Kind::Audio))
    {
        carry(&mut b, m, &id, &c, s);
    }
    for l in &mut b.lanes {
        if let Some((from, to)) =
            l.id.strip_prefix('n')
                .and_then(|i| i.parse::<usize>().ok())
                .and_then(|i| spans.get(i))
        {
            l.from = (from / total).clamp(0.0, 1.0);
            l.to = (to.min(end) / total).clamp(l.from, 1.0);
        } else if l.outcome != Outcome::Remove {
            l.to = end / total;
        }
    }
    let mut extra = strs(&["-map_metadata", "0", "-map_chapters", "0"]);
    extra.extend(meta);
    let limit =
        (length == Length::Loop || end < total - 0.02 || longest > total + 0.02).then_some(end);
    let quality = match (&blocked, converted) {
        (_, Some(from)) => Quality {
            tone: "info",
            title: "Video stays original".into(),
            text: format!(
                "The picture is copied. {} can't hold {from} audio, so the new track is converted.",
                c.label
            ),
        },
        _ => original("Video is copied exactly as it is, without re-encoding."),
    };
    let (args, streams, lanes, copy) = b.finish(&ext, extra, limit);
    Ok(Built {
        args,
        expect: Expect {
            streams,
            duration: Some(end),
            strict: true,
            slack: 0.0,
            ..Default::default()
        },
        lanes,
        quality,
        ext,
        size: ((m.size as f64 + size) * end / total).max(0.0),
        duration: Some(end),
        total: Some(total),
        blocked,
        needs: Needs::default(),
        copy,
        track_label: None,
        ..Default::default()
    })
}

/// Removing the longest track can shorten the file, so length is compared with what remains.
fn left(m: &MediaInfo, gone: &[u32]) -> (Option<f64>, bool) {
    if gone.is_empty() {
        return (m.duration, true);
    }
    let d = m
        .streams
        .iter()
        .filter(|s| (s.is(Kind::Video) || s.is(Kind::Audio)) && !gone.contains(&s.index))
        .map(|s| s.duration)
        .collect::<Option<Vec<_>>>()
        .map(|d| d.into_iter().fold(0.0, f64::max));
    (d.or(m.duration), d.is_some())
}

fn remove(m: &MediaInfo, gone: &[u32]) -> Res<Built> {
    let (id, ext, c) = target(m);
    let mut b = Builder::new(m);
    b.mkv = id == "mkv";
    let kept: Vec<_> = m
        .of(Kind::Audio)
        .filter(|s| !gone.contains(&s.index))
        .collect();
    let lost_default = m
        .of(Kind::Audio)
        .any(|s| s.is_default && gone.contains(&s.index))
        && !kept.iter().any(|s| s.is_default);
    let (mut size, mut n, mut blocked) = (m.size as f64, 0, None);
    for s in &m.streams {
        if !s.is(Kind::Audio) {
            carry(&mut b, m, &id, &c, s);
        } else if gone.contains(&s.index) {
            size -= size_of(s, m.duration.unwrap_or(0.0));
            b.lanes.push(lane(m, s, Outcome::Remove));
        } else if fit(&id, &c, s) == Fit::Copy {
            b.copy(0, s);
            if lost_default && n == 0 {
                b.default_flag(0, &s.flags, true);
            }
            n += 1;
            b.lanes.push(lane(m, s, Outcome::Copy));
        } else {
            blocked = Some(no_room(&c, s) + ".");
            b.lanes
                .push(noted(lane(m, s, Outcome::Blocked), no_room(&c, s)));
        }
    }
    if n == m.of(Kind::Audio).count() {
        blocked = Some("Select at least one audio track to remove.".into());
    }
    let (args, streams, lanes, copy) = b.finish(
        &ext,
        strs(&["-map_metadata", "0", "-map_chapters", "0"]),
        None,
    );
    let (duration, strict) = left(m, gone);
    Ok(Built {
        args,
        expect: Expect {
            streams,
            duration,
            strict,
            slack: 0.0,
            ..Default::default()
        },
        lanes,
        quality: original("Everything you keep is copied exactly as it is, without re-encoding."),
        ext,
        size: size.max(0.0),
        duration: m.duration,
        total: m.duration,
        blocked,
        needs: Needs::default(),
        copy,
        track_label: None,
        ..Default::default()
    })
}

fn change_container(e: &Engine, m: &MediaInfo, op: &Operation) -> Res<Built> {
    let Operation::Container {
        container: id,
        skip,
        audio_fit,
        other_fit,
        faststart,
        metadata,
    } = op
    else {
        unreachable!()
    };
    let c = container(id)
        .filter(|_| !["avi", "ts"].contains(&id.as_str()))
        .ok_or_else(|| AppError::new("Choose a file type."))?;
    let mut b = Builder::new(m);
    b.mkv = id == "mkv";
    let (mut needs, mut bad_video, mut left_out, mut languages) =
        (Needs::default(), None, vec![], vec![]);
    let mut size = m.size as f64;
    for s in &m.streams {
        let sec = m.duration.unwrap_or(0.0);
        if skip.contains(&s.index) {
            size -= size_of(s, sec);
            b.lanes.push(lane(m, s, Outcome::Remove));
            continue;
        }
        let mapped = b.expect.len();
        let l = match fit(id, &c, s) {
            Fit::Copy => {
                b.copy(0, s);
                lane(m, s, Outcome::Copy)
            }
            Fit::Text => {
                b.text(s, &c);
                let l = Lane {
                    word: Some(format!("To {}", codec_name(c.text.0))),
                    ..lane(m, s, Outcome::Convert)
                };
                if ["ass", "ssa"].contains(&s.codec.as_str()) {
                    noted(l, "The words are kept. Styling is lost")
                } else {
                    l
                }
            }
            _ if s.is(Kind::Video) => {
                bad_video = Some(codec_name(&s.codec));
                lane(m, s, Outcome::Blocked)
            }
            Fit::Audio => {
                needs.audio = true;
                match audio_fit {
                    Unfit::Ask => noted(lane(m, s, Outcome::Blocked), no_room(&c, s)),
                    Unfit::Leave => {
                        size -= size_of(s, sec);
                        left_out.push(s.index);
                        noted(lane(m, s, Outcome::Remove), no_room(&c, s))
                    }
                    Unfit::Convert => {
                        let o = AudioOpts {
                            format: c.audio_format.into(),
                            kbps: if s.channels.unwrap_or(2) > 2 {
                                320
                            } else {
                                192
                            },
                            rate: 0,
                            channels: 0,
                            depth: 0,
                        };
                        let x = encode(e, s, &o, b.count[1])?;
                        b.convert(0, s, &x);
                        size += bytes(x.kbps, sec) - size_of(s, sec);
                        noted(lane(m, s, Outcome::Convert), x.label)
                    }
                }
            }
            _ => {
                needs.other = true;
                if *other_fit == Unfit::Leave {
                    left_out.push(s.index);
                    noted(lane(m, s, Outcome::Remove), no_room(&c, s))
                } else {
                    noted(lane(m, s, Outcome::Blocked), no_room(&c, s))
                }
            }
        };
        if b.expect.len() > mapped {
            if let Some(x) = &s.lang {
                languages.extend([format!("-metadata:s:{mapped}"), format!("language={x}")]);
            }
        }
        b.lanes.push(l);
    }
    needs.convert_to = needs.audio.then(|| {
        codec_name(if c.audio_format == "opus" {
            "opus"
        } else {
            "aac"
        })
    });
    needs.use_mkv = bad_video.is_some();
    let undecided =
        (needs.audio && *audio_fit == Unfit::Ask) || (needs.other && *other_fit != Unfit::Leave);
    let blocked = if let Some(v) = &bad_video {
        Some(format!("{} can't hold {v} video.", c.label))
    } else if undecided {
        Some("Choose what to do with the tracks that don't fit.".into())
    } else {
        b.expect
            .is_empty()
            .then(|| "Keep at least one track.".into())
    };
    let quality = if let Some(v) = &bad_video {
        Quality { tone: "blocked", title: format!("{} can't hold {v} video", c.label), text: "It would need full re-encoding, which this tool never does. Choose MKV to keep the video untouched.".into() }
    } else if undecided {
        Quality { tone: "blocked", title: "Some tracks don't fit".into(), text: format!("{} can't hold every track in this file. Choose what to do with them, or use MKV, which keeps them all.", c.label) }
    } else if b.converts {
        Quality {
            tone: "loss",
            title: "Some audio is converted".into(),
            text: "Video is copied. The converted audio has slight quality loss.".into(),
        }
    } else {
        copied(&b.lanes, false)
    };
    let mut extra = hevc_tag(m, id);
    if *metadata {
        extra.extend(strs(&["-map_metadata", "0", "-map_chapters", "0"]));
    } else {
        extra.extend(strs(&["-map_metadata", "-1", "-map_chapters", "-1"]));
        extra.extend(languages);
    }
    if *faststart && ["mp4", "mov"].contains(&id.as_str()) {
        extra.extend(strs(&["-movflags", "+faststart"]));
    }
    left_out.extend(skip);
    let (duration, strict) = left(m, &left_out);
    let (args, streams, lanes, copy) = b.finish(id, extra, None);
    Ok(Built {
        args,
        expect: Expect {
            streams,
            duration,
            strict,
            slack: 0.0,
            ..Default::default()
        },
        lanes,
        quality,
        ext: id.clone(),
        size: size.max(0.0),
        duration: m.duration,
        total: m.duration,
        blocked,
        needs,
        copy,
        track_label: None,
        ..Default::default()
    })
}
