import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  EyeOff,
  FileCog,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Tags,
  Timer,
  Trash2,
  Unlink,
  Upload,
  Wand2,
} from "lucide-react";
import { api, errorText, mediaSrc, pickFile, pickFolder } from "../lib/api";
import { accentColors } from "../lib/color";
import { formatPlaytime, formatSize, splitList } from "../lib/format";
import type { ArtKind, ExeCandidate, Game } from "../lib/types";

type MatchHit = { source: "steam" | "launchbox"; id: number; name: string; sub: string; image?: string | null };
import { patchGame, useGame, useStore, type SettingsTab, useCollections } from "../store";
import { Button, Checkbox, ConfirmButton, Field, Modal, ModalHeader, Spinner, Toggle, inputBase, inputClass } from "./ui";

const TABS: { id: SettingsTab; label: string; icon: ReactNode }[] = [
  { id: "general", label: "General", icon: <FileCog size={16} /> },
  { id: "metadata", label: "Game info", icon: <Sparkles size={16} /> },
  { id: "artwork", label: "Artwork", icon: <ImageIcon size={16} /> },
  { id: "organise", label: "Organise", icon: <Tags size={16} /> },
];

export function GameSettings() {
  const settings = useStore((s) => s.settings);
  const close = useStore((s) => s.closeSettings);
  const game = useGame(settings?.id);
  return (
    <Modal open={!!settings && !!game} onClose={close} className="flex h-[min(720px,86vh)] w-[min(880px,92vw)] flex-col">
      {game && settings && <SettingsBody game={game} tab={settings.tab} onClose={close} />}
    </Modal>
  );
}

function SettingsBody({ game, tab, onClose }: { game: Game; tab: SettingsTab; onClose: () => void }) {
  const setTab = (t: SettingsTab) => useStore.setState({ settings: { id: game.id, tab: t } });
  return (
    <>
      <ModalHeader title={game.title} subtitle="Game settings" onClose={onClose} />
      <div className="flex min-h-0 flex-1">
        <nav className="w-[200px] shrink-0 space-y-0.5 border-r border-white/[0.06] p-3">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`relative flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13.5px] font-medium transition-colors ${
                tab === t.id ? "text-white" : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {tab === t.id && <motion.span layoutId="settings-tab" className="absolute inset-0 rounded-lg bg-white/[0.08]" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
              <span className="relative flex items-center gap-2.5">
                {t.icon}
                {t.label}
              </span>
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              initial={{ opacity: 0, x: 8 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -8 }}
              transition={{ duration: 0.18 }}
              className="space-y-8 p-6"
            >
              {tab === "general" && <GeneralTab game={game} />}
              {tab === "metadata" && <MetadataTab game={game} />}
              {tab === "artwork" && <ArtworkTab game={game} />}
              {tab === "organise" && <OrganiseTab game={game} />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </>
  );
}

function Section({ title, description, children, action }: { title: string; description?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex items-end justify-between gap-4">
        <div>
          <h3 className="text-[14px] font-semibold">{title}</h3>
          {description && <p className="mt-0.5 text-[12.5px] text-zinc-500">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function useAsync() {
  const toast = useStore((s) => s.toast);
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<unknown>, success?: string) => {
    setBusy(key);
    try {
      await fn();
      if (success) toast(success);
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}

// ---------------- General ----------------

function GeneralTab({ game }: { game: Game }) {
  const [title, setTitle] = useState(game.title);
  const [exes, setExes] = useState<ExeCandidate[] | null>(null);
  const { busy, run } = useAsync();

  useEffect(() => setTitle(game.title), [game.title]);
  useEffect(() => {
    api.listExes(game.id).then(setExes).catch(() => setExes([]));
  }, [game.id, game.folder]);

  const saveTitle = () => {
    if (title.trim() && title.trim() !== game.title) patchGame(game.id, { title: title.trim() });
  };
  const chooseExe = (path: string) => run("exe", () => patchGame(game.id, { exe: path }), "Exe updated");
  const browse = async () => {
    const file = await pickFile({
      title: game.manual ? "Choose the game's .exe or .cmd" : "Choose the game's exe",
      name: game.manual ? "Programs and scripts" : "Programs",
      extensions: game.manual ? ["exe", "cmd"] : ["exe"],
      defaultPath: game.folder,
    });
    if (file) chooseExe(file);
  };
  const changeFolder = () =>
    run("folder", async () => {
      const folder = await pickFolder(`Choose the folder for ${game.title}`);
      if (!folder) return;
      await api.setFolder(game.id, folder);
      useStore.getState().toast("Game folder updated");
    });
  const exeLocked = game.locked.includes("exe");

  return (
    <>
      <Section title="Name" description="Shown on the card and the game page.">
        <input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={saveTitle} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} className={inputClass} />
      </Section>

      <Section
        title="Executable"
        description={exeLocked ? "You picked this exe yourself, so scans won't change it." : "Picked automatically. Uninstallers, installers and crash handlers are always skipped."}
        action={
          <div className="flex gap-2">
            {exeLocked && (
              <Button size="sm" variant="ghost" icon={busy === "auto" ? <Spinner /> : <Wand2 size={14} />} onClick={() => run("auto", () => api.resetExe(game.id), "Exe chosen automatically")}>
                Auto-detect
              </Button>
            )}
            <Button size="sm" icon={<FolderOpen size={14} />} onClick={browse}>
              Browse…
            </Button>
          </div>
        }
      >
        <div className="overflow-hidden rounded-xl ring-1 ring-white/[0.07]">
          {exes == null ? (
            <div className="flex items-center gap-2 px-4 py-4 text-[13px] text-zinc-500">
              <Spinner /> Looking for exe files…
            </div>
          ) : exes.length === 0 ? (
            <div className="px-4 py-4 text-[13px] text-zinc-500">No exe files found in this folder. Use Browse to pick one.</div>
          ) : (
            <div className="max-h-[260px] divide-y divide-white/[0.05] overflow-y-auto">
              {exes.map((c, i) => {
                const selected = game.exe?.toLowerCase() === c.path.toLowerCase();
                return (
                  <button
                    key={c.path}
                    onClick={() => !selected && chooseExe(c.path)}
                    className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors ${selected ? "bg-white/[0.06]" : "hover:bg-white/[0.03]"}`}
                  >
                    <span className={`flex size-4 shrink-0 items-center justify-center rounded-full ${selected ? "bg-white text-zinc-950" : "ring-1 ring-inset ring-white/20"}`}>
                      {selected && <Check size={11} strokeWidth={3.5} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-[13px] ${c.blocked ? "text-zinc-500" : "text-zinc-100"}`}>{c.relative}</span>
                      <span className="text-[11.5px] text-zinc-500">{formatSize(c.size)}</span>
                    </span>
                    {i === 0 && !c.blocked && <Tag tone="good">Best match</Tag>}
                    {c.blocked && <Tag>Skipped</Tag>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {game.exe && !exes?.some((c) => c.path.toLowerCase() === game.exe!.toLowerCase()) && exes != null && (
          <p className="mt-2 truncate text-[12.5px] text-zinc-400">
            Current: <span className="text-zinc-200">{game.exe}</span>
          </p>
        )}
      </Section>

      <Section title="Folder" description="Moved the game, or want to use a different version? Point it at the new folder. Playtime and game info are kept.">
        <div className="flex items-center gap-3 rounded-xl bg-white/[0.03] px-4 py-3 ring-1 ring-white/[0.06]">
          <span className="min-w-0 flex-1 truncate text-[13px] text-zinc-300 selectable">{game.folder}</span>
          <Button size="sm" variant="ghost" icon={<FolderOpen size={14} />} onClick={() => api.openFolder(game.folder)}>
            Open
          </Button>
          <Button size="sm" disabled={busy === "folder"} icon={busy === "folder" ? <Spinner /> : null} onClick={changeFolder}>
            Change…
          </Button>
        </div>
      </Section>

      <PlaytimeEditor game={game} />
      <SizeEditor game={game} />
    </>
  );
}

function Tag({ children, tone }: { children: ReactNode; tone?: "good" }) {
  return (
    <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium ${tone === "good" ? "bg-emerald-500/15 text-emerald-300" : "bg-white/[0.06] text-zinc-500"}`}>{children}</span>
  );
}

// ---------------- Metadata ----------------

function MetadataTab({ game }: { game: Game }) {
  const { busy, run } = useAsync();
  const [query, setQuery] = useState(game.meta.name ?? game.title);
  const [results, setResults] = useState<MatchHit[] | null>(null);
  const launchboxOn = useStore((s) => s.library?.settings.launchbox ?? true);
  const [form, setForm] = useState(() => formFrom(game));
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!dirty) setForm(formFrom(game));
  }, [game, dirty]);

  const search = () =>
    run("search", async () => {
      const [steam, lb] = await Promise.all([api.searchSteam(query), launchboxOn ? api.searchLaunchbox(query).catch(() => []) : []]);
      setResults([
        ...steam.map((r): MatchHit => ({ source: "steam", id: r.appId, name: r.name, sub: `Steam app ${r.appId}`, image: r.image })),
        ...lb.map((r): MatchHit => ({ source: "launchbox", id: r.id, name: r.name, sub: `LaunchBox · ${r.platform}${r.year ? ` · ${r.year}` : ""}`, image: r.image })),
      ]);
    });
  const update = (k: Exclude<keyof typeof form, "genres">, v: string) => {
    setForm({ ...form, [k]: v });
    setDirty(true);
  };
  const save = () =>
    run(
      "save",
      async () => {
        await patchGame(game.id, {
          description: form.description,
          developers: splitList(form.developers),
          publishers: splitList(form.publishers),
          releaseDate: form.releaseDate,
          genres: form.genres,
        });
        setDirty(false);
      },
      "Game info saved",
    );

  const statusText: Record<Game["metaStatus"], string> = {
    matched: `Matched on ${game.meta.launchboxId ? "LaunchBox" : "Steam"}: ${game.meta.name ?? game.title}`,
    pending: "Looking for this game…",
    notFound: "No match found automatically.",
    error: "Couldn't reach Steam last time. Try refreshing.",
    unlinked: "Store info removed. Search below to match it again.",
  };

  return (
    <>
      <Section
        title="Store match"
        description={statusText[game.metaStatus]}
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" icon={busy === "refresh" ? <Spinner /> : <RefreshCw size={14} />} onClick={() => run("refresh", () => api.refreshMetadata(game.id), "Game info refreshed")}>
              Refresh
            </Button>
            {game.metaStatus === "matched" && (
              <ConfirmButton variant="ghost" icon={<Unlink size={14} />} confirmText="Click to confirm" onConfirm={() => run("unlink", () => api.unlinkMetadata(game.id), "Store info removed")}>
                Remove
              </ConfirmButton>
            )}
          </div>
        }
      >
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search()} placeholder={launchboxOn ? "Search Steam and LaunchBox for the right game" : "Search Steam for the right game"} className={`${inputClass} pl-9`} />
          </div>
          <Button onClick={search} disabled={!query.trim()} icon={busy === "search" ? <Spinner /> : null}>
            Search
          </Button>
        </div>
        <AnimatePresence>
          {results && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
              <div className="mt-3 max-h-[280px] divide-y divide-white/[0.05] overflow-y-auto rounded-xl ring-1 ring-white/[0.07]">
                {results.length === 0 && <div className="px-4 py-4 text-[13px] text-zinc-500">Nothing found. Try a shorter name.</div>}
                {results.map((r) => {
                  const current = r.id === (r.source === "steam" ? game.meta.steamAppId : game.meta.launchboxId);
                  const key = `${r.source}${r.id}`;
                  return (
                    <div key={key} className="flex items-center gap-3 px-3 py-2">
                      {r.image ? (
                        <img src={r.image} alt="" className={`h-[38px] shrink-0 rounded-md bg-white/5 ${r.source === "steam" ? "w-[102px] object-cover" : "w-[102px] object-contain"}`} />
                      ) : (
                        <div className="h-[38px] w-[102px] shrink-0 rounded-md bg-white/5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium">{r.name}</div>
                        <div className="truncate text-[11.5px] text-zinc-500">{r.sub}</div>
                      </div>
                      {current ? (
                        <Tag tone="good">Current</Tag>
                      ) : (
                        <Button
                          size="sm"
                          variant="primary"
                          icon={busy === `m${key}` ? <Spinner /> : <Link2 size={13} />}
                          disabled={busy != null}
                          onClick={() =>
                            run(
                              `m${key}`,
                              async () => {
                                await (r.source === "steam" ? api.setMatch(game.id, r.id) : api.setLaunchboxMatch(game.id, r.id));
                                setResults(null);
                                setDirty(false);
                              },
                              "Matched. Artwork and trailers updated.",
                            )
                          }
                        >
                          Use this
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </Section>

      <Section title="Details" description="Edits you make here are kept when the info is refreshed.">
        <div className="space-y-4">
          <Field label="Description">
            <textarea value={form.description} onChange={(e) => update("description", e.target.value)} rows={4} className={`${inputClass} resize-none leading-relaxed`} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Developer" hint="Separate several with commas">
              <input value={form.developers} onChange={(e) => update("developers", e.target.value)} className={inputClass} />
            </Field>
            <Field label="Publisher">
              <input value={form.publishers} onChange={(e) => update("publishers", e.target.value)} className={inputClass} />
            </Field>
            <Field label="Release date">
              <input value={form.releaseDate} onChange={(e) => update("releaseDate", e.target.value)} placeholder="e.g. Mar 21, 2019" className={inputClass} />
            </Field>
          </div>
          <Field label="Genres" hint="Pick as many as fit. Used by the library filters.">
            <GenrePicker
              value={form.genres}
              onChange={(genres) => {
                setForm({ ...form, genres });
                setDirty(true);
              }}
            />
          </Field>
          <div className="flex justify-end gap-2">
            {dirty && (
              <Button
                variant="ghost"
                onClick={() => {
                  setForm(formFrom(game));
                  setDirty(false);
                }}
              >
                Discard
              </Button>
            )}
            <Button variant="primary" disabled={!dirty} onClick={save} icon={busy === "save" ? <Spinner /> : null}>
              Save changes
            </Button>
          </div>
        </div>
      </Section>
    </>
  );
}

function formFrom(game: Game) {
  return {
    description: game.meta.description ?? "",
    developers: game.meta.developers.join(", "),
    publishers: game.meta.publishers.join(", "),
    releaseDate: game.meta.releaseDate ?? "",
    genres: game.meta.genres,
  };
}

// ---------------- Artwork ----------------

const ART: { kind: ArtKind; label: string; hint: string; box: string; fit: string }[] = [
  { kind: "cover", label: "Cover", hint: "Portrait, 600 × 900", box: "aspect-[2/3] w-[150px]", fit: "object-cover" },
  { kind: "hero", label: "Banner", hint: "Wide, 1920 × 620", box: "aspect-[3.1/1] flex-1", fit: "object-cover" },
  { kind: "logo", label: "Logo", hint: "Transparent PNG", box: "aspect-[2.2/1] w-[220px]", fit: "object-contain p-3" },
];

function ArtworkTab({ game }: { game: Game }) {
  return (
    <>
      <AccentPicker game={game} />
      {ART.map((a) => (
        <ArtSlot key={a.kind} game={game} {...a} />
      ))}
    </>
  );
}

function ArtSlot({ game, kind, label, hint, box, fit }: { game: Game; kind: ArtKind; label: string; hint: string; box: string; fit: string }) {
  const { busy, run } = useAsync();
  const [url, setUrl] = useState("");
  const [showUrl, setShowUrl] = useState(false);
  const src = mediaSrc(game.art[kind] ?? (kind === "hero" ? game.art.header : null));
  const custom = game.locked.includes(kind);

  const chooseFile = async () => {
    const file = await pickFile({ title: `Choose a ${label.toLowerCase()} image`, name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] });
    if (file) run("set", () => api.setArt(game.id, kind, file), `${label} updated`);
  };
  const useUrl = () => {
    if (!url.trim()) return;
    run(
      "set",
      async () => {
        await api.setArt(game.id, kind, url.trim());
        setUrl("");
        setShowUrl(false);
      },
      `${label} updated`,
    );
  };

  return (
    <Section title={label} description={hint}>
      <div className="flex items-start gap-5">
        <div
          className={`relative shrink-0 overflow-hidden rounded-xl ring-1 ring-white/[0.08] ${box}`}
          style={kind === "logo" ? { background: "repeating-conic-gradient(#1c1c21 0% 25%, #141418 0% 50%) 50% / 16px 16px" } : { background: "#141418" }}
        >
          {src ? <img key={src} src={src} alt="" className={`absolute inset-0 h-full w-full ${fit}`} /> : <div className="absolute inset-0 flex items-center justify-center text-[12px] text-zinc-600">No image</div>}
          {busy === "set" && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/50">
              <Spinner size={18} />
            </div>
          )}
        </div>
        <div className="flex min-w-[180px] flex-col gap-2">
          <Button size="sm" icon={<Upload size={14} />} onClick={chooseFile}>
            Choose file…
          </Button>
          <Button size="sm" icon={<Link2 size={14} />} onClick={() => setShowUrl((s) => !s)}>
            From link
          </Button>
          {custom && (
            <Button size="sm" variant="ghost" icon={busy === "reset" ? <Spinner /> : <RotateCcw size={14} />} onClick={() => run("reset", () => api.resetArt(game.id, kind), `${label} reset`)}>
              Use default
            </Button>
          )}
          <AnimatePresence>
            {showUrl && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                <div className="flex gap-1.5 pt-1">
                  <input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && useUrl()} placeholder="https://…" className={`${inputClass} py-1.5`} />
                  <Button size="sm" variant="primary" onClick={useUrl}>
                    Use
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </Section>
  );
}

// ---------------- Organise ----------------

function OrganiseTab({ game }: { game: Game }) {
  const collections = useCollections();
  const toast = useStore((s) => s.toast);
  const [name, setName] = useState("");
  const toggle = (id: string) => {
    const next = game.collections.includes(id) ? game.collections.filter((c) => c !== id) : [...game.collections, id];
    patchGame(game.id, { collections: next });
  };
  const create = async () => {
    const n = name.trim();
    if (!n) return;
    setName("");
    try {
      const c = await api.createCollection(n);
      await patchGame(game.id, { collections: [...game.collections, c.id] });
    } catch (err) {
      toast(errorText(err), "error");
    }
  };
  return (
    <>
      <Section title="Library">
        <div className="divide-y divide-white/[0.05] rounded-xl bg-white/[0.02] px-4 ring-1 ring-white/[0.06]">
          <Toggle checked={game.favorite} onChange={(v) => patchGame(game.id, { favorite: v })} label="Favorite" hint="Shown in the Favorites tab." />
          <Toggle
            checked={game.hidden}
            onChange={(v) => patchGame(game.id, { hidden: v })}
            label="Hide from library"
            hint="Hidden games only show when “Show hidden games” is on in Filters."
          />
        </div>
      </Section>
      <Section title="Collections" description="Group games your own way. Collections show as tabs above the library.">
        <div className="rounded-xl bg-white/[0.02] p-1.5 ring-1 ring-white/[0.06]">
          {collections.length === 0 && <p className="px-2.5 py-2 text-[13px] text-zinc-500">No collections yet. Create one below.</p>}
          {collections.map((c) => (
            <Checkbox key={c.id} checked={game.collections.includes(c.id)} onChange={() => toggle(c.id)} label={c.name} />
          ))}
        </div>
        <div className="mt-3 flex gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} placeholder="New collection name" className={inputClass} />
          <Button onClick={create} disabled={!name.trim()}>
            Create
          </Button>
        </div>
      </Section>
      {game.hidden && (
        <div className="flex items-center gap-2 text-[12.5px] text-zinc-500">
          <EyeOff size={14} /> This game is hidden.
        </div>
      )}
      {game.manual ? (
        <Section title="Remove" description="Takes this game out of the launcher. Its files, saves and install are not touched.">
          <ConfirmButton
            icon={<Trash2 size={14} />}
            confirmText="Click again to remove"
            onConfirm={async () => {
              try {
                await api.removeGame(game.id);
                useStore.getState().closeSettings();
                useStore.getState().openDetail(null);
                toast(`Removed ${game.title}`);
              } catch (err) {
                toast(errorText(err), "error");
              }
            }}
          >
            Remove from library
          </ConfirmButton>
        </Section>
      ) : (
        <Section title="Remove" description="This game was found in one of your game folders, so it comes back on every scan. Hide it above, or delete or move its folder to remove it.">
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => api.openFolder(game.root || game.folder)}>
            Open its folder
          </Button>
        </Section>
      )}
    </>
  );
}

// ---------------- Custom fields ----------------

function PlaytimeEditor({ game }: { game: Game }) {
  const toast = useStore((s) => s.toast);
  const [hours, setHours] = useState(String(Math.floor(game.playtimeSecs / 3600)));
  const [mins, setMins] = useState(String(Math.floor((game.playtimeSecs % 3600) / 60)));
  useEffect(() => {
    setHours(String(Math.floor(game.playtimeSecs / 3600)));
    setMins(String(Math.floor((game.playtimeSecs % 3600) / 60)));
  }, [game.playtimeSecs]);
  const secs = (Math.max(0, parseInt(hours) || 0) * 60 + Math.max(0, parseInt(mins) || 0)) * 60;
  const changed = Math.floor(secs / 60) !== Math.floor(game.playtimeSecs / 60);
  const save = async (value: number, message: string) => {
    try {
      await patchGame(game.id, { playtimeSecs: value });
      toast(message);
    } catch {
      /* patchGame already showed the error */
    }
  };
  return (
    <Section title="Playtime" description={`${formatPlaytime(game.playtimeSecs)} recorded. Change it to include time played elsewhere.`}>
      <div className="flex flex-wrap items-center gap-2">
        <input value={hours} onChange={(e) => setHours(e.target.value.replace(/\D/g, ""))} inputMode="numeric" aria-label="Hours" className={`${inputBase} w-20 text-right`} />
        <span className="text-[13px] text-zinc-400">hours</span>
        <input value={mins} onChange={(e) => setMins(e.target.value.replace(/\D/g, ""))} inputMode="numeric" aria-label="Minutes" className={`${inputBase} ml-2 w-20 text-right`} />
        <span className="text-[13px] text-zinc-400">minutes</span>
        <Button variant="primary" size="sm" className="ml-2" disabled={!changed} onClick={() => save(secs, "Playtime updated")}>
          Save
        </Button>
        <ConfirmButton variant="ghost" icon={<Timer size={14} />} confirmText="Click again to reset" onConfirm={() => save(0, "Playtime reset")}>
          Reset to 0
        </ConfirmButton>
      </div>
    </Section>
  );
}

function SizeEditor({ game }: { game: Game }) {
  const toast = useStore((s) => s.toast);
  const custom = game.locked.includes("size");
  const toGb = (b?: number | null) => (b == null ? "" : String(Math.round((b / 1024 ** 3) * 100) / 100));
  const [gb, setGb] = useState(toGb(game.installSize));
  useEffect(() => setGb(toGb(game.installSize)), [game.installSize]);
  const bytes = Math.round(Math.max(0, Number(gb.replace(",", ".")) || 0) * 1024 ** 3);
  const save = async (value: number, message: string) => {
    try {
      await patchGame(game.id, { installSize: value });
      toast(message);
    } catch {
      /* shown already */
    }
  };
  return (
    <Section
      title="Install size"
      description={custom ? "Set by you. Scans won’t change it." : `Measured from the game folder: ${formatSize(game.installSize)}. Set it yourself if that’s wrong (e.g. for emulated games).`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <input value={gb} onChange={(e) => setGb(e.target.value)} inputMode="decimal" aria-label="Install size in GB" className={`${inputBase} w-28 text-right`} />
        <span className="text-[13px] text-zinc-400">GB</span>
        <Button variant="primary" size="sm" className="ml-2" disabled={gb.trim() === "" || toGb(bytes) === toGb(game.installSize)} onClick={() => save(bytes, "Size updated")}>
          Save
        </Button>
        {custom && (
          <Button variant="ghost" size="sm" icon={<RotateCcw size={14} />} onClick={() => save(-1, "Measuring the folder again")}>
            Measure folder
          </Button>
        )}
      </div>
    </Section>
  );
}

const PRESET_COLOURS = ["#ef4444", "#f97316", "#f59e0b", "#eab308", "#84cc16", "#22c55e", "#14b8a6", "#06b6d4", "#3b82f6", "#6366f1", "#8b5cf6", "#d946ef", "#ec4899", "#a1a1aa"];

function AccentPicker({ game }: { game: Game }) {
  const toast = useStore((s) => s.toast);
  const custom = game.locked.includes("accent");
  const current = (game.accent ?? "#8b8bf5").toLowerCase();
  const preview = accentColors(game.accent);
  const pick = async (hex: string, message?: string) => {
    try {
      await patchGame(game.id, { accent: hex });
      if (message) toast(message);
    } catch {
      /* shown already */
    }
  };
  return (
    <Section title="Colour" description={custom ? "Picked by you. Used for the Play button and the glow on the game page." : "Taken from the cover art automatically. Pick your own to change it."}>
      <div className="flex flex-wrap items-center gap-2">
        {PRESET_COLOURS.map((c) => (
          <button
            key={c}
            aria-label={`Use colour ${c}`}
            onClick={() => pick(c)}
            className={`size-8 rounded-full transition-transform hover:scale-110 ${custom && current === c ? "ring-2 ring-white ring-offset-2 ring-offset-[#121215]" : "ring-1 ring-white/10"}`}
            style={{ background: c }}
          />
        ))}
        <label className="relative flex size-8 cursor-pointer items-center justify-center overflow-hidden rounded-full ring-1 ring-white/20" title="Any colour" style={{ background: "conic-gradient(red, yellow, lime, cyan, blue, magenta, red)" }}>
          <input type="color" value={current} onChange={(e) => pick(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Pick any colour" />
        </label>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <span className="flex h-9 items-center gap-2 rounded-lg px-4 text-[13px] font-semibold" style={{ background: preview.solid, color: preview.onSolid }}>
          ▶ Play
        </span>
        <span className="text-[12.5px] text-zinc-500">Preview</span>
        {custom && (
          <Button variant="ghost" size="sm" icon={<RotateCcw size={14} />} onClick={() => pick("", "Using the cover’s colour again")}>
            Use cover colour
          </Button>
        )}
      </div>
    </Section>
  );
}

const GENRES = [
  "Action", "Adventure", "RPG", "Strategy", "Simulation", "Sports", "Racing", "Casual", "Indie", "Puzzle", "Platformer", "Shooter",
  "Fighting", "Horror", "Survival", "Open World", "Sandbox", "Roguelike", "Metroidvania", "Party", "Co-op", "Multiplayer",
  "Massively Multiplayer", "Visual Novel", "Rhythm", "Stealth", "Card Game", "Arcade", "Retro", "Free to Play",
];

/** Multi-select genre chips, plus your own. */
function GenrePicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const games = useStore((s) => s.library?.games);
  const [custom, setCustom] = useState("");
  const all = useMemo(() => {
    const seen = new Map<string, string>();
    for (const g of [...GENRES, ...(games ?? []).flatMap((x) => x.meta.genres), ...value]) {
      const k = g.trim().toLowerCase();
      if (k && !seen.has(k)) seen.set(k, g.trim());
    }
    return [...seen.values()];
  }, [games, value]);
  const has = (g: string) => value.some((v) => v.toLowerCase() === g.toLowerCase());
  const toggle = (g: string) => onChange(has(g) ? value.filter((v) => v.toLowerCase() !== g.toLowerCase()) : [...value, g]);
  const addCustom = () => {
    const g = custom.trim();
    setCustom("");
    if (g && !has(g)) onChange([...value, g]);
  };
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {all.map((g) => (
          <button
            key={g}
            type="button"
            onClick={() => toggle(g)}
            className={`h-7 rounded-full px-3 text-[12.5px] font-medium transition-colors ${has(g) ? "bg-white text-zinc-950" : "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.1] hover:text-white"}`}
          >
            {g}
          </button>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <input value={custom} onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addCustom())} placeholder="Add your own genre" className={inputClass} />
        <Button onClick={addCustom} disabled={!custom.trim()} icon={<Plus size={14} />}>
          Add
        </Button>
      </div>
    </div>
  );
}
