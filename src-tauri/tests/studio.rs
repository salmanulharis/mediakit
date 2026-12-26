//! Audio, subtitle and track scenarios. Every file is generated here.
//! Run with: cargo test --test studio -- --test-threads 2
mod common;
use common::*;
use mediakit_lib::engine::audio::Raw;

fn text(f: &Path) -> String {
    f.to_str().unwrap().into()
}
fn seg(start: f64, end: f64) -> Segment {
    Segment { start, end }
}
fn edit(audio: AudioOpts, segments: Vec<Segment>, f: impl FnOnce(&mut Fx)) -> Operation {
    let mut fx = Fx::default();
    f(&mut fx);
    Operation::Audio {
        track: 0,
        segments,
        mute: false,
        timeline: true,
        fx,
        audio,
        into: false,
        part: None,
    }
}
/// Decoded sound as mono samples at 8 kHz.
fn pcm(f: &Path, map: &str, filter: &str) -> Vec<f64> {
    let o = Command::new(&engine().ffmpeg)
        .args(["-v", "error", "-nostdin", "-i"])
        .arg(f)
        .args(["-map", map, "-af"])
        .arg(format!("aresample=async=1:first_pts=0,{filter}"))
        .args(["-ac", "1", "-ar", "8000", "-f", "s16le", "-"])
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    o.stdout
        .as_chunks::<2>()
        .0
        .iter()
        .map(|b| f64::from(i16::from_le_bytes(*b)) / 32768.0)
        .collect()
}
/// Average level in dB between two times.
fn level(s: &[f64], from: f64, to: f64) -> f64 {
    let v = &s[(from * 8000.0) as usize..((to * 8000.0) as usize).min(s.len())];
    10.0 * (v.iter().map(|x| x * x).sum::<f64>() / v.len() as f64 + 1e-12).log10()
}
/// Strength of one tone in a stretch, found by correlation.
fn tone(s: &[f64], hz: f64, from: f64, to: f64) -> f64 {
    let v = &s[(from * 8000.0) as usize..((to * 8000.0) as usize).min(s.len())];
    let (mut a, mut b) = (0.0, 0.0);
    for (i, x) in v.iter().enumerate() {
        let p = std::f64::consts::TAU * hz * i as f64 / 8000.0;
        a += x * p.cos();
        b += x * p.sin();
    }
    2.0 * (a * a + b * b).sqrt() / v.len() as f64
}
/// First moment the sound rises above a level.
fn onset(s: &[f64]) -> f64 {
    s.iter().position(|x| x.abs() > 0.02).unwrap() as f64 / 8000.0
}
fn loud(f: &Path) -> Loudness {
    let o = Command::new(&engine().ffmpeg)
        .args(["-hide_banner", "-nostats", "-nostdin", "-i"])
        .arg(f)
        .args([
            "-map",
            "0:a:0",
            "-af",
            "loudnorm=print_format=json",
            "-f",
            "null",
            "-",
        ])
        .output()
        .unwrap();
    let t = String::from_utf8_lossy(&o.stderr).into_owned();
    Raw::parse(&t[t.rfind('{').unwrap()..=t.rfind('}').unwrap()])
        .unwrap()
        .side("input")
}
fn close(a: f64, b: f64, by: f64) {
    assert!((a - b).abs() <= by, "{a} is not within {by} of {b}");
}
fn fails(l: &Lab, r: Request, why: &str) {
    match l.core.start(vec![r]) {
        Err(e) => assert!(e.message.contains(why), "{e:?}"),
        Ok(s) => {
            let j = l.wait(s.ids[0]);
            assert_eq!(j.status, Status::Failed);
            assert!(
                j.error.as_ref().unwrap().message.contains(why),
                "{:?}",
                j.error
            );
        }
    }
}

/* A. Audio editing */
#[test]
fn a_audio_editing() {
    let mut l = Lab::new("studio-a");
    // A different tone each second, with silence at 0-1, 4-6 and 9-10.
    let wav = l.make("tones & more.wav", &["-f", "lavfi", "-i", "aevalsrc='if(between(t,1,4)+between(t,6,9),0.2*sin(2*PI*t*(200+100*floor(t))),0)|if(between(t,1,4)+between(t,6,9),0.1*sin(2*PI*t*(200+100*floor(t))),0)':s=44100:d=10", "-c:a", "pcm_s16le"]);
    let mp3 = l.make(
        "one's.mp3",
        &[
            "-f",
            "lavfi",
            "-i",
            "sine=500:d=5:r=44100",
            "-ac",
            "2",
            "-b:a",
            "128k",
            "-metadata",
            "title=പാട്ട്",
        ],
    );
    let mp3b = l.make(
        "two.mp3",
        &[
            "-f",
            "lavfi",
            "-i",
            "sine=900:d=4:r=44100",
            "-ac",
            "2",
            "-b:a",
            "128k",
        ],
    );
    let odd = l.make(
        "odd.flac",
        &["-f", "lavfi", "-i", "sine=1300:d=3:r=48000", "-ac", "1"],
    );
    l.watch();

    // Sample-exact parts, in order and rearranged.
    let (p, i) = l.run(l.req(
        &wav,
        edit(
            opts("wav"),
            vec![seg(1.0, 2.0), seg(3.0, 4.0), seg(6.0, 7.0)],
            |_| {},
        ),
    ));
    close(i.duration.unwrap(), 3.0, 0.005);
    let s = pcm(&p, "0:a:0", "anull");
    for (n, hz) in [300.0, 500.0, 800.0].into_iter().enumerate() {
        assert!(
            tone(&s, hz, n as f64 + 0.05, n as f64 + 0.95) > 0.1,
            "part {n}"
        );
    }
    let (p, _) = l.run(l.req(
        &wav,
        edit(opts("flac"), vec![seg(6.0, 7.0), seg(1.0, 2.0)], |_| {}),
    ));
    let s = pcm(&p, "0:a:0", "anull");
    assert!(tone(&s, 800.0, 0.1, 0.9) > 0.1 && tone(&s, 300.0, 1.1, 1.9) > 0.1);

    // Keeping the length silences instead of cutting.
    let mut op = edit(opts("wav"), vec![seg(1.5, 2.5), seg(6.0, 7.0)], |_| {});
    if let Operation::Audio { mute, .. } = &mut op {
        *mute = true;
    }
    let (p, i) = l.run(l.req(&wav, op));
    close(i.duration.unwrap(), 10.0, 0.01);
    let s = pcm(&p, "0:a:0", "anull");
    assert!(
        level(&s, 1.1, 1.45) < -80.0 && level(&s, 1.6, 2.4) > -25.0 && level(&s, 3.0, 5.9) < -80.0
    );

    // Several effects in one encode: speed, tone, volume and fades.
    let (p, i) = l.run(l.req(
        &wav,
        edit(opts("m4a"), vec![seg(1.0, 4.0)], |f| {
            (f.speed, f.gain, f.fade_in, f.fade_out, f.highpass) = (1.5, 6.0, 0.5, 0.5, 60.0);
            f.eq = vec![0.0, 0.0, 0.0, 3.0, 0.0, 0.0, -3.0, 0.0, 0.0, 0.0];
        }),
    ));
    close(i.duration.unwrap(), 2.0, 0.1);
    assert_eq!(codecs(&i), ["aac"]);
    let s = pcm(&p, "0:a:0", "anull");
    assert!(
        level(&s, 0.0, 0.1) < level(&s, 0.8, 1.2) - 10.0
            && level(&s, 1.9, 1.98) < level(&s, 0.8, 1.2) - 8.0
    );
    // Pitch stays when only the speed changes, and moves when only the pitch does.
    assert!(tone(&s, 400.0, 0.75, 1.25) > 0.1);
    let (p, i) = l.run(l.req(
        &wav,
        edit(opts("wav"), vec![seg(2.0, 3.0)], |f| f.pitch = 12.0),
    ));
    close(i.duration.unwrap(), 1.0, 0.1);
    assert!(tone(&pcm(&p, "0:a:0", "anull"), 800.0, 0.3, 0.7) > 0.08);
    let (p, i) = l.run(l.req(
        &wav,
        edit(opts("wav"), vec![seg(2.0, 3.0)], |f| {
            (f.speed, f.linked) = (2.0, true)
        }),
    ));
    close(i.duration.unwrap(), 0.5, 0.02);
    assert!(tone(&pcm(&p, "0:a:0", "anull"), 800.0, 0.1, 0.4) > 0.1);

    // Loudness is measured first, reported, and really reached.
    let id = l
        .core
        .start(vec![l.req(
            &wav,
            edit(opts("wav"), vec![seg(1.0, 4.0), seg(6.0, 9.0)], |f| {
                f.normalize = "loudness".into();
                (f.lufs, f.range, f.peak) = (-16.0, 20.0, -1.0);
            }),
        )])
        .unwrap()
        .ids[0];
    let j = l.wait(id);
    assert_eq!(j.status, Status::Completed, "{:?}", j.error);
    let r = j.report.unwrap();
    let got = loud(&l.core.result(id).unwrap());
    println!(
        "loudness before {:?}, reported {:?}, measured again {got:?}",
        r.before, r.after
    );
    close(got.lufs, -16.0, 0.5);
    assert!(got.peak <= -0.7 && !r.dynamic);
    close(r.after.unwrap().lufs, got.lufs, 0.3);
    let (p, _) = l.run(l.req(
        &wav,
        edit(opts("wav"), vec![], |f| f.normalize = "peak".into()),
    ));
    close(loud(&p).peak, -1.0, 0.3);
    // A strong boost is held back instead of clipping.
    let (p, _) = l.run(l.req(&wav, edit(opts("wav"), vec![], |f| f.gain = 30.0)));
    let top = pcm(&p, "0:a:0", "anull")
        .iter()
        .fold(0.0, |a: f64, b| a.max(b.abs()));
    assert!(loud(&p).peak < 0.0 && top > 0.3, "{top}");
    fails(
        &l,
        l.req(
            &wav,
            edit(opts("wav"), vec![seg(4.2, 5.8)], |f| {
                f.normalize = "peak".into()
            }),
        ),
        "no sound to normalize",
    );

    // Channels, reverse, echo, dynamics and noise tools all run in this FFmpeg.
    let (p, i) = l.run(l.req(
        &wav,
        edit(opts("wav"), vec![seg(1.0, 3.0)], |f| {
            (
                f.reverse, f.layout, f.echo, f.compress, f.denoise, f.deess, f.even,
            ) = (true, "left".into(), 200.0, true, 6.0, 0.3, 0.3);
        }),
    ));
    assert_eq!(i.streams[0].channels, Some(1));
    assert!(tone(&pcm(&p, "0:a:0", "anull"), 400.0, 0.1, 0.9) > 0.05);
    let (p, _) = l.run(l.req(
        &wav,
        edit(opts("wav"), vec![], |f| {
            (f.layout, f.balance) = ("swap".into(), -1.0)
        }),
    ));
    assert!(level(&pcm(&p, "0:a:0", "pan=mono|c0=c1"), 1.0, 4.0) < -80.0);

    // Silence: found, removed with a known length, even with very many parts.
    let q = l.core.silences(&text(&wav), 0, -50.0, 0.5).unwrap();
    assert_eq!(q.len(), 3);
    for (a, b) in q.iter().zip([(0.0, 1.0), (4.0, 6.0), (9.0, 10.0)]) {
        close(a.start, b.0, 0.02);
        close(a.end, b.1, 0.02);
    }
    let many: Vec<_> = (0..600)
        .map(|n| seg(n as f64 / 100.0 + 1.0, n as f64 / 100.0 + 1.0055))
        .collect();
    let (_, i) = l.run(l.req(&wav, edit(opts("wav"), many, |_| {})));
    close(i.duration.unwrap(), 3.3, 0.05);

    // Copying, separate parts, and joining.
    let (p, i) = l.run(l.req(&mp3, edit(opts("original"), vec![seg(1.0, 3.0)], |_| {})));
    assert!(i.name.ends_with(".mp3") && p.exists());
    close(i.duration.unwrap(), 2.0, 0.1);
    for n in 0..2 {
        let mut op = edit(opts("wav"), vec![seg(1.0, 2.0), seg(6.0, 8.0)], |_| {});
        if let Operation::Audio { part, .. } = &mut op {
            *part = Some(n);
        }
        let mut r = l.req(&wav, op);
        r.label_track = true;
        let (_, i) = l.run(r);
        assert!(i.name.contains(&format!("part {}", n + 1)), "{}", i.name);
        close(i.duration.unwrap(), f64::from(n + 1), 0.01);
    }
    let join = |others: Vec<&PathBuf>, crossfade, gap, f: &str| Operation::Join {
        others: others.into_iter().map(|p| text(p)).collect(),
        crossfade,
        gap,
        audio: opts(f),
    };
    let r = l.req(&mp3, join(vec![&mp3b], 0.0, 0.0, "original"));
    assert!(
        l.core.plan(std::slice::from_ref(&r))[0]
            .as_ref()
            .unwrap()
            .copy
    );
    let (p, i) = l.run(r);
    close(i.duration.unwrap(), 9.0, 0.2);
    let s = pcm(&p, "0:a:0", "anull");
    assert!(tone(&s, 500.0, 3.0, 4.5) > 0.05 && tone(&s, 900.0, 6.0, 8.0) > 0.05);
    let (p, i) = l.run(l.req(&mp3, join(vec![&odd, &wav], 0.0, 1.5, "wav")));
    close(i.duration.unwrap(), 5.0 + 1.5 + 3.0 + 1.5 + 10.0, 0.1);
    assert!(level(&pcm(&p, "0:a:0", "anull"), 5.3, 6.2) < -80.0);
    let (_, i) = l.run(l.req(&mp3, join(vec![&odd], 1.0, 0.0, "flac")));
    close(i.duration.unwrap(), 7.0, 0.1);

    // Listening gives exact lengths, with the same effects as the export.
    let hear = |fx: Fx, ranges: Vec<Segment>| {
        l.core
            .listen(
                &Listen::Edit {
                    path: text(&wav),
                    track: 0,
                    fx: Box::new(fx),
                    mask: vec![],
                    whole: ranges.clone(),
                    ranges,
                    at: 0.0,
                    total: 2.0,
                },
                "listen",
            )
            .unwrap()
    };
    assert_eq!(
        hear(Fx::default(), vec![seg(1.0, 2.0), seg(6.0, 7.0)]).len(),
        2 * 48000 * 4
    );
    let b = hear(
        Fx {
            normalize: "loudness".into(),
            speed: 2.0,
            gain: -3.0,
            ..Default::default()
        },
        vec![seg(1.0, 3.0)],
    );
    close(b.len() as f64 / 4.0 / 48000.0, 1.0, 0.03);
    let w = l.core.wave(&text(&wav), 0, 0.0, 10.0, 100).unwrap();
    assert!(
        w.done && w.data.len() == 200 && w.data[2 * 5] < 20 && w.data[2 * 20] > 200,
        "{:?}",
        &w.data[..60]
    );
    let w = l.core.wave(&text(&wav), 0, 0.99, 1.01, 200).unwrap();
    assert!(w.data[2 * 20] < 20 && w.data[2 * 150] > 100);
    l.core.close_preview();
    l.finish();
}

/* B. Mixing and dubbing */
#[test]
fn b_mixing_and_dubbing() {
    let mut l = Lab::new("studio-b");
    // The original sound starts 1.5 seconds late.
    let v = l.make(
        "film's.mkv",
        &[
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=320x180:r=25:d=10",
            "-itsoffset",
            "1.5",
            "-f",
            "lavfi",
            "-i",
            "sine=300:d=8:r=48000",
            "-map",
            "0",
            "-map",
            "1",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-c:a",
            "aac",
            "-metadata:s:a:0",
            "language=eng",
        ],
    );
    let dub = l.make(
        "ഡബ്ബ്.wav",
        &[
            "-f",
            "lavfi",
            "-i",
            "sine=1000:d=10:r=48000",
            "-af",
            "volume='between(t,2,4)':eval=frame",
        ],
    );
    let music = l.make(
        "music.mp3",
        &["-f", "lavfi", "-i", "sine=2000:d=20:r=44100", "-ac", "2"],
    );
    l.watch();
    let info = l.info(&v);
    let a = info.of(Kind::Audio).next().unwrap().index;
    close(info.streams[a as usize].start, 1.5, 0.05);

    // Extraction that lines up with the picture.
    let (p, i) = l.run(l.req(
        &v,
        Operation::Extract {
            track: a,
            audio: opts("wav"),
            timeline: true,
        },
    ));
    close(i.duration.unwrap(), 10.0, 0.02);
    close(onset(&pcm(&p, "0:a:0", "anull")), 1.5, 0.05);
    let (p, i) = l.run(l.req(
        &v,
        Operation::Extract {
            track: a,
            audio: opts("wav"),
            timeline: false,
        },
    ));
    close(i.duration.unwrap(), 8.0, 0.1);
    assert!(onset(&pcm(&p, "0:a:0", "anull")) < 0.05);

    let own = MixTrack {
        path: text(&v),
        stream: a,
        lang: "eng".into(),
        ..Default::default()
    };
    let new = MixTrack {
        path: text(&dub),
        stream: 0,
        lang: "mal".into(),
        title: "മലയാളം".into(),
        ..Default::default()
    };
    let run = |tracks: Vec<MixTrack>, audio: &str, f: &dyn Fn(&mut Mixer)| {
        let mut mix = Mixer {
            tracks,
            protect: true,
            output: "video".into(),
            ..Default::default()
        };
        f(&mut mix);
        l.run(l.req(
            &v,
            Operation::Mix {
                mix,
                audio: opts(audio),
            },
        ))
    };
    let picture = packets(&v, "0:v");

    // Dub as a new default track, moved without re-encoding. The original stays.
    let (p, i) = run(
        vec![
            own.clone(),
            MixTrack {
                offset_ms: 500,
                ..new.clone()
            },
        ],
        "original",
        &|m| (m.output, m.default_track) = ("tracks".into(), 1),
    );
    assert_eq!(codecs(&i), ["h264", "aac", "pcm_s16le"]);
    let t: Vec<_> = i.of(Kind::Audio).collect();
    assert_eq!(
        (
            t[0].is_default,
            t[1].is_default,
            t[1].lang.as_deref(),
            t[1].title.as_deref()
        ),
        (false, true, Some("mal"), Some("മലയാളം"))
    );
    assert_eq!(packets(&p, "0:v"), picture);
    close(onset(&pcm(&p, "0:a:1", "anull")), 2.5, 0.03);
    close(onset(&pcm(&p, "0:a:0", "anull")), 1.5, 0.05);
    // An earlier start drops what would fall before the video.
    let (p, i) = run(
        vec![MixTrack {
            offset_ms: -1000,
            ..new.clone()
        }],
        "original",
        &|m| m.output = "tracks".into(),
    );
    assert_eq!(i.of(Kind::Audio).count(), 1);
    close(onset(&pcm(&p, "0:a:0", "anull")), 1.0, 0.03);

    // One mixed track, with the music lower while the dub speaks, and nothing clipped.
    let (p, i) = run(
        vec![
            MixTrack {
                mute: true,
                ..own.clone()
            },
            MixTrack {
                role: "voice".into(),
                gain: 6.0,
                ..new.clone()
            },
            MixTrack {
                path: text(&music),
                role: "music".into(),
                end: 15.0,
                fade_out: 1.0,
                ..Default::default()
            },
        ],
        "m4a",
        &|m| (m.duck, m.lang) = (12.0, "mal".into()),
    );
    assert_eq!(codecs(&i), ["h264", "aac"]);
    assert_eq!(packets(&p, "0:v"), picture);
    close(i.duration.unwrap(), 10.0, 0.1);
    let s = pcm(&p, "0:a:0", "anull");
    let (free, under) = (tone(&s, 2000.0, 0.5, 1.5), tone(&s, 2000.0, 2.5, 3.5));
    println!("music {free:.4} alone, {under:.4} under speech");
    assert!(
        under < free * 0.5 && tone(&s, 1000.0, 2.5, 3.5) > 0.1 && tone(&s, 300.0, 2.5, 3.5) < 0.005
    );
    assert!(loud(&p).peak < 0.0);

    // Solo and a sound-only mix, with a trimmed track in its place.
    let (p, i) = run(
        vec![
            own.clone(),
            MixTrack {
                solo: true,
                start: 3.0,
                end: 3.5,
                ..new.clone()
            },
        ],
        "flac",
        &|m| m.output = "audio".into(),
    );
    assert_eq!(codecs(&i), ["flac"]);
    close(onset(&pcm(&p, "0:a:0", "anull")), 3.0, 0.02);
    close(i.duration.unwrap(), 3.5, 0.05);

    // Editing one track inside the video keeps everything else.
    let mut op = edit(opts("m4a"), vec![seg(3.0, 5.0)], |f| f.gain = -6.0);
    if let Operation::Audio {
        track, mute, into, ..
    } = &mut op
    {
        (*track, *into) = (a, true);
        let r = l.req(
            &v,
            Operation::Audio {
                track: a,
                segments: vec![seg(3.0, 5.0)],
                mute: false,
                timeline: true,
                fx: Fx::default(),
                audio: opts("m4a"),
                into: true,
                part: None,
            },
        );
        fails(&l, r, "no longer match the picture");
        *mute = true;
    }
    let (p, i) = l.run(l.req(&v, op));
    assert_eq!(packets(&p, "0:v"), picture);
    close(i.duration.unwrap(), 10.0, 0.1);
    let s = pcm(&p, "0:a:0", "anull");
    assert!(level(&s, 1.6, 2.9) < -70.0 && level(&s, 3.1, 4.9) > -40.0);

    let b = l
        .core
        .listen(
            &Listen::Mix {
                mix: Mixer {
                    tracks: vec![own, new],
                    protect: true,
                    ..Default::default()
                },
                from: 2.5,
                length: 1.0,
            },
            "listen",
        )
        .unwrap();
    assert_eq!(b.len(), 48000 * 4);
    l.core.close_preview();
    l.finish();
}

/* C. Subtitles */
const ASS: &str = "[Script Info]\nScriptType: v4.00+\nPlayResX: 640\nPlayResY: 360\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Sign,Arial,40,&H0000FF00,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 2,0:00:01.00,0:00:03.00,Sign,,0,0,0,,{\\pos(20,20)}GREEN\n";
#[test]
fn c_subtitles() {
    let mut l = Lab::new("studio-c");
    fs::write(l.dir.join("ml's.srt"), "\u{feff}1\r\n00:00:01,000 --> 00:00:03,000\r\nമലയാളം ഉപശീർഷകം\r\n\r\n2\r\n00:00:05,000 --> 00:00:07,500\r\nHello <i>world</i>\r\nരണ്ടാം വരി\r\n").unwrap();
    fs::write(
        l.dir.join("old.srt"),
        b"1\n00:00:01,000 --> 00:00:02,000\nCaf\xe9\n",
    )
    .unwrap();
    fs::write(l.dir.join("sign.ass"), ASS).unwrap();
    fs::write(l.dir.join("bad.srt"), "not subtitles at all").unwrap();
    let srt = l.dir.join("ml's.srt");
    let v = l.make(
        "plain video.mp4",
        &[
            "-f",
            "lavfi",
            "-i",
            "color=0x202020:s=640x360:r=25:d=8",
            "-f",
            "lavfi",
            "-i",
            "sine=300:d=8",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-c:a",
            "aac",
        ],
    );
    l.watch();
    let doc = l.core.subtitles(&text(&srt), None).unwrap();
    assert_eq!(
        (
            doc.cues.len(),
            doc.cues[0].text.as_str(),
            doc.cues[1].text.as_str()
        ),
        (2, "മലയാളം ഉപശീർഷകം", "Hello <i>world</i>\nരണ്ടാം വരി")
    );
    let old = l
        .core
        .subtitles(&text(&l.dir.join("old.srt")), None)
        .unwrap();
    assert!(old.cues[0].text == "Café" && old.notes.len() == 1);
    assert!(l.core.inspect(&text(&l.dir.join("bad.srt"))).is_err());

    // Edited, delayed and stretched, then saved in every text format and read back.
    let mut e = doc.clone();
    for c in &mut e.cues {
        (c.start, c.end) = (c.start * 1.1 + 0.5, c.end * 1.1 + 0.5);
    }
    e.cues[0].text = "മാറ്റിയ വരി".into();
    for f in ["srt", "vtt", "ass"] {
        let j = l
            .core
            .start(vec![l.req(
                &srt,
                Operation::Text {
                    doc: Some(e.clone()),
                    chapters: vec![],
                    format: f.into(),
                },
            )])
            .unwrap()
            .ids[0];
        assert_eq!(l.wait(j).status, Status::Completed, "{:?}", l.job(j).error);
        let d = l
            .core
            .subtitles(&text(&l.core.result(j).unwrap()), None)
            .unwrap();
        assert_eq!(
            (d.cues[0].text.as_str(), d.cues.len()),
            ("മാറ്റിയ വരി", 2),
            "{f}"
        );
        close(d.cues[1].start, 6.0, 0.011);
        close(d.cues[1].end, 8.75, 0.011);
    }
    let mut bad = e.clone();
    bad.cues[1].end = 1.0;
    fails(
        &l,
        l.req(
            &srt,
            Operation::Text {
                doc: Some(bad),
                chapters: vec![],
                format: "srt".into(),
            },
        ),
        "ends before it starts",
    );

    // Into an MP4 and an MKV, with edits, language, flags and a delay. Then out again.
    let item = |path: Option<&Path>, stream: u32| Item {
        path: path.map(text),
        stream,
        ..Default::default()
    };
    for c in ["mp4", "mkv"] {
        let layout = Layout {
            container: c.into(),
            items: vec![
                item(None, 0),
                item(None, 1),
                Item {
                    doc: Some(e.clone()),
                    lang: "mal".into(),
                    title: "തിരുത്തിയത്".into(),
                    is_default: true,
                    ..item(Some(&srt), 0)
                },
                Item {
                    offset_ms: 1000,
                    lang: "eng".into(),
                    forced: true,
                    ..item(Some(&srt), 0)
                },
                Item {
                    offset_ms: -2000,
                    ..item(Some(&l.dir.join("old.srt")), 0)
                },
            ],
            ..Default::default()
        };
        let mut layout = layout;
        layout.items[4].offset_ms = -500;
        let (p, i) = l.run(l.req(&v, Operation::Streams { layout }));
        let s: Vec<_> = i.of(Kind::Subtitle).collect();
        assert_eq!(
            (
                s.len(),
                s[0].lang.as_deref(),
                s[0].is_default,
                s[1].lang.as_deref(),
                s[1].forced
            ),
            (3, Some("mal"), true, Some("eng"), true),
            "{c}"
        );
        assert_eq!(packets(&p, "0:v"), packets(&v, "0:v"));
        let read = |n: usize| l.core.subtitles(&text(&p), Some(s[n].index)).unwrap().cues;
        assert_eq!(read(0)[0].text, "മാറ്റിയ വരി");
        close(read(0)[1].start, 6.0, 0.011);
        close(read(1)[0].start, 2.0, 0.011);
        close(read(1)[1].end, 8.5, 0.011);
        assert!(
            read(2)[0].text == "Café" && (read(2)[0].start - 0.5).abs() < 0.011,
            "{:?}",
            read(2)
        );
        let mut r = l.req(
            &p,
            Operation::Track {
                stream: s[1].index,
                format: "srt".into(),
            },
        );
        r.label_track = true;
        let id = l.core.start(vec![r]).unwrap().ids[0];
        assert_eq!(
            l.wait(id).status,
            Status::Completed,
            "{:?}",
            l.job(id).error
        );
        assert_eq!(
            l.core
                .subtitles(&text(&l.core.result(id).unwrap()), None)
                .unwrap()
                .cues[1]
                .text,
            "Hello <i>world</i>\nരണ്ടാം വരി"
        );
    }

    // Burned in: a cut, a new size and Malayalam drawn with a font that has the letters.
    let malayalam = l.core.fonts("മലയാളം");
    if !malayalam
        .iter()
        .any(|f| f.name == "Nirmala UI" && f.missing == 0)
    {
        println!("SKIPPED burn-in: Nirmala UI isn't installed");
        return;
    }
    assert!(malayalam.iter().any(|f| f.name == "Arial" && f.missing > 0));
    let burn = |font: &str, path: &Path, f: &dyn Fn(&mut Recipe)| {
        let mut r = Recipe {
            burn: Some(Burn {
                path: text(path),
                style: Style {
                    font: font.into(),
                    size: 14.0,
                    ..Default::default()
                },
                ..Default::default()
            }),
            ..Default::default()
        };
        (r.encode.processor, r.encode.speed, r.encode.level) = ("cpu".into(), 5, 80.0);
        f(&mut r);
        Operation::Video { recipe: r }
    };
    let ink = |f: &Path, at: &str| {
        let o = Command::new(&engine().ffmpeg)
            .args(["-v", "error", "-ss", at, "-i"])
            .arg(f)
            .args(["-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"])
            .output()
            .unwrap()
            .stdout;
        o.iter().map(|x| *x > 150).collect::<Vec<bool>>()
    };
    let count = |v: &[bool]| v.iter().filter(|x| **x).count();
    let (p, i) = l.run_picture(l.req(
        &v,
        burn("Nirmala UI", &srt, &|r| {
            r.segments = vec![seg(0.5, 7.0)];
            r.edit.resize = Some(Resize {
                kind: "box".into(),
                width: 480,
                height: 270,
                mode: "fit".into(),
                ..Default::default()
            });
        }),
    ));
    assert_eq!(
        (i.streams[0].width, i.streams[0].height),
        (Some(480), Some(270))
    );
    // The cut moves the first line from 1.0-3.0 to 0.5-2.5.
    let (before, on, after) = (ink(&p, "0.3"), ink(&p, "1.5"), ink(&p, "2.8"));
    println!(
        "burned pixels {} {} {}",
        count(&before),
        count(&on),
        count(&after)
    );
    assert!(count(&before) == 0 && count(&on) > 600 && count(&after) == 0);
    fs::copy(
        &p,
        Path::new(env!("CARGO_TARGET_TMPDIR")).join("burned.mp4"),
    )
    .unwrap();
    // Several parts keep each line with its picture.
    let (p, _) = l.run_picture(l.req(
        &v,
        burn("Nirmala UI", &srt, &|r| {
            r.segments = vec![seg(5.0, 6.0), seg(3.5, 4.5), seg(1.0, 2.0)]
        }),
    ));
    assert!(
        count(&ink(&p, "0.5")) > 600 && count(&ink(&p, "1.5")) == 0 && count(&ink(&p, "2.5")) > 600
    );
    // ASS keeps its own colour and place.
    let (p, _) = l.run_picture(l.req(
        &v,
        burn("Arial", &l.dir.join("sign.ass"), &|r| {
            r.burn.as_mut().unwrap().style.keep = true
        }),
    ));
    let o = Command::new(&engine().ffmpeg)
        .args(["-v", "error", "-ss", "2", "-i"])
        .arg(&p)
        .args([
            "-frames:v",
            "1",
            "-vf",
            "crop=200:60:0:0",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-",
        ])
        .output()
        .unwrap()
        .stdout;
    assert!(
        o.as_chunks::<3>()
            .0
            .iter()
            .filter(|c| c[1] > 180 && c[0] < 90 && c[2] < 90)
            .count()
            > 300
    );
    // The frame shown while choosing a style is the one the export makes.
    let jpg = l
        .core
        .drawn(&l.req(&v, burn("Nirmala UI", &srt, &|_| {})), 1.5)
        .unwrap();
    assert!(jpg.starts_with(&[0xff, 0xd8]) && jpg.len() > 5000);
    let (_, i) = l.run_picture(l.req(
        &v,
        burn("Nirmala UI", &srt, &|r| {
            (r.container, r.segments, r.encode.fps) = ("gif".into(), vec![seg(1.0, 2.0)], 10.0)
        }),
    ));
    assert_eq!(codecs(&i), ["gif"]);
    l.core.close_preview();
    l.finish();
}

/* D. Tracks, details and chapters */
#[test]
fn d_stream_management() {
    let mut l = Lab::new("studio-d");
    let src = movie(&l, "movie.mkv");
    l.make(
        "cover.png",
        &["-f", "lavfi", "-i", "color=red:s=200x200", "-frames:v", "1"],
    );
    let full = l.make(
        "full.mkv",
        &[
            "-i",
            "movie.mkv",
            "-map",
            "0",
            "-c",
            "copy",
            "-attach",
            "cover.png",
            "-metadata:s:t:1",
            "mimetype=image/png",
            "-metadata:s:t:1",
            "filename=cover.png",
        ],
    );
    fs::write(l.dir.join("sign.ass"), ASS).unwrap();
    let wav = l.make("new.wav", &["-f", "lavfi", "-i", "sine=1500:d=12:r=48000"]);
    let mp3 = l.make(
        "song.mp3",
        &[
            "-f",
            "lavfi",
            "-i",
            "sine=500:d=20",
            "-metadata",
            "title=Old",
            "-metadata",
            "artist=Someone",
        ],
    );
    let opus = l.make(
        "song.opus",
        &[
            "-f",
            "lavfi",
            "-i",
            "sine=500:d=5",
            "-c:a",
            "libopus",
            "-metadata",
            "title=Old",
            "-metadata",
            "artist=Someone",
        ],
    );
    l.watch();
    let m = l.info(&full);
    println!(
        "{:?}",
        m.streams
            .iter()
            .map(|s| (s.index, s.kind.unwrap(), s.codec.as_str()))
            .collect::<Vec<_>>()
    );
    let of = |k: Kind| m.of(k).map(|s| s.index).collect::<Vec<_>>();
    let (a, s, t, c) = (
        of(Kind::Audio),
        of(Kind::Subtitle),
        of(Kind::Attachment),
        of(Kind::Cover),
    );
    assert_eq!(
        (
            a.len(),
            s.len(),
            t.len(),
            c.len(),
            m.chapter_list.len(),
            m.chapter_list[0].title.as_str()
        ),
        (3, 3, 1, 1, 2, "Start")
    );
    let item = |n: u32| Item {
        stream: n,
        ..Default::default()
    };

    // The older tools keep covers in MKV too.
    let (_, i) = l.run(l.req(&full, Operation::Remove { tracks: vec![a[0]] }));
    assert_eq!(
        (
            i.of(Kind::Cover).count(),
            i.of(Kind::Video).count(),
            i.of(Kind::Attachment).count()
        ),
        (1, 1, 1)
    );

    // Reorder, rename, flag, add, delay, drop and retitle in one go.
    let chapters = vec![
        Chapter {
            start: 0.0,
            end: 0.0,
            title: "ആദ്യം; #1".into(),
        },
        Chapter {
            start: 4.0,
            end: 0.0,
            title: "Middle".into(),
        },
        Chapter {
            start: 8.0,
            end: 0.0,
            title: "End".into(),
        },
    ];
    let layout = Layout {
        container: "mkv".into(),
        items: vec![
            item(0),
            Item {
                lang: "mal".into(),
                title: "മലയാളം".into(),
                is_default: true,
                ..item(a[2])
            },
            Item {
                lang: "tam".into(),
                title: "Second".into(),
                offset_ms: 700,
                ..item(a[0])
            },
            Item {
                path: Some(text(&wav)),
                lang: "eng".into(),
                title: "New".into(),
                convert: "flac".into(),
                offset_ms: 300,
                ..item(0)
            },
            Item {
                path: Some(text(&l.dir.join("sign.ass"))),
                lang: "eng".into(),
                forced: true,
                title: "Signs".into(),
                ..item(0)
            },
            Item {
                lang: "mal".into(),
                offset_ms: -2000,
                ..item(s[0])
            },
            item(t[0]),
            item(c[0]),
        ],
        tags: [
            ("title", "പുതിയ പേര്"),
            ("artist", "MediaKit"),
            ("comment", "a=b; c"),
        ]
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .into(),
        chapters: Some(chapters),
        ..Default::default()
    };
    let (p, i) = l.run(l.req(
        &full,
        Operation::Streams {
            layout: layout.clone(),
        },
    ));
    let n: Vec<_> = i
        .of(Kind::Audio)
        .map(|s| {
            (
                s.codec.clone(),
                s.lang.clone().unwrap(),
                s.title.clone().unwrap(),
                s.is_default,
            )
        })
        .collect();
    let codec = |x: u32| m.streams[x as usize].codec.clone();
    assert_eq!(
        n,
        [
            (codec(a[2]), "mal".into(), "മലയാളം".into(), true),
            (codec(a[0]), "tam".into(), "Second".into(), false),
            (
                "flac".to_string(),
                "eng".to_string(),
                "New".to_string(),
                false
            )
        ]
    );
    let u: Vec<_> = i
        .of(Kind::Subtitle)
        .map(|s| (s.codec.as_str(), s.forced))
        .collect();
    assert_eq!(u, [("ass", true), ("subrip", false)]);
    assert_eq!(
        (
            i.of(Kind::Attachment).count(),
            i.of(Kind::Cover).count(),
            i.of(Kind::Video).count()
        ),
        (1, 1, 1)
    );
    assert_eq!(
        i.chapter_list
            .iter()
            .map(|c| (c.start.round(), c.end.round(), c.title.as_str()))
            .collect::<Vec<_>>(),
        [
            (0.0, 4.0, "ആദ്യം; #1"),
            (4.0, 8.0, "Middle"),
            (8.0, 12.0, "End")
        ]
    );
    assert_eq!(
        (
            i.tags["title"].as_str(),
            i.tags["artist"].as_str(),
            i.tags["comment"].as_str()
        ),
        ("പുതിയ പേര്", "MediaKit", "a=b; c")
    );
    assert_eq!(packets(&p, "0:v:0"), packets(&full, "0:v:0"));
    assert_eq!(packets(&p, "0:a:0"), packets(&full, "0:a:2"));
    close(onset(&pcm(&p, "0:a:1", "anull")), 0.7, 0.05);
    close(onset(&pcm(&p, "0:a:2", "anull")), 0.3, 0.02);
    let moved = l
        .core
        .subtitles(&text(&p), Some(i.of(Kind::Subtitle).nth(1).unwrap().index))
        .unwrap();
    close(moved.cues[0].start, 0.0, 0.01);
    close(moved.cues[0].end, 1.0, 0.01);
    close(moved.cues[1].start, 4.0, 0.01);
    let kept = l
        .core
        .subtitles(&text(&p), Some(i.of(Kind::Subtitle).next().unwrap().index))
        .unwrap();
    assert!(
        kept.header.contains("Style: Sign")
            && kept.cues[0].text.contains("\\pos(20,20)")
            && kept.cues[0].extra.starts_with("2,")
    );

    // A container that can't hold everything says so for each track, and never drops one quietly.
    let mut tight = layout.clone();
    tight.container = "mp4".into();
    let v = l
        .core
        .plan(&[l.req(
            &full,
            Operation::Streams {
                layout: tight.clone(),
            },
        )])
        .remove(0)
        .unwrap();
    assert!(v.blocked.is_some() && v.lanes.iter().any(|x| x.outcome == Outcome::Blocked));
    tight.items.retain(|i| i.stream != t[0] || i.path.is_some());
    for i in &mut tight.items[1..4] {
        i.convert = "m4a".into();
    }
    let (_, i) = l.run(l.req(&full, Operation::Streams { layout: tight }));
    assert_eq!(
        (
            i.of(Kind::Audio).count(),
            i.of(Kind::Subtitle).count(),
            i.of(Kind::Cover).count(),
            i.chapter_list.len(),
            i.tags["title"].as_str()
        ),
        (3, 2, 1, 3, "പുതിയ പേര്")
    );

    // Single tracks and files come out unchanged.
    let id = l
        .core
        .start(vec![l.req(
            &full,
            Operation::Track {
                stream: t[0],
                format: String::new(),
            },
        )])
        .unwrap()
        .ids[0];
    assert_eq!(
        l.wait(id).status,
        Status::Completed,
        "{:?}",
        l.job(id).error
    );
    assert_eq!(
        fs::read(l.core.result(id).unwrap()).unwrap(),
        [0u8, 1, 0, 0, 0, 0, 0, 0]
    );
    let id = l
        .core
        .start(vec![l.req(
            &full,
            Operation::Track {
                stream: c[0],
                format: String::new(),
            },
        )])
        .unwrap()
        .ids[0];
    assert_eq!(
        l.wait(id).status,
        Status::Completed,
        "{:?}",
        l.job(id).error
    );
    assert_eq!(
        fs::read(l.core.result(id).unwrap()).unwrap(),
        fs::read(l.dir.join("cover.png")).unwrap()
    );

    // Details, a cover and chapters on audio files, then removing them.
    let details = |f: &Path, clear: bool, cover: bool, ch: bool| {
        let i = l.info(f);
        Layout {
            items: i.streams.iter().map(|s| item(s.index)).collect(),
            tags: if clear {
                Default::default()
            } else {
                [
                    ("title", "പാട്ട്"),
                    ("artist", ""),
                    ("date", "2024"),
                    ("album_artist", "X"),
                ]
                .map(|(k, v)| (k.to_string(), v.to_string()))
                .into()
            },
            clear,
            chapters: ch.then(|| {
                vec![
                    Chapter {
                        start: 0.0,
                        end: 0.0,
                        title: "One".into(),
                    },
                    Chapter {
                        start: 2.0,
                        end: 0.0,
                        title: "Two".into(),
                    },
                ]
            }),
            cover: cover.then(|| text(&l.dir.join("cover.png"))),
            ..Default::default()
        }
    };
    for (f, cover) in [(&mp3, true), (&opus, false)] {
        let (p, i) = l.run(l.req(
            f,
            Operation::Streams {
                layout: details(f, false, cover, true),
            },
        ));
        println!("{} {:?}", i.name, i.tags);
        assert_eq!(
            (
                i.tags["title"].as_str(),
                i.tags.get("artist"),
                i.tags["date"].as_str(),
                i.chapter_list.len(),
                i.of(Kind::Cover).count()
            ),
            ("പാട്ട്", None, "2024", 2, usize::from(cover))
        );
        assert_eq!(packets(&p, "0:a"), packets(f, "0:a"));
        let mut gone = details(&p, true, false, false);
        gone.chapters = Some(vec![]);
        let (_, i) = l.run(l.req(&p, Operation::Streams { layout: gone }));
        assert!(i.tags.is_empty() && i.chapters == 0, "{:?}", i.tags);
    }
    let id = l
        .core
        .start(vec![l.req(
            &src,
            Operation::Text {
                doc: None,
                chapters: m.chapter_list.clone(),
                format: "txt".into(),
            },
        )])
        .unwrap()
        .ids[0];
    assert_eq!(l.wait(id).status, Status::Completed);
    assert_eq!(
        l.core.chapters(&text(&l.core.result(id).unwrap())).unwrap()[1].title,
        "End"
    );
    l.finish();
}

/* E. Reliability */
#[test]
fn e_reliability() {
    let mut l = Lab::new("studio-e");
    let long = l.make(
        "long.wav",
        &["-f", "lavfi", "-i", "sine=440:d=3600:r=48000", "-ac", "2"],
    );
    let short = l.make("short.wav", &["-f", "lavfi", "-i", "sine=440:d=2:r=48000"]);
    l.watch();
    // An hour of sound: the waveform is bounded and quick.
    let t = Instant::now();
    let q = l.core.silences(&text(&long), 0, -50.0, 0.5).unwrap();
    println!(
        "waveform of 60 minutes in {:.1} s",
        t.elapsed().as_secs_f64()
    );
    assert!(q.is_empty());
    let w = l.core.wave(&text(&long), 0, 0.0, 3600.0, 1200).unwrap();
    assert!(w.data.len() == 2400 && w.data.iter().step_by(2).all(|p| *p > 150));

    // Cancelling in the first of two runs leaves nothing behind.
    let id = l
        .core
        .start(vec![l.req(
            &long,
            edit(opts("flac"), vec![], |f| {
                (f.normalize, f.denoise) = ("loudness".into(), 10.0)
            }),
        )])
        .unwrap()
        .ids[0];
    l.wait_for(id, Status::Processing);
    sleep(Duration::from_millis(700));
    l.core.cancel(id);
    assert_eq!(l.wait(id).status, Status::Cancelled);
    assert_eq!(fs::read_dir(l.out()).unwrap().count(), 0);

    // Equal names get numbers, and the source is never the target.
    let r = || Request {
        folder: None,
        ..l.req(&short, edit(opts("wav"), vec![seg(0.5, 1.5)], |_| {}))
    };
    let (p, _) = l.run(r());
    let (q, _) = l.run(r());
    assert_eq!(
        (
            p.file_name().unwrap().to_str(),
            q.file_name().unwrap().to_str()
        ),
        (Some("short (1).wav"), Some("short (2).wav"))
    );

    for (op, why) in [
        (
            edit(opts("wav"), vec![seg(1.5, 1.0)], |_| {}),
            "Its end must be after its start",
        ),
        (
            edit(opts("wav"), vec![], |f| f.speed = 9.0),
            "speed between",
        ),
        (
            edit(opts("wav"), vec![], |f| f.balance = 0.5),
            "Balance needs a stereo track",
        ),
        (
            edit(opts("wav"), vec![], |f| f.gain = f64::NAN),
            "isn't a number",
        ),
        (edit(opts("original"), vec![], |_| {}), ""),
        (
            Operation::Mix {
                mix: Mixer::default(),
                audio: opts("wav"),
            },
            "Add a track",
        ),
        (
            Operation::Join {
                others: vec![],
                crossfade: 0.0,
                gap: 0.0,
                audio: opts("wav"),
            },
            "at least one more",
        ),
        (
            Operation::Join {
                others: vec![text(&short)],
                crossfade: 3.0,
                gap: 0.0,
                audio: opts("wav"),
            },
            "too short for a crossfade",
        ),
        (
            Operation::Streams {
                layout: Layout {
                    container: "mp4".into(),
                    ..Default::default()
                },
            },
            "Keep at least one track",
        ),
        (
            Operation::Track {
                stream: 7,
                format: String::new(),
            },
            "Choose a track",
        ),
        (
            Operation::Text {
                doc: Some(SubDoc::default()),
                chapters: vec![],
                format: "srt".into(),
            },
            "no subtitles",
        ),
    ] {
        if why.is_empty() {
            assert!(l.core.plan(&[l.req(&short, op)])[0].is_ok());
        } else {
            fails(&l, l.req(&short, op), why);
        }
    }
    fails(
        &l,
        l.req(&long, edit(opts("wav"), vec![], |f| f.reverse = true)),
        "up to 20 minutes",
    );
    l.core.close_preview();
    l.finish();
}
