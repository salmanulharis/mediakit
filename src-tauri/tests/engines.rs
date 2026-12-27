//! Finding, installing, repairing and removing an engine, with small stand-in programs and a server on this
//! computer. Nothing here uses the internet or the installed FFmpeg.
mod common;
use common::*;
use mediakit_lib::engine::{
    discover::Source,
    manage::{self, Ffmpeg, Package},
};
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    net::TcpListener,
};

/// Answers like FFmpeg or FFprobe, depending on its own name.
const PROGRAM: &str = r#"fn main() {
    let me = std::env::current_exe().unwrap();
    let me = me.file_stem().unwrap().to_str().unwrap().to_string();
    let a: Vec<String> = std::env::args().collect();
    let has = |x: &str| a.iter().any(|y| y == x);
    if has("-version") {
        println!("{me} version {} Copyright\nconfiguration: --enable-gpl --enable-version3", env!("STAND_IN"));
    } else if has("-encoders") {
        println!(" ------");
        for e in ["aac", "pcm_s16le", "mjpeg", "png", "libx264"] { println!(" V..... {e} text"); }
    } else if has("-filters") {
        for f in ["scale", "format", "overlay", "concat", "aresample", "amix", "volume", "loudnorm"] {
            if !(f == "loudnorm" && env!("STAND_IN").starts_with("3.")) { println!(" ... {f} V->V text"); }
        }
    }
}"#;
fn program(version: &str) -> Vec<u8> {
    static DONE: OnceLock<Mutex<HashMap<String, Vec<u8>>>> = OnceLock::new();
    let mut g = DONE.get_or_init(Default::default).lock().unwrap();
    g.entry(version.into())
        .or_insert_with(|| {
            let d = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("stand-in-{version}"));
            fs::create_dir_all(&d).unwrap();
            fs::write(d.join("a.rs"), PROGRAM).unwrap();
            let o = Command::new("rustc")
                .current_dir(&d)
                .args(["-Cstrip=symbols", "-o", "a.exe", "a.rs"])
                .env("STAND_IN", version)
                .output()
                .unwrap();
            assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
            fs::read(d.join("a.exe")).unwrap()
        })
        .clone()
}
fn pair(dir: &Path, ffmpeg: &str, ffprobe: &str) -> String {
    fs::create_dir_all(dir).unwrap();
    fs::write(dir.join("ffmpeg.exe"), program(ffmpeg)).unwrap();
    fs::write(dir.join("ffprobe.exe"), program(ffprobe)).unwrap();
    dir.join("ffmpeg.exe").to_str().unwrap().into()
}
fn archive(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
    let o = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    for (n, b) in files {
        z.start_file(*n, o).unwrap();
        z.write_all(b).unwrap();
    }
    z.finish().unwrap().into_inner()
}
fn engine_zip(version: &str) -> Vec<u8> {
    let p = program(version);
    archive(&[
        ("top/bin/ffmpeg.exe", &p),
        ("top/bin/ffprobe.exe", &p),
        ("top/bin/ffplay.exe", b"not needed"),
        ("top/LICENSE", b"licence text"),
        ("../../outside.txt", b"must never be written"),
    ])
}

/// How the server treats a request.
#[derive(Clone, Copy, PartialEq)]
enum Way {
    Whole,
    /// Closes the connection half way.
    Cut,
    /// Sends half, then nothing.
    Stall,
    /// Takes a moment.
    Slow,
    Missing,
    /// Points somewhere the package doesn't allow.
    Away,
    /// Doesn't say how much is coming, and sends too much.
    Endless,
}
struct Server {
    way: Arc<Mutex<Way>>,
    port: u16,
}
fn serve(body: Vec<u8>, way: Way) -> Server {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let (port, way) = (l.local_addr().unwrap().port(), Arc::new(Mutex::new(way)));
    let w = way.clone();
    std::thread::spawn(move || {
        for mut s in l.incoming().flatten() {
            let (body, way) = (body.clone(), *w.lock().unwrap());
            std::thread::spawn(move || {
                let _ = s.read(&mut [0; 4096]);
                let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", body.len());
                let half = &body[..body.len() / 2];
                let _ = match way {
                    Way::Whole => s.write_all(&[head.as_bytes(), &body].concat()),
                    Way::Cut => s.write_all(&[head.as_bytes(), half].concat()),
                    Way::Stall => {
                        let r = s.write_all(&[head.as_bytes(), half].concat());
                        sleep(Duration::from_secs(30));
                        r
                    }
                    Way::Slow => {
                        let _ = s.write_all(&[head.as_bytes(), half].concat());
                        sleep(Duration::from_millis(1200));
                        s.write_all(&body[body.len() / 2..])
                    }
                    Way::Missing => s.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n"),
                    Way::Away => s.write_all(b"HTTP/1.1 302 Found\r\nLocation: http://localhost:9/x\r\nContent-Length: 0\r\n\r\n"),
                    Way::Endless => s.write_all(&[b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n", &body[..], &body[..]].concat()),
                };
            });
        }
    });
    Server { way, port }
}
fn package(s: &Server, body: &[u8], id: &'static str, version: &'static str) -> Package {
    let url: &'static str =
        Box::leak(format!("http://127.0.0.1:{}/x.zip", s.port).into_boxed_str());
    let hash: String = Sha256::digest(body)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    Package {
        id,
        provider: "test",
        version,
        urls: Box::leak(Box::new([url])),
        hosts: &["127.0.0.1"],
        sha256: Box::leak(hash.into_boxed_str()),
        size: body.len() as u64,
        unpacked: 20_000_000,
        license: "",
        page: "",
        source: "",
    }
}
fn fixed(p: Package) -> &'static Package {
    Box::leak(Box::new(p))
}
/// Everything below the engine folder except the lock.
fn left(core: &Core) -> Vec<String> {
    let mut v: Vec<_> = fs::read_dir(core.dir.join("engines/ffmpeg"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n != ".lock")
        .collect();
    v.sort();
    v
}
fn code<T: std::fmt::Debug>(r: Res<T>) -> String {
    r.unwrap_err().code.unwrap_or_default()
}

#[test]
fn a_kinds_of_engines() {
    let l = Lab::new("engines-a");
    let d = l.dir.parent().unwrap().join("own പരീക്ഷ");
    let good = pair(&d.join("good"), "9.0-x", "9.0-x");
    let e = l.core.set_engine(Some(good.clone()), None).unwrap();
    assert_eq!((e.source, e.version.as_str()), (Source::Chosen, "9.0-x"));
    assert_eq!(l.core.engine_view().state, "ready");
    // A choice that doesn't work leaves the working engine in place.
    let mixed = pair(&d.join("mixed"), "9.0-x", "8.0-x");
    assert_eq!(code(l.core.set_engine(Some(mixed), None)), "invalid");
    let old = pair(&d.join("old"), "3.4", "3.4");
    assert_eq!(code(l.core.set_engine(Some(old), None)), "incompatible");
    let junk = d.join("junk");
    fs::create_dir_all(&junk).unwrap();
    for n in ["ffmpeg.exe", "ffprobe.exe"] {
        fs::write(junk.join(n), b"this isn't a program").unwrap();
    }
    let junk = junk.join("ffmpeg.exe").to_str().unwrap().to_string();
    assert_eq!(code(l.core.set_engine(Some(junk), None)), "invalid");
    let nothing = d.join("none/ffmpeg.exe").to_str().unwrap().to_string();
    assert_eq!(code(l.core.set_engine(Some(nothing), None)), "missing");
    assert_eq!(l.core.engine(false).unwrap().ffmpeg, Path::new(&good));
    assert_eq!(l.core.settings().ffmpeg, Some(good.clone()));
    // Saving other settings can't point MediaKit at another program.
    let mut s = l.core.settings();
    (s.ffmpeg, s.engine) = (Some(r"C:\evil.exe".into()), "managed".into());
    let s = l.core.save_settings(s).unwrap();
    assert_eq!((s.ffmpeg, s.engine.as_str()), (Some(good.clone()), "auto"));
    // The chosen file disappears.
    fs::remove_file(&good).unwrap();
    let v = l.core.engine_view();
    assert_eq!((v.state.as_str(), v.engine.is_none()), ("missing", true));
}

#[test]
fn b_install_update_repair_remove() {
    let l = Lab::new("engines-b");
    let own = l.dir.parent().unwrap().join("own");
    let outside = pair(&own, "9.0-x", "9.0-x");
    l.core.set_engine(Some(outside.clone()), None).unwrap();
    let before = whole(Path::new(&outside));

    let (z1, z2) = (engine_zip("9.1-one"), engine_zip("9.2-two"));
    let (s1, s2) = (serve(z1.clone(), Way::Whole), serve(z2.clone(), Way::Whole));
    let p1 = fixed(package(&s1, &z1, "one", "9.1"));
    let p2 = fixed(package(&s2, &z2, "two", "9.2"));
    let e = l.core.install_package(p1).unwrap();
    assert_eq!((e.source, e.version.as_str()), (Source::Managed, "9.1-one"));
    assert!(e.ffmpeg.starts_with(l.core.dir.join("engines")));
    let v = l.core.engine_view();
    assert!(v.managed.as_ref().unwrap().update && v.state == "ready");
    assert_eq!(left(&l.core), ["one"]);
    // Only the needed files were taken, and nothing went outside.
    let files = |d: &Path| {
        let mut v: Vec<_> = fs::read_dir(d)
            .unwrap()
            .flatten()
            .map(|e| e.file_name())
            .collect();
        v.sort();
        v
    };
    let one = l.core.dir.join("engines/ffmpeg/one");
    assert_eq!(files(&one), ["LICENSE", "bin", "engine.json"]);
    assert_eq!(files(&one.join("bin")), ["ffmpeg.exe", "ffprobe.exe"]);
    assert!(
        !l.core.dir.join("outside.txt").exists()
            && !l.core.dir.join("engines/outside.txt").exists()
    );
    l.core.check_engine().unwrap();

    // An update that fails keeps the working engine.
    *s2.way.lock().unwrap() = Way::Cut;
    assert_eq!(code(l.core.install_package(p2)), "network");
    assert_eq!(l.core.engine(true).unwrap().version, "9.1-one");
    // The same update again, this time complete. The earlier engine is removed afterwards.
    *s2.way.lock().unwrap() = Way::Whole;
    assert_eq!(l.core.install_package(p2).unwrap().version, "9.2-two");
    assert_eq!(left(&l.core), ["two"]);

    // A damaged file is found, and repairing puts it back.
    let probe = l.core.dir.join("engines/ffmpeg/two/bin/ffprobe.exe");
    let mut b = fs::read(&probe).unwrap();
    let n = b.len() - 8;
    b[n] ^= 1;
    fs::write(&probe, &b).unwrap();
    assert_eq!(code(l.core.check_engine()), "invalid");
    assert_eq!(l.core.engine_view().state, "invalid");
    assert_eq!(l.core.install_package(p2).unwrap().version, "9.2-two");
    l.core.check_engine().unwrap();

    // Another session finds the same engine.
    let again = Core::new(&l.core.dir, |_| {}).unwrap();
    assert_eq!(again.engine(false).unwrap().version, "9.2-two");

    // Removing it never touches the user's own FFmpeg.
    l.core.remove_engine().unwrap();
    assert!(left(&l.core).is_empty() && l.core.engine_view().managed.is_none());
    assert_eq!(whole(Path::new(&outside)), before);
    assert_eq!(
        l.core.set_engine(Some(outside), None).unwrap().version,
        "9.0-x"
    );
}

#[test]
fn c_downloads_that_go_wrong() {
    let l = Lab::new("engines-c");
    let good = engine_zip("9.1-one");
    let s = serve(good.clone(), Way::Whole);
    let clean = |why: &str| assert!(left(&l.core).is_empty(), "{why}: {:?}", left(&l.core));
    for (way, want) in [
        (Way::Cut, "network"),
        (Way::Missing, "network"),
        (Way::Away, "network"),
        (Way::Endless, "integrity"),
    ] {
        *s.way.lock().unwrap() = way;
        let r = l
            .core
            .install_package(fixed(package(&s, &good, "x", "9.1")));
        assert_eq!(code(r), want);
        clean(want);
    }
    *s.way.lock().unwrap() = Way::Whole;
    // The right size, but other contents.
    let mut other = good.clone();
    other[100] ^= 1;
    let r = l
        .core
        .install_package(fixed(package(&s, &other, "x", "9.1")));
    assert_eq!(code(r), "integrity");
    clean("hash");
    // An address that isn't on the list is never asked, and only this computer may be asked without HTTPS.
    for (url, hosts) in [
        (
            "http://127.0.0.1:1/x",
            &["www.gyan.dev"] as &'static [&'static str],
        ),
        ("http://www.gyan.dev/x", &["www.gyan.dev"]),
        ("file:///C:/Windows/win.ini", &[""]),
    ] {
        let mut p = package(&s, &good, "x", "9.1");
        (p.urls, p.hosts) = (Box::leak(Box::new([url])), hosts);
        let e = l.core.install_package(fixed(p)).unwrap_err();
        assert!(e.detail.unwrap().contains("isn't allowed"));
    }
    // Everything arrived, but it isn't what it says.
    let p = program("9.1-one");
    for (why, z, version) in [
        ("another version", engine_zip("9.0-x"), "9.1"),
        (
            "no FFprobe",
            archive(&[("t/bin/ffmpeg.exe", &p), ("t/LICENSE", b"x")]),
            "9.1",
        ),
        ("not an archive", b"PK but not really".to_vec(), "9.1"),
        (
            "too large",
            archive(&[
                ("t/bin/ffmpeg.exe", &vec![0; 30_000_000]),
                ("t/bin/ffprobe.exe", &p),
                ("t/LICENSE", b"x"),
            ]),
            "9.1",
        ),
    ] {
        let s = serve(z.clone(), Way::Whole);
        let r = l.core.install_package(fixed(package(&s, &z, "x", version)));
        assert_eq!(code(r), "integrity", "{why}");
        clean(why);
    }
    let z = {
        let (a, b) = (program("9.1-one"), program("9.1-two"));
        archive(&[
            ("t/bin/ffmpeg.exe", &a),
            ("t/bin/ffprobe.exe", &b),
            ("t/LICENSE", b"x"),
        ])
    };
    let s2 = serve(z.clone(), Way::Whole);
    let r = l.core.install_package(fixed(package(&s2, &z, "x", "9.1")));
    assert_eq!(code(r), "invalid");
    clean("a pair that doesn't match");

    // Cancelling works at once, even while the server is silent.
    *s.way.lock().unwrap() = Way::Stall;
    let (core, p) = (l.core.clone(), fixed(package(&s, &good, "x", "9.1")));
    let t = std::thread::spawn(move || core.install_package(p));
    sleep(Duration::from_millis(900));
    assert!(l.core.engine_view().installing);
    let second = l.core.install_package(p).unwrap_err();
    assert!(second.message.contains("already"));
    let at = Instant::now();
    l.core.cancel_engine();
    assert_eq!(code(t.join().unwrap()), "cancelled");
    assert!(at.elapsed() < Duration::from_secs(1));
    clean("cancelled");
}

#[test]
fn d_closed_in_the_middle() {
    let l = Lab::new("engines-d");
    let z = engine_zip("9.1-one");
    let s = serve(z.clone(), Way::Whole);
    l.core
        .install_package(fixed(package(&s, &z, "one", "9.1")))
        .unwrap();
    let root = l.core.dir.join("engines/ffmpeg");
    let restart = || Core::new(&l.core.dir, |_| {}).unwrap();
    // Closed while downloading: the unfinished part goes, the engine stays.
    fs::create_dir_all(root.join(".new-two/bin")).unwrap();
    fs::write(root.join(".new-two/download.zip"), "half").unwrap();
    assert_eq!(restart().engine(false).unwrap().version, "9.1-one");
    assert_eq!(left(&l.core), ["one"]);
    // Closed between moving the old engine away and putting the new one in place.
    fs::rename(root.join("one"), root.join(".old-one")).unwrap();
    assert_eq!(restart().engine(false).unwrap().version, "9.1-one");
    assert_eq!(left(&l.core), ["one"]);
    // Closed after that, before the old one was deleted.
    fs::create_dir_all(root.join(".old-one/bin")).unwrap();
    assert_eq!(restart().engine(false).unwrap().version, "9.1-one");
    assert_eq!(left(&l.core), ["one"]);
    // A folder without its record is never used.
    fs::remove_file(root.join("one/engine.json")).unwrap();
    assert!(manage::installed(&l.core.dir, &Ffmpeg).is_none());
}

/// Changing the engine waits for jobs. Uses the real FFmpeg for them.
#[test]
fn e_jobs_come_first() {
    let l = Lab::new("engines-e");
    l.core.engine(false).expect("FFmpeg must be installed");
    let a = l.make("a.wav", &["-f", "lavfi", "-i", "sine=d=1500"]);
    let job = |name: &str| Request {
        name: Some(name.into()),
        ..l.req(
            &a,
            Operation::Convert {
                track: 0,
                audio: opts("mp3"),
            },
        )
    };
    let busy = || {
        while l.core.running() == 0 {
            sleep(Duration::from_millis(2));
        }
    };
    let one = l.core.start(vec![job("one")]).unwrap().ids[0];
    busy();
    assert_eq!(code(l.core.remove_engine()), "busy");
    assert_eq!(code(l.core.use_engine("found")), "busy");
    assert_eq!(code(l.core.install_engine()), "busy");
    assert_eq!(l.wait(one).status, Status::Completed);

    // A job that starts during the download ends with the engine it began with, and only then the new
    // engine takes over.
    let z = engine_zip("9.1-one");
    let s = serve(z.clone(), Way::Slow);
    let (core, p) = (l.core.clone(), fixed(package(&s, &z, "one", "9.1")));
    let t = std::thread::spawn(move || core.install_package(p).map(|e| (e, now())));
    sleep(Duration::from_millis(900));
    let two = l.core.start(vec![job("two")]).unwrap().ids[0];
    busy();
    let (e, at) = t.join().unwrap().unwrap();
    let j = l.job(two);
    assert_eq!(j.status, Status::Completed, "{:?}", j.error);
    assert!(j.ended.unwrap() <= at && e.source == Source::Managed);
}
