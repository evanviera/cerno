use crate::{check, copies, ffmpeg, hash, ids, is_openable_link, pairing, parse_media_path, parse_range, percent_decode, proxy, scan, store, watch};
use base64::Engine;
use std::fs::{self, File};
use std::path::Path;

const SECRET: &str = "0101010101010101010101010101010101010101010101010101010101010101";

fn public() -> String {
    store::public_key(SECRET).unwrap()
}

#[test]
fn paths_stay_inside_the_folder() {
    let root = Path::new("/r");
    assert!(store::safe_join(root, "cerno-data/notes/a.jsonl").is_ok());
    for bad in ["", "../x", "/etc/passwd", "a/../../b", "a\\..\\b"] {
        assert!(store::safe_join(root, bad).is_err(), "{bad}");
    }
}

#[test]
fn appends_only_to_its_own_notes_and_client_links() {
    let me = public();
    assert_eq!(me.len(), 64);
    assert!(store::may_append(&store::own_notes(&me), &me));
    assert!(store::may_append("cerno-data/notes/client-AbC_-123456789xy.jsonl", &me));
    assert!(!store::may_append("cerno-data/notes/0123456789abcdef.jsonl", &me));
    assert!(!store::may_append("cerno-data/notes/client-short.jsonl", &me));
    assert!(!store::may_append("cerno-data/project.json", &me));
    assert!(!store::may_append("shot.mov", &me));

    let dir = tempfile::tempdir().unwrap();
    let rel = store::own_notes(&me);
    store::append_lines(dir.path(), &rel, &me, &["{\"a\":1}".into()]).unwrap();
    store::append_lines(dir.path(), &rel, &me, &["{\"a\":2}".into()]).unwrap();
    assert_eq!(fs::read_to_string(dir.path().join(&rel)).unwrap(), "{\"a\":1}\n{\"a\":2}\n");
    assert!(store::append_lines(dir.path(), &rel, &me, &["two\nlines".into()]).is_err());
    assert!(store::append_lines(dir.path(), "cerno-data/notes/someone.jsonl", &me, &["{}".into()]).is_err());
    let notes = store::read_notes(dir.path());
    assert_eq!(notes.len(), 1);
    assert_eq!(notes[0].0, rel);
}

#[test]
fn writes_project_once_and_agents_only() {
    let dir = tempfile::tempdir().unwrap();
    store::write_text(dir.path(), "cerno-data/project.json", "{\"id\":1}").unwrap();
    assert!(store::write_text(dir.path(), "cerno-data/project.json", "{\"id\":2}").is_err());
    assert_eq!(store::read_text(dir.path(), "cerno-data/project.json").unwrap(), "{\"id\":1}");
    store::write_text(dir.path(), "cerno-data/AGENTS.md", "hello").unwrap();
    store::write_text(dir.path(), "cerno-data/AGENTS.md", "hello again").unwrap();
    assert!(store::write_text(dir.path(), "shot.mov", "x").is_err());
    assert!(store::write_text(dir.path(), "cerno-data/notes/x.jsonl", "x").is_err());
    assert!(store::read_text(dir.path(), "shot.mov").is_none());
}

#[test]
fn new_files_never_overwrite() {
    let dir = tempfile::tempdir().unwrap();
    let a = store::write_new(dir.path(), "frame.png", b"1").unwrap();
    let b = store::write_new(dir.path(), "frame.png", b"2").unwrap();
    assert_eq!(a.file_name().unwrap(), "frame.png");
    assert_eq!(b.file_name().unwrap(), "frame 2.png");
    assert_eq!(fs::read(&a).unwrap(), b"1");
    assert_eq!(store::clean_name("a/b:c?.png"), "a-b-c-.png");
}

#[test]
fn scan_finds_media_and_skips_cerno_data_and_hidden() {
    let dir = tempfile::tempdir().unwrap();
    let r = dir.path();
    for f in [
        "sh010/sh010_v001.mov",
        "sh010/sh010_v002.MP4",
        "stills/key.png",
        "notes.txt",
        ".hidden/x.mov",
        "cerno-data/media/x/review.mp4",
        "sh020/.x.mov",
        "RP.prproj",
        "RP_ref.prproj.mp4",
        "Adobe Premiere Pro Video Previews/RP.PRV/render.mov",
        "edit/Adobe Premiere Pro Auto-Save/RP--1.prproj",
        "Avid MediaFiles/MXF/1/A01.mxf",
        "Cut.fcpbundle/Cut/Render Files/x.mov",
        "doc.pdf",
    ] {
        fs::create_dir_all(r.join(f).parent().unwrap()).unwrap();
        fs::write(r.join(f), b"x").unwrap();
    }
    let found: Vec<String> = scan::scan(r).into_iter().map(|f| f.path).collect();
    assert_eq!(found, vec!["RP_ref.prproj.mp4", "sh010/sh010_v001.mov", "sh010/sh010_v002.MP4", "stills/key.png"]);
}

#[test]
fn content_ids_follow_content_not_names() {
    let dir = tempfile::tempdir().unwrap();
    let r = dir.path();
    let big: Vec<u8> = (0..3_000_000u32).map(|i| (i % 251) as u8).collect();
    fs::write(r.join("a.mov"), &big).unwrap();
    fs::write(r.join("renamed.mov"), &big).unwrap();
    let mut changed = big.clone();
    *changed.last_mut().unwrap() ^= 1;
    fs::write(r.join("b.mov"), &changed).unwrap();
    let a = ids::media_id(r, &["a.mov".into()]);
    assert_eq!(a.len(), 16);
    assert_eq!(a, ids::media_id(r, &["renamed.mov".into()]));
    assert_ne!(a, ids::media_id(r, &["b.mov".into()]));
    assert_eq!(ids::media_id(r, &["missing.mov".into()]), "");
    let seq = ids::media_id(r, &["a.mov".into(), "b.mov".into()]);
    assert_eq!(seq.len(), 16);
    assert_ne!(seq, a);
}

#[test]
fn pairing_notes_and_cards() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    pairing::write_card(d, "cerno", "{\"app\":\"cerno\"}").unwrap();
    assert_eq!(pairing::read_card(d, "cerno").unwrap(), "{\"app\":\"cerno\"}");
    assert!(pairing::read_card(d, "../x").is_none());
    let name = pairing::leave_note(d, "cerno", "atrium", "{\"format\":1}", 1_700_000_000_000).unwrap();
    assert!(name.starts_with("1700000000000-cerno-") && name.ends_with(".json"));
    assert_eq!(pairing::read_notes(d, "atrium").len(), 1);
    assert!(pairing::leave_note(d, "cerno", "atrium", "not json", 1).is_err());
    assert!(pairing::leave_note(d, "cerno", "cerno", "{}", 1).is_err());
    pairing::write_card(d, "locus", "{\"boards\":[{\"id\":\"b\",\"name\":\"Refs\",\"path\":\"/boards/refs\"}]}").unwrap();
    assert_eq!(pairing::locus_board_paths(d), vec![std::path::PathBuf::from("/boards/refs")]);
}

#[test]
fn media_urls_and_links() {
    let root = "/Users/me/Drive/Lamplight";
    let b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(root);
    let (r, id, file) = parse_media_path(&format!("/{b64}%2F0123456789abcdef%2Freview.mp4")).unwrap();
    assert_eq!(r, Path::new(root));
    assert_eq!((id.as_str(), file.as_str()), ("0123456789abcdef", "review.mp4"));
    assert!(store::media_file(&r, &id, &file).is_some());
    assert!(store::media_file(&r, "0123456789abcdef", "../../x").is_none());
    assert!(store::media_file(&r, "nothex", "review.mp4").is_none());
    assert_eq!(percent_decode("a%20b%2"), "a b%2");
    assert!(is_openable_link("https://review.forme.md/s/x#k"));
    assert!(is_openable_link("limn://card/1"));
    assert!(!is_openable_link("file:///etc/passwd"));
    assert!(!is_openable_link("javascript:alert(1)"));
}

#[test]
fn watcher_cares_about_media_notes_and_finished_copies() {
    assert!(watch::interesting("sh010/sh010_v003.mov"));
    assert!(watch::interesting("cerno-data/notes/0123456789abcdef.jsonl"));
    assert!(watch::interesting("cerno-data/media/0123456789abcdef/meta.json"));
    assert!(!watch::interesting("cerno-data/media/0123456789abcdef/review.mp4.part"));
    assert!(!watch::interesting(".hidden/x.mov"));
    assert!(!watch::interesting("notes.txt"));
}

#[test]
fn probe_reading() {
    assert_eq!(ffmpeg::parse_rate("24000/1001"), Some((24000, 1001)));
    assert_eq!(ffmpeg::parse_rate("0/0"), None);
    let json: serde_json::Value = serde_json::from_str(
        r#"{"streams":[{"codec_type":"video","codec_name":"prores","width":4096,"height":2160,"r_frame_rate":"24000/1001","avg_frame_rate":"24000/1001","nb_frames":"240","tags":{"timecode":"01:00:10:00"}},{"codec_type":"audio"}],"format":{"duration":"10.01"}}"#,
    )
    .unwrap();
    let p = ffmpeg::parse_probe(&json).unwrap();
    assert_eq!((p.width, p.height, p.fps, p.frames, p.has_audio), (4096, 2160, (24000, 1001), 240, true));
    assert_eq!(p.codec, "prores");
    assert_eq!(p.timecode.as_deref(), Some("01:00:10:00"));
}

#[test]
fn byte_ranges() {
    assert_eq!(parse_range("bytes=0-0", 100), Some((0, 0)));
    assert_eq!(parse_range("bytes=10-", 100), Some((10, 99)));
    assert_eq!(parse_range("bytes=90-500", 100), Some((90, 99)));
    assert_eq!(parse_range("bytes=-10", 100), Some((90, 99)));
    assert_eq!(parse_range("bytes=100-", 100), None);
    assert_eq!(parse_range("bytes=5-2", 100), None);
    assert_eq!(parse_range("items=0-1", 100), None);
    // a media element's open-ended first request gets a piece, not gigabytes
    let big = 10 * 1024 * 1024 * 1024u64;
    let (a, b) = parse_range("bytes=0-", big).unwrap();
    assert_eq!(a, 0);
    assert!(b < 100 * 1024 * 1024);
}

#[test]
fn copy_sizes_follow_the_picture() {
    let r = ffmpeg::review_kbps(1920, 1080, 24.0);
    assert!((9_000..=11_000).contains(&r), "{r}");
    assert!(ffmpeg::review_kbps(1920, 1080, 60.0) > r);
    assert_eq!(ffmpeg::review_kbps(320, 240, 24.0), 2_500);
    let s = ffmpeg::scrub_kbps(640, 360, 24.0);
    assert!((1_500..=3_000).contains(&s), "{s}");
    let args = ffmpeg::Encoder::VideoToolbox.review_args(r);
    assert!(args.windows(2).any(|w| w[0] == "-b:v" && w[1] == format!("{r}k")));
    assert!(args.windows(2).any(|w| w[0] == "-g" && w[1] == "12"));
}

#[test]
fn online_only_files_find_a_teammates_copies() {
    let dir = tempfile::tempdir().unwrap();
    let media = dir.path().join("cerno-data/media/0123456789abcdef");
    fs::create_dir_all(&media).unwrap();
    fs::write(media.join("meta.json"), r#"{"id":"0123456789abcdef","source":{"name":"cut_v71.mp4","size":4534958437,"path":"2026-12-15/cut_v71.mp4"}}"#).unwrap();
    // someone else's id in the wrong folder doesn't count
    let wrong = dir.path().join("cerno-data/media/aaaaaaaaaaaaaaaa");
    fs::create_dir_all(&wrong).unwrap();
    fs::write(wrong.join("meta.json"), r#"{"id":"bbbbbbbbbbbbbbbb","source":{"name":"x.mp4","size":1,"path":"x.mp4"}}"#).unwrap();
    let index = ids::copies_index(dir.path());
    assert_eq!(ids::from_copies(&index, "2026-12-15/cut_v71.mp4", 4534958437), "0123456789abcdef");
    assert_eq!(ids::from_copies(&index, "moved/cut_v71.mp4", 4534958437), "0123456789abcdef");
    assert_eq!(ids::from_copies(&index, "2026-12-15/cut_v71.mp4", 5), "");
    assert_eq!(ids::from_copies(&index, "x.mp4", 1), "");
}

#[test]
fn downloads_read_files_through() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("a.mov"), vec![7u8; 9 * 1024 * 1024]).unwrap();
    let mut seen = Vec::new();
    store::download(dir.path(), &["a.mov".into()], |done, total| seen.push((done, total))).unwrap();
    assert_eq!(seen.first(), Some(&(0, 9 * 1024 * 1024)));
    assert_eq!(seen.last(), Some(&(9 * 1024 * 1024, 9 * 1024 * 1024)));
    assert!(store::download(dir.path(), &["../x".into()], |_, _| {}).is_err());
}

#[test]
fn a_sessions_copies_are_here_or_not() {
    let dir = tempfile::tempdir().unwrap();
    let id = "00000000000000aa";
    assert_eq!(copies::state(dir.path(), id), "none");
    let media = dir.path().join("cerno-data/media").join(id);
    fs::create_dir_all(&media).unwrap();
    // Notes about a copy that hasn't synced in yet aren't a copy.
    fs::write(media.join("meta.json"), "{}").unwrap();
    assert_eq!(copies::state(dir.path(), id), "none");
    fs::write(media.join("review.mp4"), vec![1u8; 20 * 1024 * 1024]).unwrap();
    assert_eq!(copies::state(dir.path(), id), "here");
    assert_eq!(copies::state(dir.path(), "../../etc"), "none");
    // A newer ask ends the one before it.
    let turns = copies::Turn::default();
    let first = turns.take();
    assert!(turns.is(first));
    let second = turns.take();
    assert!(!turns.is(first) && turns.is(second));
    // Stopping leaves the rest unread.
    let mut seen = 0;
    let done = store::read_through(&[media.join("review.mp4")], |at, _| {
        seen = at;
        at < 8 * 1024 * 1024
    });
    assert_eq!((done, seen), (Ok(false), 8 * 1024 * 1024));
}

/// 0.1.0 tested its encoder with lavfi, which the bundled Mac ffmpeg doesn't
/// have, so every file failed. The check must work on an ffmpeg without it.
#[cfg(unix)]
#[test]
fn encoder_check_needs_no_lavfi() {
    use std::os::unix::fs::PermissionsExt;
    let Some(real) = ffmpeg::find("ffmpeg") else {
        eprintln!("no ffmpeg here; skipping");
        return;
    };
    let listed = String::from_utf8_lossy(&ffmpeg::command(&real).args(["-hide_banner", "-encoders"]).output().unwrap().stdout).into_owned();
    if !listed.contains(" libx264 ") {
        eprintln!("no libx264 here; skipping");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let wrapper = dir.path().join("ffmpeg");
    fs::write(&wrapper, format!("#!/bin/sh\nfor a in \"$@\"; do [ \"$a\" = lavfi ] && exit 9; done\nexec '{}' \"$@\"\n", real.display())).unwrap();
    fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(ffmpeg::works(&wrapper, ffmpeg::Encoder::X264));
    assert!(!ffmpeg::works(&wrapper, ffmpeg::Encoder::VideoToolbox) || cfg!(target_os = "macos"));
}

#[test]
fn claims_go_stale() {
    let dir = tempfile::tempdir().unwrap();
    let now = 10_000_000;
    fs::write(dir.path().join("claim-aaaa.json"), format!("{{\"name\":\"Gabe\",\"at\":{}}}", now - 1000)).unwrap();
    assert_eq!(proxy::claimed_by(dir.path(), "claim-mine.json", now).as_deref(), Some("Gabe"));
    assert_eq!(proxy::claimed_by(dir.path(), "claim-aaaa.json", now), None);
    assert_eq!(proxy::claimed_by(dir.path(), "claim-mine.json", now + proxy::STALE_MS), None);
}

/// The real thing, when this computer has ffmpeg: a movie, a sequence and a still.
#[test]
fn makes_review_copies() {
    let Ok(t) = ffmpeg::tools() else {
        eprintln!("no ffmpeg here; skipping");
        return;
    };
    let dir = tempfile::tempdir().unwrap();
    let r = dir.path();
    let run = |args: &[&str]| assert!(ffmpeg::command(&t.ffmpeg).args(["-hide_banner", "-loglevel", "error", "-y"]).args(args).status().unwrap().success());
    run(&["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=24000/1001:d=2.002", "-f", "lavfi", "-i", "sine=d=2.002", "-c:v", "mpeg4", "-q:v", "4", "-c:a", "aac", &r.join("sh010_v001.mov").to_string_lossy()]);
    fs::create_dir_all(r.join("seq")).unwrap();
    run(&["-f", "lavfi", "-i", "testsrc2=s=320x180:r=24", "-frames:v", "10", "-start_number", "1001", &r.join("seq/plate.%04d.png").to_string_lossy()]);
    run(&["-f", "lavfi", "-i", "testsrc2=s=800x600", "-frames:v", "1", &r.join("key.png").to_string_lossy()]);

    let me = public();
    let send = |_p: proxy::Progress| {};
    let work = |id: &str, kind: &str, paths: Vec<String>, fps: Option<(u32, u32)>| proxy::Work { root: r.to_path_buf(), job: proxy::Job { id: id.into(), kind: kind.into(), paths, fps }, name: "Test".into() };

    assert!(proxy::make(&work("0000000000000001", "video", vec!["sh010_v001.mov".into()], None), &me, &send).unwrap());
    let media = r.join("cerno-data/media/0000000000000001");
    let meta: serde_json::Value = serde_json::from_str(&fs::read_to_string(media.join("meta.json")).unwrap()).unwrap();
    assert_eq!(meta["frames"], 48);
    assert_eq!(meta["fps"], serde_json::json!([24000, 1001]));
    assert_eq!(meta["hasAudio"], true);
    assert_eq!(meta["audio"], "audio.m4a");
    assert_eq!(meta["source"]["path"], "sh010_v001.mov");
    let src = hash::source_of(dir.path(), "0000000000000001").unwrap();
    assert!(hash::is_source(&src, "sh010_v001.mov", hash::stat(&[dir.path().join("sh010_v001.mov")]).unwrap()));
    assert_eq!(src.hash, hash::full(&[dir.path().join("sh010_v001.mov")], &mut |_| true));
    assert!(meta.get("scrub").is_none());
    for f in ["review.mp4", "scrub.mp4", "audio.m4a", "poster.jpg", "strip.jpg", "wave.bin"] {
        assert!(media.join(f).is_file(), "{f}");
    }
    // The waveform: one peak per bucket, and a sine has sound in every one.
    assert_eq!(meta["wave"], true);
    let wave = fs::read(media.join("wave.bin")).unwrap();
    assert_eq!(wave.len(), 512);
    assert!(wave[10..500].iter().all(|&v| v > 50), "{:?}", &wave[..20]);
    // A copy made before waveforms gets one later, from its own sound.
    fs::remove_file(media.join("wave.bin")).unwrap();
    let mut old = meta.clone();
    old.as_object_mut().unwrap().remove("wave");
    fs::write(media.join("meta.json"), serde_json::to_string(&old).unwrap()).unwrap();
    assert!(proxy::make(&work("0000000000000001", "wave", vec!["sh010_v001.mov".into()], None), &me, &send).unwrap());
    let again: serde_json::Value = serde_json::from_str(&fs::read_to_string(media.join("meta.json")).unwrap()).unwrap();
    assert_eq!(again["wave"], true);
    assert_eq!(fs::read(media.join("wave.bin")).unwrap(), wave);
    assert!(!fs::read_dir(&media).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().starts_with("claim-")));
    // Keyframes: every 12th frame in the review copy, every frame in the scrub copy.
    let keys = |file: &str| -> Vec<bool> {
        let out = ffmpeg::command(&t.ffprobe).args(["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=flags", "-of", "csv=p=0"]).arg(media.join(file)).output().unwrap();
        String::from_utf8_lossy(&out.stdout).lines().map(|l| l.starts_with('K')).collect()
    };
    let review = keys("review.mp4");
    assert_eq!(review.len(), 48);
    assert!(review.iter().enumerate().all(|(i, k)| *k == (i % 12 == 0)), "{review:?}");
    assert!(keys("scrub.mp4").iter().all(|k| *k));
    // Done already: nothing to do.
    assert!(proxy::make(&work("0000000000000001", "video", vec!["sh010_v001.mov".into()], None), &me, &send).unwrap());

    let frames: Vec<String> = (1001..1011).map(|n| format!("seq/plate.{n}.png")).collect();
    assert!(proxy::make(&work("0000000000000002", "sequence", frames, Some((24, 1))), &me, &send).unwrap());
    let meta: serde_json::Value = serde_json::from_str(&fs::read_to_string(r.join("cerno-data/media/0000000000000002/meta.json")).unwrap()).unwrap();
    assert_eq!(meta["frames"], 10);
    assert_eq!(meta["hasAudio"], false);

    assert!(proxy::make(&work("0000000000000003", "image", vec!["key.png".into()], None), &me, &send).unwrap());
    let meta: serde_json::Value = serde_json::from_str(&fs::read_to_string(r.join("cerno-data/media/0000000000000003/meta.json")).unwrap()).unwrap();
    assert_eq!((meta["frames"].as_u64(), meta["width"].as_u64()), (Some(1), Some(800)));
    assert!(r.join("cerno-data/media/0000000000000003/still.jpg").is_file());

    // A feature-length cut: a smaller scrub copy, and the strip comes from seeking.
    run(&["-f", "lavfi", "-i", "testsrc2=s=960x540:r=1:d=1260", "-c:v", "mpeg4", "-q:v", "8", &r.join("feature_v001.mp4").to_string_lossy()]);
    assert!(proxy::make(&work("0000000000000004", "video", vec!["feature_v001.mp4".into()], None), &me, &send).unwrap());
    let long = r.join("cerno-data/media/0000000000000004");
    let meta: serde_json::Value = serde_json::from_str(&fs::read_to_string(long.join("meta.json")).unwrap()).unwrap();
    assert_eq!(meta["frames"], 1260);
    assert!(meta.get("scrub").is_none());
    assert!(meta.get("audio").is_none());
    assert!(long.join("strip.jpg").is_file() && long.join("review.mp4").is_file());
    let size = |file: &Path| -> String {
        let out = ffmpeg::command(&t.ffprobe).args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0"]).arg(file).output().unwrap();
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    };
    assert_eq!(size(&long.join("scrub.mp4")), "384,216");
    assert_eq!(size(&media.join("scrub.mp4")), "640,360");

    // Copies made by 0.1.1 without a scrub copy get one from the review copy.
    fs::remove_file(long.join("scrub.mp4")).unwrap();
    let mut old = meta.clone();
    old["scrub"] = serde_json::json!(false);
    fs::write(long.join("meta.json"), serde_json::to_string_pretty(&old).unwrap()).unwrap();
    assert!(proxy::make(&work("0000000000000004", "scrub", vec!["feature_v001.mp4".into()], None), &me, &send).unwrap());
    let meta: serde_json::Value = serde_json::from_str(&fs::read_to_string(long.join("meta.json")).unwrap()).unwrap();
    assert!(meta.get("scrub").is_none());
    assert_eq!(meta["frames"], 1260);
    assert_eq!(ffmpeg::count_frames(&t, &long.join("scrub.mp4")).unwrap(), 1260);
    assert_eq!(size(&long.join("scrub.mp4")), "384,216");
    assert!(!long.join("scrub.mp4.part").exists());
    assert!(!fs::read_dir(&long).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().starts_with("claim-")));

    // Anamorphic (HDV): square pixels at the display shape, not squashed.
    run(&["-f", "lavfi", "-i", "testsrc2=s=1440x1080:r=25,setsar=4/3", "-frames:v", "3", "-c:v", "mpeg4", &r.join("hdv_v001.mp4").to_string_lossy()]);
    assert!(proxy::make(&work("0000000000000005", "video", vec!["hdv_v001.mp4".into()], None), &me, &send).unwrap());
    let hdv = r.join("cerno-data/media/0000000000000005");
    assert_eq!(size(&hdv.join("review.mp4")), "1920,1080");
    assert_eq!(size(&hdv.join("scrub.mp4")), "640,360");

    // Sound only: no picture, so it isn't a movie for Cerno.
    run(&["-f", "lavfi", "-i", "sine=d=1", "-c:a", "aac", &r.join("temp_vo.mov").to_string_lossy()]);
    assert_eq!(proxy::make(&work("0000000000000006", "video", vec!["temp_vo.mov".into()], None), &me, &send), Err(ffmpeg::NO_PICTURE.to_string()));

    // The check before listing: picture yes, sound only no, junk unreadable, gone missing.
    fs::write(r.join("broken.mov"), b"not a movie at all").unwrap();
    let items: Vec<check::CheckItem> = [("a", "sh010_v001.mov"), ("b", "temp_vo.mov"), ("c", "broken.mov"), ("d", "gone.mov"), ("e", "hdv_v001.mp4")]
        .iter()
        .map(|(id, path)| check::CheckItem { id: id.to_string(), path: path.to_string() })
        .collect();
    let checked = check::check_all(t, r, &items);
    assert!(checked[0].seconds.is_some_and(|s| s > 0.5 && s < 60.0), "running time: {:?}", checked[0].seconds);
    assert_eq!(checked[1].seconds, None);
    let got: Vec<(String, &str)> = checked.into_iter().map(|v| (v.id, v.verdict)).collect();
    assert_eq!(got, vec![("a".into(), "ok"), ("b".into(), "no-picture"), ("c".into(), "unreadable"), ("d".into(), "missing"), ("e".into(), "ok")]);
}

#[test]
fn new_items_go_ahead_of_scrub_upgrades() {
    assert_eq!(proxy::slot(&[], "video"), 0);
    assert_eq!(proxy::slot(&["video", "image"], "video"), 2);
    assert_eq!(proxy::slot(&["video", "scrub", "scrub"], "image"), 1);
    assert_eq!(proxy::slot(&["scrub", "scrub"], "video"), 0);
    assert_eq!(proxy::slot(&["video", "scrub"], "scrub"), 2);
}

#[test]
fn waveform_peaks() {
    assert_eq!(ffmpeg::wave_buckets(1.0), 512);
    assert_eq!(ffmpeg::wave_buckets(103.0), 5150);
    assert_eq!(ffmpeg::wave_buckets(5820.0), 8192);
    let samples: Vec<i16> = vec![0, 0, 100, -32768, 0, 0, 8192, 0];
    assert_eq!(ffmpeg::peaks_of(&samples, 4), vec![0, 255, 0, 128]);
    assert_eq!(ffmpeg::peaks_of(&[], 3), vec![0, 0, 0]);
    assert!(proxy::is_upgrade("wave") && proxy::is_upgrade("scrub") && !proxy::is_upgrade("video"));
    assert_eq!(proxy::slot(&["video", "wave"], "image"), 1);
}

#[test]
fn verdicts() {
    let timed = ffmpeg::Probe { frames: 48, fps: (24, 1), ..Default::default() };
    assert_eq!(check::seconds_of(&timed), Some(2.0));
    assert_eq!(check::seconds_of(&ffmpeg::Probe::default()), None);
    let probe = |w, h| Ok(ffmpeg::Probe { width: w, height: h, ..Default::default() });
    assert_eq!(check::verdict_of(probe(1920, 1080)).0, "ok");
    assert_eq!(check::verdict_of(probe(0, 0)).0, "no-picture");
    assert_eq!(check::verdict_of(Err(ffmpeg::NO_PICTURE.into())).0, "no-picture");
    assert_eq!(check::verdict_of(Err("moov atom not found".into())).0, "unreadable");
}

#[test]
fn strip_frames_stay_inside() {
    // 140492 frames is the 97-minute cut whose strip seek to the last frame came back empty.
    for n in [1u64, 2, 19, 20, 48, 1260, 140492] {
        let f = proxy::strip_frames(n);
        assert_eq!(f.len(), 20);
        assert!(f.iter().all(|&x| x < n), "{n}: {f:?}");
        assert!(f.windows(2).all(|w| w[0] <= w[1]));
    }
    assert!(*proxy::strip_frames(140492).last().unwrap() < 140492 - 24);
}

/// Real files on a real machine, by hand: `CERNO_REAL_DIR=<folder> cargo test
/// --release real_folder -- --ignored --nocapture`. Makes review copies for
/// every local movie in the folder (into its cerno-data/) with whatever ffmpeg
/// `ffmpeg::find` picks (put the bundled one first on the PATH), and reports
/// the encoder, time and sizes. Use a copy of the files, not a team folder.
#[test]
#[ignore]
fn real_folder() {
    let Some(dir) = std::env::var_os("CERNO_REAL_DIR") else { return };
    let root = std::path::PathBuf::from(dir);
    let t = ffmpeg::tools().expect("ffmpeg");
    println!("ffmpeg {} at {}, encoder {}", t.version, t.ffmpeg.display(), t.encoder.name());
    let me = public();
    for f in scan::scan(&root) {
        let ext = f.path.rsplit('.').next().unwrap_or("").to_lowercase();
        if !["mov", "mp4", "m4v", "mxf", "mkv"].contains(&ext.as_str()) || !f.local {
            continue;
        }
        let id = ids::media_id(&root, std::slice::from_ref(&f.path));
        let started = std::time::Instant::now();
        let work = proxy::Work { root: root.clone(), job: proxy::Job { id: id.clone(), kind: "video".into(), paths: vec![f.path.clone()], fps: None }, name: "Studio test".into() };
        let made = proxy::make(&work, &me, &|_p: proxy::Progress| {});
        let secs = started.elapsed().as_secs_f64();
        let media = root.join("cerno-data/media").join(&id);
        let size = |n: &str| fs::metadata(media.join(n)).map(|m| m.len() as f64 / 1e6).unwrap_or(0.0);
        let meta = fs::read_to_string(media.join("meta.json")).unwrap_or_default();
        println!(
            "{}\n  id {id} made {made:?} in {secs:.0}s; review {:.0} MB, scrub {:.0} MB, audio {:.0} MB, source {:.0} MB\n  {}",
            f.path,
            size("review.mp4"),
            size("scrub.mp4"),
            size("audio.m4a"),
            f.size as f64 / 1e6,
            meta.replace('\n', " ")
        );
        assert!(matches!(made, Ok(true)), "{made:?}");
    }
}

/// Two files that differ only in the middle share a quick id. Read through,
/// the one the copies weren't made from gets an id of its own.
#[test]
fn full_hashes_tell_lookalikes_apart() {
    let dir = tempfile::tempdir().unwrap();
    let r = dir.path();
    let me = public();
    let big: Vec<u8> = (0..5_000_000u32).map(|i| (i % 251) as u8).collect();
    let mut other = big.clone();
    other[2_500_000] ^= 1;
    fs::write(r.join("a_v001.mov"), &big).unwrap();
    fs::write(r.join("a_v002.mov"), &other).unwrap();
    fs::write(r.join("copy.mov"), &big).unwrap();
    let one = |p: &str| vec![p.to_string()];
    let id = ids::media_id(r, &one("a_v001.mov"));
    assert_eq!(id, ids::media_id(r, &one("a_v002.mov")));

    let stat = |p: &str| hash::stat(&[r.join(p)]).unwrap();
    let whole = hash::full(&[r.join("a_v001.mov")], &mut |_| true).unwrap();
    let meta = |source: serde_json::Value, made: u64| {
        let d = r.join("cerno-data/media").join(&id);
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("meta.json"), serde_json::json!({ "id": id, "source": source, "madeAt": made }).to_string()).unwrap();
    };
    let s = stat("a_v001.mov");
    meta(serde_json::json!({ "path": "a_v001.mov", "size": s.size, "mtime": s.mtime, "hash": whole }), s.mtime + 1000);

    let cache = r.join("hashes.json");
    let known = hash::Known::load(cache.clone());
    let ask = |p: &str| hash::Ask { paths: one(p), id: id.clone() };
    let check = |p: &str, known: &hash::Known| {
        let mut read = 0usize;
        let split = hash::check(r, &ask(p), known, &me, "Evan", &mut |n| {
            read += n;
            true
        });
        (split, read)
    };
    // The file itself isn't read; a real copy keeps the id; the look-alike doesn't.
    assert_eq!(check("a_v001.mov", &known), (false, 0));
    assert_eq!(check("copy.mov", &known), (false, 5_000_000));
    assert_eq!(check("a_v002.mov", &known), (true, 5_000_000));
    assert_eq!(hash::settle(r, &one("a_v001.mov"), id.clone(), &known), id);
    assert_eq!(hash::settle(r, &one("copy.mov"), id.clone(), &known), id);
    let own = hash::settle(r, &one("a_v002.mov"), id.clone(), &known);
    assert_ne!(own, id);
    assert!(store::is_hex(&own, 16));
    // It's remembered, so nothing is read again after a restart.
    let again = hash::Known::load(cache);
    assert_eq!(check("a_v002.mov", &again), (true, 0));
    assert_eq!(hash::settle(r, &one("a_v002.mov"), id.clone(), &again), own);

    // Copies from before hashes were kept: the file they were made from is read first, and recorded.
    meta(serde_json::json!({ "path": "a_v001.mov", "size": s.size }), s.mtime + 1000);
    let fresh = hash::Known::load(r.join("other.json"));
    assert_eq!(check("a_v002.mov", &fresh), (true, 10_000_000));
    assert_eq!(hash::source_of(r, &id).unwrap().hash, Some(whole));
    assert!(fs::read_dir(r.join("cerno-data/media").join(&id)).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().starts_with("claim-")));
    // That file is gone: nothing to compare with, so the id stands.
    meta(serde_json::json!({ "path": "gone.mov", "size": s.size }), s.mtime + 1000);
    let fresh = hash::Known::load(r.join("third.json"));
    assert_eq!(check("a_v002.mov", &fresh), (false, 0));
}

#[test]
fn a_file_exported_over_itself_finds_its_latest_copies() {
    let dir = tempfile::tempdir().unwrap();
    for (id, made) in [("aaaaaaaaaaaaaaaa", 5), ("bbbbbbbbbbbbbbbb", 9), ("cccccccccccccccc", 7)] {
        let d = dir.path().join("cerno-data/media").join(id);
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("meta.json"), format!(r#"{{"id":"{id}","madeAt":{made},"source":{{"name":"x.mov","size":5,"path":"x.mov"}}}}"#)).unwrap();
    }
    assert_eq!(ids::from_copies(&ids::copies_index(dir.path()), "x.mov", 5), "bbbbbbbbbbbbbbbb");
}

#[test]
fn only_picked_files_can_be_sent_and_only_unchanged() {
    use crate::sends;
    let config = tempfile::tempdir().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("master.mov");
    fs::write(&file, b"0123456789").unwrap();
    assert!(sends::read(config.path(), &file.to_string_lossy(), 0, 10).is_err());

    let picked = sends::pick(config.path(), &[file.clone(), dir.path().to_path_buf()]).unwrap();
    assert_eq!(picked.len(), 1, "folders are left out");
    assert_eq!((picked[0].name.as_str(), picked[0].size, picked[0].local), ("master.mov", 10, true));
    let id = picked[0].id.clone();
    assert_eq!(sends::read(config.path(), &id, 2, 3).unwrap(), b"234");
    assert_eq!(sends::read(config.path(), &id, 8, 100).unwrap(), b"89");
    assert_eq!(sends::read(config.path(), &id, 50, 5).unwrap(), b"");

    // Changed, even to the same length: sealing it again would be unsafe.
    fs::write(&file, b"9876543210").unwrap();
    later(&file, 5);
    assert!(sends::read(config.path(), &id, 0, 10).unwrap_err().contains("changed"));

    // Picked again, it's a new pick: an upload of what it was still can't read it.
    let again = sends::pick(config.path(), &[file]).unwrap()[0].id.clone();
    assert_eq!(sends::read(config.path(), &again, 0, 2).unwrap(), b"98");
    assert!(sends::read(config.path(), &id, 0, 10).unwrap_err().contains("changed"));
    sends::forget(config.path(), &[again.clone()]).unwrap();
    assert!(sends::read(config.path(), &again, 0, 2).is_err());
}

fn later(file: &Path, secs: u64) {
    File::options().write(true).open(file).unwrap().set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(secs)).unwrap();
}

#[test]
fn a_folder_is_sent_as_one_zip_the_same_from_any_place() {
    use crate::sends;
    let config = tempfile::tempdir().unwrap();
    let home = tempfile::tempdir().unwrap();
    let dir = home.path().join("sh010 cömp");
    fs::create_dir_all(dir.join("beauty")).unwrap();
    fs::create_dir_all(dir.join("cerno-data/notes")).unwrap();
    fs::write(dir.join("cerno-data/notes/a.jsonl"), b"private").unwrap();
    fs::write(dir.join(".DS_Store"), b"x").unwrap();
    fs::write(dir.join("Thumbs.db"), b"x").unwrap();
    fs::write(dir.join("empty.txt"), b"").unwrap();
    for n in 1001..1021u32 {
        fs::write(dir.join(format!("beauty/sh010.{n}.exr")), (0..3000 + n).map(|i| (i.wrapping_mul(n) >> 3) as u8).collect::<Vec<_>>()).unwrap();
    }
    let p = sends::pick_folders(config.path(), &[dir.clone()]).unwrap().remove(0);
    assert_eq!((p.name.as_str(), p.files), ("sh010 cömp.zip", Some(21)));

    let whole = sends::read(config.path(), &p.id, 0, u64::MAX).unwrap();
    assert_eq!(whole.len() as u64, p.size);
    // Read back to front and in odd pieces by one that knows no checksums yet, as an upload does after a restart.
    let fresh = tempfile::tempdir().unwrap();
    assert_eq!(sends::pick_folders(fresh.path(), &[dir.clone()]).unwrap()[0].id, p.id);
    for step in [777u64, 5000] {
        let mut at = whole.len() as u64 / step * step;
        loop {
            let got = sends::read(fresh.path(), &p.id, at, step).unwrap();
            assert_eq!(got, whole[at as usize..(at + step).min(p.size) as usize]);
            if at == 0 {
                break;
            }
            at -= step;
        }
    }
    let zip = home.path().join("out.zip");
    fs::write(&zip, &whole).unwrap();
    // Read by someone else's zip reader, where there is one.
    if let Ok(o) = std::process::Command::new("python3").args(["-I", "-c", PY_ZIP]).arg(&zip).output() {
        assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
        let said = String::from_utf8_lossy(&o.stdout).into_owned();
        assert!(said.starts_with("21 None sh010 c\\xf6mp/beauty/sh010.1001.exr 4001"), "{said}");
    }

    // One frame rendered again: what's left of the upload stops.
    fs::write(dir.join("beauty/sh010.1010.exr"), vec![7u8; 4010]).unwrap();
    later(&dir.join("beauty/sh010.1010.exr"), 5);
    assert!(sends::read(config.path(), &p.id, 0, p.size).unwrap_err().contains("sh010.1010.exr changed"));
    sends::forget(config.path(), &[p.id.clone()]).unwrap();
    assert_eq!(fs::read_dir(config.path().join("sends")).unwrap().count(), 0);
}

const PY_ZIP: &str = "import sys,zipfile
z=zipfile.ZipFile(sys.argv[1]); i=z.infolist()
print(len(i), z.testzip(), ascii(i[0].filename)[1:-1], i[0].file_size)";

/// Writes a folder's zip out, to try real unzip tools on big ones:
/// `BUNDLE_IN=<folder> BUNDLE_OUT=<zip> cargo test write_a_bundle -- --ignored`
#[test]
#[ignore]
fn write_a_bundle() {
    use crate::sends;
    use std::io::Write;
    let config = tempfile::tempdir().unwrap();
    let p = sends::pick_folders(config.path(), &[std::env::var("BUNDLE_IN").unwrap().into()]).unwrap().remove(0);
    let mut out = File::create(std::env::var("BUNDLE_OUT").unwrap()).unwrap();
    for at in (0..p.size).step_by(31 << 20) {
        out.write_all(&sends::read(config.path(), &p.id, at, 31 << 20).unwrap()).unwrap();
    }
}
