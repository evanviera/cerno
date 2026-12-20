//! Watches the review folder as the sync app brings things in: new media,
//! teammates' notes, finished review copies (meta.json). Debounced, so a sync
//! dropping 200 files makes one event. This computer's own notes are ignored.

use notify::{event::ModifyKind, recommended_watcher, Event, EventKind, RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub struct FolderWatcher {
    _inner: notify::RecommendedWatcher,
}

/// What the app cares about: media files, notes files and finished proxies.
pub fn interesting(rel: &str) -> bool {
    if let Some(rest) = rel.strip_prefix("cerno-data/") {
        return (rest.starts_with("notes/") && rest.ends_with(".jsonl")) || (rest.starts_with("media/") && rest.ends_with("/meta.json")) || rest == "project.json";
    }
    !rel.split('/').any(|p| p.starts_with('.')) && crate::scan::is_media(Path::new(rel))
}

pub fn start(app: AppHandle, root: PathBuf, own_notes: String) -> notify::Result<FolderWatcher> {
    let (tx, rx) = mpsc::channel::<String>();
    let r = root.clone();
    let mut watcher = recommended_watcher(move |res: notify::Result<Event>| {
        let Ok(event) = res else { return };
        if matches!(event.kind, EventKind::Access(_) | EventKind::Modify(ModifyKind::Metadata(_))) {
            return;
        }
        for p in &event.paths {
            if let Some(rel) = crate::scan::relative(&r, p) {
                if rel != own_notes && interesting(&rel) {
                    let _ = tx.send(rel);
                }
            }
        }
    })?;
    watcher.watch(&root, RecursiveMode::Recursive)?;

    std::thread::spawn(move || {
        while let Ok(first) = rx.recv() {
            let mut changed = BTreeSet::from([first]);
            loop {
                match rx.recv_timeout(Duration::from_millis(400)) {
                    Ok(p) => {
                        changed.insert(p);
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            let _ = app.emit("folder:changed", changed.into_iter().collect::<Vec<_>>());
        }
    });
    Ok(FolderWatcher { _inner: watcher })
}
