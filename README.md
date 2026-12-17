# Games Launcher

A launcher for the games on your PC. It's built with Tauri 2 (Rust) and React.

Pick one or more folders. Every folder inside them becomes a game. The launcher finds the exe, fetches info from Steam (trailers, description, features, screenshots, artwork) and tracks how long you play.

## Features

- **Automatic detection.** Each sub-folder of a library folder is treated as a game.
  - The exe is chosen by how closely its name matches the folder, its size and its position in the folder.
  - Uninstallers, installers, redistributables, crash handlers and anti-cheat services are always skipped.
  - Unreal games launch through the small exe in their main folder, which starts the real game exe.
- **Live folder watching.** A game you copy or move into a library folder is added once the copy finishes.
- **Single games.** Use **+ → Add a single game…**, or drag an `.exe` onto the window, to add a game from anywhere. These can be removed from the library in their settings; games from folders can only be hidden, since they'd come back on the next scan.
- **Forgiving Steam matching.** Names are compared ignoring punctuation, "The", ™/® and Roman versus normal numerals. DLC, soundtracks and tools are ranked down. When there's no confident match the game is left unmatched rather than matched wrongly, and **Find match** in its settings shows the best guesses.
- **Steam info, no account needed.**
  - Covers, banners, logos, trailers, screenshots, description, features, genres, developer, release date and system requirements.
  - An optional SteamGridDB key adds artwork for games that aren't on Steam.
- **LaunchBox for everything else.** Games that aren't on Steam (Epic, Riot, other stores, consoles) are looked up in the LaunchBox Games Database, the same way LaunchBox does it: the whole database is downloaded once (about 110 MB, refreshed weekly) and searched locally. Loose Steam matches are double-checked against it too. It can be turned off in Settings → Game info.
- **Playtime tracking.** The launcher follows the real game process, even when a game starts through a launcher that closes right away. Playtime is saved every 30 seconds.
- **Library.**
  - "Continue playing" row.
  - Search.
  - Sorting by title, last played, most played, recently added, install size or release date.
  - Filters for genres, features (single-player, multiplayer, co-op, controller, VR), played or never played, and hidden games.
- **Organising.**
  - Favourites, hiding games, notes for each game and install size.
  - Your own collections, shown as tabs. Use the **⋯** button on the selected tab, or right-click any collection tab, to rename or delete it. You can also do both in **Settings → Collections**.
- **Look and feel.**
  - Trailers play when you hover over a cover.
  - Game pages have a full-width banner, and the trailer plays in the background.
  - Each game gets an accent colour taken from its cover.
- **Per-game settings.** Change the exe, fix a wrong Steam match, edit the game info, replace artwork (from a file or a link), change collections, or reset playtime.
- **TorBox.** Add your API key in **Settings → TorBox**. The cloud button in the toolbar then lists your TorBox torrents, usenet and web downloads with their progress.
  - **Save to PC** puts a finished item in its own folder inside your games folder, where it's added as a game.
  - While downloading, files go into a hidden `.Name.part` folder, so half-finished games never appear. Interrupted transfers resume.
  - Optionally, items that finish from then on download automatically.
- **Tray.** The launcher hides to the tray while you play and comes back when the game closes. The close button can send it to the tray so it keeps watching your folders.

## Running it

You need Node.js, Rust and the Visual Studio C++ build tools (all present on this PC).

```powershell
npm install
npm run tauri dev
```

## Building an installer

```powershell
npm run tauri build
```

The installer is written to `src-tauri/target/release/bundle/nsis/`.

## Previewing the UI in a browser

`npm run dev`, then open http://localhost:1420. Outside the desktop app, the UI runs on sample data (`src/lib/mock.ts`) so the design can be checked without a game library.

## Where data lives

`%APPDATA%\com.gameslauncher.app\` holds:

- `library.json`: folders, games, playtime, notes, collections and settings.
- `meta\`: the full game info used by game pages.
- `media\`: cached artwork.

## Project layout

| Path | What it does |
| --- | --- |
| `src-tauri/src/scanner.rs` | Folder scanning, title cleanup, exe detection and the junk-exe list |
| `src-tauri/src/watcher.rs` | Watches library folders and waits for copies to finish |
| `src-tauri/src/metadata.rs` | Steam matching, artwork downloads, SteamGridDB, accent colour |
| `src-tauri/src/launchbox.rs` | LaunchBox Games Database download, local index and search |
| `src-tauri/src/launcher.rs` | Launching games and tracking playtime |
| `src-tauri/src/commands.rs` | Everything the UI can ask the backend to do |
| `src/components/` | The UI: library grid, cards, game page, settings overlays |
| `src/store.ts` | UI state, filtering and sorting |
