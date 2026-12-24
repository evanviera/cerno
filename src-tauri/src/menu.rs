//! The menu bar. Single-letter review keys (J K L, I O, D, N...) stay off it;
//! Help › Keyboard Shortcuts lists them.

use tauri::{
    menu::{AboutMetadataBuilder, Menu, MenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu},
    AppHandle, Emitter,
};

fn item(app: &AppHandle, id: &str, label: &str, accel: Option<&str>) -> tauri::Result<MenuItem<tauri::Wry>> {
    let mut b = MenuItemBuilder::with_id(id, label);
    if let Some(a) = accel {
        b = b.accelerator(a);
    }
    b.build(app)
}

pub fn build(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let about = AboutMetadataBuilder::new().name(Some("Cerno")).version(Some(env!("CARGO_PKG_VERSION"))).comments(Some("Review shots and versions together")).build();
    let app_menu = Submenu::with_items(
        app,
        "Cerno",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("About Cerno"), Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "cerno:check-updates", "Check for Updates…", None)?,
            &item(app, "cerno:settings", "Settings…", Some("CmdOrCtrl+,"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let file_menu = Submenu::with_items(
        app,
        "File",
        true,
        &[&item(app, "cerno:open-folder", "Open Review Folder…", Some("CmdOrCtrl+O"))?, &item(app, "cerno:projects", "Projects…", Some("CmdOrCtrl+Shift+O"))?, &item(app, "cerno:send-files", "Send Files…", None)?, &PredefinedMenuItem::separator(app)?, &PredefinedMenuItem::close_window(app, None)?],
    )?;
    let edit_menu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let view_menu = Submenu::with_items(app, "View", true, &[&PredefinedMenuItem::fullscreen(app, None)?])?;
    let window_menu = Submenu::with_items(app, "Window", true, &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?])?;
    let help_menu = Submenu::with_items(app, "Help", true, &[&item(app, "cerno:shortcuts", "Keyboard Shortcuts", Some("CmdOrCtrl+/"))?])?;
    Menu::with_items(app, &[&app_menu, &file_menu, &edit_menu, &view_menu, &window_menu, &help_menu])
}

/// Menu commands go to the web side as "menu" events, without the prefix.
pub fn forward(app: &AppHandle, id: &str) {
    if let Some(cmd) = id.strip_prefix("cerno:") {
        let _ = app.emit("menu", cmd.to_string());
    }
}
