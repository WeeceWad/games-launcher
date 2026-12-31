//! TorBox: list the downloads in the user's TorBox account and save finished ones into a
//! library folder, where they are picked up as games.
//!
//! Files are written into a hidden `.Name.part` folder first and renamed when complete, so a
//! half-finished download never shows up in the library.

use std::future::Future;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

use crate::models::{TorboxDownloaded, now_ms};
use crate::state::{AppState, changed, path_key};

const API: &str = "https://api.torbox.app/v1/api";

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Torrent,
    Usenet,
    Web,
}

impl Kind {
    const ALL: [Kind; 3] = [Kind::Torrent, Kind::Usenet, Kind::Web];
    fn tag(self) -> &'static str {
        match self {
            Kind::Torrent => "torrent",
            Kind::Usenet => "usenet",
            Kind::Web => "web",
        }
    }
    fn from_tag(t: &str) -> Option<Kind> {
        Kind::ALL.into_iter().find(|k| k.tag() == t)
    }
    fn base(self) -> &'static str {
        match self {
            Kind::Torrent => "torrents",
            Kind::Usenet => "usenet",
            Kind::Web => "webdl",
        }
    }
    fn id_param(self) -> &'static str {
        match self {
            Kind::Torrent => "torrent_id",
            Kind::Usenet => "usenet_id",
            Kind::Web => "web_id",
        }
    }
}

/// One item in the user's TorBox account.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TbItem {
    /// "torrent:123", "usenet:45", "web:6"
    pub key: String,
    pub kind: String,
    pub name: String,
    pub size: u64,
    /// 0..1 progress of TorBox fetching it.
    pub progress: f64,
    pub state: String,
    /// Files are on TorBox's servers and can be downloaded.
    pub ready: bool,
    pub speed: f64,
    pub eta: f64,
    pub files: usize,
    pub created_at: String,
    /// What the files look like: game | video | audio | archive | other
    pub category: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TbAccount {
    pub subscribed: bool,
    pub premium_until: Option<String>,
}

/// A download from TorBox to this PC.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct TbJob {
    pub key: String,
    pub name: String,
    /// Where it ends up.
    pub folder: String,
    pub done: u64,
    pub total: u64,
    /// Bytes per second.
    pub speed: f64,
    /// starting | downloading | finishing | done | error | cancelled
    pub status: String,
    pub error: Option<String>,
    /// Why it's waiting to try again, while the connection is down.
    pub note: Option<String>,
    /// The game created from it, if a game exe was found.
    pub game_id: Option<String>,
}

/// Let's Encrypt's public root certificates, which TorBox's download servers rely on. A PC
/// that has missed Windows certificate updates doesn't have them.
const LETS_ENCRYPT_ROOTS: &[u8] = include_bytes!("../certs/letsencrypt-roots.pem");

fn download_certs() -> Vec<reqwest::Certificate> {
    reqwest::Certificate::from_pem_bundle(LETS_ENCRYPT_ROOTS).unwrap_or_default()
}

fn download_client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent("GamesLauncher/0.1 (+desktop)")
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .tls_certs_merge(download_certs())
        .build()
        .expect("download client")
}

/// A failed request in plain words, plus the underlying reason.
fn net_err(e: reqwest::Error, server: &str) -> String {
    let mut chain = Vec::new();
    let mut source = std::error::Error::source(&e);
    while let Some(s) = source {
        chain.push(s.to_string());
        source = s.source();
    }
    let all = chain.join(" ").to_lowercase();
    let what = if all.contains("dns error") {
        format!("This PC can't find {server}. The network, a VPN or antivirus may be blocking it.")
    } else if all.contains("certificate") {
        format!(
            "This PC doesn't trust the connection to {server}. Antivirus or the network may be interfering."
        )
    } else if e.is_connect() {
        format!(
            "Couldn't connect to {server}. A firewall, VPN, antivirus or the network may be blocking it."
        )
    } else if e.is_timeout() {
        format!("{server} took too long to answer.")
    } else {
        format!("The connection to {server} dropped.")
    };
    // Never show URLs: TorBox download links carry the API key
    match chain.last().filter(|c| !c.contains("://")) {
        Some(cause) => format!("{what} ({cause})"),
        None => what,
    }
}

/// Why a request failed, and how many times in a row that may happen before giving up.
#[derive(Debug)]
struct Fail {
    msg: String,
    tries: u32,
}

impl Fail {
    /// Trying again won't help.
    fn stop(msg: String) -> Self {
        Self { msg, tries: 0 }
    }
    /// The server answered, but not with what was asked for.
    fn reply(msg: String) -> Self {
        Self { msg, tries: 5 }
    }
    /// The connection itself failed.
    fn network(e: reqwest::Error, server: &str) -> Self {
        Self {
            msg: net_err(e, server),
            tries: 30,
        }
    }
}

async fn api_get(
    http: &reqwest::Client,
    key: &str,
    path: &str,
    query: &[(&str, String)],
) -> Result<Value, String> {
    api_call(http, key, path, query).await.map_err(|f| f.msg)
}

async fn api_call(
    http: &reqwest::Client,
    key: &str,
    path: &str,
    query: &[(&str, String)],
) -> Result<Value, Fail> {
    let res = http
        .get(format!("{API}/{path}"))
        .bearer_auth(key)
        .query(query)
        // Big accounts can take a while to list
        .timeout(Duration::from_secs(60))
        .send()
        .await
        .map_err(|e| Fail::network(e, "TorBox"))?;
    let status = res.status();
    let v: Value = res
        .json()
        .await
        .map_err(|_| Fail::reply(format!("TorBox sent an unexpected reply ({status}).")))?;
    if status.as_u16() == 401
        || status.as_u16() == 403
        || v["error"].as_str() == Some("BAD_TOKEN")
        || v["error"].as_str() == Some("AUTH_ERROR")
    {
        return Err(Fail::stop(
            "TorBox didn't accept the API key. Check it in Settings → TorBox.".into(),
        ));
    }
    if v["success"].as_bool() != Some(true) {
        let detail = v["detail"]
            .as_str()
            .or(v["error"].as_str())
            .unwrap_or("TorBox request failed.");
        return Err(Fail::reply(detail.to_string()));
    }
    Ok(v["data"].clone())
}

pub fn api_key(app: &AppHandle) -> Result<String, String> {
    app.state::<AppState>()
        .lib
        .lock()
        .unwrap()
        .settings
        .torbox_key
        .clone()
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty())
        .ok_or_else(|| "Connect your TorBox account in Settings → TorBox first.".to_string())
}

pub async fn account(http: &reqwest::Client, key: &str) -> Result<TbAccount, String> {
    let d = api_get(http, key, "user/me", &[]).await?;
    Ok(TbAccount {
        subscribed: d["is_subscribed"].as_bool().unwrap_or(false),
        premium_until: d["premium_expires_at"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(String::from),
    })
}

const VIDEO_EXT: &[&str] = &[
    "mkv", "mp4", "avi", "m4v", "mov", "wmv", "ts", "m2ts", "webm", "flv", "mpg", "mpeg", "vob",
];
const AUDIO_EXT: &[&str] = &[
    "flac", "mp3", "m4a", "aac", "wav", "ogg", "opus", "alac", "ape", "wma", "dsf",
];
/// Files that only show up in games (PC installs, disc images, console formats).
const GAME_EXT: &[&str] = &[
    "exe", "dll", "iso", "bin", "cue", "chd", "nsp", "xci", "nsz", "wbfs", "rvz", "wua", "cia",
    "3ds", "pkg", "gcm", "cso", "pak", "upk", "assets", "bundle",
];
const ARCHIVE_EXT: &[&str] = &["rar", "zip", "7z", "r00", "001", "tar", "gz"];

/// Guess what a TorBox item is from its files: most of the size in video files means a video, etc.
pub fn categorize(files: &[(String, u64)]) -> &'static str {
    let ext = |n: &str| n.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let total: u64 = files.iter().map(|f| f.1).sum::<u64>().max(1);
    let share = |list: &[&str]| {
        files
            .iter()
            .filter(|f| list.contains(&ext(&f.0).as_str()))
            .map(|f| f.1)
            .sum::<u64>() as f64
            / total as f64
    };
    let has_game_file = files.iter().any(|f| GAME_EXT.contains(&ext(&f.0).as_str()));
    if share(VIDEO_EXT) >= 0.6 {
        "video"
    } else if share(AUDIO_EXT) >= 0.6 {
        "audio"
    } else if has_game_file {
        "game"
    } else if share(ARCHIVE_EXT) >= 0.6 {
        "archive"
    } else {
        "other"
    }
}

fn parse_item(kind: Kind, it: &Value) -> Option<TbItem> {
    let id = it["id"].as_u64()?;
    let progress = it["progress"].as_f64().unwrap_or(0.0);
    Some(TbItem {
        key: format!("{}:{id}", kind.tag()),
        kind: kind.tag().into(),
        name: it["name"].as_str().unwrap_or("Untitled").to_string(),
        size: it["size"].as_u64().unwrap_or(0),
        progress: if progress > 1.0 {
            progress / 100.0
        } else {
            progress
        },
        state: it["download_state"]
            .as_str()
            .unwrap_or_default()
            .to_string(),
        ready: it["download_present"].as_bool().unwrap_or(false),
        speed: it["download_speed"].as_f64().unwrap_or(0.0),
        eta: it["eta"].as_f64().unwrap_or(0.0),
        files: it["files"].as_array().map(|f| f.len()).unwrap_or(0),
        created_at: it["created_at"].as_str().unwrap_or_default().to_string(),
        category: {
            let files: Vec<(String, u64)> = it["files"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|f| {
                            (
                                f["name"]
                                    .as_str()
                                    .or(f["short_name"].as_str())
                                    .unwrap_or_default()
                                    .to_string(),
                                f["size"].as_u64().unwrap_or(0),
                            )
                        })
                        .collect()
                })
                .unwrap_or_default();
            // No file list yet (still being fetched): judge by name only, in the UI
            if files.is_empty() {
                "other".into()
            } else {
                categorize(&files).into()
            }
        },
    })
}

async fn list_kind(http: &reqwest::Client, key: &str, kind: Kind) -> Result<Vec<TbItem>, String> {
    let d = api_get(
        http,
        key,
        &format!("{}/mylist", kind.base()),
        &[("bypass_cache", "true".into())],
    )
    .await?;
    Ok(d.as_array()
        .map(|a| a.iter().filter_map(|it| parse_item(kind, it)).collect())
        .unwrap_or_default())
}

/// Everything in the account: torrents, usenet and web downloads, newest first.
pub async fn list(http: &reqwest::Client, key: &str) -> Result<Vec<TbItem>, String> {
    let mut items = list_kind(http, key, Kind::Torrent).await?;
    // Usenet and web downloads may not be part of every plan
    for kind in [Kind::Usenet, Kind::Web] {
        if let Ok(more) = list_kind(http, key, kind).await {
            items.extend(more);
        }
    }
    items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(items)
}

async fn fetch_item(
    http: &reqwest::Client,
    key: &str,
    kind: Kind,
    id: u64,
) -> Result<Value, String> {
    let d = api_get(
        http,
        key,
        &format!("{}/mylist", kind.base()),
        &[("id", id.to_string()), ("bypass_cache", "true".into())],
    )
    .await?;
    let item = if d.is_array() { d[0].clone() } else { d };
    if item.is_null() {
        return Err("That download is no longer in your TorBox.".into());
    }
    Ok(item)
}

async fn request_link(
    http: &reqwest::Client,
    key: &str,
    kind: Kind,
    id: u64,
    file_id: u64,
) -> Result<String, Fail> {
    let d = api_call(
        http,
        key,
        &format!("{}/requestdl", kind.base()),
        &[
            ("token", key.to_string()),
            (kind.id_param(), id.to_string()),
            ("file_id", file_id.to_string()),
        ],
    )
    .await?;
    d.as_str()
        .map(String::from)
        .ok_or_else(|| Fail::reply("TorBox didn't return a download link.".into()))
}

/// Add a torrent to TorBox from a magnet link or a .torrent file. Returns the new item's key.
pub async fn add_torrent(
    http: &reqwest::Client,
    key: &str,
    magnet: Option<String>,
    file: Option<PathBuf>,
) -> Result<String, String> {
    let mut form = reqwest::multipart::Form::new().text("allow_zip", "false");
    if let Some(m) = magnet
        .map(|m| m.trim().to_string())
        .filter(|m| !m.is_empty())
    {
        if !m.to_ascii_lowercase().starts_with("magnet:?") {
            return Err(
                "That doesn't look like a magnet link (it should start with \"magnet:?\").".into(),
            );
        }
        form = form.text("magnet", m);
    } else if let Some(path) = file {
        let is_torrent = path
            .extension()
            .map(|e| e.eq_ignore_ascii_case("torrent"))
            .unwrap_or(false);
        if !is_torrent || !path.is_file() {
            return Err("Pick a .torrent file.".into());
        }
        let bytes = std::fs::read(&path).map_err(|e| format!("Couldn't read the file: {e}"))?;
        if bytes.len() > 20 * 1024 * 1024 {
            return Err("That .torrent file is too large.".into());
        }
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "file.torrent".into());
        let part = reqwest::multipart::Part::bytes(bytes)
            .file_name(name)
            .mime_str("application/x-bittorrent")
            .map_err(|e| e.to_string())?;
        form = form.part("file", part);
    } else {
        return Err("Paste a magnet link or choose a .torrent file.".into());
    }
    let res = http
        .post(format!("{API}/torrents/createtorrent"))
        .bearer_auth(key)
        .multipart(form)
        .send()
        .await
        .map_err(|e| net_err(e, "TorBox"))?;
    let status = res.status();
    let v: Value = res
        .json()
        .await
        .map_err(|_| format!("TorBox sent an unexpected reply ({status})."))?;
    if status.as_u16() == 401 || v["error"].as_str() == Some("BAD_TOKEN") {
        return Err("TorBox didn't accept the API key. Check it in Settings → TorBox.".into());
    }
    if v["success"].as_bool() != Some(true) {
        return Err(v["detail"]
            .as_str()
            .or(v["error"].as_str())
            .unwrap_or("TorBox couldn't add that torrent.")
            .to_string());
    }
    let id = v["data"]["torrent_id"]
        .as_u64()
        .or(v["data"]["queued_id"].as_u64())
        .unwrap_or(0);
    Ok(format!("torrent:{id}"))
}

// ---------- names & paths ----------

/// A safe Windows file or folder name.
pub fn safe_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches(['.', ' ']).to_string();
    let upper = trimmed.to_uppercase();
    let stem = upper.split('.').next().unwrap_or("");
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&stem)
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit());
    match trimmed.as_str() {
        "" | "." | ".." => "Download".into(),
        _ if reserved => format!("_{trimmed}"),
        _ => trimmed,
    }
}

/// Relative paths of the item's files inside its folder. Drops the item's own top folder
/// when every file sits inside it, and cleans every part of the path.
fn relative_paths(names: &[String]) -> Vec<PathBuf> {
    let parts: Vec<Vec<String>> = names
        .iter()
        .map(|n| {
            n.split(['/', '\\'])
                .filter(|p| !p.is_empty())
                .map(String::from)
                .collect()
        })
        .collect();
    let first = parts.first().and_then(|p| p.first()).cloned();
    let shared_top = parts.len() > 0
        && parts
            .iter()
            .all(|p| p.len() > 1 && p.first() == first.as_ref());
    parts
        .into_iter()
        .map(|p| {
            let p = if shared_top { &p[1..] } else { &p[..] };
            let mut out = PathBuf::new();
            for comp in p {
                out.push(safe_name(comp));
            }
            out
        })
        .collect()
}

fn is_inside(child: &Path, parent: &Path) -> bool {
    child
        .components()
        .all(|c| matches!(c, Component::Normal(_)))
        || child.starts_with(parent)
}

/// The files of an item: id, path inside its folder, size.
fn item_files(item: &Value) -> Vec<(u64, PathBuf, u64)> {
    let files: Vec<(u64, String, u64)> = item["files"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|f| {
                    Some((
                        f["id"].as_u64()?,
                        f["name"].as_str().or(f["short_name"].as_str())?.to_string(),
                        f["size"].as_u64().unwrap_or(0),
                    ))
                })
                .collect()
        })
        .unwrap_or_default();
    let rels = relative_paths(&files.iter().map(|f| f.1.clone()).collect::<Vec<_>>());
    files
        .into_iter()
        .zip(rels)
        .map(|((id, _, size), rel)| (id, rel, size))
        .collect()
}

fn part_dir(root: &Path, name: &str) -> PathBuf {
    root.join(format!(".{name}.part"))
}

/// Bytes already saved in an unfinished download's folder, if it's a download of exactly these
/// files: nothing else in there, and only the last one written may be incomplete.
fn saved_so_far(part: &Path, files: &[(u64, PathBuf, u64)]) -> Option<u64> {
    let (mut total, mut unfinished) = (0, 0);
    for entry in walkdir::WalkDir::new(part) {
        let entry = entry.ok()?;
        if !entry.file_type().is_file() {
            continue;
        }
        let rel = entry.path().strip_prefix(part).ok()?;
        let size = files.iter().find(|f| f.1 == rel)?.2;
        let have = entry.metadata().ok()?.len();
        if have > size {
            return None;
        }
        unfinished += (have < size) as u32;
        total += have;
    }
    (unfinished <= 1).then_some(total)
}

/// The folder name to save into: the one with the most of this download already in it,
/// otherwise a name nothing uses yet.
fn pick_folder_name(
    root: &Path,
    base: &str,
    files: &[(u64, PathBuf, u64)],
    busy: impl Fn(&Path) -> bool,
) -> String {
    let mut best: Option<(u64, String)> = None;
    let mut n = 1;
    loop {
        let name = if n == 1 {
            base.to_string()
        } else {
            format!("{base} ({n})")
        };
        n += 1;
        let taken = root.join(&name).exists();
        let part = part_dir(root, &name);
        if !part.exists() {
            if taken {
                continue;
            }
            return best.map(|b| b.1).unwrap_or(name);
        }
        if taken || busy(&root.join(&name)) {
            continue;
        }
        if let Some(have) = saved_so_far(&part, files) {
            if best.as_ref().is_none_or(|b| have > b.0) {
                best = Some((have, name));
            }
        }
    }
}

/// The library folder downloads go into.
fn destination(app: &AppHandle) -> Result<PathBuf, String> {
    let state = app.state::<AppState>();
    let lib = state.lib.lock().unwrap();
    // Any folder the user picked, otherwise the first games folder
    let chosen = lib
        .settings
        .torbox_folder
        .as_ref()
        .filter(|f| !f.trim().is_empty());
    let folder = chosen
        .or(lib.folders.first())
        .ok_or("Choose where to save downloads in Settings → TorBox, or add a games folder.")?;
    let p = PathBuf::from(folder);
    if !p.is_dir() {
        return Err(format!("The download folder isn't available:\n{folder}"));
    }
    Ok(p)
}

// ---------- jobs ----------

fn emit_jobs(app: &AppHandle) {
    let jobs: Vec<TbJob> = app
        .state::<AppState>()
        .tb_jobs
        .lock()
        .unwrap()
        .values()
        .cloned()
        .collect();
    let _ = app.emit("torbox-jobs", jobs);
}

fn update_job(app: &AppHandle, key: &str, f: impl FnOnce(&mut TbJob)) {
    if let Some(job) = app.state::<AppState>().tb_jobs.lock().unwrap().get_mut(key) {
        f(job);
    }
}

pub fn jobs(app: &AppHandle) -> Vec<TbJob> {
    app.state::<AppState>()
        .tb_jobs
        .lock()
        .unwrap()
        .values()
        .cloned()
        .collect()
}

pub fn cancel(app: &AppHandle, key: &str) {
    if let Some(flag) = app.state::<AppState>().tb_cancel.lock().unwrap().get(key) {
        flag.store(true, Ordering::SeqCst);
    }
}

fn is_active(j: &TbJob) -> bool {
    matches!(j.status.as_str(), "starting" | "downloading" | "finishing")
}

/// Start saving a TorBox item to this PC. Returns once the download has started.
pub async fn download(app: &AppHandle, item_key: &str) -> Result<(), String> {
    let (tag, id) = item_key.split_once(':').ok_or("Unknown download.")?;
    let kind = Kind::from_tag(tag).ok_or("Unknown download type.")?;
    let id: u64 = id.parse().map_err(|_| "Unknown download.")?;
    let state = app.state::<AppState>();
    {
        let jobs = state.tb_jobs.lock().unwrap();
        if jobs.get(item_key).is_some_and(is_active) {
            return Err("That's already downloading.".into());
        }
    }
    let key = api_key(app)?;
    let root = destination(app)?;
    let item = fetch_item(&state.http, &key, kind, id).await?;
    if item["download_present"].as_bool() != Some(true) {
        return Err("TorBox hasn't finished getting this yet.".into());
    }
    let name = item["name"].as_str().unwrap_or("Download").to_string();
    let files = item_files(&item);
    if files.is_empty() {
        return Err("TorBox lists no files for this download.".into());
    }
    let cancel_flag = Arc::new(AtomicBool::new(false));
    let folder_name = {
        let mut jobs = state.tb_jobs.lock().unwrap();
        if jobs.get(item_key).is_some_and(is_active) {
            return Err("That's already downloading.".into());
        }
        let folder_name = pick_folder_name(&root, &safe_name(&name), &files, |dir| {
            jobs.values()
                .any(|j| is_active(j) && Path::new(&j.folder) == dir)
        });
        jobs.insert(
            item_key.to_string(),
            TbJob {
                key: item_key.to_string(),
                name: name.clone(),
                folder: root.join(&folder_name).to_string_lossy().to_string(),
                total: item["size"].as_u64().unwrap_or(0),
                status: "starting".into(),
                ..Default::default()
            },
        );
        folder_name
    };
    state
        .tb_cancel
        .lock()
        .unwrap()
        .insert(item_key.to_string(), cancel_flag.clone());
    emit_jobs(app);

    let app = app.clone();
    let item_key = item_key.to_string();
    tauri::async_runtime::spawn(async move {
        let res = run(
            &app,
            &key,
            kind,
            id,
            &name,
            &files,
            &root,
            &folder_name,
            &item_key,
            &cancel_flag,
        )
        .await;
        let tmp = part_dir(&root, &folder_name);
        match res {
            Ok(game_id) => update_job(&app, &item_key, |j| {
                j.status = "done".into();
                j.speed = 0.0;
                j.done = j.total;
                j.game_id = game_id;
            }),
            Err(_) if cancel_flag.load(Ordering::SeqCst) => {
                let _ = std::fs::remove_dir_all(&tmp);
                update_job(&app, &item_key, |j| {
                    j.status = "cancelled".into();
                    j.speed = 0.0;
                });
            }
            Err(e) => update_job(&app, &item_key, |j| {
                j.status = "error".into();
                j.speed = 0.0;
                j.note = None;
                j.error = Some(e);
            }),
        }
        app.state::<AppState>()
            .tb_cancel
            .lock()
            .unwrap()
            .remove(&item_key);
        emit_jobs(&app);
    });
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn run(
    app: &AppHandle,
    key: &str,
    kind: Kind,
    id: u64,
    item_name: &str,
    files: &[(u64, PathBuf, u64)],
    root: &Path,
    folder_name: &str,
    job_key: &str,
    cancel: &AtomicBool,
) -> Result<Option<String>, String> {
    let state = app.state::<AppState>();
    let total: u64 = files.iter().map(|f| f.2).sum();
    let tmp = part_dir(root, folder_name);
    std::fs::create_dir_all(&tmp)
        .map_err(|e| format!("Couldn't create the download folder: {e}"))?;
    update_job(app, job_key, |j| {
        j.total = total;
        j.status = "downloading".into();
    });
    emit_jobs(app);

    let mut base_done = 0u64;
    let mut meter = Meter::new();
    let mut conn = Conn::new(Duration::from_secs(3));
    for (file_id, rel, size) in files {
        if !is_inside(rel, &tmp) {
            continue;
        }
        let dest = tmp.join(rel);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Couldn't create a folder: {e}"))?;
        }
        download_file(
            |http| async move { request_link(&http, key, kind, id, *file_id).await },
            &mut conn,
            &dest,
            *size,
            cancel,
            |step| {
                match step {
                    Step::From(at) => {
                        meter.restart(base_done + at);
                        update_job(app, job_key, |j| j.done = base_done + at);
                    }
                    Step::At(at) => {
                        let done = base_done + at;
                        let Some(speed) = meter.tick(done) else {
                            return;
                        };
                        update_job(app, job_key, |j| {
                            j.done = done;
                            j.speed = speed;
                            j.note = None;
                        });
                    }
                    Step::Waiting(why) => update_job(app, job_key, |j| {
                        j.speed = 0.0;
                        j.note = Some(why.to_string());
                    }),
                }
                emit_jobs(app);
            },
        )
        .await?;
        base_done += size;
    }

    // Done: give the folder its real name so the library picks it up
    update_job(app, job_key, |j| {
        j.status = "finishing".into();
        j.done = total;
        j.speed = 0.0;
        j.note = None;
    });
    emit_jobs(app);
    let final_dir = root.join(folder_name);
    let mut renamed = Err(String::new());
    for _ in 0..10 {
        // Antivirus scanners sometimes hold new files for a moment
        match std::fs::rename(&tmp, &final_dir) {
            Ok(()) => {
                renamed = Ok(());
                break;
            }
            Err(e) => {
                renamed = Err(e.to_string());
                tokio::time::sleep(Duration::from_millis(800)).await;
            }
        }
    }
    renamed.map_err(|e| format!("Downloaded, but couldn't rename the folder: {e}"))?;

    state
        .lib
        .lock()
        .unwrap()
        .torbox
        .downloaded
        .push(TorboxDownloaded {
            key: job_key.to_string(),
            name: item_name.to_string(),
            folder: final_dir.to_string_lossy().to_string(),
            at: now_ms(),
        });
    changed(app);

    // Inside a games folder it's found like any other game; anywhere else it's added as a single game
    let in_library = {
        let lib = state.lib.lock().unwrap();
        lib.folders
            .iter()
            .any(|f| path_key(f) == path_key(&root.to_string_lossy()))
    };
    let game = if in_library {
        crate::scanner::upsert_folder(app, root, &final_dir)
    } else {
        crate::scanner::add_single(app, &final_dir).map(|id| (id, true))
    };
    if let Some((game_id, wants_meta)) = &game {
        changed(app);
        if *wants_meta {
            crate::metadata::enqueue(app, game_id);
        }
        let (a, g) = (app.clone(), game_id.clone());
        std::thread::spawn(move || crate::scanner::update_size(&a, &g));
    }
    Ok(game.map(|(id, _)| id))
}

/// The connection downloads share. It's replaced after every failure, because a dead one can
/// otherwise keep being reused.
struct Conn {
    http: reqwest::Client,
    /// Something has been downloaded, so the server is reachable from here.
    worked: bool,
    /// Wait after the first failure; it grows with each one that follows.
    pause: Duration,
}

impl Conn {
    fn new(pause: Duration) -> Self {
        Self {
            http: download_client(),
            worked: false,
            pause,
        }
    }
}

enum Step<'a> {
    /// (Re)starting with this many bytes already saved.
    From(u64),
    At(u64),
    /// Failed for this reason; trying again shortly.
    Waiting(&'a str),
}

/// Runs `fut`, giving up on it (None) soon after `cancel` is set.
async fn or_cancel<T>(cancel: &AtomicBool, fut: impl Future<Output = T>) -> Option<T> {
    let mut fut = std::pin::pin!(fut);
    loop {
        if cancel.load(Ordering::SeqCst) {
            return None;
        }
        if let Ok(v) = tokio::time::timeout(Duration::from_millis(300), fut.as_mut()).await {
            return Some(v);
        }
    }
}

/// Download one file, carrying on from what's already on disk. Only failures in a row count
/// towards giving up, so a long download survives any number of short drops.
async fn download_file<F: Future<Output = Result<String, Fail>>>(
    link: impl Fn(reqwest::Client) -> F,
    conn: &mut Conn,
    dest: &Path,
    size: u64,
    cancel: &AtomicBool,
    mut progress: impl FnMut(Step),
) -> Result<(), String> {
    const SERVER: &str = "TorBox's download server";
    let mut failures = 0;
    loop {
        let have = dest.metadata().map(|m| m.len()).unwrap_or(0);
        progress(Step::From(have));
        if size > 0 && have >= size {
            return Ok(());
        }
        let mut received = false;
        let attempt = async {
            // Links expire, so ask for a fresh one each attempt
            let url = link(conn.http.clone()).await?;
            let mut req = conn.http.get(&url);
            if have > 0 {
                req = req.header(reqwest::header::RANGE, format!("bytes={have}-"));
            }
            let mut res = req.send().await.map_err(|e| Fail::network(e, SERVER))?;
            if !res.status().is_success() {
                return Err(Fail::reply(format!(
                    "TorBox's download server replied {}",
                    res.status()
                )));
            }
            let resumed = res.status().as_u16() == 206;
            let mut file = if resumed {
                std::fs::OpenOptions::new().append(true).open(dest)
            } else {
                std::fs::File::create(dest)
            }
            .map_err(|e| Fail::stop(format!("Couldn't write {}: {e}", dest.display())))?;
            let mut current = if resumed { have } else { 0 };
            if !resumed && have > 0 {
                progress(Step::From(0));
            }
            while let Some(chunk) = res.chunk().await.map_err(|e| Fail::network(e, SERVER))? {
                file.write_all(&chunk)
                    .map_err(|e| Fail::stop(format!("Couldn't write to disk: {e}")))?;
                received = true;
                current += chunk.len() as u64;
                progress(Step::At(current));
            }
            Ok(())
        };
        let Some(result) = or_cancel(cancel, attempt).await else {
            return Err("cancelled".into());
        };
        if received {
            conn.worked = true;
            failures = 0;
        }
        let Err(fail) = result else { return Ok(()) };
        failures += 1;
        // Nothing has ever come through: more likely blocked than a passing problem
        let tries = if conn.worked {
            fail.tries
        } else {
            fail.tries.min(6)
        };
        if failures >= tries {
            return Err(fail.msg);
        }
        progress(Step::Waiting(&fail.msg));
        conn.http = download_client();
        let wait = conn.pause * failures.min(10);
        if or_cancel(cancel, tokio::time::sleep(wait)).await.is_none() {
            return Err("cancelled".into());
        }
    }
}

/// Throttles progress updates to a few per second and measures speed.
struct Meter {
    last: Instant,
    last_done: u64,
    speed: f64,
}

impl Meter {
    fn new() -> Self {
        Self {
            last: Instant::now(),
            last_done: 0,
            speed: 0.0,
        }
    }
    /// Start measuring from here, so bytes that were already saved don't count as speed.
    fn restart(&mut self, done: u64) {
        self.last = Instant::now();
        self.last_done = done;
        self.speed = 0.0;
    }
    /// Returns the current speed when it's time for an update.
    fn tick(&mut self, done: u64) -> Option<f64> {
        let elapsed = self.last.elapsed().as_secs_f64();
        if elapsed < 0.5 {
            return None;
        }
        let instant = done.saturating_sub(self.last_done) as f64 / elapsed;
        // Smooth it so the number doesn't jump around
        self.speed = if self.speed == 0.0 {
            instant
        } else {
            self.speed * 0.6 + instant * 0.4
        };
        self.last = Instant::now();
        self.last_done = done;
        Some(self.speed)
    }
}

// ---------- automatic downloads ----------

/// Turn automatic downloads on or off. Turning it on never downloads items that are
/// already finished: only ones that finish from now on.
pub async fn set_auto(app: &AppHandle, enabled: bool) -> Result<(), String> {
    if enabled {
        let key = api_key(app)?;
        let http = app.state::<AppState>().http.clone();
        let items = list(&http, &key).await?;
        let state = app.state::<AppState>();
        let mut lib = state.lib.lock().unwrap();
        for it in items.iter().filter(|i| i.ready) {
            if !lib.torbox.seen.contains(&it.key) {
                lib.torbox.seen.push(it.key.clone());
            }
        }
        lib.settings.torbox_auto = true;
    } else {
        app.state::<AppState>()
            .lib
            .lock()
            .unwrap()
            .settings
            .torbox_auto = false;
    }
    changed(app);
    Ok(())
}

/// Every minute: download newly finished TorBox items when automatic downloads are on.
pub async fn auto_loop(app: AppHandle) {
    loop {
        tokio::time::sleep(Duration::from_secs(60)).await;
        let on = app
            .state::<AppState>()
            .lib
            .lock()
            .unwrap()
            .settings
            .torbox_auto;
        if !on {
            continue;
        }
        let Ok(key) = api_key(&app) else { continue };
        let http = app.state::<AppState>().http.clone();
        let Ok(items) = list(&http, &key).await else {
            continue;
        };
        for it in items.into_iter().filter(|i| i.ready) {
            let skip = {
                let state = app.state::<AppState>();
                let lib = state.lib.lock().unwrap();
                let jobs = state.tb_jobs.lock().unwrap();
                lib.torbox.seen.contains(&it.key)
                    || lib.torbox.downloaded.iter().any(|d| d.key == it.key)
                    || jobs.contains_key(&it.key)
            };
            if skip {
                continue;
            }
            // Remember it either way, so a failing item isn't retried every minute
            app.state::<AppState>()
                .lib
                .lock()
                .unwrap()
                .torbox
                .seen
                .push(it.key.clone());
            changed(&app);
            if let Err(e) = download(&app, &it.key).await {
                eprintln!("auto-download of {} failed: {e}", it.name);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn categorizes_by_files() {
        let f = |list: &[(&str, u64)]| {
            categorize(
                &list
                    .iter()
                    .map(|(n, s)| (n.to_string(), *s))
                    .collect::<Vec<_>>(),
            )
        };
        assert_eq!(
            f(&[
                ("Movie.2020.1080p/movie.mkv", 4_000),
                ("Movie.2020.1080p/sample.mkv", 50),
                ("info.nfo", 1)
            ]),
            "video"
        );
        assert_eq!(
            f(&[
                ("Album/01.flac", 300),
                ("Album/02.flac", 300),
                ("Album/cover.jpg", 5)
            ]),
            "audio"
        );
        assert_eq!(
            f(&[("Game/setup.exe", 5), ("Game/data1.bin", 4_000)]),
            "game"
        );
        assert_eq!(f(&[("Game/Game.iso", 8_000)]), "game");
        assert_eq!(
            f(&[("thing.part1.rar", 500), ("thing.part2.rar", 500)]),
            "archive"
        );
        // A game with a big intro video is still a game
        assert_eq!(
            f(&[
                ("Game/Game.exe", 100),
                ("Game/intro.mp4", 200),
                ("Game/data.pak", 800)
            ]),
            "game"
        );
    }

    #[test]
    fn cleans_names() {
        assert_eq!(safe_name("Game: Deluxe? <v1>"), "Game_ Deluxe_ _v1_");
        assert_eq!(safe_name("CON"), "_CON");
        assert_eq!(safe_name(".."), "Download");
        assert_eq!(safe_name("Name. "), "Name");
    }

    #[test]
    fn builds_relative_paths() {
        let names = vec![
            "My Game/Game.exe".to_string(),
            "My Game/data/a.pak".to_string(),
        ];
        let rels = relative_paths(&names);
        assert_eq!(
            rels,
            vec![
                PathBuf::from("Game.exe"),
                PathBuf::from("data").join("a.pak")
            ]
        );
        // No shared top folder: keep the paths
        let rels = relative_paths(&["setup.exe".to_string(), "data/b.bin".to_string()]);
        assert_eq!(
            rels,
            vec![
                PathBuf::from("setup.exe"),
                PathBuf::from("data").join("b.bin")
            ]
        );
        // Path tricks are neutralised
        let rels = relative_paths(&["x/../../evil.exe".to_string(), "x/ok.txt".to_string()]);
        assert!(
            rels.iter()
                .all(|r| r.components().all(|c| matches!(c, Component::Normal(_))))
        );
    }

    /// Serves `data` over HTTP, cutting every connection after `per_conn` bytes. The first
    /// `refuse` connections are closed without an answer.
    fn flaky_server(data: Arc<Vec<u8>>, per_conn: usize, refuse: usize) -> String {
        use std::io::Read;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/file", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for (n, stream) in listener.incoming().enumerate() {
                let mut stream = stream.unwrap();
                if n < refuse {
                    continue;
                }
                let mut buf = [0u8; 4096];
                let len = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..len]).to_lowercase();
                let from: usize = req
                    .split("range: bytes=")
                    .nth(1)
                    .and_then(|r| r.split('-').next())
                    .and_then(|r| r.parse().ok())
                    .unwrap_or(0);
                let status = if from > 0 {
                    "206 Partial Content"
                } else {
                    "200 OK"
                };
                let left = data.len() - from;
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Length: {left}\r\n\r\n"
                );
                let _ = stream.write_all(&data[from..from + left.min(per_conn)]);
            }
        });
        url
    }

    fn fetch(url: &str, dest: &Path, size: usize) -> (Result<(), String>, usize) {
        let mut waits = 0;
        let mut conn = Conn::new(Duration::from_millis(1));
        let res = tauri::async_runtime::block_on(download_file(
            |_| async { Ok(url.to_string()) },
            &mut conn,
            dest,
            size as u64,
            &AtomicBool::new(false),
            |s| waits += matches!(s, Step::Waiting(_)) as usize,
        ));
        (res, waits)
    }

    #[test]
    fn download_survives_many_drops() {
        let dir = std::env::temp_dir().join(format!("gl-drops-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let data: Arc<Vec<u8>> =
            Arc::new((0..1_000_000u32).map(|i| (i * 31 % 251) as u8).collect());

        // 40 drops, far more than are allowed in a row, after a few refused connections
        let url = flaky_server(data.clone(), 25_000, 3);
        let dest = dir.join("a.bin");
        let (res, waits) = fetch(&url, &dest, data.len());
        assert_eq!(res, Ok(()));
        assert!(waits >= 40, "{waits}");
        assert!(std::fs::read(&dest).unwrap() == *data);

        // A server that never answers is given up on, with a reason
        let url = flaky_server(data.clone(), 0, usize::MAX);
        let (res, waits) = fetch(&url, &dir.join("b.bin"), data.len());
        let err = res.unwrap_err();
        assert!(
            err.contains("download server") && !err.contains("://"),
            "{err}"
        );
        assert_eq!(waits, 5);

        // A name that doesn't exist says so
        let (res, _) = fetch("http://nowhere.invalid/x", &dir.join("c.bin"), 10);
        let err = res.unwrap_err();
        assert!(err.contains("can't find"), "{err}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn picks_up_unfinished_downloads() {
        let root = std::env::temp_dir().join(format!("gl-resume-{}", std::process::id()));
        let files = vec![
            (1, PathBuf::from("a.bin"), 10),
            (2, PathBuf::from("data").join("b.bin"), 10),
        ];
        let put = |folder: &str, file: &str, len: usize| {
            let p = root.join(folder).join(file);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, vec![0; len]).unwrap();
        };
        let pick = |busy: bool| pick_folder_name(&root, "Game", &files, |_| busy);
        assert_eq!(pick(false), "Game");
        // The fuller of two attempts is carried on
        put(".Game.part", "a.bin", 4);
        put(".Game (2).part", "a.bin", 10);
        put(".Game (2).part", "data/b.bin", 3);
        assert_eq!(pick(false), "Game (2)");
        // Not while another download is using it
        assert_eq!(pick(true), "Game (3)");
        // A different download with the same name is left alone
        put(".Game (2).part", "other.bin", 1);
        assert_eq!(pick(false), "Game");
        put(".Game.part", "a.bin", 11);
        assert_eq!(pick(false), "Game (3)");
        // A finished folder with that name is never touched
        put("Game (3)", "a.bin", 10);
        assert_eq!(pick(false), "Game (4)");
        std::fs::remove_dir_all(&root).unwrap();
    }

    /// Uses TorBox's public speed-test files, trusting only the bundled certificates.
    #[test]
    #[ignore = "needs internet"]
    fn reaches_download_servers() {
        tauri::async_runtime::block_on(async {
            let v: Value = download_client()
                .get(format!("{API}/speedtest?test_length=short"))
                .send()
                .await
                .unwrap()
                .json()
                .await
                .unwrap();
            let bundled_only = reqwest::Client::builder()
                .tls_certs_only(download_certs())
                .build()
                .unwrap();
            for s in v["data"].as_array().unwrap().iter().take(4) {
                let url = s["url"].as_str().unwrap();
                for (label, http) in [("normal", &download_client()), ("bundled", &bundled_only)] {
                    let res = http.get(url).header("range", "bytes=0-999").send().await;
                    match res {
                        Ok(r) => println!("{} {label}: {}", s["region"], r.status()),
                        Err(e) => println!("{} {label}: {}", s["region"], net_err(e, "it")),
                    }
                }
            }
        });
    }
}
