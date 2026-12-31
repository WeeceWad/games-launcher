// Sample data used only when the UI is opened in a normal browser (not the desktop app),
// so the design can be previewed without a game library. Never loaded inside the app.
import type { Backend } from "./api";
import type { Game, GameDetails, Library, Status } from "./types";
import sampleDetails from "./mock-details.json";

const CDN = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps";
const PREVIEW = sampleDetails.trailers[0]?.hls ?? null;

type Seed = [title: string, appId: number | null, accent: string, genres: string[], features: string[], playMins: number, daysAgo: number | null];

const seeds: Seed[] = [
  ["Sekiro: Shadows Die Twice - GOTY Edition", 814380, "#b3402f", ["Action", "Adventure"], ["Single-player", "Full controller support"], 1420, 0.1],
  ["Cities: Skylines II", 949230, "#3d8fd6", ["Simulation", "Strategy"], ["Single-player", "Full controller support"], 1260, 2],
  ["Raft", 648800, "#2fa7b8", ["Adventure", "Indie", "Simulation"], ["Single-player", "Online Co-op", "Multi-player"], 0, null],
  ["Overcooked! 2", 728880, "#f0b429", ["Action", "Casual", "Indie"], ["Single-player", "Shared/Split Screen Co-op", "Online Co-op", "Multi-player", "Full controller support"], 340, 6],
  ["RimWorld", 294100, "#8a8f98", ["Indie", "Simulation", "Strategy"], ["Single-player"], 0, null],
  ["GTFO", 493520, "#c23b3b", ["Action", "Indie"], ["Online Co-op", "Multi-player"], 75, 12],
  ["Beat Saber", 620980, "#e5306b", ["Indie"], ["Single-player", "VR Only"], 0, null],
  ["Black Myth: Wukong", 2358720, "#c9a227", ["Action", "Adventure", "RPG"], ["Single-player", "Full controller support"], 11, 30],
  ["Red Dead Redemption 2", 1174180, "#c0392b", ["Action", "Adventure"], ["Single-player", "Online PvP", "Online Co-op", "Full controller support"], 0, null],
  ["Tropico 6", 492720, "#3fb0a3", ["Simulation", "Strategy"], ["Single-player", "Online PvP", "Online Co-op"], 23, 45],
  ["Pummel Party", 880940, "#5b8def", ["Action", "Casual", "Indie"], ["Online PvP", "Shared/Split Screen PvP", "Full controller support"], 180, 20],
  ["Totally Accurate Battle Simulator", 508440, "#d9a441", ["Action", "Indie", "Simulation"], ["Single-player", "Online PvP"], 0, null],
  ["Tricky Towers", 437920, "#9b59b6", ["Casual", "Indie"], ["Single-player", "Online PvP", "Shared/Split Screen PvP"], 0, null],
  ["Gang Beasts", 285900, "#e84393", ["Action", "Casual", "Indie"], ["Online PvP", "Shared/Split Screen PvP", "Full controller support"], 0, null],
  ["Poly Bridge 3", 1850160, "#3b82f6", ["Casual", "Indie", "Simulation"], ["Single-player"], 260, 9],
  ["Mafia: The Old Country", 1941540, "#b5651d", ["Action", "Adventure"], ["Single-player", "Full controller support"], 70, 3],
  ["My Homebrew Game", null, "#6b7280", [], [], 0, null],
];

function makeGame([title, appId, accent, genres, features, playMins, daysAgo]: Seed, i: number): Game {
  const art = appId
    ? {
        cover: `${CDN}/${appId}/library_600x900_2x.jpg`,
        hero: `${CDN}/${appId}/library_hero.jpg`,
        logo: `${CDN}/${appId}/logo.png`,
        header: `${CDN}/${appId}/header.jpg`,
      }
    : {};
  const folderName = title.replace(/[:!]/g, "");
  return {
    id: `g${i}`,
    folder: `D:\\Games\\${folderName}`,
    root: "D:\\Games",
    folderName,
    title,
    exe: `D:\\Games\\${folderName}\\${folderName.replace(/\s/g, "")}.exe`,
    addedAt: Date.now() - i * 86_400_000,
    lastPlayed: daysAgo == null ? null : Date.now() - daysAgo * 86_400_000,
    playtimeSecs: playMins * 60,
    installSize: (5 + ((i * 7919) % 120)) * 1024 ** 3,
    favorite: i === 0 || i === 3,
    hidden: false,
    missing: false,
    manual: false,
    status: (["playing", "completed", null, "backlog", null, null] as const)[i % 6],
    rating: i % 4 === 0 ? 5 - (i % 3) : null,
    collections: i % 3 === 0 ? ["c1"] : [],
    notes: i === 0 ? "Finished Ashina Castle. Try the Shura ending next." : "",
    metaStatus: appId ? "matched" : "notFound",
    meta: {
      steamAppId: appId,
      name: title,
      description: appId
        ? "Carve your own clever path to vengeance in an all-new adventure. Explore late 1500s Sengoku Japan, a brutal period of constant life and death conflict."
        : null,
      developers: appId ? ["Sample Studio"] : [],
      publishers: appId ? ["Sample Publisher"] : [],
      releaseDate: appId ? `Mar ${1 + (i % 27)}, ${2015 + (i % 10)}` : null,
      genres,
      features,
      metacritic: i % 4 === 0 ? 88 : null,
      website: null,
      previewVideo: appId ? PREVIEW : null,
    },
    art,
    accent,
    locked: [],
  };
}

const library: Library = {
  version: 1,
  folders: ["D:\\Games", "E:\\Classics"],
  games: seeds.map(makeGame),
  collections: [
    { id: "c1", name: "Co-op night" },
    { id: "c2", name: "Backlog" },
  ],
  settings: { minimizeOnLaunch: true, closeToTray: true, steamgriddbKey: null, torboxKey: "sample-key", torboxFolder: null, torboxAuto: false, torboxFilter: { gamesOnly: true, hideMedia: true, keywords: ["1080p", "720p", "x264", "season"], minSizeGb: 1 }, launchbox: true },
  torbox: { seen: [], downloaded: [] },
};

const status: Status = { scanning: false, metaPending: 0, running: {} };
const listeners = new Map<string, Set<(p: unknown) => void>>();

function emit(event: string, payload: unknown) {
  listeners.get(event)?.forEach((cb) => cb(structuredClone(payload)));
}

function game(id: unknown): Game {
  const g = library.games.find((x) => x.id === id);
  if (!g) throw "Game not found.";
  return g;
}

export const mockBackend: Backend = {
  async on<T>(event: string, cb: (payload: T) => void) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    const set = listeners.get(event)!;
    // A fresh wrapper per subscription, so unsubscribing one never removes another
    const fn = (p: unknown) => (cb as (p: unknown) => void)(p);
    set.add(fn);
    return () => set.delete(fn);
  },
  async call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
    let result: unknown = undefined;
    switch (cmd) {
      case "get_library":
        result = structuredClone(library);
        break;
      case "get_status":
        result = structuredClone(status);
        break;
      case "get_details": {
        const g = game(args.id);
        result = g.meta.steamAppId ? (sampleDetails as GameDetails) : null;
        break;
      }
      case "update_game": {
        const g = game(args.id);
        const p = args.patch as Record<string, unknown>;
        if (typeof p.title === "string") g.title = p.title;
        if (typeof p.exe === "string") g.exe = p.exe;
        if (typeof p.favorite === "boolean") g.favorite = p.favorite;
        if (typeof p.hidden === "boolean") g.hidden = p.hidden;
        if (typeof p.notes === "string") g.notes = p.notes;
        if (Array.isArray(p.collections)) g.collections = p.collections as string[];
        if (typeof p.description === "string") g.meta.description = p.description;
        if (Array.isArray(p.developers)) g.meta.developers = p.developers as string[];
        if (Array.isArray(p.publishers)) g.meta.publishers = p.publishers as string[];
        if (typeof p.releaseDate === "string") g.meta.releaseDate = p.releaseDate;
        if (Array.isArray(p.genres)) g.meta.genres = p.genres as string[];
        if (typeof p.playtimeSecs === "number") g.playtimeSecs = p.playtimeSecs;
        if (typeof p.status === "string") g.status = (p.status || null) as Game["status"];
        if (typeof p.rating === "number") g.rating = p.rating || null;
        if (typeof p.accent === "string") {
          g.accent = p.accent || "#6b7280";
          g.locked = p.accent ? [...new Set([...g.locked, "accent"])] : g.locked.filter((l) => l !== "accent");
        }
        if (typeof p.installSize === "number" && p.installSize >= 0) {
          g.installSize = p.installSize;
          g.locked = [...new Set([...g.locked, "size"])];
        }
        break;
      }
      case "launch": {
        const id = args.id as string;
        status.running[id] = Date.now();
        game(id).lastPlayed = Date.now();
        emit("status", status);
        setTimeout(() => {
          delete status.running[id];
          game(id).playtimeSecs += 15;
          emit("status", status);
          emit("library", library);
        }, 15000);
        break;
      }
      case "suggest_manual": {
        const exe = String(args.exe);
        const parts = exe.split("\\");
        result = { folder: parts.slice(0, -1).join("\\"), title: parts[parts.length - 2] ?? parts[parts.length - 1].replace(/\.exe$/i, "") };
        break;
      }
      case "add_game": {
        const exe = String(args.exe);
        const g = makeGame([String(args.title) || "New game", null, "#6b7280", [], [], 0, null], library.games.length + 100);
        g.exe = exe;
        g.manual = true;
        g.folder = exe.split("\\").slice(0, -1).join("\\");
        library.games.push(g);
        result = g.id;
        break;
      }
      case "remove_game":
        library.games = library.games.filter((g) => g.id !== args.id);
        break;
      case "torbox_account":
        result = { subscribed: true, premiumUntil: "2027-03-01T00:00:00Z" };
        break;
      case "torbox_list":
        result = [
          { key: "torrent:3", kind: "torrent", name: "Indie Platformer Collection", size: 3.2 * 1024 ** 3, progress: 0.42, state: "downloading", ready: false, speed: 18_400_000, eta: 104, files: 12, createdAt: "2026-12-12T10:00:00Z", category: "game" },
          { key: "torrent:2", kind: "torrent", name: "Open Source Racer 2.1", size: 8.7 * 1024 ** 3, progress: 1, state: "cached", ready: true, speed: 0, eta: 0, files: 230, createdAt: "2026-12-11T10:00:00Z", category: "game" },
          { key: "web:1", kind: "web", name: "Free Game Demo", size: 950 * 1024 ** 2, progress: 1, state: "completed", ready: true, speed: 0, eta: 0, files: 1, createdAt: "2026-12-10T10:00:00Z", category: "game" },
          { key: "torrent:9", kind: "torrent", name: "Nature.Documentary.2024.1080p.WEB-DL", size: 6.1 * 1024 ** 3, progress: 1, state: "cached", ready: true, speed: 0, eta: 0, files: 2, createdAt: "2026-12-09T10:00:00Z", category: "video" },
          { key: "torrent:8", kind: "torrent", name: "Some Show S02E05", size: 1.4 * 1024 ** 3, progress: 1, state: "cached", ready: true, speed: 0, eta: 0, files: 1, createdAt: "2026-12-08T10:00:00Z", category: "video" },
          { key: "torrent:7", kind: "torrent", name: "Wallpapers pack", size: 120 * 1024 ** 2, progress: 1, state: "cached", ready: true, speed: 0, eta: 0, files: 40, createdAt: "2026-12-07T10:00:00Z", category: "other" },
        ];
        break;
      case "torbox_add":
        break;
      case "torbox_jobs":
        result = [];
        break;
      case "torbox_download": {
        const job = { key: String(args.item), name: args.item === "web:1" ? "Free Game Demo" : "Open Source Racer 2.1", folder: "D:\\Games\\Racer", done: 0, total: 2e9, speed: 0, status: "downloading", error: null as string | null, note: null as string | null, gameId: null };
        let ticks = 0;
        const tick = setInterval(() => {
          // Act out a dropped connection part-way through
          if (++ticks > 2 && ticks < 9) {
            Object.assign(job, { speed: 0, note: "This PC can't find TorBox's download server. The network, a VPN or antivirus may be blocking it. (No such host is known. (os error 11001))" });
            emit("torbox-jobs", [job]);
            return;
          }
          job.note = null;
          job.done = Math.min(job.total, job.done + 3e8);
          job.speed = 120_000_000;
          if (job.done >= job.total) {
            job.status = "done";
            job.speed = 0;
            clearInterval(tick);
          }
          emit("torbox-jobs", [job]);
        }, 600);
        break;
      }
      case "list_exes": {
        const g = game(args.id);
        result = [
          { path: g.exe, relative: g.exe?.split("\\").pop(), size: 98_000_000, score: 92, blocked: false },
          { path: `${g.folder}\\Launcher.exe`, relative: "Launcher.exe", size: 2_400_000, score: 40, blocked: false },
          { path: `${g.folder}\\unins000.exe`, relative: "unins000.exe", size: 3_100_000, score: 12, blocked: true },
          { path: `${g.folder}\\UnityCrashHandler64.exe`, relative: "UnityCrashHandler64.exe", size: 1_200_000, score: 5, blocked: true },
        ];
        break;
      }
      case "search_launchbox":
        result = [];
        break;
      case "search_steam":
        result = library.games
          .filter((g) => g.meta.steamAppId && g.title.toLowerCase().includes(String(args.query).toLowerCase().slice(0, 4)))
          .map((g) => ({ appId: g.meta.steamAppId, name: g.title, image: `${CDN}/${g.meta.steamAppId}/capsule_231x87.jpg` }));
        break;
      case "create_collection": {
        const c = { id: `c${Date.now()}`, name: String(args.name) };
        library.collections.push(c);
        result = c;
        break;
      }
      case "rename_collection": {
        const c = library.collections.find((x) => x.id === args.id);
        if (c) c.name = String(args.name);
        break;
      }
      case "delete_collection":
        library.collections = library.collections.filter((c) => c.id !== args.id);
        library.games.forEach((g) => (g.collections = g.collections.filter((c) => c !== args.id)));
        break;
      case "update_settings":
        library.settings = args.settings as Library["settings"];
        break;
      case "reset_playtime":
        game(args.id).playtimeSecs = 0;
        break;
      case "add_folder":
        library.folders.push(String(args.path));
        break;
      case "remove_folder":
        library.folders = library.folders.filter((f) => f !== args.path);
        break;
      case "scan":
        status.scanning = true;
        emit("status", status);
        setTimeout(() => {
          status.scanning = false;
          emit("status", status);
        }, 1500);
        break;
      default:
        break;
    }
    setTimeout(() => emit("library", library), 30);
    return result as T;
  },
};
