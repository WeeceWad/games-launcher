//! Watches the library folders. A new sub-folder is added as a game once its
//! contents stop changing (so half-copied games aren't picked up).

use std::path::{Path, PathBuf};
use std::time::Duration;

use notify::{EventKind, RecursiveMode, Watcher};
use tauri::{AppHandle, Manager};

use crate::scanner;
use crate::state::{AppState, PendingFolder, changed, path_key};

/// Two identical checks this far apart = the folder has settled.
const CHECK_EVERY: Duration = Duration::from_secs(3);
const STABLE_CHECKS: u32 = 2;

/// (Re)create the watcher for the current set of library folders.
pub fn rewatch(app: &AppHandle) {
    let state = app.state::<AppState>();
    let roots: Vec<String> = state.lib.lock().unwrap().folders.clone();
    let handle = app.clone();
    let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        // Only folders appearing, disappearing or being renamed matter
        let relevant = matches!(
            event.kind,
            EventKind::Create(_)
                | EventKind::Remove(_)
                | EventKind::Modify(notify::event::ModifyKind::Name(_))
        );
        if !relevant {
            return;
        }
        for path in event.paths {
            on_path(&handle, &path);
        }
    });
    let mut watcher = match watcher {
        Ok(w) => w,
        Err(err) => {
            eprintln!("folder watcher unavailable: {err}");
            return;
        }
    };
    for root in &roots {
        if let Err(err) = watcher.watch(Path::new(root), RecursiveMode::NonRecursive) {
            eprintln!("cannot watch {root}: {err}");
        }
    }
    *state.watcher.lock().unwrap() = Some(watcher);
}

fn on_path(app: &AppHandle, path: &Path) {
    // Hidden folders (like a TorBox download in progress, ".Game.part") are never games
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    if name.starts_with('.') || name.starts_with('$') {
        return;
    }
    let state = app.state::<AppState>();
    let Some(parent) = path.parent() else { return };
    let parent_key = path_key(&parent.to_string_lossy());
    let roots: Vec<String> = state.lib.lock().unwrap().folders.clone();
    let Some(root) = roots.iter().find(|r| path_key(r) == parent_key) else {
        return;
    };
    let mut pending = state.pending.lock().unwrap();
    pending.insert(
        path.to_path_buf(),
        PendingFolder {
            root: PathBuf::from(root),
            signature: None,
            stable_checks: 0,
        },
    );
}

/// Background loop that settles pending folders.
pub fn start_settle_loop(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(CHECK_EVERY);
            let state = app.state::<AppState>();
            let paths: Vec<PathBuf> = state.pending.lock().unwrap().keys().cloned().collect();
            for path in paths {
                if !path.exists() {
                    // Folder deleted or renamed away: hide its game
                    state.pending.lock().unwrap().remove(&path);
                    let key = path_key(&path.to_string_lossy());
                    let mut lib = state.lib.lock().unwrap();
                    let mut hit = false;
                    for g in lib.games.iter_mut().filter(|g| path_key(&g.folder) == key) {
                        g.missing = true;
                        hit = true;
                    }
                    drop(lib);
                    if hit {
                        changed(&app);
                    }
                    continue;
                }
                if !path.is_dir() {
                    state.pending.lock().unwrap().remove(&path);
                    continue;
                }
                let sig = scanner::folder_signature(&path);
                let ready_root = {
                    let mut pending = state.pending.lock().unwrap();
                    let Some(p) = pending.get_mut(&path) else {
                        continue;
                    };
                    if p.signature == Some(sig) && sig.0 > 0 {
                        p.stable_checks += 1;
                    } else {
                        p.signature = Some(sig);
                        p.stable_checks = 0;
                    }
                    if p.stable_checks >= STABLE_CHECKS {
                        let root = p.root.clone();
                        pending.remove(&path);
                        Some(root)
                    } else {
                        None
                    }
                };
                if let Some(root) = ready_root {
                    if let Some((id, wants_meta)) = scanner::upsert_folder(&app, &root, &path) {
                        changed(&app);
                        if wants_meta {
                            crate::metadata::enqueue(&app, &id);
                        }
                        scanner::update_size(&app, &id);
                    }
                }
            }
        }
    });
}
