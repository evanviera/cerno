use crate::{ffmpeg, ids, is_openable_link, pairing, parse_media_path, percent_decode, proxy, scan, store, watch};
use base64::Engine;
use std::fs;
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
    for f in ["sh010/sh010_v001.mov", "sh010/sh010_v002.MP4", "stills/key.png", "notes.txt", ".hidden/x.mov", "cerno-data/media/x/review.mp4", "sh020/.x.mov"] {
        fs::create_dir_all(r.join(f).parent().unwrap()).unwrap();
        fs::write(r.join(f), b"x").unwrap();
    }
    let found: Vec<String> = scan::scan(r).into_iter().map(|f| f.path).collect();
    assert_eq!(found, vec!["sh010/sh010_v001.mov", "sh010/sh010_v002.MP4", "stills/key.png"]);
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
    let root = "/Users/me/Drive/Two Embers";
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
    for f in ["review.mp4", "scrub.mp4", "poster.jpg", "strip.jpg"] {
        assert!(media.join(f).is_file(), "{f}");
    }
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
}
