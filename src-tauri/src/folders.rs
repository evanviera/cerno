//! Is this folder already a project for this app? Checked before anything is
//! written, so picking the wrong folder never starts a second, empty project.
//!
//! Forme apps open plain folders and keep a small marker file inside. This
//! reads markers only: the chosen folder's, the folders above it, and the
//! folders directly inside it. This file is the same in the Limn, Locus and
//! Cerno repos; change them together.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// How one app marks a folder as its own.
pub struct Marker {
    pub app: &'static str,
    /// Any of these means the folder is set up.
    ready: &'static [&'static str],
    /// The app's own folder. There without a `ready` file: still syncing.
    dir: Option<&'static str>,
    /// JSON file and keys that hold the project's name and stable id.
    info: &'static str,
    name: &'static str,
    id: &'static str,
}

pub const CERNO: Marker = Marker { app: "Cerno", ready: &["cerno-data/project.json"], dir: Some("cerno-data"), info: "cerno-data/project.json", name: "name", id: "id" };
pub const LOCUS: Marker = Marker { app: "Locus", ready: &[".locus"], dir: None, info: ".locus/id.json", name: "name", id: "id" };
pub const LIMN: Marker = Marker {
    app: "Limn",
    ready: &[".workspace/settings.json"],
    dir: Some(".workspace"),
    info: ".workspace/settings.json",
    name: "workspaceName",
    id: "workspaceId",
};
pub const ATRIUM: Marker = Marker { app: "Atrium", ready: &["atrium.json"], dir: None, info: "atrium.json", name: "name", id: "id" };
const ALL: [&Marker; 4] = [&CERNO, &LOCUS, &LIMN, &ATRIUM];

const MAX_INFO: u64 = 1024 * 1024;
/// How far up to look, how many folders inside to look at, how many to offer.
const MAX_UP: usize = 8;
const MAX_INSIDE: usize = 400;
const MAX_FOUND: usize = 4;
/// Cloud drives can be slow to list; the answer about the folder itself never waits on this.
const LOOK_FOR: Duration = Duration::from_secs(3);

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Project {
    pub path: String,
    pub name: String,
    /// The project's stable id, when it has one ("" otherwise).
    pub id: String,
    /// Who set it up, when the app keeps that ("" otherwise).
    pub by: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct OtherApp {
    pub app: &'static str,
    pub name: String,
}

#[derive(Serialize, Debug)]
pub struct FolderCheck {
    /// missing: not on this computer. ready: set up. syncing: the app's folder is there, its files aren't yet. new: never set up.
    pub state: &'static str,
    pub project: Project,
    /// The nearest project this folder is inside of.
    pub inside: Option<Project>,
    /// Projects in the folders directly inside this one.
    pub below: Vec<Project>,
    /// Other Forme apps that use this folder.
    pub others: Vec<OtherApp>,
}

fn base_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.to_string_lossy().into_owned())
}

pub fn is_ready(m: &Marker, root: &Path) -> bool {
    m.ready.iter().any(|r| root.join(r).exists())
        // Some sync apps skip dot-folders, so a teammate can have the boards without `.workspace`.
        || (m.app == "Limn" && root.join("boards").is_dir() && root.join("cards").is_dir())
}

fn read_info(m: &Marker, root: &Path) -> Option<serde_json::Value> {
    let file = root.join(m.info);
    let meta = fs::metadata(&file).ok()?;
    if !meta.is_file() || meta.len() > MAX_INFO {
        return None;
    }
    serde_json::from_str(&fs::read_to_string(file).ok()?).ok()
}

/// The project in this folder; its name is the folder's own until someone names it.
pub fn project(m: &Marker, root: &Path) -> Project {
    let info = read_info(m, root);
    let text = |key: &str| info.as_ref().and_then(|v| v.get(key)).and_then(|v| v.as_str()).map(str::trim).unwrap_or_default().to_string();
    let name = text(m.name);
    Project {
        path: root.to_string_lossy().into_owned(),
        name: if name.is_empty() { base_name(root) } else { name },
        id: text(m.id),
        by: text("createdBy"),
    }
}

/// Folders above `root`, nearest first. Stops at the home folder, and leaves
/// Desktop, Documents and Downloads alone: macOS asks the person before an app
/// may look there, and they only chose a folder inside.
fn above(root: &Path, home: Option<&Path>) -> Vec<PathBuf> {
    root.ancestors()
        .skip(1)
        .take(MAX_UP)
        .take_while(|p| p.parent().is_some() && Some(*p) != home)
        .filter(|p| p.parent() != home || !["Desktop", "Documents", "Downloads"].contains(&base_name(p).as_str()))
        .map(Path::to_path_buf)
        .collect()
}

pub fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).filter(|h| !h.is_empty()).map(PathBuf::from)
}

/// Look at a folder without writing anything.
pub fn check(m: &Marker, root: &Path, home: Option<&Path>) -> FolderCheck {
    let mut out = FolderCheck { state: "missing", project: project(m, root), inside: None, below: vec![], others: vec![] };
    if !root.is_dir() {
        return out;
    }
    if is_ready(m, root) {
        out.state = "ready";
        return out;
    }
    out.state = if m.dir.is_some_and(|d| root.join(d).is_dir()) { "syncing" } else { "new" };
    out.others = ALL.iter().filter(|o| o.app != m.app && is_ready(o, root)).map(|o| OtherApp { app: o.app, name: project(o, root).name }).collect();
    let until = Instant::now() + LOOK_FOR;
    out.inside = above(root, home).iter().take_while(|_| Instant::now() < until).find(|p| is_ready(m, p)).map(|p| project(m, p));
    if let Ok(entries) = fs::read_dir(root) {
        for e in entries.take(MAX_INSIDE).flatten() {
            if out.below.len() >= MAX_FOUND || Instant::now() >= until {
                break;
            }
            let hidden = e.file_name().to_string_lossy().starts_with('.');
            if !hidden && e.file_type().is_ok_and(|t| t.is_dir()) && is_ready(m, &e.path()) {
                out.below.push(project(m, &e.path()));
            }
        }
    }
    out.below.sort_by_key(|p| p.name.to_lowercase());
    out
}

/// For a recent list: the project at each path, or none if its folder isn't here.
pub fn recent(m: &Marker, paths: &[String]) -> Vec<Option<Project>> {
    paths.iter().map(|p| Path::new(p)).map(|p| p.is_dir().then(|| project(m, p))).collect()
}

/// A project name as people type it: one line, a sensible length.
pub fn clean_name(name: &str) -> Result<String, String> {
    let name: String = name.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>().trim().chars().take(120).collect();
    if name.is_empty() {
        return Err("Type a name first.".into());
    }
    Ok(name)
}

/// Rename the project for everyone who shares the folder. Changes only the
/// name; the rest of the file stays as it is. The folder keeps its own name.
#[allow(dead_code)] // Limn renames in Settings instead.
pub fn rename(m: &Marker, root: &Path, name: &str) -> Result<Project, String> {
    let name = clean_name(name)?;
    let mut info = read_info(m, root).filter(|v| v.is_object()).ok_or("Couldn't read this project's file. Check that the folder is still synced.")?;
    info[m.name] = name.into();
    let text = serde_json::to_string_pretty(&info).map_err(|e| e.to_string())?;
    let file = root.join(m.info);
    let tmp = file.with_extension("json.part");
    fs::write(&tmp, format!("{text}\n")).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &file).map_err(|e| e.to_string())?;
    Ok(project(m, root))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(root: &Path, rel: &str, text: &str) {
        let f = root.join(rel);
        fs::create_dir_all(f.parent().unwrap()).unwrap();
        fs::write(f, text).unwrap();
    }

    #[test]
    fn a_new_folder_offers_the_projects_around_it_and_writes_nothing() {
        let top = std::env::temp_dir().join(format!("forme-folders-{}-a", std::process::id()));
        let _ = fs::remove_dir_all(&top);
        for (m, marker, json) in [
            (&CERNO, "cerno-data/project.json", r#"{"id":"project_1","name":"Sky Series","createdBy":"Gabe"}"#),
            (&LOCUS, ".locus/id.json", r#"{"id":"board_1","name":"Sky Series"}"#),
            (&LIMN, ".workspace/settings.json", r#"{"workspaceId":"workspace_1","workspaceName":"Sky Series"}"#),
        ] {
            let app = top.join(m.app);
            put(&app, &format!("Team/{marker}"), json);
            fs::create_dir_all(app.join("Team/Cuts/Day 1")).unwrap();

            let at = check(m, &app.join("Team"), None);
            assert_eq!((at.state, at.project.name.as_str()), ("ready", "Sky Series"));
            let inside = check(m, &app.join("Team/Cuts/Day 1"), None);
            assert_eq!(inside.state, "new");
            assert_eq!(inside.project.name, "Day 1");
            assert_eq!(inside.inside.unwrap().path, app.join("Team").to_string_lossy());
            assert_eq!(fs::read_dir(app.join("Team/Cuts/Day 1")).unwrap().count(), 0, "nothing written");
            let parent = check(m, &app, None);
            assert_eq!((parent.state, parent.below.len(), parent.below[0].name.as_str()), ("new", 1, "Sky Series"));
            assert_eq!(check(m, &app.join("Nope"), None).state, "missing");
        }
        assert_eq!(check(&CERNO, &top.join("Cerno"), None).below[0].by, "Gabe");
        // Another app's folder is named, not blocked.
        let other = check(&LOCUS, &top.join("Limn/Team"), None);
        assert_eq!((other.state, other.others), ("new", vec![OtherApp { app: "Limn", name: "Sky Series".into() }]));
        let _ = fs::remove_dir_all(&top);
    }

    #[test]
    fn half_synced_folders_and_the_home_folder() {
        let top = std::env::temp_dir().join(format!("forme-folders-{}-b", std::process::id()));
        let _ = fs::remove_dir_all(&top);
        fs::create_dir_all(top.join("P/cerno-data/notes")).unwrap();
        assert_eq!(check(&CERNO, &top.join("P"), None).state, "syncing");
        fs::create_dir_all(top.join("W/boards")).unwrap();
        fs::create_dir_all(top.join("W/cards")).unwrap();
        assert_eq!(check(&LIMN, &top.join("W"), None).state, "ready", "dot-folder not synced");

        let home = top.join("home");
        put(&home, ".locus/id.json", "{}");
        put(&home, "Documents/.locus/id.json", "{}");
        put(&home, "Dropbox/.locus/id.json", "{}");
        for (dir, found) in [("Documents/Refs", false), ("Dropbox/Refs", true)] {
            fs::create_dir_all(home.join(dir)).unwrap();
            assert_eq!(check(&LOCUS, &home.join(dir), Some(&home)).inside.is_some(), found, "{dir}");
        }
        let _ = fs::remove_dir_all(&top);
    }

    #[test]
    fn renaming_keeps_everything_else() {
        let top = std::env::temp_dir().join(format!("forme-folders-{}-c", std::process::id()));
        let _ = fs::remove_dir_all(&top);
        put(&top, "cerno-data/project.json", r#"{"format":6,"id":"project_1","name":"Old","live":"secret","later":[1]}"#);
        assert!(rename(&CERNO, &top, "  \n ").is_err());
        assert_eq!(rename(&CERNO, &top, " Feature\nCut ").unwrap().name, "Feature Cut");
        let v = read_info(&CERNO, &top).unwrap();
        assert_eq!(v, serde_json::json!({"format":6,"id":"project_1","name":"Feature Cut","live":"secret","later":[1]}));
        assert!(rename(&CERNO, &top.join("nope"), "x").is_err());
        assert_eq!(recent(&CERNO, &[top.to_string_lossy().into_owned(), "/nowhere/at/all".into()]).iter().map(|p| p.is_some()).collect::<Vec<_>>(), [true, false]);
        let _ = fs::remove_dir_all(&top);
    }
}
