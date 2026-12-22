import type {
  ArtKind,
  Collection,
  ExeCandidate,
  GameDetails,
  GamePatch,
  Library,
  ManualSuggestion,
  LbHit, SearchHit,
  Settings,
  Status,
  TbAccount,
  TbItem,
  TbJob,
} from "./types";

/** True inside the desktop app; false when the UI is opened in a plain browser (preview mode with sample data). */
export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface Backend {
  call<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  on<T>(event: string, cb: (payload: T) => void): Promise<() => void>;
}

let backend: Promise<Backend> | null = null;

function getBackend(): Promise<Backend> {
  if (!backend) {
    backend = isTauri
      ? Promise.all([import("@tauri-apps/api/core"), import("@tauri-apps/api/event")]).then(([core, event]) => ({
          call: <T,>(cmd: string, args?: Record<string, unknown>) => core.invoke<T>(cmd, args),
          on: <T,>(name: string, cb: (payload: T) => void) => event.listen<T>(name, (e) => cb(e.payload)),
        }))
      : import("./mock").then((m) => m.mockBackend);
  }
  return backend;
}

export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return (await getBackend()).call<T>(cmd, args);
}

export async function on<T>(event: string, cb: (payload: T) => void): Promise<() => void> {
  return (await getBackend()).on<T>(event, cb);
}

/** Errors from Rust arrive as plain strings. */
export function errorText(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}

export const api = {
  getLibrary: () => call<Library>("get_library"),
  getStatus: () => call<Status>("get_status"),
  getDetails: (id: string) => call<GameDetails | null>("get_details", { id }),
  addFolder: (path: string) => call<void>("add_folder", { path }),
  removeFolder: (path: string) => call<void>("remove_folder", { path }),
  scan: () => call<void>("scan"),
  launch: (id: string) => call<void>("launch", { id }),
  suggestManual: (exe: string) => call<ManualSuggestion>("suggest_manual", { exe }),
  addGame: (exe: string, title: string) => call<string>("add_game", { exe, title }),
  removeGame: (id: string) => call<void>("remove_game", { id }),
  updateGame: (id: string, patch: GamePatch) => call<void>("update_game", { id, patch }),
  listExes: (id: string) => call<ExeCandidate[]>("list_exes", { id }),
  setFolder: (id: string, folder: string) => call<void>("set_folder", { id, folder }),
  resetExe: (id: string) => call<string | null>("reset_exe", { id }),
  searchSteam: (query: string) => call<SearchHit[]>("search_steam", { query }),
  setMatch: (id: string, appId: number) => call<void>("set_match", { id, appId }),
  searchLaunchbox: (query: string) => call<LbHit[]>("search_launchbox", { query }),
  setLaunchboxMatch: (id: string, lbId: number) => call<void>("set_launchbox_match", { id, lbId }),
  refreshMetadata: (id: string) => call<void>("refresh_metadata", { id }),
  refreshAllMetadata: () => call<void>("refresh_all_metadata"),
  unlinkMetadata: (id: string) => call<void>("unlink_metadata", { id }),
  setArt: (id: string, kind: ArtKind, source: string) => call<void>("set_art", { id, kind, source }),
  resetArt: (id: string, kind: ArtKind) => call<void>("reset_art", { id, kind }),
  resetPlaytime: (id: string) => call<void>("reset_playtime", { id }),
  createCollection: (name: string) => call<Collection>("create_collection", { name }),
  renameCollection: (id: string, name: string) => call<void>("rename_collection", { id, name }),
  deleteCollection: (id: string) => call<void>("delete_collection", { id }),
  updateSettings: (settings: Settings) => call<void>("update_settings", { settings }),
  openFolder: (path: string) => call<void>("open_folder", { path }),
  openUrl: (url: string) => call<void>("open_url", { url }),
  closeWindow: () => call<void>("close_window"),
  torboxAccount: (key?: string) => call<TbAccount>("torbox_account", { key: key ?? null }),
  torboxList: () => call<TbItem[]>("torbox_list"),
  torboxDownload: (item: string) => call<void>("torbox_download", { item }),
  torboxCancel: (item: string) => call<void>("torbox_cancel", { item }),
  torboxJobs: () => call<TbJob[]>("torbox_jobs"),
  torboxSetAuto: (enabled: boolean) => call<void>("torbox_set_auto", { enabled }),
  torboxAdd: (source: { magnet?: string; file?: string }) => call<string>("torbox_add", { magnet: source.magnet ?? null, file: source.file ?? null }),
};

/** Folder picker. Returns the chosen paths (empty if cancelled). */
export async function pickFolders(): Promise<string[]> {
  if (!isTauri) {
    const p = window.prompt("Folder path (preview mode)");
    return p ? [p] : [];
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const res = await open({ directory: true, multiple: true, title: "Choose your games folder" });
  if (!res) return [];
  return Array.isArray(res) ? res : [res];
}

/** Pick one folder. */
export async function pickFolder(title: string): Promise<string | null> {
  if (!isTauri) return window.prompt(title);
  const { open } = await import("@tauri-apps/plugin-dialog");
  const res = await open({ directory: true, multiple: false, title });
  return typeof res === "string" ? res : null;
}

export async function pickFile(opts: { title: string; extensions: string[]; name: string; defaultPath?: string }): Promise<string | null> {
  if (!isTauri) return window.prompt(opts.title);
  const { open } = await import("@tauri-apps/plugin-dialog");
  const res = await open({
    title: opts.title,
    multiple: false,
    directory: false,
    defaultPath: opts.defaultPath,
    filters: [{ name: opts.name, extensions: opts.extensions }],
  });
  return typeof res === "string" ? res : null;
}

let srcConverter: ((p: string) => string) | null = null;
if (isTauri) {
  import("@tauri-apps/api/core").then((core) => {
    srcConverter = core.convertFileSrc;
  });
}

/** URL for a cached image on disk (or a web URL, passed through). */
export function mediaSrc(path?: string | null): string | undefined {
  if (!path) return undefined;
  if (/^(https?:|data:|blob:)/.test(path)) return path;
  return srcConverter ? srcConverter(path) : undefined;
}

/** Load the converter before the first render so local images resolve immediately. */
export async function initMedia() {
  if (isTauri && !srcConverter) {
    const core = await import("@tauri-apps/api/core");
    srcConverter = core.convertFileSrc;
  }
}
