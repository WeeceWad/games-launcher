import { useEffect } from "react";
import { MotionConfig } from "motion/react";
import { api, errorText, isTauri, on } from "./lib/api";
import type { Library, Status, TbJob } from "./lib/types";
import { useStore } from "./store";
import { TitleBar } from "./components/TitleBar";
import { LibraryView } from "./components/LibraryView";
import { GameDetail } from "./components/GameDetail";
import { GameSettings } from "./components/GameSettings";
import { AppSettings } from "./components/AppSettings";
import { AddGame } from "./components/AddGame";
import { DownloadsPanel } from "./components/Downloads";
import { ContextMenu } from "./components/ContextMenu";
import { Toasts } from "./components/Toasts";
import { UpdatePopup } from "./components/UpdatePopup";

export default function App() {
  const setLibrary = useStore((s) => s.setLibrary);
  const setStatus = useStore((s) => s.setStatus);

  useEffect(() => {
    const setTbJobs = useStore.getState().setTbJobs;
    const unsubs: Promise<() => void>[] = [
      on<Library>("library", setLibrary),
      on<string>("lbdb", (state) => {
        const t = useStore.getState().toast;
        if (state === "downloading") t("Downloading the LaunchBox games database (about 110 MB) to find games that aren’t on Steam…");
        else if (state === "ready") t("LaunchBox games database ready");
        else if (state === "failed") t("Couldn’t download the LaunchBox games database. It will try again later.", "error");
      }),
      on<Status>("status", setStatus),
      on<TbJob[]>("torbox-jobs", (jobs) => {
        // Tell the user when a download lands in the library
        const before = new Map(useStore.getState().tbJobs.map((j) => [j.key, j.status]));
        for (const j of jobs) {
          if (j.status === "done" && before.get(j.key) && before.get(j.key) !== "done") {
            useStore.getState().toast(j.gameId ? `${j.name} is in your library` : `${j.name} saved. No game exe found yet: it may need extracting or installing.`);
          }
          if (j.status === "error" && before.get(j.key) && before.get(j.key) !== "error") useStore.getState().toast(`${j.name}: ${j.error}`, "error");
        }
        setTbJobs(jobs);
      }),
    ];
    api.getLibrary().then(setLibrary);
    api.getStatus().then(setStatus);
    api.torboxJobs().then(setTbJobs).catch(() => {});
    return () => unsubs.forEach((u) => u.then((f) => f()));
  }, [setLibrary, setStatus]);

  // Escape closes the top-most layer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const s = useStore.getState();
      if (s.menu) s.closeMenu();
      else if (s.downloads) s.setDownloads(false);
      else if (s.addGame) s.setAddGame(false);
      else if (s.settings) s.closeSettings();
      else if (s.appSettings) s.setAppSettings(false);
      else if (s.detailId) s.openDetail(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Drop an .exe on the window to add it as a game
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/webview").then(async ({ getCurrentWebview }) => {
      unlisten = await getCurrentWebview().onDragDropEvent((e) => {
        if (e.payload.type !== "drop") return;
        // A .torrent goes to TorBox
        const torrent = e.payload.paths.find((p) => /\.torrent$/i.test(p));
        if (torrent) {
          const s = useStore.getState();
          if (!s.library?.settings.torboxKey) return s.toast("Connect TorBox in Settings → TorBox to add torrents.", "error");
          s.setDownloads(true);
          api
            .torboxAdd({ file: torrent })
            .then(() => s.toast("Added to TorBox"))
            .catch((err) => s.toast(errorText(err), "error"));
          return;
        }
        const exe = e.payload.paths.find((p) => /\.(exe|cmd)$/i.test(p));
        if (exe) useStore.getState().setAddGame({ exe });
        else if (e.payload.paths.length) useStore.getState().toast("Drop a game's .exe or .cmd file to add it.");
      });
    });
    return () => unlisten?.();
  }, []);

  // Mouse "back" button closes the game page
  useEffect(() => {
    const onUp = (e: MouseEvent) => {
      if (e.button === 3) {
        const s = useStore.getState();
        if (!s.settings && !s.appSettings && s.detailId) s.openDetail(null);
      }
    };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative h-full" onContextMenu={(e) => e.preventDefault()}>
        <TitleBar />
        <LibraryView />
        <GameDetail />
        <GameSettings />
        <AppSettings />
        <AddGame />
        <DownloadsPanel />
        <ContextMenu />
        <Toasts />
        <UpdatePopup />
      </div>
    </MotionConfig>
  );
}
