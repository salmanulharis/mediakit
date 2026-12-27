//! Everything that knows about FFmpeg lives in this module.
pub mod audio;
pub mod caps;
pub mod discover;
pub mod filters;
pub mod fonts;
pub mod hw;
pub mod manage;
pub mod plan;
pub mod probe;
pub mod streams;
pub mod subs;
pub mod video;

pub use discover::Engine;

/// Applied to every input: local files only, so a crafted playlist can't reach the network.
pub const LOCAL_ONLY: [&str; 2] = ["-protocol_whitelist", "file,pipe,fd"];
