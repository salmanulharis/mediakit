//! Sound editing, joining and mixing. Effects run in floating point and end in one encode,
//! so nothing clips or loses quality on the way.
use super::{filters, plan::*, video::*, Engine, LOCAL_ONLY};
use crate::domain::*;
use std::sync::Arc;

pub const BANDS: [f64; 10] = [
    31.0, 62.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];
/// Reversing holds the sound in memory, so its length is limited.
const REVERSE: f64 = 1200.0;
const EXACT: f64 = 1800.0;

fn sound(m: &MediaInfo, track: u32) -> Res<&StreamInfo> {
    m.of(Kind::Audio)
        .find(|s| s.index == track)
        .ok_or_else(|| AppError::new("Choose an audio track."))
}
/// Length on the file's own clock, including the gap before a late track.
pub fn span(m: &MediaInfo, s: &StreamInfo) -> Option<f64> {
    if m.has(Kind::Video) {
        m.duration
    } else {
        s.duration.map(|d| d + s.start).or(m.duration)
    }
}
fn need(e: &Engine, filter: &str, what: &str) -> Res<()> {
    if e.filters.contains(filter) {
        Ok(())
    } else {
        err(format!("The installed FFmpeg can't do this: {what}."))
    }
}
fn db(x: f64) -> String {
    format!("{}{} dB", if x > 0.0 { "+" } else { "" }, num(x))
}

/// Settings that keep the kind of compression the source already has.
pub fn same(e: &Engine, s: &StreamInfo) -> AudioOpts {
    let has = |f: &str| e.formats.iter().any(|x| x == f);
    let f = match s.codec.as_str() {
        "aac" => "m4a",
        "mp3" => "mp3",
        "opus" => "opus",
        "vorbis" => "ogg",
        "flac" => "flac",
        "alac" => "alac",
        c if c.starts_with("pcm_") => "wav",
        c if lossless(c) => "flac",
        _ => "m4a",
    };
    let want = s.kbps.unwrap_or(192.0).max(96.0);
    let kbps = [96, 128, 160, 192, 256, 320]
        .into_iter()
        .find(|k| f64::from(*k) >= want - 4.0)
        .unwrap_or(320);
    AudioOpts {
        format: if has(f) { f } else { "wav" }.into(),
        kbps,
        rate: 0,
        channels: 0,
        depth: 0,
    }
}

/* Effects ----------------------------------------------------------------- */
#[derive(Default)]
struct Shape {
    filters: Vec<String>,
    channels: u32,
    changes: Vec<String>,
    warnings: Vec<String>,
    /// Seconds an echo adds.
    tail: f64,
    /// The level may rise above full scale.
    louder: bool,
}
fn flat(fx: &Fx) -> bool {
    fx.eq.iter().all(|g| g.abs() < 0.05)
        && fx.preamp.abs() < 0.05
        && fx.bass.abs() < 0.05
        && fx.treble.abs() < 0.05
}
pub fn idle(fx: &Fx) -> bool {
    flat(fx)
        && fx.gain.abs() < 0.01
        && !["peak", "loudness"].contains(&fx.normalize.as_str())
        && [
            fx.highpass,
            fx.lowpass,
            fx.denoise,
            fx.deess,
            fx.even,
            fx.fade_in,
            fx.fade_out,
            fx.echo,
        ]
        .iter()
        .all(|x| *x <= 0.0)
        && !fx.compress
        && fx.limit >= 0.0
        && !fx.reverse
        && fx.balance.abs() < 0.005
        && fx.layout.is_empty()
        && (fx.speed - 1.0).abs() < 1e-6
        && fx.pitch.abs() < 0.005
        && !fx.chain.iter().any(|s| s.on)
}
fn shape(e: &Engine, s: &StreamInfo, fx: &Fx, len: Option<f64>) -> Res<Shape> {
    let rate = s.sample_rate.unwrap_or(48000);
    let mut o = Shape {
        channels: s.channels.unwrap_or(2),
        ..Default::default()
    };
    if idle(fx) {
        return Ok(o);
    }
    let all = [
        fx.gain,
        fx.peak,
        fx.lufs,
        fx.range,
        fx.preamp,
        fx.bass,
        fx.treble,
        fx.highpass,
        fx.lowpass,
        fx.denoise,
        fx.deess,
        fx.even,
        fx.threshold,
        fx.ratio,
        fx.attack,
        fx.release,
        fx.makeup,
        fx.limit,
        fx.fade_in,
        fx.fade_out,
        fx.echo,
        fx.decay,
        fx.balance,
        fx.speed,
        fx.pitch,
    ];
    if all.iter().chain(&fx.eq).any(|x| !x.is_finite()) {
        return err("One of the values isn't a number.");
    }
    if !(0.25..=4.0).contains(&fx.speed) {
        return err("Enter a speed between 0.25 and 4.");
    }
    let f = &mut o.filters;
    f.push(format!("aformat=sample_fmts=fltp:sample_rates={rate}"));
    if fx.reverse {
        need(e, "areverse", "play backwards")?;
        if len.is_none_or(|l| l > REVERSE) {
            return err(
                "Playing backwards works for up to 20 minutes. Choose a shorter part first.",
            );
        }
        f.push("areverse".into());
        o.changes.push("Play backwards".into());
    }
    let (left, right) = (o.channels > 1, o.channels == 2);
    let (filter, ch, text) = match fx.layout.as_str() {
        "mono" if left => ("aformat=channel_layouts=mono", 1, "Mix to mono"),
        "stereo" if !right => (
            "aformat=channel_layouts=stereo",
            2,
            if left {
                "Mix to stereo"
            } else {
                "Make stereo from mono"
            },
        ),
        "left" if left => ("pan=mono|c0=c0", 1, "Use only the left channel"),
        "right" if left => ("pan=mono|c0=c1", 1, "Use only the right channel"),
        "swap" if right => ("pan=stereo|c0=c1|c1=c0", 2, "Swap left and right"),
        "swap" => return err("Swapping sides needs a stereo track."),
        _ => ("", o.channels, ""),
    };
    if !filter.is_empty() {
        f.push(filter.into());
        o.channels = ch;
        o.changes.push(text.into());
    }
    if fx.denoise > 0.0 {
        need(e, "afftdn", "noise reduction")?;
        f.push(format!(
            "afftdn=nr={}:nf=-40:tn=1",
            num(fx.denoise.clamp(1.0, 40.0))
        ));
        o.changes.push(format!(
            "Reduce steady noise by up to {} dB",
            num(fx.denoise)
        ));
        o.warnings.push("Noise reduction works on steady sounds such as hum and hiss. It can't separate a voice from music or other voices.".into());
    }
    let top = f64::from(rate) * 0.49;
    if fx.highpass > 0.0 {
        need(e, "highpass", "low cut")?;
        f.push(format!("highpass=f={}", num(fx.highpass.clamp(10.0, top))));
        o.changes.push(format!("Cut below {} Hz", num(fx.highpass)));
    }
    if fx.lowpass > 0.0 && fx.lowpass < top {
        need(e, "lowpass", "high cut")?;
        f.push(format!("lowpass=f={}", num(fx.lowpass.max(50.0))));
        o.changes.push(format!("Cut above {} Hz", num(fx.lowpass)));
    }
    if fx.deess > 0.0 {
        need(e, "deesser", "softer S sounds")?;
        f.push(format!("deesser=i={}", num(fx.deess.clamp(0.0, 1.0))));
        o.changes.push("Soften sharp S sounds".into());
    }
    if !flat(fx) {
        need(e, "equalizer", "equalizer")?;
        if fx.preamp.abs() >= 0.05 {
            f.push(format!("volume={}dB", num(fx.preamp.clamp(-24.0, 24.0))));
        }
        for (hz, g) in BANDS
            .iter()
            .zip(&fx.eq)
            .filter(|(hz, g)| g.abs() >= 0.05 && **hz < top)
        {
            f.push(format!(
                "equalizer=f={}:t=o:w=1:g={}",
                num(*hz),
                num(g.clamp(-24.0, 24.0))
            ));
        }
        for (name, g) in [("bass", fx.bass), ("treble", fx.treble)] {
            if g.abs() >= 0.05 {
                f.push(format!("{name}=g={}", num(g.clamp(-24.0, 24.0))));
            }
        }
        o.changes.push("Adjust the tone with the equalizer".into());
        o.louder |=
            fx.preamp > 0.0 || fx.bass > 0.0 || fx.treble > 0.0 || fx.eq.iter().any(|g| *g > 0.0);
    }
    if fx.compress {
        need(e, "acompressor", "compressor")?;
        f.push(format!(
            "acompressor=threshold={}dB:ratio={}:attack={}:release={}:makeup={}dB",
            num(fx.threshold.clamp(-60.0, 0.0)),
            num(fx.ratio.clamp(1.0, 20.0)),
            num(fx.attack.clamp(0.01, 2000.0)),
            num(fx.release.clamp(0.01, 9000.0)),
            num(fx.makeup.clamp(0.0, 24.0)),
        ));
        o.changes.push(format!(
            "Compress above {} dB, {}:1",
            num(fx.threshold),
            num(fx.ratio)
        ));
        o.louder |= fx.makeup > 0.0;
    }
    if fx.even > 0.0 {
        need(e, "dynaudnorm", "even volume")?;
        let k = fx.even.clamp(0.0, 1.0);
        f.push(format!(
            "dynaudnorm=f=300:g=15:p=0.9:m={}",
            num(1.0 + 9.0 * k)
        ));
        o.changes.push("Even out quiet and loud passages".into());
    }
    if fx.chain.iter().any(|s| s.on) {
        let c = filters::audio(e, &fx.chain, o.channels, rate, len)?;
        if c.loud.is_some() {
            return err("Set the loudness on the Volume page here, not in the filter chain.");
        }
        f.extend(c.filters);
        o.channels = c.channels;
        o.changes.extend(c.changes);
        o.warnings.extend(c.warnings);
        o.tail = c.tail;
        o.louder |= c.louder;
    }
    let sped = (fx.speed - 1.0).abs() > 1e-6;
    if fx.linked {
        if sped {
            f.push(format!(
                "asetrate={:.0},aresample={rate}",
                f64::from(rate) * fx.speed
            ));
            o.changes
                .push(format!("Play at {}× speed, pitch follows", num(fx.speed)));
        }
    } else {
        if fx.pitch.abs() >= 0.005 {
            if !(-24.0..=24.0).contains(&fx.pitch) {
                return err("Enter a pitch change of up to 24 semitones.");
            }
            let p = 2f64.powf(fx.pitch / 12.0);
            if e.filters.contains("rubberband") {
                f.push(format!("rubberband=pitch={p:.6}"));
            } else {
                f.push(format!(
                    "asetrate={:.0},aresample={rate}",
                    f64::from(rate) * p
                ));
                f.extend(tempo(1.0 / p));
            }
            o.changes.push(format!(
                "Change pitch by {}{} semitones",
                if fx.pitch > 0.0 { "+" } else { "" },
                num(fx.pitch)
            ));
        }
        if sped {
            f.extend(tempo(fx.speed));
            o.changes
                .push(format!("Play at {}× speed, same pitch", num(fx.speed)));
        }
    }
    if fx.echo > 0.0 {
        need(e, "aecho", "echo")?;
        let d = fx.echo.clamp(10.0, 5000.0);
        f.push(format!(
            "aecho=1:1:{}:{}",
            num(d),
            num(fx.decay.clamp(0.05, 0.95))
        ));
        o.tail = o.tail.max(d / 1000.0);
        o.changes.push("Add echo".into());
        o.louder = true;
    }
    if fx.gain.abs() >= 0.01 {
        f.push(format!("volume={}dB", num(fx.gain.clamp(-60.0, 60.0))));
        o.changes.push(format!("Change volume by {}", db(fx.gain)));
        o.louder |= fx.gain > 0.0;
    }
    if fx.balance.abs() >= 0.005 {
        if o.channels != 2 {
            return err("Balance needs a stereo track. Choose Stereo under Channels first.");
        }
        let b = fx.balance.clamp(-1.0, 1.0);
        f.push(format!(
            "pan=stereo|c0={}*c0|c1={}*c1",
            num(1.0 - b.max(0.0)),
            num(1.0 + b.min(0.0))
        ));
        o.changes.push(format!(
            "Move the balance {}% {}",
            num(b.abs() * 100.0),
            if b < 0.0 { "left" } else { "right" }
        ));
    }
    Ok(o)
}
/// Holds true peaks under a ceiling. Working at four times the rate catches peaks between samples.
fn limiter(e: &Engine, ceiling: f64, rate: u32) -> Res<String> {
    need(e, "alimiter", "peak limiter")?;
    let l = 10f64.powf(ceiling.clamp(-24.0, 0.0) / 20.0);
    Ok(format!(
        "aresample={},alimiter=limit={l:.4}:level=0:latency=1:attack=5:release=50,aresample={rate}",
        rate.min(48000) * 4
    ))
}
/// The stage that measures, and the one that sets the final level. Names in <> are filled in after measuring.
fn level(
    e: &Engine,
    fx: &Fx,
    rate: u32,
    louder: bool,
) -> Res<(Option<String>, Vec<String>, Vec<String>)> {
    const PROBE: &str = "loudnorm=print_format=json:stats_file=loud.json";
    let (mut last, mut said) = (vec![], vec![]);
    let mut probe = None;
    let ceiling = fx.peak.clamp(-9.0, 0.0);
    match fx.normalize.as_str() {
        "peak" => {
            need(e, "loudnorm", "normalizing")?;
            probe = Some(PROBE.into());
            last.push(format!("volume=<peak:{}>dB", num(ceiling)));
            said.push(format!(
                "Raise or lower the loudest peak to {} dB",
                num(ceiling)
            ));
        }
        "loudness" => {
            need(e, "loudnorm", "normalizing")?;
            probe = Some(PROBE.into());
            let (i, r) = (fx.lufs.clamp(-70.0, -5.0), fx.range.clamp(1.0, 50.0));
            last.push(format!("loudnorm=I={}:TP={}:LRA={}:measured_I=<input_i>:measured_TP=<input_tp>:measured_LRA=<input_lra>:measured_thresh=<input_thresh>:offset=<target_offset>:linear=true:print_format=json:stats_file=out.json", num(i), num(ceiling), num(r)));
            last.push(format!("aresample={rate}"));
            said.push(format!(
                "Set loudness to {} LUFS with peaks under {} dB, measured first",
                num(i),
                num(ceiling)
            ));
        }
        _ => {}
    }
    if fx.limit < 0.0 {
        last.push(limiter(e, fx.limit, rate)?);
        said.push(format!("Hold peaks under {} dB", num(fx.limit)));
    } else if fx.protect && louder && fx.normalize != "loudness" && fx.normalize != "peak" {
        last.push(limiter(e, -1.0, rate)?);
        said.push("Hold back peaks that would clip".into());
    }
    Ok((probe, last, said))
}
/// Numbers from a measurement, ready to use as filter values.
#[derive(Clone, Debug)]
pub struct Raw(pub std::collections::BTreeMap<String, String>);
impl Raw {
    pub fn parse(text: &str) -> Option<Self> {
        let v: serde_json::Value = serde_json::from_str(text).ok()?;
        Some(Self(
            v.as_object()?
                .iter()
                .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string())))
                .collect(),
        ))
    }
    /// Reads the summary of the `ebur128` meter.
    pub fn meter(log: &str) -> Option<Self> {
        let t = &log[log.rfind("Summary:")?..];
        let after = |head: &str, key: &str| -> Option<String> {
            let t = &t[t.find(head)?..];
            let t = &t[t.find(key)? + key.len()..];
            t.split_whitespace().next().map(String::from)
        };
        Some(Self(
            [
                ("input_i", after("Integrated loudness", "I:")?),
                ("input_thresh", after("Integrated loudness", "Threshold:")?),
                ("input_lra", after("Loudness range", "LRA:")?),
                ("input_tp", after("True peak", "Peak:")?),
                ("target_offset", "0".into()),
            ]
            .into_iter()
            .map(|(k, v)| (k.to_string(), v))
            .collect(),
        ))
    }
    fn get(&self, k: &str) -> f64 {
        self.0
            .get(k)
            .and_then(|v| v.parse().ok())
            .unwrap_or(f64::NEG_INFINITY)
    }
    pub fn silent(&self) -> bool {
        !self.get("input_i").is_finite() || !self.get("input_tp").is_finite()
    }
    pub fn side(&self, side: &str) -> Loudness {
        let g = |k: &str| {
            let x = self.get(&format!("{side}_{k}"));
            if x.is_finite() {
                x
            } else {
                -99.0
            }
        };
        Loudness {
            lufs: g("i"),
            peak: g("tp"),
            range: g("lra").max(0.0),
        }
    }
    pub fn dynamic(&self) -> bool {
        self.0
            .get("normalization_type")
            .is_some_and(|t| t == "dynamic")
    }
    /// Values that leave silence silent.
    pub fn quiet(&mut self) {
        for (k, v) in [
            ("input_i", "-70"),
            ("input_tp", "-90"),
            ("input_lra", "0"),
            ("input_thresh", "-80"),
            ("target_offset", "0"),
        ] {
            self.0.insert(k.into(), v.into());
        }
    }
    /// Fills in the numbers of the n-th sound track.
    pub fn fill_for(&self, n: usize, a: &str) -> String {
        if n == 0 {
            return self.fill(a);
        }
        let mut a = a.to_string();
        if a.contains(&format!("<{n}|")) {
            for (k, v) in &self.0 {
                a = a.replace(&format!("<{n}|{k}>"), v);
            }
        }
        a
    }
    pub fn fill(&self, a: &str) -> String {
        let mut a = a.to_string();
        for (k, v) in &self.0 {
            a = a.replace(&format!("<{k}>"), v);
        }
        while let Some(i) = a.find("<peak:") {
            let Some(n) = a[i..].find('>') else { break };
            let goal: f64 = a[i + 6..i + n].parse().unwrap_or(0.0);
            let by = (goal - self.get("input_tp")).clamp(-60.0, 60.0);
            a = format!("{}{by:.3}{}", &a[..i], &a[i + n + 1..]);
        }
        a
    }
}

/* Parts ------------------------------------------------------------------- */
fn clean(list: &[Segment], total: f64) -> Res<Vec<(f64, f64)>> {
    if list.len() > 5000 {
        return err("That's more than 5,000 parts. Use a longer minimum silence.");
    }
    let mut v = vec![];
    for (i, s) in list.iter().enumerate() {
        let (a, b) = (s.start.max(0.0), s.end.min(total));
        if !a.is_finite() || !b.is_finite() || b - a < 0.005 {
            return err(format!(
                "Part {} is empty. Its end must be after its start.",
                i + 1
            ));
        }
        v.push((a, b));
    }
    if v.len() == 1 && v[0].0 < 0.001 && v[0].1 > total - 0.001 {
        v.clear();
    }
    Ok(v)
}
/// An expression that is 1 inside the parts. A search tree keeps thousands of parts fast.
fn inside(parts: &[(f64, f64)]) -> String {
    match parts {
        [] => "0".into(),
        [(a, b)] => format!("gte(t,{a:.4})*lt(t,{b:.4})"),
        _ => {
            let (l, r) = parts.split_at(parts.len() / 2);
            format!("if(lt(t,{:.4}),{},{})", r[0].0, inside(l), inside(r))
        }
    }
}
/// Long filters go to a file, because Windows limits the length of a command.
fn filter(
    e: &Engine,
    option: &str,
    text: String,
    file: &str,
    files: &mut Vec<(String, String)>,
) -> Vec<String> {
    if text.len() < 6000 {
        return vec![format!("-{option}"), text];
    }
    files.push((file.into(), text));
    let old = e
        .version
        .trim_start_matches(['n', 'v'])
        .split(['.', '-'])
        .next()
        .and_then(|v| v.parse::<u32>().ok())
        .is_some_and(|v| (1..7).contains(&v));
    if old {
        let o = option
            .replace("filter:a", "filter_script:a")
            .replace("filter_complex", "filter_complex_script");
        vec![format!("-{o}"), file.into()]
    } else {
        vec![format!("-/{option}"), file.into()]
    }
}
fn fades(fx: &Fx, len: Option<f64>, said: &mut Vec<String>) -> Res<Vec<String>> {
    let mut v = vec![];
    if fx.fade_in > 0.0 {
        v.push(format!("afade=t=in:d={}", num(fx.fade_in)));
        said.push(format!("Fade in over {} s", num(fx.fade_in)));
    }
    if fx.fade_out > 0.0 {
        let l = len.ok_or_else(|| {
            AppError::new("The length of this file is unknown, so it can't fade out.")
        })?;
        v.push(format!(
            "afade=t=out:st={:.3}:d={}",
            (l - fx.fade_out).max(0.0),
            num(fx.fade_out)
        ));
        said.push(format!("Fade out over {} s", num(fx.fade_out)));
    }
    Ok(v)
}
fn loss(s: &StreamInfo, x: &Encoded, copyless: bool) -> Quality {
    let small = !lossless(&x.codec);
    match (lossless(&s.codec), small) {
        (_, true) => Quality {
            tone: "loss",
            title: "Encoded once".into(),
            text: format!(
                "Every edit is applied together, then the sound is saved as {} in one step.{}",
                x.label,
                if lossless(&s.codec) {
                    " Choose WAV or FLAC to avoid compression."
                } else {
                    " The source was already compressed, so a little more detail is lost."
                }
            ),
        },
        (true, false) => Quality {
            tone: "same",
            title: if copyless {
                "No quality loss"
            } else {
                "Only your edits change the sound"
            }
            .into(),
            text: "The result isn't compressed with loss.".into(),
        },
        _ => Quality {
            tone: "info",
            title: "No further quality loss".into(),
            text: format!(
                "The result keeps everything the {} source has. The file is larger.",
                codec_name(&s.codec)
            ),
        },
    }
}

pub fn aligned(e: &Engine, m: &MediaInfo, track: u32, audio: &AudioOpts) -> Res<Built> {
    let mut b = edit(
        e,
        m,
        &Operation::Audio {
            track,
            segments: vec![],
            mute: false,
            timeline: true,
            fx: Fx::default(),
            audio: audio.clone(),
            into: false,
            part: None,
        },
    )?;
    b.suffix = None;
    Ok(b)
}

pub fn edit(e: &Engine, m: &MediaInfo, op: &Operation) -> Res<Built> {
    let Operation::Audio {
        track,
        segments,
        mute,
        timeline,
        fx,
        audio,
        into,
        part,
    } = op
    else {
        unreachable!()
    };
    let s = sound(m, *track)?;
    let total = span(m, s);
    let known = total.unwrap_or(f64::MAX);
    let mut parts = clean(segments, known)?;
    if let Some(n) = part {
        parts = vec![*parts
            .get(*n as usize)
            .ok_or_else(|| AppError::new("Choose a part."))?];
    }
    let is_video = m.has(Kind::Video);
    let into = *into && is_video;
    let rate = s.sample_rate.unwrap_or(48000);
    let (mut changes, mut warnings, mut blocked) = (vec![], vec![], None);
    let masked = *mute && !parts.is_empty();
    let kept: f64 = parts.iter().map(|p| p.1 - p.0).sum();
    match parts.as_slice() {
        [] => {}
        _ if masked => changes.push(format!(
            "Silence {} outside the kept parts, same length",
            clock((known - kept).max(0.0))
        )),
        [p] => changes.push(format!(
            "Keep {} to {} ({} long)",
            clock(p.0),
            clock(p.1),
            clock(p.1 - p.0)
        )),
        _ => changes.push(format!(
            "Keep {} parts and join them ({} long)",
            parts.len(),
            clock(kept)
        )),
    }
    if into && ((!parts.is_empty() && !masked) || (fx.speed - 1.0).abs() > 1e-6) {
        blocked = Some("This changes the length of the sound, so it would no longer match the picture. Silence the removed parts instead, or save the sound as its own file.".to_string());
    } else if is_video && !into && !parts.is_empty() && !masked {
        warnings.push("Removing parts changes the timing, so this sound won't line up with the video any more. Keep the length to stay in sync.".into());
    }

    /* A copy, when nothing needs decoding */
    let copy = audio.format.starts_with("original");
    let late = s.start > 0.02;
    if copy
        && idle(fx)
        && !masked
        && !into
        && parts.len() <= 1
        && !lossless(&s.codec)
        && !(late && *timeline)
    {
        let ext = if audio.format == "original-mka" {
            "mka".to_string()
        } else {
            s.native_ext.clone().unwrap_or("mka".into())
        };
        let mut b = Builder::new(m);
        let len = parts
            .first()
            .map_or(s.duration.or(m.duration), |p| Some(p.1 - p.0));
        if let Some(p) = parts.first() {
            b.inputs.clear();
            b.input(
                &[
                    "-ss".into(),
                    format!("{:.6}", p.0),
                    "-t".into(),
                    format!("{:.6}", p.1 - p.0),
                ],
                &m.path,
            );
            warnings.push("Copying cuts between packets, so the ends can be off by a few hundredths of a second. Choose another format for an exact cut.".into());
        }
        b.copy(0, s);
        others(&mut b, m, s, lane(m, s, Outcome::Copy), false);
        if parts.is_empty() {
            blocked = Some(
                "Nothing would change yet. Choose a part, an effect or another format.".into(),
            );
        }
        changes.push("Copy the sound without re-encoding".into());
        let (args, streams, lanes, copy) = b.finish(
            &ext,
            strs(&["-map_metadata", "0", "-map_chapters", "-1"]),
            None,
        );
        return Ok(Built {
            args,
            expect: Expect {
                streams,
                duration: len,
                strict: false,
                gap: Some(1.0),
                ..Default::default()
            },
            lanes,
            quality: original("The sound is copied exactly as it is, without re-encoding."),
            size: size_of(s, len.unwrap_or(0.0)),
            ext,
            duration: len,
            total: len,
            blocked,
            copy,
            changes,
            warnings,
            track_label: part.map(|n| format!("part {}", n + 1)),
            suffix: Some(" - edited".into()),
            ..Default::default()
        });
    }

    /* Filters */
    let mut pre: Vec<String> = vec![];
    if late || is_video {
        pre.push("aresample=async=1:first_pts=0".into());
    }
    if parts.is_empty() && late && !*timeline && !into {
        parts = vec![(s.start, known)];
    }
    let ordered = parts.windows(2).all(|w| w[0].1 <= w[1].0 + 1e-6);
    let mut b = Builder::new(m);
    let mut joined = false;
    let small = (rate / 1000).max(8);
    if masked {
        let mut p = parts.clone();
        p.sort_by(|a, b| a.0.total_cmp(&b.0));
        pre.push(format!(
            "asetnsamples=n={small},volume=0:enable='not({})'",
            inside(&p)
        ));
    } else if let [p] = parts.as_slice() {
        if p.1 < EXACT || total.is_none() {
            let end = if p.1 < 1e12 {
                format!(":end={:.6}", p.1)
            } else {
                String::new()
            };
            pre.push(format!("atrim=start={:.6}{end},asetpts=PTS-STARTPTS", p.0));
        } else {
            b.inputs.clear();
            b.input(
                &[
                    "-ss".into(),
                    format!("{:.6}", p.0),
                    "-t".into(),
                    format!("{:.6}", p.1 - p.0),
                ],
                &m.path,
            );
        }
    } else if parts.len() > 1 && ordered {
        pre.push(format!(
            "asetnsamples=n={small},aselect='{}',asetpts=N/SR/TB",
            inside(&parts)
        ));
    } else if parts.len() > 1 {
        if parts.len() > 60 {
            return err(
                "Parts in a new order are limited to 60. Put them back in order, or use fewer.",
            );
        }
        joined = true;
        b.inputs.clear();
        for p in &parts {
            b.input(
                &[
                    "-ss".into(),
                    format!("{:.6}", p.0),
                    "-t".into(),
                    format!("{:.6}", p.1 - p.0),
                ],
                &m.path,
            );
        }
    }
    let len = if parts.is_empty() || masked {
        total
    } else if parts[0].1 > 1e12 {
        None
    } else {
        Some(parts.iter().map(|p| p.1 - p.0).sum())
    };
    let sh = shape(e, s, fx, len)?;
    changes.extend(sh.changes.iter().cloned());
    warnings.extend(sh.warnings.iter().cloned());
    let out = len.map(|l| l / fx.speed + if into { 0.0 } else { sh.tail });
    let (probe, mut last, said) = level(e, fx, rate, sh.louder)?;
    changes.extend(said);
    last.extend(fades(fx, out, &mut changes)?);
    if let (true, Some(t)) = (
        into || (*timeline && is_video && parts.is_empty() && (fx.speed - 1.0).abs() < 1e-6),
        total,
    ) {
        last.push(format!("apad=whole_dur={t:.6},atrim=end={t:.6}"));
    }
    if *timeline && late && !into && parts.is_empty() {
        changes.push(format!(
            "Start with {} of silence, so the sound lines up with the video",
            clock(s.start)
        ));
    }

    /* Format */
    let mut shaped = s.clone();
    shaped.channels = Some(sh.channels);
    if sh.channels != s.channels.unwrap_or(2) {
        shaped.channel_layout = None;
    }
    let (id, target_ext, c) = target(m);
    let mut opts = if copy { same(e, s) } else { audio.clone() };
    if into {
        let codec = |f: &str| {
            match f {
                "m4a" => "aac",
                "ogg" => "vorbis",
                "wav" => "pcm_s16le",
                x => x,
            }
            .to_string()
        };
        if id != "mkv" && !c.audio.contains(&codec(&opts.format).as_str()) {
            opts.format = c.audio_format.into();
            opts.kbps = opts.kbps.max(192);
        }
        b.mkv = id == "mkv";
    }
    let mut files = vec![];
    let mut before = vec![];
    let body: Vec<String> = pre.iter().chain(&sh.filters).cloned().collect();
    let head = |b: &Builder| -> String {
        // Parts in a new order are read separately, then joined.
        let n = parts.len();
        let mut g: String = (0..n)
            .map(|i| format!("[{i}:{}]aresample=async=1:first_pts=0[p{i}];", s.index))
            .collect();
        debug_assert!(b.inputs.len() >= n);
        g += &(0..n).map(|i| format!("[p{i}]")).collect::<String>();
        g + &format!("concat=n={n}:v=0:a=1[j];[j]")
    };
    let mut run = |b: &Builder, end: Vec<String>, name: &str, at: usize| {
        let mut f = body.clone();
        f.extend(end);
        let f = if f.is_empty() {
            "anull".into()
        } else {
            f.join(",")
        };
        if joined {
            filter(
                e,
                "filter_complex",
                format!("{}{f}[o]", head(b)),
                name,
                &mut files,
            )
        } else {
            filter(e, &format!("filter:a:{at}"), f, name, &mut files)
        }
    };
    let from = if joined {
        "[o]".to_string()
    } else {
        format!("0:{}", s.index)
    };
    if let Some(p) = probe {
        let mut a = b.inputs.clone();
        a.extend(run(&b, vec![p], "measure.txt", 0));
        a.extend(["-map".into(), from.clone()]);
        a.extend(strs(&["-f", "null", NULL]));
        before.push(Pass {
            args: a,
            weight: 0.7,
        });
    }
    let mut encoded = None;
    let mut slot = 0;
    let mut size = 0.0;
    let mut place = |b: &mut Builder, encoded: &mut Option<Encoded>| -> Res<Lane> {
        let n = b.count[1];
        let x = encode(e, &shaped, &opts, n)?;
        b.converts = true;
        b.codecs.extend(x.args.iter().cloned());
        slot = b.map_from(from.clone(), s, &x.codec, Some(x.channels), x.rate);
        last.extend(x.filter.clone());
        let l = noted(lane(m, s, Outcome::Convert), x.label.clone());
        *encoded = Some(x);
        Ok(l)
    };
    let (ext, end);
    if into {
        for x in &m.streams {
            if x.index == s.index {
                let l = place(&mut b, &mut encoded)?;
                b.lanes.push(l);
            } else {
                if x.is(Kind::Audio) && fit(&id, &c, x) != Fit::Copy {
                    blocked = Some(no_room(&c, x) + ".");
                }
                carry(&mut b, m, &id, &c, x);
            }
        }
        ext = target_ext;
        size += (m.size as f64 - size_of(s, known)).max(0.0);
        let mut t = strs(&["-map_metadata", "0", "-map_chapters", "0"]);
        t.extend(faststart(&ext));
        end = t;
        changes.push("Copy the video without re-encoding".into());
    } else {
        let l = place(&mut b, &mut encoded)?;
        let x = encoded.as_ref().unwrap();
        ext = x.ext.to_string();
        let changed = !parts.is_empty() || (fx.speed - 1.0).abs() > 1e-6;
        others(&mut b, m, s, l, ["mp3", "m4a", "flac"].contains(&x.ext));
        let mut t = strs(&[
            "-map_metadata",
            "0",
            "-map_chapters",
            if changed { "-1" } else { "0" },
        ]);
        if ext == "mp3" {
            t.extend(strs(&["-id3v2_version", "3"]));
        }
        if joined {
            t.extend(language(s, 0));
        }
        end = t;
    }
    let x = encoded.unwrap();
    changes.push(format!("Save the sound as {}", x.label));
    let mut tail = run(&b, last.clone(), "sound.txt", slot);
    tail.extend(clean_stats(
        m,
        b.expect
            .iter()
            .position(|x| x.kind == Kind::Audio)
            .unwrap_or(0),
    ));
    tail.extend(end);
    size += bytes(x.kbps, out.unwrap_or(0.0));
    let plain = idle(fx);
    let quality = if into {
        Quality {
            tone: "info",
            title: "Video stays original".into(),
            text: format!(
                "The picture is copied. Only this sound track is encoded, as {}.",
                x.label
            ),
        }
    } else {
        loss(s, &x, plain)
    };
    let (args, streams, lanes, copy) = b.finish(&ext, tail, None);
    Ok(Built {
        args,
        expect: Expect {
            streams,
            duration: if into { m.duration } else { out },
            strict: total.is_some(),
            gap: Some(0.35 + sh.tail),
            ..Default::default()
        },
        lanes,
        quality,
        ext,
        size,
        duration: out,
        total: out,
        blocked,
        copy,
        before,
        files,
        changes,
        warnings,
        track_label: Some(part.map_or_else(|| label(m, s), |n| format!("part {}", n + 1))),
        suffix: Some(" - edited".into()),
        ..Default::default()
    })
}
/// Lanes for everything that isn't the chosen track. Cover art stays where the format allows it.
fn others(b: &mut Builder, m: &MediaInfo, s: &StreamInfo, main: Lane, cover: bool) {
    for x in &m.streams {
        let l = if x.index == s.index {
            main.clone()
        } else if cover
            && !m.has(Kind::Video)
            && x.is(Kind::Cover)
            && ["mjpeg", "png"].contains(&x.codec.as_str())
        {
            b.copy(0, x);
            lane(m, x, Outcome::Copy)
        } else {
            lane(m, x, Outcome::Remove)
        };
        b.lanes.push(l);
    }
}

const OUT: [&str; 7] = ["-f", "s16le", "-ar", "48000", "-ac", "2", "pipe:1"];
/// One stretch of the edited sound for listening. `ranges` are source times in playing order,
/// `at` is where the stretch begins in the result, and `total` is the length of the result.
#[allow(clippy::too_many_arguments)]
pub fn listen(
    e: &Engine,
    m: &MediaInfo,
    track: u32,
    fx: &Fx,
    mask: &[Segment],
    ranges: &[Segment],
    at: f64,
    total: f64,
    raw: Option<&Raw>,
) -> Res<Vec<String>> {
    let s = sound(m, track)?;
    let ranges: Vec<(f64, f64)> = ranges
        .iter()
        .map(|r| (r.start.max(0.0), r.end))
        .filter(|r| r.1 - r.0 > 0.001)
        .take(200)
        .collect();
    let Some(first) = ranges.first() else {
        return err("There's nothing to play here.");
    };
    // Effects need a moment to settle, so they start a little early and that part is thrown away.
    let lead = if idle(fx) || fx.reverse {
        0.0
    } else {
        first.0.min(0.5)
    };
    let mut a = strs(&["-v", "error", "-nostdin"]);
    let mut g = String::new();
    for (i, r) in ranges.iter().enumerate() {
        let from = if i == 0 { r.0 - lead } else { r.0 };
        a.extend([
            "-ss".into(),
            format!("{from:.6}"),
            "-t".into(),
            format!("{:.6}", r.1 - from),
        ]);
        a.extend(strs(&LOCAL_ONLY));
        a.extend(["-i".into(), m.path.clone()]);
        let hide = if mask.is_empty() {
            String::new()
        } else {
            let p: Vec<_> = mask
                .iter()
                .map(|x| (x.start - from, x.end - from))
                .filter(|x| x.1 > 0.0 && x.0 < r.1 - from)
                .collect();
            format!(",asetnsamples=n=48,volume=0:enable='not({})'", inside(&p))
        };
        g += &format!(
            "[{i}:{}]aresample=async=1:first_pts=0,apad=whole_dur={:.6}{hide}[p{i}];",
            s.index,
            r.1 - from
        );
    }
    let n = ranges.len();
    g += &(0..n).map(|i| format!("[p{i}]")).collect::<String>();
    g += &format!("concat=n={n}:v=0:a=1[j];[j]");
    let len: f64 = ranges.iter().map(|r| r.1 - r.0).sum::<f64>() + lead;
    let sh = shape(e, s, fx, Some(len))?;
    let (_, last, _) = level(e, fx, s.sample_rate.unwrap_or(48000), sh.louder)?;
    let mut f = sh.filters;
    f.extend(last.iter().map(|l| {
        raw.map_or(l.clone(), |r| r.fill(l))
            .replace(":stats_file=out.json", "")
    }));
    if lead > 0.0 {
        f.push(format!(
            "atrim=start={:.6},asetpts=PTS-STARTPTS",
            lead / fx.speed
        ));
    }
    f.extend(ramp(at, total, fx.fade_in, fx.fade_out));
    f.push("anull".into());
    g += &f.join(",");
    a.extend([
        "-filter_complex".into(),
        g + "[o]",
        "-map".into(),
        "[o]".into(),
    ]);
    a.extend(strs(&OUT));
    Ok(a)
}
/// A fade that may already be under way. Small steps are fine for listening.
fn ramp(at: f64, total: f64, up: f64, down: f64) -> Option<String> {
    let mut v = vec![];
    if up > 0.0 {
        v.push(format!("clip((t+{at:.4})/{up:.4},0,1)"));
    }
    if down > 0.0 {
        v.push(format!("clip(({total:.4}-t-{at:.4})/{down:.4},0,1)"));
    }
    (!v.is_empty()).then(|| format!("asetnsamples=n=256,volume='{}':eval=frame", v.join("*")))
}

/* Join -------------------------------------------------------------------- */
pub fn join(e: &Engine, m: &MediaInfo, more: &[Arc<MediaInfo>], op: &Operation) -> Res<Built> {
    let Operation::Join {
        crossfade,
        gap,
        audio,
        ..
    } = op
    else {
        unreachable!()
    };
    let all: Vec<&MediaInfo> = std::iter::once(m)
        .chain(more.iter().map(|x| &**x))
        .collect();
    if all.len() > 100 {
        return err("Join at most 100 files at a time.");
    }
    let mut list = vec![];
    for x in &all {
        let s = x
            .of(Kind::Audio)
            .next()
            .ok_or_else(|| AppError::new(format!("{} has no audio.", x.name)))?;
        let d = s
            .duration
            .or(x.duration)
            .ok_or_else(|| AppError::new(format!("The length of {} is unknown.", x.name)))?;
        list.push((*x, s, d));
    }
    let (cross, gap) = (crossfade.clamp(0.0, 30.0), gap.clamp(0.0, 60.0));
    let s = list[0].1;
    let mut blocked = (list.len() < 2).then(|| "Add at least one more file.".to_string());
    let gaps = (list.len() - 1) as f64;
    let len = list.iter().map(|x| x.2).sum::<f64>() + if cross > 0.0 { -cross } else { gap } * gaps;
    if cross > 0.0 {
        if let Some(x) = list.iter().enumerate().find(|(i, x)| {
            x.2 < cross
                * if *i == 0 || *i == list.len() - 1 {
                    1.0
                } else {
                    2.0
                }
                + 0.05
        }) {
            blocked = Some(format!(
                "{} is too short for a crossfade of {} s.",
                x.1 .0.name,
                num(cross)
            ));
        }
    }
    let alike = list.iter().all(|x| {
        x.1.codec == s.codec
            && x.1.index == s.index
            && x.1.sample_rate == s.sample_rate
            && x.1.channels == s.channels
            && x.1.profile == s.profile
    });
    let wants = audio.format.starts_with("original");
    let mut lanes: Vec<Lane> = vec![];
    let mut at = 0.0;
    let copy = wants && alike && cross == 0.0 && gap == 0.0 && !lossless(&s.codec);
    for (i, (x, t, d)) in list.iter().enumerate() {
        lanes.push(Lane {
            id: format!("f{i}"),
            label: x.name.clone(),
            from: (at / len).clamp(0.0, 1.0),
            to: ((at + d) / len).clamp(0.0, 1.0),
            ..lane(
                x,
                t,
                if copy {
                    Outcome::Copy
                } else {
                    Outcome::Convert
                },
            )
        });
        at += d + if cross > 0.0 { -cross } else { gap };
    }
    let mut changes = vec![format!("Join {} files ({} long)", list.len(), clock(len))];
    let mut warnings = vec![];
    let mut b = Builder::new(m);
    let mut files = vec![];
    let expect = |streams| Expect {
        streams,
        duration: Some(len),
        strict: true,
        gap: Some(0.4 + 0.08 * list.len() as f64),
        ..Default::default()
    };
    let common =
        |b: Builder, ext: String, tail, quality, size, files, changes, warnings, blocked| {
            let (args, streams, _, copy) = b.finish(&ext, tail, None);
            Built {
                args,
                expect: expect(streams),
                lanes: lanes.clone(),
                quality,
                ext,
                size,
                duration: Some(len),
                total: Some(len),
                blocked,
                copy,
                files,
                changes,
                warnings,
                suffix: Some(" - joined".into()),
                ..Default::default()
            }
        };
    if copy {
        let text = list
            .iter()
            .map(|x| {
                format!(
                    "file '{}'\n",
                    x.0.path.replace('\\', "/").replace('\'', r"'\''")
                )
            })
            .collect();
        files.push(("list.txt".to_string(), text));
        b.inputs.clear();
        b.input(&strs(&["-f", "concat", "-safe", "0"]), "list.txt");
        b.input(&[], &m.path);
        b.maps.extend(["-map".into(), format!("0:{}", s.index)]);
        b.expect.push(Expected {
            kind: Kind::Audio,
            codec: s.codec.clone(),
            channels: s.channels,
            rate: None,
        });
        changes.push("Copy the sound without re-encoding".into());
        let ext = s.native_ext.clone().unwrap_or("mka".into());
        let size = list.iter().map(|x| size_of(x.1, x.2)).sum();
        return Ok(common(
            b,
            ext,
            // A file's stated length can be a packet short, so each packet starts after the last.
            strs(&[
                "-map_metadata",
                "1",
                "-map_chapters",
                "-1",
                "-bsf:a",
                "setts=ts='if(eq(N,0),TS,max(TS,PREV_OUTPTS+PREV_OUTDURATION))'",
            ]),
            original("The files use the same format, so they're joined without re-encoding."),
            size,
            files,
            changes,
            warnings,
            blocked,
        ));
    }
    // The best rate and channel count among the files, so none is reduced.
    let mut best = s.clone();
    best.sample_rate = list.iter().filter_map(|x| x.1.sample_rate).max();
    best.channels = list.iter().filter_map(|x| x.1.channels).max();
    best.bit_depth = list.iter().filter_map(|x| x.1.bit_depth).max();
    if !list.iter().all(|x| lossless(&x.1.codec)) && lossless(&best.codec) {
        best.codec = list
            .iter()
            .find(|x| !lossless(&x.1.codec))
            .unwrap()
            .1
            .codec
            .clone();
    }
    let opts = if wants { same(e, s) } else { audio.clone() };
    let x = encode(e, &best, &opts, 0)?;
    let rate = best.sample_rate.unwrap_or(48000);
    let layout = match best.channels.unwrap_or(2) {
        1 => "mono",
        2 => "stereo",
        6 => "5.1",
        8 => "7.1",
        _ => "stereo",
    };
    b.inputs.clear();
    let mut g = String::new();
    for (i, (f, t, _)) in list.iter().enumerate() {
        b.input(&[], &f.path);
        let pad = if gap > 0.0 && cross == 0.0 && i + 1 < list.len() {
            format!(",apad=pad_dur={gap:.3}")
        } else {
            String::new()
        };
        g += &format!("[{i}:{}]asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:sample_rates={rate}:channel_layouts={layout}{pad}[p{i}];", t.index);
    }
    if cross > 0.0 && list.len() > 1 {
        need(e, "acrossfade", "crossfade")?;
        let mut last = "p0".to_string();
        for i in 1..list.len() {
            g += &format!("[{last}][p{i}]acrossfade=d={cross:.3}:c1=qsin:c2=qsin[c{i}];");
            last = format!("c{i}");
        }
        g += &format!("[{last}]");
        changes.push(format!(
            "Blend each file into the next over {} s",
            num(cross)
        ));
        // Two loud passages at once can go over full scale.
        g += &limiter(e, -0.3, rate)?;
    } else {
        g += &(0..list.len())
            .map(|i| format!("[p{i}]"))
            .collect::<String>();
        g += &format!("concat=n={}:v=0:a=1", list.len());
        if gap > 0.0 {
            changes.push(format!("Leave {} s of silence between files", num(gap)));
        }
    }
    if let Some(f) = &x.filter {
        g += &format!(",{f}");
    }
    if !alike {
        warnings.push(
            "The files differ in format, sample rate or channels, so they're converted to match."
                .into(),
        );
    }
    b.converts = true;
    b.codecs.extend(x.args.iter().cloned());
    b.map_from("[o]".into(), s, &x.codec, Some(x.channels), x.rate);
    let mut tail = filter(e, "filter_complex", g + "[o]", "join.txt", &mut files);
    tail.extend(strs(&["-map_metadata", "0", "-map_chapters", "-1"]));
    changes.push(format!("Save as {}", x.label));
    let q = loss(&best, &x, true);
    let size = bytes(x.kbps, len);
    Ok(common(
        b,
        x.ext.into(),
        tail,
        q,
        size,
        files,
        changes,
        warnings,
        blocked,
    ))
}

/* Mix --------------------------------------------------------------------- */
struct Strip {
    /// Position in the mixer.
    at: usize,
    a: f64,
    b: f64,
    off: f64,
}
/// Tracks that will be heard: solo wins over mute.
fn heard(mix: &Mixer, info: &[Arc<MediaInfo>]) -> Res<Vec<Strip>> {
    if mix.tracks.len() > 32 {
        return err("Mix at most 32 tracks at a time.");
    }
    let solo = mix.tracks.iter().any(|t| t.solo);
    let mut v = vec![];
    for (at, (t, m)) in mix.tracks.iter().zip(info).enumerate() {
        let s = sound(m, t.stream)?;
        if t.mute || (solo && !t.solo) {
            continue;
        }
        let len = span(m, s)
            .ok_or_else(|| AppError::new(format!("The length of {} is unknown.", m.name)))?;
        let (a, b) = (
            t.start.clamp(0.0, len),
            if t.end > 0.0 { t.end.min(len) } else { len },
        );
        if b - a < 0.01 {
            return err(format!(
                "Nothing is left of {}. Check its start and end.",
                m.name
            ));
        }
        v.push(Strip {
            at,
            a,
            b,
            off: t.offset_ms as f64 / 1000.0,
        });
    }
    Ok(v)
}
const RATE: u32 = 48000;
/// Input arguments with their filter, the shared filter text and the tracks in use.
type Desk = (Vec<(Vec<String>, String)>, String, Vec<usize>);
/// Inputs and filters for a stretch of the mix. `seek` jumps into the files, which suits listening.
fn desk(
    mix: &Mixer,
    info: &[Arc<MediaInfo>],
    strips: &[Strip],
    from: f64,
    len: f64,
    seek: bool,
    first: usize,
) -> Res<Desk> {
    let (mut inputs, mut g, mut used) = (vec![], String::new(), vec![]);
    for k in strips {
        let (t, m) = (&mix.tracks[k.at], &info[k.at]);
        let s = sound(m, t.stream)?;
        // The part of this file that falls into the stretch, in the file's own time.
        let (a, b) = (k.a.max(from - k.off), k.b.min(from + len - k.off));
        if b - a < 0.002 {
            continue;
        }
        let n = first + inputs.len();
        let (opts, base) = if seek {
            (
                vec![
                    "-ss".into(),
                    format!("{a:.6}"),
                    "-t".into(),
                    format!("{:.6}", b - a),
                ],
                a,
            )
        } else {
            (vec![], 0.0)
        };
        inputs.push((opts, m.path.clone()));
        let mut f = vec![
            "aresample=async=1:first_pts=0".to_string(),
            format!("aformat=sample_fmts=fltp:sample_rates={RATE}:channel_layouts=stereo"),
        ];
        if !seek || base != a {
            f.push(format!(
                "atrim=start={a:.6}:end={b:.6},asetpts=PTS-STARTPTS"
            ));
        }
        if seek {
            f.extend(ramp(a - k.a, k.b - k.a, t.fade_in, t.fade_out));
        } else {
            if t.fade_in > 0.0 && a <= k.a + 1e-6 {
                f.push(format!("afade=t=in:d={}", num(t.fade_in)));
            } else if t.fade_in > 0.0 {
                f.extend(ramp(a - k.a, k.b - k.a, t.fade_in, 0.0));
            }
            if t.fade_out > 0.0 {
                f.push(format!(
                    "afade=t=out:st={:.4}:d={}",
                    (k.b - a - t.fade_out).max(0.0),
                    num(t.fade_out)
                ));
            }
        }
        if t.gain.abs() >= 0.01 {
            f.push(format!("volume={}dB", num(t.gain.clamp(-60.0, 30.0))));
        }
        let wait = ((a + k.off - from) * 1000.0).round();
        if wait >= 1.0 {
            f.push(format!("adelay={wait:.0}:all=1"));
        }
        g += &format!("[{n}:{}]{}[t{}];", s.index, f.join(","), used.len());
        used.push(k.at);
    }
    Ok((inputs, g, used))
}
/// Lowers the music under the voices. Returns the label of every track to mix.
fn duck(e: &Engine, mix: &Mixer, used: &[usize], g: &mut String) -> Res<Vec<String>> {
    let role = |r: &str| {
        (0..used.len())
            .filter(|i| mix.tracks[used[*i]].role == r)
            .collect::<Vec<_>>()
    };
    let (voice, music) = (role("voice"), role("music"));
    let mut names: Vec<String> = (0..used.len()).map(|i| format!("t{i}")).collect();
    if mix.duck <= 0.0 || voice.is_empty() || music.is_empty() {
        return Ok(names);
    }
    need(e, "sidechaincompress", "lowering music under speech")?;
    for i in &voice {
        *g += &format!("[t{i}]asplit[v{i}][k{i}];");
        names[*i] = format!("v{i}");
    }
    *g += &voice.iter().map(|i| format!("[k{i}]")).collect::<String>();
    // The control signal must last as long as the music, or the music would end with it.
    *g += &format!(
        "amix=inputs={}:normalize=0:duration=longest,apad[key];",
        voice.len()
    );
    if music.len() > 1 {
        *g += &format!(
            "[key]asplit={}{};",
            music.len(),
            (0..music.len())
                .map(|i| format!("[key{i}]"))
                .collect::<String>()
        );
    }
    let ratio = (1.0 + mix.duck.clamp(1.0, 30.0) / 3.0).min(20.0);
    for (n, i) in music.iter().enumerate() {
        let key = if music.len() > 1 {
            format!("key{n}")
        } else {
            "key".into()
        };
        *g += &format!(
            "[t{i}][{key}]sidechaincompress=threshold=0.02:ratio={}:attack=20:release=500[d{i}];",
            num(ratio)
        );
        names[*i] = format!("d{i}");
    }
    Ok(names)
}
fn sum(e: &Engine, mix: &Mixer, names: &[String]) -> Res<String> {
    let mut f = names.iter().map(|n| format!("[{n}]")).collect::<String>();
    f += &format!("amix=inputs={}:normalize=0:duration=longest", names.len());
    if mix.master.abs() >= 0.01 {
        f += &format!(",volume={}dB", num(mix.master.clamp(-60.0, 30.0)));
    }
    if mix.protect {
        f += &format!(",{}", limiter(e, -1.0, RATE)?);
    }
    Ok(f)
}
pub fn listen_mix(
    e: &Engine,
    info: &[Arc<MediaInfo>],
    mix: &Mixer,
    from: f64,
    len: f64,
) -> Res<Vec<String>> {
    let strips = heard(mix, info)?;
    let (inputs, mut g, used) = desk(mix, info, &strips, from, len, true, 0)?;
    let mut a = strs(&["-v", "error", "-nostdin"]);
    if used.is_empty() {
        a.extend([
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            format!("anullsrc=r=48000:cl=stereo:d={len:.3}"),
        ]);
    } else {
        for (o, p) in inputs {
            a.extend(o);
            a.extend(strs(&LOCAL_ONLY));
            a.extend(["-i".into(), p]);
        }
        let names = duck(e, mix, &used, &mut g)?;
        g += &format!(
            "{},apad=whole_dur={len:.6},atrim=end={len:.6}[o]",
            sum(e, mix, &names)?
        );
        a.extend(["-filter_complex".into(), g, "-map".into(), "[o]".into()]);
    }
    a.extend(strs(&OUT));
    Ok(a)
}

pub fn mix(
    e: &Engine,
    m: &MediaInfo,
    info: &[Arc<MediaInfo>],
    mix: &Mixer,
    audio: &AudioOpts,
) -> Res<Built> {
    need(e, "amix", "mixing")?;
    let strips = heard(mix, info)?;
    let video = mix.output != "audio" && m.has(Kind::Video);
    let separate = mix.output == "tracks";
    let ends = strips.iter().map(|k| k.b + k.off).fold(0.0, f64::max);
    let total = if video {
        m.duration
            .ok_or_else(|| AppError::new("The length of this video is unknown."))?
    } else {
        ends
    };
    let mut blocked = None;
    if mix.tracks.is_empty() {
        blocked = Some("Add a track first.".to_string());
    } else if strips.is_empty() {
        blocked = Some("Every track is muted.".into());
    } else if let Some(k) = strips
        .iter()
        .find(|k| k.a + k.off >= total - 0.001 || k.b + k.off <= 0.001)
    {
        blocked = Some(format!(
            "{} doesn't overlap the video. Check its offset.",
            info[k.at].name
        ));
    }
    let (id, ext_v, c) = if video {
        target(m)
    } else {
        ("mkv".into(), "mka".into(), container("mkv").unwrap())
    };
    let ducked = |t: &MixTrack| {
        mix.duck > 0.0
            && t.role == "music"
            && strips.iter().any(|k| mix.tracks[k.at].role == "voice")
    };
    // A track with nothing but a new start can be moved without decoding it.
    let as_is = |k: &Strip| {
        let (t, i) = (&mix.tracks[k.at], &info[k.at]);
        let Ok(s) = sound(i, t.stream) else {
            return false;
        };
        separate
            && t.gain.abs() < 0.01
            && t.fade_in <= 0.0
            && t.fade_out <= 0.0
            && k.a <= 0.0
            && t.end <= 0.0
            && !ducked(t)
            && audio.format.starts_with("original")
            && fit(&id, &c, s) == Fit::Copy
    };
    let (mut changes, mut warnings) = (vec![], vec![]);
    let mut b = Builder::new(m);
    b.mkv = id == "mkv";
    if !video {
        b.inputs.clear();
    }
    let mut size = 0.0;
    if video {
        for s in m.of(Kind::Video) {
            carry(&mut b, m, &id, &c, s);
        }
        changes.push("Copy the video without re-encoding".into());
        size += m.size as f64 - m.of(Kind::Audio).map(|s| size_of(s, total)).sum::<f64>();
    }
    let name = |t: &MixTrack, i: usize| {
        if !t.title.trim().is_empty() {
            t.title.trim().to_string()
        } else if !t.lang.is_empty() && t.lang != "und" {
            lang_name(&t.lang)
        } else {
            format!("Track {}", i + 1)
        }
    };
    let auto = |s: &StreamInfo| -> AudioOpts {
        let mut o = if audio.format.starts_with("original") {
            same(e, s)
        } else {
            audio.clone()
        };
        let codec = match o.format.as_str() {
            "m4a" => "aac",
            "ogg" => "vorbis",
            "wav" => "pcm_s16le",
            x => x,
        };
        if video && id != "mkv" && !c.audio.contains(&codec) {
            o.format = c.audio_format.into();
            o.kbps = o.kbps.max(192);
        }
        o
    };
    let made: Vec<Strip> = strips
        .iter()
        .filter(|k| !as_is(k))
        .map(|k| Strip { ..*k })
        .collect();
    let first = usize::from(video);
    let (inputs, mut g, used) = desk(mix, info, &made, 0.0, total.max(ends), false, first)?;
    for (o, p) in &inputs {
        b.input(o, p);
    }
    let mut meta: Vec<String> = vec![];
    let mut tag = |b: &mut Builder, n: usize, lang: &str, title: &str, on: bool| {
        let at = b.expect.len() - 1;
        meta.extend([
            format!("-metadata:s:{at}"),
            format!("language={}", if lang.is_empty() { "und" } else { lang }),
            format!("-metadata:s:{at}"),
            format!("title={}", title.trim()),
        ]);
        if ["mp4", "mov"].contains(&id.as_str()) {
            meta.extend([
                format!("-metadata:s:{at}"),
                format!(
                    "handler_name={}",
                    if title.trim().is_empty() {
                        "SoundHandler"
                    } else {
                        title.trim()
                    }
                ),
            ]);
        }
        b.default_flag(n, &[], on);
    };
    let cut = format!("atrim=end={total:.6}");
    let mut stereo = StreamInfo {
        kind: Some(Kind::Audio),
        codec: "pcm_f32le".into(),
        channels: Some(2),
        sample_rate: Some(RATE),
        bit_depth: Some(24),
        ..Default::default()
    };
    let shown = |k: &Strip, o: Outcome, note: String| {
        let (t, i) = (&mix.tracks[k.at], &info[k.at]);
        let mut l = noted(
            Lane {
                id: format!("m{}", k.at),
                label: name(t, k.at),
                ..lane(i, sound(i, t.stream).unwrap(), o)
            },
            note,
        );
        l.from = ((k.a + k.off) / total).clamp(0.0, 1.0);
        l.to = ((k.b + k.off) / total).clamp(l.from, 1.0);
        l
    };
    let quality;
    let mut ext = ext_v;
    if separate {
        if !video && strips.len() > 1 {
            changes.push("Save as MKA, which holds several tracks".into());
        }
        let names = duck(e, mix, &used, &mut g)?;
        let mut converted = false;
        for k in &strips {
            let (t, i) = (&mix.tracks[k.at], &info[k.at]);
            let s = sound(i, t.stream)?;
            let n = b.count[1];
            if let Some(p) = used.iter().position(|u| *u == k.at) {
                converted = true;
                stereo.lang = s.lang.clone();
                let mut o = auto(s);
                // Voices stay mono-sized where they were mono.
                if s.channels == Some(1) && o.channels == 0 {
                    o.channels = 1;
                }
                let x = encode(e, &stereo, &o, n)?;
                g += &format!(
                    "[{}]{}{cut}[o{p}];",
                    names[p],
                    if mix.protect {
                        format!("{},", limiter(e, -1.0, RATE)?)
                    } else {
                        String::new()
                    }
                );
                b.converts = true;
                b.codecs.extend(x.args.iter().cloned());
                b.map_from(
                    format!("[o{p}]"),
                    &stereo,
                    &x.codec,
                    Some(x.channels),
                    x.rate,
                );
                size += bytes(x.kbps, total);
                let l = shown(k, Outcome::Convert, x.label);
                b.lanes.push(l);
            } else {
                let mut o = vec![];
                if k.off < 0.0 {
                    o.extend(["-ss".into(), format!("{:.3}", -k.off)]);
                } else if k.off > 0.0 {
                    o.extend(["-itsoffset".into(), format!("{:.3}", k.off)]);
                }
                let at = if video && t.path == m.path && o.is_empty() {
                    0
                } else {
                    b.input(&o, &t.path);
                    b.inputs.iter().filter(|x| *x == "-i").count() - 1
                };
                b.copy(at, s);
                size += size_of(s, total);
                let l = shown(
                    k,
                    Outcome::Copy,
                    if k.off == 0.0 {
                        "Copied without re-encoding".into()
                    } else {
                        format!(
                            "Moved {} ms, copied without re-encoding",
                            (k.off * 1000.0).round()
                        )
                    },
                );
                b.lanes.push(l);
            }
            tag(&mut b, n, &t.lang, &t.title, k.at == mix.default_track);
        }
        changes.push(format!(
            "{} separate audio track{}",
            strips.len(),
            if strips.len() == 1 { "" } else { "s" }
        ));
        quality = if !converted {
            original("Everything is copied exactly as it is, without re-encoding.")
        } else if video {
            Quality {
                tone: "info",
                title: "Video stays original".into(),
                text: "The picture is copied. Only tracks you changed are encoded.".into(),
            }
        } else {
            Quality {
                tone: "info",
                title: "Only changed tracks are encoded".into(),
                text: "Tracks without changes are copied.".into(),
            }
        };
        g = g.trim_end_matches(';').to_string();
    } else {
        let names = duck(e, mix, &used, &mut g)?;
        let best = strips
            .iter()
            .filter_map(|k| sound(&info[k.at], mix.tracks[k.at].stream).ok())
            .next()
            .cloned()
            .unwrap_or_default();
        let mut o = auto(&best);
        if audio.format.starts_with("original") {
            o.kbps = o.kbps.max(192);
        }
        let x = encode(e, &stereo, &o, 0)?;
        if !used.is_empty() {
            g += &format!(
                "{},{}{cut}[o]",
                sum(e, mix, &names)?,
                if video {
                    format!("apad=whole_dur={total:.6},")
                } else {
                    String::new()
                }
            );
        }
        b.converts = true;
        b.codecs.extend(x.args.iter().cloned());
        b.map_from("[o]".into(), &stereo, &x.codec, Some(x.channels), x.rate);
        size += bytes(x.kbps, total);
        for k in &strips {
            let t = &mix.tracks[k.at];
            let how: Vec<String> = [
                (t.gain.abs() >= 0.01).then(|| db(t.gain)),
                (t.offset_ms != 0).then(|| format!("moved {} ms", t.offset_ms)),
                ducked(t).then(|| "lowered under speech".into()),
            ]
            .into_iter()
            .flatten()
            .collect();
            let mut l = shown(
                k,
                Outcome::Add,
                if how.is_empty() {
                    "Mixed in".into()
                } else {
                    format!("Mixed in, {}", how.join(", "))
                },
            );
            l.word = Some("Mixed".into());
            b.lanes.push(l);
        }
        changes.push(format!(
            "Mix {} track{} into one",
            strips.len(),
            if strips.len() == 1 { "" } else { "s" }
        ));
        changes.push(format!("Save the sound as {}", x.label));
        if video {
            tag(&mut b, 0, &mix.lang, &mix.title, true);
            quality = Quality {
                tone: "info",
                title: "Video stays original".into(),
                text: format!(
                    "The picture is copied. The mixed sound is encoded once, as {}.",
                    x.label
                ),
            };
        } else {
            ext = x.ext.into();
            quality = if lossless(&x.codec) {
                Quality {
                    tone: "same",
                    title: "No compression loss".into(),
                    text: "The mix is saved without compression loss.".into(),
                }
            } else {
                Quality {
                    tone: "loss",
                    title: "Encoded once".into(),
                    text: format!(
                        "The tracks are mixed, then saved as {} in one step.",
                        x.label
                    ),
                }
            };
        }
    }
    if video {
        for s in m.of(Kind::Audio) {
            if !mix.tracks.iter().enumerate().any(|(i, t)| {
                t.path == m.path && t.stream == s.index && strips.iter().any(|k| k.at == i)
            }) {
                b.lanes.push(lane(m, s, Outcome::Remove));
            }
        }
        for s in m
            .streams
            .iter()
            .filter(|s| !s.is(Kind::Video) && !s.is(Kind::Audio))
        {
            carry(&mut b, m, &id, &c, s);
        }
    }
    if mix.duck > 0.0 {
        if strips.iter().any(|k| ducked(&mix.tracks[k.at])) {
            changes.push("Lower music while someone speaks".into());
        } else {
            warnings.push(
                "Mark one track as voice and one as music to lower the music under speech.".into(),
            );
        }
    }
    if video && ends > total + 0.05 {
        warnings.push(format!(
            "The sound is {} longer than the video. The rest is cut.",
            clock(ends - total)
        ));
    }
    let mut files = vec![];
    let mut tail = if used.is_empty() {
        vec![]
    } else {
        filter(e, "filter_complex", g, "mix.txt", &mut files)
    };
    if video {
        tail.extend(strs(&["-map_metadata", "0", "-map_chapters", "0"]));
        tail.extend(faststart(&ext));
    } else {
        tail.extend(strs(&["-map_metadata", "-1", "-map_chapters", "-1"]));
    }
    tail.extend(meta);
    let (args, streams, lanes, copy) = b.finish(
        &ext,
        tail,
        (separate && ends > total + 0.02).then_some(total),
    );
    Ok(Built {
        args,
        expect: Expect {
            streams,
            duration: Some(total),
            strict: true,
            gap: Some(0.5),
            ..Default::default()
        },
        lanes,
        quality,
        ext,
        size: size.max(0.0),
        duration: Some(total),
        total: Some(total),
        blocked,
        copy,
        files,
        changes,
        warnings,
        suffix: Some(" - mix".into()),
        ..Default::default()
    })
}
