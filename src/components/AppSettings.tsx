import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Cloud, CloudDownload, ExternalLink, Folder, FolderPlus, LibraryBig, Plus, RefreshCw, Settings2, Sparkles, Tags, Trash2, Unplug, X } from "lucide-react";
import { api, errorText, pickFolder } from "../lib/api";
import type { Settings, TbAccount, TorboxFilter } from "../lib/types";
import { DEFAULT_FILTER, DEFAULT_KEYWORDS } from "../lib/torboxFilter";
import { useCollections, useStore, type AppSettingsTab } from "../store";
import { addFolders } from "./Toolbar";
import { Button, ConfirmButton, Field, Modal, ModalHeader, Spinner, Toggle, inputBase, inputClass } from "./ui";

const TABS: { id: AppSettingsTab; label: string; icon: ReactNode }[] = [
  { id: "library", label: "Library", icon: <LibraryBig size={16} /> },
  { id: "collections", label: "Collections", icon: <Tags size={16} /> },
  { id: "general", label: "General", icon: <Settings2 size={16} /> },
  { id: "gameinfo", label: "Game info", icon: <Sparkles size={16} /> },
  { id: "torbox", label: "TorBox", icon: <Cloud size={16} /> },
];

export function AppSettings() {
  const tab = useStore((s) => s.appSettings);
  const setOpen = useStore((s) => s.setAppSettings);
  return (
    <Modal open={tab !== false} onClose={() => setOpen(false)} className="flex h-[min(680px,86vh)] w-[min(880px,92vw)] flex-col">
      <ModalHeader title="Settings" onClose={() => setOpen(false)} />
      {tab !== false && (
        <div className="flex min-h-0 flex-1">
          <nav className="w-[200px] shrink-0 space-y-0.5 border-r border-white/[0.06] p-3">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setOpen(t.id)}
                className={`relative flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13.5px] font-medium transition-colors ${
                  tab === t.id ? "text-white" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {tab === t.id && <motion.span layoutId="app-settings-tab" className="absolute inset-0 rounded-lg bg-white/[0.08]" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
                <span className="relative flex items-center gap-2.5">
                  {t.icon}
                  {t.label}
                </span>
              </button>
            ))}
          </nav>
          <div className="min-w-0 flex-1 overflow-y-auto">
            <AnimatePresence mode="wait">
              <motion.div key={tab} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} transition={{ duration: 0.18 }} className="space-y-9 p-6">
                {tab === "library" && <LibraryTab />}
                {tab === "collections" && <CollectionsSection />}
                {tab === "general" && <GeneralTab />}
                {tab === "gameinfo" && <GameInfoTab />}
                {tab === "torbox" && <TorboxTab />}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Save a settings change, reporting failures. */
function useSaveSettings() {
  const toast = useStore((s) => s.toast);
  return async (patch: Partial<Settings>) => {
    const current = useStore.getState().library?.settings;
    if (!current) return;
    try {
      await api.updateSettings({ ...current, ...patch });
    } catch (err) {
      toast(errorText(err), "error");
    }
  };
}

function SectionTitle({ title, hint, action }: { title: string; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-4">
      <div>
        <h3 className="text-[14px] font-semibold">{title}</h3>
        {hint && <p className="mt-0.5 text-[12.5px] text-zinc-500">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

// ---------------- Library ----------------

function LibraryTab() {
  const library = useStore((s) => s.library);
  const setFilters = useStore((s) => s.setFilters);
  const setOpen = useStore((s) => s.setAppSettings);
  if (!library) return null;
  const countIn = (folder: string) => library.games.filter((g) => !g.missing && g.root.toLowerCase() === folder.toLowerCase()).length;
  const hiddenCount = library.games.filter((g) => g.hidden && !g.missing).length;
  const manualCount = library.games.filter((g) => g.manual && !g.missing).length;

  return (
    <>
      <section>
        <SectionTitle
          title="Game folders"
          hint="Every folder inside these becomes a game. New ones are added automatically."
          action={
            <Button size="sm" icon={<FolderPlus size={14} />} onClick={addFolders}>
              Add folder
            </Button>
          }
        />
        <div className="overflow-hidden rounded-xl ring-1 ring-white/[0.07]">
          {library.folders.length === 0 && <p className="px-4 py-4 text-[13px] text-zinc-500">No folders yet.</p>}
          <AnimatePresence initial={false}>
            {library.folders.map((f) => (
              <motion.div
                key={f}
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="flex items-center gap-3 border-b border-white/[0.05] px-4 py-3 last:border-b-0"
              >
                <Folder size={16} className="shrink-0 text-zinc-500" />
                <button onClick={() => api.openFolder(f)} className="min-w-0 flex-1 truncate text-left text-[13px] text-zinc-200 hover:underline" title={f}>
                  {f}
                </button>
                <span className="shrink-0 text-[12px] text-zinc-500">
                  {countIn(f)} {countIn(f) === 1 ? "game" : "games"}
                </span>
                <button
                  aria-label={`Remove ${f}`}
                  title="Remove folder (files are not touched)"
                  onClick={() => api.removeFolder(f)}
                  className="flex size-7 shrink-0 items-center justify-center rounded-md text-zinc-500 hover:bg-white/[0.07] hover:text-white"
                >
                  <X size={15} />
                </button>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
        <p className="mt-2 text-[12px] text-zinc-500">Removing a folder only removes it from the launcher. Playtime and notes come back if you add it again.</p>
      </section>

      <section>
        <SectionTitle
          title="Single games"
          hint={`Games added one by one from an .exe or .cmd${manualCount ? ` (${manualCount} so far)` : ""}.`}
          action={
            <Button
              size="sm"
              icon={<Plus size={14} />}
              onClick={() => {
                setOpen(false);
                useStore.getState().setAddGame(true);
              }}
            >
              Add a single game
            </Button>
          }
        />
      </section>

      {hiddenCount > 0 && (
        <section>
          <SectionTitle title="Hidden games" hint={`${hiddenCount} ${hiddenCount === 1 ? "game is" : "games are"} hidden.`} />
          <Button
            onClick={() => {
              setFilters({ showHidden: true });
              setOpen(false);
            }}
          >
            Show hidden games
          </Button>
        </section>
      )}
    </>
  );
}

// ---------------- General ----------------

function GeneralTab() {
  const settings = useStore((s) => s.library?.settings);
  const save = useSaveSettings();
  if (!settings) return null;
  return (
    <section>
      <SectionTitle title="Tray" />
      <div className="divide-y divide-white/[0.05]">
        <Toggle
          checked={settings.minimizeOnLaunch}
          onChange={(v) => save({ minimizeOnLaunch: v })}
          label="Hide to tray while playing"
          hint="The launcher tucks into the system tray when a game starts and comes back when it closes."
        />
        <Toggle
          checked={settings.closeToTray}
          onChange={(v) => save({ closeToTray: v })}
          label="Close button keeps it running in the tray"
          hint="Keeps watching your folders for new games and TorBox downloads. Quit from the tray icon."
        />
      </div>
    </section>
  );
}

// ---------------- Game info ----------------

function GameInfoTab() {
  const settings = useStore((s) => s.library?.settings);
  const toast = useStore((s) => s.toast);
  const save = useSaveSettings();
  const [key, setKey] = useState(settings?.steamgriddbKey ?? "");
  useEffect(() => setKey(settings?.steamgriddbKey ?? ""), [settings?.steamgriddbKey]);
  if (!settings) return null;
  return (
    <>
      <section>
        <SectionTitle title="Where game info comes from" hint="Descriptions, trailers, screenshots and artwork come from Steam’s store. No account needed." />
        <div className="mb-3 divide-y divide-white/[0.05]">
          <Toggle
            checked={settings.launchbox}
            onChange={(v) => save({ launchbox: v })}
            label="Use LaunchBox for games not on Steam"
            hint="Downloads the free LaunchBox games database (about 110 MB, around 210 MB once unpacked) the first time a game isn’t found on Steam, and refreshes it weekly. Covers other stores and consoles."
          />
        </div>
        <Button
          icon={<RefreshCw size={14} />}
          onClick={async () => {
            await api.refreshAllMetadata();
            toast("Refreshing game info for your whole library");
          }}
        >
          Refresh all game info
        </Button>
      </section>
      <section>
        <Field
          label="SteamGridDB API key (optional)"
          hint={
            <>
              Adds artwork for games that aren’t on Steam.{" "}
              <button onClick={() => api.openUrl("https://www.steamgriddb.com/profile/preferences/api")} className="inline-flex items-center gap-1 text-zinc-300 hover:text-white hover:underline">
                Get a free key <ExternalLink size={11} />
              </button>
            </>
          }
        >
          <input
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onBlur={() => key !== (settings.steamgriddbKey ?? "") && save({ steamgriddbKey: key.trim() || null })}
            placeholder="Paste your key"
            className={inputClass}
          />
        </Field>
      </section>
    </>
  );
}

// ---------------- TorBox ----------------

function TorboxTab() {
  const library = useStore((s) => s.library);
  const toast = useStore((s) => s.toast);
  const save = useSaveSettings();
  const savedKey = library?.settings.torboxKey ?? "";
  const [key, setKey] = useState("");
  const [account, setAccount] = useState<TbAccount | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!savedKey) return;
    let alive = true;
    setChecking(true);
    api
      .torboxAccount()
      .then((a) => alive && (setAccount(a), setError(null)))
      .catch((e) => alive && setError(errorText(e)))
      .finally(() => alive && setChecking(false));
    return () => {
      alive = false;
    };
  }, [savedKey]);

  if (!library) return null;
  const settings = library.settings;
  const folders = library.folders;
  const customFolder = !!settings.torboxFolder;
  const target = settings.torboxFolder || folders[0] || null;
  const inGamesFolder = !!target && folders.some((f) => f.toLowerCase() === target.toLowerCase());

  const connect = async () => {
    setChecking(true);
    setError(null);
    try {
      const acc = await api.torboxAccount(key);
      await save({ torboxKey: key.trim() });
      setAccount(acc);
      setKey("");
      toast("TorBox connected");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setChecking(false);
    }
  };
  const disconnect = async () => {
    await api.torboxSetAuto(false).catch(() => {});
    await save({ torboxKey: null, torboxAuto: false });
    setAccount(null);
    setError(null);
  };
  const setAuto = async (v: boolean) => {
    try {
      await api.torboxSetAuto(v);
      if (v) toast("New TorBox downloads will be saved automatically");
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  return (
    <>
      <section>
        <SectionTitle title="Account" hint="Link TorBox to see your downloads here and save finished ones straight into your games folder." />
        {savedKey ? (
          <div className="flex items-center gap-4 rounded-xl bg-white/[0.03] px-4 py-3.5 ring-1 ring-white/[0.07]">
            <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${error ? "bg-red-500/10 text-red-300" : "bg-emerald-500/10 text-emerald-300"}`}>
              {checking ? <Spinner size={16} /> : <Cloud size={18} />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-medium">{error ? "Can’t reach your account" : checking && !account ? "Checking…" : "Connected"}</div>
              <div className="truncate text-[12.5px] text-zinc-500">
                {error ??
                  (account
                    ? [account.email, account.subscribed && account.premiumUntil ? `Plan active until ${new Date(account.premiumUntil).toLocaleDateString()}` : account.subscribed ? "Subscribed" : "Free plan"]
                        .filter(Boolean)
                        .join(" · ")
                    : "")}
              </div>
            </div>
            <Button
              size="sm"
              icon={<CloudDownload size={14} />}
              onClick={() => {
                useStore.getState().setAppSettings(false);
                useStore.getState().setDownloads(true);
              }}
            >
              Downloads
            </Button>
            <ConfirmButton variant="ghost" icon={<Unplug size={14} />} confirmText="Click to disconnect" onConfirm={disconnect}>
              Disconnect
            </ConfirmButton>
          </div>
        ) : (
          <>
            <Field
              label="TorBox API key"
              hint={
                <>
                  Find it in your TorBox settings.{" "}
                  <button onClick={() => api.openUrl("https://torbox.app/settings")} className="inline-flex items-center gap-1 text-zinc-300 hover:text-white hover:underline">
                    Open torbox.app/settings <ExternalLink size={11} />
                  </button>
                </>
              }
            >
              <div className="flex gap-2">
                <input type="password" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && key.trim() && connect()} placeholder="Paste your API key" className={inputClass} />
                <Button variant="primary" onClick={connect} disabled={!key.trim() || checking} icon={checking ? <Spinner /> : null}>
                  Connect
                </Button>
              </div>
            </Field>
            {error && <p className="mt-2 text-[12.5px] text-red-300">{error}</p>}
          </>
        )}
      </section>

      <section className={savedKey ? "" : "pointer-events-none opacity-40"}>
        <SectionTitle title="Save downloads to" hint="Any folder you like. Each download gets its own folder inside it." />
        <div className="flex items-center gap-3 rounded-xl bg-white/[0.03] px-4 py-3 ring-1 ring-white/[0.07]">
          <Folder size={16} className="shrink-0 text-zinc-500" />
          <span className="min-w-0 flex-1 truncate text-[13px] text-zinc-200" title={target ?? undefined}>
            {target ?? "Not chosen yet"}
          </span>
          {customFolder && (
            <Button size="sm" variant="ghost" onClick={() => save({ torboxFolder: null })}>
              Use games folder
            </Button>
          )}
          <Button
            size="sm"
            onClick={async () => {
              const f = await pickFolder("Where should TorBox downloads go?");
              if (f) save({ torboxFolder: f });
            }}
          >
            Change…
          </Button>
        </div>
        {target && !inGamesFolder && (
          <p className="mt-2 text-[12px] text-zinc-500">This isn’t one of your games folders, so each finished download that has a game in it is added as a single game.</p>
        )}
        <div className="mt-4">
          <Toggle
            checked={settings.torboxAuto}
            onChange={setAuto}
            label="Download finished items automatically"
            hint="Anything that finishes on TorBox from now on is saved to your PC and added to your library. Items that are already finished stay where they are."
          />
        </div>
        <TorboxFilterRules />
        <p className="mt-6 text-[12px] leading-relaxed text-zinc-500">
          Files are saved exactly as they are on TorBox. If a download is an archive or an installer, extract or install it inside its folder and the game will be picked up.
        </p>
      </section>
    </>
  );
}

/** Rules for the downloads panel's "Games" view. */
function TorboxFilterRules() {
  const filter = useStore((s) => s.library?.settings.torboxFilter) ?? DEFAULT_FILTER;
  const save = useSaveSettings();
  const [word, setWord] = useState("");
  const [size, setSize] = useState(String(filter.minSizeGb));
  useEffect(() => setSize(String(filter.minSizeGb)), [filter.minSizeGb]);
  const update = (patch: Partial<TorboxFilter>) => save({ torboxFilter: { ...filter, ...patch } });
  const addWord = () => {
    const w = word.trim().toLowerCase();
    setWord("");
    if (w && !filter.keywords.some((k) => k.toLowerCase() === w)) update({ keywords: [...filter.keywords, w] });
  };
  const saveSize = () => {
    const n = Math.max(0, Number(size.replace(",", ".")) || 0);
    setSize(String(n));
    if (n !== filter.minSizeGb) update({ minSizeGb: n });
  };

  return (
    <div className="mt-8">
      <SectionTitle title="Games-only filter" hint="Decides what the Games view in the downloads panel hides. Everything stays visible under Everything." />
      <div className="divide-y divide-white/[0.05]">
        <Toggle
          checked={filter.hideMedia}
          onChange={(v) => update({ hideMedia: v })}
          label="Hide videos and music"
          hint="Judged by the files inside (.mkv, .mp4, .flac…) and by TV episode names like S01E02."
        />
        <div className="flex items-center justify-between gap-6 py-3">
          <span>
            <span className="block text-[13.5px] font-medium text-zinc-100">Hide anything smaller than</span>
            <span className="mt-0.5 block text-[12.5px] text-zinc-500">Doesn’t apply when the files clearly belong to a game (.exe, .iso…). 0 turns it off.</span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            <input
              value={size}
              onChange={(e) => setSize(e.target.value)}
              onBlur={saveSize}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              inputMode="decimal"
              aria-label="Minimum size in GB"
              className={`${inputBase} w-20 text-right`}
            />
            <span className="text-[13px] text-zinc-400">GB</span>
          </span>
        </div>
      </div>
      <div className="mt-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[13.5px] font-medium text-zinc-100">Hide names containing</span>
          <button onClick={() => update({ keywords: DEFAULT_KEYWORDS })} className="text-[12px] text-zinc-400 hover:text-white">
            Reset to defaults
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5 rounded-xl bg-white/[0.02] p-2.5 ring-1 ring-white/[0.06]">
          {filter.keywords.length === 0 && <span className="px-1 text-[12.5px] text-zinc-600">No words yet.</span>}
          {filter.keywords.map((k) => (
            <span key={k} className="flex h-7 items-center gap-1 rounded-full bg-white/[0.07] pl-3 pr-1 text-[12.5px] text-zinc-200">
              {k}
              <button
                aria-label={`Remove ${k}`}
                onClick={() => update({ keywords: filter.keywords.filter((x) => x !== k) })}
                className="flex size-5 items-center justify-center rounded-full text-zinc-500 hover:bg-white/10 hover:text-white"
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          <input value={word} onChange={(e) => setWord(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addWord()} placeholder="Add a word, e.g. 1080p" className={inputClass} />
          <Button onClick={addWord} disabled={!word.trim()} icon={<Plus size={14} />}>
            Add
          </Button>
        </div>
        <p className="mt-2 text-[12px] text-zinc-500">Matched as whole words, ignoring capitals: “720p” hides “Show.720p.WEB” but not “x7200”.</p>
      </div>
    </div>
  );
}

// ---------------- Collections ----------------

function CollectionsSection() {
  const collections = useCollections();
  const games = useStore((s) => s.library?.games);
  const toast = useStore((s) => s.toast);
  const [name, setName] = useState("");
  const count = (id: string) => games?.filter((g) => !g.missing && g.collections.includes(id)).length ?? 0;
  const run = (p: Promise<unknown>) => p.catch((err) => toast(errorText(err), "error"));
  const create = () => {
    if (!name.trim()) return;
    run(api.createCollection(name.trim()));
    setName("");
  };

  return (
    <section>
      <h3 className="text-[14px] font-semibold">Collections</h3>
      <p className="mb-3 mt-0.5 text-[12.5px] text-zinc-500">
        Shown as tabs above your library. Add games from a game’s page or by right-clicking a cover. Deleting a collection never removes games.
      </p>
      <div className="overflow-hidden rounded-xl ring-1 ring-white/[0.07]">
        {collections.length === 0 && <p className="px-4 py-4 text-[13px] text-zinc-500">No collections yet.</p>}
        <AnimatePresence initial={false}>
          {collections.map((c) => (
            <motion.div
              key={c.id}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="border-b border-white/[0.05] last:border-b-0"
            >
              <CollectionRow id={c.id} name={c.name} count={count(c.id)} onRename={(n) => run(api.renameCollection(c.id, n))} onDelete={() => run(api.deleteCollection(c.id))} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      <div className="mt-3 flex gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} placeholder="New collection name" className={inputClass} />
        <Button onClick={create} disabled={!name.trim()} icon={<Plus size={14} />}>
          Create
        </Button>
      </div>
    </section>
  );
}

function CollectionRow({ name, count, onRename, onDelete }: { id: string; name: string; count: number; onRename: (n: string) => void; onDelete: () => void }) {
  const [text, setText] = useState(name);
  useEffect(() => setText(name), [name]);
  const save = () => {
    const t = text.trim();
    if (!t) setText(name);
    else if (t !== name) onRename(t);
  };
  return (
    <div className="flex items-center gap-3 px-3 py-2">
      <input
        value={text}
        aria-label="Collection name"
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className="min-w-0 flex-1 rounded-md bg-transparent px-1.5 py-1 text-[13.5px] text-zinc-100 outline-none ring-white/20 hover:bg-white/[0.04] focus:bg-white/[0.06] focus:ring-1"
      />
      <span className="shrink-0 text-[12px] text-zinc-500">
        {count} {count === 1 ? "game" : "games"}
      </span>
      <ConfirmButton variant="ghost" icon={<Trash2 size={14} />} confirmText="Click to delete" onConfirm={onDelete}>
        Delete
      </ConfirmButton>
    </div>
  );
}
