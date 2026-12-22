mod commands;
mod launchbox;
mod launcher;
mod metadata;
mod models;
mod scanner;
mod state;
mod torbox;
mod watcher;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};

use state::AppState;

fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Open Games Launcher", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&show, &sep, &quit])?;
    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip("Games Launcher")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => launcher::show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                launcher::show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Opening the launcher a second time just shows the running one
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            launcher::show_main(app)
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            app.manage(AppState::load(data_dir));
            let handle = app.handle().clone();

            state::start_change_loop(&handle);
            create_tray(&handle)?;
            watcher::rewatch(&handle);
            watcher::start_settle_loop(&handle);
            for _ in 0..2 {
                tauri::async_runtime::spawn(metadata::worker(handle.clone()));
            }
            tauri::async_runtime::spawn(torbox::auto_loop(handle.clone()));
            // Catch anything that changed while the launcher was closed
            let scan_handle = handle.clone();
            std::thread::spawn(move || {
                scanner::scan_all(&scan_handle);
                // Matching improves between versions: give games without a match one more try per start
                let unmatched: Vec<String> = {
                    let state = scan_handle.state::<AppState>();
                    let lib = state.lib.lock().unwrap();
                    lib.games
                        .iter()
                        .filter(|g| !g.missing && g.meta_status == models::MetaStatus::NotFound)
                        .map(|g| g.id.clone())
                        .collect()
                };
                for id in unmatched {
                    metadata::enqueue(&scan_handle, &id);
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            // Alt+F4 and friends follow the same "close to tray" setting as the close button
            if let WindowEvent::CloseRequested { api, .. } = event {
                let to_tray = window
                    .state::<AppState>()
                    .lib
                    .lock()
                    .unwrap()
                    .settings
                    .close_to_tray;
                if to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_library,
            commands::get_status,
            commands::get_details,
            commands::add_folder,
            commands::remove_folder,
            commands::scan,
            commands::launch,
            commands::suggest_manual,
            commands::add_game,
            commands::remove_game,
            commands::update_game,
            commands::list_exes,
            commands::reset_exe,
            commands::set_folder,
            commands::search_steam,
            commands::set_match,
            commands::search_launchbox,
            commands::set_launchbox_match,
            commands::refresh_metadata,
            commands::refresh_all_metadata,
            commands::unlink_metadata,
            commands::set_art,
            commands::reset_art,
            commands::reset_playtime,
            commands::create_collection,
            commands::rename_collection,
            commands::delete_collection,
            commands::update_settings,
            commands::torbox_account,
            commands::torbox_list,
            commands::torbox_download,
            commands::torbox_cancel,
            commands::torbox_jobs,
            commands::torbox_set_auto,
            commands::torbox_add,
            commands::open_folder,
            commands::open_url,
            commands::close_window,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the launcher");
}
