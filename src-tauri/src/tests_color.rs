//! Color through the review copies, with whatever ffmpeg this computer has.

use crate::{ffmpeg, proxy, store};
use std::fs;

/// Color bars in, the same color bars out, however the source says (or doesn't
/// say) what its numbers mean. ffmpeg left to guess gets greens a tenth off.
#[test]
fn review_copies_keep_their_color() {
    let Ok(t) = ffmpeg::tools() else {
        eprintln!("no ffmpeg here; skipping");
        return;
    };
    const BARS: [[u8; 3]; 8] = [[191, 0, 0], [0, 191, 0], [0, 0, 191], [191, 191, 0], [0, 191, 191], [191, 0, 191], [128, 128, 128], [235, 180, 140]];
    let dir = tempfile::tempdir().unwrap();
    let r = dir.path();
    let at = |name: &str| r.join(name).to_string_lossy().into_owned();
    let run = |args: &[&str]| assert!(ffmpeg::command(&t.ffmpeg).args(["-hide_banner", "-loglevel", "error", "-y"]).args(args).status().unwrap().success(), "{args:?}");
    let row: Vec<u8> = BARS.iter().flat_map(|c| c.repeat(160)).collect();
    fs::write(r.join("bars.rgb"), row.repeat(720)).unwrap();
    let raw = at("bars.rgb");
    let bars = |rest: &[&str]| run(&[&["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "1280x720", "-r", "24", "-stream_loop", "5", "-i", &raw], rest].concat());
    bars(&[&at("seq.%04d.png")]);
    let prores = ["-c:v", "prores_ks", "-profile:v", "4"];
    let hd = "scale=out_color_matrix=bt709:out_range=tv,format=yuva444p10le";
    bars(&[&["-vf", hd][..], &prores, &["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", &at("tagged_v001.mov")]].concat());
    bars(&[&["-vf", hd][..], &prores, &[&at("untagged_v001.mov")]].concat());
    bars(&[&["-vf", "scale=out_color_matrix=bt601:out_range=tv,format=yuv422p10le", "-c:v", "prores_ks"][..], &["-colorspace", "smpte170m", "-color_primaries", "smpte170m", "-color_trc", "smpte170m", &at("old_v001.mov")]].concat());

    // The middle of each bar in a made file, as a player shows it.
    let read = |file: std::path::PathBuf, from: &str| -> Vec<[u8; 3]> {
        let out = ffmpeg::command(&t.ffmpeg).args(["-hide_banner", "-loglevel", "error", "-i"]).arg(file).args(["-frames:v", "1", "-vf", &format!("scale=64:36:flags=area:{from},format=rgb24"), "-f", "rawvideo", "-"]).output().unwrap().stdout;
        (0..8).map(|i| [0, 1, 2].map(|c| out[(18 * 64 + i * 8 + 4) * 3 + c])).collect()
    };
    let near = |got: Vec<[u8; 3]>, what: &str| {
        let worst = got.iter().zip(BARS).flat_map(|(g, b)| (0..3).map(move |c| g[c].abs_diff(b[c]))).max().unwrap();
        assert!(worst <= 8, "{what} is off by {worst}: {got:?}");
    };
    let me = store::public_key(&"01".repeat(32)).unwrap();
    let work = |id: &str, kind: &str, paths: Vec<String>, fps| proxy::Work { root: r.to_path_buf(), job: proxy::Job { id: id.into(), kind: kind.into(), paths, fps }, name: "Test".into() };
    let seq: Vec<String> = (1..=6).map(|n| format!("seq.{n:04}.png")).collect();
    let items = [
        ("0000000000000001", "sequence", seq.clone()),
        ("0000000000000002", "video", vec!["tagged_v001.mov".to_string()]),
        ("0000000000000003", "video", vec!["untagged_v001.mov".to_string()]),
        ("0000000000000004", "video", vec!["old_v001.mov".to_string()]),
    ];
    for (id, kind, paths) in &items {
        assert!(proxy::make(&work(id, kind, paths.clone(), Some((24, 1))), &me, &|_| {}).unwrap());
        let media = r.join("cerno-data/media").join(id);
        for copy in ["review.mp4", "scrub.mp4"] {
            near(read(media.join(copy), "in_color_matrix=bt709:in_range=tv"), &format!("{} {copy}", paths[0]));
            assert_eq!(ffmpeg::probe(t, &media.join(copy)).unwrap().color_space, "bt709", "{} {copy}", paths[0]);
        }
        near(read(media.join("poster.jpg"), "in_color_matrix=bt601:in_range=pc"), &format!("{} poster", paths[0]));
    }
    assert!(proxy::make(&work("0000000000000005", "image", vec!["seq.0001.png".into()], None), &me, &|_| {}).unwrap());
    near(read(r.join("cerno-data/media/0000000000000005/still.jpg"), "in_color_matrix=bt601:in_range=pc"), "still");

    // Copies made before 0.4: ones that could be wrong are made again, the rest just say they're right.
    for (id, kind, paths) in items.iter().take(1).chain([&("0000000000000005", "image", vec!["seq.0001.png".to_string()])]) {
        let media = r.join("cerno-data/media").join(id);
        let meta = |m: &mut serde_json::Value| *m = serde_json::from_str(&fs::read_to_string(media.join("meta.json")).unwrap()).unwrap();
        let mut old = serde_json::Value::Null;
        meta(&mut old);
        old.as_object_mut().unwrap().remove("color");
        old["madeAt"] = serde_json::json!(1);
        fs::write(media.join("meta.json"), old.to_string()).unwrap();
        assert!(proxy::make(&work(id, "color", paths.clone(), None), &me, &|_| {}).unwrap());
        let mut new = serde_json::Value::Null;
        meta(&mut new);
        assert_eq!(new["color"], "bt709");
        assert_eq!(new["kind"], *kind);
        assert_eq!(new["frames"], old["frames"]);
        assert_eq!(new["fps"], old["fps"]);
        assert_eq!(new["madeAt"] == 1, *kind == "image", "a movie from RGB pictures is made again; a still was right");
    }
}
