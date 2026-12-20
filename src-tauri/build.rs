fn main() {
    // Release builds bundle ffmpeg and ffprobe (scripts/fetch-ffmpeg.mjs puts
    // them in binaries/ first). Debug builds and tests don't need them, so
    // stand-ins keep the build going; Cerno skips empty files when it looks
    // for ffmpeg and uses the one on the PATH instead.
    if std::env::var("PROFILE").as_deref() == Ok("debug") {
        let triple = std::env::var("TARGET").unwrap_or_default();
        let ext = if triple.contains("windows") { ".exe" } else { "" };
        let _ = std::fs::create_dir_all("binaries");
        for name in ["ffmpeg", "ffprobe"] {
            let path = format!("binaries/{name}-{triple}{ext}");
            if !std::path::Path::new(&path).exists() {
                let _ = std::fs::write(&path, b"");
            }
        }
    }
    tauri_build::build();
}
