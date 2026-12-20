//! Cerno: review shots and versions together. The web side does the review
//! (player, notes, signing, live sessions, client links); this side keeps the
//! device key and config, reads the review folder, makes review copies with
//! ffmpeg, serves them to the player, and talks to other Forme apps.

mod ffmpeg;
mod ids;
mod menu;
mod pairing;
mod proxy;
mod scan;
mod store;
mod watch;

#[cfg(test)]
mod tests;

use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

struct AppState {
    config_dir: PathBuf,
    /// Forme pairing folder, shared by the Forme apps on this computer.
    pairing_dir: PathBuf,
    secret: String,
    public: String,
    /// Review folders opened this session: the only places `cmedia://` serves from.
    roots: Mutex<HashSet<PathBuf>>,
    watcher: Mutex<Option<watch::FolderWatcher>>,
    maker: proxy::Maker,
    /// A `cerno://` link that arrived before the window asked for it.
    pending_link: Mutex<Option<String>>,
}

impl AppState {
    fn root(&self, root: &str) -> Result<PathBuf, String> {
        let p = PathBuf::from(root);
        if !p.is_absolute() || !p.is_dir() {
            return Err("That folder isn't here.".into());
        }
        self.roots.lock().unwrap().insert(p.clone());
        Ok(p)
    }
}

#[derive(Serialize)]
struct FileText {
    path: String,
    text: String,
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn device_secret(state: State<AppState>) -> String {
    state.secret.clone()
}

#[tauri::command]
fn load_config(state: State<AppState>) -> Value {
    std::fs::read_to_string(state.config_dir.join("config.json"))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_else(|| serde_json::json!({ "name": "", "recent": [] }))
}

#[tauri::command]
fn save_config(state: State<AppState>, config: Value) -> Result<(), String> {
    std::fs::create_dir_all(&state.config_dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    store::write_private(&state.config_dir.join("config.json"), text.as_bytes())
}

#[tauri::command]
async fn pick_folder() -> Result<Option<String>, String> {
    blocking(|| rfd::FileDialog::new().set_title("Choose a review folder").pick_folder().map(|p| p.to_string_lossy().into_owned())).await
}

#[tauri::command]
async fn scan_folder(state: State<'_, AppState>, root: String) -> Result<Vec<scan::FileEntry>, String> {
    let root = state.root(&root)?;
    blocking(move || scan::scan(&root)).await
}

#[tauri::command]
async fn media_ids(state: State<'_, AppState>, root: String, items: Vec<Vec<String>>) -> Result<Vec<String>, String> {
    let root = state.root(&root)?;
    blocking(move || items.iter().map(|paths| ids::media_id(&root, paths)).collect()).await
}

#[tauri::command]
fn read_text(state: State<AppState>, root: String, rel: String) -> Result<Option<String>, String> {
    Ok(store::read_text(&state.root(&root)?, &rel))
}

#[tauri::command]
fn write_text(state: State<AppState>, root: String, rel: String, text: String) -> Result<(), String> {
    store::write_text(&state.root(&root)?, &rel, &text)
}

#[tauri::command]
fn append_lines(state: State<AppState>, root: String, rel: String, lines: Vec<String>) -> Result<(), String> {
    store::append_lines(&state.root(&root)?, &rel, &state.public, &lines)
}

#[tauri::command]
async fn read_notes(state: State<'_, AppState>, root: String) -> Result<Vec<FileText>, String> {
    let root = state.root(&root)?;
    blocking(move || store::read_notes(&root).into_iter().map(|(path, text)| FileText { path, text }).collect()).await
}

#[tauri::command]
fn make_proxies(app: AppHandle, state: State<AppState>, root: String, jobs: Vec<proxy::Job>, name: String) -> Result<(), String> {
    for p in state.maker.add(&state.root(&root)?, jobs, &name) {
        let _ = app.emit("proxy:progress", p);
    }
    Ok(())
}

#[tauri::command]
async fn proxy_metas(state: State<'_, AppState>, root: String, ids: Vec<String>) -> Result<serde_json::Map<String, Value>, String> {
    let root = state.root(&root)?;
    blocking(move || proxy::metas(&root, &ids)).await
}

#[tauri::command]
fn watch_folder(app: AppHandle, state: State<AppState>, root: Option<String>) -> Result<(), String> {
    let mut slot = state.watcher.lock().unwrap();
    *slot = None;
    if let Some(r) = root {
        let root = state.root(&r)?;
        *slot = Some(watch::start(app.clone(), root, store::own_notes(&state.public)).map_err(|e| e.to_string())?);
    }
    Ok(())
}

/// Open the original in the system's player, for a check at full quality.
#[tauri::command]
fn open_original(state: State<AppState>, root: String, path: String) -> Result<(), String> {
    let file = store::safe_join(&state.root(&root)?, &path)?;
    if !scan::is_media(&file) {
        return Err("Cerno only opens media files.".into());
    }
    open::that_detached(file).map_err(|e| e.to_string())
}

fn header(request: &tauri::ipc::Request, name: &str) -> String {
    let raw = request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or_default();
    percent_decode(raw)
}

pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 3 <= b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn raw_body(request: &tauri::ipc::Request) -> Result<Vec<u8>, String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        _ => Err("Expected the file's bytes".into()),
    }
}

/// Exports: save where the person picks. False if they cancelled.
#[tauri::command]
async fn save_as(request: tauri::ipc::Request<'_>) -> Result<bool, String> {
    let bytes = raw_body(&request)?;
    let name = store::clean_name(&header(&request, "x-name"));
    blocking(move || match rfd::FileDialog::new().set_file_name(&name).save_file() {
        Some(path) => std::fs::write(path, bytes).map(|_| true).map_err(|e| e.to_string()),
        None => Ok(false),
    })
    .await?
}

/// A new file in the Forme pairing folder's files/ ("forme:files"), or in a
/// Locus board's "From Cerno" folder. Nowhere else.
#[tauri::command]
fn write_into(state: State<AppState>, request: tauri::ipc::Request) -> Result<String, String> {
    let bytes = raw_body(&request)?;
    let dir = header(&request, "x-dir");
    let name = header(&request, "x-name");
    let target = if dir == "forme:files" {
        pairing::files_dir(&state.pairing_dir)
    } else {
        let d = PathBuf::from(&dir);
        let board = d.parent().map(Path::to_path_buf).unwrap_or_default();
        if d.file_name().map(|n| n != "From Cerno").unwrap_or(true) || !pairing::locus_board_paths(&state.pairing_dir).contains(&board) {
            return Err("Cerno only writes frames into Locus boards on this computer.".into());
        }
        d
    };
    store::write_new(&target, &name, &bytes).map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
fn pairing_card(state: State<AppState>, app: String) -> Option<String> {
    pairing::read_card(&state.pairing_dir, &app)
}

#[tauri::command]
fn write_pairing_card(state: State<AppState>, text: String) -> Result<(), String> {
    pairing::write_card(&state.pairing_dir, "cerno", &text)
}

#[tauri::command]
fn leave_note(state: State<AppState>, app: String, text: String) -> Result<(), String> {
    pairing::leave_note(&state.pairing_dir, "cerno", &app, &text, proxy::now_ms()).map(|_| ())
}

/// Links open in the browser or in the Forme app they belong to. Only these
/// schemes, so a note can't open a file or run something.
pub fn is_openable_link(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    url.len() <= 2048 && !url.chars().any(|c| c.is_control() || c.is_whitespace()) && ["https://", "http://", "mailto:", "limn://", "locus://", "atrium://", "cerno://"].iter().any(|p| lower.starts_with(p))
}

#[tauri::command]
fn open_link(url: String) -> Result<(), String> {
    if !is_openable_link(&url) {
        return Err("Cerno only opens web, mail and Forme app links.".into());
    }
    open::that_detached(url).map_err(|e| e.to_string())
}

fn handle_link(app: &AppHandle, url: &str) {
    if !url.starts_with("cerno://") || url.len() > 2048 {
        return;
    }
    if let Some(state) = app.try_state::<AppState>() {
        *state.pending_link.lock().unwrap() = Some(url.to_string());
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        let _ = app.emit_to("main", "open-link", url.to_string());
    }
}

#[tauri::command]
fn take_link(state: State<AppState>) -> Option<String> {
    state.pending_link.lock().unwrap().take()
}

#[tauri::command]
fn restart_app(app: AppHandle) {
    app.restart();
}

/// `cmedia://localhost/<base64url root>/<id>/<file>`: a review copy, from an opened folder only.
pub fn parse_media_path(path: &str) -> Option<(PathBuf, String, String)> {
    let path = percent_decode(path);
    let mut parts = path.trim_start_matches('/').splitn(3, '/');
    let root = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(parts.next()?).ok()?;
    let root = PathBuf::from(String::from_utf8(root).ok()?);
    let (id, file) = (parts.next()?.to_string(), parts.next()?.to_string());
    Some((root, id, file))
}

fn media_response(status: u16, mime: &str, body: Vec<u8>) -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder().status(status).header("Content-Type", mime).header("Access-Control-Allow-Origin", "*").header("Cache-Control", "no-store").body(body).unwrap()
}

fn serve_media(state: &AppState, path: &str) -> tauri::http::Response<Vec<u8>> {
    let Some((root, id, file)) = parse_media_path(path) else { return media_response(400, "text/plain", vec![]) };
    if !state.roots.lock().unwrap().contains(&root) {
        return media_response(403, "text/plain", vec![]);
    }
    let Some(full) = store::media_file(&root, &id, &file) else { return media_response(404, "text/plain", vec![]) };
    let mime = if file.ends_with(".mp4") { "video/mp4" } else if file.ends_with(".json") { "application/json" } else { "image/jpeg" };
    match std::fs::read(full) {
        Ok(bytes) => media_response(200, mime, bytes),
        Err(_) => media_response(404, "text/plain", vec![]),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    // First, so a link opened while Cerno runs goes to this copy (Windows and
    // Linux hand it to a second process as an argument).
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            for arg in argv.iter().skip(1).filter(|a| a.starts_with("cerno://")) {
                handle_link(app, arg);
            }
        }));
    }
    let app = builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let pairing_dir = app.path().data_dir()?.join("Forme");
            let secret = store::device_secret(&config_dir).map_err(Box::<dyn std::error::Error>::from)?;
            let public = store::public_key(&secret).map_err(Box::<dyn std::error::Error>::from)?;
            let maker = proxy::Maker::start(app.handle().clone(), public.clone());
            app.manage(AppState { config_dir, pairing_dir, secret, public, roots: Mutex::new(HashSet::new()), watcher: Mutex::new(None), maker, pending_link: Mutex::new(None) });
            // macOS hands links to the running app as Apple events.
            #[cfg(desktop)]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    for url in event.urls() {
                        handle_link(&handle, url.as_str());
                    }
                });
                if let Ok(Some(urls)) = app.deep_link().get_current() {
                    for url in urls {
                        handle_link(app.handle(), url.as_str());
                    }
                }
            }
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("cmedia", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_string();
            std::thread::spawn(move || responder.respond(serve_media(&app.state::<AppState>(), &path)));
        })
        .menu(menu::build)
        .on_menu_event(|app, event| menu::forward(app, event.id().as_ref()))
        .invoke_handler(tauri::generate_handler![
            device_secret,
            load_config,
            save_config,
            pick_folder,
            scan_folder,
            media_ids,
            read_text,
            write_text,
            append_lines,
            read_notes,
            make_proxies,
            proxy_metas,
            watch_folder,
            open_original,
            save_as,
            write_into,
            pairing_card,
            write_pairing_card,
            leave_note,
            open_link,
            take_link,
            restart_app
        ])
        .build(tauri::generate_context!())
        .expect("error while starting Cerno");
    app.run(|_app, event| {
        if let tauri::RunEvent::Exit = event {
            ffmpeg::stop_running();
        }
    });
}
