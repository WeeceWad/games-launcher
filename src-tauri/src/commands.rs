use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

use crate::metadata;
use crate::models::{
    Collection, ExeCandidate, Game, GameDetails, GamePatch, Library, ManualSuggestion, MetaStatus,
    SearchHit, Settings, Status, now_ms,
};
use crate::scanner;
use crate::state::{AppState, changed, is_inside, path_key};
use crate::torbox;

type Res<T> = Result<T, String>;

fn spawn_scan(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || scanner::scan_all(&app));
}

#[tauri::command]
pub fn get_library(state: State<AppState>) -> Library {
    state.lib.lock().unwrap().clone()
}

#[tauri::command]
pub fn get_status(state: State<AppState>) -> Status {
    state.status()
}

#[tauri::command]
pub fn get_details(state: State<AppState>, id: String) -> Option<GameDetails> {
    state.load_details(&id)
}

#[tauri::command]
pub fn add_folder(app: AppHandle, state: State<AppState>, path: String) -> Res<()> {
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err("That folder doesn't exist.".into());
    }
    {
        let mut lib = state.lib.lock().unwrap();
        let key = path_key(&path);
        if lib.folders.iter().any(|f| path_key(f) == key) {
            return Ok(());
        }
        // A folder inside (or containing) an existing library folder would list games twice
        if let Some(existing) = lib.folders.iter().find(|f| {
            let fk = path_key(f);
            key.starts_with(&format!("{fk}\\")) || fk.starts_with(&format!("{key}\\"))
        }) {
            return Err(format!(
                "This overlaps a folder you already added:\n{existing}"
            ));
        }
        lib.folders.push(path);
    }
    changed(&app);
    crate::watcher::rewatch(&app);
    spawn_scan(&app);
    Ok(())
}

#[tauri::command]
pub fn remove_folder(app: AppHandle, state: State<AppState>, path: String) -> Res<()> {
    {
        let mut lib = state.lib.lock().unwrap();
        let key = path_key(&path);
        lib.folders.retain(|f| path_key(f) != key);
    }
    changed(&app);
    crate::watcher::rewatch(&app);
    spawn_scan(&app);
    Ok(())
}

#[tauri::command]
pub fn scan(app: AppHandle) {
    spawn_scan(&app);
}

fn has_ext(p: &Path, ext: &str) -> bool {
    p.extension()
        .map(|e| e.eq_ignore_ascii_case(ext))
        .unwrap_or(false)
}

/// Custom games can be started by an .exe or a .cmd script.
/// (.cmd files are never picked up by folder scans, only added by hand.)
fn check_exe(exe: &str) -> Res<PathBuf> {
    let p = PathBuf::from(exe.trim());
    if !p.is_file() || !(has_ext(&p, "exe") || has_ext(&p, "cmd")) {
        return Err("Pick the game's .exe or .cmd file.".into());
    }
    Ok(p)
}

/// Pre-fill the "Add a single game" dialog from the chosen exe.
#[tauri::command]
pub fn suggest_manual(exe: String) -> Res<ManualSuggestion> {
    let p = check_exe(&exe)?;
    Ok(ManualSuggestion {
        folder: scanner::guess_game_folder(&p).to_string_lossy().to_string(),
        title: scanner::guess_title(&p),
    })
}

/// Add a game by its exe. Returns the new game's id.
#[tauri::command]
pub fn add_game(app: AppHandle, state: State<AppState>, exe: String, title: String) -> Res<String> {
    let exe_path = check_exe(&exe)?;
    let exe_str = exe_path.to_string_lossy().to_string();
    let key = path_key(&exe_str);
    let folder = scanner::guess_game_folder(&exe_path);
    let id = {
        let mut lib = state.lib.lock().unwrap();
        if let Some(g) = lib
            .games
            .iter_mut()
            .find(|g| g.exe.as_deref().map(path_key).as_deref() == Some(key.as_str()))
        {
            if g.missing || g.hidden {
                // Already known but out of sight: bring it back
                g.missing = false;
                g.hidden = false;
                let id = g.id.clone();
                drop(lib);
                changed(&app);
                return Ok(id);
            }
            return Err(format!("{} is already in your library.", g.title));
        }
        let title = title.trim();
        let game = Game {
            id: uuid::Uuid::new_v4().simple().to_string(),
            folder: folder.to_string_lossy().to_string(),
            root: String::new(),
            folder_name: folder
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default(),
            title: if title.is_empty() {
                scanner::guess_title(&exe_path)
            } else {
                title.to_string()
            },
            exe: Some(exe_str),
            manual: true,
            added_at: now_ms(),
            locked: vec!["exe".into()],
            ..Default::default()
        };
        let id = game.id.clone();
        lib.games.push(game);
        id
    };
    changed(&app);
    metadata::enqueue(&app, &id);
    let (app2, id2) = (app.clone(), id.clone());
    std::thread::spawn(move || scanner::update_size(&app2, &id2));
    Ok(id)
}

/// Remove a hand-added game from the library (its files are not touched).
#[tauri::command]
pub fn remove_game(app: AppHandle, state: State<AppState>, id: String) -> Res<()> {
    {
        let mut lib = state.lib.lock().unwrap();
        let pos = lib
            .games
            .iter()
            .position(|g| g.id == id)
            .ok_or("Game not found.")?;
        if !lib.games[pos].manual {
            return Err("This game comes from one of your game folders, so it would come back on the next scan. Hide it instead, or move its folder.".into());
        }
        lib.games.remove(pos);
    }
    let _ = std::fs::remove_dir_all(state.media_dir(&id));
    state.delete_details(&id);
    changed(&app);
    Ok(())
}

#[tauri::command]
pub fn launch(app: AppHandle, id: String) -> Res<()> {
    crate::launcher::launch(&app, &id)
}

#[tauri::command]
pub fn update_game(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    patch: GamePatch,
) -> Res<()> {
    {
        let mut lib = state.lib.lock().unwrap();
        let g = lib
            .games
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or("Game not found.")?;
        if let Some(title) = patch.title {
            let title = title.trim().to_string();
            if !title.is_empty() {
                g.title = title;
                g.lock("title");
            }
        }
        if let Some(exe) = patch.exe {
            let p = Path::new(&exe);
            if !p.is_file() {
                return Err("That file doesn't exist.".into());
            }
            if !(has_ext(p, "exe") || (g.manual && has_ext(p, "cmd"))) {
                return Err(if g.manual {
                    "Pick an .exe or .cmd file."
                } else {
                    "Pick an .exe file."
                }
                .into());
            }
            g.exe = Some(exe);
            g.lock("exe");
            if scanner::follow_exe(g) {
                let (app, id) = (app.clone(), id.clone());
                std::thread::spawn(move || scanner::update_size(&app, &id));
            }
        }
        if let Some(v) = patch.favorite {
            g.favorite = v;
        }
        if let Some(v) = patch.hidden {
            g.hidden = v;
        }
        if let Some(v) = patch.notes {
            g.notes = v;
        }
        if let Some(v) = patch.collections {
            g.collections = v;
        }
        if let Some(v) = patch.description {
            g.meta.description = Some(v).filter(|s| !s.trim().is_empty());
            g.lock("description");
        }
        if let Some(v) = patch.developers {
            g.meta.developers = v;
            g.lock("developers");
        }
        if let Some(v) = patch.publishers {
            g.meta.publishers = v;
            g.lock("publishers");
        }
        if let Some(v) = patch.release_date {
            g.meta.release_date = Some(v).filter(|s| !s.trim().is_empty());
            g.lock("releaseDate");
        }
        if let Some(v) = patch.genres {
            g.meta.genres = v;
            g.lock("genres");
        }
        if let Some(v) = patch.status {
            let v = v.trim().to_lowercase();
            if !["", "playing", "backlog", "completed", "dropped"].contains(&v.as_str()) {
                return Err("Unknown status.".into());
            }
            g.status = Some(v).filter(|s| !s.is_empty());
        }
        if let Some(v) = patch.rating {
            g.rating = Some(v.min(5)).filter(|r| *r > 0);
        }
        if let Some(v) = patch.playtime_secs {
            g.playtime_secs = v;
        }
        if let Some(v) = patch.accent {
            let v = v.trim().to_string();
            if v.is_empty() {
                g.unlock("accent");
                g.accent = g
                    .art
                    .cover
                    .as_ref()
                    .or(g.art.header.as_ref())
                    .and_then(|p| metadata::accent_from_image(Path::new(p)));
            } else {
                let ok = v.len() == 7
                    && v.starts_with('#')
                    && v[1..].chars().all(|c| c.is_ascii_hexdigit());
                if !ok {
                    return Err("Pick a colour like #3b82f6.".into());
                }
                g.accent = Some(v.to_lowercase());
                g.lock("accent");
            }
        }
        if let Some(v) = patch.install_size {
            if v < 0 {
                g.unlock("size");
                let (app2, id2) = (app.clone(), g.id.clone());
                std::thread::spawn(move || scanner::update_size(&app2, &id2));
            } else {
                g.install_size = Some(v as u64);
                g.lock("size");
            }
        }
    }
    changed(&app);
    Ok(())
}

#[tauri::command]
pub fn list_exes(state: State<AppState>, id: String) -> Res<Vec<ExeCandidate>> {
    let (folder, title) = {
        let lib = state.lib.lock().unwrap();
        let g = lib
            .games
            .iter()
            .find(|g| g.id == id)
            .ok_or("Game not found.")?;
        (g.folder.clone(), g.title.clone())
    };
    Ok(scanner::find_exes(Path::new(&folder), &title))
}

/// Point a game at another folder (it was moved, or a different version should be used).
/// Everything else about the game stays; the exe is picked again if it isn't in there.
#[tauri::command(async)]
pub fn set_folder(app: AppHandle, state: State<AppState>, id: String, folder: String) -> Res<()> {
    let dir = PathBuf::from(folder.trim());
    if !dir.is_dir() {
        return Err("That folder doesn't exist.".into());
    }
    let folder = dir.to_string_lossy().to_string();
    let key = path_key(&folder);
    let (title, old_exe) = {
        let lib = state.lib.lock().unwrap();
        if lib.folders.iter().any(|f| path_key(f) == key || is_inside(f, &folder)) {
            return Err("That folder holds all your games. Pick the folder of just this game.".into());
        }
        let g = lib.games.iter().find(|g| g.id == id).ok_or("Game not found.")?;
        (g.title.clone(), g.exe.clone())
    };
    let kept = old_exe.filter(|e| is_inside(e, &folder) && Path::new(e).is_file());
    let repick = kept.is_none();
    let exe = kept
        .or_else(|| scanner::best_exe(&dir, &title))
        .ok_or("No game exe found in that folder.")?;
    let mut replaced = None;
    {
        let mut lib = state.lib.lock().unwrap();
        if let Some(pos) = lib.games.iter().position(|g| g.id != id && path_key(&g.folder) == key) {
            // A moved game may already have been picked up again by a scan. Replace that
            // entry, unless the user has done something with it.
            let o = &lib.games[pos];
            let untouched = !o.manual
                && !o.favorite
                && !o.hidden
                && o.playtime_secs == 0
                && o.last_played.is_none()
                && o.status.is_none()
                && o.rating.is_none()
                && o.notes.is_empty()
                && o.collections.is_empty()
                && o.locked.is_empty();
            if !untouched {
                return Err(format!("{} already uses that folder.", o.title));
            }
            replaced = Some(lib.games.remove(pos).id);
        }
        let parent = dir.parent().map(|p| path_key(&p.to_string_lossy()));
        let root = lib.folders.iter().find(|f| Some(path_key(f)) == parent).cloned();
        let g = lib.games.iter_mut().find(|g| g.id == id).ok_or("Game not found.")?;
        // Outside the games folders it is kept like a game added by hand
        g.manual = root.is_none();
        g.root = root.unwrap_or_default();
        g.folder_name = dir
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        g.folder = folder;
        g.missing = false;
        g.exe = Some(exe);
        if g.manual {
            g.lock("exe");
        } else if repick {
            g.unlock("exe");
        }
    }
    if let Some(old) = replaced {
        let _ = std::fs::remove_dir_all(state.media_dir(&old));
        state.delete_details(&old);
    }
    changed(&app);
    scanner::update_size(&app, &id);
    Ok(())
}

/// Forget the hand-picked exe and let the launcher choose again.
#[tauri::command]
pub fn reset_exe(app: AppHandle, state: State<AppState>, id: String) -> Res<Option<String>> {
    let (folder, title) = {
        let lib = state.lib.lock().unwrap();
        let g = lib
            .games
            .iter()
            .find(|g| g.id == id)
            .ok_or("Game not found.")?;
        (g.folder.clone(), g.title.clone())
    };
    let exe = scanner::best_exe(Path::new(&folder), &title);
    {
        let mut lib = state.lib.lock().unwrap();
        let g = lib
            .games
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or("Game not found.")?;
        g.exe = exe.clone();
        g.unlock("exe");
    }
    changed(&app);
    Ok(exe)
}

#[tauri::command]
pub async fn search_steam(state: State<'_, AppState>, query: String) -> Res<Vec<SearchHit>> {
    let http = state.http.clone();
    metadata::steam_search(&http, &query).await
}

#[tauri::command]
pub async fn search_launchbox(app: AppHandle, query: String) -> Res<Vec<crate::launchbox::LbHit>> {
    crate::launchbox::search(&app, &query).await
}

/// Match the game to a LaunchBox Games Database entry.
#[tauri::command]
pub async fn set_launchbox_match(app: AppHandle, id: String, lb_id: u32) -> Res<()> {
    unlock_for_match(&app, &id)?;
    metadata::fetch_launchbox(&app, &id, lb_id).await
}

fn unlock_for_match(app: &AppHandle, id: &str) -> Res<()> {
    let state = app.state::<AppState>();
    let mut lib = state.lib.lock().unwrap();
    let g = lib
        .games
        .iter_mut()
        .find(|g| g.id == id)
        .ok_or("Game not found.")?;
    for field in ["title", "description", "developers", "publishers", "releaseDate", "genres"] {
        g.unlock(field);
    }
    g.meta_status = MetaStatus::Pending;
    Ok(())
}

/// Match the game to a specific Steam app, replacing its metadata (but not hand-picked art or exe).
#[tauri::command]
pub async fn set_match(app: AppHandle, id: String, app_id: u32) -> Res<()> {
    {
        let state = app.state::<AppState>();
        let mut lib = state.lib.lock().unwrap();
        let g = lib
            .games
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or("Game not found.")?;
        for field in [
            "title",
            "description",
            "developers",
            "publishers",
            "releaseDate",
            "genres",
        ] {
            g.unlock(field);
        }
        g.meta_status = MetaStatus::Pending;
    }
    metadata::fetch_or_flag(&app, &id, Some(app_id)).await
}

#[tauri::command]
pub async fn refresh_metadata(app: AppHandle, id: String) -> Res<()> {
    {
        let state = app.state::<AppState>();
        let mut lib = state.lib.lock().unwrap();
        let g = lib
            .games
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or("Game not found.")?;
        if g.meta_status == MetaStatus::Unlinked {
            g.meta_status = MetaStatus::Pending;
        }
    }
    metadata::fetch_or_flag(&app, &id, None).await
}

#[tauri::command]
pub fn refresh_all_metadata(app: AppHandle, state: State<AppState>) {
    let ids: Vec<String> = {
        let lib = state.lib.lock().unwrap();
        lib.games
            .iter()
            .filter(|g| !g.missing && g.meta_status != MetaStatus::Unlinked)
            .map(|g| g.id.clone())
            .collect()
    };
    for id in ids {
        metadata::enqueue(&app, &id);
    }
}

/// Remove all metadata from a game (for things that aren't on Steam, or wrong matches).
#[tauri::command]
pub fn unlink_metadata(app: AppHandle, state: State<AppState>, id: String) -> Res<()> {
    let old_art = {
        let mut lib = state.lib.lock().unwrap();
        let g = lib
            .games
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or("Game not found.")?;
        g.meta = Default::default();
        g.meta_status = MetaStatus::Unlinked;
        g.locked
            .retain(|f| ["title", "exe", "cover", "hero", "logo"].contains(&f.as_str()));
        if !g.is_locked("title") {
            g.title = scanner::clean_title(&g.folder_name);
        }
        let mut old = Vec::new();
        if !g.is_locked("cover") {
            old.extend(g.art.cover.take());
            if !g.is_locked("accent") {
                g.accent = None;
            }
        }
        if !g.is_locked("hero") {
            old.extend(g.art.hero.take());
        }
        if !g.is_locked("logo") {
            old.extend(g.art.logo.take());
        }
        old.extend(g.art.header.take());
        old
    };
    for f in old_art {
        let _ = std::fs::remove_file(f);
    }
    state.delete_details(&id);
    changed(&app);
    Ok(())
}

/// Use a local image file or an image URL for the cover, hero or logo.
#[tauri::command]
pub async fn set_art(app: AppHandle, id: String, kind: String, source: String) -> Res<()> {
    if !["cover", "hero", "logo"].contains(&kind.as_str()) {
        return Err("Unknown artwork type.".into());
    }
    let state = app.state::<AppState>();
    let media = state.media_dir(&id);
    std::fs::create_dir_all(&media).map_err(|e| e.to_string())?;
    let source = source.trim().to_string();
    let lower = source.to_lowercase();
    let ext = if lower.contains(".png") {
        "png"
    } else if lower.contains(".webp") {
        "webp"
    } else {
        "jpg"
    };
    let dest = media.join(format!("{kind}-custom-{}.{ext}", now_ms()));
    if lower.starts_with("http://") || lower.starts_with("https://") {
        let http = state.http.clone();
        if !metadata::download_image(&http, &source, &dest).await {
            return Err("Couldn't download an image from that link.".into());
        }
    } else {
        std::fs::copy(&source, &dest).map_err(|e| format!("Couldn't copy the image: {e}"))?;
    }
    {
        let mut lib = state.lib.lock().unwrap();
        let g = lib
            .games
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or("Game not found.")?;
        g.lock(&kind);
    }
    // apply_art also refreshes the accent colour when the cover changes
    metadata::apply_art(&app, &id, vec![(kind, dest)]);
    Ok(())
}

#[tauri::command]
pub async fn reset_art(app: AppHandle, id: String, kind: String) -> Res<()> {
    {
        let state = app.state::<AppState>();
        let mut lib = state.lib.lock().unwrap();
        let g = lib
            .games
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or("Game not found.")?;
        g.unlock(&kind);
    }
    metadata::refetch_art(&app, &id, &kind).await
}

#[tauri::command]
pub fn reset_playtime(app: AppHandle, state: State<AppState>, id: String) -> Res<()> {
    {
        let mut lib = state.lib.lock().unwrap();
        let g = lib
            .games
            .iter_mut()
            .find(|g| g.id == id)
            .ok_or("Game not found.")?;
        g.playtime_secs = 0;
        g.last_played = None;
    }
    changed(&app);
    Ok(())
}

#[tauri::command]
pub fn create_collection(app: AppHandle, state: State<AppState>, name: String) -> Res<Collection> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("Give the collection a name.".into());
    }
    let c = Collection {
        id: uuid::Uuid::new_v4().simple().to_string(),
        name,
    };
    state.lib.lock().unwrap().collections.push(c.clone());
    changed(&app);
    Ok(c)
}

#[tauri::command]
pub fn rename_collection(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    name: String,
) -> Res<()> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("Give the collection a name.".into());
    }
    {
        let mut lib = state.lib.lock().unwrap();
        let c = lib
            .collections
            .iter_mut()
            .find(|c| c.id == id)
            .ok_or("Collection not found.")?;
        c.name = name;
    }
    changed(&app);
    Ok(())
}

#[tauri::command]
pub fn delete_collection(app: AppHandle, state: State<AppState>, id: String) -> Res<()> {
    {
        let mut lib = state.lib.lock().unwrap();
        lib.collections.retain(|c| c.id != id);
        for g in lib.games.iter_mut() {
            g.collections.retain(|c| c != &id);
        }
    }
    changed(&app);
    Ok(())
}

#[tauri::command]
pub fn update_settings(app: AppHandle, state: State<AppState>, mut settings: Settings) {
    {
        let mut lib = state.lib.lock().unwrap();
        // Automatic TorBox downloads are switched with torbox_set_auto only
        let has_key = settings
            .torbox_key
            .as_ref()
            .map(|k| !k.trim().is_empty())
            .unwrap_or(false);
        settings.torbox_auto = lib.settings.torbox_auto && has_key;
        lib.settings = settings;
    }
    changed(&app);
}

// ---------- TorBox ----------

/// Check a TorBox API key (the given one, or the saved one) and return the account.
#[tauri::command]
pub async fn torbox_account(app: AppHandle, key: Option<String>) -> Res<torbox::TbAccount> {
    let key = match key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty()) {
        Some(k) => k,
        None => torbox::api_key(&app)?,
    };
    let http = app.state::<AppState>().http.clone();
    torbox::account(&http, &key).await
}

#[tauri::command]
pub async fn torbox_list(app: AppHandle) -> Res<Vec<torbox::TbItem>> {
    let key = torbox::api_key(&app)?;
    let http = app.state::<AppState>().http.clone();
    torbox::list(&http, &key).await
}

#[tauri::command]
pub async fn torbox_download(app: AppHandle, item: String) -> Res<()> {
    torbox::download(&app, &item).await
}

#[tauri::command]
pub fn torbox_cancel(app: AppHandle, item: String) {
    torbox::cancel(&app, &item);
}

#[tauri::command]
pub fn torbox_jobs(app: AppHandle) -> Vec<torbox::TbJob> {
    torbox::jobs(&app)
}

/// Add a torrent to TorBox from a magnet link or a .torrent file on disk.
#[tauri::command]
pub async fn torbox_add(
    app: AppHandle,
    magnet: Option<String>,
    file: Option<String>,
) -> Res<String> {
    let key = torbox::api_key(&app)?;
    let http = app.state::<AppState>().http.clone();
    torbox::add_torrent(&http, &key, magnet, file.map(PathBuf::from)).await
}

#[tauri::command]
pub async fn torbox_set_auto(app: AppHandle, enabled: bool) -> Res<()> {
    torbox::set_auto(&app, enabled).await
}

#[tauri::command]
pub fn open_folder(app: AppHandle, path: String) -> Res<()> {
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_url(app: AppHandle, url: String) -> Res<()> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Only web links can be opened.".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// The window's close button: hide to the tray or quit, depending on settings.
#[tauri::command]
pub fn close_window(app: AppHandle, state: State<AppState>) {
    let to_tray = state.lib.lock().unwrap().settings.close_to_tray;
    if to_tray {
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.hide();
        }
    } else {
        app.exit(0);
    }
}
