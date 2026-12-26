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
}
impl Operation {
    pub fn id(&self) -> &'static str {
        match self {
            Self::Extract { .. } => "extract",
            Self::Convert { .. } => "convert",
            Self::Replace { .. } => "replace",
            Self::Remove { .. } => "remove",
            Self::Container { .. } => "container",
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

#[derive(Serialize, Clone, Debug)]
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
