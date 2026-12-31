import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertCircle, Check, Cloud, CloudDownload, FileUp, FolderOpen, Gamepad2, Link2, RefreshCw, Settings2, X } from "lucide-react";
import { api, errorText, pickFile } from "../lib/api";
import { DEFAULT_FILTER, hiddenReason } from "../lib/torboxFilter";
import type { TbItem, TbJob, TorboxFilter } from "../lib/types";
import { useStore } from "../store";
import { IconButton, Spinner } from "./ui";

const ease = [0.16, 1, 0.3, 1] as const;

export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(n >= 100 * 1024 ** 3 ? 0 : 1)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(0)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

function formatEta(secs: number): string {
  if (!isFinite(secs) || secs <= 0) return "";
  if (secs < 60) return `${Math.ceil(secs)}s left`;
  if (secs < 3600) return `${Math.ceil(secs / 60)}m left`;
  const h = Math.floor(secs / 3600);
  return `${h}h ${Math.ceil((secs % 3600) / 60)}m left`;
}

/** TorBox state names, in plain words. */
function cloudState(s: string): string {
  const v = s.toLowerCase();
  if (v.includes("metadl") || v.includes("checking")) return "Getting ready on TorBox";
  if (v.includes("stalled")) return "Waiting for sources on TorBox";
  if (v.includes("paused")) return "Paused on TorBox";
  if (v.includes("queued")) return "Queued on TorBox";
  if (v.includes("fail") || v.includes("error")) return "Failed on TorBox";
  return "Downloading on TorBox";
}

const ACTIVE = new Set(["starting", "downloading", "finishing"]);

/** Toolbar button that opens the TorBox downloads panel. Only shown once TorBox is linked. */
export function DownloadsButton() {
  const linked = useStore((s) => !!s.library?.settings.torboxKey);
  const jobs = useStore((s) => s.tbJobs);
  const setDownloads = useStore((s) => s.setDownloads);
  if (!linked) return null;
  const active = jobs.filter((j) => ACTIVE.has(j.status));
  const done = active.reduce((a, j) => a + j.done, 0);
  const total = active.reduce((a, j) => a + j.total, 0);
  const pct = total > 0 ? done / total : 0;
  const r = 15;
  const c = 2 * Math.PI * r;
  return (
    <IconButton label={active.length ? `TorBox downloads (${active.length} saving)` : "TorBox downloads"} onClick={() => setDownloads(true)} className="relative">
      <CloudDownload size={17} />
      {active.length > 0 && (
        <svg className="pointer-events-none absolute inset-0 -rotate-90" viewBox="0 0 36 36">
          <circle cx="18" cy="18" r={r} fill="none" stroke="rgb(255 255 255 / 0.1)" strokeWidth="2" />
          <circle cx="18" cy="18" r={r} fill="none" stroke="#34d399" strokeWidth="2" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct)} className="transition-[stroke-dashoffset] duration-500" />
        </svg>
      )}
    </IconButton>
  );
}

/** Side panel listing what's in TorBox, with buttons to save finished items to this PC. */
export function DownloadsPanel() {
  const open = useStore((s) => s.downloads);
  const setDownloads = useStore((s) => s.setDownloads);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[65]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={() => setDownloads(false)} />
          <motion.aside
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            transition={{ duration: 0.35, ease }}
            className="absolute bottom-3 right-3 top-12 flex w-[min(460px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl bg-[#121215]/95 ring-1 ring-white/[0.08] shadow-[0_40px_120px_-20px_rgb(0_0_0/0.8)] backdrop-blur-xl"
          >
            <Panel onClose={() => setDownloads(false)} />
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Panel({ onClose }: { onClose: () => void }) {
  const jobs = useStore((s) => s.tbJobs);
  const downloaded = useStore((s) => s.library?.torbox.downloaded);
  const games = useStore((s) => s.library?.games);
  const [items, setItems] = useState<TbItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      setItems(await api.torboxList());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Keep TorBox progress fresh while the panel is open
  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [load]);

  const jobByKey = useMemo(() => new Map(jobs.map((j) => [j.key, j])), [jobs]);
  const savedByKey = useMemo(() => new Map((downloaded ?? []).map((d) => [d.key, d])), [downloaded]);
  const gameInFolder = (folder: string) => games?.find((g) => !g.missing && g.folder.toLowerCase() === folder.toLowerCase());

  // Games only: hide videos, music and anything matching the name/size rules
  // (things being saved or already saved always stay visible)
  const filter = useStore((s) => s.library?.settings.torboxFilter) ?? DEFAULT_FILTER;
  const rows = useMemo(
    () =>
      (items ?? []).map((it) => ({
        item: it,
        reason: jobByKey.has(it.key) || savedByKey.has(it.key) ? null : hiddenReason(it, filter),
      })),
    [items, filter, jobByKey, savedByKey],
  );
  const visible = filter.gamesOnly ? rows.filter((r) => !r.reason) : rows;
  const hiddenCount = rows.length - rows.filter((r) => !r.reason).length;
  const setGamesOnly = (gamesOnly: boolean) => saveFilter({ ...filter, gamesOnly });

  return (
    <>
      <div className="flex items-center gap-3 border-b border-white/[0.06] px-5 py-4">
        <span className="flex size-9 items-center justify-center rounded-xl bg-white/[0.06]">
          <Cloud size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold tracking-tight">TorBox</h2>
          <p className="text-[12px] text-zinc-500">Finished items can be saved straight into your games folder.</p>
        </div>
        <IconButton label="Refresh" size="sm" onClick={load}>
          {refreshing ? <Spinner /> : <RefreshCw size={15} />}
        </IconButton>
        <IconButton
          label="TorBox settings"
          size="sm"
          onClick={() => {
            onClose();
            useStore.getState().setAppSettings("torbox");
          }}
        >
          <Settings2 size={15} />
        </IconButton>
        <IconButton label="Close" size="sm" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </div>

      <div className="space-y-3 border-b border-white/[0.06] px-5 py-3.5">
        <AddTorrent onAdded={load} />
        <div className="flex items-center gap-3">
          <div className="flex gap-1 rounded-lg bg-white/[0.04] p-1">
            {[
              { v: true, label: "Games" },
              { v: false, label: "Everything" },
            ].map((o) => (
              <button
                key={o.label}
                onClick={() => setGamesOnly(o.v)}
                className={`relative h-7 rounded-md px-3 text-[12.5px] font-medium transition-colors ${filter.gamesOnly === o.v ? "text-white" : "text-zinc-400 hover:text-zinc-200"}`}
              >
                {filter.gamesOnly === o.v && <motion.span layoutId="tb-filter" className="absolute inset-0 rounded-md bg-white/[0.12]" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
                <span className="relative">{o.label}</span>
              </button>
            ))}
          </div>
          {items && hiddenCount > 0 && (
            <span className="text-[12px] text-zinc-500">
              {filter.gamesOnly ? `${hiddenCount} hidden` : `${hiddenCount} don't look like games`}
            </span>
          )}
          <button
            onClick={() => {
              onClose();
              useStore.getState().setAppSettings("torbox");
            }}
            className="ml-auto text-[12px] text-zinc-400 hover:text-white"
          >
            Filter rules
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {error && (
          <div className="m-2 flex items-start gap-2.5 rounded-xl bg-red-500/10 px-4 py-3 text-[13px] text-red-200 ring-1 ring-red-500/20">
            <AlertCircle size={16} className="mt-px shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {!items && !error && (
          <div className="flex items-center justify-center gap-2 py-16 text-[13px] text-zinc-500">
            <Spinner /> Loading your TorBox…
          </div>
        )}
        {items && items.length === 0 && <div className="py-16 text-center text-[13px] text-zinc-500">Nothing in your TorBox yet.</div>}
        {items && items.length > 0 && visible.length === 0 && (
          <div className="py-16 text-center text-[13px] text-zinc-500">
            Nothing here looks like a game.
            <button onClick={() => setGamesOnly(false)} className="mt-2 block w-full text-zinc-300 hover:text-white hover:underline">
              Show everything ({hiddenCount})
            </button>
          </div>
        )}
        <div className="space-y-1.5">
          {visible.map(({ item: it, reason }, i) => (
            <motion.div key={it.key} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease, delay: Math.min(i, 12) * 0.025 }}>
              <Row item={it} note={reason} job={jobByKey.get(it.key)} savedFolder={savedByKey.get(it.key)?.folder} gameInFolder={gameInFolder} onClose={onClose} />
            </motion.div>
          ))}
        </div>
      </div>
    </>
  );
}

function Bar({ value, tone }: { value: number; tone: "cloud" | "local" }) {
  return (
    <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/[0.08]">
      <motion.div
        className={`h-full rounded-full ${tone === "local" ? "bg-emerald-400" : "bg-sky-400"}`}
        initial={false}
        animate={{ width: `${Math.max(2, Math.min(100, value * 100))}%` }}
        transition={{ duration: 0.6, ease }}
      />
    </div>
  );
}

async function saveFilter(torboxFilter: TorboxFilter) {
  const settings = useStore.getState().library?.settings;
  if (!settings) return;
  try {
    await api.updateSettings({ ...settings, torboxFilter });
  } catch (e) {
    useStore.getState().toast(errorText(e), "error");
  }
}

/** Add a torrent to TorBox by magnet link or .torrent file. */
function AddTorrent({ onAdded }: { onAdded: () => void }) {
  const toast = useStore((s) => s.toast);
  const [magnet, setMagnet] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async (source: { magnet?: string; file?: string }) => {
    setBusy(true);
    try {
      await api.torboxAdd(source);
      setMagnet("");
      toast("Added to TorBox");
      onAdded();
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const chooseFile = async () => {
    const file = await pickFile({ title: "Choose a .torrent file", name: "Torrent files", extensions: ["torrent"] });
    if (file) add({ file });
  };
  return (
    <div className="flex gap-2">
      <div className="relative min-w-0 flex-1">
        <Link2 size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
        <input
          value={magnet}
          onChange={(e) => setMagnet(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && magnet.trim() && !busy && add({ magnet })}
          placeholder="Paste a magnet link"
          aria-label="Magnet link"
          className="h-9 w-full rounded-lg bg-white/[0.04] pl-8 pr-3 text-[13px] text-zinc-100 outline-none ring-1 ring-inset ring-white/[0.08] placeholder:text-zinc-600 focus:ring-white/25"
        />
      </div>
      {magnet.trim() ? (
        <button onClick={() => add({ magnet })} disabled={busy} className="flex h-9 items-center gap-1.5 rounded-lg bg-white px-3.5 text-[13px] font-semibold text-zinc-950 hover:bg-zinc-200 disabled:opacity-50">
          {busy ? <Spinner /> : null} Add
        </button>
      ) : (
        <button
          onClick={chooseFile}
          disabled={busy}
          title="Add a .torrent file (you can also drop one on the window)"
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-white/[0.06] px-3 text-[13px] font-medium text-zinc-200 ring-1 ring-inset ring-white/[0.06] hover:bg-white/[0.1] disabled:opacity-50"
        >
          {busy ? <Spinner /> : <FileUp size={14} />} .torrent file
        </button>
      )}
    </div>
  );
}

function Row({
  item,
  note,
  job,
  savedFolder,
  gameInFolder,
  onClose,
}: {
  item: TbItem;
  note?: string | null;
  job?: TbJob;
  savedFolder?: string;
  gameInFolder: (folder: string) => { id: string } | undefined;
  onClose: () => void;
}) {
  const toast = useStore((s) => s.toast);
  const [starting, setStarting] = useState(false);
  const active = job && ACTIVE.has(job.status);
  const folder = job?.status === "done" ? job.folder : savedFolder;
  const game = folder ? gameInFolder(folder) : undefined;

  const save = async () => {
    setStarting(true);
    try {
      await api.torboxDownload(item.key);
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setStarting(false);
    }
  };

  let status: React.ReactNode;
  if (active && job) {
    const pct = job.total ? job.done / job.total : 0;
    const eta = job.speed > 0 ? (job.total - job.done) / job.speed : 0;
    status = (
      <>
        <div className={`mt-1 text-[12px] ${job.note ? "text-amber-300/90" : "text-emerald-300/90"}`}>
          {job.note ? `Trying again · ${Math.floor(pct * 100)}% saved` : job.status === "starting" ? "Starting…" : job.status === "finishing" ? "Adding to your library…" : `Saving to your PC · ${Math.floor(pct * 100)}% · ${formatBytes(job.speed)}/s ${formatEta(eta) ? `· ${formatEta(eta)}` : ""}`}
        </div>
        <Bar value={pct} tone="local" />
        {job.note && <div className="mt-1.5 text-[11.5px] leading-snug text-zinc-500">{job.note}</div>}
      </>
    );
  } else if (job?.status === "error") {
    status = <div className="mt-1 text-[12px] leading-snug text-red-300">{job.error}</div>;
  } else if (folder) {
    status = <div className="mt-1 text-[12px] text-zinc-400">{game ? "In your library" : "Saved to your PC. No game exe found yet: it may need extracting or installing."}</div>;
  } else if (!item.ready) {
    status = (
      <>
        <div className="mt-1 text-[12px] text-sky-300/90">
          {cloudState(item.state)} · {Math.floor(item.progress * 100)}%{item.speed > 0 ? ` · ${formatBytes(item.speed)}/s` : ""}
          {item.eta > 0 ? ` · ${formatEta(item.eta)}` : ""}
        </div>
        <Bar value={item.progress} tone="cloud" />
      </>
    );
  } else {
    status = <div className="mt-1 text-[12px] text-zinc-500">Ready on TorBox · {item.files} {item.files === 1 ? "file" : "files"}</div>;
  }

  let action: React.ReactNode = null;
  if (active) {
    action = (
      <IconButton label="Cancel download" size="sm" onClick={() => api.torboxCancel(item.key)}>
        <X size={15} />
      </IconButton>
    );
  } else if (folder && game) {
    action = (
      <button
        onClick={() => {
          onClose();
          useStore.getState().openDetail(game.id);
        }}
        className="flex h-8 items-center gap-1.5 rounded-lg bg-white/[0.07] px-3 text-[12.5px] font-medium hover:bg-white/[0.12]"
      >
        <Gamepad2 size={14} /> Open
      </button>
    );
  } else if (folder) {
    action = (
      <IconButton label="Open folder" size="sm" onClick={() => api.openFolder(folder)}>
        <FolderOpen size={15} />
      </IconButton>
    );
  } else if (item.ready) {
    action = (
      <button
        onClick={save}
        disabled={starting}
        className="flex h-8 items-center gap-1.5 rounded-lg bg-white px-3 text-[12.5px] font-semibold text-zinc-950 transition-colors hover:bg-zinc-200 disabled:opacity-50"
      >
        {starting ? <Spinner /> : <CloudDownload size={14} />} {job?.status === "error" || job?.status === "cancelled" ? "Retry" : "Save to PC"}
      </button>
    );
  }

  return (
    <div className="group flex items-center gap-3 rounded-xl px-3 py-3 transition-colors hover:bg-white/[0.03]">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          {folder && game && <Check size={14} className="shrink-0 text-emerald-400" />}
          <span className="truncate text-[13.5px] font-medium" title={item.name}>
            {item.name}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-zinc-500">
          <span>{formatBytes(item.size)}</span>
          <span className="text-zinc-700">•</span>
          <span className="capitalize">{item.kind === "web" ? "Web download" : item.kind}</span>
          {note && (
            <>
              <span className="text-zinc-700">•</span>
              <span className="text-amber-300/70">{note}</span>
            </>
          )}
        </div>
        {status}
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  );
}
