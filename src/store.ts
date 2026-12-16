import { useMemo } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { api, errorText } from "./lib/api";
import { releaseTime } from "./lib/format";
import type { Collection, Game, GameStatus, Library, Status, TbJob } from "./lib/types";

export type SortKey = "title-asc" | "title-desc" | "last-played" | "playtime" | "recent" | "size" | "release" | "rating";

export const SORT_LABELS: Record<SortKey, string> = {
  "title-asc": "Title (A–Z)",
  "title-desc": "Title (Z–A)",
  "last-played": "Last played",
  playtime: "Most played",
  recent: "Recently added",
  size: "Install size",
  release: "Release date",
  rating: "Your rating",
};

/** Statuses a game can be given. Colours are kept soft so they don't shout. */
export const STATUSES: { id: GameStatus; label: string; dot: string }[] = [
  { id: "playing", label: "Playing", dot: "#34d399" },
  { id: "backlog", label: "Backlog", dot: "#60a5fa" },
  { id: "completed", label: "Completed", dot: "#fbbf24" },
  { id: "dropped", label: "Dropped", dot: "#71717a" },
];

export type ViewMode = "grid" | "list";

export type PlayedFilter = "all" | "played" | "unplayed";

export interface Filters {
  statuses: string[];
  genres: string[];
  features: string[];
  played: PlayedFilter;
  showHidden: boolean;
}

/** Feature groups shown in the filter panel, matched against Steam's feature names. */
export const FEATURE_GROUPS: { id: string; label: string; test: (f: string) => boolean }[] = [
  { id: "single", label: "Single-player", test: (f) => /single-player/i.test(f) },
  { id: "multi", label: "Multiplayer", test: (f) => /multi-player|pvp|mmo/i.test(f) },
  { id: "coop", label: "Co-op", test: (f) => /co-op/i.test(f) },
  { id: "controller", label: "Controller support", test: (f) => /controller support/i.test(f) && !/tracked/i.test(f) },
  { id: "vr", label: "VR", test: (f) => /\bvr\b/i.test(f) },
];

export type SettingsTab = "general" | "metadata" | "artwork" | "organise";

export type AppSettingsTab = "library" | "collections" | "general" | "gameinfo" | "torbox";

export interface Toast {
  id: number;
  text: string;
  tone: "error" | "info";
}

interface UIState {
  library: Library | null;
  status: Status;
  collection: string; // "all" | "favorites" | collection id
  search: string;
  sort: SortKey;
  filters: Filters;
  view: ViewMode;
  /** Minimum cover width in the grid, in px. */
  cardSize: number;
  detailId: string | null;
  settings: { id: string; tab: SettingsTab } | null;
  /** App settings: closed, or open on a tab. */
  appSettings: false | AppSettingsTab;
  /** TorBox downloads panel. */
  downloads: boolean;
  tbJobs: TbJob[];
  /** The "Add a single game" dialog: closed, or open (optionally with an exe already chosen). */
  addGame: false | { exe?: string };
  menu: { id: string; x: number; y: number } | null;
  toasts: Toast[];

  setLibrary: (lib: Library) => void;
  setStatus: (s: Status) => void;
  setCollection: (c: string) => void;
  setSearch: (s: string) => void;
  setSort: (s: SortKey) => void;
  setFilters: (f: Partial<Filters>) => void;
  setView: (v: ViewMode) => void;
  setCardSize: (n: number) => void;
  clearFilters: () => void;
  openDetail: (id: string | null) => void;
  openSettings: (id: string, tab?: SettingsTab) => void;
  closeSettings: () => void;
  setAppSettings: (open: boolean | AppSettingsTab) => void;
  setDownloads: (open: boolean) => void;
  setTbJobs: (jobs: TbJob[]) => void;
  setAddGame: (open: boolean | { exe?: string }) => void;
  openMenu: (id: string, x: number, y: number) => void;
  closeMenu: () => void;
  toast: (text: string, tone?: Toast["tone"]) => void;
  dismissToast: (id: number) => void;
}

const NO_FILTERS: Filters = { statuses: [], genres: [], features: [], played: "all", showHidden: false };
let toastId = 0;

export const useStore = create<UIState>()(
  persist(
    (set, get) => ({
      library: null,
      status: { scanning: false, metaPending: 0, running: {} },
      collection: "all",
      search: "",
      sort: "title-asc",
      filters: NO_FILTERS,
      view: "grid",
      cardSize: 176,
      detailId: null,
      settings: null,
      appSettings: false,
      downloads: false,
      tbJobs: [],
      addGame: false,
      menu: null,
      toasts: [],

      setLibrary: (library) => {
        // Drop selections that point at deleted collections
        const { collection } = get();
        const known = collection === "all" || collection === "favorites" || library.collections.some((c) => c.id === collection);
        set({ library, collection: known ? collection : "all" });
      },
      setStatus: (status) => set({ status }),
      setCollection: (collection) => set({ collection }),
      setSearch: (search) => set({ search }),
      setSort: (sort) => set({ sort }),
      setFilters: (f) => set({ filters: { ...get().filters, ...f } }),
      setView: (view) => set({ view }),
      setCardSize: (cardSize) => set({ cardSize }),
      clearFilters: () => set({ filters: NO_FILTERS, search: "" }),
      openDetail: (detailId) => set({ detailId, menu: null }),
      openSettings: (id, tab = "general") => set({ settings: { id, tab }, menu: null }),
      closeSettings: () => set({ settings: null }),
      setAppSettings: (open) => set({ appSettings: open === true ? "library" : open }),
      setDownloads: (downloads) => set({ downloads, menu: null }),
      setTbJobs: (tbJobs) => set({ tbJobs }),
      setAddGame: (addGame) => set({ addGame: addGame === true ? {} : addGame }),
      openMenu: (id, x, y) => set({ menu: { id, x, y } }),
      closeMenu: () => set({ menu: null }),
      toast: (text, tone = "info") => {
        const id = ++toastId;
        set({ toasts: [...get().toasts, { id, text, tone }] });
        setTimeout(() => get().dismissToast(id), tone === "error" ? 6000 : 3500);
      },
      dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
    }),
    {
      name: "launcher-view",
      partialize: (s) => ({ sort: s.sort, collection: s.collection, view: s.view, cardSize: s.cardSize }),
    },
  ),
);

const NO_COLLECTIONS: Collection[] = [];

export function useCollections(): Collection[] {
  return useStore((s) => s.library?.collections ?? NO_COLLECTIONS);
}

export function useGame(id: string | null | undefined): Game | undefined {
  return useStore((s) => (id ? s.library?.games.find((g) => g.id === id) : undefined));
}

export function activeFilterCount(f: Filters): number {
  return f.statuses.length + f.genres.length + f.features.length + (f.played !== "all" ? 1 : 0) + (f.showHidden ? 1 : 0);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function sortGames(games: Game[], sort: SortKey): Game[] {
  const list = [...games];
  const byTitle = (a: Game, b: Game) => collator.compare(a.title, b.title);
  switch (sort) {
    case "title-asc":
      return list.sort(byTitle);
    case "title-desc":
      return list.sort((a, b) => byTitle(b, a));
    case "last-played":
      return list.sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || byTitle(a, b));
    case "playtime":
      return list.sort((a, b) => b.playtimeSecs - a.playtimeSecs || byTitle(a, b));
    case "recent":
      return list.sort((a, b) => b.addedAt - a.addedAt || byTitle(a, b));
    case "size":
      return list.sort((a, b) => (b.installSize ?? 0) - (a.installSize ?? 0) || byTitle(a, b));
    case "release":
      return list.sort((a, b) => releaseTime(b.meta.releaseDate) - releaseTime(a.meta.releaseDate) || byTitle(a, b));
    case "rating":
      return list.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || byTitle(a, b));
  }
}

/** The games shown in the grid, after collection, search, filters and sorting. */
export function useVisibleGames(): Game[] {
  const library = useStore((s) => s.library);
  const collection = useStore((s) => s.collection);
  const search = useStore((s) => s.search);
  const sort = useStore((s) => s.sort);
  const filters = useStore((s) => s.filters);
  return useMemo(() => {
    if (!library) return [];
    const q = search.trim().toLowerCase();
    const groups = FEATURE_GROUPS.filter((g) => filters.features.includes(g.id));
    const list = library.games.filter((g) => {
      if (g.missing) return false;
      if (g.hidden && !filters.showHidden) return false;
      if (collection === "favorites" && !g.favorite) return false;
      if (collection !== "all" && collection !== "favorites" && !g.collections.includes(collection)) return false;
      if (q && !g.title.toLowerCase().includes(q) && !g.folderName.toLowerCase().includes(q)) return false;
      if (filters.played === "played" && g.playtimeSecs < 60) return false;
      if (filters.played === "unplayed" && g.playtimeSecs >= 60) return false;
      if (filters.statuses.length && !filters.statuses.includes(g.status ?? "none")) return false;
      if (filters.genres.length && !filters.genres.some((x) => g.meta.genres.includes(x))) return false;
      if (groups.length && !groups.every((grp) => g.meta.features.some(grp.test))) return false;
      return true;
    });
    return sortGames(list, sort);
  }, [library, collection, search, sort, filters]);
}

/** Launch a game, showing any problem as a toast. */
export async function launchGame(id: string) {
  const { toast, library } = useStore.getState();
  const game = library?.games.find((g) => g.id === id);
  if (game && !game.exe) {
    useStore.getState().openSettings(id, "general");
    toast("Pick the exe to launch for this game first.");
    return;
  }
  try {
    await api.launch(id);
  } catch (err) {
    toast(errorText(err), "error");
  }
}

/** Save a change to a game, reporting failures. */
export async function patchGame(id: string, patch: Parameters<typeof api.updateGame>[1]) {
  try {
    await api.updateGame(id, patch);
  } catch (err) {
    useStore.getState().toast(errorText(err), "error");
    throw err;
  }
}
