//! Less common media: surround codecs, picture subtitles, HDR, uneven frame times, turned pictures,
//! damaged files, unusual names, long paths and a full disk. Every file is generated here.
//! Run with: cargo test --test formats -- --test-threads 2
mod common;
use common::*;

fn mk(l: &Lab, name: &str, args: &str) -> PathBuf {
    l.make(name, &args.split_whitespace().collect::<Vec<_>>())
}
fn recipe(f: impl FnOnce(&mut Recipe)) -> Operation {
    let mut r = Recipe::default();
    r.encode.speed = 5;
    r.encode.processor = "cpu".into();
    f(&mut r);
    Operation::Video { recipe: r }
}
fn into(container: &str, fit: Unfit) -> Operation {
    Operation::Container {
        container: container.into(),
        skip: vec![],
        audio_fit: fit,
        other_fit: fit,
        faststart: true,
        metadata: true,
    }
}
fn probe(f: &Path, args: &str) -> String {
    let o = Command::new(&engine().ffprobe)
        .args(["-v", "error"])
        .args(args.split_whitespace())
        .args(["-of", "csv=p=0"])
        .arg(f)
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    String::from_utf8_lossy(&o.stdout)
        .trim()
        .trim_end_matches(',')
        .replace('\r', "")
}
fn frames(f: &Path) -> Vec<f64> {
    probe(f, "-select_streams v:0 -show_entries packet=pts_time")
        .lines()
        .filter_map(|l| l.trim_end_matches(',').parse().ok())
        .collect()
}
fn video(m: &MediaInfo) -> &StreamInfo {
    m.of(Kind::Video).next().unwrap()
}

/// Picture subtitles as stored on Blu-ray discs: one white box from 1 to 2 s and one from 3 to 4 s.
fn pgs() -> Vec<u8> {
    let mut out = vec![];
    let mut part = |t: f64, kind: u8, body: &[u8]| {
        out.extend(b"PG");
        out.extend(((t * 90000.0) as u32).to_be_bytes());
        out.extend([0; 4]);
        out.push(kind);
        out.extend((body.len() as u16).to_be_bytes());
        out.extend(body);
    };
    let (w, h) = (64u16, 16u16);
    let mut n = 0u8;
    for (from, to) in [(1.0, 2.0), (3.0, 4.0)] {
        for (t, on) in [(from, true), (to, false)] {
            // Screen 640 × 360, then the window, the colours and the picture.
            let mut pcs = vec![2, 128, 1, 104, 0x10, 0, n, if on { 0x80 } else { 0 }, 0, 0];
            pcs.push(on.into());
            if on {
                pcs.extend([0, 0, 0, 0, 1, 32, 1, 44]);
            }
            part(t, 0x16, &pcs);
            part(t, 0x17, &[1, 0, 1, 32, 1, 44, 0, w as u8, 0, h as u8]);
            if on {
                part(t, 0x14, &[0, 0, 1, 235, 128, 128, 255]);
                // Each line is one run of 64 pixels in colour 1, then the end of the line.
                let rle = [0u8, 0xC0, 64, 1, 0, 0].repeat(h.into());
                let mut ods = vec![0, 0, 0, 0xC0];
                ods.extend(&(rle.len() as u32 + 4).to_be_bytes()[1..]);
                ods.extend(w.to_be_bytes());
                ods.extend(h.to_be_bytes());
                ods.extend(rle);
                part(t, 0x15, &ods);
            }
            part(t, 0x80, &[]);
            n += 1;
        }
    }
    out
}

#[test]
fn a_surround_and_picture_subtitles() {
    let mut l = Lab::new("formats-a");
    fs::write(l.dir.join("discs.sup"), pgs()).unwrap();
    fs::write(
        l.dir.join("text.srt"),
        "1\n00:00:01,000 --> 00:00:02,500\nഒരു വരി\n",
    )
    .unwrap();
    let src = mk(&l, "disc.mkv", "-f lavfi -i testsrc2=s=640x360:r=25:d=5 -f lavfi -i sine=440:d=5:r=48000 -i discs.sup -i text.srt -map 0 -map 1 -map 1 -map 1 -map 2 -map 2 -map 3 -c:v libx264 -preset ultrafast -g 25 -ac 6 -strict -2 -c:a:0 dca -c:a:1 eac3 -c:a:2 truehd -c:s:0 copy -c:s:1 dvdsub -c:s:2 srt -metadata:s:a:0 language=eng -metadata:s:a:1 language=mal -metadata:s:a:2 language=jpn -metadata:s:s:0 language=eng -metadata:s:s:2 language=mal -disposition:s:0 forced");
    l.watch();
    let i = l.info(&src);
    // One of the picture tracks claims to last for 49 days, which must not become the length of the film.
    near(i.duration, 5.0);
    let all = [
        "h264",
        "dts",
        "eac3",
        "truehd",
        "hdmv_pgs_subtitle",
        "dvd_subtitle",
        "subrip",
    ];
    assert_eq!(codecs(&i), all);
    assert!(i.of(Kind::Audio).all(|s| s.channels == Some(6)));

    // Encoding the picture again leaves every other track untouched.
    let (p, o) = l.run(l.req(
        &src,
        recipe(|r| {
            r.container = "mkv".into();
            r.encode.copy = false;
        }),
    ));
    assert_eq!(codecs(&o), all);
    assert_eq!(packets(&p, "0:a"), packets(&src, "0:a"));
    assert_eq!(packets(&p, "0:s"), packets(&src, "0:s"));
    let named = |m: &MediaInfo| {
        m.streams
            .iter()
            .map(|s| (s.lang.clone(), s.forced))
            .collect::<Vec<_>>()
    };
    assert_eq!(named(&o), named(&i));

    // A fast cut keeps them all as well.
    let (_, o) = l.run(l.req(
        &src,
        recipe(|r| {
            r.container = "mkv".into();
            r.precise = false;
            r.segments = vec![Segment {
                start: 1.0,
                end: 4.0,
            }];
        }),
    ));
    assert_eq!(codecs(&o), all);
    near(o.duration, 3.0);

    // MP4 can't hold picture subtitles. That is said first, and nothing vanishes silently.
    let plan = |op| {
        let r = l.core.plan(&[l.req(&src, op)]);
        r[0].clone().unwrap_or_else(|e| panic!("{e:?}"))
    };
    let v = plan(into("mp4", Unfit::Ask));
    assert!(v.blocked.is_some() && v.needs.other, "{v:?}");
    let v = plan(into("mp4", Unfit::Leave));
    assert!(v.blocked.is_none());
    assert_eq!(
        v.lanes
            .iter()
            .filter(|x| x.outcome == Outcome::Remove && x.kind == Kind::Subtitle)
            .count(),
        2
    );
    assert!(v.quality.text.contains("left out") && !v.quality.text.contains("Every track"));
    let mut op = into("mp4", Unfit::Convert);
    if let Operation::Container { other_fit, .. } = &mut op {
        *other_fit = Unfit::Leave;
    }
    let (_, o) = l.run(l.req(&src, op));
    assert_eq!(o.of(Kind::Audio).count(), 3);
    assert!(o.of(Kind::Audio).all(|s| s.channels == Some(6)));
    assert_eq!(o.of(Kind::Subtitle).count(), 1);

    // Every track can be saved exactly as it is stored.
    for (n, ext) in [(1, "dts"), (2, "eac3"), (3, "thd"), (4, "sup")] {
        let r = l.req(
            &src,
            Operation::Track {
                stream: n,
                format: String::new(),
            },
        );
        let id = l.core.start(vec![r]).unwrap().ids[0];
        let j = l.wait(id);
        assert_eq!(j.status, Status::Completed, "{:?}", j.error);
        let p = l.core.result(id).unwrap();
        assert_eq!(p.extension().unwrap(), ext);
        assert!(p.metadata().unwrap().len() > 100);
    }
    // Decoding surround sound keeps all six channels.
    for t in [1, 2, 3] {
        let (_, o) = l.run(l.req(
            &src,
            Operation::Extract {
                track: t,
                audio: opts("flac"),
                timeline: false,
            },
        ));
        assert_eq!((codecs(&o), o.streams[0].channels), (vec!["flac"], Some(6)));
        near(o.duration, 5.0);
    }
    l.finish();
}

#[test]
fn b_colour_and_hdr() {
    let mut l = Lab::new("formats-b");
    let master = "hdr10=1:repeat-headers=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1):max-cll=1000,400:log-level=error";
    let hdr = mk(&l, "hdr.mkv", &format!("-f lavfi -i testsrc2=s=640x360:r=24:d=4,format=yuv420p10le,setparams=range=tv:color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc -f lavfi -i sine=440:d=4 -c:v libx265 -preset ultrafast -g 24 -x265-params {master} -c:a aac"));
    let old = mk(&l, "sd.mp4", "-f lavfi -i smptebars=s=640x480:r=25:d=3 -vf scale=out_color_matrix=bt601,format=yuv420p,setparams=range=tv:color_primaries=smpte170m:color_trc=smpte170m:colorspace=smpte170m -c:v libx264 -preset ultrafast");
    let full = mk(&l, "full.mp4", "-f lavfi -i smptebars=s=640x360:r=25:d=3 -vf scale=out_range=pc:out_color_matrix=bt709,format=yuvj420p,setparams=range=pc:color_primaries=bt709:color_trc=bt709:colorspace=bt709 -c:v libx264 -preset ultrafast");
    l.watch();
    let colours = |f: &Path| {
        probe(f, "-select_streams v:0 -show_entries stream=color_range,color_space,color_transfer,color_primaries")
    };
    let want = "tv,bt2020nc,smpte2084,bt2020";
    assert_eq!(colours(&hdr), want);
    // Copies keep the packets and the colour description.
    for op in [
        into("mp4", Unfit::Ask),
        recipe(|r| {
            r.precise = false;
            r.segments = vec![Segment {
                start: 1.0,
                end: 3.0,
            }]
        }),
    ] {
        let (p, o) = l.run(l.req(&hdr, op));
        assert_eq!((colours(&p).as_str(), video(&o).depth), (want, Some(10)));
        assert_eq!(video(&o).hdr.as_deref(), Some("HDR10"));
    }
    // Encoding to H.265 keeps HDR, its 10 bits and the limits of the mastering screen.
    let (p, o) = l.run(l.req(
        &hdr,
        recipe(|r| {
            r.encode.copy = false;
            r.encode.family = "hevc".into();
        }),
    ));
    assert_eq!((colours(&p).as_str(), video(&o).depth), (want, Some(10)));
    let side = probe(
        &p,
        "-select_streams v:0 -read_intervals %+#1 -show_entries frame_side_data",
    );
    assert!(
        side.contains("Mastering") && side.contains("1000") && side.contains("400"),
        "{side}"
    );
    // For ordinary screens it becomes 8-bit BT.709, and the plan says that this needs encoding.
    let sdr = recipe(|r| r.hdr = "sdr".into());
    let v = l.core.plan(&[l.req(&hdr, sdr.clone())])[0].clone().unwrap();
    assert!(v.video.unwrap().why.unwrap().contains("HDR"));
    let (p, o) = l.run(l.req(&hdr, sdr));
    assert_eq!(
        (colours(&p).as_str(), video(&o).depth, &video(&o).hdr),
        ("tv,bt709,bt709,bt709", Some(8), &None)
    );

    // Ordinary colours look the same after encoding, whatever the source describes.
    for f in [&old, &full] {
        let (p, _) = l.run(l.req(f, recipe(|r| r.encode.copy = false)));
        let shot = |f: &Path| {
            let o = Command::new(&engine().ffmpeg)
                .args(["-v", "error", "-ss", "1", "-i"])
                .arg(f)
                .args(["-frames:v", "1", "-vf", "scale=8:1:flags=area,format=rgb24"])
                .args(["-f", "rawvideo", "-"])
                .output()
                .unwrap();
            o.stdout
        };
        let (a, b) = (shot(f), shot(&p));
        let off = a.iter().zip(&b).map(|(a, b)| a.abs_diff(*b)).max().unwrap();
        println!(
            "{:?}: {} -> {}, off by {off}",
            f.file_name(),
            colours(f),
            colours(&p)
        );
        assert!(a.len() == 24 && off <= 6, "{a:?} {b:?}");
    }
    l.finish();
}

#[test]
fn c_frame_times_and_turned_pictures() {
    let mut l = Lab::new("formats-c");
    // 15 pictures a second for two seconds, then 50.
    let vfr = mk(&l, "phone vfr.mkv", "-f lavfi -i testsrc2=s=320x180:r=15:d=2 -f lavfi -i testsrc2=s=320x180:r=50:d=2 -f lavfi -i sine=440:d=4 -filter_complex [0]settb=1/1000[a];[1]settb=1/1000[b];[a][b]concat=n=2:v=1[v] -map [v] -map 2 -fps_mode vfr -c:v libx264 -preset ultrafast -g 15 -c:a aac");
    mk(&l, "flat.mp4", "-f lavfi -i testsrc2=s=640x360:r=30:d=3 -f lavfi -i sine=440:d=3 -c:v libx264 -preset ultrafast -g 30 -c:a aac");
    let tall = mk(&l, "tall.mp4", "-display_rotation 90 -i flat.mp4 -c copy");
    l.watch();
    let times = frames(&vfr);
    assert_eq!(times.len(), 130);
    // Both kinds of result keep every picture at its own time.
    for op in [
        into("mp4", Unfit::Ask),
        recipe(|r| r.encode.copy = false),
        recipe(|r| (r.container, r.encode.copy) = ("mkv".into(), false)),
    ] {
        let (p, o) = l.run(l.req(&vfr, op));
        let (mut a, mut b) = (times.clone(), frames(&p));
        a.sort_by(f64::total_cmp);
        b.sort_by(f64::total_cmp);
        assert_eq!(a.len(), b.len(), "{}", p.display());
        let worst = a
            .iter()
            .zip(&b)
            .map(|(x, y)| ((x - a[0]) - (y - b[0])).abs())
            .fold(0.0, f64::max);
        assert!(worst < 0.012, "off by {worst} s in {}", p.display());
        near(o.duration, 4.0);
    }
    // A chosen rate makes it even.
    let (p, _) = l.run(l.req(
        &vfr,
        recipe(|r| (r.encode.copy, r.encode.fps) = (false, 25.0)),
    ));
    assert!((99..=101).contains(&frames(&p).len()));

    let i = l.info(&tall);
    let shape = |m: &MediaInfo| (video(m).view_width, video(m).view_height);
    assert_eq!(shape(&i), (Some(360), Some(640)));
    // Copies keep the turn as a note, encoding turns the picture itself. Both stand upright.
    let (p, o) = l.run(l.req(&tall, into("mkv", Unfit::Ask)));
    assert_eq!(shape(&o), shape(&i));
    assert_ne!(video(&o).rotation, 0);
    assert_eq!(packets(&p, "0:v"), packets(&tall, "0:v"));
    let (_, o) = l.run(l.req(&tall, recipe(|r| r.encode.copy = false)));
    assert_eq!((shape(&o), video(&o).rotation), (shape(&i), 0));
    let (_, o) = l.run(l.req(
        &tall,
        recipe(|r| {
            r.precise = false;
            r.segments = vec![Segment {
                start: 1.0,
                end: 3.0,
            }]
        }),
    ));
    assert_eq!(shape(&o), shape(&i));
    l.finish();
}

#[test]
fn d_damaged_files_and_names() {
    let mut l = Lab::new("formats-d");
    let good = mk(&l, "good.mp4", "-f lavfi -i testsrc2=s=640x360:r=25:d=8 -f lavfi -i sine=440:d=8 -c:v libx264 -preset ultrafast -b:v 2M -c:a aac");
    let mkv = mk(&l, "good.mkv", "-i good.mp4 -c copy");
    let (a, b) = (fs::read(&good).unwrap(), fs::read(&mkv).unwrap());
    let put = |n: &str, v: &[u8]| {
        fs::write(l.dir.join(n), v).unwrap();
        l.dir.join(n)
    };
    let cut = put("cut.mp4", &a[..a.len() / 2]);
    let half = put("half.mkv", &b[..b.len() / 2]);
    let mut broken = b.clone();
    let n = broken.len();
    broken[n / 3..n / 3 + 60000].fill(0x5A);
    let hole = put("hole.mkv", &broken);
    let empty = put("empty.mp4", &[]);
    let words = put("words.mp4", b"This is only text.");
    let hls = put("list.m3u8", b"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:8\n#EXTINF:8,\ngood.mp4\n#EXT-X-ENDLIST\n");
    let join = put("list.ffconcat", b"ffconcat version 1.0\nfile good.mp4\n");
    let sly = put("clip.mp4", b"ffconcat version 1.0\nfile good.mp4\n");
    // Names that mean something to FFmpeg or to a shell.
    let odd = [
        "-i.mp4",
        "100%03d & 'it' [x];$(y) `z`.mp4",
        "🎬 ചിത്രം ملف 映画.mp4",
        "a,b=c.mp4",
        "CON file^!.mp4",
        "dots...inside.. name.mp4",
    ];
    for n in odd {
        put(n, &a);
    }
    l.watch();
    let refused = |p: &Path, why: &str| {
        let e = l.core.inspect(p.to_str().unwrap()).unwrap_err();
        assert!(e.message.contains(why), "{}: {e:?}", p.display());
    };
    refused(&cut, "incomplete");
    refused(&empty, "empty");
    assert!(l.core.inspect(words.to_str().unwrap()).is_err());
    for p in [&hls, &join, &sly] {
        assert!(l.core.inspect(p.to_str().unwrap()).is_err(), "{p:?}");
    }
    refused(&l.dir.join("gone.mp4"), "moved");
    // Damaged data is either reported or refused. It never passes as a clean result.
    for p in [&half, &hole] {
        let op = recipe(|r| (r.container, r.encode.copy) = ("mkv".into(), false));
        let id = l.core.start(vec![l.req(p, op)]).unwrap().ids[0];
        let j = l.wait(id);
        println!(
            "{}: {:?} {:?} {:?}",
            p.display(),
            j.status,
            j.warning,
            j.error
        );
        assert!(
            j.status == Status::Failed || j.warning.is_some(),
            "{}",
            p.display()
        );
    }
    for n in odd {
        let (p, _) = l.run(l.req(&l.dir.join(n), into("mkv", Unfit::Ask)));
        assert_eq!(p.file_stem(), Path::new(n).file_stem(), "{n}");
        l.run(l.req(
            &l.dir.join(n),
            recipe(|r| {
                r.encode.copy = false;
                r.segments = vec![Segment {
                    start: 1.0,
                    end: 2.0,
                }];
            }),
        ));
    }
    // Paths far beyond the old limit of 260 characters.
    let mut deep = l.dir.join("out");
    for _ in 0..5 {
        deep = deep.join("a folder with a rather long name, as some people like them");
    }
    let wide = PathBuf::from(format!(r"\\?\{}", deep.display()));
    fs::create_dir_all(&wide).unwrap();
    let far = deep.join("ദൂരെ far away.mp4");
    fs::write(wide.join("ദൂരെ far away.mp4"), &a).unwrap();
    assert!(far.as_os_str().len() > 300);
    let r = Request {
        folder: None,
        ..l.req(&far, into("mkv", Unfit::Ask))
    };
    match l.core.inspect(far.to_str().unwrap()) {
        Ok(_) => {
            let id = l.core.start(vec![r]).unwrap().ids[0];
            let j = l.wait(id);
            println!("long path: {:?} {:?}", j.status, j.error);
            assert!(j.status == Status::Completed || j.error.is_some());
        }
        Err(e) => println!("long path refused: {e:?}"),
    }
    fs::remove_dir_all(format!(r"\\?\{}", l.dir.join("out").display())).unwrap();
    l.finish();
}

/// Passes everything on to the real FFmpeg, except when a file is written while `full` exists beside it:
/// then it writes a little and fails like a full disk. With `crash` it dies without a word.
const WRAPPER: &str = r#"
use std::{env, fs, io::Write, process::{exit, Command}};
fn main() {
    let me = env::current_exe().unwrap();
    let dir = me.parent().unwrap();
    let args: Vec<_> = env::args_os().skip(1).collect();
    let target = args.last().map(|a| a.to_string_lossy().into_owned()).unwrap_or_default();
    let (full, crash) = (dir.join("full").exists(), dir.join("crash").exists());
    if target.contains(".mediakit-") && (full || crash) {
        let mut f = fs::File::create(&target).unwrap();
        f.write_all(&vec![7u8; 1 << 20]).unwrap();
        if crash { exit(-1073741819) }
        eprintln!("[out#0/matroska] Error writing trailer: No space left on device");
        exit(-28);
    }
    let real = fs::read_to_string(dir.join("real.txt")).unwrap();
    exit(Command::new(real).args(args).status().unwrap().code().unwrap_or(1));
}
"#;

#[test]
fn e_full_disk_and_crashes() {
    let mut l = Lab::new("formats-e");
    let src = mk(&l, "clip.mp4", "-f lavfi -i testsrc2=s=320x180:r=25:d=4 -f lavfi -i sine=440:d=4 -c:v libx264 -preset ultrafast -c:a aac");
    let long = mk(
        &l,
        "long.mp4",
        "-f lavfi -i color=s=64x64:r=1:d=36000 -c:v libx264 -preset ultrafast",
    );
    l.watch();
    // Ten hours at the highest bitrate can't fit on this drive. Nothing is written, not even for a moment.
    let big = recipe(|r| {
        r.encode.copy = false;
        (r.encode.mode, r.encode.kbps) = ("bitrate".into(), 400_000.0);
    });
    let id = l.core.start(vec![l.req(&long, big)]).unwrap().ids[0];
    let j = l.wait(id);
    assert_eq!(j.status, Status::Failed);
    assert!(
        j.error.as_ref().unwrap().message.contains("free space"),
        "{:?}",
        j.error
    );
    assert_eq!(fs::read_dir(l.out()).unwrap().count(), 0);

    // An engine that runs out of space halfway.
    let tools = l.dir.join("tools");
    fs::create_dir_all(&tools).unwrap();
    fs::write(tools.join("wrapper.rs"), WRAPPER).unwrap();
    let e = engine();
    fs::write(tools.join("real.txt"), e.ffmpeg.to_str().unwrap()).unwrap();
    let exe = tools.join("ffmpeg.exe");
    let o = Command::new("rustc")
        .args(["-O", "-o"])
        .args([&exe, &tools.join("wrapper.rs")])
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    l.core
        .set_engine(
            Some(exe.to_str().unwrap().into()),
            Some(e.ffprobe.to_str().unwrap().into()),
        )
        .unwrap_or_else(|e| panic!("{e:?}"));
    let taken = l.out().join("clip.mkv");
    fs::write(&taken, "mine").unwrap();
    for (flag, why) in [("full", "free space"), ("crash", "couldn't be created")] {
        fs::write(tools.join(flag), "").unwrap();
        let id = l
            .core
            .start(vec![l.req(&src, into("mkv", Unfit::Ask))])
            .unwrap()
            .ids[0];
        let j = l.wait(id);
        fs::remove_file(tools.join(flag)).unwrap();
        assert_eq!(j.status, Status::Failed, "{flag}");
        let m = &j.error.as_ref().unwrap().message;
        assert!(m.contains(why), "{flag}: {m}");
        let left: Vec<_> = fs::read_dir(l.out())
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .collect();
        assert_eq!(left, std::slice::from_ref(&taken), "{flag}");
        // Trying again works once the cause is gone, and existing files stay.
        l.core.retry(id);
        assert_eq!(l.wait(id).status, Status::Completed);
        let p = l.core.result(id).unwrap();
        assert_ne!(p, taken);
        fs::remove_file(p).unwrap();
        assert_eq!(fs::read_to_string(&taken).unwrap(), "mine");
    }
    l.finish();
}
