import type { TbItem, TorboxFilter } from "./types";

const EPISODE = /\bs\d{1,2}\s?e\d{1,3}\b|\bseason\s?\d+\b/i;

function escape(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when the keyword appears as its own word ("720p" in "Show.720p.WEB", not in "x7200p"). */
export function hasWord(name: string, word: string): boolean {
  const w = word.trim().toLowerCase();
  if (!w) return false;
  return new RegExp(`(^|[^a-z0-9])${escape(w)}([^a-z0-9]|$)`, "i").test(name);
}

/** Why an item is hidden by the games-only filter, or null if it's shown. */
export function hiddenReason(item: TbItem, f: TorboxFilter): string | null {
  if (f.hideMedia && (item.category === "video" || item.category === "audio")) return item.category === "video" ? "Video files" : "Music files";
  if (f.hideMedia && item.category !== "game" && EPISODE.test(item.name)) return "Looks like a TV episode";
  const word = f.keywords.find((k) => hasWord(item.name, k));
  if (word) return `Name contains “${word}”`;
  // Size only rules out things that don't already look like a game
  if (f.minSizeGb > 0 && item.category !== "game" && item.size > 0 && item.size < f.minSizeGb * 1024 ** 3) return `Smaller than ${f.minSizeGb} GB`;
  return null;
}

/** Same defaults as the app ships with. */
export const DEFAULT_KEYWORDS = [
  "480p", "720p", "1080p", "2160p", "4k", "x264", "x265", "h264", "h.264", "h265", "hevc", "web-dl", "webrip", "bluray",
  "brrip", "bdrip", "hdtv", "dvdrip", "hdr10", "atmos", "flac", "mp3", "320kbps", "season", "episode", "complete series",
];

export const DEFAULT_FILTER: TorboxFilter = {
  gamesOnly: true,
  hideMedia: true,
  keywords: DEFAULT_KEYWORDS,
  minSizeGb: 1,
};
