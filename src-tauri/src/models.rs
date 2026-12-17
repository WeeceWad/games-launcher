use serde::{Deserialize, Serialize};

/// Everything the launcher keeps between runs. Saved as `library.json`.
#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Library {
    pub version: u32,
    pub folders: Vec<String>,
    pub games: Vec<Game>,
    pub collections: Vec<Collection>,
    pub settings: Settings,
    pub torbox: TorboxData,
}

/// What the launcher remembers about TorBox downloads.
#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct TorboxData {
    /// Items that were already finished when auto-download was turned on (never auto-downloaded).
    pub seen: Vec<String>,
    /// Items saved to this PC.
    pub downloaded: Vec<TorboxDownloaded>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct TorboxDownloaded {
    pub key: String,
    pub name: String,
    pub folder: String,
    pub at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Hide the launcher to the tray while a game is running, bring it back after.
    pub minimize_on_launch: bool,
    /// The window close button sends the launcher to the tray instead of quitting.
    pub close_to_tray: bool,
    /// Optional SteamGridDB API key, used for artwork when Steam has none.
    pub steamgriddb_key: Option<String>,
    /// TorBox API key.
    pub torbox_key: Option<String>,
    /// Library folder TorBox downloads are saved into (defaults to the first one).
    pub torbox_folder: Option<String>,
    /// Download items automatically once they finish on TorBox.
    pub torbox_auto: bool,
    /// Which TorBox items count as games in the downloads panel.
    pub torbox_filter: TorboxFilter,
    /// Look up games that aren't on Steam in the LaunchBox Games Database.
    pub launchbox: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct TorboxFilter {
    /// Show only things that look like games.
    pub games_only: bool,
    /// Hide items whose files are mostly video or music.
    pub hide_media: bool,
    /// Hide items whose name contains any of these words.
    pub keywords: Vec<String>,
    /// Hide items smaller than this (GB). 0 = no limit.
    pub min_size_gb: f64,
}

impl Default for TorboxFilter {
    fn default() -> Self {
        Self {
            games_only: true,
            hide_media: true,
            keywords: [
                "480p",
                "720p",
                "1080p",
                "2160p",
                "4k",
                "x264",
                "x265",
                "h264",
                "h.264",
                "h265",
                "hevc",
                "web-dl",
                "webrip",
                "bluray",
                "brrip",
                "bdrip",
                "hdtv",
                "dvdrip",
                "hdr10",
                "atmos",
                "flac",
                "mp3",
                "320kbps",
                "season",
                "episode",
                "complete series",
            ]
            .iter()
            .map(|s| s.to_string())
            .collect(),
            min_size_gb: 1.0,
        }
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            minimize_on_launch: true,
            close_to_tray: true,
            steamgriddb_key: None,
            torbox_key: None,
            torbox_folder: None,
            torbox_auto: false,
            torbox_filter: TorboxFilter::default(),
            launchbox: true,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Collection {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, Deserialize, Clone, Copy, Default, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MetaStatus {
    #[default]
    Pending,
    Matched,
    NotFound,
    Error,
    /// The user unlinked metadata on purpose; never auto-match again.
    Unlinked,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Game {
    pub id: String,
    /// Absolute path of the game's folder.
    pub folder: String,
    /// The library folder this game was found in.
    pub root: String,
    pub folder_name: String,
    pub title: String,
    pub exe: Option<String>,
    pub added_at: i64,
    pub last_played: Option<i64>,
    pub playtime_secs: u64,
    pub install_size: Option<u64>,
    pub favorite: bool,
    pub hidden: bool,
    /// The folder no longer exists (or its library folder was removed).
    pub missing: bool,
    /// Added by hand (picked exe) rather than found in a library folder.
    pub manual: bool,
    /// Playing, backlog, completed or dropped (set by the user).
    pub status: Option<String>,
    /// The user's own score, 1-5.
    pub rating: Option<u8>,
    pub collections: Vec<String>,
    pub notes: String,
    pub meta_status: MetaStatus,
    pub meta: GameMeta,
    pub art: Art,
    /// Dominant colour of the cover art, as `#rrggbb`.
    pub accent: Option<String>,
    /// Fields the user edited by hand. Automatic scans and metadata refreshes leave them alone.
    /// Values: title, exe, description, developers, publishers, releaseDate, genres, cover, hero, logo.
    pub locked: Vec<String>,
}

impl Game {
    pub fn is_locked(&self, field: &str) -> bool {
        self.locked.iter().any(|f| f == field)
    }
    pub fn lock(&mut self, field: &str) {
        if !self.is_locked(field) {
            self.locked.push(field.to_string());
        }
    }
    pub fn unlock(&mut self, field: &str) {
        self.locked.retain(|f| f != field);
    }
}

/// Lightweight metadata kept in the library (used by cards, sorting and filters).
#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct GameMeta {
    pub steam_app_id: Option<u32>,
    /// LaunchBox Games Database id, for games matched there instead of on Steam.
    pub launchbox_id: Option<u32>,
    pub name: Option<String>,
    pub description: Option<String>,
    pub developers: Vec<String>,
    pub publishers: Vec<String>,
    pub release_date: Option<String>,
    pub genres: Vec<String>,
    pub features: Vec<String>,
    pub metacritic: Option<u32>,
    pub website: Option<String>,
    /// HLS stream of the main trailer, used for hover previews.
    pub preview_video: Option<String>,
}

/// Local file paths of cached artwork.
#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Art {
    /// Portrait 600x900 cover.
    pub cover: Option<String>,
    /// Wide hero banner.
    pub hero: Option<String>,
    /// Transparent logo.
    pub logo: Option<String>,
    /// Landscape header (fallback for hero and "continue playing").
    pub header: Option<String>,
}

/// Heavy metadata, stored per game in `meta/<id>.json` and loaded by the detail page.
#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct GameDetails {
    pub about_html: Option<String>,
    pub requirements_min: Option<String>,
    pub requirements_rec: Option<String>,
    pub screenshots: Vec<Screenshot>,
    pub trailers: Vec<Trailer>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Screenshot {
    pub thumb: String,
    pub full: String,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Trailer {
    pub name: String,
    pub thumb: String,
    pub hls: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExeCandidate {
    pub path: String,
    /// Path relative to the game folder, for display.
    pub relative: String,
    pub size: u64,
    pub score: i32,
    /// Matches the junk list (uninstallers, installers, crash handlers...).
    pub blocked: bool,
}

/// What the "Add a single game" dialog pre-fills after an exe is picked.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ManualSuggestion {
    pub folder: String,
    pub title: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub app_id: u32,
    pub name: String,
    pub image: String,
}

#[derive(Serialize, Clone, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub scanning: bool,
    pub meta_pending: usize,
    /// Game id -> session start (ms since epoch).
    pub running: std::collections::HashMap<String, i64>,
}

/// Fields the settings overlay can change. Only the ones present are applied.
#[derive(Deserialize, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct GamePatch {
    pub title: Option<String>,
    pub exe: Option<String>,
    pub favorite: Option<bool>,
    pub hidden: Option<bool>,
    pub notes: Option<String>,
    pub collections: Option<Vec<String>>,
    pub description: Option<String>,
    pub developers: Option<Vec<String>>,
    pub publishers: Option<Vec<String>>,
    pub release_date: Option<String>,
    pub genres: Option<Vec<String>>,
    /// Set the recorded playtime.
    pub playtime_secs: Option<u64>,
    /// Custom accent colour "#rrggbb"; an empty string goes back to the cover's colour.
    pub accent: Option<String>,
    /// Custom install size in bytes; a negative number goes back to measuring the folder.
    pub install_size: Option<i64>,
    /// "playing" | "backlog" | "completed" | "dropped", or "" to clear.
    pub status: Option<String>,
    /// 1-5, or 0 to clear.
    pub rating: Option<u8>,
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}
