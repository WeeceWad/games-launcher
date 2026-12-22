use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::UNIX_EPOCH;

use tauri::{AppHandle, Manager};
use walkdir::WalkDir;

use crate::models::{ExeCandidate, Game, MetaStatus, now_ms};
use crate::state::{AppState, changed, emit_status, is_inside, path_key};

/// Exe names containing any of these are never picked automatically
/// (uninstallers, installers, redistributables, crash reporters, anti-cheat services...).
const BLOCKED: &[&str] = &[
    "unins",
    "uninst",
    "setup",
    "install",
    "redist",
    "vcredist",
    "vc_redist",
    "dxsetup",
    "dxwebsetup",
    "directx",
    "dotnet",
    "ndp4",
    "crashhandler",
    "crashreport",
    "crash_report",
    "crashpad",
    "crashsender",
    "crashdump",
    "crashupload",
    "bugreport",
    "errorreport",
    "prereq",
    "beservice",
    "easyanticheat",
    "updater",
    "autoupdate",
    "cefprocess",
    "cefsharp",
    "webhelper",
    "subprocess",
    "notification_helper",
    "crs-handler",
    "crs-uploader",
    "touchup",
    "oalinst",
    "physx",
    "vulkanrt",
    "webengine",
    "xnafx",
    "dxdiag",
];

/// Exact exe names (without .exe) that are never the game.
const BLOCKED_EXACT: &[&str] = &[
    "elevate",
    "cleanup",
    "activation",
    "register",
    "uninstall",
    "unitycrashhandler32",
    "unitycrashhandler64",
];

/// Folders inside a game that never hold the game itself.
const SKIP_DIRS: &[&str] = &[
    "_commonredist",
    "commonredist",
    "redist",
    "redistributables",
    "_redist",
    "__installer",
    "installers",
    "directx",
    "dotnet",
    "vcredist",
    "easyanticheat",
    "battleye",
    "prerequisites",
    "prereqs",
    "support",
    "__macosx",
    "$recycle.bin",
];

/// Lowers the score of things that are usually not the main game exe.
const PENALTIES: &[(&str, i32)] = &[
    ("server", 40),
    ("dedicated", 40),
    ("editor", 35),
    ("benchmark", 30),
    ("config", 35),
    ("settings", 30),
    ("tool", 20),
    ("helper", 30),
    ("launcher", 8),
    ("python", 50),
    ("java", 40),
    ("modmanager", 25),
    ("console", 20),
    ("test", 15),
    ("debug", 25),
    ("x86", 6),
    ("32", 5),
];

pub fn is_blocked(stem: &str) -> bool {
    let s = stem.to_lowercase();
    BLOCKED.iter().any(|b| s.contains(b)) || BLOCKED_EXACT.contains(&s.as_str())
}

/// Turn a folder name like `Cities_Skylines_II_v1.2.3 [Repack]` into `Cities Skylines II`.
pub fn clean_title(folder_name: &str) -> String {
    // Drop bracketed parts: [..] (..) {..}
    let mut s = String::new();
    let mut depth = 0i32;
    for c in folder_name.chars() {
        match c {
            '[' | '(' | '{' => depth += 1,
            ']' | ')' | '}' => depth = (depth - 1).max(0),
            _ if depth == 0 => s.push(c),
            _ => {}
        }
    }
    let s = s.replace(['_', '.'], " ");

    let noise = [
        "repack", "portable", "x64", "x86", "win64", "win32", "goty", "gog", "steamrip",
    ];
    let is_num = |w: &str| !w.is_empty() && w.chars().all(|c| c.is_ascii_digit());
    let words: Vec<&str> = s.split_whitespace().collect();
    let mut kept: Vec<String> = Vec::new();
    let mut i = 0;
    while i < words.len() {
        let w = words[i];
        let lw = w.to_lowercase();
        // Version tags: v1.2.3 / 1.0.2 (dots are spaces by now)
        let v_tag = lw.starts_with('v') && lw.len() > 1 && is_num(&lw[1..]);
        let dotted = i > 0
            && is_num(&lw)
            && lw.len() <= 4
            && words.get(i + 1).map(|n| is_num(n)).unwrap_or(false);
        if v_tag || dotted {
            i += 1;
            while i < words.len() && is_num(words[i]) {
                i += 1;
            }
            continue;
        }
        let bare = lw.trim_matches(|c: char| !c.is_alphanumeric()).to_string();
        // "build 1234" / "update 5"
        if (bare == "build" || bare == "update")
            && words.get(i + 1).map(|n| is_num(n)).unwrap_or(false)
        {
            i += 2;
            continue;
        }
        let multi = bare.starts_with("multi") && bare.len() > 5 && is_num(&bare[5..]);
        if noise.contains(&bare.as_str()) || multi {
            i += 1;
            continue;
        }
        kept.push(split_camel(w));
        i += 1;
    }
    let out = kept.join(" ");
    let out = out
        .trim()
        .trim_end_matches(['-', ' ', '+', '&'])
        .trim()
        .to_string();
    if out.is_empty() {
        folder_name.trim().to_string()
    } else {
        out
    }
}

/// `CitiesSkylines2` -> `Cities Skylines 2`. Only splits words that mix upper and lower case.
fn split_camel(word: &str) -> String {
    let chars: Vec<char> = word.chars().collect();
    let mixed = chars.iter().any(|c| c.is_lowercase()) && chars.iter().any(|c| c.is_uppercase());
    if !mixed || chars.len() < 5 {
        return word.to_string();
    }
    let mut out = String::new();
    for (i, &c) in chars.iter().enumerate() {
        if i > 0 {
            let prev = chars[i - 1];
            let next_lower = chars.get(i + 1).map(|n| n.is_lowercase()).unwrap_or(false);
            let boundary = (prev.is_lowercase() && c.is_uppercase())
                || (prev.is_uppercase() && c.is_uppercase() && next_lower)
                || (prev.is_alphabetic() && c.is_ascii_digit())
                || (prev.is_ascii_digit() && c.is_alphabetic());
            if boundary {
                out.push(' ');
            }
        }
        out.push(c);
    }
    out
}

/// Lowercase, punctuation-free, roman numerals as digits. Used for comparing names.
pub fn normalize(s: &str) -> String {
    let s = s.to_lowercase().replace('&', " and ");
    let cleaned: String = s
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect();
    cleaned
        .split_whitespace()
        .map(|w| match w {
            "i" => "1",
            "ii" => "2",
            "iii" => "3",
            "iv" => "4",
            "v" => "5",
            "vi" => "6",
            "vii" => "7",
            "viii" => "8",
            "ix" => "9",
            "x" => "10",
            other => other,
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn compact(s: &str) -> String {
    normalize(s).replace(' ', "")
}

fn skip_dir(path: &Path) -> bool {
    path.file_name()
        .map(|n| SKIP_DIRS.contains(&n.to_string_lossy().to_lowercase().as_str()))
        .unwrap_or(false)
}

/// All exe files in a game folder, best guess first. Blocked ones are listed last.
pub fn find_exes(folder: &Path, title: &str) -> Vec<ExeCandidate> {
    let mut found: Vec<(PathBuf, u64, usize)> = Vec::new();
    let walker = WalkDir::new(folder)
        .max_depth(6)
        .into_iter()
        .filter_entry(|e| !(e.file_type().is_dir() && e.depth() > 0 && skip_dir(e.path())));
    for entry in walker.filter_map(|e| e.ok()) {
        if !entry.file_type().is_file() {
            continue;
        }
        let is_exe = entry
            .path()
            .extension()
            .map(|e| e.eq_ignore_ascii_case("exe"))
            .unwrap_or(false);
        if !is_exe {
            continue;
        }
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        found.push((entry.path().to_path_buf(), size, entry.depth()));
    }

    let title_c = compact(title);
    let folder_c = compact(
        &folder
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default(),
    );
    let all_stems: Vec<String> = found
        .iter()
        .filter_map(|(p, _, _)| p.file_stem().map(|s| s.to_string_lossy().to_lowercase()))
        .collect();

    let mut out: Vec<ExeCandidate> = found
        .into_iter()
        .map(|(path, size, depth)| {
            let stem = path
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default();
            let stem_l = stem.to_lowercase();
            let stem_c = compact(&stem);
            let blocked = is_blocked(&stem);

            let mut score = 0f64;
            let sim = strsim::sorensen_dice(&stem_c, &title_c)
                .max(strsim::sorensen_dice(&stem_c, &folder_c));
            score += sim * 60.0;
            if stem_c.len() >= 3
                && (title_c.contains(&stem_c)
                    || stem_c.contains(&title_c)
                    || folder_c.contains(&stem_c))
            {
                score += 25.0;
            }
            // Prefer exes near the top of the folder
            score += if depth <= 1 {
                20.0
            } else {
                -(depth as f64 - 1.0) * 6.0
            };
            // Bigger exes are usually the game; tiny ones are tools
            let mb = size as f64 / 1_048_576.0;
            score += ((mb + 1.0).ln() * 4.0).min(20.0);
            // Unreal: GameName.exe in the root starts Binaries/Win64/GameName-Win64-Shipping.exe with the right arguments
            let prefix = format!("{stem_l}-");
            let has_shipping = all_stems
                .iter()
                .any(|s| s.starts_with(&prefix) && s.contains("shipping"));
            if depth <= 1 && has_shipping {
                score += 30.0;
            }
            if stem_l.contains("64") || path.to_string_lossy().to_lowercase().contains("win64") {
                score += 3.0;
            }
            for (word, penalty) in PENALTIES {
                if stem_l.contains(word) {
                    score -= *penalty as f64;
                }
            }
            let relative = path
                .strip_prefix(folder)
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|_| path.to_string_lossy().to_string());
            ExeCandidate {
                path: path.to_string_lossy().to_string(),
                relative,
                size,
                score: score.round() as i32,
                blocked,
            }
        })
        .collect();
    out.sort_by(|a, b| a.blocked.cmp(&b.blocked).then(b.score.cmp(&a.score)));
    out
}

pub fn best_exe(folder: &Path, title: &str) -> Option<String> {
    find_exes(folder, title)
        .into_iter()
        .find(|c| !c.blocked)
        .map(|c| c.path)
}

pub fn has_any_exe(folder: &Path) -> bool {
    WalkDir::new(folder)
        .max_depth(6)
        .into_iter()
        .filter_map(|e| e.ok())
        .any(|e| {
            e.file_type().is_file()
                && e.path()
                    .extension()
                    .map(|x| x.eq_ignore_ascii_case("exe"))
                    .unwrap_or(false)
        })
}

pub fn folder_size(folder: &Path) -> u64 {
    WalkDir::new(folder)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok())
        .map(|m| m.len())
        .sum()
}

/// (file count, total bytes, newest modified time). Used to tell when a copy has finished.
pub fn folder_signature(folder: &Path) -> (u64, u64, i64) {
    let mut count = 0u64;
    let mut size = 0u64;
    let mut newest = 0i64;
    for e in WalkDir::new(folder).into_iter().filter_map(|e| e.ok()) {
        if let Ok(m) = e.metadata() {
            if m.is_file() {
                count += 1;
                size += m.len();
            }
            if let Ok(t) = m.modified() {
                if let Ok(d) = t.duration_since(UNIX_EPOCH) {
                    newest = newest.max(d.as_millis() as i64);
                }
            }
        }
    }
    (count, size, newest)
}

/// Sub-folders of a library folder that could be games.
pub fn game_dirs(root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(root) else {
        return vec![];
    };
    let mut dirs: Vec<PathBuf> = entries
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .map(|e| e.path())
        .filter(|p| {
            let name = p
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            !name.starts_with('.') && !name.starts_with('$') && !skip_dir(p)
        })
        .collect();
    dirs.sort();
    dirs
}

/// Folder names that say nothing about which game it is.
const GENERIC_DIRS: &[&str] = &[
    "bin",
    "bin32",
    "bin64",
    "binaries",
    "win32",
    "win64",
    "x64",
    "x86",
    "x86_64",
    "release",
    "retail",
    "_retail_",
    "shipping",
    "game",
    "launcher",
    "app",
    "build",
    "windows",
    "windowsnoeditor",
    "pc",
    "executable",
    "exe",
];

/// The game's main folder for an exe picked by hand, skipping folders like bin/Binaries/Win64.
/// `Games/Wukong/b1/Binaries/Win64/b1-Win64-Shipping.exe` -> `Games/Wukong`.
pub fn guess_game_folder(exe: &Path) -> PathBuf {
    let stem = exe
        .file_stem()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let mut dir = exe.parent().unwrap_or(exe).to_path_buf();
    for _ in 0..5 {
        let name = dir
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        // Unreal keeps the exe in <Project>/Binaries/Win64, with <Project> named like the exe
        let project_dir = !name.is_empty()
            && stem.starts_with(&format!("{name}-"))
            && dir.join("Binaries").is_dir();
        let generic = GENERIC_DIRS.contains(&name.as_str()) || project_dir;
        match dir.parent() {
            // Never climb to a drive root
            Some(p) if generic && p.parent().is_some() => dir = p.to_path_buf(),
            _ => break,
        }
    }
    dir
}

/// A game added by hand lives wherever its exe is: when the exe was changed to one
/// somewhere else, move the game's folder along. Returns true if it moved.
pub fn follow_exe(g: &mut Game) -> bool {
    let Some(exe) = g.exe.as_ref().filter(|e| g.manual && !is_inside(e, &g.folder)) else {
        return false;
    };
    let folder = guess_game_folder(Path::new(exe));
    g.folder_name = folder
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    g.folder = folder.to_string_lossy().to_string();
    true
}

/// Add a downloaded folder outside the games folders as a single game (if it has a game exe).
pub fn add_single(app: &AppHandle, folder: &Path) -> Option<String> {
    let folder_name = folder
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let title = clean_title(&folder_name);
    let exe = best_exe(folder, &title)?;
    let game = Game {
        id: uuid::Uuid::new_v4().simple().to_string(),
        folder: folder.to_string_lossy().to_string(),
        folder_name,
        title,
        exe: Some(exe),
        manual: true,
        added_at: now_ms(),
        locked: vec!["exe".into()],
        ..Default::default()
    };
    let id = game.id.clone();
    app.state::<AppState>().lib.lock().unwrap().games.push(game);
    changed(app);
    Some(id)
}

/// Name to suggest for a hand-picked exe.
pub fn guess_title(exe: &Path) -> String {
    let folder = guess_game_folder(exe);
    let is_root = folder.parent().is_none();
    let name = if is_root {
        exe.file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default()
    } else {
        folder
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default()
    };
    clean_title(&name)
}

fn new_game(root: &Path, folder: &Path) -> Game {
    let folder_name = folder
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    let title = clean_title(&folder_name);
    Game {
        id: uuid::Uuid::new_v4().simple().to_string(),
        folder: folder.to_string_lossy().to_string(),
        root: root.to_string_lossy().to_string(),
        exe: best_exe(folder, &title),
        folder_name,
        title,
        added_at: now_ms(),
        ..Default::default()
    }
}

/// Add a folder as a game, or refresh it if it is already known.
/// Returns the game id and whether metadata should be fetched.
pub fn upsert_folder(app: &AppHandle, root: &Path, folder: &Path) -> Option<(String, bool)> {
    let state = app.state::<AppState>();
    let key = path_key(&folder.to_string_lossy());
    let existing = {
        let lib = state.lib.lock().unwrap();
        lib.games
            .iter()
            .find(|g| path_key(&g.folder) == key)
            .cloned()
    };
    match existing {
        Some(game) => {
            // Re-detect the exe if it is gone and the user didn't pick one.
            let exe_ok = game
                .exe
                .as_ref()
                .map(|e| Path::new(e).is_file())
                .unwrap_or(false);
            let new_exe = if !exe_ok && !game.is_locked("exe") {
                best_exe(folder, &game.title)
            } else {
                None
            };
            let mut lib = state.lib.lock().unwrap();
            let g = lib.games.iter_mut().find(|g| g.id == game.id)?;
            g.missing = false;
            g.root = root.to_string_lossy().to_string();
            if new_exe.is_some() {
                g.exe = new_exe;
            }
            let wants_meta = matches!(g.meta_status, MetaStatus::Pending | MetaStatus::Error);
            Some((g.id.clone(), wants_meta))
        }
        None => {
            // Already in the library as a game whose folder was changed by hand
            let dir = folder.to_string_lossy();
            let covered = state.lib.lock().unwrap().games.iter().any(|g| {
                g.manual && (is_inside(&g.folder, &dir) || path_key(&g.folder) == key)
            });
            if covered || !has_any_exe(folder) {
                return None;
            }
            let game = new_game(root, folder);
            let id = game.id.clone();
            state.lib.lock().unwrap().games.push(game);
            Some((id, true))
        }
    }
}

pub fn update_size(app: &AppHandle, id: &str) {
    let state = app.state::<AppState>();
    let folder = {
        let lib = state.lib.lock().unwrap();
        // A size typed in by the user wins over measuring
        lib.games
            .iter()
            .find(|g| g.id == id && !g.is_locked("size"))
            .map(|g| g.folder.clone())
    };
    if let Some(folder) = folder {
        let size = folder_size(Path::new(&folder));
        let mut lib = state.lib.lock().unwrap();
        if let Some(g) = lib.games.iter_mut().find(|g| g.id == id) {
            if g.install_size != Some(size) {
                g.install_size = Some(size);
                drop(lib);
                changed(app);
            }
        }
    }
}

/// Scan every library folder: add new games, mark removed ones, refresh sizes.
/// Runs on the calling thread; call from a background thread.
pub fn scan_all(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.scanning.swap(true, Ordering::SeqCst) {
        state.rescan_requested.store(true, Ordering::SeqCst);
        return;
    }
    loop {
        emit_status(app);
        let roots: Vec<String> = state.lib.lock().unwrap().folders.clone();
        let root_keys: Vec<String> = roots.iter().map(|r| path_key(r)).collect();
        let mut seen: Vec<String> = Vec::new();
        let mut to_fetch: Vec<String> = Vec::new();
        let mut ids: Vec<String> = Vec::new();

        for root in &roots {
            let root_path = PathBuf::from(root);
            if !root_path.is_dir() {
                continue;
            }
            for dir in game_dirs(&root_path) {
                seen.push(path_key(&dir.to_string_lossy()));
                if let Some((id, wants_meta)) = upsert_folder(app, &root_path, &dir) {
                    if wants_meta {
                        to_fetch.push(id.clone());
                    }
                    ids.push(id);
                }
            }
            changed(app);
        }

        // Games whose folder vanished, or whose library folder was removed
        {
            let mut lib = state.lib.lock().unwrap();
            for g in lib.games.iter_mut() {
                if g.manual {
                    // Added by hand: present as long as its exe is
                    g.missing = !g
                        .exe
                        .as_ref()
                        .map(|e| Path::new(e).is_file())
                        .unwrap_or(false);
                    if !g.missing {
                        if follow_exe(g) {
                            ids.push(g.id.clone());
                        }
                    }
                    continue;
                }
                let root_known = root_keys.contains(&path_key(&g.root));
                let present = seen.contains(&path_key(&g.folder)) && root_known;
                g.missing = !present;
            }
        }
        changed(app);

        for id in to_fetch {
            crate::metadata::enqueue(app, &id);
        }
        for id in &ids {
            update_size(app, id);
        }

        if !state.rescan_requested.swap(false, Ordering::SeqCst) {
            break;
        }
    }
    state.scanning.store(false, Ordering::SeqCst);
    emit_status(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_follows_exe() {
        let mut g = Game {
            manual: true,
            folder: "D:\\Ports\\Old 1.3".into(),
            exe: Some("D:\\Ports\\New\\game.exe".into()),
            ..Default::default()
        };
        assert!(follow_exe(&mut g));
        assert_eq!((g.folder.as_str(), g.folder_name.as_str()), ("D:\\Ports\\New", "New"));
        assert!(!follow_exe(&mut g));
    }

    #[test]
    fn cleans_titles() {
        assert_eq!(
            clean_title("Cities_Skylines_II_v1.2.3 [Repack]"),
            "Cities Skylines II"
        );
        assert_eq!(
            clean_title("Sekiro Shadows Die Twice (2019)"),
            "Sekiro Shadows Die Twice"
        );
        assert_eq!(clean_title("CitiesSkylines"), "Cities Skylines");
        assert_eq!(clean_title("Overcooked! 2"), "Overcooked! 2");
        assert_eq!(
            clean_title("Red.Dead.Redemption.2.Build.1491"),
            "Red Dead Redemption 2"
        );
        assert_eq!(clean_title("Raft"), "Raft");
        assert_eq!(clean_title("GTFO"), "GTFO");
        assert_eq!(clean_title("Half-Life 2"), "Half-Life 2");
        assert_eq!(clean_title("Tropico 6 v1.20 MULTI10"), "Tropico 6");
        assert_eq!(clean_title("PICO PARK 2"), "PICO PARK 2");
    }

    fn fake_game(files: &[(&str, u64)]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("gl-test-{}", uuid::Uuid::new_v4().simple()));
        for (rel, size) in files {
            let p = dir.join(rel);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::File::create(&p).unwrap().set_len(*size).unwrap();
        }
        dir
    }

    fn picked(files: &[(&str, u64)], title: &str) -> String {
        let dir = fake_game(files);
        let exe = best_exe(&dir, title).map(|e| {
            Path::new(&e)
                .strip_prefix(&dir)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/")
        });
        let _ = fs::remove_dir_all(&dir);
        exe.unwrap_or_default()
    }

    #[test]
    fn picks_the_game_exe() {
        // Uninstaller and redist next to the game
        assert_eq!(
            picked(
                &[
                    ("sekiro.exe", 60_000_000),
                    ("unins000.exe", 3_000_000),
                    ("_CommonRedist/vcredist_x64.exe", 14_000_000)
                ],
                "Sekiro Shadows Die Twice"
            ),
            "sekiro.exe"
        );
        // Unity: small game exe, bigger crash handler and uninstaller
        assert_eq!(
            picked(
                &[
                    ("Raft.exe", 650_000),
                    ("UnityCrashHandler64.exe", 1_500_000),
                    ("Uninstall.exe", 2_000_000)
                ],
                "Raft"
            ),
            "Raft.exe"
        );
        // Unreal: the root exe starts the shipping exe
        assert_eq!(
            picked(
                &[
                    ("b1.exe", 300_000),
                    ("b1/Binaries/Win64/b1-Win64-Shipping.exe", 90_000_000),
                    ("Engine/Binaries/Win64/CrashReportClient.exe", 20_000_000),
                ],
                "Black Myth Wukong"
            ),
            "b1.exe"
        );
        // Only junk: nothing is picked
        assert_eq!(
            picked(
                &[("setup.exe", 5_000_000), ("unins000.exe", 1_000_000)],
                "Something"
            ),
            ""
        );
    }

    #[test]
    fn guesses_folder_for_hand_picked_exe() {
        let dir = fake_game(&[
            ("Black Myth Wukong/b1.exe", 10),
            (
                "Black Myth Wukong/b1/Binaries/Win64/b1-Win64-Shipping.exe",
                10,
            ),
            ("Hades/x64/Hades.exe", 10),
            ("Celeste/Celeste.exe", 10),
        ]);
        let shipping = dir.join("Black Myth Wukong/b1/Binaries/Win64/b1-Win64-Shipping.exe");
        assert_eq!(guess_game_folder(&shipping), dir.join("Black Myth Wukong"));
        assert_eq!(guess_title(&shipping), "Black Myth Wukong");
        assert_eq!(guess_title(&dir.join("Hades/x64/Hades.exe")), "Hades");
        assert_eq!(guess_title(&dir.join("Celeste/Celeste.exe")), "Celeste");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn normalizes_names() {
        assert_eq!(
            normalize("Cities: Skylines II"),
            normalize("Cities Skylines 2")
        );
        assert_eq!(
            normalize("Sekiro™: Shadows Die Twice"),
            "sekiro shadows die twice"
        );
    }

    #[test]
    fn blocks_uninstallers() {
        assert!(is_blocked("unins000"));
        assert!(is_blocked("Uninstall"));
        assert!(is_blocked("UnityCrashHandler64"));
        assert!(is_blocked("vc_redist.x64"));
        assert!(!is_blocked("Universe Sandbox"));
        assert!(!is_blocked("sekiro"));
        assert!(!is_blocked("CrashBandicootNSaneTrilogy"));
    }

    #[test]
    fn splits_camel_case() {
        assert_eq!(clean_title("Left4Dead2"), "Left 4 Dead 2");
        assert_eq!(clean_title("TheWitcher3"), "The Witcher 3");
        assert_eq!(clean_title("Game_Win64"), "Game");
    }
}
