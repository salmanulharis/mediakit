//! The filter builder. Each entry in `DEFS` describes one effect in plain words, with typed settings the
//! window turns into controls. The same table checks every value here before it reaches FFmpeg.
//! Effects that change timing always run last, whatever their place in the list, so everything else
//! can count in source time.
use super::{caps, subs, video::*, Engine};
use crate::domain::*;
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

#[derive(Serialize, Clone, Copy, Debug)]
pub struct Param {
    pub id: &'static str,
    pub name: &'static str,
    /// The FFmpeg option it sets.
    pub tech: &'static str,
    /// `number`, `choice`, `switch`, `color` or `file`.
    pub kind: &'static str,
    pub min: f64,
    pub max: f64,
    pub step: f64,
    /// For choices, the position in the list.
    pub value: f64,
    pub unit: &'static str,
    pub options: &'static [(&'static str, &'static str)],
    pub text: &'static str,
    pub help: &'static str,
}
#[derive(Serialize, Clone, Copy, Debug)]
pub struct Def {
    pub id: &'static str,
    pub name: &'static str,
    /// `video` or `audio`.
    pub kind: &'static str,
    pub group: &'static str,
    pub help: &'static str,
    /// FFmpeg filters it's made of.
    pub uses: &'static [&'static str],
    pub params: &'static [Param],
    /// Can work during a part of the video.
    pub timed: bool,
    /// 0 is quick, 1 is noticeable and 2 is slow.
    pub cost: u8,
    /// Works in 8 bits, so 10-bit video loses precision.
    pub eight: bool,
    /// Always runs after the other filters.
    pub last: bool,
    pub words: &'static str,
}
const NONE: Param = Param {
    id: "",
    name: "",
    tech: "",
    kind: "number",
    min: 0.0,
    max: 0.0,
    step: 0.0,
    value: 0.0,
    unit: "",
    options: &[],
    text: "",
    help: "",
};
#[allow(clippy::too_many_arguments)]
const fn n(
    id: &'static str,
    name: &'static str,
    tech: &'static str,
    min: f64,
    max: f64,
    step: f64,
    value: f64,
    unit: &'static str,
) -> Param {
    Param {
        id,
        name,
        tech,
        min,
        max,
        step,
        value,
        unit,
        ..NONE
    }
}
const fn pick(
    id: &'static str,
    name: &'static str,
    tech: &'static str,
    options: &'static [(&'static str, &'static str)],
) -> Param {
    Param {
        id,
        name,
        tech,
        kind: "choice",
        options,
        ..NONE
    }
}
const fn color(
    id: &'static str,
    name: &'static str,
    tech: &'static str,
    text: &'static str,
) -> Param {
    Param {
        id,
        name,
        tech,
        kind: "color",
        text,
        ..NONE
    }
}
const fn tip(p: Param, help: &'static str) -> Param {
    Param { help, ..p }
}
const V: Def = Def {
    id: "",
    name: "",
    kind: "video",
    group: "",
    help: "",
    uses: &[],
    params: &[],
    timed: true,
    cost: 0,
    eight: false,
    last: false,
    words: "",
};
const A: Def = Def {
    kind: "audio",
    timed: false,
    ..V
};
const AREA: [Param; 5] = [
    tip(
        pick(
            "area",
            "Where",
            "crop, overlay",
            &[("all", "Whole picture"), ("part", "One area")],
        ),
        "One area is useful for hiding a face, a plate or a logo.",
    ),
    n("x", "Left", "crop x", 0.0, 95.0, 1.0, 35.0, "%"),
    n("y", "Top", "crop y", 0.0, 95.0, 1.0, 35.0, "%"),
    n("w", "Width", "crop w", 2.0, 100.0, 1.0, 30.0, "%"),
    n("h", "Height", "crop h", 2.0, 100.0, 1.0, 30.0, "%"),
];

pub const DEFS: &[Def] = &[
    /* Colour */
    Def { id: "light", name: "Brightness and contrast", group: "Colour", help: "Basic light, contrast and colour strength.", uses: &["eq"], eight: true, words: "saturation gamma dark bright", params: &[
        n("brightness", "Brightness", "brightness", -100.0, 100.0, 1.0, 0.0, "%"),
        n("contrast", "Contrast", "contrast", -100.0, 100.0, 1.0, 0.0, "%"),
        n("saturation", "Saturation", "saturation", 0.0, 300.0, 1.0, 100.0, "%"),
        n("gamma", "Gamma", "gamma", 0.1, 5.0, 0.05, 1.0, ""),
    ], ..V },
    Def { id: "exposure", name: "Exposure", group: "Colour", help: "Brightens or darkens like a camera, in stops.", uses: &["exposure"], words: "dark bright stops", params: &[
        n("stops", "Exposure", "exposure", -3.0, 3.0, 0.05, 0.0, "EV"),
        n("black", "Black level", "black", -0.2, 0.2, 0.01, 0.0, ""),
    ], ..V },
    Def { id: "temperature", name: "Temperature and tint", group: "Colour", help: "Makes the picture warmer or cooler, greener or pinker.", uses: &["colortemperature", "colorbalance"], words: "warm cool white balance", params: &[
        tip(n("kelvin", "Temperature", "temperature", 2000.0, 12000.0, 100.0, 6500.0, "K"), "Lower is warmer. 6500 leaves the colours alone."),
        n("tint", "Tint", "gm", -100.0, 100.0, 1.0, 0.0, "%"),
    ], ..V },
    Def { id: "white", name: "Automatic white balance", group: "Colour", help: "Assumes the average colour of the picture is grey and corrects a colour cast.", uses: &["grayworld"], cost: 1, words: "auto cast", ..V },
    Def { id: "hue", name: "Hue", group: "Colour", help: "Turns all colours around the colour wheel.", uses: &["hue"], words: "color shift", params: &[
        n("degrees", "Hue", "h", -180.0, 180.0, 1.0, 0.0, "°"),
    ], ..V },
    Def { id: "vibrance", name: "Vibrance", group: "Colour", help: "Strengthens weak colours more than strong ones, which is kinder to skin.", uses: &["vibrance"], words: "saturation", params: &[
        n("amount", "Vibrance", "intensity", -100.0, 100.0, 1.0, 25.0, "%"),
    ], ..V },
    Def { id: "balance", name: "Colour balance", group: "Colour", help: "Shifts the colour of dark, middle and bright areas separately.", uses: &["colorbalance"], words: "shadows highlights grade", params: &[
        n("rs", "Shadows, cyan to red", "rs", -100.0, 100.0, 1.0, 0.0, "%"),
        n("gs", "Shadows, magenta to green", "gs", -100.0, 100.0, 1.0, 0.0, "%"),
        n("bs", "Shadows, yellow to blue", "bs", -100.0, 100.0, 1.0, 0.0, "%"),
        n("rm", "Middle, cyan to red", "rm", -100.0, 100.0, 1.0, 0.0, "%"),
        n("gm", "Middle, magenta to green", "gm", -100.0, 100.0, 1.0, 0.0, "%"),
        n("bm", "Middle, yellow to blue", "bm", -100.0, 100.0, 1.0, 0.0, "%"),
        n("rh", "Highlights, cyan to red", "rh", -100.0, 100.0, 1.0, 0.0, "%"),
        n("gh", "Highlights, magenta to green", "gh", -100.0, 100.0, 1.0, 0.0, "%"),
        n("bh", "Highlights, yellow to blue", "bh", -100.0, 100.0, 1.0, 0.0, "%"),
    ], ..V },
    Def { id: "curves", name: "Curves", group: "Colour", help: "Lifts or lowers dark, middle and bright tones.", uses: &["curves"], words: "tone look film", params: &[
        pick("look", "Starting look", "preset", &[("none", "None"), ("increase_contrast", "More contrast"), ("medium_contrast", "Medium contrast"), ("strong_contrast", "Strong contrast"), ("linear_contrast", "Gentle contrast"), ("lighter", "Lighter"), ("darker", "Darker"), ("vintage", "Vintage"), ("cross_process", "Cross process")]),
        tip(n("low", "Shadows", "master 0.25", -20.0, 20.0, 1.0, 0.0, "%"), "Used when the starting look is None."),
        n("mid", "Middle tones", "master 0.5", -20.0, 20.0, 1.0, 0.0, "%"),
        n("high", "Highlights", "master 0.75", -20.0, 20.0, 1.0, 0.0, "%"),
    ], ..V },
    Def { id: "gray", name: "Black and white", group: "Colour", help: "Takes all colour away.", uses: &["hue"], words: "grayscale greyscale monochrome", ..V },
    Def { id: "sepia", name: "Sepia", group: "Colour", help: "Brown tones, like an old photograph.", uses: &["colorchannelmixer"], words: "old vintage", ..V },
    Def { id: "negative", name: "Negative", group: "Colour", help: "Inverts every colour.", uses: &["negate"], words: "invert", ..V },
    Def { id: "lut", name: "Colour lookup table", group: "Colour", help: "Applies the look stored in a .cube file.", uses: &["lut3d"], words: "lut cube grade look", params: &[
        Param { kind: "file", text: "lut", ..n("file", "File", "file", 0.0, 0.0, 0.0, 0.0, "") },
        pick("method", "Between points", "interp", &[("tetrahedral", "Tetrahedral, best"), ("trilinear", "Trilinear"), ("nearest", "Nearest, fastest")]),
    ], ..V },
    /* Enhancement */
    Def { id: "sharpen", name: "Sharpen", group: "Improve", help: "Adapts to the contrast around each point, so edges don't get halos.", uses: &["cas"], words: "clear detail cas", params: &[
        n("amount", "Strength", "strength", 0.0, 100.0, 1.0, 40.0, "%"),
    ], ..V },
    Def { id: "unsharp", name: "Unsharp mask", group: "Improve", help: "Classic sharpening with a chosen width. Negative values soften.", uses: &["unsharp"], words: "sharpen soften", params: &[
        n("amount", "Amount", "luma_amount", -150.0, 300.0, 5.0, 80.0, "%"),
        n("size", "Width", "luma_msize_x", 3.0, 13.0, 2.0, 5.0, "px"),
    ], ..V },
    Def { id: "denoise", name: "Reduce noise", group: "Improve", help: "Smooths grain inside each frame and between frames.", uses: &["hqdn3d"], cost: 1, words: "grain clean spatial temporal", params: &[
        tip(n("spatial", "Within a frame", "luma_spatial", 0.0, 20.0, 0.5, 3.0, ""), "High values blur fine detail."),
        tip(n("temporal", "Between frames", "luma_tmp", 0.0, 30.0, 0.5, 4.0, ""), "High values can leave trails behind moving things."),
    ], ..V },
    Def { id: "nlmeans", name: "Reduce noise, careful", group: "Improve", help: "Compares many small areas to keep more detail. Much slower.", uses: &["nlmeans"], cost: 2, eight: true, words: "grain clean denoise", params: &[
        n("strength", "Strength", "s", 1.0, 20.0, 0.5, 3.0, ""),
    ], ..V },
    Def { id: "deband", name: "Smooth colour steps", group: "Improve", help: "Hides visible bands in skies and soft backgrounds.", uses: &["deband"], cost: 1, words: "banding gradient", params: &[
        n("strength", "Strength", "1thr", 0.5, 10.0, 0.5, 2.0, ""),
        n("range", "Reach", "range", 4.0, 64.0, 1.0, 16.0, "px"),
    ], ..V },
    Def { id: "deinterlace", name: "Deinterlace", group: "Improve", help: "Removes comb lines from old TV and tape recordings. Marked videos are treated without it.", uses: &["bwdif"], cost: 1, words: "interlaced comb lines", params: &[
        pick("parity", "First field", "parity", &[("auto", "Automatic"), ("tff", "Top"), ("bff", "Bottom")]),
        pick("which", "Frames", "deint", &[("all", "Every frame"), ("interlaced", "Only marked frames")]),
    ], ..V },
    Def { id: "stabilize", name: "Steady a shaky video", group: "Improve", help: "Reads the whole video first to follow the camera, then evens out its movement.", uses: &["vidstabdetect", "vidstabtransform"], cost: 2, eight: true, timed: false, words: "stabilise stabilize shake vidstab", params: &[
        n("shake", "How shaky it is", "shakiness", 1.0, 10.0, 1.0, 5.0, ""),
        tip(n("smooth", "Smoothness", "smoothing", 5.0, 100.0, 1.0, 20.0, "frames"), "Higher is steadier, and zooms in more to hide the edges."),
    ], ..V },
    Def { id: "smooth", name: "Smoother motion", group: "Improve", help: "Makes new frames in between, for a higher frame rate.", uses: &["minterpolate", "framerate"], cost: 2, eight: true, timed: false, last: true, words: "interpolate fps frame rate 60", params: &[
        n("fps", "Frames per second", "fps", 10.0, 240.0, 1.0, 60.0, "fps"),
        tip(pick("how", "Method", "mi_mode", &[("motion", "Follow movement, very slow"), ("blend", "Blend frames, quick")]), "Following movement can bend edges in fast scenes."),
    ], ..V },
    /* Creative */
    Def { id: "blur", name: "Blur", group: "Creative", help: "Softens the whole picture or one area.", uses: &["gblur"], cost: 1, words: "soft hide censor", params: &[
        n("amount", "Strength", "sigma", 0.5, 100.0, 0.5, 8.0, ""), AREA[0], AREA[1], AREA[2], AREA[3], AREA[4],
    ], ..V },
    Def { id: "pixelate", name: "Pixelate", group: "Creative", help: "Turns the whole picture or one area into large squares.", uses: &["pixelize"], words: "mosaic censor hide", params: &[
        n("size", "Square size", "width", 2.0, 200.0, 1.0, 20.0, "px"), AREA[0], AREA[1], AREA[2], AREA[3], AREA[4],
    ], ..V },
    Def { id: "vignette", name: "Vignette", group: "Creative", help: "Darkens the corners.", uses: &["vignette"], eight: true, words: "corners dark", params: &[
        n("amount", "Strength", "angle", 5.0, 100.0, 1.0, 40.0, "%"),
    ], ..V },
    Def { id: "grain", name: "Film grain", group: "Creative", help: "Adds moving noise. The file gets larger at the same quality.", uses: &["noise"], words: "noise film", params: &[
        n("amount", "Strength", "alls", 1.0, 60.0, 1.0, 10.0, ""),
    ], ..V },
    Def { id: "border", name: "Border", group: "Creative", help: "Adds a frame around the picture, which makes it larger.", uses: &["pad"], timed: false, words: "padding frame", params: &[
        n("size", "Width", "w, h", 0.5, 25.0, 0.5, 3.0, "%"),
        color("color", "Colour", "color", "#000000"),
    ], ..V },
    Def { id: "corners", name: "Rounded corners", group: "Creative", help: "Covers the corners with a colour. Video files can't hold transparent corners.", uses: &["ass"], words: "round", params: &[
        n("radius", "Roundness", "drawing", 1.0, 50.0, 1.0, 6.0, "%"),
        color("color", "Colour behind", "drawing", "#000000"),
    ], ..V },
    Def { id: "fadein", name: "Fade in", group: "Creative", help: "The video begins from a plain colour. Sound fades on its own with the sound filters.", uses: &["fade"], timed: false, last: true, words: "start black", params: &[
        n("seconds", "Length", "d", 0.1, 30.0, 0.1, 1.0, "s"),
        color("color", "From", "c", "#000000"),
    ], ..V },
    Def { id: "fadeout", name: "Fade out", group: "Creative", help: "The video ends in a plain colour.", uses: &["fade"], timed: false, last: true, words: "end black", params: &[
        n("seconds", "Length", "d", 0.1, 30.0, 0.1, 1.0, "s"),
        color("color", "To", "c", "#000000"),
    ], ..V },
    Def { id: "freeze", name: "Freeze frame", group: "Creative", help: "Holds one frame for a while, with silence. The video gets longer.", uses: &["loop"], timed: false, last: true, words: "pause hold still", params: &[
        n("at", "At", "start", 0.0, 86400.0, 0.1, 0.0, "s"),
        n("seconds", "Hold for", "loop", 0.1, 60.0, 0.1, 2.0, "s"),
    ], ..V },
    Def { id: "reverse", name: "Play backwards", group: "Creative", help: "Picture and sound run backwards. All frames have to fit in memory, so only short parts work.", uses: &["reverse", "areverse"], cost: 1, timed: false, last: true, words: "backwards rewind", ..V },
    /* Sound */
    Def { id: "volume", name: "Volume", group: "Level", help: "Louder or quieter by a fixed amount. Loud peaks can clip.", uses: &["volume"], words: "gain loud", params: &[
        n("db", "Change", "volume", -60.0, 40.0, 0.5, 0.0, "dB"),
    ], ..A },
    Def { id: "loudness", name: "Set loudness", group: "Level", help: "Measures the whole sound first, then brings it to a target. Takes an extra pass.", uses: &["loudnorm"], cost: 1, words: "normalize normalise lufs podcast", params: &[
        n("lufs", "Target", "I", -40.0, -8.0, 0.5, -16.0, "LUFS"),
        n("peak", "Highest true peak", "TP", -9.0, 0.0, 0.1, -1.5, "dBTP"),
        n("range", "Loudness range", "LRA", 1.0, 50.0, 1.0, 11.0, "LU"),
    ], ..A },
    Def { id: "even", name: "Even volume", group: "Level", help: "Lifts quiet passages and lowers loud ones while it plays.", uses: &["dynaudnorm"], words: "normalize dynamic", params: &[
        n("amount", "Strength", "m", 1.0, 100.0, 1.0, 40.0, "%"),
    ], ..A },
    Def { id: "voicelevel", name: "Even speech", group: "Level", help: "Keeps a speaking voice at a steady level.", uses: &["speechnorm"], words: "voice dialogue", params: &[
        n("expand", "Most lift", "e", 1.0, 20.0, 0.5, 6.0, "×"),
        n("peak", "Highest level", "p", 10.0, 100.0, 1.0, 90.0, "%"),
    ], ..A },
    Def { id: "compress", name: "Compressor", group: "Level", help: "Turns down what is louder than the threshold.", uses: &["acompressor"], words: "dynamics", params: &[
        n("threshold", "Threshold", "threshold", -60.0, 0.0, 1.0, -20.0, "dB"),
        n("ratio", "Ratio", "ratio", 1.0, 20.0, 0.5, 3.0, ":1"),
        n("attack", "Attack", "attack", 0.1, 500.0, 1.0, 10.0, "ms"),
        n("release", "Release", "release", 1.0, 5000.0, 10.0, 200.0, "ms"),
        n("makeup", "Make-up gain", "makeup", 0.0, 24.0, 0.5, 0.0, "dB"),
    ], ..A },
    Def { id: "gate", name: "Noise gate", group: "Level", help: "Turns the sound down while it's quieter than the threshold.", uses: &["agate"], words: "silence background", params: &[
        n("threshold", "Threshold", "threshold", -80.0, -10.0, 1.0, -40.0, "dB"),
        n("ratio", "Strength", "ratio", 1.0, 20.0, 0.5, 4.0, ":1"),
        n("attack", "Attack", "attack", 0.1, 500.0, 1.0, 10.0, "ms"),
        n("release", "Release", "release", 1.0, 5000.0, 10.0, 200.0, "ms"),
    ], ..A },
    Def { id: "limit", name: "Limiter", group: "Level", help: "Holds peaks under a ceiling.", uses: &["alimiter"], words: "peak clip", params: &[
        n("ceiling", "Ceiling", "limit", -24.0, 0.0, 0.5, -1.0, "dB"),
    ], ..A },
    Def { id: "band", name: "Equalizer band", group: "Tone", help: "One band with its own frequency, gain and width. Add several for a full parametric equalizer.", uses: &["equalizer"], words: "eq parametric frequency", params: &[
        n("hz", "Frequency", "f", 20.0, 20000.0, 1.0, 1000.0, "Hz"),
        n("db", "Gain", "g", -30.0, 30.0, 0.5, 0.0, "dB"),
        tip(n("q", "Sharpness", "w", 0.1, 20.0, 0.1, 1.0, "Q"), "Higher is narrower."),
    ], ..A },
    Def { id: "lowshelf", name: "Bass", group: "Tone", help: "Raises or lowers everything below a frequency.", uses: &["bass"], words: "low shelf", params: &[
        n("db", "Gain", "g", -24.0, 24.0, 0.5, 4.0, "dB"),
        n("hz", "Below", "f", 30.0, 500.0, 5.0, 100.0, "Hz"),
    ], ..A },
    Def { id: "highshelf", name: "Treble", group: "Tone", help: "Raises or lowers everything above a frequency.", uses: &["treble"], words: "high shelf bright", params: &[
        n("db", "Gain", "g", -24.0, 24.0, 0.5, 3.0, "dB"),
        n("hz", "Above", "f", 1000.0, 16000.0, 100.0, 5000.0, "Hz"),
    ], ..A },
    Def { id: "lowcut", name: "Low cut", group: "Tone", help: "Removes rumble below a frequency.", uses: &["highpass"], words: "highpass high pass rumble wind", params: &[
        n("hz", "Cut below", "f", 10.0, 2000.0, 5.0, 80.0, "Hz"),
    ], ..A },
    Def { id: "highcut", name: "High cut", group: "Tone", help: "Removes hiss above a frequency.", uses: &["lowpass"], words: "lowpass low pass hiss", params: &[
        n("hz", "Cut above", "f", 500.0, 20000.0, 100.0, 12000.0, "Hz"),
    ], ..A },
    Def { id: "deess", name: "Soften S sounds", group: "Tone", help: "Takes the edge off sharp S and T sounds.", uses: &["deesser"], words: "deesser sibilance", params: &[
        n("amount", "Strength", "i", 1.0, 100.0, 1.0, 40.0, "%"),
    ], ..A },
    Def { id: "exciter", name: "Exciter", group: "Tone", help: "Adds harmonics to the highest sounds, for more sparkle.", uses: &["aexciter"], words: "bright air", params: &[
        n("amount", "Amount", "amount", 0.0, 10.0, 0.1, 1.0, ""),
        n("hz", "Above", "freq", 2000.0, 12000.0, 100.0, 7500.0, "Hz"),
    ], ..A },
    Def { id: "hiss", name: "Reduce steady noise", group: "Repair", help: "Lowers hum, hiss and fans. It can't separate a voice from music.", uses: &["afftdn"], cost: 1, words: "denoise noise hum", params: &[
        n("db", "Reduce by up to", "nr", 1.0, 40.0, 1.0, 12.0, "dB"),
        n("floor", "Noise level", "nf", -80.0, -20.0, 1.0, -40.0, "dB"),
    ], ..A },
    Def { id: "clicks", name: "Remove clicks", group: "Repair", help: "Repairs short clicks and pops, such as from vinyl.", uses: &["adeclick"], cost: 2, words: "pop vinyl crackle", params: &[
        n("threshold", "Sensitivity", "threshold", 1.0, 100.0, 1.0, 2.0, ""),
    ], ..A },
    Def { id: "clipping", name: "Repair clipping", group: "Repair", help: "Rebuilds peaks that were cut off while recording.", uses: &["adeclip"], cost: 2, words: "distortion overdriven", params: &[
        n("threshold", "Sensitivity", "threshold", 1.0, 100.0, 1.0, 10.0, ""),
    ], ..A },
    Def { id: "channels", name: "Channels", group: "Stereo", help: "Chooses, swaps or mixes channels.", uses: &["pan"], words: "mono stereo left right center extract mapping", params: &[
        pick("pick", "Use", "pan", &[("mono", "Mix to mono"), ("stereo", "Stereo from mono"), ("left", "Only left"), ("right", "Only right"), ("centre", "Only centre, from surround"), ("swap", "Swap left and right"), ("side", "Only the difference between left and right"), ("downmix", "Stereo from surround, with clear speech")]),
    ], ..A },
    Def { id: "width", name: "Stereo width", group: "Stereo", help: "0% is mono, 100% leaves it alone, and more is wider.", uses: &["extrastereo"], words: "wide narrow", params: &[
        n("amount", "Width", "m", 0.0, 250.0, 5.0, 130.0, "%"),
    ], ..A },
    Def { id: "balance", name: "Balance", group: "Stereo", help: "Moves the sound to one side.", uses: &["pan"], words: "left right", params: &[
        n("side", "Left to right", "pan", -100.0, 100.0, 1.0, 0.0, "%"),
    ], ..A },
    Def { id: "invert", name: "Invert phase", group: "Stereo", help: "Flips the waveform of one or both sides. Fixes a recording that sounds hollow in mono.", uses: &["pan"], words: "polarity", params: &[
        pick("which", "Channel", "pan", &[("left", "Left"), ("right", "Right"), ("both", "Both")]),
    ], ..A },
    Def { id: "headphones", name: "Softer headphones", group: "Stereo", help: "Mixes a little of each side into the other, for less tiring listening.", uses: &["crossfeed"], words: "crossfeed", params: &[
        n("amount", "Strength", "strength", 0.0, 100.0, 1.0, 20.0, "%"),
    ], ..A },
    Def { id: "echo", name: "Echo", group: "Effects", help: "Repeats the sound once, more quietly.", uses: &["aecho"], words: "delay reverb", params: &[
        n("ms", "Delay", "delays", 10.0, 5000.0, 10.0, 300.0, "ms"),
        n("decay", "Strength", "decays", 5.0, 95.0, 1.0, 40.0, "%"),
    ], ..A },
    Def { id: "chorus", name: "Chorus", group: "Effects", help: "Sounds like several voices at once.", uses: &["chorus"], words: "thick", params: &[
        n("ms", "Delay", "delays", 20.0, 100.0, 1.0, 45.0, "ms"),
        n("depth", "Depth", "depths", 0.5, 10.0, 0.5, 2.0, "ms"),
    ], ..A },
    Def { id: "flanger", name: "Flanger", group: "Effects", help: "A sweeping, metallic sound.", uses: &["flanger"], words: "sweep", params: &[
        n("depth", "Depth", "depth", 0.1, 10.0, 0.1, 2.0, "ms"),
        n("speed", "Speed", "speed", 0.1, 10.0, 0.1, 0.5, "Hz"),
    ], ..A },
    Def { id: "phaser", name: "Phaser", group: "Effects", help: "A soft, swirling sound.", uses: &["aphaser"], words: "swirl", params: &[
        n("speed", "Speed", "speed", 0.1, 2.0, 0.1, 0.5, "Hz"),
        n("decay", "Strength", "decay", 0.0, 90.0, 1.0, 40.0, "%"),
    ], ..A },
    Def { id: "tremolo", name: "Tremolo", group: "Effects", help: "The volume moves up and down.", uses: &["tremolo"], words: "pulse", params: &[
        n("speed", "Speed", "f", 0.1, 20.0, 0.1, 5.0, "Hz"),
        n("depth", "Depth", "d", 1.0, 100.0, 1.0, 50.0, "%"),
    ], ..A },
    Def { id: "vibrato", name: "Vibrato", group: "Effects", help: "The pitch moves up and down.", uses: &["vibrato"], words: "wobble", params: &[
        n("speed", "Speed", "f", 0.1, 20.0, 0.1, 5.0, "Hz"),
        n("depth", "Depth", "d", 1.0, 100.0, 1.0, 30.0, "%"),
    ], ..A },
    Def { id: "soundin", name: "Fade in", group: "Effects", help: "The sound begins from silence.", uses: &["afade"], last: true, words: "start", params: &[
        n("seconds", "Length", "d", 0.1, 60.0, 0.1, 1.0, "s"),
    ], ..A },
    Def { id: "soundout", name: "Fade out", group: "Effects", help: "The sound ends in silence.", uses: &["afade"], last: true, words: "end", params: &[
        n("seconds", "Length", "d", 0.1, 60.0, 0.1, 1.0, "s"),
    ], ..A },
];
/// FFmpeg filters behind controls elsewhere in the app.
const TOOLS: [&str; 38] = [
    "scale",
    "crop",
    "pad",
    "transpose",
    "hflip",
    "vflip",
    "setpts",
    "fps",
    "atempo",
    "zscale",
    "tonemap",
    "bwdif",
    "ass",
    "palettegen",
    "paletteuse",
    "overlay",
    "movie",
    "concat",
    "loudnorm",
    "alimiter",
    "acompressor",
    "deesser",
    "dynaudnorm",
    "afftdn",
    "rubberband",
    "equalizer",
    "bass",
    "treble",
    "highpass",
    "lowpass",
    "aecho",
    "sidechaincompress",
    "amix",
    "acrossfade",
    "silencedetect",
    "cropdetect",
    "showspectrumpic",
    "atrim",
];
/// Encoders the export settings offer.
pub const ENCODERS: [&str; 34] = [
    "libx264",
    "libx265",
    "libsvtav1",
    "libaom-av1",
    "libvpx-vp9",
    "prores_ks",
    "mpeg4",
    "gif",
    "h264_amf",
    "hevc_amf",
    "av1_amf",
    "h264_nvenc",
    "hevc_nvenc",
    "av1_nvenc",
    "h264_qsv",
    "hevc_qsv",
    "av1_qsv",
    "vp9_qsv",
    "libmp3lame",
    "aac",
    "libopus",
    "libvorbis",
    "flac",
    "alac",
    "pcm_s16le",
    "pcm_s24le",
    "pcm_s32le",
    "pcm_f32le",
    "png",
    "mjpeg",
    "libwebp",
    "srt",
    "mov_text",
    "webvtt",
];
pub fn used() -> BTreeSet<&'static str> {
    DEFS.iter()
        .flat_map(|d| d.uses.iter().copied())
        .chain(TOOLS)
        .collect()
}
pub fn def(id: &str, kind: &str) -> Option<&'static Def> {
    DEFS.iter().find(|d| d.id == id && d.kind == kind)
}

/* Values ------------------------------------------------------------------ */
struct Vals<'a>(&'static Def, &'a BTreeMap<String, Value>);
impl<'a> Vals<'a> {
    fn new(d: &'static Def, v: &'a BTreeMap<String, Value>) -> Res<Self> {
        for (k, x) in v.iter().filter(|x| !x.1.is_null()) {
            let bad = |why: &str| err(format!("{}: {why}", d.name));
            let Some(p) = d.params.iter().find(|p| p.id == k) else {
                return bad(&format!("there's no setting called {k}."));
            };
            match p.kind {
                "number" => match caps::number(x) {
                    Some(n) if n >= p.min - 1e-9 && n <= p.max + 1e-9 => {}
                    _ => {
                        return bad(&format!(
                            "enter a value from {} to {} for {}.",
                            num(p.min),
                            num(p.max),
                            p.name.to_lowercase()
                        ))
                    }
                },
                "choice" => {
                    if !x
                        .as_str()
                        .is_some_and(|s| p.options.iter().any(|o| o.0 == s))
                    {
                        return bad(&format!(
                            "choose a listed value for {}.",
                            p.name.to_lowercase()
                        ));
                    }
                }
                "color" => {
                    if caps::colour(x).is_none() {
                        return bad("choose a colour.");
                    }
                }
                _ => {
                    if !x.is_string() {
                        return bad("choose a file.");
                    }
                }
            }
        }
        Ok(Self(d, v))
    }
    fn p(&self, id: &str) -> &'static Param {
        self.0.params.iter().find(|p| p.id == id).unwrap()
    }
    fn n(&self, id: &str) -> f64 {
        self.1
            .get(id)
            .and_then(caps::number)
            .unwrap_or(self.p(id).value)
    }
    /// Percent as a fraction.
    fn f(&self, id: &str) -> f64 {
        self.n(id) / 100.0
    }
    fn s(&self, id: &str) -> &str {
        let p = self.p(id);
        self.1
            .get(id)
            .and_then(Value::as_str)
            .unwrap_or(p.options.get(p.value as usize).map_or(p.text, |o| o.0))
    }
    fn c(&self, id: &str) -> String {
        format!("0x{}", self.s(id).trim_start_matches('#'))
    }
}
/// Checks a chain without a file, for presets that come from outside.
pub fn check(steps: &[Step], kind: &str) -> Res<()> {
    if steps.len() > 40 {
        return err("Use at most 40 filters in one chain.");
    }
    for s in steps {
        if !(s.start.is_finite() && s.end.is_finite() && s.start >= 0.0 && s.end >= 0.0) {
            return err("A filter has times that aren't valid.");
        }
        if s.id.starts_with("ffmpeg:") {
            let ok = s.id.len() < 60
                && s.id[7..]
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_');
            if !ok || s.values.len() > 60 {
                return err("A filter in this chain isn't valid.");
            }
            continue;
        }
        let d = def(&s.id, kind)
            .ok_or_else(|| AppError::new(format!("There's no {kind} filter called {}.", s.id)))?;
        Vals::new(d, &s.values)?;
    }
    Ok(())
}
pub fn check_overlay(o: &Overlay) -> Res<()> {
    if !["image", "text", "time"].contains(&o.kind.as_str()) {
        return err("This kind of overlay doesn't exist.");
    }
    if ![o.x, o.y, o.width, o.opacity, o.start, o.end]
        .iter()
        .all(|x| x.is_finite())
        || !(1..=9).contains(&o.anchor)
        || !(-100.0..=100.0).contains(&o.x)
        || !(-100.0..=100.0).contains(&o.y)
        || !(0.0..=100.0).contains(&o.opacity)
        || !(0.5..=200.0).contains(&o.width)
    {
        return err("An overlay's position or size isn't valid.");
    }
    if o.text.chars().count() > 2000 {
        return err("The text of an overlay is too long.");
    }
    Ok(())
}

/* Building ---------------------------------------------------------------- */
#[derive(Default)]
pub struct Chain {
    pub filters: Vec<String>,
    /// Filters for the end of the picture, after subtitles are drawn.
    pub last: Vec<String>,
    /// Sound filters that keep it in step with the picture.
    pub sound: Vec<String>,
    pub width: u32,
    pub height: u32,
    /// The frame rate a smoothing filter makes, and the filter.
    pub fps: Option<(f64, String)>,
    pub files: Vec<(String, String)>,
    pub assets: Vec<(String, PathBuf)>,
    /// How many of `filters` come before the look at camera movement, and that look.
    pub detect: Option<(usize, String)>,
    /// Seconds the video gets longer, before a speed change.
    pub extra: f64,
    /// Subtitles and chapters no longer match.
    pub retimed: bool,
    pub changes: Vec<String>,
    pub warnings: Vec<String>,
}
impl Chain {
    pub fn is_empty(&self) -> bool {
        self.filters.is_empty() && self.last.is_empty() && self.fps.is_none()
    }
}
pub struct Around<'a> {
    pub e: &'a Engine,
    pub s: &'a StreamInfo,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    /// Kept seconds, before a speed change.
    pub len: Option<f64>,
    /// Kept parts of the source.
    pub parts: &'a [(f64, f64)],
    pub speed: f64,
    /// Source time of a single frame, for a still picture.
    pub still: Option<f64>,
}
impl Around<'_> {
    /// Where a stretch of the source falls in the kept parts.
    fn spans(&self, start: f64, end: f64) -> Vec<(f64, f64)> {
        let end = if end <= 0.0 { f64::MAX } else { end };
        if self.parts.is_empty() {
            return vec![(start, end)];
        }
        let (mut at, mut v) = (0.0, vec![]);
        for (a, b) in self.parts {
            let (s, e) = (start.max(*a), end.min(*b));
            if e - s > 0.001 {
                v.push((s - a + at, e - a + at));
            }
            at += b - a;
        }
        v
    }
    /// `None` when the filter never runs, otherwise the text that limits it.
    fn when(&self, start: f64, end: f64) -> Option<String> {
        if start <= 0.0 && end <= 0.0 {
            return Some(String::new());
        }
        if let Some(t) = self.still {
            return (t >= start && (end <= 0.0 || t < end)).then(String::new);
        }
        let v = self.spans(start, end);
        if v.is_empty() {
            return None;
        }
        let e: Vec<_> = v
            .iter()
            .map(|(a, b)| {
                if *b > 1e9 {
                    format!("gte(t,{a:.3})")
                } else {
                    format!("gte(t,{a:.3})*lt(t,{b:.3})")
                }
            })
            .collect();
        Some(format!("enable='{}'", e.join("+")))
    }
}
/// Frames that reversing may hold, in bytes.
const HOLD: f64 = 1.5e9;

pub fn video(x: &Around, steps: &[Step], overlays: &[Overlay]) -> Res<Chain> {
    check(steps, "video")?;
    let mut o = Chain {
        width: x.width,
        height: x.height,
        ..Default::default()
    };
    let mut ends: Vec<(&Def, &Step)> = vec![];
    let (mut eight, mut slow) = (vec![], vec![]);
    let mut label = 0;
    for s in steps.iter().filter(|s| s.on) {
        if s.end > 0.0 && s.end <= s.start {
            return err("A filter ends before it starts.");
        }
        let Some(when) = x.when(s.start, s.end) else {
            continue;
        };
        if let Some(name) = s.id.strip_prefix("ffmpeg:") {
            let (d, mut f) = caps::raw(x.e, name, &s.values)?;
            if d.io != "V->V" {
                return err(format!("{name} works with sound, not pictures."));
            }
            if !when.is_empty() {
                if !d.timeline {
                    return err(format!(
                        "{name} can't work during a part of the video. Set it to the whole video."
                    ));
                }
                f += if s.values.values().all(Value::is_null) {
                    "="
                } else {
                    ":"
                };
                f += &when;
            }
            o.filters.push(f);
            o.changes.push(format!("Apply {name}"));
            continue;
        }
        let d = def(&s.id, "video").unwrap();
        for u in d.uses {
            if !x.e.filters.contains(*u) {
                return err(format!("The installed FFmpeg can't do this: {}.", d.name));
            }
        }
        let v = Vals::new(d, &s.values)?;
        if d.eight && x.s.depth.unwrap_or(8) > 8 {
            eight.push(d.name);
        }
        if d.cost > 1 {
            slow.push(d.name);
        }
        if d.last {
            ends.push((d, s));
            continue;
        }
        let end = |f: String| {
            if when.is_empty() {
                f
            } else {
                format!("{f}{}{when}", if f.contains('=') { ":" } else { "=" })
            }
        };
        let mut said = d.name.to_string();
        let (w, h) = (f64::from(o.width), f64::from(o.height));
        match d.id {
            "light" => o.filters.push(end(format!(
                "eq=brightness={}:contrast={}:saturation={}:gamma={}",
                num(v.f("brightness")),
                num(1.0 + v.f("contrast")),
                num(v.f("saturation")),
                num(v.n("gamma"))
            ))),
            "exposure" => o.filters.push(end(format!(
                "exposure=exposure={}:black={}",
                num(v.n("stops")),
                num(v.n("black"))
            ))),
            "temperature" => {
                if (v.n("kelvin") - 6500.0).abs() > 1.0 {
                    o.filters.push(end(format!(
                        "colortemperature=temperature={}",
                        num(v.n("kelvin"))
                    )));
                }
                if v.n("tint").abs() > 0.01 {
                    let t = v.f("tint") * -0.5;
                    o.filters
                        .push(end(format!("colorbalance=gs={t:.3}:gm={t:.3}:gh={t:.3}")));
                }
            }
            "white" => o.filters.push(end("grayworld".into())),
            "hue" => o
                .filters
                .push(end(format!("hue=h={}", num(v.n("degrees"))))),
            "vibrance" => o.filters.push(end(format!(
                "vibrance=intensity={}",
                num(v.f("amount") * 2.0)
            ))),
            "balance" => {
                let l: Vec<_> = d
                    .params
                    .iter()
                    .map(|p| format!("{}={}", p.id, num(v.f(p.id))))
                    .collect();
                o.filters.push(end(format!("colorbalance={}", l.join(":"))));
            }
            "curves" => o.filters.push(end(if v.s("look") == "none" {
                format!(
                    "curves=master='0/0 0.25/{:.3} 0.5/{:.3} 0.75/{:.3} 1/1'",
                    0.25 + v.f("low"),
                    0.5 + v.f("mid"),
                    0.75 + v.f("high")
                )
            } else {
                format!("curves=preset={}", v.s("look"))
            })),
            "gray" => o.filters.push(end("hue=s=0".into())),
            "sepia" => o.filters.push(end(
                "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131".into(),
            )),
            "negative" => o.filters.push(end("negate".into())),
            "lut" => {
                let p = lut(v.s("file"))?;
                let name = format!("lut{}.cube", o.assets.len());
                o.filters
                    .push(end(format!("lut3d=file={name}:interp={}", v.s("method"))));
                said = format!(
                    "Apply the colours of {}",
                    p.file_name().unwrap_or_default().to_string_lossy()
                );
                o.assets.push((name, p));
            }
            "sharpen" => o
                .filters
                .push(end(format!("cas=strength={}", num(v.f("amount"))))),
            "unsharp" => {
                let size = (v.n("size") as u32) | 1;
                o.filters.push(end(format!(
                    "unsharp=lx={size}:ly={size}:la={}",
                    num(v.f("amount"))
                )));
            }
            "denoise" => {
                let (a, b) = (v.n("spatial"), v.n("temporal"));
                o.filters.push(end(format!(
                    "hqdn3d={}:{}:{}:{}",
                    num(a),
                    num(a * 0.75),
                    num(b),
                    num(b * 0.75)
                )));
            }
            "nlmeans" => o
                .filters
                .push(end(format!("nlmeans=s={}", num(v.n("strength"))))),
            "deband" => {
                let t = num(v.n("strength") / 100.0);
                o.filters.push(end(format!(
                    "deband=1thr={t}:2thr={t}:3thr={t}:range={}",
                    num(v.n("range"))
                )));
            }
            "deinterlace" => o.filters.push(end(format!(
                "bwdif=mode=send_frame:parity={}:deint={}",
                v.s("parity"),
                v.s("which")
            ))),
            "stabilize" => {
                if o.detect.is_some() {
                    return err("Use Steady a shaky video only once.");
                }
                if x.still.is_none() {
                    o.detect = Some((
                        o.filters.len(),
                        format!(
                            "vidstabdetect=shakiness={}:accuracy=15:result=shake.trf",
                            num(v.n("shake"))
                        ),
                    ));
                    o.filters.push(format!("vidstabtransform=input=shake.trf:smoothing={}:interpol=bicubic,unsharp=5:5:0.4:3:3:0", num(v.n("smooth"))));
                }
            }
            "blur" | "pixelate" => {
                let f = if d.id == "blur" {
                    format!("gblur=sigma={}", num(v.n("amount")))
                } else {
                    let k = num(v.n("size"));
                    format!("pixelize=w={k}:h={k}")
                };
                if v.s("area") == "all" {
                    o.filters.push(end(f));
                } else {
                    let even = |n: f64| (n / 2.0).round() * 2.0;
                    let (ax, ay) = (even(w * v.f("x")), even(h * v.f("y")));
                    let (aw, ah) = (
                        even(w * v.f("w")).min(w - ax),
                        even(h * v.f("h")).min(h - ay),
                    );
                    if aw < 8.0 || ah < 8.0 {
                        return err(format!(
                            "{}: the area is too small or outside the picture.",
                            d.name
                        ));
                    }
                    label += 1;
                    let l = label;
                    o.filters.push(format!(
                        "split[a{l}][b{l}];[b{l}]crop={aw}:{ah}:{ax}:{ay},{f}[c{l}];[a{l}][c{l}]{}",
                        end(format!("overlay=x={ax}:y={ay}:format=auto"))
                    ));
                    said = format!("{} one area", d.name);
                }
            }
            "vignette" => o.filters.push(end(format!(
                "vignette=angle={:.4}",
                v.f("amount") * std::f64::consts::FRAC_PI_2 * 0.8
            ))),
            "grain" => o
                .filters
                .push(end(format!("noise=alls={}:allf=t", num(v.n("amount"))))),
            "border" => {
                let b = ((w.min(h) * v.f("size") / 2.0).round() as u32 * 2).max(2);
                (o.width, o.height) = (o.width + b * 2, o.height + b * 2);
                o.filters.push(format!(
                    "pad=w={}:h={}:x={b}:y={b}:color={}",
                    o.width,
                    o.height,
                    v.c("color")
                ));
                said = format!(
                    "Add a border, which makes the picture {} × {}",
                    o.width, o.height
                );
            }
            "corners" => {
                let name = format!("corner{}.ass", o.files.len());
                o.files.push((
                    name.clone(),
                    corners(o.width, o.height, v.f("radius"), v.s("color")),
                ));
                o.filters.push(end(format!("ass={name}")));
            }
            _ => unreachable!("{}", d.id),
        }
        o.changes.push(said);
    }
    over(x, &mut o, overlays)?;

    /* The end: freeze, backwards, then fades */
    let find = |id: &str| -> Res<Vec<Vals>> {
        ends.iter()
            .filter(|(d, _)| d.id == id)
            .map(|(d, s)| Vals::new(def(d.id, "video").unwrap(), &s.values))
            .collect()
    };
    if x.still.is_some() {
        return Ok(o);
    }
    let (freeze, back) = (find("freeze")?, !find("reverse")?.is_empty());
    if freeze.len() > 1 {
        return err("Use Freeze frame only once.");
    }
    if let Some(v) = freeze.first() {
        if back {
            return err("Freeze frame and Play backwards can't be used together.");
        }
        let at = x
            .spans(v.n("at"), 0.0)
            .first()
            .map(|s| s.0)
            .filter(|t| x.len.is_none_or(|l| *t < l))
            .ok_or_else(|| AppError::new("Freeze frame: this moment isn't part of the result."))?;
        let hold = v.n("seconds");
        let (n, first) = ((hold * x.fps).round().max(1.0), (at * x.fps).round());
        o.last.push(format!("loop=loop={n}:size=1:start={first}"));
        o.extra = n / x.fps;
        let at = first / x.fps;
        o.sound.push(format!(
            "asplit[fa][fb];[fa]atrim=end={at:.6}[fc];[fb]asplit[fd][fe];[fd]atrim=duration={hold:.6},asetpts=PTS-STARTPTS,volume=0,apad=whole_dur={hold:.6}[ff];[fe]atrim=start={at:.6},asetpts=PTS-STARTPTS[fg];[fc][ff][fg]concat=n=3:v=0:a=1"
        ));
        o.retimed = true;
        o.changes.push(format!(
            "Hold the frame at {} for {} s",
            clock(v.n("at")),
            num(hold)
        ));
    }
    if back {
        let deep = if x.s.depth.unwrap_or(8) > 8 { 2.0 } else { 1.0 };
        let all = x.len.unwrap_or(f64::MAX)
            * x.fps
            * f64::from(o.width)
            * f64::from(o.height)
            * 1.5
            * deep;
        if all > HOLD {
            let secs = HOLD / (all / x.len.unwrap_or(f64::MAX)).max(1.0);
            return err(if x.len.is_some() {
                format!("Playing backwards holds every frame in memory. At this size it works for up to {} s, so choose a shorter part or a smaller size.", secs.floor())
            } else {
                "The length of this video is unknown, so it can't play backwards.".into()
            });
        }
        o.last.push("reverse".into());
        o.sound.push("areverse".into());
        o.retimed = true;
        o.changes.push("Play backwards, with the sound".into());
    }
    for v in find("fadein")? {
        o.last.push(format!(
            "fade=t=in:st=0:d={}:c={}",
            num(v.n("seconds") * x.speed),
            v.c("color")
        ));
        o.changes
            .push(format!("Fade in over {} s", num(v.n("seconds"))));
    }
    for v in find("fadeout")? {
        let l = x.len.ok_or_else(|| {
            AppError::new("The length of this video is unknown, so it can't fade out.")
        })? + o.extra;
        let d = (v.n("seconds") * x.speed).min(l);
        o.last.push(format!(
            "fade=t=out:st={:.3}:d={}:c={}",
            l - d,
            num(d),
            v.c("color")
        ));
        o.changes
            .push(format!("Fade out over {} s", num(v.n("seconds"))));
    }
    if let Some(v) = find("smooth")?.last() {
        let f = v.n("fps");
        if f > x.fps * 1.001 {
            o.fps = Some((
                f,
                if v.s("how") == "motion" {
                    format!("minterpolate=fps={0}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,fps={0}", num(f))
                } else {
                    // Both leave the last frames uneven; the steady rate after them fills that.
                    format!("framerate=fps={0},fps={0}", num(f))
                },
            ));
            o.changes
                .push(format!("Make new frames for {} frames per second", num(f)));
        } else {
            o.warnings.push(format!(
                "This video already has {} frames per second, so Smoother motion does nothing.",
                num(x.fps)
            ));
        }
    }
    if !eight.is_empty() {
        o.warnings.push(format!(
            "{} works in 8 bits, so this 10-bit video loses fine colour steps.",
            eight.join(" and ")
        ));
    }
    if !slow.is_empty() {
        o.warnings.push(format!(
            "{} is slow. This export can take many times longer than usual.",
            slow.join(" and ")
        ));
    }
    if x.s.hdr.is_some() && !o.filters.is_empty() {
        o.warnings.push("Filters are made for ordinary colours, so their strength can look different on an HDR video. Check a sample first.".into());
    }
    Ok(o)
}

/// The path of a lookup table, after a look at what it really contains.
fn lut(path: &str) -> Res<PathBuf> {
    if path.is_empty() {
        return err("Choose a .cube file for the colour lookup table.");
    }
    let p = asset(path, "colour lookup table", 32 << 20)?;
    let head = head(&p, 64 << 10)?;
    let ok = std::str::from_utf8(&head)
        .map_or_else(
            |x| std::str::from_utf8(&head[..x.valid_up_to()]).unwrap_or(""),
            |t| t,
        )
        .lines()
        .filter_map(|l| l.trim().strip_prefix("LUT_3D_SIZE"))
        .any(|n| {
            n.trim()
                .parse::<u32>()
                .is_ok_and(|n| (2..=129).contains(&n))
        });
    if ok {
        Ok(p)
    } else {
        err("This isn't a 3D lookup table in .cube format.")
    }
}
fn asset(path: &str, what: &str, most: u64) -> Res<PathBuf> {
    let p = PathBuf::from(path);
    // Network addresses would leave this computer.
    if !p.is_absolute() || path.starts_with(r"\\.\") || path.starts_with(r"\\?\") {
        return err(format!("The location of the {what} isn't valid."));
    }
    let m = fs::metadata(&p)
        .ok()
        .filter(fs::Metadata::is_file)
        .ok_or_else(|| {
            AppError::new(format!(
                "The {what} {} was moved or deleted. Choose it again.",
                p.file_name().unwrap_or_default().to_string_lossy()
            ))
        })?;
    if m.len() > most {
        return err(format!("The {what} is too large."));
    }
    Ok(p)
}
fn head(p: &Path, n: usize) -> Res<Vec<u8>> {
    use std::io::Read;
    let mut b = vec![];
    fs::File::open(p)
        .and_then(|f| f.take(n as u64).read_to_end(&mut b))
        .map_err(|e| AppError::with("A chosen file couldn't be read.", e.to_string()))?;
    Ok(b)
}
/// The path of a picture and the ending that matches its real contents.
pub fn image(path: &str) -> Res<(PathBuf, &'static str)> {
    if path.is_empty() {
        return err("Choose a picture for the overlay.");
    }
    let p = asset(path, "picture", 64 << 20)?;
    let b = head(&p, 16)?;
    let x = if b.starts_with(b"\x89PNG") {
        "png"
    } else if b.starts_with(&[0xff, 0xd8, 0xff]) {
        "jpg"
    } else if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
        "webp"
    } else if b.starts_with(b"BM") {
        "bmp"
    } else {
        return err("This isn't a PNG, JPEG, WebP or BMP picture.");
    };
    Ok((p, x))
}

/// The four corners outside a rounded rectangle, as one drawing.
fn corners(w: u32, h: u32, radius: f64, color: &str) -> String {
    let r = f64::from(w.min(h)) * radius.clamp(0.01, 0.5);
    let k = r * 0.5523;
    let (w1, h1) = (f64::from(w), f64::from(h));
    let mut d = String::new();
    for (x, y, a, b) in [
        (0.0, 0.0, 1.0, 1.0),
        (w1, 0.0, -1.0, 1.0),
        (0.0, h1, 1.0, -1.0),
        (w1, h1, -1.0, -1.0),
    ] {
        d += &format!(
            "m {x:.1} {y:.1} l {:.1} {y:.1} b {:.1} {y:.1} {x:.1} {:.1} {x:.1} {:.1} l {x:.1} {y:.1} ",
            x + a * r,
            x + a * (r - k),
            y + b * (r - k),
            y + b * r
        );
    }
    let c = subs::color(color, 100.0);
    format!("[Script Info]\nScriptType: v4.00+\nPlayResX: {w}\nPlayResY: {h}\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,20,{c},{c},{c},{c},0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,99:00:00.00,Default,,0,0,0,,{{\\an7\\pos(0,0)\\p1}}{d}\n")
}

/// Pictures, text and clocks, in order.
fn over(x: &Around, o: &mut Chain, list: &[Overlay]) -> Res<()> {
    if list.len() > 20 {
        return err("Use at most 20 overlays.");
    }
    let (w, h) = (f64::from(o.width), f64::from(o.height));
    for (i, v) in list.iter().enumerate().filter(|v| v.1.on) {
        check_overlay(v)?;
        if v.end > 0.0 && v.end <= v.start {
            return err("An overlay ends before it starts.");
        }
        let Some(when) = x.when(v.start, v.end) else {
            continue;
        };
        let (dx, dy) = (w * v.x / 100.0, h * v.y / 100.0);
        let (col, row) = ((v.anchor - 1) % 3, (v.anchor - 1) / 3);
        if v.kind == "image" {
            if !x.e.filters.contains("movie") || !x.e.filters.contains("overlay") {
                return err("The installed FFmpeg can't put pictures on a video.");
            }
            let (p, ext) = image(&v.path)?;
            let name = format!("over{i}.{ext}");
            let px = ["", "(W-w)/2+", "W-w-"][col as usize];
            let py = ["H-h-", "(H-h)/2+", ""][row as usize];
            let wide = (w * v.width / 100.0).round().max(2.0);
            let fade = if v.opacity < 99.95 {
                format!(",colorchannelmixer=aa={}", num(v.opacity / 100.0))
            } else {
                String::new()
            };
            o.filters.push(format!(
                "null[oa{i}];movie={name},scale={wide}:-1:flags=lanczos,format=rgba{fade}[ob{i}];[oa{i}][ob{i}]overlay=x={px}{dx:.0}:y={py}{dy:.0}:format=auto{}{when}",
                if when.is_empty() { "" } else { ":" }
            ));
            o.assets.push((name, p.clone()));
            o.changes.push(format!(
                "Put {} on the picture",
                p.file_name().unwrap_or_default().to_string_lossy()
            ));
            continue;
        }
        if !x.e.filters.contains("ass") {
            return err("The installed FFmpeg can't draw text. It needs a build with libass.");
        }
        let cues = if v.kind == "text" {
            if v.text.trim().is_empty() {
                return err("Enter the text of the overlay, or remove it.");
            }
            let all = if x.still.is_some() {
                vec![(0.0, f64::MAX)]
            } else {
                x.spans(v.start, v.end)
            };
            o.changes.push(format!(
                "Draw the text “{}”",
                v.text
                    .lines()
                    .next()
                    .unwrap_or("")
                    .chars()
                    .take(40)
                    .collect::<String>()
            ));
            all.into_iter()
                .map(|(a, b)| (a, b, v.text.clone()))
                .collect()
        } else {
            o.changes.push("Draw a running clock".into());
            ticks(x, v)?
        };
        let doc = SubDoc {
            format: "srt".into(),
            cues: cues
                .into_iter()
                .map(|(start, end, text)| Cue {
                    start,
                    end: end.min(359_000.0),
                    text,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        };
        let px = [dx, w / 2.0 + dx, w - dx][col as usize];
        let py = [h - dy, h / 2.0 + dy, dy][row as usize];
        let see = v.opacity / 100.0;
        let hex = |a: f64| {
            format!(
                "&H{:02X}&",
                ((1.0 - a.clamp(0.0, 1.0)) * 255.0).round() as u8
            )
        };
        let edge = if v.style.background {
            see * v.style.background_opacity / 100.0
        } else {
            see
        };
        let place = format!(
            "Dialogue: 0,\u{1}{{\\an{}\\q2\\pos({px:.0},{py:.0})\\1a{}\\3a{}\\4a{}}}",
            v.anchor,
            hex(see),
            hex(edge),
            hex(see * 0.5)
        );
        let (first, after) = place.split_once('\u{1}').unwrap();
        // Every event line has the same fields, so the position goes right after them.
        let text: String = subs::styled_ass(&doc, &v.style, o.width, o.height)
            .lines()
            .map(|l| {
                if l.starts_with(first) {
                    l.replacen(",,0,0,0,,", &format!(",,0,0,0,,{after}"), 1)
                } else {
                    l.to_string()
                }
            })
            .collect::<Vec<_>>()
            .join("\n");
        let name = format!("over{i}.ass");
        o.files.push((name.clone(), text + "\n"));
        o.filters.push(format!("ass={name}"));
    }
    Ok(())
}
/// A small drawing of one text, white on nothing and centred on a frame twice the size, to see how much room it takes.
/// The same library lays it out as in an export, so fallback fonts and joined letters are right.
pub fn text_room(v: &Overlay, w: u32, h: u32) -> Res<String> {
    check_overlay(v)?;
    if !(16..=16384).contains(&w) || !(16..=16384).contains(&h) {
        return err("The size of the picture isn't valid.");
    }
    let clock = "00:00:00";
    let text = match (v.kind.as_str(), v.text.trim()) {
        ("time", "") => clock.to_string(),
        ("time", t) => format!("{t} {clock}"),
        _ => v.text.clone(),
    };
    let style = Style {
        color: "#ffffff".into(),
        outline_color: "#ffffff".into(),
        background_color: "#ffffff".into(),
        background_opacity: 100.0,
        ..v.style.clone()
    };
    let doc = SubDoc {
        format: "srt".into(),
        cues: vec![Cue {
            start: 0.0,
            end: 10.0,
            text,
            ..Default::default()
        }],
        ..Default::default()
    };
    Ok(subs::styled_ass(&doc, &style, w, h)
        .replacen(
            &format!("PlayResX: {w}\n"),
            &format!("PlayResX: {}\n", w * 2),
            1,
        )
        .replacen(
            &format!("PlayResY: {h}\n"),
            &format!("PlayResY: {}\n", h * 2),
            1,
        )
        .replacen(
            ",,0,0,0,,",
            &format!(",,0,0,0,,{{\\an{}\\q2\\pos({w},{h})}}", v.anchor),
            1,
        ))
}
/// One line for each second of a running clock, in the video's own time.
fn ticks(x: &Around, v: &Overlay) -> Res<Vec<(f64, f64, String)>> {
    let show = |t: f64| {
        let t = t.max(0.0) as u64;
        let c = format!("{:02}:{:02}:{:02}", t / 3600, t / 60 % 60, t % 60);
        if v.text.trim().is_empty() {
            c
        } else {
            format!("{} {c}", v.text.trim())
        }
    };
    if let Some(t) = x.still {
        return Ok(vec![(0.0, f64::MAX, show(t))]);
    }
    let whole = [(
        0.0,
        x.len.ok_or_else(|| {
            AppError::new("The length of this video is unknown, so a clock can't be drawn.")
        })?,
    )];
    let parts = if x.parts.is_empty() {
        &whole[..]
    } else {
        x.parts
    };
    let (mut at, mut out) = (0.0, vec![]);
    for (a, b) in parts {
        let (from, to) = (
            v.start.max(*a),
            if v.end > 0.0 { v.end.min(*b) } else { *b },
        );
        let mut t = from;
        while t < to - 0.001 {
            let next = (t.floor() + 1.0).min(to);
            out.push((t - a + at, next - a + at, show(t + 0.0005)));
            t = next;
        }
        at += b - a;
    }
    if out.len() > 90_000 {
        return err("A clock works for up to 25 hours.");
    }
    Ok(out)
}

/* Sound ------------------------------------------------------------------- */
#[derive(Default)]
pub struct SoundChain {
    pub filters: Vec<String>,
    /// Position of a measured loudness target among the filters: target, peak and range.
    pub loud: Option<(usize, f64, f64, f64)>,
    pub channels: u32,
    pub tail: f64,
    pub louder: bool,
    pub changes: Vec<String>,
    pub warnings: Vec<String>,
}
/// `len` is the length of the finished sound. Fades run at the ends of it.
pub fn audio(
    e: &Engine,
    steps: &[Step],
    channels: u32,
    rate: u32,
    len: Option<f64>,
) -> Res<SoundChain> {
    check(steps, "audio")?;
    let mut o = SoundChain {
        channels,
        ..Default::default()
    };
    let mut ends = vec![];
    let top = f64::from(rate) * 0.49;
    for s in steps.iter().filter(|s| s.on) {
        if let Some(name) = s.id.strip_prefix("ffmpeg:") {
            let (d, f) = caps::raw(e, name, &s.values)?;
            if d.io != "A->A" {
                return err(format!("{name} works with pictures, not sound."));
            }
            // Some filters answer in another layout, and the plan has to know what comes out.
            o.filters.push(format!(
                "{f},aformat=channel_layouts={}",
                layout(o.channels)
            ));
            o.changes.push(format!("Apply {name}"));
            o.louder = true;
            continue;
        }
        let d = def(&s.id, "audio").unwrap();
        for u in d.uses {
            if !e.filters.contains(*u) {
                return err(format!("The installed FFmpeg can't do this: {}.", d.name));
            }
        }
        let v = Vals::new(d, &s.values)?;
        let stereo = |o: &SoundChain| {
            if o.channels == 2 {
                Ok(())
            } else {
                err(format!(
                    "{} needs a stereo track. Add Channels before it to make one.",
                    d.name
                ))
            }
        };
        let mut said = d.name.to_string();
        let f = match d.id {
            "volume" => {
                o.louder |= v.n("db") > 0.0;
                said = format!("Change volume by {} dB", num(v.n("db")));
                format!("volume={}dB", num(v.n("db")))
            }
            "loudness" => {
                if o.loud.is_some() {
                    return err("Use Set loudness only once.");
                }
                o.loud = Some((o.filters.len(), v.n("lufs"), v.n("peak"), v.n("range")));
                o.changes.push(format!(
                    "Set loudness to {} LUFS, measured first",
                    num(v.n("lufs"))
                ));
                continue;
            }
            "even" => format!(
                "dynaudnorm=f=300:g=15:p=0.9:m={}",
                num(1.0 + 9.0 * v.f("amount"))
            ),
            "voicelevel" => format!("speechnorm=e={}:p={}", num(v.n("expand")), num(v.f("peak"))),
            "compress" => {
                o.louder |= v.n("makeup") > 0.0;
                format!(
                    "acompressor=threshold={}dB:ratio={}:attack={}:release={}:makeup={}dB",
                    num(v.n("threshold")),
                    num(v.n("ratio")),
                    num(v.n("attack")),
                    num(v.n("release")),
                    num(v.n("makeup"))
                )
            }
            "gate" => format!(
                "agate=threshold={}dB:ratio={}:attack={}:release={}",
                num(v.n("threshold")),
                num(v.n("ratio")),
                num(v.n("attack")),
                num(v.n("release"))
            ),
            "limit" => format!(
                "alimiter=limit={:.4}:level=0:latency=1",
                10f64.powf(v.n("ceiling") / 20.0)
            ),
            "band" => {
                o.louder |= v.n("db") > 0.0;
                said = format!("{} dB at {} Hz", num(v.n("db")), num(v.n("hz")));
                format!(
                    "equalizer=f={}:t=q:w={}:g={}",
                    num(v.n("hz").min(top)),
                    num(v.n("q")),
                    num(v.n("db"))
                )
            }
            "lowshelf" | "highshelf" => {
                o.louder |= v.n("db") > 0.0;
                format!(
                    "{}=g={}:f={}",
                    if d.id == "lowshelf" { "bass" } else { "treble" },
                    num(v.n("db")),
                    num(v.n("hz").min(top))
                )
            }
            "lowcut" => format!("highpass=f={}", num(v.n("hz"))),
            "highcut" => {
                if v.n("hz") >= top {
                    continue;
                }
                format!("lowpass=f={}", num(v.n("hz")))
            }
            "deess" => format!("deesser=i={}", num(v.f("amount"))),
            "exciter" => {
                o.louder = true;
                format!(
                    "aexciter=amount={}:freq={}",
                    num(v.n("amount")),
                    num(v.n("hz").min(top))
                )
            }
            "hiss" => format!("afftdn=nr={}:nf={}:tn=1", num(v.n("db")), num(v.n("floor"))),
            "clicks" => format!("adeclick=threshold={}", num(v.n("threshold"))),
            "clipping" => format!("adeclip=threshold={}", num(v.n("threshold"))),
            "channels" => {
                let (need, f, n) = match v.s("pick") {
                    "mono" => (1, "aformat=channel_layouts=mono", 1),
                    "stereo" => (1, "aformat=channel_layouts=stereo", 2),
                    "left" => (2, "pan=mono|c0=c0", 1),
                    "right" => (2, "pan=mono|c0=c1", 1),
                    "centre" => (3, "pan=mono|c0=c2", 1),
                    "swap" => (2, "pan=stereo|c0=c1|c1=c0", 2),
                    "side" => (2, "pan=mono|c0=0.5*c0-0.5*c1", 1),
                    _ => (
                        6,
                        "pan=stereo|c0=0.35*c0+0.5*c2+0.25*c4|c1=0.35*c1+0.5*c2+0.25*c5",
                        2,
                    ),
                };
                if o.channels < need {
                    return err(format!(
                        "Channels: this choice needs a track with at least {need} channels."
                    ));
                }
                o.channels = n;
                let p = v.p("pick");
                said = p
                    .options
                    .iter()
                    .find(|x| x.0 == v.s("pick"))
                    .map_or(said, |x| x.1.into());
                f.into()
            }
            "width" => {
                stereo(&o)?;
                format!("extrastereo=m={}:c=0", num(v.f("amount")))
            }
            "balance" => {
                stereo(&o)?;
                let b = v.f("side");
                format!(
                    "pan=stereo|c0={}*c0|c1={}*c1",
                    num(1.0 - b.max(0.0)),
                    num(1.0 + b.min(0.0))
                )
            }
            "invert" => {
                if o.channels == 1 {
                    "pan=mono|c0=-1*c0".into()
                } else {
                    stereo(&o)?;
                    let (l, r) = match v.s("which") {
                        "left" => (-1, 1),
                        "right" => (1, -1),
                        _ => (-1, -1),
                    };
                    format!("pan=stereo|c0={l}*c0|c1={r}*c1")
                }
            }
            "headphones" => {
                stereo(&o)?;
                format!("crossfeed=strength={}", num(v.f("amount")))
            }
            "echo" => {
                o.tail = o.tail.max(v.n("ms") / 1000.0);
                o.louder = true;
                format!("aecho=1:1:{}:{}", num(v.n("ms")), num(v.f("decay")))
            }
            "chorus" => format!(
                "chorus=0.7:0.9:{}:0.4:0.25:{}",
                num(v.n("ms")),
                num(v.n("depth"))
            ),
            "flanger" => format!(
                "flanger=depth={}:speed={}",
                num(v.n("depth")),
                num(v.n("speed"))
            ),
            "phaser" => format!(
                "aphaser=in_gain=0.7:decay={}:speed={}",
                num(v.f("decay")),
                num(v.n("speed"))
            ),
            "tremolo" => format!("tremolo=f={}:d={}", num(v.n("speed")), num(v.f("depth"))),
            "vibrato" => format!("vibrato=f={}:d={}", num(v.n("speed")), num(v.f("depth"))),
            "soundin" => {
                ends.push(format!("afade=t=in:d={}", num(v.n("seconds"))));
                o.changes
                    .push(format!("Fade the sound in over {} s", num(v.n("seconds"))));
                continue;
            }
            "soundout" => {
                let l = len.ok_or_else(|| {
                    AppError::new("The length of this file is unknown, so it can't fade out.")
                })?;
                ends.push(format!(
                    "afade=t=out:st={:.3}:d={}",
                    (l - v.n("seconds")).max(0.0),
                    num(v.n("seconds"))
                ));
                o.changes
                    .push(format!("Fade the sound out over {} s", num(v.n("seconds"))));
                continue;
            }
            _ => unreachable!("{}", d.id),
        };
        if d.id == "hiss" {
            o.warnings.push("Noise reduction works on steady sounds such as hum and hiss. It can't separate a voice from music or other voices.".into());
        }
        o.filters.push(f);
        o.changes.push(said);
    }
    o.filters.extend(ends);
    Ok(o)
}
fn layout(n: u32) -> &'static str {
    match n {
        1 => "mono",
        2 => "stereo",
        3 => "2.1",
        4 => "4.0",
        5 => "5.0",
        6 => "5.1",
        7 => "6.1",
        _ => "7.1",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn table_is_sound() {
        let mut seen = BTreeSet::new();
        for d in DEFS {
            assert!(seen.insert((d.kind, d.id)), "{} twice", d.id);
            assert!(
                !d.uses.is_empty() && !d.group.is_empty() && d.help.ends_with('.'),
                "{}",
                d.id
            );
            for p in d.params.iter().filter(|p| p.kind == "number") {
                assert!(
                    p.min < p.max && p.step > 0.0 && (p.min..=p.max).contains(&p.value),
                    "{} {}",
                    d.id,
                    p.id
                );
            }
        }
    }
    #[test]
    fn refuses_what_is_not_in_the_table() {
        let one = |id: &str, k: &str, v: Value| {
            check(
                &[Step {
                    id: id.into(),
                    values: BTreeMap::from([(k.to_string(), v)]),
                    ..Default::default()
                }],
                "video",
            )
        };
        assert!(one("light", "contrast", 20.into()).is_ok());
        assert!(one("light", "contrast", 2000.into()).is_err());
        assert!(one("light", "contrast", "1,movie=x".into()).is_err());
        assert!(one("light", "nothing", 1.into()).is_err());
        assert!(one("border", "color", "red;movie".into()).is_err());
        assert!(one("ffmpeg:eq=1,movie", "a", 1.into()).is_err());
        assert!(one("volume", "db", 1.into()).is_err());
    }
}
