//! Engine-independent types shared by every module and mirrored in `src/lib/types.ts`.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Video,
    Audio,
    Subtitle,
    Cover,
    Attachment,
    Data,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct StreamInfo {
    pub index: u32,
    pub kind: Option<Kind>,
    pub codec: String,
    pub profile: Option<String>,
    pub title: Option<String>,
    pub lang: Option<String>,
    pub kbps: Option<f64>,
    pub channels: Option<u32>,
    pub channel_layout: Option<String>,
    pub sample_rate: Option<u32>,
    pub bit_depth: Option<u32>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    /// Exact frame rate as a fraction, for filters.
    #[serde(skip)]
    pub rate: Option<String>,
    pub pix_fmt: Option<String>,
    /// Bits per colour channel of a video track.
    pub depth: Option<u32>,
    pub transfer: Option<String>,
    pub primaries: Option<String>,
    /// `HDR10`, `HLG` or `Dolby Vision`.
    pub hdr: Option<String>,
    /// Shape of one pixel. 1 is square.
    pub sar: Option<f64>,
    /// Clockwise turn that players apply: 0, 90, 180 or 270.
    pub rotation: u32,
    pub interlaced: bool,
    /// Size as shown: turned upright, with square pixels. Crops use these coordinates.
    pub view_width: Option<u32>,
    pub view_height: Option<u32>,
    /// Identifies the codec setup. Tracks can only be joined unchanged when it matches.
    #[serde(skip)]
    pub setup: Option<String>,
    pub is_default: bool,
    pub forced: bool,
    /// All disposition flags that are set, so edits can keep the ones they don't touch.
    #[serde(skip)]
    pub flags: Vec<String>,
    /// File name and type of an attachment. Matroska refuses attachments without them.
    #[serde(skip)]
    pub attached: Option<(String, String)>,
    /// Subtitles stored as pictures, which text-only containers cannot hold.
    pub image: bool,
    pub duration: Option<f64>,
    /// Seconds before this track begins.
    pub start: f64,
    /// File type that holds this audio unchanged, and a note when that type is limited.
    pub native_ext: Option<String>,
    pub native_note: Option<String>,
}
impl StreamInfo {
    pub fn is(&self, k: Kind) -> bool {
        self.kind == Some(k)
    }
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub path: String,
    pub name: String,
    pub folder: String,
    pub size: u64,
    #[serde(skip)]
    pub modified: Option<std::time::SystemTime>,
    pub duration: Option<f64>,
    /// Timestamp of the first frame. Transport streams rarely begin at zero.
    #[serde(skip)]
    pub start: f64,
    pub container: String,
    pub container_label: String,
    pub kbps: Option<f64>,
    pub chapters: usize,
    pub chapter_list: Vec<Chapter>,
    /// Details stored for the whole file, with lowercase names.
    pub tags: BTreeMap<String, String>,
    pub streams: Vec<StreamInfo>,
}
impl MediaInfo {
    pub fn of(&self, k: Kind) -> impl Iterator<Item = &StreamInfo> {
        self.streams.iter().filter(move |s| s.is(k))
    }
    pub fn has(&self, k: Kind) -> bool {
        self.of(k).next().is_some()
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Chapter {
    pub start: f64,
    pub end: f64,
    pub title: String,
}

/// Every failure the user can see: a plain sentence plus optional technical detail.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct AppError {
    pub message: String,
    pub detail: Option<String>,
    /// What kind of problem it is, where the window offers a way out of it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}
impl AppError {
    pub fn code(mut self, c: &str) -> Self {
        self.code = Some(c.into());
        self
    }
    pub fn new(m: impl Into<String>) -> Self {
        Self {
            message: m.into(),
            detail: None,
            code: None,
        }
    }
    pub fn with(m: impl Into<String>, d: impl Into<String>) -> Self {
        let d = d.into();
        Self {
            message: m.into(),
            detail: (!d.trim().is_empty()).then_some(d),
            code: None,
        }
    }
}
pub type Res<T> = Result<T, AppError>;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioOpts {
    /// `original`, `original-mka`, or a format id such as `mp3`.
    pub format: String,
    pub kbps: u32,
    /// Zero keeps the source value.
    pub rate: u32,
    pub channels: u32,
    pub depth: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Addition {
    pub path: String,
    pub stream: Option<u32>,
    pub lang: String,
    pub title: String,
    pub offset_ms: i64,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Length {
    Full,
    Trim,
    Loop,
}

/// What to do with tracks a container cannot hold. `Ask` blocks the job, so nothing is dropped silently.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Unfit {
    Ask,
    Convert,
    Leave,
}

/* Video editing. All of these combine into one export. */
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Resize {
    /// `short` (1080 means 1080p, upright or not), `percent` or `box`.
    pub kind: String,
    /// The short side or the percentage.
    pub value: u32,
    /// For `box`. Zero follows from the other side.
    pub width: u32,
    pub height: u32,
    /// `fit`, `fill`, `pad` or `stretch`.
    pub mode: String,
    pub upscale: bool,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Edit {
    pub crop: Option<Rect>,
    /// Clockwise degrees, applied after the crop.
    pub rotate: u32,
    pub flip_h: bool,
    pub flip_v: bool,
    pub resize: Option<Resize>,
}
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Segment {
    pub start: f64,
    pub end: f64,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Encode {
    /// Copy the video when no edit needs encoding.
    pub copy: bool,
    /// `auto`, `cpu`, `amf`, `nvenc` or `qsv`.
    pub processor: String,
    pub family: String,
    /// `quality`, `bitrate` or `size`.
    pub mode: String,
    /// 0 to 100, translated to each encoder's own scale.
    pub level: f64,
    /// The encoder's own quality number, instead of `level`.
    pub native: Option<f64>,
    pub kbps: f64,
    /// Bytes.
    pub target: f64,
    /// 1 (slowest, smallest) to 5 (fastest).
    pub speed: usize,
    /// Zero keeps the source value.
    pub fps: f64,
    pub pix_fmt: String,
    pub profile: String,
    pub tier: String,
    pub two_pass: bool,
    /// Extra settings for one encoder. Every name and value is checked against what that encoder reports.
    pub extra: Vec<Setting>,
}
impl Default for Encode {
    fn default() -> Self {
        Self {
            copy: true,
            processor: "auto".into(),
            family: "h264".into(),
            mode: "quality".into(),
            level: 60.0,
            native: None,
            kbps: 5000.0,
            target: 0.0,
            speed: 3,
            fps: 0.0,
            pix_fmt: String::new(),
            profile: String::new(),
            tier: String::new(),
            two_pass: true,
            extra: vec![],
        }
    }
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Sound {
    /// `auto` copies what fits, `convert` always encodes, `none` leaves audio out.
    pub mode: String,
    pub format: String,
    /// Zero chooses by channel count.
    pub kbps: u32,
    pub channels: u32,
    /// `None` keeps every track.
    pub tracks: Option<Vec<u32>>,
}
impl Default for Sound {
    fn default() -> Self {
        Self {
            mode: "auto".into(),
            format: String::new(),
            kbps: 0,
            channels: 0,
            tracks: None,
        }
    }
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Recipe {
    /// `mp4`, `mkv`, `mov`, `webm`, `avi`, `ts` or `gif`.
    pub container: String,
    pub edit: Edit,
    /// Parts to keep, in order. Empty keeps everything.
    pub segments: Vec<Segment>,
    pub precise: bool,
    pub speed: f64,
    pub encode: Encode,
    pub sound: Sound,
    pub subtitles: bool,
    pub metadata: bool,
    pub gif_loop: bool,
    pub gif_colors: u32,
    /// Subtitles drawn into the picture.
    pub burn: Option<Burn>,
    /// Picture filters, in order. They run on the cropped, turned and resized picture.
    pub filters: Vec<Step>,
    /// Pictures and text on top, from back to front.
    pub overlays: Vec<Overlay>,
    /// Sound filters, applied to every kept track.
    pub audio: Vec<Step>,
    /// `sdr` converts HDR colours for ordinary screens. Empty keeps HDR when the format can.
    pub hdr: String,
    /// A subtitle file that becomes a track.
    pub embed: Option<Embed>,
}
impl Default for Recipe {
    fn default() -> Self {
        Self {
            container: "mp4".into(),
            edit: Edit::default(),
            segments: vec![],
            precise: true,
            speed: 1.0,
            encode: Encode::default(),
            sound: Sound::default(),
            subtitles: true,
            metadata: true,
            gif_loop: true,
            gif_colors: 256,
            burn: None,
            filters: vec![],
            overlays: vec![],
            audio: vec![],
            hdr: String::new(),
            embed: None,
        }
    }
}

/* Filters ----------------------------------------------------------------- */
/// One technical option by its FFmpeg name.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct Setting {
    pub name: String,
    pub value: serde_json::Value,
}
/// One filter in a chain. Only the settings that differ from their defaults need to be present.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Step {
    /// A filter from MediaKit's own table, or `ffmpeg:` and a filter name for one built from its metadata.
    pub id: String,
    pub on: bool,
    pub values: BTreeMap<String, serde_json::Value>,
    /// Source times between which the filter works. A zero end means the whole video.
    pub start: f64,
    pub end: f64,
}
impl Default for Step {
    fn default() -> Self {
        Self {
            id: String::new(),
            on: true,
            values: BTreeMap::new(),
            start: 0.0,
            end: 0.0,
        }
    }
}
/// A picture, a line of text or a running clock on top of the video.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Overlay {
    /// `image`, `text` or `time`.
    pub kind: String,
    pub on: bool,
    pub path: String,
    pub text: String,
    /// Numeric keypad position that the offsets count from: 7 is top left, 5 the middle, 3 bottom right.
    pub anchor: u32,
    /// Percent of the picture's width and height, inwards from the anchor.
    pub x: f64,
    pub y: f64,
    /// Percent of the picture's width, for pictures.
    pub width: f64,
    /// Percent.
    pub opacity: f64,
    /// Source times. A zero end means the whole video.
    pub start: f64,
    pub end: f64,
    /// The look of text.
    pub style: Style,
}
impl Default for Overlay {
    fn default() -> Self {
        Self {
            kind: "text".into(),
            on: true,
            path: String::new(),
            text: String::new(),
            anchor: 3,
            x: 3.0,
            y: 3.0,
            width: 15.0,
            opacity: 100.0,
            start: 0.0,
            end: 0.0,
            style: Style::default(),
        }
    }
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct Embed {
    pub path: String,
    pub lang: String,
    /// Read from the file before planning.
    pub doc: Option<SubDoc>,
}

/* Audio ------------------------------------------------------------------- */
/// Everything that can shape a sound. Zero and empty values leave it alone.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Fx {
    pub gain: f64,
    /// Lowers only the peaks that would clip.
    pub protect: bool,
    /// `none`, `peak` or `loudness`.
    pub normalize: String,
    /// Highest true peak for both kinds, in dBTP.
    pub peak: f64,
    pub lufs: f64,
    pub range: f64,
    pub preamp: f64,
    /// Ten bands from 31 Hz to 16 kHz, in dB. Empty is flat.
    pub eq: Vec<f64>,
    pub bass: f64,
    pub treble: f64,
    /// Hertz.
    pub highpass: f64,
    pub lowpass: f64,
    /// dB of steady noise to take away.
    pub denoise: f64,
    /// 0 to 1.
    pub deess: f64,
    /// 0 to 1, evens out quiet and loud passages.
    pub even: f64,
    pub compress: bool,
    pub threshold: f64,
    pub ratio: f64,
    pub attack: f64,
    pub release: f64,
    pub makeup: f64,
    /// Ceiling in dB, or zero.
    pub limit: f64,
    pub fade_in: f64,
    pub fade_out: f64,
    pub reverse: bool,
    /// Milliseconds.
    pub echo: f64,
    pub decay: f64,
    /// -1 is left, 1 is right.
    pub balance: f64,
    /// Empty, `mono`, `stereo`, `left`, `right` or `swap`.
    pub layout: String,
    pub speed: f64,
    /// Semitones.
    pub pitch: f64,
    /// Pitch follows the speed, like a tape.
    pub linked: bool,
    /// More filters, applied after the tone and before the speed.
    pub chain: Vec<Step>,
}
impl Default for Fx {
    fn default() -> Self {
        Self {
            gain: 0.0,
            protect: true,
            normalize: "none".into(),
            peak: -1.0,
            lufs: -16.0,
            range: 11.0,
            preamp: 0.0,
            eq: vec![],
            bass: 0.0,
            treble: 0.0,
            highpass: 0.0,
            lowpass: 0.0,
            denoise: 0.0,
            deess: 0.0,
            even: 0.0,
            compress: false,
            threshold: -20.0,
            ratio: 3.0,
            attack: 10.0,
            release: 200.0,
            makeup: 0.0,
            limit: 0.0,
            fade_in: 0.0,
            fade_out: 0.0,
            reverse: false,
            echo: 0.0,
            decay: 0.4,
            balance: 0.0,
            layout: String::new(),
            speed: 1.0,
            pitch: 0.0,
            linked: false,
            chain: vec![],
        }
    }
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MixTrack {
    pub path: String,
    pub stream: u32,
    pub gain: f64,
    pub mute: bool,
    pub solo: bool,
    pub offset_ms: i64,
    /// The part of the track to use, in its own time. A zero end means all of it.
    pub start: f64,
    pub end: f64,
    pub fade_in: f64,
    pub fade_out: f64,
    /// Empty, `voice` or `music`.
    pub role: String,
    pub lang: String,
    pub title: String,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Mixer {
    pub tracks: Vec<MixTrack>,
    pub master: f64,
    pub protect: bool,
    /// Lowers `music` while a `voice` speaks, by about this many dB. Zero is off.
    pub duck: f64,
    /// `audio` for one sound file, `video` for one mixed track, `tracks` for separate tracks.
    pub output: String,
    pub default_track: usize,
    pub lang: String,
    pub title: String,
}
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Loudness {
    pub lufs: f64,
    pub peak: f64,
    pub range: f64,
}
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub before: Loudness,
    pub after: Option<Loudness>,
    /// The level had to change over time to meet the targets.
    pub dynamic: bool,
}

/* Subtitles --------------------------------------------------------------- */
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Cue {
    pub start: f64,
    pub end: f64,
    pub text: String,
    /// What the format stores next to the times: ASS fields or WebVTT settings.
    pub extra: String,
    /// WebVTT cue name.
    pub name: String,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SubDoc {
    /// `srt`, `vtt`, `ass` or `ssa`.
    pub format: String,
    /// Everything before the first cue, kept as it was: styles, fonts and notes.
    pub header: String,
    /// ASS comments and other lines that aren't shown.
    pub footer: String,
    pub cues: Vec<Cue>,
    /// What changed while reading, such as an old text encoding.
    pub notes: Vec<String>,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Style {
    /// Use the fonts, colours and positions stored in ASS subtitles.
    pub keep: bool,
    pub font: String,
    /// Percent of the picture's short side.
    pub size: f64,
    pub bold: bool,
    pub color: String,
    pub outline_color: String,
    /// Percent of the text size.
    pub outline: f64,
    pub shadow: f64,
    /// Draws a box behind the text.
    pub background: bool,
    pub background_color: String,
    /// Percent.
    pub background_opacity: f64,
    /// Numeric keypad position: 2 is bottom centre, 8 is top centre.
    pub position: u32,
    /// Percent of the picture.
    pub margin_v: f64,
    pub margin_h: f64,
}
impl Default for Style {
    fn default() -> Self {
        Self {
            keep: false,
            font: "Segoe UI".into(),
            size: 5.5,
            bold: false,
            color: "#ffffff".into(),
            outline_color: "#000000".into(),
            outline: 5.0,
            shadow: 0.0,
            background: false,
            background_color: "#000000".into(),
            background_opacity: 60.0,
            position: 2,
            margin_v: 5.0,
            margin_h: 5.0,
        }
    }
}
/// Subtitles from a file, from a track inside a file, or edited here.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Burn {
    pub path: String,
    pub stream: Option<u32>,
    pub doc: Option<SubDoc>,
    pub style: Style,
}

/* Tracks ------------------------------------------------------------------ */
/// One track of the new file.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Item {
    /// `None` is the opened file.
    pub path: Option<String>,
    pub stream: u32,
    /// Edited subtitles that replace the stored ones.
    pub doc: Option<SubDoc>,
    /// Empty copies the track. Otherwise an audio format, or `text` for subtitles.
    pub convert: String,
    pub kbps: u32,
    pub lang: String,
    pub title: String,
    pub is_default: bool,
    pub forced: bool,
    pub offset_ms: i64,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Layout {
    pub container: String,
    pub items: Vec<Item>,
    /// Details to change. An empty value removes one.
    pub tags: BTreeMap<String, String>,
    /// Starts without any of the stored details.
    pub clear: bool,
    /// `None` keeps the stored chapters.
    pub chapters: Option<Vec<Chapter>>,
    /// A picture file that becomes the cover.
    pub cover: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
// One of these exists per job, so its size doesn't matter.
#[allow(clippy::large_enum_variant)]
#[serde(tag = "op", rename_all = "lowercase", rename_all_fields = "camelCase")]
pub enum Operation {
    Extract {
        track: u32,
        audio: AudioOpts,
        /// Adds silence so the sound lines up with the start and end of the video.
        #[serde(default)]
        timeline: bool,
    },
    Convert {
        track: u32,
        audio: AudioOpts,
    },
    Replace {
        additions: Vec<Addition>,
        keep: Vec<u32>,
        default_track: usize,
        length: Length,
    },
    Remove {
        tracks: Vec<u32>,
    },
    Container {
        container: String,
        skip: Vec<u32>,
        audio_fit: Unfit,
        other_fit: Unfit,
        faststart: bool,
        metadata: bool,
    },
    Video {
        recipe: Recipe,
    },
    Merge {
        others: Vec<String>,
        container: String,
        encode: Encode,
        sound: Sound,
        /// Zero uses the first file's size.
        width: u32,
        height: u32,
    },
    /// Edits and improves one sound track.
    Audio {
        track: u32,
        /// Parts to keep. Empty keeps everything.
        segments: Vec<Segment>,
        /// Silences what isn't kept instead of removing it, so the timing stays.
        mute: bool,
        /// Keeps the sound where it was relative to the start of the video.
        timeline: bool,
        fx: Fx,
        audio: AudioOpts,
        /// Puts the result back into the video.
        into: bool,
        /// Number of this part when parts are saved separately.
        part: Option<u32>,
    },
    /// Puts sound files one after another.
    Join {
        others: Vec<String>,
        crossfade: f64,
        gap: f64,
        audio: AudioOpts,
    },
    Mix {
        mix: Mixer,
        audio: AudioOpts,
    },
    /// Rearranges tracks, details and chapters without encoding what fits.
    Streams {
        layout: Layout,
    },
    /// Saves one track, picture or attached file by itself.
    Track {
        stream: u32,
        format: String,
    },
    /// Saves subtitles or chapters as a text file.
    Text {
        doc: Option<SubDoc>,
        chapters: Vec<Chapter>,
        format: String,
    },
    Frames {
        edit: Edit,
        /// `one`, `every` or `all`.
        mode: String,
        start: f64,
        end: f64,
        /// Seconds between frames.
        every: f64,
        /// `png`, `jpg` or `webp`.
        format: String,
        quality: u32,
    },
}
impl Operation {
    pub fn id(&self) -> &'static str {
        match self {
            Self::Extract { .. } => "extract",
            Self::Convert { .. } => "convert",
            Self::Replace { .. } => "replace",
            Self::Remove { .. } => "remove",
            Self::Container { .. } => "container",
            Self::Video { .. } => "video",
            Self::Merge { .. } => "merge",
            Self::Frames { .. } => "frames",
            Self::Audio { .. } => "audio",
            Self::Join { .. } => "join",
            Self::Mix { .. } => "mix",
            Self::Streams { .. } => "streams",
            Self::Track { .. } => "track",
            Self::Text { .. } => "text",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub source: String,
    /// `None` saves next to the source file.
    pub folder: Option<String>,
    /// `None` derives the name from the source and settings.
    pub name: Option<String>,
    /// Adds the track name, for several tracks from one file.
    pub label_track: bool,
    /// Builds the name from parts such as `{name}` and `{resolution}`. `name` wins over it.
    #[serde(default)]
    pub template: Option<String>,
    /// Position in a batch, for `{index}`.
    #[serde(default)]
    pub index: Option<u32>,
    /// Name of the preset the settings came from.
    #[serde(default)]
    pub preset: Option<String>,
    pub operation: Operation,
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    Copy,
    Convert,
    Remove,
    Add,
    Blocked,
}

#[derive(Serialize, Clone, Debug)]
pub struct Lane {
    pub id: String,
    pub kind: Kind,
    pub label: String,
    pub detail: String,
    pub outcome: Outcome,
    pub word: Option<String>,
    pub note: Option<String>,
    pub from: f64,
    pub to: f64,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Quality {
    /// `same`, `info`, `loss` or `blocked`.
    pub tone: &'static str,
    pub title: String,
    pub text: String,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Needs {
    pub audio: bool,
    pub other: bool,
    pub convert_to: Option<String>,
    pub use_mkv: bool,
}

/// The encoder's own quality number and its range.
#[derive(Serialize, Clone, Debug)]
pub struct Native {
    pub name: &'static str,
    pub value: f64,
    pub min: f64,
    pub max: f64,
}
/// What the video will be, plus the choices that are valid for it.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct VideoView {
    pub encodes: bool,
    /// Why the picture is encoded although it was asked to stay original.
    pub why: Option<String>,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub encoder: String,
    pub encoder_label: String,
    pub hardware: bool,
    pub kbps: Option<f64>,
    pub audio_kbps: f64,
    pub native: Option<Native>,
    pub two_pass: bool,
    pub can_two_pass: bool,
    pub modes: Vec<&'static str>,
    pub families: Vec<&'static str>,
    pub pix_fmts: Vec<&'static str>,
    pub profiles: Vec<&'static str>,
    pub tiers: Vec<&'static str>,
    /// A smaller short side that suits the available bitrate better.
    pub suggest: Option<u32>,
    /// Where a fast cut really begins.
    pub starts: Vec<f64>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PlanView {
    pub source: String,
    pub lanes: Vec<Lane>,
    pub quality: Quality,
    pub ext: String,
    pub size: f64,
    pub duration: Option<f64>,
    pub total: Option<f64>,
    pub blocked: Option<String>,
    pub needs: Needs,
    pub copy: bool,
    /// Every change in plain words, for review before starting.
    pub changes: Vec<String>,
    pub warnings: Vec<String>,
    pub video: Option<VideoView>,
    /// Expected number of pictures.
    pub images: Option<u64>,
    pub command: String,
    pub folder: String,
    pub base: String,
    pub output: String,
    /// `source` or `exists` when the wanted name is taken.
    pub clash: Option<&'static str>,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Waiting,
    Inspecting,
    Processing,
    Verifying,
    Completed,
    Cancelled,
    Failed,
    /// MediaKit closed or crashed while the job ran. It starts again only when asked.
    Interrupted,
}
impl Status {
    pub fn running(self) -> bool {
        !self.done() && self != Self::Waiting
    }
    pub fn done(self) -> bool {
        matches!(
            self,
            Self::Completed | Self::Cancelled | Self::Failed | Self::Interrupted
        )
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct JobView {
    pub id: u64,
    pub op: &'static str,
    pub source: String,
    pub plan: PlanView,
    pub status: Status,
    pub progress: Option<f64>,
    pub speed: Option<f64>,
    pub eta: Option<f64>,
    pub error: Option<AppError>,
    pub warning: Option<AppError>,
    pub took: Option<f64>,
    pub result_size: Option<u64>,
    /// Seconds since 1970.
    pub added: u64,
    pub ended: Option<u64>,
    pub preset: Option<String>,
    /// Restored from an earlier session, so the plan has no track details.
    pub restored: bool,
    /// Bytes written so far.
    pub written: Option<u64>,
    /// Loudness measured before and after.
    pub report: Option<Report>,
}
