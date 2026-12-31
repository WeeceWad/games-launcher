export type GameStatus = "playing" | "backlog" | "completed" | "dropped";

export type MetaStatus = "pending" | "matched" | "notFound" | "error" | "unlinked";

export interface GameMeta {
  steamAppId?: number | null;
  launchboxId?: number | null;
  name?: string | null;
  description?: string | null;
  developers: string[];
  publishers: string[];
  releaseDate?: string | null;
  genres: string[];
  features: string[];
  metacritic?: number | null;
  website?: string | null;
  previewVideo?: string | null;
}

export interface Art {
  cover?: string | null;
  hero?: string | null;
  logo?: string | null;
  header?: string | null;
}

export interface Game {
  id: string;
  folder: string;
  root: string;
  folderName: string;
  title: string;
  exe?: string | null;
  addedAt: number;
  lastPlayed?: number | null;
  playtimeSecs: number;
  installSize?: number | null;
  favorite: boolean;
  hidden: boolean;
  missing: boolean;
  manual: boolean;
  status?: GameStatus | null;
  rating?: number | null;
  collections: string[];
  notes: string;
  metaStatus: MetaStatus;
  meta: GameMeta;
  art: Art;
  accent?: string | null;
  locked: string[];
}

export interface Collection {
  id: string;
  name: string;
}

export interface Settings {
  minimizeOnLaunch: boolean;
  closeToTray: boolean;
  steamgriddbKey?: string | null;
  torboxKey?: string | null;
  torboxFolder?: string | null;
  torboxAuto: boolean;
  torboxFilter: TorboxFilter;
  launchbox: boolean;
}

export interface TorboxFilter {
  gamesOnly: boolean;
  hideMedia: boolean;
  keywords: string[];
  minSizeGb: number;
}

export interface TorboxDownloaded {
  key: string;
  name: string;
  folder: string;
  at: number;
}

/** An item in the user's TorBox account. */
export interface TbItem {
  key: string;
  kind: "torrent" | "usenet" | "web";
  name: string;
  size: number;
  progress: number;
  state: string;
  ready: boolean;
  speed: number;
  eta: number;
  files: number;
  createdAt: string;
  /** What the files look like. */
  category: "game" | "video" | "audio" | "archive" | "other";
}

export interface TbAccount {
  subscribed: boolean;
  premiumUntil?: string | null;
}

/** A download from TorBox to this PC. */
export interface TbJob {
  key: string;
  name: string;
  folder: string;
  done: number;
  total: number;
  speed: number;
  status: "starting" | "downloading" | "finishing" | "done" | "error" | "cancelled";
  error?: string | null;
  /** Why it's waiting to try again, while the connection is down. */
  note?: string | null;
  gameId?: string | null;
}

export interface Library {
  version: number;
  folders: string[];
  games: Game[];
  collections: Collection[];
  settings: Settings;
  torbox: { seen: string[]; downloaded: TorboxDownloaded[] };
}

export interface Status {
  scanning: boolean;
  metaPending: number;
  running: Record<string, number>;
}

export interface Screenshot {
  thumb: string;
  full: string;
}

export interface Trailer {
  name: string;
  thumb: string;
  hls: string;
}

export interface GameDetails {
  aboutHtml?: string | null;
  requirementsMin?: string | null;
  requirementsRec?: string | null;
  screenshots: Screenshot[];
  trailers: Trailer[];
}

export interface ExeCandidate {
  path: string;
  relative: string;
  size: number;
  score: number;
  blocked: boolean;
}

export interface ManualSuggestion {
  folder: string;
  title: string;
}

export interface LbHit {
  id: number;
  name: string;
  platform: string;
  year?: string | null;
  image?: string | null;
}

export interface SearchHit {
  appId: number;
  name: string;
  image: string;
}

export interface GamePatch {
  title?: string;
  exe?: string;
  favorite?: boolean;
  hidden?: boolean;
  notes?: string;
  collections?: string[];
  description?: string;
  developers?: string[];
  publishers?: string[];
  releaseDate?: string;
  genres?: string[];
  playtimeSecs?: number;
  /** "#rrggbb", or "" to use the cover's colour again. */
  accent?: string;
  /** Bytes, or -1 to measure the folder again. */
  installSize?: number;
  /** "" clears it. */
  status?: GameStatus | "";
  /** 1-5, 0 clears it. */
  rating?: number;
}

export type ArtKind = "cover" | "hero" | "logo";
