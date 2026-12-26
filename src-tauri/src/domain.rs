//! Engine-independent types shared by every module and mirrored in `src/lib/types.ts`.
use serde::{Deserialize, Serialize};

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

/// Every failure the user can see: a plain sentence plus optional technical detail.
#[derive(Serialize, Clone, Debug)]
pub struct AppError {
    pub message: String,
    pub detail: Option<String>,
}
impl AppError {
    pub fn new(m: impl Into<String>) -> Self {
        Self {
            message: m.into(),
            detail: None,
        }
    }
    pub fn with(m: impl Into<String>, d: impl Into<String>) -> Self {
        let d = d.into();
        Self {
            message: m.into(),
            detail: (!d.trim().is_empty()).then_some(d),
        }
    }
}
pub type Res<T> = Result<T, AppError>;

#[derive(Serialize, Deserialize, Clone, Debug)]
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

#[derive(Serialize, Deserialize, Clone, Debug)]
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
#[derive(Serialize, Deserialize, Clone, Debug)]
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
        }
    }
}
#[derive(Serialize, Deserialize, Clone, Debug)]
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
#[derive(Serialize, Deserialize, Clone, Debug)]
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
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(tag = "op", rename_all = "lowercase", rename_all_fields = "camelCase")]
pub enum Operation {
    Extract {
        track: u32,
        audio: AudioOpts,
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
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub source: String,
    /// `None` saves next to the source file.
    pub folder: Option<String>,
    /// `None` derives the name from the source and settings.
    pub name: Option<String>,
    /// Adds the track name, for several tracks from one file.
    pub label_track: bool,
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

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Waiting,
    Inspecting,
    Processing,
    Verifying,
    Completed,
    Cancelled,
    Failed,
}
impl Status {
    pub fn done(self) -> bool {
        matches!(self, Self::Completed | Self::Cancelled | Self::Failed)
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
}
