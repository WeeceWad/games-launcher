use std::collections::{HashMap, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, mpsc};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};

use crate::models::{GameDetails, Library, Status};

pub struct PendingFolder {
    pub root: PathBuf,
    pub signature: Option<(u64, u64, i64)>,
    pub stable_checks: u32,
}

pub struct AppState {
    pub data_dir: PathBuf,
    pub lib: Mutex<Library>,
    /// Game id -> session start (ms).
    pub running: Mutex<HashMap<String, i64>>,
    pub scanning: AtomicBool,
    pub rescan_requested: AtomicBool,
    pub meta_queue: Mutex<VecDeque<String>>,
    pub meta_active: Mutex<usize>,
    pub meta_notify: tokio::sync::Notify,
    /// Folders the watcher saw appear, waiting for their contents to stop changing.
    pub pending: Mutex<HashMap<PathBuf, PendingFolder>>,
    pub watcher: Mutex<Option<notify::RecommendedWatcher>>,
    pub changes: Mutex<Option<mpsc::Sender<()>>>,
    pub http: reqwest::Client,
    /// For large file downloads: no overall time limit, only a stall timeout.
    pub dl_http: reqwest::Client,
    /// TorBox downloads to this PC, by item key ("torrent:123").
    pub tb_jobs: Mutex<HashMap<String, crate::torbox::TbJob>>,
    pub tb_cancel: Mutex<HashMap<String, std::sync::Arc<AtomicBool>>>,
    /// The window was hidden because a game launched; show it again when the game exits.
    pub hidden_for_game: AtomicBool,
}

impl AppState {
    pub fn load(data_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(data_dir.join("media"));
        let _ = fs::create_dir_all(data_dir.join("meta"));
        let lib_path = data_dir.join("library.json");
        let lib = match fs::read_to_string(&lib_path) {
            Ok(text) => {
                match serde_json::from_str::<Library>(text.trim_start_matches('\u{feff}')) {
                    Ok(lib) => lib,
                    Err(err) => {
                        // Keep the unreadable file instead of overwriting it.
                        let backup = data_dir
                            .join(format!("library.broken-{}.json", crate::models::now_ms()));
                        let _ = fs::rename(&lib_path, &backup);
                        eprintln!(
                            "library.json could not be read ({err}); moved to {}",
                            backup.display()
                        );
                        Library::default()
                    }
                }
            }
            Err(_) => Library::default(),
        };
        let http = reqwest::Client::builder()
            .user_agent("GamesLauncher/0.1 (+desktop)")
            .timeout(Duration::from_secs(25))
            .build()
            .expect("http client");
        Self {
            data_dir,
            lib: Mutex::new(lib),
            running: Mutex::new(HashMap::new()),
            scanning: AtomicBool::new(false),
            rescan_requested: AtomicBool::new(false),
            meta_queue: Mutex::new(VecDeque::new()),
            meta_active: Mutex::new(0),
            meta_notify: tokio::sync::Notify::new(),
            pending: Mutex::new(HashMap::new()),
            watcher: Mutex::new(None),
            changes: Mutex::new(None),
            http,
            dl_http: reqwest::Client::builder()
                .user_agent("GamesLauncher/0.1 (+desktop)")
                .connect_timeout(Duration::from_secs(20))
                .read_timeout(Duration::from_secs(60))
                .build()
                .expect("download client"),
            tb_jobs: Mutex::new(HashMap::new()),
            tb_cancel: Mutex::new(HashMap::new()),
            hidden_for_game: AtomicBool::new(false),
        }
    }

    pub fn media_dir(&self, game_id: &str) -> PathBuf {
        self.data_dir.join("media").join(game_id)
    }

    fn details_path(&self, game_id: &str) -> PathBuf {
        self.data_dir.join("meta").join(format!("{game_id}.json"))
    }

    pub fn load_details(&self, game_id: &str) -> Option<GameDetails> {
        let text = fs::read_to_string(self.details_path(game_id)).ok()?;
        serde_json::from_str(&text).ok()
    }

    pub fn save_details(&self, game_id: &str, details: &GameDetails) {
        if let Ok(json) = serde_json::to_string(details) {
            let _ = write_atomic(&self.details_path(game_id), json.as_bytes());
        }
    }

    pub fn delete_details(&self, game_id: &str) {
        let _ = fs::remove_file(self.details_path(game_id));
    }

    fn save_library(&self, lib: &Library) {
        match serde_json::to_string_pretty(lib) {
            Ok(json) => {
                if let Err(err) = write_atomic(&self.data_dir.join("library.json"), json.as_bytes())
                {
                    eprintln!("could not save library: {err}");
                }
            }
            Err(err) => eprintln!("could not serialize library: {err}"),
        }
    }

    pub fn status(&self) -> Status {
        Status {
            scanning: self.scanning.load(Ordering::SeqCst),
            meta_pending: self.meta_queue.lock().unwrap().len() + *self.meta_active.lock().unwrap(),
            running: self.running.lock().unwrap().clone(),
        }
    }
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, path)
}

/// Start the background loop that saves the library and pushes it to the UI after changes.
/// Changes arriving close together are batched into one save.
pub fn start_change_loop(app: &AppHandle) {
    let (tx, rx) = mpsc::channel::<()>();
    *app.state::<AppState>().changes.lock().unwrap() = Some(tx);
    let app = app.clone();
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            std::thread::sleep(Duration::from_millis(120));
            while rx.try_recv().is_ok() {}
            let state = app.state::<AppState>();
            let snapshot = state.lib.lock().unwrap().clone();
            state.save_library(&snapshot);
            let _ = app.emit("library", &snapshot);
        }
    });
}

/// Mark the library as changed: it will be saved and sent to the UI shortly.
pub fn changed(app: &AppHandle) {
    if let Some(tx) = app.state::<AppState>().changes.lock().unwrap().as_ref() {
        let _ = tx.send(());
    }
}

pub fn emit_status(app: &AppHandle) {
    let status = app.state::<AppState>().status();
    let _ = app.emit("status", status);
}

/// Case-insensitive key for comparing Windows paths.
/// Is `path` somewhere inside `dir`?
pub fn is_inside(path: &str, dir: &str) -> bool {
    path_key(path).starts_with(&format!("{}\\", path_key(dir)))
}

pub fn path_key(p: &str) -> String {
    p.replace('/', "\\").trim_end_matches('\\').to_lowercase()
}
