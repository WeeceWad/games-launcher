use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::models::{GameDetails, GameMeta, MetaStatus, Screenshot, SearchHit, Trailer};
use crate::scanner::normalize;
use crate::state::{AppState, changed, emit_status};

const STEAM_ASSETS: &str = "https://shared.akamai.steamstatic.com/store_item_assets/";

/// Steam features that only make sense inside Steam itself.
const STEAM_ONLY_FEATURES: &[&str] = &[
    "Family Sharing",
    "Valve Anti-Cheat enabled",
    "In-App Purchases",
    "Stats",
    "Captions available",
    "Commentary available",
    "Includes Source SDK",
    "Mods",
    "Mods (require HL2)",
    "Profile Features Limited",
    "Steam is learning about this game",
    "SteamVR Collectibles",
    "Downloadable Content",
];

// ---------- queue ----------

/// Queue a game for a metadata fetch (runs in the background, two at a time).
pub fn enqueue(app: &AppHandle, id: &str) {
    let state = app.state::<AppState>();
    {
        let mut q = state.meta_queue.lock().unwrap();
        if !q.iter().any(|x| x == id) {
            q.push_back(id.to_string());
        }
    }
    state.meta_notify.notify_one();
    emit_status(app);
}

pub async fn worker(app: AppHandle) {
    loop {
        let next = {
            let state = app.state::<AppState>();
            let id = state.meta_queue.lock().unwrap().pop_front();
            if id.is_some() {
                *state.meta_active.lock().unwrap() += 1;
            }
            id
        };
        let Some(id) = next else {
            app.state::<AppState>().meta_notify.notified().await;
            continue;
        };
        if let Err(err) = fetch_or_flag(&app, &id, None).await {
            eprintln!("metadata for {id} failed: {err}");
        }
        {
            let state = app.state::<AppState>();
            let mut active = state.meta_active.lock().unwrap();
            *active = active.saturating_sub(1);
        }
        emit_status(&app);
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
}

/// Like `fetch`, but marks the game as errored if it fails (so it never stays "pending").
pub async fn fetch_or_flag(
    app: &AppHandle,
    id: &str,
    force_app_id: Option<u32>,
) -> Result<(), String> {
    let res = fetch(app, id, force_app_id).await;
    if res.is_err() {
        let state = app.state::<AppState>();
        let mut lib = state.lib.lock().unwrap();
        if let Some(g) = lib.games.iter_mut().find(|g| g.id == id) {
            if g.meta_status == MetaStatus::Pending {
                g.meta_status = MetaStatus::Error;
            }
        }
        drop(lib);
        changed(app);
    }
    res
}

// ---------- Steam ----------

async fn get_json(http: &reqwest::Client, url: &str) -> Result<Value, String> {
    for attempt in 0..3 {
        let res = http.get(url).send().await.map_err(|e| e.to_string())?;
        let status = res.status();
        if status.as_u16() == 429 || status.as_u16() == 403 {
            // Rate limited: back off and try again
            tokio::time::sleep(Duration::from_secs(20 * (attempt + 1))).await;
            continue;
        }
        if !status.is_success() {
            return Err(format!("{url} returned {status}"));
        }
        return res.json::<Value>().await.map_err(|e| e.to_string());
    }
    Err(format!("{url}: rate limited"))
}

/// Steam's store search. Strict: every word must match, and " - " means "without the next word".
async fn store_search(http: &reqwest::Client, term: &str) -> Result<Vec<SearchHit>, String> {
    let url = format!(
        "https://store.steampowered.com/api/storesearch/?term={}&l=english&cc=US",
        urlencoding::encode(term)
    );
    let v = get_json(http, &url).await?;
    let items = v["items"].as_array().cloned().unwrap_or_default();
    Ok(items
        .iter()
        .filter_map(|it| {
            Some(SearchHit {
                app_id: it["id"].as_u64()? as u32,
                name: it["name"].as_str()?.to_string(),
                image: it["tiny_image"].as_str().unwrap_or_default().to_string(),
            })
        })
        .collect())
}

/// Steam's search-as-you-type suggestions. Far more forgiving about punctuation and numbering
/// ("The Last of Us - Part I", "Last of Us Part 1" both find "The Last of Us™ Part I").
async fn suggest_search(http: &reqwest::Client, term: &str) -> Result<Vec<SearchHit>, String> {
    let url = format!(
        "https://store.steampowered.com/search/suggest?term={}&f=games&cc=US&l=english&realm=1&use_store_query=1",
        urlencoding::encode(term)
    );
    let res = http.get(&url).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("Steam search returned {}", res.status()));
    }
    let html = res.text().await.map_err(|e| e.to_string())?;
    Ok(parse_suggest(&html))
}

fn between<'a>(s: &'a str, start: &str, end: &str) -> Option<&'a str> {
    let i = s.find(start)? + start.len();
    let j = s[i..].find(end)? + i;
    Some(&s[i..j])
}

fn parse_suggest(html: &str) -> Vec<SearchHit> {
    html.split("<a ")
        .skip(1)
        .filter_map(|block| {
            let app_id = between(block, "data-ds-appid=\"", "\"")?
                .split(',')
                .next()?
                .trim()
                .parse()
                .ok()?;
            let name = between(block, "class=\"match_name", "</div>")?
                .split_once('>')?
                .1
                .trim();
            let image = between(block, "<img src=\"", "\"").unwrap_or_default();
            Some(SearchHit {
                app_id,
                name: decode_entities(name),
                image: decode_entities(image),
            })
        })
        .collect()
}

/// Words that mark DLC, soundtracks and other things that aren't the game itself.
const NOT_THE_GAME: &[&str] = &[
    "soundtrack",
    "ost",
    "dlc",
    "demo",
    "playtest",
    "season pass",
    "artbook",
    "art book",
    "dedicated server",
    "upgrade",
    "bundle",
    "pack",
    "expansion",
    "sdk",
    "editor",
    "costume",
    "skin",
    "wallpaper",
    "prologue",
    "toolkit",
    "redkit",
    "modkit",
    "mod tools",
    "tools",
    "benchmark",
    "server",
];

fn tokens(s: &str) -> Vec<String> {
    normalize(&strip_marks(s))
        .split(' ')
        .filter(|w| !w.is_empty() && *w != "the")
        .map(String::from)
        .collect()
}

/// How well a store name matches a game title, roughly 0..1.
/// Ignores punctuation, "The", ™/®, and treats roman numerals and digits as the same.
pub fn name_score(query: &str, name: &str) -> f64 {
    let qt = tokens(query);
    let nt = tokens(name);
    if qt.is_empty() || nt.is_empty() {
        return 0.0;
    }
    let q = qt.join(" ");
    let n = nt.join(" ");
    if q == n {
        return 1.0;
    }
    let qc = q.replace(' ', "");
    let nc = n.replace(' ', "");
    if qc == nc {
        return 0.98; // "Half Life 2" vs "Half-Life 2"
    }
    let mut score = strsim::sorensen_dice(&q, &n);
    // Spacing-insensitive comparison only counts when it's a near-exact match,
    // otherwise shared letters alone ("My Homebrew Game" / "Homebrew32") look similar
    let compact_dice = strsim::sorensen_dice(&qc, &nc);
    if compact_dice >= 0.85 {
        score = score.max(compact_dice);
    }
    // Every word of the title is in the name, with few extras ("Witcher 3" -> "The Witcher 3: Wild Hunt")
    let common = qt.iter().filter(|w| nt.contains(w)).count();
    let extra = nt.len().saturating_sub(common);
    score = score.max(common as f64 / qt.len() as f64 - 0.07 * extra as f64);
    // Same letters with different spacing ("Spiderman Remastered" -> "Marvel's Spider-Man Remastered")
    let contained = qc.len() >= 5 && nc.contains(&qc);
    if contained {
        score = score.max(0.9 - 0.01 * (nc.len() - qc.len()) as f64);
    }
    // No word in common and not just a spacing difference: not the same game
    if common == 0 && !contained && compact_dice < 0.85 {
        score = score.min(0.5);
    }
    // Numbers must agree: "Part 1" is not "Part 2", "Cities Skylines 2" is not "Cities: Skylines"
    // (4-digit numbers are usually years in folder names, so they're left out)
    let nums = |t: &[String]| {
        t.iter()
            .filter(|w| w.len() < 4 && w.chars().all(|c| c.is_ascii_digit()))
            .cloned()
            .collect::<Vec<_>>()
    };
    let (qn, nn) = (nums(&qt), nums(&nt));
    if !qn.is_empty() && !nn.is_empty() && !qn.iter().any(|x| nn.contains(x)) {
        score -= 0.3;
    } else if !qn.is_empty() && nn.is_empty() {
        score -= 0.4;
    } else if qn.is_empty() && !nn.is_empty() {
        score -= 0.05;
    }
    let padded_n = format!(" {n} ");
    let padded_q = format!(" {q} ");
    for bad in NOT_THE_GAME {
        let w = format!(" {bad} ");
        if padded_n.contains(&w) && !padded_q.contains(&w) {
            score -= 0.25;
        }
    }
    score
}

/// "Part 1" <-> "Part I" and so on, word by word.
fn swap_numerals(s: &str) -> String {
    const ROMAN: [&str; 10] = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
    s.split_whitespace()
        .map(|w| {
            if let Ok(n) = w.parse::<usize>() {
                if (1..=10).contains(&n) {
                    return ROMAN[n - 1].to_string();
                }
            }
            if let Some(i) = ROMAN.iter().position(|r| r.eq_ignore_ascii_case(w)) {
                if w.len() > 1 || w == "I" {
                    return (i + 1).to_string();
                }
            }
            w.to_string()
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Search Steam several ways and rank everything found against the title, best first.
async fn smart_search(
    http: &reqwest::Client,
    title: &str,
) -> Result<Vec<(f64, SearchHit)>, String> {
    let title = title.trim();
    // Punctuation off ("The Last of Us - Part I" -> "The Last of Us Part I"), apostrophes kept
    let plain: String = strip_marks(title)
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '\'' || c == '&' {
                c
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let simpler = simplify(&plain);
    let head = title
        .split([':', '-', '–', '—'])
        .next()
        .unwrap_or("")
        .trim()
        .to_string();

    // (use the forgiving suggest search?, query)
    let mut plan: Vec<(bool, String)> = vec![
        (true, title.to_string()),
        (false, plain.clone()),
        (false, swap_numerals(&plain)),
    ];
    if simpler != plain {
        plan.push((true, simpler.clone()));
    }
    if head.len() >= 3 && head != title {
        plan.push((true, head));
    }
    let mut first_word = plain
        .split_whitespace()
        .find(|w| w.len() >= 4 && !w.eq_ignore_ascii_case("the"))
        .map(String::from);

    // A match on the shortened title counts a little less, so the exact edition wins when it exists
    let score = |name: &str| name_score(title, name).max(name_score(&simpler, name) - 0.1);
    let mut hits: Vec<(f64, SearchHit)> = Vec::new();
    let mut any_ok = false;
    let mut last_err = String::new();
    let mut tried: Vec<String> = Vec::new();
    let mut i = 0;
    loop {
        if i >= plan.len() {
            // Nothing decent yet: widen the net with the first word of the title
            let best = hits.iter().map(|(s, _)| *s).fold(f64::MIN, f64::max);
            match first_word.take() {
                Some(w) if best < 0.65 => plan.push((true, w)),
                _ => break,
            }
        }
        let (suggest, q) = plan[i].clone();
        i += 1;
        let key = format!("{suggest}{}", q.to_lowercase());
        if q.is_empty() || tried.contains(&key) {
            continue;
        }
        tried.push(key);
        let res = if suggest {
            suggest_search(http, &q).await
        } else {
            store_search(http, &q).await
        };
        match res {
            Ok(list) => {
                any_ok = true;
                for (rank, h) in list.into_iter().enumerate() {
                    if !hits.iter().any(|(_, x)| x.app_id == h.app_id) {
                        hits.push((score(&h.name) - rank as f64 * 0.005, h));
                    }
                }
            }
            Err(e) => last_err = e,
        }
        if hits.iter().any(|(s, _)| *s >= 0.92) {
            break;
        }
    }
    if !any_ok {
        return Err(last_err);
    }
    hits.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    Ok(hits)
}

/// Search results for the "Fix match" box, best match first.
pub async fn steam_search(http: &reqwest::Client, query: &str) -> Result<Vec<SearchHit>, String> {
    Ok(smart_search(http, query)
        .await?
        .into_iter()
        .map(|(_, h)| h)
        .take(15)
        .collect())
}

/// The Steam apps most likely to be this game, best first.
async fn find_candidates(http: &reqwest::Client, title: &str) -> Result<Vec<u32>, String> {
    Ok(smart_search(http, title)
        .await?
        .into_iter()
        .filter(|(s, _)| *s >= 0.65)
        .take(3)
        .map(|(_, h)| h.app_id)
        .collect())
}

fn simplify(title: &str) -> String {
    let lower = title.to_lowercase();
    let mut t = title.to_string();
    for ed in [
        "game of the year edition",
        "goty edition",
        "definitive edition",
        "deluxe edition",
        "complete edition",
        "gold edition",
        "ultimate edition",
        "enhanced edition",
        "director's cut",
        "anniversary edition",
    ] {
        if let Some(pos) = lower.find(ed) {
            t = title[..pos].to_string();
            break;
        }
    }
    t.trim()
        .trim_end_matches(['-', ':', ' '])
        .trim()
        .to_string()
}

async fn steam_app(http: &reqwest::Client, app_id: u32) -> Result<Option<Value>, String> {
    let url =
        format!("https://store.steampowered.com/api/appdetails?appids={app_id}&l=english&cc=US");
    let v = get_json(http, &url).await?;
    let entry = &v[app_id.to_string()];
    if entry["success"].as_bool() != Some(true) {
        return Ok(None);
    }
    Ok(Some(entry["data"].clone()))
}

#[derive(Default)]
struct ArtUrls {
    cover: Option<String>,
    hero: Option<String>,
    logo: Option<String>,
    header: Option<String>,
}

async fn steam_art(http: &reqwest::Client, app_id: u32) -> ArtUrls {
    let input = format!(
        r#"{{"ids":[{{"appid":{app_id}}}],"context":{{"language":"english","country_code":"US"}},"data_request":{{"include_assets":true}}}}"#
    );
    let url = format!(
        "https://api.steampowered.com/IStoreBrowseService/GetItems/v1?input_json={}",
        urlencoding::encode(&input)
    );
    let mut out = ArtUrls::default();
    if let Ok(v) = get_json(http, &url).await {
        let assets = &v["response"]["store_items"][0]["assets"];
        if let Some(format) = assets["asset_url_format"].as_str() {
            let build = |key: &str| -> Option<String> {
                assets[key]
                    .as_str()
                    .map(|f| format!("{STEAM_ASSETS}{}", format.replace("${FILENAME}", f)))
            };
            out.cover = build("library_capsule_2x").or_else(|| build("library_capsule"));
            out.hero = build("library_hero");
            out.logo = build("library_logo");
            out.header = build("header");
        }
    }
    // Older games: the classic file names often still exist
    let classic = |f: &str| format!("{STEAM_ASSETS}steam/apps/{app_id}/{f}");
    if out.cover.is_none() {
        out.cover = Some(classic("library_600x900_2x.jpg"));
    }
    if out.hero.is_none() {
        out.hero = Some(classic("library_hero.jpg"));
    }
    if out.logo.is_none() {
        out.logo = Some(classic("logo.png"));
    }
    if out.header.is_none() {
        out.header = Some(classic("header.jpg"));
    }
    out
}

fn strip_marks(s: &str) -> String {
    s.replace(['™', '®', '©'], "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn decode_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let after = &rest[i..];
        if let Some(end) = after.find(';').filter(|&e| e <= 10) {
            let ent = &after[1..end];
            let ch = match ent {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some(' '),
                _ if ent.starts_with("#x") || ent.starts_with("#X") => {
                    u32::from_str_radix(&ent[2..], 16)
                        .ok()
                        .and_then(char::from_u32)
                }
                _ if ent.starts_with('#') => ent[1..].parse::<u32>().ok().and_then(char::from_u32),
                _ => None,
            };
            if let Some(c) = ch {
                out.push(c);
                rest = &after[end + 1..];
                continue;
            }
        }
        out.push('&');
        rest = &after[1..];
    }
    out.push_str(rest);
    out
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                .collect()
        })
        .unwrap_or_default()
}

fn parse_steam(data: &Value) -> (GameMeta, GameDetails) {
    let app_id = data["steam_appid"].as_u64().map(|x| x as u32);
    let genres: Vec<String> = data["genres"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|g| g["description"].as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let features: Vec<String> = data["categories"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|c| c["description"].as_str().map(String::from))
                .filter(|d| {
                    !d.starts_with("Steam")
                        && !d.contains("Remote Play")
                        && !STEAM_ONLY_FEATURES.contains(&d.as_str())
                })
                .fold(Vec::<String>::new(), |mut acc, d| {
                    if !acc.contains(&d) {
                        acc.push(d);
                    }
                    acc
                })
        })
        .unwrap_or_default();

    let mut trailers: Vec<(bool, Trailer)> = data["movies"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|m| {
                    let hls = m["hls_h264"].as_str().map(String::from).or_else(|| {
                        m["mp4"]["max"]
                            .as_str()
                            .or(m["mp4"]["480"].as_str())
                            .map(String::from)
                    })?;
                    Some((
                        m["highlight"].as_bool().unwrap_or(false),
                        Trailer {
                            name: strip_marks(m["name"].as_str().unwrap_or("Trailer")),
                            thumb: m["thumbnail"].as_str().unwrap_or_default().to_string(),
                            hls,
                        },
                    ))
                })
                .collect()
        })
        .unwrap_or_default();
    // Highlighted trailers first, keep Steam's order otherwise
    trailers.sort_by_key(|(highlight, _)| !*highlight);
    let trailers: Vec<Trailer> = trailers.into_iter().map(|(_, t)| t).collect();

    let screenshots = data["screenshots"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|s| {
                    Some(Screenshot {
                        thumb: s["path_thumbnail"].as_str()?.to_string(),
                        full: s["path_full"].as_str()?.to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let req = &data["pc_requirements"];
    let meta = GameMeta {
        launchbox_id: None,
        steam_app_id: app_id,
        name: data["name"].as_str().map(strip_marks),
        description: data["short_description"].as_str().map(decode_entities),
        developers: strings(&data["developers"]),
        publishers: strings(&data["publishers"]),
        release_date: data["release_date"]["date"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(String::from),
        genres,
        features,
        metacritic: data["metacritic"]["score"].as_u64().map(|x| x as u32),
        website: data["website"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(String::from),
        preview_video: trailers.first().map(|t| t.hls.clone()),
    };
    let details = GameDetails {
        about_html: data["about_the_game"]
            .as_str()
            .or(data["detailed_description"].as_str())
            .map(String::from),
        requirements_min: req["minimum"].as_str().map(String::from),
        requirements_rec: req["recommended"].as_str().map(String::from),
        screenshots,
        trailers,
    };
    (meta, details)
}

// ---------- SteamGridDB (optional, needs an API key) ----------

async fn sgdb_get(http: &reqwest::Client, key: &str, path: &str) -> Option<Value> {
    let url = format!("https://www.steamgriddb.com/api/v2/{path}");
    let res = http.get(url).bearer_auth(key).send().await.ok()?;
    if !res.status().is_success() {
        return None;
    }
    let v: Value = res.json().await.ok()?;
    if v["success"].as_bool() == Some(true) {
        Some(v["data"].clone())
    } else {
        None
    }
}

/// Artwork from SteamGridDB, looked up by Steam app id or by name.
async fn sgdb_art(http: &reqwest::Client, key: &str, app_id: Option<u32>, title: &str) -> ArtUrls {
    let mut out = ArtUrls::default();
    let game_ref = match app_id {
        Some(id) => format!("steam/{id}"),
        None => {
            let Some(found) = sgdb_get(
                http,
                key,
                &format!("search/autocomplete/{}", urlencoding::encode(title)),
            )
            .await
            else {
                return out;
            };
            let Some(id) = found[0]["id"].as_u64() else {
                return out;
            };
            format!("game/{id}")
        }
    };
    let first = |v: Option<Value>| v.and_then(|d| d[0]["url"].as_str().map(String::from));
    out.cover = first(
        sgdb_get(
            http,
            key,
            &format!("grids/{game_ref}?dimensions=600x900&types=static"),
        )
        .await,
    );
    out.hero = first(sgdb_get(http, key, &format!("heroes/{game_ref}?types=static")).await);
    out.logo = first(sgdb_get(http, key, &format!("logos/{game_ref}?types=static")).await);
    out
}

// ---------- downloads & colour ----------

/// Download an image. Returns false (and writes nothing) if it isn't there.
pub async fn download_image(http: &reqwest::Client, url: &str, dest: &Path) -> bool {
    let Ok(res) = http.get(url).send().await else {
        return false;
    };
    if !res.status().is_success() {
        return false;
    }
    let is_image = res
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|ct| ct.starts_with("image/"))
        .unwrap_or(true);
    if !is_image {
        return false;
    }
    let Ok(bytes) = res.bytes().await else {
        return false;
    };
    if bytes.len() < 512 {
        return false;
    }
    crate::state::write_atomic(dest, &bytes).is_ok()
}

fn ext_of(url: &str) -> &'static str {
    let path = url.split('?').next().unwrap_or(url).to_lowercase();
    if path.ends_with(".png") {
        "png"
    } else if path.ends_with(".webp") {
        "webp"
    } else {
        "jpg"
    }
}

/// Main colour of an image, picked from its most common saturated hue.
pub fn accent_from_image(path: &Path) -> Option<String> {
    let img = image::ImageReader::open(path)
        .ok()?
        .with_guessed_format()
        .ok()?
        .decode()
        .ok()?;
    let img = img.thumbnail(48, 72).to_rgb8();
    let mut buckets = [(0f64, 0f64, 0f64, 0f64); 24];
    let (mut ar, mut ag, mut ab, mut n) = (0f64, 0f64, 0f64, 0f64);
    for px in img.pixels() {
        let (r, g, b) = (
            px[0] as f64 / 255.0,
            px[1] as f64 / 255.0,
            px[2] as f64 / 255.0,
        );
        ar += r;
        ag += g;
        ab += b;
        n += 1.0;
        let max = r.max(g).max(b);
        let min = r.min(g).min(b);
        let delta = max - min;
        let sat = if max > 0.0 { delta / max } else { 0.0 };
        if sat < 0.2 || max < 0.15 {
            continue;
        }
        let hue = if delta == 0.0 {
            0.0
        } else if max == r {
            60.0 * (((g - b) / delta).rem_euclid(6.0))
        } else if max == g {
            60.0 * ((b - r) / delta + 2.0)
        } else {
            60.0 * ((r - g) / delta + 4.0)
        };
        let i = ((hue / 15.0) as usize).min(23);
        let w = sat * sat * max;
        buckets[i].0 += w;
        buckets[i].1 += r * w;
        buckets[i].2 += g * w;
        buckets[i].3 += b * w;
    }
    // Score each hue together with its neighbours, so a colour spread over two buckets still wins
    let window = |i: usize| {
        let mut sum = (0f64, 0f64, 0f64, 0f64);
        for j in [(i + 23) % 24, i, (i + 1) % 24] {
            sum.0 += buckets[j].0;
            sum.1 += buckets[j].1;
            sum.2 += buckets[j].2;
            sum.3 += buckets[j].3;
        }
        sum
    };
    let best = (0..24).map(window).fold(
        (0f64, 0f64, 0f64, 0f64),
        |a, b| if b.0 > a.0 { b } else { a },
    );
    let (r, g, b) = if best.0 > n * 0.0015 && best.0 > 0.0 {
        (best.1 / best.0, best.2 / best.0, best.3 / best.0)
    } else if n > 0.0 {
        (ar / n, ag / n, ab / n)
    } else {
        return None;
    };
    Some(format!(
        "#{:02x}{:02x}{:02x}",
        (r * 255.0) as u8,
        (g * 255.0) as u8,
        (b * 255.0) as u8
    ))
}

// ---------- the fetch itself ----------

/// Fetch metadata and artwork for one game.
/// `force_app_id` matches the game to that Steam app (from the "Fix match" picker).
pub async fn fetch(app: &AppHandle, id: &str, force_app_id: Option<u32>) -> Result<(), String> {
    let state = app.state::<AppState>();
    let http = state.http.clone();
    let (title, folder_name, current_app_id, current_lb, status, sgdb_key) = {
        let lib = state.lib.lock().unwrap();
        let g = lib
            .games
            .iter()
            .find(|g| g.id == id)
            .ok_or("game not found")?;
        (
            g.title.clone(),
            g.folder_name.clone(),
            g.meta.steam_app_id,
            g.meta.launchbox_id,
            g.meta_status,
            lib.settings
                .steamgriddb_key
                .clone()
                .filter(|k| !k.trim().is_empty()),
        )
    };
    if status == MetaStatus::Unlinked && force_app_id.is_none() {
        return Ok(());
    }
    // Matched on LaunchBox before: refresh from there
    if let (None, None, Some(lb)) = (force_app_id, current_app_id, current_lb) {
        if let Some(rec) = crate::launchbox::by_id(app, lb).await {
            return apply_launchbox(app, id, rec, &http, sgdb_key.as_deref()).await;
        }
    }

    // 1. Work out which Steam app this is
    let mut data: Option<Value> = None;
    let candidates: Vec<u32> = match force_app_id.or(current_app_id) {
        Some(id) => vec![id],
        None => {
            let mut c = find_candidates(&http, &title).await?;
            if c.is_empty() {
                let from_folder = crate::scanner::clean_title(&folder_name);
                if from_folder != title {
                    c = find_candidates(&http, &from_folder).await?;
                }
            }
            c
        }
    };
    for app_id in candidates {
        if let Some(d) = steam_app(&http, app_id).await? {
            let kind = d["type"].as_str().unwrap_or("game");
            if kind == "game" || force_app_id.is_some() {
                data = Some(d);
                break;
            }
        }
    }

    // A loose Steam match (say "League of Legends" -> a spin-off) gets checked against LaunchBox.
    // An exact LaunchBox match either says which Steam app it really is, or that it isn't on Steam.
    if force_app_id.is_none() && current_app_id.is_none() {
        if let Some(d) = &data {
            let name = d["name"].as_str().unwrap_or_default().to_string();
            let chosen = d["steam_appid"].as_u64().map(|v| v as u32);
            let from_folder = crate::scanner::clean_title(&folder_name);
            if name_score(&title, &name).max(name_score(&from_folder, &name)) < 0.9 {
                if let Some(rec) = crate::launchbox::find_exact(app, &title, &folder_name).await {
                    match rec.steam {
                        None => return apply_launchbox(app, id, rec, &http, sgdb_key.as_deref()).await,
                        Some(sid) if Some(sid) != chosen => {
                            if let Some(better) = steam_app(&http, sid).await? {
                                data = Some(better);
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    let media = state.media_dir(id);
    let _ = std::fs::create_dir_all(&media);

    let Some(data) = data else {
        // Not on Steam: try the LaunchBox Games Database
        if force_app_id.is_none() {
            if let Some(rec) = crate::launchbox::find(app, &title, &folder_name).await {
                return apply_launchbox(app, id, rec, &http, sgdb_key.as_deref()).await;
            }
        }
        // Nothing anywhere: SteamGridDB can still provide artwork
        let mut downloaded = Vec::new();
        if let Some(key) = &sgdb_key {
            let urls = sgdb_art(&http, key, None, &title).await;
            downloaded = download_art(app, id, &http, &media, urls).await;
        }
        apply_art(app, id, downloaded);
        let mut lib = state.lib.lock().unwrap();
        if let Some(g) = lib.games.iter_mut().find(|g| g.id == id) {
            g.meta_status = MetaStatus::NotFound;
        }
        drop(lib);
        changed(app);
        return Ok(());
    };

    // 2. Parse Steam data
    let (meta, details) = parse_steam(&data);
    let app_id = meta.steam_app_id;

    // 3. Artwork: Steam first, SteamGridDB for anything Steam lacks
    let urls = match app_id {
        Some(a) => steam_art(&http, a).await,
        None => ArtUrls::default(),
    };
    fetch_art(app, id, &http, &media, urls, sgdb_key.as_deref(), app_id, &title).await;

    // 4. Save, keeping anything the user edited by hand
    save_match(app, id, meta, &details);
    Ok(())
}

/// Download artwork, filling gaps from SteamGridDB when a key is set.
#[allow(clippy::too_many_arguments)]
async fn fetch_art(
    app: &AppHandle,
    id: &str,
    http: &reqwest::Client,
    media: &Path,
    urls: ArtUrls,
    sgdb_key: Option<&str>,
    app_id: Option<u32>,
    title: &str,
) {
    let mut downloaded = download_art(app, id, http, media, urls).await;
    let have = |k: &str, d: &Vec<(String, PathBuf)>| d.iter().any(|(kind, _)| kind == k);
    if let Some(key) = sgdb_key {
        if !have("cover", &downloaded) || !have("hero", &downloaded) || !have("logo", &downloaded) {
            let mut extra = sgdb_art(http, key, app_id, title).await;
            if have("cover", &downloaded) {
                extra.cover = None;
            }
            if have("hero", &downloaded) {
                extra.hero = None;
            }
            if have("logo", &downloaded) {
                extra.logo = None;
            }
            downloaded.extend(download_art(app, id, http, media, extra).await);
        }
    }
    apply_art(app, id, downloaded);
}

/// Store matched metadata, keeping anything the user edited by hand.
fn save_match(app: &AppHandle, id: &str, meta: GameMeta, details: &GameDetails) {
    let state = app.state::<AppState>();
    state.save_details(id, details);
    {
        let mut lib = state.lib.lock().unwrap();
        if let Some(g) = lib.games.iter_mut().find(|g| g.id == id) {
            let old = std::mem::take(&mut g.meta);
            let mut m = meta;
            if g.is_locked("description") {
                m.description = old.description;
            }
            if g.is_locked("developers") {
                m.developers = old.developers;
            }
            if g.is_locked("publishers") {
                m.publishers = old.publishers;
            }
            if g.is_locked("releaseDate") {
                m.release_date = old.release_date;
            }
            if g.is_locked("genres") {
                m.genres = old.genres;
            }
            if !g.is_locked("title") {
                if let Some(name) = &m.name {
                    g.title = name.clone();
                }
            }
            g.meta = m;
            g.meta_status = MetaStatus::Matched;
        }
    }
    changed(app);
}

/// Match a game to a specific LaunchBox entry (from "Find match").
pub async fn fetch_launchbox(app: &AppHandle, id: &str, lb_id: u32) -> Result<(), String> {
    let state = app.state::<AppState>();
    let http = state.http.clone();
    let key = state
        .lib
        .lock()
        .unwrap()
        .settings
        .steamgriddb_key
        .clone()
        .filter(|k| !k.trim().is_empty());
    let rec = crate::launchbox::by_id(app, lb_id)
        .await
        .ok_or("Couldn't load that game from the LaunchBox database.")?;
    apply_launchbox(app, id, rec, &http, key.as_deref()).await
}

async fn apply_launchbox(
    app: &AppHandle,
    id: &str,
    rec: crate::launchbox::LbGame,
    http: &reqwest::Client,
    sgdb_key: Option<&str>,
) -> Result<(), String> {
    use crate::launchbox::{about_html, image_url, release_text, short_description, youtube_id};
    let split = |s: &Option<String>| -> Vec<String> {
        s.as_deref()
            .map(|v| v.split(';').map(|p| p.trim().to_string()).filter(|p| !p.is_empty()).collect())
            .unwrap_or_default()
    };
    let mut features = Vec::new();
    match rec.max_players {
        Some(1) => features.push("Single-player".to_string()),
        Some(n) if n > 1 => features.push("Multi-player".to_string()),
        _ => {}
    }
    if rec.coop {
        features.push("Co-op".to_string());
    }
    let meta = GameMeta {
        launchbox_id: Some(rec.id),
        name: Some(rec.name.clone()),
        description: rec.overview.as_deref().map(short_description),
        developers: split(&rec.developer),
        publishers: split(&rec.publisher),
        release_date: rec.release.as_deref().map(release_text),
        genres: rec.genres.clone(),
        features,
        website: rec.wiki.clone(),
        ..Default::default()
    };
    let shot_urls: Vec<String> = rec.shots.iter().map(|f| format!("{}{f}", crate::launchbox::IMAGE_BASE)).collect();
    let details = GameDetails {
        about_html: rec.overview.as_deref().map(about_html),
        screenshots: shot_urls
            .iter()
            .map(|u| Screenshot { thumb: u.clone(), full: u.clone() })
            .collect(),
        trailers: rec
            .video
            .as_deref()
            .and_then(youtube_id)
            .map(|v| Trailer {
                name: "Watch the trailer on YouTube".into(),
                thumb: format!("https://i.ytimg.com/vi/{v}/hqdefault.jpg"),
                hls: format!("youtube:{v}"),
            })
            .into_iter()
            .collect(),
        ..Default::default()
    };
    let urls = ArtUrls {
        cover: image_url(&rec.cover),
        hero: image_url(&rec.hero),
        logo: image_url(&rec.logo),
        header: shot_urls.first().cloned().or(image_url(&rec.hero)),
    };
    let media = app.state::<AppState>().media_dir(id);
    let _ = std::fs::create_dir_all(&media);
    fetch_art(app, id, http, &media, urls, sgdb_key, None, &rec.name).await;
    save_match(app, id, meta, &details);
    Ok(())
}

/// Download the given artwork, skipping kinds the user replaced by hand.
async fn download_art(
    app: &AppHandle,
    id: &str,
    http: &reqwest::Client,
    media: &Path,
    urls: ArtUrls,
) -> Vec<(String, PathBuf)> {
    let locked: Vec<String> = {
        let state = app.state::<AppState>();
        let lib = state.lib.lock().unwrap();
        lib.games
            .iter()
            .find(|g| g.id == id)
            .map(|g| g.locked.clone())
            .unwrap_or_default()
    };
    let mut out = Vec::new();
    for (kind, url) in [
        ("cover", urls.cover),
        ("hero", urls.hero),
        ("logo", urls.logo),
        ("header", urls.header),
    ] {
        let Some(url) = url else { continue };
        if locked.iter().any(|l| l == kind) {
            continue;
        }
        let dest = media.join(format!(
            "{kind}-{}.{}",
            crate::models::now_ms(),
            ext_of(&url)
        ));
        if download_image(http, &url, &dest).await {
            out.push((kind.to_string(), dest));
        }
    }
    out
}

/// Point the game at newly downloaded artwork and remove the files it replaces.
pub fn apply_art(app: &AppHandle, id: &str, downloaded: Vec<(String, PathBuf)>) {
    if downloaded.is_empty() {
        return;
    }
    let state = app.state::<AppState>();
    let mut old_files = Vec::new();
    let mut accent_source: Option<PathBuf> = None;
    {
        let mut lib = state.lib.lock().unwrap();
        let Some(g) = lib.games.iter_mut().find(|g| g.id == id) else {
            return;
        };
        for (kind, path) in downloaded {
            let p = path.to_string_lossy().to_string();
            let slot = match kind.as_str() {
                "cover" => &mut g.art.cover,
                "hero" => &mut g.art.hero,
                "logo" => &mut g.art.logo,
                _ => &mut g.art.header,
            };
            if let Some(old) = slot.replace(p) {
                old_files.push(old);
            }
            if kind == "cover" {
                accent_source = Some(path);
            }
        }
        if accent_source.is_none() && g.accent.is_none() {
            accent_source = g
                .art
                .cover
                .clone()
                .or(g.art.header.clone())
                .map(PathBuf::from);
        }
        // A colour picked by the user wins over the cover's
        if g.is_locked("accent") {
            accent_source = None;
        }
    }
    for f in old_files {
        let _ = std::fs::remove_file(f);
    }
    if let Some(src) = accent_source {
        if let Some(accent) = accent_from_image(&src) {
            let mut lib = state.lib.lock().unwrap();
            if let Some(g) = lib.games.iter_mut().find(|g| g.id == id) {
                g.accent = Some(accent);
            }
        }
    }
    changed(app);
}

/// Re-download one kind of artwork after the user reset a custom image.
pub async fn refetch_art(app: &AppHandle, id: &str, kind: &str) -> Result<(), String> {
    let state = app.state::<AppState>();
    let http = state.http.clone();
    let (app_id, title, key) = {
        let lib = state.lib.lock().unwrap();
        let g = lib
            .games
            .iter()
            .find(|g| g.id == id)
            .ok_or("game not found")?;
        (
            g.meta.steam_app_id,
            g.title.clone(),
            lib.settings
                .steamgriddb_key
                .clone()
                .filter(|k| !k.trim().is_empty()),
        )
    };
    let mut urls = match app_id {
        Some(a) => steam_art(&http, a).await,
        None => ArtUrls::default(),
    };
    let keep = |k: &str| k == kind;
    if !keep("cover") {
        urls.cover = None;
    }
    if !keep("hero") {
        urls.hero = None;
    }
    if !keep("logo") {
        urls.logo = None;
    }
    if !keep("header") {
        urls.header = None;
    }
    let media = state.media_dir(id);
    let mut downloaded = download_art(app, id, &http, &media, urls).await;
    if downloaded.is_empty() {
        if let Some(key) = key {
            let mut extra = sgdb_art(&http, &key, app_id, &title).await;
            if !keep("cover") {
                extra.cover = None;
            }
            if !keep("hero") {
                extra.hero = None;
            }
            if !keep("logo") {
                extra.logo = None;
            }
            downloaded = download_art(app, id, &http, &media, extra).await;
        }
    }
    if downloaded.is_empty() {
        // Nothing available: clear the custom image
        let old = {
            let mut lib = state.lib.lock().unwrap();
            let g = lib
                .games
                .iter_mut()
                .find(|g| g.id == id)
                .ok_or("game not found")?;
            match kind {
                "cover" => g.art.cover.take(),
                "hero" => g.art.hero.take(),
                "logo" => g.art.logo.take(),
                _ => g.art.header.take(),
            }
        };
        if let Some(old) = old {
            let _ = std::fs::remove_file(old);
        }
        changed(app);
    } else {
        apply_art(app, id, downloaded);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_names_loosely() {
        let right = name_score("The Last of Us - Part I", "The Last of Us™ Part I");
        assert!(right >= 0.95, "{right}");
        assert!(
            name_score(
                "The Last of Us - Part I",
                "The Last of Us™ Part II Remastered"
            ) < 0.6
        );
        assert!(
            name_score(
                "The Last of Us - Part I",
                "The Last of Us™ Part I - Upgrade to Digital Deluxe Edition"
            ) < 0.6
        );
        assert!(name_score("Last of Us Part 1", "The Last of Us™ Part I") >= 0.95);
        assert!(name_score("Spiderman Remastered", "Marvel’s Spider-Man Remastered") >= 0.6);
        assert!(name_score("Witcher 3", "The Witcher 3: Wild Hunt") >= 0.6);
        assert!(
            name_score(
                "Witcher 3",
                "The Witcher 3: Wild Hunt — Remastered Soundtrack"
            ) < name_score("Witcher 3", "The Witcher 3: Wild Hunt")
        );
        assert!(name_score("Halflife 2", "Half-Life 2") >= 0.95);
        assert!(name_score("Hellblade 2", "Hellblade II: Senua’s Saga") >= 0.6);
        assert!(name_score("Cities Skylines 2", "Cities: Skylines") < 0.6);
        assert!(name_score("Ghostrunner", "Ghostrunner") >= 0.95);
        assert!(
            name_score(
                "Sekiro Shadows Die Twice",
                "Sekiro™: Shadows Die Twice - GOTY Edition"
            ) >= 0.6
        );
        assert!(
            name_score("Witcher 3", "The Witcher 3 REDkit")
                < name_score("Witcher 3", "The Witcher 3: Wild Hunt — Remastered")
        );
        assert!(name_score("My Homebrew Game", "Homebrew32") <= 0.5);
        assert!(name_score("My Homebrew Game", "Home Brewed") <= 0.5);
        assert!(name_score("Spiderman Remastered", "Marvel’s Spider-Man Remastered") >= 0.65);
        assert!(name_score("Hellblade 2", "Hellblade II: Senua’s Saga") >= 0.65);
    }

    /// Live check against Steam: cargo test live_matching -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_matching() {
        let http = reqwest::Client::builder()
            .user_agent("GamesLauncher/0.1")
            .build()
            .unwrap();
        for title in [
            "The Last of Us - Part I",
            "Last of Us Part 1",
            "Spiderman Remastered",
            "Hellblade 2",
            "Cities Skylines II",
            "Witcher 3",
            "Red Dead Redemption 2",
            "Tom Clancys Rainbow Six Siege",
            "Hogwarts Legacy Deluxe Edition",
            "Elden Ring - Nightreign",
            "DOOM Eternal",
            "Baldurs Gate 3",
            "Resident Evil 4 Remake",
            "My Homebrew Game",
        ] {
            let hits = tauri::async_runtime::block_on(smart_search(&http, title)).unwrap();
            let top: Vec<String> = hits
                .iter()
                .take(2)
                .map(|(s, h)| format!("{} ({s:.2})", h.name))
                .collect();
            println!("{title:32} -> {}", top.join("  |  "));
        }
    }

    #[test]
    fn swaps_numerals() {
        assert_eq!(
            swap_numerals("The Last of Us Part 1"),
            "The Last of Us Part I"
        );
        assert_eq!(swap_numerals("Hellblade II"), "Hellblade 2");
    }

    #[test]
    fn parses_suggestions() {
        let html = r#"<a class="match match_app" data-ds-appid="1888930" href="x"><div class="match_name ">The Last of Us&trade; Part I &amp; More</div><div class="match_img"><img src="https://img/a.jpg?t=1"></div></a>"#;
        let hits = parse_suggest(html);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].app_id, 1888930);
        assert_eq!(hits[0].image, "https://img/a.jpg?t=1");
        assert!(hits[0].name.ends_with("Part I & More"));
    }
    /// Prints the accent picked for every cached cover. Run with:
    /// ACCENT_DIR=<app data>/media cargo test accent_report -- --ignored --nocapture
    #[test]
    #[ignore]
    fn accent_report() {
        let Ok(dir) = std::env::var("ACCENT_DIR") else {
            return;
        };
        for entry in walkdir::WalkDir::new(dir)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("cover") {
                println!(
                    "{} -> {:?}",
                    entry.path().display(),
                    super::accent_from_image(entry.path())
                );
            }
        }
    }
}
