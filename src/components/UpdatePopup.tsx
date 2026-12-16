import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Download, X } from "lucide-react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { isTauri } from "../lib/api";

const EVERY = 6 * 60 * 60 * 1000;

export function UpdatePopup() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isTauri) return;
    const run = () => check().then((u) => u && setUpdate(u)).catch(() => {});
    const first = setTimeout(run, 4000);
    const timer = setInterval(run, EVERY);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, []);

  const install = async () => {
    if (!update) return;
    setError("");
    setProgress(0);
    let total = 0, got = 0;
    try {
      await update.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        else if (e.event === "Progress") { got += e.data.chunkLength; if (total) setProgress(got / total); }
      });
      await relaunch();
    } catch (e) {
      setProgress(null);
      setError(String(e));
    }
  };

  return (
    <AnimatePresence>
      {update && (
        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.98 }}
          transition={{ type: "spring", stiffness: 420, damping: 34 }}
          className="fixed bottom-6 right-6 z-[110] w-[300px] rounded-xl bg-[#1b1b20]/95 p-4 text-[13px] text-zinc-100 ring-1 ring-white/[0.09] shadow-[0_20px_50px_-12px_rgb(0_0_0/0.7)] backdrop-blur-xl"
        >
          <div className="flex items-start gap-2.5">
            <Download size={16} className="mt-px shrink-0 text-[var(--accent,#a1a1aa)]" />
            <div className="min-w-0 flex-1">
              <div className="font-medium">Update available</div>
              <div className="text-zinc-400">Version {update.version} is ready to install.</div>
            </div>
            {progress === null && (
              <button onClick={() => setUpdate(null)} className="-mr-1 -mt-1 rounded-md p-1 text-zinc-500 hover:bg-white/5 hover:text-zinc-200">
                <X size={14} />
              </button>
            )}
          </div>
          {error && <div className="mt-2 text-red-400">{error}</div>}
          {progress === null ? (
            <button onClick={install} className="mt-3 w-full rounded-lg bg-white py-1.5 font-medium text-zinc-900 transition hover:bg-zinc-200">
              Update now
            </button>
          ) : (
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
              <motion.div className="h-full bg-white" animate={{ width: `${Math.max(progress, 0.03) * 100}%` }} />
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
