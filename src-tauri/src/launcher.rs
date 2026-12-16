use std::path::Path;
use std::process::{Child, Command};
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
use tauri::{AppHandle, Manager};

use crate::models::now_ms;
use crate::state::{AppState, changed, emit_status, path_key};

/// How long to keep looking for the game after the started process exits
/// (launchers often start the real game and quit).
const START_GRACE: Duration = Duration::from_secs(25);
/// How long the game must be gone before the session counts as over.
const END_GRACE: Duration = Duration::from_secs(6);
const POLL: Duration = Duration::from_secs(2);

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

pub fn launch(app: &AppHandle, id: &str) -> Result<(), String> {
    let state = app.state::<AppState>();
    if state.running.lock().unwrap().contains_key(id) {
        return Err("This game is already running.".into());
    }
    let (exe, folder, minimize) = {
        let lib = state.lib.lock().unwrap();
        let g = lib
            .games
            .iter()
            .find(|g| g.id == id)
            .ok_or("Game not found.")?;
        let exe = g
            .exe
            .clone()
            .ok_or("No exe is set for this game. Pick one in the game's settings.")?;
        (exe, g.folder.clone(), lib.settings.minimize_on_launch)
    };
    let exe_path = Path::new(&exe);
    if !exe_path.is_file() {
        return Err(format!("The exe no longer exists:\n{exe}"));
    }
    let workdir = exe_path
        .parent()
        .unwrap_or(Path::new(&folder))
        .to_path_buf();

    let child: Option<Child> = match Command::new(exe_path).current_dir(&workdir).spawn() {
        Ok(c) => Some(c),
        // 740 = the exe asks for administrator rights; let Windows show the UAC prompt
        Err(e) if e.raw_os_error() == Some(740) => {
            run_elevated(exe_path, &workdir)?;
            None
        }
        Err(e) => return Err(format!("Could not start the game: {e}")),
    };

    let started = now_ms();
    state
        .running
        .lock()
        .unwrap()
        .insert(id.to_string(), started);
    if let Some(g) = state
        .lib
        .lock()
        .unwrap()
        .games
        .iter_mut()
        .find(|g| g.id == id)
    {
        g.last_played = Some(started);
    }
    changed(app);
    emit_status(app);

    if minimize {
        if let Some(w) = app.get_webview_window("main") {
            if w.is_visible().unwrap_or(false) {
                state.hidden_for_game.store(true, Ordering::SeqCst);
                let _ = w.hide();
            }
        }
    }

    let app = app.clone();
    let id = id.to_string();
    std::thread::spawn(move || track(app, id, folder, child));
    Ok(())
}

#[cfg(windows)]
fn run_elevated(exe: &Path, workdir: &Path) -> Result<(), String> {
    // ShellExecute with the "runas" verb via PowerShell's Start-Process
    let status = Command::new("powershell")
        .args([
            "-NoProfile",
            "-WindowStyle",
            "Hidden",
            "-Command",
            "Start-Process -FilePath $args[0] -WorkingDirectory $args[1] -Verb RunAs",
        ])
        .arg(exe)
        .arg(workdir)
        .creation_flags_no_window()
        .status()
        .map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("The game needs administrator rights and the prompt was declined.".into())
    }
}

#[cfg(not(windows))]
fn run_elevated(_exe: &Path, _workdir: &Path) -> Result<(), String> {
    Err("The game needs administrator rights.".into())
}

trait NoWindow {
    fn creation_flags_no_window(&mut self) -> &mut Self;
}
impl NoWindow for Command {
    #[cfg(windows)]
    fn creation_flags_no_window(&mut self) -> &mut Self {
        use std::os::windows::process::CommandExt;
        self.creation_flags(0x0800_0000) // CREATE_NO_WINDOW
    }
    #[cfg(not(windows))]
    fn creation_flags_no_window(&mut self) -> &mut Self {
        self
    }
}

/// Is any process running from inside the game's folder?
fn folder_running(sys: &mut System, folder_key: &str) -> bool {
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet),
    );
    let prefix = format!("{folder_key}\\");
    sys.processes().values().any(|p| {
        p.exe()
            .map(|e| path_key(&e.to_string_lossy()).starts_with(&prefix))
            .unwrap_or(false)
    })
}

/// Follow the game until it closes, adding playtime as it goes.
fn track(app: AppHandle, id: String, folder: String, mut child: Option<Child>) {
    let folder_key = path_key(&folder);
    let mut sys = System::new().ok();
    let start = Instant::now();
    let mut last_alive = Instant::now();
    let mut seen_running = false;
    let mut credited = 0u64;

    loop {
        std::thread::sleep(POLL);
        let child_alive = child
            .as_mut()
            .map(|c| matches!(c.try_wait(), Ok(None)))
            .unwrap_or(false);
        let alive = child_alive
            || sys
                .as_mut()
                .map(|s| folder_running(s, &folder_key))
                .unwrap_or(false);
        if alive {
            last_alive = Instant::now();
            seen_running = true;
        } else {
            // Short-lived processes are often launchers: give the real game time to appear
            let ran_for = last_alive.duration_since(start);
            let grace = if seen_running && ran_for > START_GRACE {
                END_GRACE
            } else {
                START_GRACE
            };
            if last_alive.elapsed() > grace {
                break;
            }
        }
        // Save playtime every 30 seconds so a crash doesn't lose the session
        let played = last_alive.duration_since(start).as_secs();
        if played >= credited + 30 {
            add_playtime(&app, &id, played - credited);
            credited = played;
        }
    }

    let played = last_alive.duration_since(start).as_secs();
    if played > credited {
        add_playtime(&app, &id, played - credited);
    }

    let state = app.state::<AppState>();
    state.running.lock().unwrap().remove(&id);
    emit_status(&app);
    if state.hidden_for_game.swap(false, Ordering::SeqCst)
        && state.running.lock().unwrap().is_empty()
    {
        show_main(&app);
    }
}

fn add_playtime(app: &AppHandle, id: &str, secs: u64) {
    let state = app.state::<AppState>();
    let mut lib = state.lib.lock().unwrap();
    if let Some(g) = lib.games.iter_mut().find(|g| g.id == id) {
        g.playtime_secs += secs;
        g.last_played = Some(now_ms());
    }
    drop(lib);
    changed(app);
}

#[cfg(test)]
mod tests {
    use std::process::Command;

    /// Custom games may point at a .cmd script; it must start the same way an .exe does.
    #[test]
    fn runs_cmd_scripts() {
        let dir = std::env::temp_dir().join(format!("gl-cmd-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let script = dir.join("start game.cmd");
        std::fs::write(&script, "@echo off\r\necho started> \"%~dp0out.txt\"\r\n").unwrap();
        let status = Command::new(&script).current_dir(&dir).status().unwrap();
        assert!(status.success());
        assert!(dir.join("out.txt").is_file());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
