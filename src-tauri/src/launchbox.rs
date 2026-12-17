//! Game info for games that aren't on Steam, from the LaunchBox Games Database.
//!
//! Works the way LaunchBox itself does: the whole database is published as one zip
//! (updated daily, no API key). We download it, keep a compact copy of the parts we
//! use, and search it locally. Images are served from images.launchbox-app.com.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, BufWriter, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Mutex as AsyncMutex;

use crate::state::AppState;

const ZIP_URL: &str = "https://gamesdb.launchbox-app.com/Metadata.zip";
pub const IMAGE_BASE: &str = "https://images.launchbox-app.com/";
/// Refresh the local copy once it is a week old.
const MAX_AGE: Duration = Duration::from_secs(7 * 24 * 3600);
/// After a failed download, wait this long before trying again.
const RETRY_AFTER: Duration = Duration::from_secs(30 * 60);
/// Minimum name similarity (before the PC/popularity tie-breakers) for an automatic match.
const MIN_SCORE: f64 = 0.8;
const PC: [&str; 3] = ["Windows", "MS-DOS", "Windows 3.X"];

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct LbGame {
    pub id: u32,
    pub name: String,
    pub platform: String,
    pub release: Option<String>,
    pub overview: Option<String>,
    pub developer: Option<String>,
    pub publisher: Option<String>,
    pub genres: Vec<String>,
    pub video: Option<String>,
    pub max_players: Option<u32>,
    pub coop: bool,
    pub wiki: Option<String>,
    /// Steam app id, when the game is also sold on Steam.
    pub steam: Option<u32>,
    pub cover: Option<String>,
    pub hero: Option<String>,
    pub logo: Option<String>,
    pub shots: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LbHit {
    pub id: u32,
    pub name: String,
    pub platform: String,
    pub year: Option<String>,
    pub image: Option<String>,
}

struct Entry {
    name: String,
    offset: u64,
    pc: bool,
    pop: u32,
}

pub struct Db {
    dir: PathBuf,
    entries: Vec<Entry>,
    by_id: HashMap<u32, u64>,
}

static DB: OnceLock<AsyncMutex<Option<Arc<Db>>>> = OnceLock::new();
static LAST_FAIL: std::sync::Mutex<Option<Instant>> = std::sync::Mutex::new(None);

fn dir(app: &AppHandle) -> PathBuf {
    app.state::<AppState>().data_dir.join("launchbox")
}

fn enabled(app: &AppHandle) -> bool {
    app.state::<AppState>().lib.lock().unwrap().settings.launchbox
}

fn age(path: &Path) -> Option<Duration> {
    let modified = fs::metadata(path).ok()?.modified().ok()?;
    SystemTime::now().duration_since(modified).ok()
}

/// The local database, downloading or refreshing it first when needed.
async fn db(app: &AppHandle) -> Option<Arc<Db>> {
    let lock = DB.get_or_init(|| AsyncMutex::new(None));
    let mut guard = lock.lock().await;
    let dir = dir(app);
    let index = dir.join("index.tsv");
    let stale = age(&index).map_or(true, |a| a > MAX_AGE);
    let recently_failed = LAST_FAIL
        .lock()
        .unwrap()
        .is_some_and(|t| t.elapsed() < RETRY_AFTER);
    if stale && !recently_failed {
        let _ = app.emit("lbdb", "downloading");
        match update(app, &dir).await {
            Ok(()) => {
                *guard = None;
                let _ = app.emit("lbdb", "ready");
            }
            Err(e) => {
                eprintln!("LaunchBox database: {e}");
                *LAST_FAIL.lock().unwrap() = Some(Instant::now());
                let _ = app.emit("lbdb", "failed");
            }
        }
    }
    if guard.is_none() && index.exists() {
        let d = dir.clone();
        if let Ok(Ok(db)) = tokio::task::spawn_blocking(move || load(&d)).await {
            *guard = Some(Arc::new(db));
        }
    }
    guard.clone()
}

async fn update(app: &AppHandle, dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let http = app.state::<AppState>().dl_http.clone();
    let part = dir.join("Metadata.zip.part");
    let zip = dir.join("Metadata.zip");
    let mut res = http
        .get(ZIP_URL)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("download failed ({})", e.without_url()))?;
    {
        let mut f = BufWriter::new(File::create(&part).map_err(|e| e.to_string())?);
        while let Some(chunk) = res
            .chunk()
            .await
            .map_err(|e| format!("download failed ({})", e.without_url()))?
        {
            f.write_all(&chunk).map_err(|e| e.to_string())?;
        }
        f.flush().map_err(|e| e.to_string())?;
    }
    fs::rename(&part, &zip).map_err(|e| e.to_string())?;
    let d = dir.to_path_buf();
    let built = tokio::task::spawn_blocking(move || build(&d))
        .await
        .map_err(|e| e.to_string())?;
    let _ = fs::remove_file(&zip);
    built.map_err(|e| format!("couldn't read the database ({e})"))
}

// ---------- Building the local copy ----------

fn read_xml(zip: &Path, f: impl FnMut(&str, &[(String, String)])) -> io::Result<()> {
    let mut archive = zip::ZipArchive::new(File::open(zip)?).map_err(io::Error::other)?;
    let file = archive.by_name("Metadata.xml").map_err(io::Error::other)?;
    each_record(BufReader::with_capacity(1 << 20, file), f)
}

fn unescape(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let Some(end) = rest.find(';').filter(|&e| e <= 10) else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let ent = &rest[1..end];
        let ch = match ent {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ if ent.starts_with("#x") => u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32),
            _ if ent.starts_with('#') => ent[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        };
        match ch {
            Some(c) => {
                out.push(c);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Calls `f(kind, fields)` for every top-level record (Game, GameImage, ...).
/// The file is a plain DataSet dump: one record per `  <Kind>` block, one field per line
/// (long text fields may span several lines).
fn each_record(reader: impl BufRead, mut f: impl FnMut(&str, &[(String, String)])) -> io::Result<()> {
    let mut kind = String::new();
    let mut fields: Vec<(String, String)> = Vec::new();
    let mut open: Option<(String, String)> = None;
    for line in reader.lines() {
        let line = line?;
        let line = line.trim_end_matches('\r');
        if let Some((name, value)) = open.as_mut() {
            value.push('\n');
            let end = format!("</{name}>");
            match line.find(&end) {
                Some(i) => {
                    value.push_str(&line[..i]);
                    let (n, v) = open.take().unwrap();
                    fields.push((n, unescape(&v)));
                }
                None => value.push_str(line),
            }
            continue;
        }
        let t = line.trim_start();
        let indent = line.len() - t.len();
        if indent == 2 {
            if let Some(rest) = t.strip_prefix("</") {
                if rest.trim_end_matches('>') == kind {
                    f(&kind, &fields);
                }
                kind.clear();
                fields.clear();
            } else if t.starts_with('<') && t.ends_with('>') && !t.ends_with("/>") {
                kind = t[1..t.len() - 1].to_string();
                fields.clear();
            }
        } else if indent >= 4 && !kind.is_empty() && t.starts_with('<') {
            let Some(gt) = t.find('>') else { continue };
            let tag = &t[1..gt];
            if tag.ends_with('/') {
                continue;
            }
            let rest = &t[gt + 1..];
            let end = format!("</{tag}>");
            match rest.find(&end) {
                Some(i) => fields.push((tag.to_string(), unescape(&rest[..i]))),
                None => open = Some((tag.to_string(), rest.to_string())),
            }
        }
    }
    Ok(())
}

fn field<'a>(fields: &'a [(String, String)], name: &str) -> Option<&'a str> {
    fields
        .iter()
        .find(|(n, _)| n == name)
        .map(|(_, v)| v.as_str())
        .filter(|v| !v.trim().is_empty())
}

#[derive(Default)]
struct Images {
    cover: Option<(u8, String)>,
    hero: Option<(u8, String)>,
    logo: Option<(u8, String)>,
    shots: Vec<String>,
}

fn region_rank(region: Option<&str>) -> u8 {
    match region.unwrap_or("") {
        "North America" | "United States" => 0,
        "" | "World" => 1,
        "United Kingdom" | "Europe" | "Australia" | "Canada" => 2,
        _ => 3,
    }
}

fn keep_best(slot: &mut Option<(u8, String)>, rank: u8, file: &str) {
    if slot.as_ref().map_or(true, |(r, _)| rank < *r) {
        *slot = Some((rank, file.to_string()));
    }
}

fn build(dir: &Path) -> io::Result<()> {
    let zip = dir.join("Metadata.zip");

    // Pass 1: artwork and alternate names (they come after the games in the file)
    let mut images: HashMap<u32, Images> = HashMap::new();
    let mut alt: HashMap<u32, Vec<String>> = HashMap::new();
    read_xml(&zip, |kind, fields| {
        let Some(id) = field(fields, "DatabaseID").and_then(|v| v.parse::<u32>().ok()) else {
            return;
        };
        match kind {
            "GameImage" => {
                let (Some(kind), Some(file)) = (field(fields, "Type"), field(fields, "FileName")) else {
                    return;
                };
                let rank = region_rank(field(fields, "Region"));
                let img = images.entry(id).or_default();
                match kind {
                    "Box - Front" => keep_best(&mut img.cover, rank, file),
                    "Fanart - Background" => keep_best(&mut img.hero, rank, file),
                    "Clear Logo" => keep_best(&mut img.logo, rank, file),
                    "Screenshot - Gameplay" if img.shots.len() < 8 => img.shots.push(file.to_string()),
                    _ => {}
                }
            }
            "GameAlternateName" => {
                if let Some(name) = field(fields, "AlternateName") {
                    alt.entry(id).or_default().push(name.to_string());
                }
            }
            _ => {}
        }
    })?;

    // Pass 2: the games themselves
    let games_tmp = dir.join("games.jsonl.tmp");
    let index_tmp = dir.join("index.tsv.tmp");
    let mut games = BufWriter::new(File::create(&games_tmp)?);
    let mut index = BufWriter::new(File::create(&index_tmp)?);
    let mut offset: u64 = 0;
    let mut result = Ok(());
    read_xml(&zip, |kind, fields| {
        if kind != "Game" || result.is_err() {
            return;
        }
        let (Some(id), Some(name), Some(platform)) = (
            field(fields, "DatabaseID").and_then(|v| v.parse::<u32>().ok()),
            field(fields, "Name"),
            field(fields, "Platform"),
        ) else {
            return;
        };
        let img = images.remove(&id).unwrap_or_default();
        let game = LbGame {
            id,
            name: name.trim().to_string(),
            platform: platform.to_string(),
            release: field(fields, "ReleaseDate")
                .or(field(fields, "ReleaseYear"))
                .map(|d| d.chars().take(10).collect()),
            overview: field(fields, "Overview").map(|s| s.trim().to_string()),
            developer: field(fields, "Developer").map(String::from),
            publisher: field(fields, "Publisher").map(String::from),
            genres: field(fields, "Genres")
                .map(|g| g.split(';').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect())
                .unwrap_or_default(),
            video: field(fields, "VideoURL").map(String::from),
            max_players: field(fields, "MaxPlayers").and_then(|v| v.parse().ok()),
            coop: field(fields, "Cooperative") == Some("true"),
            wiki: field(fields, "WikipediaURL").map(String::from),
            steam: field(fields, "SteamAppId").and_then(|v| v.trim().parse().ok()),
            cover: img.cover.map(|c| c.1),
            hero: img.hero.map(|c| c.1),
            logo: img.logo.map(|c| c.1),
            shots: img.shots,
        };
        let pc = PC.contains(&platform) as u8;
        let pop: u32 = field(fields, "CommunityRatingCount").and_then(|v| v.parse().ok()).unwrap_or(0);
        let line = match serde_json::to_string(&game) {
            Ok(l) => l,
            Err(_) => return,
        };
        let clean = |s: &str| s.replace(['\t', '\n', '\r'], " ");
        let mut write = || -> io::Result<()> {
            writeln!(games, "{line}")?;
            writeln!(index, "{offset}\t{id}\t{pc}\t{pop}\t{}", clean(&game.name))?;
            for a in alt.get(&id).into_iter().flatten() {
                writeln!(index, "{offset}\t{id}\t{pc}\t{pop}\t{}", clean(a))?;
            }
            Ok(())
        };
        if let Err(e) = write() {
            result = Err(e);
        }
        offset += line.len() as u64 + 1;
    })?;
    result?;
    games.flush()?;
    index.flush()?;
    drop(games);
    drop(index);
    fs::rename(games_tmp, dir.join("games.jsonl"))?;
    fs::rename(index_tmp, dir.join("index.tsv"))?;
    Ok(())
}

fn load(dir: &Path) -> io::Result<Db> {
    let mut entries = Vec::new();
    let mut by_id = HashMap::new();
    for line in BufReader::new(File::open(dir.join("index.tsv"))?).lines() {
        let line = line?;
        let mut parts = line.splitn(5, '\t');
        let (Some(offset), Some(id), Some(pc), Some(pop), Some(name)) =
            (parts.next(), parts.next(), parts.next(), parts.next(), parts.next())
        else {
            continue;
        };
        let (Ok(offset), Ok(id)) = (offset.parse::<u64>(), id.parse::<u32>()) else {
            continue;
        };
        by_id.entry(id).or_insert(offset);
        entries.push(Entry {
            name: name.to_string(),
            offset,
            pc: pc == "1",
            pop: pop.parse().unwrap_or(0),
        });
    }
    Ok(Db { dir: dir.to_path_buf(), entries, by_id })
}

// ---------- Searching ----------

const STOP: [&str; 9] = ["the", "of", "a", "an", "and", "in", "on", "to", "for"];

impl Db {
    fn read(&self, offset: u64) -> Option<LbGame> {
        let mut f = BufReader::new(File::open(self.dir.join("games.jsonl")).ok()?);
        f.seek(SeekFrom::Start(offset)).ok()?;
        let mut line = String::new();
        f.read_line(&mut line).ok()?;
        serde_json::from_str(&line).ok()
    }

    /// Best-scoring entries for a title, highest first: (offset, name similarity).
    fn ranked(&self, title: &str, limit: usize) -> Vec<(u64, f64)> {
        let lower = title.to_lowercase();
        let all: Vec<&str> = lower
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
            .collect();
        let mut words: Vec<&str> = all
            .iter()
            .copied()
            .filter(|w| w.len() >= 2 && !STOP.contains(w))
            .collect();
        if words.is_empty() {
            words = all;
        }
        if words.is_empty() {
            return Vec::new();
        }
        let mut best: HashMap<u64, (f64, f64)> = HashMap::new();
        for e in &self.entries {
            let name = e.name.to_lowercase();
            if !words.iter().any(|w| name.contains(w)) {
                continue;
            }
            let score = crate::metadata::name_score(title, &e.name);
            if score < 0.3 {
                continue;
            }
            // Prefer the PC release, then the better-known entry
            let rank = score + if e.pc { 0.04 } else { 0.0 } + e.pop.min(5000) as f64 / 1e6;
            let slot = best.entry(e.offset).or_insert((0.0, 0.0));
            if rank > slot.0 {
                *slot = (rank, score);
            }
        }
        let mut list: Vec<(u64, (f64, f64))> = best.into_iter().collect();
        list.sort_by(|a, b| b.1 .0.total_cmp(&a.1 .0));
        list.truncate(limit);
        list.into_iter().map(|(o, (_, score))| (o, score)).collect()
    }
}

/// Find the game for a title (or, failing that, its folder name).
pub async fn find(app: &AppHandle, title: &str, folder_name: &str) -> Option<LbGame> {
    find_with(app, title, folder_name, MIN_SCORE, false).await
}

/// A PC game whose name matches the title exactly (used to double-check loose Steam matches).
pub async fn find_exact(app: &AppHandle, title: &str, folder_name: &str) -> Option<LbGame> {
    find_with(app, title, folder_name, 0.99, true).await
}

async fn find_with(app: &AppHandle, title: &str, folder_name: &str, min: f64, pc_only: bool) -> Option<LbGame> {
    if !enabled(app) {
        return None;
    }
    let db = db(app).await?;
    let title = title.to_string();
    let folder = crate::scanner::clean_title(folder_name);
    tokio::task::spawn_blocking(move || {
        for q in [title.as_str(), folder.as_str()] {
            if let Some(&(offset, score)) = db.ranked(q, 1).first() {
                if score >= min {
                    let game = db.read(offset)?;
                    if !pc_only || PC.contains(&game.platform.as_str()) {
                        return Some(game);
                    }
                }
            }
        }
        None
    })
    .await
    .ok()
    .flatten()
}

pub async fn by_id(app: &AppHandle, id: u32) -> Option<LbGame> {
    let db = db(app).await?;
    let offset = *db.by_id.get(&id)?;
    tokio::task::spawn_blocking(move || db.read(offset)).await.ok().flatten()
}

/// Search results for the "Find match" box.
pub async fn search(app: &AppHandle, query: &str) -> Result<Vec<LbHit>, String> {
    if !enabled(app) {
        return Ok(Vec::new());
    }
    let db = db(app)
        .await
        .ok_or("The LaunchBox games database couldn't be downloaded. Try again later.")?;
    let query = query.to_string();
    tokio::task::spawn_blocking(move || {
        db.ranked(&query, 12)
            .into_iter()
            .filter_map(|(offset, _)| db.read(offset))
            .map(|g| LbHit {
                id: g.id,
                year: g.release.as_ref().map(|r| r.chars().take(4).collect()),
                image: g.cover.as_ref().or(g.shots.first()).map(|f| format!("{IMAGE_BASE}{f}")),
                name: g.name,
                platform: g.platform,
            })
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

// ---------- Turning a record into game info ----------

pub fn image_url(file: &Option<String>) -> Option<String> {
    file.as_ref().map(|f| format!("{IMAGE_BASE}{f}"))
}

pub fn youtube_id(url: &str) -> Option<String> {
    let id = if let Some(i) = url.find("v=") {
        &url[i + 2..]
    } else if let Some(i) = url.find("youtu.be/") {
        &url[i + 9..]
    } else if let Some(i) = url.find("/embed/") {
        &url[i + 7..]
    } else {
        return None;
    };
    let id: String = id.chars().take_while(|c| c.is_alphanumeric() || *c == '-' || *c == '_').collect();
    (id.len() >= 6).then_some(id)
}

/// "2018-08-09" -> "Aug 9, 2018" (the same style Steam uses); a bare year stays as is.
pub fn release_text(release: &str) -> String {
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let parts: Vec<&str> = release.split('-').collect();
    if let [y, m, d] = parts[..] {
        if let (Ok(m), Ok(d)) = (m.parse::<usize>(), d.parse::<u32>()) {
            if (1..=12).contains(&m) {
                return format!("{} {d}, {y}", MONTHS[m - 1]);
            }
        }
    }
    release.to_string()
}

/// A short blurb: the first paragraph, cut at a sentence near 320 characters.
pub fn short_description(overview: &str) -> String {
    let first = overview.split('\n').map(str::trim).find(|p| !p.is_empty()).unwrap_or("");
    if first.chars().count() <= 320 {
        return first.to_string();
    }
    let cut: String = first.chars().take(320).collect();
    match cut.rfind(". ") {
        Some(i) if i > 120 => cut[..=i].to_string(),
        _ => format!("{}…", cut.trim_end()),
    }
}

pub fn about_html(overview: &str) -> String {
    let esc = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    overview
        .lines()
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .map(|p| format!("<p>{}</p>", esc(p)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_records() {
        let xml = "<?xml version=\"1.0\"?>\n<LaunchBox>\n  <Game>\n    <Name>Tom &amp; Jerry</Name>\n    <Overview>Line one\n\n    indented line</Overview>\n    <Genres />\n    <DatabaseID>7</DatabaseID>\n  </Game>\n  <GameImage>\n    <DatabaseID>7</DatabaseID>\n    <FileName>a.jpg</FileName>\n  </GameImage>\n</LaunchBox>\n";
        let mut seen = Vec::new();
        each_record(xml.as_bytes(), |k, f| seen.push((k.to_string(), f.to_vec()))).unwrap();
        assert_eq!(seen.len(), 2);
        assert_eq!(field(&seen[0].1, "Name"), Some("Tom & Jerry"));
        assert_eq!(field(&seen[0].1, "Overview"), Some("Line one\n\n    indented line"));
        assert_eq!(field(&seen[0].1, "Genres"), None);
        assert_eq!(seen[1].0, "GameImage");
    }

    #[test]
    fn formats_fields() {
        assert_eq!(release_text("2018-08-09"), "Aug 9, 2018");
        assert_eq!(release_text("1994"), "1994");
        assert_eq!(youtube_id("https://www.youtube.com/watch?v=iyYzfMOUvZU&t=3").as_deref(), Some("iyYzfMOUvZU"));
        assert_eq!(youtube_id("https://youtu.be/RZ-pph55Ui4").as_deref(), Some("RZ-pph55Ui4"));
        assert_eq!(unescape("a &lt;b&gt; &#233; &unknown; &"), "a <b> é &unknown; &");
    }

    /// Builds the local copy from a downloaded Metadata.zip and runs a few lookups.
    /// LB_DIR must contain Metadata.zip. Run with: cargo test lbdb_live -- --ignored --nocapture
    #[test]
    #[ignore]
    fn lbdb_live() {
        let dir = PathBuf::from(std::env::var("LB_DIR").unwrap());
        let t = Instant::now();
        if !dir.join("index.tsv").exists() {
            build(&dir).unwrap();
        }
        println!("build {:?}", t.elapsed());
        for f in ["games.jsonl", "index.tsv"] {
            println!("{f}: {} MB", fs::metadata(dir.join(f)).unwrap().len() / 1_000_000);
        }
        let t = Instant::now();
        let db = load(&dir).unwrap();
        println!("load {:?}, {} names", t.elapsed(), db.entries.len());
        for q in std::env::var("LB_QUERIES").unwrap_or_default().split('|').filter(|q| !q.is_empty()) {
            let t = Instant::now();
            let r = db.ranked(q, 3);
            let names: Vec<String> = r
                .iter()
                .filter_map(|(o, s)| db.read(*o).map(|g| format!("{} [{}] {:.2}", g.name, g.platform, s)))
                .collect();
            println!("{q:?} ({:?}) -> {names:?}", t.elapsed());
        }
    }
}
