//! Capabilities, filters, overlays, presets, names and the stored queue.
//! Run with: cargo test --test flow -- --test-threads 3
mod common;
use common::*;
use mediakit_lib::{
    engine::{caps, filters::DEFS},
    presets::{self, Preset, Stage},
    settings::Settings,
};
use serde_json::{json, Value};

fn step(id: &str, v: Value) -> Step {
    Step {
        id: id.into(),
        values: v
            .as_object()
            .unwrap()
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect(),
        ..Default::default()
    }
}
fn quick() -> Recipe {
    let mut r = Recipe::default();
    (r.encode.copy, r.encode.speed, r.encode.processor) = (false, 4, "cpu".into());
    r
}
fn video(r: Recipe) -> Operation {
    Operation::Video { recipe: r }
}
/// Average colour of one spot, given as fractions of the picture.
fn spot(f: &Path, at: f64, x: f64, y: f64) -> [u8; 3] {
    let o = Command::new(&engine().ffmpeg)
        .args(["-v", "error", "-nostdin", "-i"])
        .arg(f)
        .args(["-ss", &at.to_string(), "-frames:v", "1", "-vf"])
        .arg(format!(
            "crop=8:8:iw*{x}-4:ih*{y}-4,scale=1:1:flags=area,format=rgb24"
        ))
        .args(["-f", "rawvideo", "-"])
        .output()
        .unwrap();
    assert!(
        o.stdout.len() == 3,
        "{}",
        String::from_utf8_lossy(&o.stderr)
    );
    [o.stdout[0], o.stdout[1], o.stdout[2]]
}
fn close(a: [u8; 3], b: [u8; 3]) {
    assert!(
        a.iter().zip(&b).all(|(a, b)| a.abs_diff(*b) < 30),
        "{a:?} is not {b:?}"
    );
}
fn colour(l: &Lab, name: &str, c: &str, secs: u32) -> PathBuf {
    l.make(
        name,
        &[
            "-f",
            "lavfi",
            "-i",
            &format!("color={c}:s=320x240:r=25:d={secs}"),
            "-f",
            "lavfi",
            "-i",
            &format!("sine=440:r=48000:d={secs},volume=0.5"),
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-ac",
            "2",
        ],
    )
}
fn loudness(f: &Path) -> f64 {
    let o = Command::new(&engine().ffmpeg)
        .args(["-hide_banner", "-nostats", "-nostdin", "-i"])
        .arg(f)
        .args([
            "-map",
            "0:a:0",
            "-af",
            "ebur128=framelog=quiet",
            "-f",
            "null",
            "-",
        ])
        .output()
        .unwrap();
    let t = String::from_utf8_lossy(&o.stderr).into_owned();
    t[t.rfind("I:").unwrap() + 2..]
        .split_whitespace()
        .next()
        .unwrap()
        .parse()
        .unwrap()
}

#[test]
fn a_capabilities_and_controls() {
    let l = Lab::new("flow-a");
    let r = l.core.capabilities().unwrap();
    let c = &r.counts;
    println!("COUNTS {c:?} missing {:?}", r.missing);
    assert!(r.missing.is_empty());
    assert_eq!(c.filters, r.filters.len());
    assert_eq!(
        c.filters,
        c.direct + c.controls + c.reference + c.unresolved
    );
    assert!(c.filters > 300 && c.encoders > 100 && c.direct > 50 && c.controls > 50);
    // Every filter MediaKit's own table names exists here.
    for u in mediakit_lib::engine::filters::used() {
        assert!(r.filters.iter().any(|f| f.name == u), "{u}");
    }
    // Kept on disk, and read again without asking FFmpeg.
    let file = l.dir.parent().unwrap().join("data/capabilities.json");
    let mut v: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    v["engine"] = json!("from the cache");
    fs::write(&file, v.to_string()).unwrap();
    let again = Core::new(&l.dir.parent().unwrap().join("data"), |_| {}).unwrap();
    assert_eq!(again.capabilities().unwrap().engine, "from the cache");
    // Another engine makes the stored list useless.
    v["stamp"] = json!("another");
    fs::write(&file, v.to_string()).unwrap();
    let again = Core::new(&l.dir.parent().unwrap().join("data"), |_| {}).unwrap();
    assert_eq!(again.capabilities().unwrap().engine, engine().version);

    let e = engine();
    let d = l.core.capability("filter", "chromashift").unwrap();
    assert_eq!(d.io, "V->V");
    let edge = d.options.iter().find(|o| o.name == "edge").unwrap();
    assert!(edge.usable && edge.choices.iter().any(|c| c.name == "wrap"));
    assert!(caps::value(&e, edge, &json!("wrap")).is_ok());
    assert!(caps::value(&e, edge, &json!("wrap,movie=x")).is_err());
    let n = d
        .options
        .iter()
        .find(|o| o.min.is_some() && o.max.is_some() && o.choices.is_empty())
        .unwrap();
    assert!(caps::value(&e, n, &json!(n.max.unwrap() + 1.0)).is_err());
    // Anything that opens files, reads text or changes timing can't be built this way.
    for bad in ["movie", "drawtext", "lut3d", "trim", "scale", "metadata"] {
        assert!(caps::raw(&e, bad, &Default::default()).is_err(), "{bad}");
    }
    let x = l.core.tunable("libx264").unwrap();
    let by = |n: &str| x.iter().find(|o| o.name == n).unwrap();
    assert!(
        by("aq-mode").usable && by("tune").usable && !by("crf").usable && !by("x264-params").usable
    );
    let set = |n: &str, v: Value| Setting {
        name: n.into(),
        value: v,
    };
    assert_eq!(
        caps::extra(
            &e,
            "libx264",
            &[set("tune", json!("grain")), set("bf", json!(2))]
        )
        .unwrap(),
        ["-tune:v:0", "grain", "-bf:v:0", "2"]
    );
    for bad in [
        set("crf", json!(1)),
        set("passlogfile", json!("C:/x")),
        set("tune", json!("x")),
        set("nope", json!(1)),
    ] {
        assert!(caps::extra(&e, "libx264", &[bad]).is_err());
    }
    assert!(l.core.check_capability("filter", "chromashift").is_ok());
    assert!(l.core.check_capability("encoder", "libx264").is_ok());
}

/// Every filter in the table runs with its default values, in groups that end in one encode each.
#[test]
fn b_every_filter_runs() {
    let mut l = Lab::new("flow-every");
    let deep = l.make(
        "deep.mkv",
        &[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=192x144:r=25:d=1.2",
            "-f",
            "lavfi",
            "-i",
            "sine=440:r=48000:d=1.2",
            "-c:v",
            "libx265",
            "-preset",
            "ultrafast",
            "-x265-params",
            "log-level=none",
            "-pix_fmt",
            "yuv420p10le",
            "-c:a",
            "aac",
            "-ac",
            "2",
        ],
    );
    let six = l.make(
        "six.wav",
        &[
            "-f",
            "lavfi",
            "-i",
            "sine=440:r=48000:d=1.2,pan=5.1|c0=c0|c1=c0|c2=c0|c3=c0|c4=c0|c5=c0",
        ],
    );
    fs::write(
        l.dir.join("ഒരു look's.cube"),
        "TITLE \"x\"\nLUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n",
    )
    .unwrap();
    let lut = l.dir.join("ഒരു look's.cube").to_string_lossy().into_owned();
    l.watch();
    let of = |kind: &str| -> Vec<Step> {
        DEFS.iter()
            .filter(|d| d.kind == kind && !["reverse", "freeze", "corners"].contains(&d.id))
            .map(|d| {
                step(
                    d.id,
                    if d.id == "lut" {
                        json!({"file": lut})
                    } else {
                        json!({})
                    },
                )
            })
            .collect()
    };
    let mut ids = vec![];
    for g in of("video").chunks(5) {
        let mut r = quick();
        r.filters = g.to_vec();
        r.sound.mode = "none".into();
        ids.push(
            l.core
                .start(vec![l.req(&deep, video(r))])
                .unwrap_or_else(|e| panic!("{e:?} {g:?}"))
                .ids[0],
        );
    }
    let sound: Vec<_> = of("audio")
        .into_iter()
        .filter(|s| s.id != "loudness")
        .collect();
    for g in sound.chunks(7) {
        let fx = Fx {
            chain: g.to_vec(),
            ..Default::default()
        };
        let op = Operation::Audio {
            track: 1,
            segments: vec![],
            mute: false,
            timeline: false,
            fx,
            audio: opts("wav"),
            into: false,
            part: None,
        };
        // A mono result can't take a stereo filter after it.
        let op = match op {
            Operation::Audio {
                track,
                segments,
                mute,
                timeline,
                mut fx,
                audio,
                into,
                part,
            } => {
                for s in fx.chain.iter_mut().filter(|s| s.id == "channels") {
                    s.values.insert("pick".into(), json!("swap"));
                }
                Operation::Audio {
                    track,
                    segments,
                    mute,
                    timeline,
                    fx,
                    audio,
                    into,
                    part,
                }
            }
            _ => unreachable!(),
        };
        ids.push(
            l.core
                .start(vec![l.req(&deep, op)])
                .unwrap_or_else(|e| panic!("{e:?} {g:?}"))
                .ids[0],
        );
    }
    for (pick, n) in [("centre", 1), ("downmix", 2), ("side", 1)] {
        let fx = Fx {
            chain: vec![step("channels", json!({"pick": pick}))],
            ..Default::default()
        };
        let (_, m) = l.run(l.req(
            &six,
            Operation::Audio {
                track: 0,
                segments: vec![],
                mute: false,
                timeline: false,
                fx,
                audio: opts("wav"),
                into: false,
                part: None,
            },
        ));
        assert_eq!(m.streams[0].channels, Some(n), "{pick}");
    }
    for id in ids {
        let j = l.wait(id);
        assert_eq!(
            j.status,
            Status::Completed,
            "{:?} {:?}",
            j.error,
            l.core.request(id).unwrap().operation
        );
    }
    l.finish();
}

/// Resize, filters, a picture, text, a clock, measured loudness and a cut in one export.
#[test]
fn b_everything_in_one_export() {
    let mut l = Lab::new("flow-one");
    let src = colour(&l, "നീല.mp4", "0x4060c0", 8);
    let logo = l.make(
        "logo ' [1],2.png",
        &["-f", "lavfi", "-i", "color=red:s=100x50", "-frames:v", "1"],
    );
    l.watch();
    let mut r = quick();
    r.edit.resize = Some(Resize {
        kind: "short".into(),
        value: 180,
        mode: "fit".into(),
        ..Default::default()
    });
    r.segments = vec![
        Segment {
            start: 1.0,
            end: 3.0,
        },
        Segment {
            start: 5.0,
            end: 7.0,
        },
    ];
    r.filters = vec![
        step("gray", json!({})),
        Step {
            start: 5.0,
            end: 6.0,
            ..step("negative", json!({}))
        },
        step("fadeout", json!({"seconds": 0.5})),
        step("border", json!({"size": 5, "color": "#00ff00"})),
        step("ffmpeg:chromashift", json!({"cbh": 1})),
    ];
    r.overlays = vec![
        Overlay {
            kind: "image".into(),
            path: logo.to_string_lossy().into(),
            anchor: 7,
            x: 10.0,
            y: 10.0,
            width: 25.0,
            ..Default::default()
        },
        Overlay {
            text: "മലയാളം".into(),
            anchor: 5,
            x: 0.0,
            y: 0.0,
            style: Style {
                font: "Nirmala UI".into(),
                size: 20.0,
                background: true,
                background_color: "#ffff00".into(),
                background_opacity: 100.0,
                ..Default::default()
            },
            ..Default::default()
        },
        Overlay {
            kind: "time".into(),
            text: String::new(),
            anchor: 1,
            start: 5.0,
            ..Default::default()
        },
    ];
    r.audio = vec![
        step("lowcut", json!({"hz": 60})),
        step("loudness", json!({"lufs": -20})),
    ];
    let p = l
        .core
        .plan(&[l.req(&src, video(r.clone()))])
        .remove(0)
        .unwrap_or_else(|e| panic!("{e:?}"));
    // One encode, whatever is combined: the runs before it only measure.
    let encodes = p.command.lines().filter(|c| c.contains("libx264")).count();
    assert_eq!(encodes, 1, "{}", p.command);
    let (f, m) = l.run(l.req(&src, video(r.clone())));
    near(m.duration, 4.0);
    // 240x180 plus 5% of the short side, rounded to an even 10, on every side.
    let v = m.of(Kind::Video).next().unwrap();
    assert_eq!((v.width, v.height), (Some(260), Some(200)));
    close(spot(&f, 0.5, 0.01, 0.5), [0, 255, 0]);
    close(spot(&f, 0.5, 0.2, 0.18), [254, 0, 0]);
    let (gray, inverted) = (spot(&f, 0.5, 0.8, 0.2), spot(&f, 2.5, 0.8, 0.2));
    assert!(gray[0].abs_diff(gray[2]) < 12, "{gray:?}");
    assert!(
        gray[0].abs_diff(255 - inverted[0]) < 25,
        "{gray:?} {inverted:?}"
    );
    close(spot(&f, 3.4, 0.8, 0.2), gray);
    assert!(spot(&f, 3.95, 0.8, 0.2)[0] < 40);
    assert!((loudness(&f) + 20.0).abs() < 1.0, "{}", loudness(&f));
    // The still picture in the editor shows the same thing.
    let still = l.core.drawn(&l.req(&src, video(r)), 1.5).unwrap();
    let jpg = l.dir.join("out/still.jpg");
    fs::write(&jpg, still).unwrap();
    close(spot(&jpg, 0.0, 0.2, 0.18), [254, 0, 0]);
    l.finish();
}

#[test]
fn b_timing_steadying_and_colour_range() {
    let mut l = Lab::new("flow-time");
    let src = l.make(
        "two.mp4",
        &[
            "-f",
            "lavfi",
            "-i",
            "color=red:s=320x240:r=25:d=2[a];color=blue:s=320x240:r=25:d=2[b];[a][b]concat",
            "-f",
            "lavfi",
            "-i",
            "sine=440:r=48000:d=4",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-ac",
            "2",
        ],
    );
    let hdr = l.make(
        "hdr.mkv",
        &[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=320x240:r=25:d=1",
            "-c:v",
            "libx265",
            "-preset",
            "ultrafast",
            "-x265-params",
            "log-level=none:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc",
            "-pix_fmt",
            "yuv420p10le",
            "-color_primaries",
            "bt2020",
            "-color_trc",
            "smpte2084",
            "-colorspace",
            "bt2020nc",
        ],
    );
    let bars = l.make(
        "bars.mp4",
        &[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=320x180:r=25:d=3,pad=320:240:0:30",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
        ],
    );
    let two = l.make(
        "tracks.mkv",
        &[
            "-f",
            "lavfi",
            "-i",
            "color=gray:s=320x240:r=25:d=3",
            "-f",
            "lavfi",
            "-i",
            "sine=440:r=48000:d=3",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=48000:cl=stereo:d=3",
            "-map",
            "0",
            "-map",
            "1",
            "-map",
            "2",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
        ],
    );
    l.watch();
    let with = |s: Vec<Step>| {
        let mut r = quick();
        r.filters = s;
        r
    };
    let (f, m) = l.run(l.req(&src, video(with(vec![step("reverse", json!({}))]))));
    close(spot(&f, 0.5, 0.5, 0.5), [0, 0, 254]);
    close(spot(&f, 3.5, 0.5, 0.5), [254, 0, 0]);
    near(m.duration, 4.0);
    let (f, m) = l.run(l.req(
        &src,
        video(with(vec![step("freeze", json!({"at": 1, "seconds": 2}))])),
    ));
    near(m.duration, 6.0);
    close(spot(&f, 3.5, 0.5, 0.5), [254, 0, 0]);
    close(spot(&f, 4.5, 0.5, 0.5), [0, 0, 254]);
    let (_, m) = l.run(l.req(
        &src,
        video(with(vec![
            step("smooth", json!({"fps": 50, "how": "blend"})),
            step("stabilize", json!({})),
        ])),
    ));
    assert_eq!(m.of(Kind::Video).next().unwrap().fps, Some(50.0));
    // Half speed with steadying in two joined parts still measures the whole joined picture first.
    let mut r = with(vec![step("stabilize", json!({}))]);
    r.segments = vec![
        Segment {
            start: 0.0,
            end: 1.0,
        },
        Segment {
            start: 2.0,
            end: 3.0,
        },
    ];
    r.speed = 0.5;
    r.audio = vec![step("loudness", json!({}))];
    near(l.run(l.req(&src, video(r))).1.duration, 4.0);

    let mut r = quick();
    r.encode.family = "hevc".into();
    let (_, m) = l.run(l.req(&hdr, video(r.clone())));
    assert!(
        m.of(Kind::Video).next().unwrap().hdr.is_some(),
        "HDR is kept unless asked"
    );
    r.hdr = "sdr".into();
    let (_, m) = l.run(l.req(&hdr, video(r)));
    assert!(m.of(Kind::Video).next().unwrap().hdr.is_none());

    let b = l.core.bars(bars.to_str().unwrap()).unwrap().unwrap();
    assert!(
        b.w == 320 && b.y.abs_diff(30) <= 2 && b.h.abs_diff(180) <= 4,
        "{b:?}"
    );
    assert_eq!(l.core.bars(src.to_str().unwrap()).unwrap(), None);
    // A silent second track doesn't stop a loudness target for the first.
    let mut r = Recipe {
        container: "mkv".into(),
        ..Default::default()
    };
    r.audio = vec![step("loudness", json!({"lufs": -18}))];
    let (f, m) = l.run(l.req(&two, video(r)));
    assert_eq!(codecs(&m), ["h264", "aac", "aac"]);
    assert!((loudness(&f) + 18.0).abs() < 1.0);
    assert_eq!(
        packets(&f, "0:v"),
        packets(&two, "0:v"),
        "the picture is copied"
    );
    assert!(l.core.spectrum(two.to_str().unwrap(), 1).unwrap().len() > 500);
    // The quick meter agrees with the one exports use.
    let q = l
        .core
        .measure(two.to_str().unwrap(), 1, &Fx::default(), &[], false)
        .unwrap();
    assert!((q.lufs - loudness(&two)).abs() < 0.3, "{q:?}");
    let long = Recipe {
        filters: vec![step("reverse", json!({}))],
        ..quick()
    };
    let big = l.make(
        "big.mp4",
        &[
            "-f",
            "lavfi",
            "-i",
            "color=red:s=1920x1080:r=30:d=30",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
        ],
    );
    assert!(l.core.plan(&[l.req(&big, video(long))]).remove(0).is_err());
    l.finish();
}

#[test]
fn c_presets() {
    let mut l = Lab::new("flow-presets");
    let src = movie(&l, "ചിത്രം (1).mkv");
    let song = l.make("song.wav", &["-f", "lavfi", "-i", "sine=440:r=44100:d=3"]);
    let quiet = colour(&l, "plain.mp4", "gray", 2);
    fs::write(
        quiet.with_extension("srt"),
        "1\n00:00:00,500 --> 00:00:01,500\nവരി\n",
    )
    .unwrap();
    let logo = l.make(
        "logo.png",
        &["-f", "lavfi", "-i", "color=red:s=40x40", "-frames:v", "1"],
    );
    l.watch();
    let all = l.core.presets();
    let by = |id: &str| all.iter().find(|p| p.id == id).unwrap().clone();
    let at = |p: &Path| Chosen {
        path: p.to_string_lossy().into(),
        track: None,
    };
    // Tracks are chosen again for each file, and unsuitable files say why.
    let r = l
        .core
        .apply(&by("flow-malayalam"), &[at(&src), at(&song), at(&quiet)]);
    let Operation::Video { recipe } = &r[0].operations[0] else {
        panic!()
    };
    assert_eq!(recipe.sound.tracks, Some(vec![1]));
    assert!(r[1].error.is_some() && r[2].error.as_ref().unwrap().message.contains("Malayalam"));
    let (f, m) = l.run(l.req(&src, r[0].operations[0].clone()));
    assert_eq!(m.of(Kind::Audio).count(), 1);
    assert_eq!(packets(&f, "0:v"), packets(&src, "0:v"));
    // The same preset gives a video for videos and a sound file for sounds.
    let r = l.core.apply(&by("podcast"), &[at(&src), at(&song)]);
    assert_eq!(
        (r[0].operations[0].id(), r[1].operations[0].id()),
        ("video", "audio")
    );
    let (f, _) = l.run(l.req(&song, r[1].operations[0].clone()));
    assert!((loudness(&f) + 16.0).abs() < 1.0);
    let r = l.core.apply(&by("flow-subtitles"), &[at(&quiet), at(&src)]);
    let (_, m) = l.run(l.req(&quiet, r[0].operations[0].clone()));
    assert_eq!(codecs(&m), ["h264", "aac", "mov_text"]);
    assert!(r[1].error.is_some());
    let r = l.core.apply(&by("dubbing-wav"), &[at(&src)]);
    let (_, m) = l.run(l.req(&src, r[0].operations[0].clone()));
    assert_eq!(
        (m.streams[0].sample_rate, m.streams[0].bit_depth),
        (Some(48000), Some(24))
    );
    near(m.duration, 12.0);
    // Every built-in preset plans for a video.
    for p in &all {
        let a = l.core.apply(p, &[at(&src)]).remove(0);
        if p.id == "flow-subtitles" {
            continue;
        }
        let o = a
            .operations
            .first()
            .unwrap_or_else(|| panic!("{}: {:?}", p.name, a.error))
            .clone();
        l.core
            .plan(&[l.req(&src, o)])
            .remove(0)
            .unwrap_or_else(|e| panic!("{}: {e:?}", p.name));
    }

    // Settings become a preset, and what belongs to one file is named.
    let mut rec = quick();
    rec.edit.crop = Some(Rect {
        x: 0,
        y: 0,
        w: 320,
        h: 360,
    });
    rec.segments = vec![Segment {
        start: 1.0,
        end: 2.0,
    }];
    rec.sound.tracks = Some(vec![1]);
    rec.overlays = vec![Overlay {
        kind: "image".into(),
        path: logo.to_string_lossy().into(),
        ..Default::default()
    }];
    let c = l.core.capture(&video(rec), src.to_str().unwrap()).unwrap();
    assert_eq!(c.lost, ["the parts you kept"]);
    let mine = l
        .core
        .put_preset(Preset {
            name: "എന്റെ preset".into(),
            stages: c.stages,
            template: "{name} {resolution}".into(),
            ..Default::default()
        })
        .unwrap();
    let r = l.core.apply(&mine, &[at(&quiet)]);
    assert!(r[0].error.is_some(), "no Malayalam track here");
    let r = l.core.apply(&mine, &[at(&src)]);
    let Operation::Video { recipe } = &r[0].operations[0] else {
        panic!()
    };
    assert_eq!(
        recipe.edit.crop,
        Some(Rect {
            x: 0,
            y: 0,
            w: 320,
            h: 360
        })
    );
    assert!(recipe.segments.is_empty());
    // Export leaves out file locations, and import never replaces anything.
    let file = l.dir.join("out/presets.json");
    l.core
        .export_presets(&[mine.id.clone(), "mp3-high".into()], &file)
        .unwrap();
    let text = fs::read_to_string(&file).unwrap();
    assert!(!text.contains("logo.png") && text.contains("എന്റെ preset"));
    let i = l.core.import_presets(&file).unwrap();
    assert_eq!(
        (i.added.len(), i.refused.len(), i.incomplete.len()),
        (2, 0, 1),
        "{i:?}"
    );
    assert!(i.added.iter().all(|n| n.ends_with(" 2")), "{i:?}");
    // Edited files: commands, unknown filters, paths and wrong types are refused one by one.
    let bad = |stage: Value| json!({"name": "x", "stages": [stage]});
    let evil = json!({"app": "mediakit", "version": 1, "presets": [
        bad(json!({"do": "run", "command": "calc.exe"})),
        bad(json!({"do": "filters", "steps": [{"id": "movie", "values": {"filename": "C:/x"}}]})),
        bad(json!({"do": "filters", "steps": [{"id": "light", "values": {"contrast": "1,movie=C\\:/x"}}]})),
        bad(json!({"do": "export", "container": "../exe", "encode": {}, "sound": {}})),
        bad(json!({"do": "speed", "speed": 1e9})),
        bad(json!({"do": "filters", "steps": [{"id": "ffmpeg:movie", "on": true, "values": {"filename": "C:/x"}}]})),
        {"name": "y", "template": "../{name}", "stages": [{"do": "speed", "speed": 2}]},
        {"name": "good", "stages": [{"do": "overlays", "items": [{"kind": "image", "path": "\\\\server\\x.png"}]}]},
    ]});
    fs::write(&file, evil.to_string()).unwrap();
    let i = l.core.import_presets(&file).unwrap();
    assert_eq!(
        (i.added.len(), i.refused.len(), i.incomplete.len()),
        (1, 7, 1),
        "{i:?}"
    );
    for (t, v) in [
        ("[]", "list"),
        (
            "{\"app\":\"mediakit\",\"version\":99,\"presets\":[]}",
            "newer",
        ),
        ("no", "text"),
    ] {
        fs::write(&file, t).unwrap();
        assert!(l.core.import_presets(&file).is_err(), "{v}");
    }
    // Built-in presets can be hidden, marked and brought back.
    l.core.favourite_preset("web", true).unwrap();
    l.core.delete_preset("gif").unwrap();
    let now = l.core.presets();
    assert!(now.iter().any(|p| p.id == "web" && p.favourite) && !now.iter().any(|p| p.id == "gif"));
    l.core.restore_presets().unwrap();
    assert!(l.core.presets().iter().any(|p| p.id == "gif"));
    // A library from a newer version is set aside, not overwritten.
    let lib = l.dir.parent().unwrap().join("data/presets.json");
    fs::write(&lib, "{\"version\": 99}").unwrap();
    assert_eq!(l.core.presets().len(), presets::builtin().len());
    assert!(lib.with_extension("unreadable.json").exists());
    let two = Preset {
        name: "two ends".into(),
        stages: vec![Stage::Speed { speed: 2.0 }, Stage::Speed { speed: 3.0 }],
        ..Default::default()
    };
    assert!(l.core.put_preset(two).is_err());
    l.finish();
}

#[test]
fn d_names_and_batches() {
    let mut l = Lab::new("flow-names");
    let a = colour(&l, "അവധി.mp4", "red", 1);
    let b = colour(&l, "clip.mp4", "blue", 1);
    l.watch();
    let named = |p: &Path, i: u32, t: &str, preset: &str| {
        let mut q = quick();
        q.edit.resize = Some(Resize {
            kind: "short".into(),
            value: 120,
            mode: "fit".into(),
            ..Default::default()
        });
        Request {
            template: Some(t.into()),
            index: Some(i),
            preset: Some(preset.into()),
            ..l.req(p, video(q))
        }
    };
    let plan = |r: Request| l.core.plan(&[r]).remove(0);
    let p = plan(named(
        &a,
        7,
        "{index:3} {name} {resolution} {width}x{height} {codec} {format}",
        "",
    ))
    .unwrap();
    assert_eq!(p.base, "007 അവധി 120p 160x120 H.264 MP4");
    // Values can't leave the folder or break the name.
    let p = plan(named(&a, 1, "{name} - {preset}", "..\\..\\x:y/<z>")).unwrap();
    assert_eq!(p.base, "അവധി - .. .. x y z");
    assert_eq!(
        plan(named(&a, 1, "{name} - {language}", "")).unwrap().base,
        "അവധി"
    );
    assert_eq!(plan(named(&a, 1, "con", "")).unwrap().base, "con file");
    for bad in [
        "..\\{name}",
        "a/b",
        "{nam}",
        "{name",
        "{index:99}",
        "{language}",
    ] {
        assert!(plan(named(&a, 1, bad, "")).is_err(), "{bad}");
    }
    assert!(
        plan(named(&a, 1, &"{name}".repeat(30), ""))
            .unwrap()
            .output
            .encode_utf16()
            .count()
            < 200
    );
    // Two files with the same wanted name get different ones, also next to an older file.
    fs::write(l.out().join("same.mp4"), "keep me").unwrap();
    let s = l
        .core
        .start(vec![named(&a, 1, "same", ""), named(&b, 2, "same", "")])
        .unwrap();
    let mut names: Vec<_> = s.ids.iter().map(|i| l.wait(*i).plan.output).collect();
    names.sort();
    assert_eq!(names, ["same (1).mp4", "same (2).mp4"]);
    assert_eq!(
        fs::read_to_string(l.out().join("same.mp4")).unwrap(),
        "keep me"
    );
    l.finish();
}

#[test]
fn d_queue_survives_a_restart() {
    let mut l = Lab::new("flow-queue");
    let data = l.dir.parent().unwrap().join("data");
    let long = l.make(
        "long.mp4",
        &[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=1280x720:r=30:d=40",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
        ],
    );
    let small = colour(&l, "small.mp4", "red", 1);
    let other = colour(&l, "other.mp4", "blue", 1);
    l.watch();
    let slow = || {
        let mut r = quick();
        r.encode.speed = 1;
        r.encode.family = "hevc".into();
        l.req(&long, video(r))
    };
    let named = |p: &Path, n: &str| Request {
        name: Some(n.into()),
        ..l.req(p, video(quick()))
    };
    let ids = l
        .core
        .start(vec![
            slow(),
            named(&small, "first"),
            named(&other, "second"),
            named(&small, "gone"),
        ])
        .unwrap()
        .ids;
    l.wait_for(ids[0], Status::Processing);
    // Waiting jobs can be moved, renamed and copied.
    l.core.reorder(ids[2], Some(ids[1]));
    let order: Vec<u64> = l.core.jobs().iter().map(|j| j.id).collect();
    assert_eq!(order, [ids[0], ids[2], ids[1], ids[3]]);
    l.core
        .change(
            ids[1],
            Some("renamed".into()),
            Some(l.out().to_string_lossy().into()),
        )
        .unwrap();
    assert!(l.core.change(ids[0], Some("no".into()), None).is_err());
    let copy = l.core.duplicate(ids[2]).unwrap().ids[0];
    assert_eq!(l.job(copy).plan.output, "second (1).mp4");
    // Closing stops the running job and keeps the rest.
    l.core.suspend();
    let t = Instant::now();
    while l.core.running() > 0 {
        assert!(t.elapsed() < Duration::from_secs(10));
        sleep(Duration::from_millis(20));
    }
    assert_eq!(l.job(ids[0]).status, Status::Interrupted);
    assert_eq!(temps(&l.dir), 0);
    // A second copy of MediaKit doesn't touch the stored queue of the first.
    assert!(Core::new(&data, |_| {}).unwrap().jobs().is_empty());
    assert!(fs::read_to_string(data.join("queue.json"))
        .unwrap()
        .contains("renamed"));
    let Lab {
        core,
        dir,
        seen,
        progress,
        before,
    } = l;
    drop(core);
    // A crash leaves the last job marked as running and a temporary file behind.
    let file = data.join("queue.json");
    let t = fs::read_to_string(&file)
        .unwrap()
        .replacen("\"interrupted\"", "\"processing\"", 1);
    fs::write(&file, t).unwrap();
    let core = Core::new(&data, |_| {}).unwrap();
    let l = Lab {
        core,
        dir,
        seen,
        progress,
        before,
    };
    let status = |id| l.job(id).status;
    assert_eq!(status(ids[0]), Status::Interrupted);
    assert_eq!(
        l.core
            .jobs()
            .iter()
            .filter(|j| j.status == Status::Waiting)
            .count(),
        4
    );
    assert!(l.core.queue_state().paused, "nothing starts by itself");
    sleep(Duration::from_millis(400));
    assert_eq!(l.core.running(), 0);
    // One source changes, and one name is taken meanwhile.
    fs::write(l.out().join("second.mp4"), "mine").unwrap();
    let mut b = fs::read(&small).unwrap();
    let keep = (b.clone(), fs::metadata(&small).unwrap().modified().unwrap());
    b.push(0);
    fs::write(&small, &b).unwrap();
    l.core.pause(false);
    for id in [ids[1], ids[2], ids[3], copy] {
        l.wait(id);
    }
    assert_eq!(
        (status(ids[1]), status(ids[3])),
        (Status::Failed, Status::Failed)
    );
    assert!(l.job(ids[1]).error.unwrap().message.contains("changed"));
    assert_eq!(
        (status(ids[2]), status(copy)),
        (Status::Completed, Status::Completed)
    );
    assert_eq!(
        fs::read_to_string(l.out().join("second.mp4")).unwrap(),
        "mine"
    );
    assert_eq!(
        status(ids[0]),
        Status::Interrupted,
        "only a click starts it again"
    );
    fs::write(&small, &keep.0).unwrap();
    fs::File::options()
        .write(true)
        .open(&small)
        .unwrap()
        .set_modified(keep.1)
        .unwrap();
    l.core.retry(ids[1]);
    assert_eq!(l.wait(ids[1]).status, Status::Completed);
    // Without history only unfinished work is stored.
    l.core
        .save_settings(Settings {
            history: false,
            ..l.core.settings()
        })
        .unwrap();
    l.core.pause(false);
    let n = |t: &str| fs::read_to_string(&file).unwrap().matches(t).count();
    assert_eq!((n("\"completed\""), n("\"interrupted\"")), (0, 1));
    l.finish();
}
