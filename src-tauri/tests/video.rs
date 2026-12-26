//! Video scenarios: conversion, compression, combined edits, cuts, joins, previews and failures.
//! Run with: cargo test --test video -- --test-threads 2
mod common;
use common::*;

fn recipe(f: impl FnOnce(&mut Recipe)) -> Operation {
    let mut r = Recipe::default();
    r.encode.speed = 4;
    r.encode.processor = "cpu".into();
    f(&mut r);
    Operation::Video { recipe: r }
}
fn raw(f: &Path, args: &[&str]) -> Vec<u8> {
    let o = Command::new(&engine().ffmpeg)
        .args(["-v", "error", "-nostdin", "-i"])
        .arg(f)
        .args(args)
        .args(["-f", "rawvideo", "-"])
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    o.stdout
}
/// Average colour of one spot, given as fractions of the picture.
fn spot(f: &Path, at: f64, x: f64, y: f64) -> [u8; 3] {
    let v = raw(
        f,
        &[
            "-ss",
            &at.to_string(),
            "-frames:v",
            "1",
            "-vf",
            &format!("crop=16:16:iw*{x}-8:ih*{y}-8,scale=1:1:flags=area,format=rgb24"),
        ],
    );
    [v[0], v[1], v[2]]
}
fn close(a: [u8; 3], b: [u8; 3]) {
    assert!(
        a.iter().zip(&b).all(|(a, b)| a.abs_diff(*b) < 50),
        "{a:?} is not {b:?}"
    );
}
const RED: [u8; 3] = [254, 0, 0];
const GREEN: [u8; 3] = [0, 128, 0];
const BLUE: [u8; 3] = [0, 0, 254];
const WHITE: [u8; 3] = [255, 255, 255];

/// Times of the first bright picture and the first loud sound.
fn onsets(f: &Path) -> (f64, f64) {
    let o = Command::new(&engine().ffmpeg)
        .args(["-nostdin", "-i"])
        .arg(f)
        .args(["-vf", "blackdetect=d=0.2:pix_th=0.3"])
        .args(["-af", "silencedetect=n=-20dB:d=0.2", "-f", "null", "-"])
        .output()
        .unwrap();
    let log = String::from_utf8_lossy(&o.stderr).into_owned();
    let first = |k: &str| -> f64 {
        let at = log.find(k).unwrap_or_else(|| panic!("no {k} in {log}")) + k.len();
        let t: String = log[at..]
            .trim_start()
            .chars()
            .take_while(|c| c.is_ascii_digit() || *c == '.')
            .collect();
        t.parse().unwrap()
    };
    (first("black_end:"), first("silence_end:"))
}
/// Black and silent, except for a flash with a beep from 5 to 6 seconds.
fn flash(l: &Lab, name: &str) -> PathBuf {
    l.make(
        name,
        &[
            "-f",
            "lavfi",
            "-i",
            "color=black:s=640x360:r=30:d=12,drawbox=c=white:t=fill:enable='between(t,5,6)'",
            "-f",
            "lavfi",
            "-i",
            "sine=f=1000:r=48000:d=12,volume='if(between(t,5,6),1,0)':eval=frame,volume=8",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-g",
            "60",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-ac",
            "2",
        ],
    )
}
/// Four coloured corners: red, green, blue, white.
const CORNERS: &str = "color=red:s=320x180:r=30[a];color=green:s=320x180:r=30[b];color=blue:s=320x180:r=30[c];color=white:s=320x180:r=30[d];[a][b]hstack[t];[c][d]hstack[u];[t][u]vstack";

fn detailed(l: &Lab, name: &str, secs: &str, size: &str) -> PathBuf {
    fs::write(
        l.dir.join("s.srt"),
        "1\n00:00:01,000 --> 00:00:03,000\nHello\n",
    )
    .unwrap();
    fs::write(l.dir.join("c.txt"), ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1\nSTART=0\nEND=4\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1\nSTART=4\nEND=8\ntitle=Two\n").unwrap();
    let p = l.make(
        name,
        &[
            "-f",
            "lavfi",
            "-i",
            &format!("testsrc2=s={size}:r=30:d={secs}"),
            "-f",
            "lavfi",
            "-i",
            &format!("sine=f=440:r=48000:d={secs}"),
            "-i",
            "s.srt",
            "-i",
            "c.txt",
            "-map",
            "0",
            "-map",
            "1",
            "-map",
            "2",
            "-map_metadata",
            "3",
            "-vf",
            "noise=alls=12:allf=t",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-b:v",
            "6M",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-ac",
            "2",
            "-metadata:s:a:0",
            "language=mal",
        ],
    );
    fs::remove_file(l.dir.join("s.srt")).unwrap();
    fs::remove_file(l.dir.join("c.txt")).unwrap();
    p
}
fn view(l: &Lab, p: &Path, op: Operation) -> PlanView {
    l.core
        .plan(&[l.req(p, op)])
        .remove(0)
        .unwrap_or_else(|e| panic!("{e:?}"))
}

#[test]
fn a_convert_and_compress() {
    let mut l = Lab::new("video-a");
    let src = detailed(&l, "Größe ’quoted’ 100% film.mkv", "12", "1280x720");
    let hdr = l.make("hdr.mkv", &[
        "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=2", "-vf",
        "format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc", "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error",
    ]);
    l.watch();

    // Nothing to do, and copying into another container without touching the video.
    assert!(view(&l, &src, recipe(|r| r.container = "mkv".into()))
        .blocked
        .is_some());
    let (p, _) = l.run(l.req(&src, recipe(|r| r.container = "ts".into())));
    assert_eq!(l.info(&p).container, "mpegts");
    let v = view(&l, &src, recipe(|_| {}));
    assert!(
        !v.copy || v.changes[0].contains("Copy video"),
        "{:?}",
        v.changes
    );
    let (p, i) = l.run(l.req(&src, recipe(|_| {})));
    assert_eq!(packets(&p, "0:v"), packets(&src, "0:v"));
    assert_eq!(
        (i.chapters, codecs(&i)),
        (2, vec!["h264", "aac", "mov_text"])
    );

    // Quality mode in every other container.
    for (container, family, sound) in [
        ("webm", "vp9", "opus"),
        ("mkv", "av1", "aac"),
        ("avi", "mpeg4", "mp3"),
        ("mov", "prores", "aac"),
        ("ts", "hevc", "aac"),
    ] {
        let (_, i) = l.run(l.req(
            &src,
            recipe(|r| {
                r.container = container.into();
                r.encode.copy = false;
                r.encode.speed = 5;
                r.encode.family = family.into();
                r.edit.resize = Some(Resize {
                    kind: "short".into(),
                    value: 360,
                    ..Default::default()
                });
            }),
        ));
        assert_eq!(&codecs(&i)[..2], [family, sound], "{container}");
        assert_eq!(
            (i.streams[0].width, i.streams[0].height),
            (Some(640), Some(360))
        );
        near(i.duration, 12.0);
    }
    // Target size, two passes, with three encoders.
    for family in ["h264", "hevc", "vp9"] {
        let op = recipe(|r| {
            r.encode.copy = false;
            r.encode.family = family.into();
            (r.encode.mode, r.encode.target) = ("size".into(), 3e6);
        });
        let v = view(&l, &src, op.clone());
        assert!(v.video.unwrap().two_pass && v.command.lines().count() == 2);
        let (p, i) = l.run(l.req(&src, op));
        let n = fs::metadata(&p).unwrap().len() as f64;
        println!("target 3.00 MB {family}: {:.2} MB", n / 1e6);
        assert!((2.4e6..3.06e6).contains(&n), "{family} {n}");
        near(i.duration, 12.0);
    }
    let v = view(
        &l,
        &src,
        recipe(|r| {
            r.encode.copy = false;
            (r.encode.mode, r.encode.target) = ("size".into(), 8e4);
        }),
    );
    assert!(v.blocked.unwrap().contains("too small"));
    let v = view(
        &l,
        &src,
        recipe(|r| {
            r.encode.copy = false;
            (r.encode.mode, r.encode.target) = ("size".into(), 6e5);
        }),
    );
    assert!(
        v.video.unwrap().suggest.is_some_and(|s| s < 720),
        "a low bitrate should suggest a smaller picture"
    );

    // Advanced settings are checked before anything runs.
    let bad = l.core.plan(&[l.req(
        &src,
        recipe(|r| {
            r.encode.copy = false;
            r.encode.tier = "3.0".into();
        }),
    )]);
    assert!(bad[0].as_ref().unwrap_err().message.contains("Level 3.0"));
    let bad = l.core.plan(&[l.req(
        &src,
        recipe(|r| {
            r.container = "webm".into();
            r.encode.copy = false;
        }),
    )]);
    assert!(bad[0].is_err());
    let (_, i) = l.run(l.req(
        &src,
        recipe(|r| {
            r.encode.copy = false;
            (r.encode.profile, r.encode.tier, r.encode.fps) = ("main".into(), "4.0".into(), 24.0);
            r.sound = Sound {
                mode: "none".into(),
                ..Default::default()
            };
        }),
    ));
    assert_eq!(
        (i.streams[0].profile.as_deref(), i.streams[0].fps),
        (Some("Main"), Some(24.0))
    );
    assert!(!i.has(Kind::Audio));

    // HDR stays HDR where it can, and is converted with a warning where it can't.
    for (family, kept) in [("hevc", true), ("av1", true), ("h264", false)] {
        let op = recipe(|r| {
            r.encode.copy = false;
            r.encode.family = family.into();
        });
        assert_eq!(
            view(&l, &hdr, op.clone())
                .warnings
                .iter()
                .any(|w| w.contains("HDR")),
            !kept
        );
        let (_, i) = l.run(l.req(&hdr, op));
        assert_eq!(i.streams[0].hdr.is_some(), kept, "{family}");
        assert_eq!(i.streams[0].depth, Some(if kept { 10 } else { 8 }));
    }

    // Graphics card, when this computer has a working one.
    for h in l.core.hardware().unwrap() {
        println!("{} works: {}, 10-bit: {}", h.id, h.works, h.ten_bit);
        let op = recipe(|r| {
            r.encode.copy = false;
            (r.encode.processor, r.encode.family) = (h.api.clone(), h.family.clone());
        });
        if h.works {
            let t = Instant::now();
            let (_, i) = l.run(l.req(&src, op));
            println!("  12 s of 720p in {:.1} s", t.elapsed().as_secs_f64());
            assert_eq!(i.streams[0].codec, h.family);
        } else {
            assert!(l.core.plan(&[l.req(&src, op)])[0].is_err());
        }
    }
    l.finish();
}

#[test]
fn b_combined_edits() {
    let mut l = Lab::new("video-b");
    let film = flash(&l, "flash.mp4");
    let corners = l.make(
        "corners.mp4",
        &[
            "-f",
            "lavfi",
            "-i",
            CORNERS,
            "-t",
            "3",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
        ],
    );
    // A phone video: stored sideways, with a note for players to turn it.
    let phone = l.make(
        "phone.mp4",
        &[
            "-display_rotation",
            "-90",
            "-i",
            "corners.mp4",
            "-c",
            "copy",
        ],
    );
    let wide = l.make(
        "wide pixels.mkv",
        &[
            "-f",
            "lavfi",
            "-i",
            CORNERS,
            "-t",
            "2",
            "-vf",
            "scale=720:576,setsar=64/45",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
        ],
    );
    l.watch();

    // Cut, crop, turn, resize, speed and compress in one encode.
    let op = recipe(|r| {
        r.segments = vec![Segment {
            start: 3.0,
            end: 9.0,
        }];
        r.speed = 2.0;
        r.edit = Edit {
            crop: Some(Rect {
                x: 80,
                y: 0,
                w: 480,
                h: 360,
            }),
            rotate: 90,
            resize: Some(Resize {
                kind: "box".into(),
                width: 270,
                height: 480,
                mode: "pad".into(),
                ..Default::default()
            }),
            ..Default::default()
        };
        (r.encode.mode, r.encode.kbps) = ("bitrate".into(), 600.0);
    });
    let v = view(&l, &film, op.clone());
    println!("{:#?}", v.changes);
    assert_eq!(
        v.command.matches("libx264").count(),
        2,
        "one encode, in two passes"
    );
    let (p, i) = l.run(l.req(&film, op));
    assert_eq!(
        (i.streams[0].width, i.streams[0].height),
        (Some(270), Some(480))
    );
    near(i.duration, 3.0);
    let (v, a) = onsets(&p);
    println!("combined: flash {v:.3} beep {a:.3}, expected 1.000");
    assert!((v - 1.0).abs() < 0.05 && (a - 1.0).abs() < 0.05);

    // Slow motion, and several parts in a different order.
    let (p, i) = l.run(l.req(
        &film,
        recipe(|r| {
            r.segments = vec![
                Segment {
                    start: 8.0,
                    end: 10.0,
                },
                Segment {
                    start: 4.5,
                    end: 6.5,
                },
                Segment {
                    start: 0.0,
                    end: 1.0,
                },
            ];
            r.speed = 0.5;
            r.container = "mkv".into();
        }),
    ));
    near(i.duration, 10.0);
    let (v, a) = onsets(&p);
    println!("parts at half speed: flash {v:.3} beep {a:.3}, expected 5.000");
    assert!((v - 5.0).abs() < 0.07 && (a - 5.0).abs() < 0.07);

    // A precise cut keeps the audio untouched and in time.
    let (p, i) = l.run(l.req(
        &film,
        recipe(|r| {
            r.segments = vec![Segment {
                start: 4.1,
                end: 8.0,
            }]
        }),
    ));
    near(i.duration, 3.9);
    let (v, a) = onsets(&p);
    println!("precise cut, copied audio: flash {v:.3} beep {a:.3}, expected 0.900");
    assert!((v - 0.9).abs() < 0.05 && (a - 0.9).abs() < 0.05);

    // Orientation: the phone video shows blue, red, white, green clockwise from the top left.
    let i = l.info(&phone);
    assert_eq!(
        (
            i.streams[0].rotation,
            i.streams[0].view_width,
            i.streams[0].view_height
        ),
        (90, Some(360), Some(640))
    );
    let half = |f: &mut Recipe| f.encode.copy = false;
    let (p, i) = l.run(l.req(&phone, recipe(half)));
    assert_eq!(
        (
            i.streams[0].width,
            i.streams[0].height,
            i.streams[0].rotation
        ),
        (Some(360), Some(640), 0)
    );
    close(spot(&p, 1.0, 0.25, 0.25), BLUE);
    close(spot(&p, 1.0, 0.75, 0.25), RED);
    let (p, i) = l.run(l.req(&phone, recipe(|r| r.edit.rotate = 270)));
    assert_eq!(
        (i.streams[0].width, i.streams[0].height),
        (Some(640), Some(360))
    );
    close(spot(&p, 1.0, 0.25, 0.25), RED);
    close(spot(&p, 1.0, 0.75, 0.75), WHITE);
    let (p, _) = l.run(l.req(
        &corners,
        recipe(|r| {
            (r.edit.flip_h, r.edit.rotate) = (true, 180);
            r.edit.resize = Some(Resize {
                kind: "percent".into(),
                value: 50,
                ..Default::default()
            });
        }),
    ));
    // Turned upside down, then mirrored: the bottom row comes first, left side stays left.
    close(spot(&p, 1.0, 0.25, 0.25), BLUE);
    close(spot(&p, 1.0, 0.75, 0.75), GREEN);
    // Crop to the green corner only.
    let (p, _) = l.run(l.req(
        &corners,
        recipe(|r| {
            r.edit.crop = Some(Rect {
                x: 320,
                y: 0,
                w: 320,
                h: 180,
            })
        }),
    ));
    close(spot(&p, 1.0, 0.1, 0.9), GREEN);
    // Wide pixels become square only when the picture is edited.
    assert_eq!(l.info(&wide).streams[0].view_width, Some(1024));
    let (_, i) = l.run(l.req(
        &wide,
        recipe(|r| {
            r.edit.resize = Some(Resize {
                kind: "short".into(),
                value: 1080,
                ..Default::default()
            })
        }),
    ));
    assert_eq!(
        (i.streams[0].width, i.streams[0].height, i.streams[0].sar),
        (Some(1024), Some(576), None),
        "no enlarging by default"
    );
    let (_, i) = l.run(l.req(&wide, recipe(half)));
    assert!(i.streams[0].width == Some(720) && i.streams[0].sar.is_some());
    // Fill crops the overflow.
    let (_, i) = l.run(l.req(
        &corners,
        recipe(|r| {
            r.edit.resize = Some(Resize {
                kind: "box".into(),
                width: 200,
                height: 200,
                mode: "fill".into(),
                ..Default::default()
            })
        }),
    ));
    assert_eq!(
        (i.streams[0].width, i.streams[0].height),
        (Some(200), Some(200))
    );
    l.finish();
}

#[test]
fn c_fast_cut_and_merge() {
    let mut l = Lab::new("video-c");
    let film = flash(&l, "it's a flash.mp4");
    let ts = l.make("flash.ts", &["-i", "it's a flash.mp4", "-c", "copy"]);
    let part = |n: &str, src: &str, len: &str| {
        l.make(
            n,
            &[
                "-f",
                "lavfi",
                "-i",
                src,
                "-f",
                "lavfi",
                "-i",
                "sine=f=500:r=48000",
                "-t",
                len,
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
    };
    let one = part("one's.mp4", "testsrc2=s=640x360:r=30", "4");
    let two = part("two.mp4", "testsrc2=s=640x360:r=30,hflip", "3");
    let tall = l.make(
        "tall silent.mkv",
        &[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=360x640:r=25:d=2",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
        ],
    );
    l.watch();

    // Keyframes are 2 s apart, so a cut at 3.2 begins at 2.0.
    for src in [&film, &ts] {
        let op = recipe(|r| {
            r.container = if src == &ts {
                "ts".into()
            } else {
                "mp4".into()
            };
            r.precise = false;
            r.segments = vec![Segment {
                start: 3.2,
                end: 9.0,
            }];
        });
        let v = view(&l, src, op.clone());
        let w = v.video.unwrap();
        println!("fast cut starts at {:?}: {:?}", w.starts, v.warnings);
        assert!(v.copy && !w.encodes && (w.starts[0] - 2.0).abs() < 0.05);
        assert!(v.warnings.iter().any(|w| w.contains("keyframe")));
        let (p, i) = l.run(l.req(src, op));
        near(i.duration, 7.0);
        let (v, a) = onsets(&p);
        println!("  flash {v:.3} beep {a:.3}, expected 3.000");
        assert!((v - 3.0).abs() < 0.3 && (a - v).abs() < 0.08);
    }
    // Copied packets are the very same ones as in the source.
    let list = |f: &Path| {
        let o = Command::new(&engine().ffprobe)
            .args([
                "-v",
                "error",
                "-show_data_hash",
                "md5",
                "-select_streams",
                "v:0",
                "-show_entries",
                "packet=data_hash",
                "-of",
                "csv=p=0",
            ])
            .arg(f)
            .output()
            .unwrap();
        String::from_utf8(o.stdout)
            .unwrap()
            .lines()
            .map(|l| l.trim_matches(',').to_string())
            .collect::<Vec<_>>()
    };
    let all = list(&film);
    let cut = list(
        &fs::read_dir(l.out())
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .find(|p| p.extension().is_some_and(|x| x == "mp4"))
            .unwrap(),
    );
    assert!(
        cut.len() >= 208 && all[60..].starts_with(&cut),
        "{} packets",
        cut.len()
    );
    // Several fast parts.
    let (p, i) = l.run(l.req(
        &film,
        recipe(|r| {
            r.precise = false;
            r.segments = vec![
                Segment {
                    start: 8.0,
                    end: 10.0,
                },
                Segment {
                    start: 4.0,
                    end: 8.0,
                },
            ];
        }),
    ));
    near(i.duration, 6.0);
    let (v, a) = onsets(&p);
    println!("two fast parts: flash {v:.3} beep {a:.3}, expected 3.000");
    assert!((v - 3.0).abs() < 0.12 && (a - v).abs() < 0.1);

    // Matching files join without encoding, packet for packet.
    let join = |others: &[&Path], c: &str| Operation::Merge {
        others: others.iter().map(|p| p.to_str().unwrap().into()).collect(),
        container: c.into(),
        encode: Encode {
            speed: 4,
            processor: "cpu".into(),
            ..Default::default()
        },
        sound: Sound::default(),
        width: 0,
        height: 0,
    };
    let v = view(&l, &one, join(&[&two], "mp4"));
    assert!(v.copy, "{:?}", v.quality);
    let (p, i) = l.run(l.req(&one, join(&[&two], "mp4")));
    near(i.duration, 7.0);
    // Joining repeats the stream header in the first packet of each file. Every other packet is identical.
    let (made, from) = (list(&p), [list(&one), list(&two)].concat());
    assert_eq!(made.len(), from.len());
    assert!(made.iter().zip(&from).filter(|(a, b)| a != b).count() <= 2);
    // Different size, rate and no sound: everything is converted to match the first.
    let v = view(&l, &one, join(&[&tall, &film], "mp4"));
    println!("{}\n{:#?}", v.quality.text, v.changes);
    assert!(!v.copy && v.quality.text.contains("picture size"));
    let (p, i) = l.run(l.req(&one, join(&[&tall, &film], "mp4")));
    near(i.duration, 18.0);
    assert_eq!(
        (i.streams[0].width, i.streams[0].height),
        (Some(640), Some(360))
    );
    // The beep of the last file must still match its flash after a silent clip. Ignore the tone of the first.
    let tail = l.out().join("tail.mp4");
    ff(
        &l.dir,
        &[
            "-ss",
            "6",
            "-i",
            p.to_str().unwrap(),
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-vf",
            "eq=brightness=0",
            tail.to_str().unwrap(),
        ],
    );
    let (v, a) = onsets(&tail);
    println!("joined: flash {v:.3} beep {a:.3}, expected 5.000");
    assert!((v - 5.0).abs() < 0.08 && (a - 5.0).abs() < 0.08);
    l.finish();
}

#[test]
fn d_previews_and_pictures() {
    let mut l = Lab::new("video-d");
    let src = l.make(
        "clip.mkv",
        &[
            "-f",
            "lavfi",
            "-i",
            CORNERS,
            "-f",
            "lavfi",
            "-i",
            "sine=f=500",
            "-t",
            "14",
            "-c:v",
            "libx265",
            "-preset",
            "ultrafast",
            "-x265-params",
            "log-level=error",
            "-c:a",
            "flac",
        ],
    );
    l.watch();
    let path = src.to_str().unwrap();
    let jpeg = |b: &[u8]| b.starts_with(&[0xff, 0xd8]) && b.len() > 500;
    assert!(jpeg(&l.core.frame(path, 5.0).unwrap()));
    assert!(
        jpeg(&l.core.frame(path, 99.0).unwrap()),
        "past the end shows the last frame"
    );
    assert!(jpeg(&l.core.strip(path).unwrap().unwrap()));
    // One keyframe, well before the wanted times.
    let sparse = l.make(
        "sparse.mp4",
        &[
            "-f",
            "lavfi",
            "-i",
            "testsrc=s=480x640:r=30:d=4",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
        ],
    );
    let sparse = sparse.to_str().unwrap();
    assert!(jpeg(&l.core.thumbnail(sparse).unwrap().unwrap()));
    assert!(jpeg(&l.core.strip(sparse).unwrap().unwrap()));
    let t = Instant::now();
    let c = l.core.chunk(path, 1).unwrap();
    println!("10 s preview clip in {:.2} s", t.elapsed().as_secs_f64());
    assert_eq!(c, l.core.chunk(path, 1).unwrap(), "kept for the next time");
    let i = l.info(&c);
    assert_eq!(codecs(&i), ["h264", "aac"]);
    near(i.duration, 4.0);

    // A sample uses the planned settings and never touches the output folder.
    let r = l.req(
        &src,
        recipe(|r| {
            r.encode.copy = false;
            r.edit.rotate = 90;
        }),
    );
    let s = l.core.sample(&r, 4.0, 5.0).unwrap();
    println!("{s:?}");
    assert!(
        (s.width, s.height) == (360, 640)
            && (s.seconds - 5.0).abs() < 0.1
            && s.estimate > s.size as f64 * 2.0
    );
    let two = l.core.compare(2.0).unwrap();
    assert!(two.iter().all(|b| jpeg(b)));
    let g = l
        .core
        .sample(
            &l.req(
                &src,
                recipe(|r| {
                    r.container = "gif".into();
                    r.edit.resize = Some(Resize {
                        kind: "box".into(),
                        width: 160,
                        mode: "fit".into(),
                        ..Default::default()
                    });
                }),
            ),
            0.0,
            5.0,
        )
        .unwrap();
    assert!(g.path.ends_with(".gif") && g.width == 160);
    let folder = c.parent().unwrap().to_path_buf();
    l.core.close_preview();
    assert!(!folder.exists(), "preview files are removed");

    let (_, i) = l.run_picture(l.req(
        &src,
        recipe(|r| {
            r.container = "gif".into();
            r.segments = vec![Segment {
                start: 1.0,
                end: 3.0,
            }];
            r.encode.fps = 12.0;
            r.gif_colors = 64;
            r.edit.resize = Some(Resize {
                kind: "box".into(),
                width: 200,
                mode: "fit".into(),
                ..Default::default()
            });
        }),
    ));
    assert_eq!((codecs(&i), i.streams[0].width), (vec!["gif"], Some(200)));
    near(i.duration, 2.0);

    let shot = |mode: &str, start: f64, end: f64, every: f64, format: &str| Operation::Frames {
        edit: Edit::default(),
        mode: mode.into(),
        start,
        end,
        every,
        format: format.into(),
        quality: 85,
    };
    let (p, i) = l.run_picture(l.req(&src, shot("one", 3.5, 0.0, 0.0, "png")));
    assert_eq!(
        (codecs(&i), p.file_name().unwrap().to_str().unwrap()),
        (vec!["png"], "clip - 0.03.5.png")
    );
    close(spot(&p, 0.0, 0.75, 0.25), GREEN);
    for (op, n) in [
        (shot("every", 0.0, 0.0, 5.0, "jpg"), 3),
        (shot("all", 2.0, 3.0, 0.0, "webp"), 30),
        (shot("every", 1.0, 3.0, 0.5, "png"), 4),
    ] {
        assert_eq!(view(&l, &src, op.clone()).images, Some(n));
        let id = l.core.start(vec![l.req(&src, op)]).unwrap().ids[0];
        let j = l.wait(id);
        assert_eq!(j.status, Status::Completed, "{:?}", j.error);
        let d = l.core.result(id).unwrap();
        let found = fs::read_dir(&d).unwrap().count() as u64;
        assert!(
            d.is_dir() && found.abs_diff(n) <= 1,
            "{found} of {n} in {}",
            d.display()
        );
    }
    assert!(
        l.out().join("clip - frames (2)").is_dir(),
        "folders never merge into existing ones"
    );
    let v = view(&l, &src, shot("all", 0.0, 0.0, 0.0, "png"));
    assert!(v.images.unwrap() == 420);
    l.finish();
}

#[test]
fn e_video_failures() {
    let mut l = Lab::new("video-e");
    let src = detailed(&l, "long.mkv", "40", "1280x720");
    l.watch();
    let mut s = l.core.settings();
    s.concurrency = 2;
    l.core.save_settings(s).unwrap();
    let slow = |f: fn(&mut Recipe)| {
        recipe(move |r| {
            r.encode.copy = false;
            r.encode.speed = 1;
            (r.encode.mode, r.encode.target) = ("size".into(), 8e6);
            f(r);
        })
    };
    // Two encodes queue behind each other while a light job passes them.
    let ids = l
        .core
        .start(vec![
            l.req(&src, slow(|_| {})),
            l.req(&src, slow(|r| r.encode.family = "hevc".into())),
            l.req(&src, Operation::Remove { tracks: vec![1] }),
        ])
        .unwrap()
        .ids;
    assert_eq!(l.wait(ids[2]).status, Status::Completed);
    assert_eq!(
        (l.job(ids[0]).status, l.job(ids[1]).status),
        (Status::Processing, Status::Waiting)
    );
    assert!(temps(&l.out()) >= 2, "a temporary file and a work folder");
    l.core.cancel(ids[0]);
    assert_eq!(l.wait(ids[0]).status, Status::Cancelled);
    l.wait_for(ids[1], Status::Processing);
    // Closing the app stops everything and cleans up.
    l.core.cancel_all();
    for id in &ids {
        l.wait(*id);
    }
    let t = Instant::now();
    while temps(&l.out()) > 0 && t.elapsed() < Duration::from_secs(5) {
        sleep(Duration::from_millis(50));
    }
    assert_eq!(temps(&l.out()), 0);

    // Invalid requests are refused before a job exists.
    for op in [
        recipe(|r| {
            r.segments = vec![Segment {
                start: 5.0,
                end: 2.0,
            }]
        }),
        recipe(|r| r.speed = 0.0),
        recipe(|r| {
            r.edit.crop = Some(Rect {
                x: 1275,
                y: 0,
                w: 400,
                h: 400,
            })
        }),
        recipe(|r| r.edit.rotate = 45),
        recipe(|r| r.container = "exe".into()),
        Operation::Frames {
            edit: Edit::default(),
            mode: "every".into(),
            start: 0.0,
            end: 0.0,
            every: 0.0,
            format: "png".into(),
            quality: 80,
        },
    ] {
        assert!(l.core.start(vec![l.req(&src, op)]).is_err());
    }
    // A graphics encoder that passes the check but fails in use: the CPU finishes the job and says so.
    let e = l.core.engine(false).unwrap();
    let broken = mediakit_lib::engine::hw::Hardware {
        id: "av1_nvenc".into(),
        api: "nvenc".into(),
        family: "av1".into(),
        works: true,
        ten_bit: false,
    };
    if e.encoders.contains("av1_nvenc") && e.hardware.set(vec![broken]).is_ok() {
        let op = |p: &str| {
            let p = p.to_string();
            recipe(move |r| {
                r.encode = Encode {
                    copy: false,
                    processor: p,
                    family: "av1".into(),
                    speed: 5,
                    ..Default::default()
                };
                r.segments = vec![Segment {
                    start: 0.0,
                    end: 2.0,
                }];
            })
        };
        let id = l.core.start(vec![l.req(&src, op("auto"))]).unwrap().ids[0];
        let j = l.wait(id);
        println!("{:?} {:?} {:?}", j.status, j.warning, j.error);
        assert!(j.status == Status::Completed && j.warning.unwrap().message.contains("CPU"));
        let id = l.core.start(vec![l.req(&src, op("nvenc"))]).unwrap().ids[0];
        let j = l.wait(id);
        assert!(j.status == Status::Failed && j.error.unwrap().message.contains("Choose CPU"));
    }
    l.finish();
}
