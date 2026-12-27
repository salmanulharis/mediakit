//! Preferences, stored as versioned JSON and replaced atomically.
use crate::domain::{AppError, Res};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

pub const VERSION: u32 = 1;

/// An equalizer curve the user saved.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Curve {
    pub name: String,
    pub preamp: f64,
    pub bands: Vec<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub version: u32,
    pub theme: String,
    pub sidebar: String,
    pub folder: Option<String>,
    /// `same` or `suffix`.
    pub naming: String,
    /// `number`, `ask` or `skip`.
    pub existing: String,
    pub concurrency: usize,
    /// Which engine to use when no file was chosen: `auto`, `managed` or `found`.
    pub engine: String,
    /// The engine that was found has been mentioned once.
    pub greeted: bool,
    pub ffmpeg: Option<String>,
    pub ffprobe: Option<String>,
    pub curves: Vec<Curve>,
    /// A name pattern such as `{name} {resolution}`, or empty for the usual names.
    pub template: String,
    /// Remembers finished jobs after closing.
    pub history: bool,
    /// Zero keeps them until they're removed.
    pub keep_days: u32,
    /// Asks for attention when the last job ends.
    pub notify: bool,
    /// Holds waiting jobs while the computer runs on battery.
    pub battery: bool,
    /// Tools, presets and workflows marked in the command palette.
    pub favourites: Vec<String>,
    pub recent: Vec<String>,
    /// Shows technical options.
    pub expert: bool,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            version: VERSION,
            theme: "system".into(),
            sidebar: "auto".into(),
            folder: None,
            naming: "same".into(),
            existing: "number".into(),
            concurrency: 1,
            engine: "auto".into(),
            greeted: false,
            ffmpeg: None,
            ffprobe: None,
            curves: vec![],
            template: String::new(),
            history: true,
            keep_days: 30,
            notify: true,
            battery: false,
            favourites: vec![],
            recent: vec![],
            expert: false,
        }
    }
}
impl Settings {
    fn clean(mut self) -> Self {
        let d = Self::default();
        let keep = |v: String, ok: &[&str], d: String| if ok.contains(&v.as_str()) { v } else { d };
        self.theme = keep(self.theme, &["system", "light", "dark"], d.theme);
        self.sidebar = keep(self.sidebar, &["auto", "open", "closed"], d.sidebar);
        self.naming = keep(self.naming, &["same", "suffix"], d.naming);
        self.existing = keep(self.existing, &["number", "ask", "skip"], d.existing);
        self.engine = keep(self.engine, &["auto", "managed", "found"], d.engine);
        self.curves
            .retain(|c| c.bands.len() == 10 && !c.name.trim().is_empty());
        self.curves.truncate(50);
        self.concurrency = self.concurrency.clamp(1, 3);
        if crate::names::check(&self.template).is_err() {
            self.template.clear();
        }
        self.keep_days = self.keep_days.min(3650);
        self.favourites.truncate(100);
        self.recent.truncate(12);
        self.version = VERSION;
        self
    }
    /// An unreadable or newer file is set aside, never overwritten.
    pub fn load(path: &Path) -> Self {
        let Ok(b) = fs::read(path) else {
            return Self::default();
        };
        match serde_json::from_slice::<Self>(&b) {
            Ok(s) if s.version <= VERSION => s.clean(),
            _ => {
                let _ = fs::rename(path, path.with_extension("unreadable.json"));
                Self::default()
            }
        }
    }
    pub fn save(self, path: &Path) -> Res<Self> {
        let s = self.clean();
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(&s).unwrap_or_default())
            .and_then(|_| fs::rename(&tmp, path))
            .map_err(|e| AppError::with("Settings couldn't be saved.", e.to_string()))?;
        Ok(s)
    }
}
