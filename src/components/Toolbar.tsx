import { useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import {
  ArrowDownUp,
  Check,
  Ellipsis,
  FilePlus,
  FolderPlus,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { api, errorText, pickFolders } from "../lib/api";
import { activeFilterCount, FEATURE_GROUPS, SORT_LABELS, STATUSES, useStore, type PlayedFilter, type SortKey, useCollections } from "../store";
import { DownloadsButton } from "./Downloads";
import { Button, Chip, IconButton, MenuItem, MenuLabel, MenuSeparator, Popover, Spinner, Toggle } from "./ui";

export async function addFolders() {
  const paths = await pickFolders();
  for (const p of paths) {
    try {
      await api.addFolder(p);
    } catch (err) {
      useStore.getState().toast(errorText(err), "error");
    }
  }
}

export function Toolbar({ scrolled }: { scrolled: boolean }) {
  const status = useStore((s) => s.status);
  const busy = status.scanning || status.metaPending > 0;
  return (
    <div
      className={`sticky top-0 z-40 -mx-8 px-8 pb-4 pt-12 transition-[background-color,box-shadow,backdrop-filter] duration-300 ${
        scrolled ? "bg-bg/80 shadow-[0_1px_0_rgb(255_255_255/0.06)] backdrop-blur-xl" : "bg-transparent"
      }`}
    >
      <div className="flex items-center gap-3">
        <CollectionTabs />
        <div className="ml-auto flex items-center gap-1.5">
          <SearchBox />
          <FilterButton />
          <SortButton />
          <ViewButton />
          <DownloadsButton />
          <AddMenu />
          <IconButton label="Settings" onClick={() => useStore.getState().setAppSettings(true)}>
            <Settings2 size={17} />
          </IconButton>
          <Button variant="primary" className="ml-1.5" onClick={() => api.scan()} disabled={status.scanning} icon={busy ? <Spinner /> : <RefreshCw size={14} />}>
            {status.scanning ? "Scanning…" : status.metaPending > 0 ? `Fetching info (${status.metaPending})` : "Scan games"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function AddMenu() {
  return (
    <Popover
      width={288}
      trigger={(open, toggle) => (
        <IconButton label="Add games" active={open} onClick={toggle}>
          <Plus size={18} />
        </IconButton>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>Add games</MenuLabel>
          <MenuItem
            icon={<FolderPlus size={15} />}
            hint="Every folder inside it becomes a game. New ones are added automatically."
            onClick={() => {
              close();
              addFolders();
            }}
          >
            Add a games folder…
          </MenuItem>
          <MenuItem
            icon={<FilePlus size={15} />}
            hint="Pick one game's exe, from anywhere on your PC."
            onClick={() => {
              close();
              useStore.getState().setAddGame(true);
            }}
          >
            Add a single game…
          </MenuItem>
        </>
      )}
    </Popover>
  );
}

function CollectionTabs() {
  const collections = useCollections();
  const active = useStore((s) => s.collection);
  const setCollection = useStore((s) => s.setCollection);
  const toast = useStore((s) => s.toast);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");

  const startRename = (id: string, current: string) => {
    setRenaming(id);
    setRenameText(current);
  };
  const finishRename = async () => {
    const id = renaming;
    const text = renameText.trim();
    setRenaming(null);
    if (!id || !text) return;
    try {
      await api.renameCollection(id, text);
    } catch (err) {
      toast(errorText(err), "error");
    }
  };

  const create = async () => {
    const n = name.trim();
    setAdding(false);
    setName("");
    if (!n) return;
    try {
      const c = await api.createCollection(n);
      setCollection(c.id);
    } catch (err) {
      toast(errorText(err), "error");
    }
  };

  return (
    <div className="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto rounded-xl bg-white/[0.03] p-1 ring-1 ring-white/[0.05]">
      <Tab label="All" icon={<LayoutGrid size={14} />} active={active === "all"} onSelect={() => setCollection("all")} />
      <Tab label="Favorites" icon={<Star size={14} />} active={active === "favorites"} onSelect={() => setCollection("favorites")} />
      {collections.map((c) =>
        renaming === c.id ? (
          <input
            key={c.id}
            autoFocus
            value={renameText}
            onChange={(e) => setRenameText(e.target.value)}
            onBlur={finishRename}
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => {
              if (e.key === "Enter") finishRename();
              if (e.key === "Escape") setRenaming(null);
            }}
            className="h-8 w-40 shrink-0 rounded-lg bg-white/[0.06] px-2.5 text-[13px] outline-none ring-1 ring-inset ring-white/20"
          />
        ) : (
          <CollectionTab key={c.id} id={c.id} name={c.name} active={active === c.id} onSelect={() => setCollection(c.id)} onRename={() => startRename(c.id, c.name)} />
        ),
      )}
      {adding ? (
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={create}
          onKeyDown={(e) => {
            if (e.key === "Enter") create();
            if (e.key === "Escape") {
              setName("");
              setAdding(false);
            }
          }}
          placeholder="Collection name"
          className="h-8 w-40 rounded-lg bg-white/[0.06] px-2.5 text-[13px] outline-none ring-1 ring-inset ring-white/20 placeholder:text-zinc-500"
        />
      ) : (
        <button
          title="New collection"
          onClick={() => setAdding(true)}
          className="flex size-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          <Plus size={15} />
        </button>
      )}
    </div>
  );
}

function Tab({ label, icon, active, onSelect, children, onContextMenu }: { label: string; icon?: ReactNode; active: boolean; onSelect: () => void; children?: ReactNode; onContextMenu?: (e: React.MouseEvent) => void }) {
  return (
    <div className="relative flex h-8 shrink-0 items-center rounded-lg" onContextMenu={onContextMenu}>
      {active && (
        <motion.span layoutId="tab-pill" className="absolute inset-0 rounded-lg bg-white/[0.1] ring-1 ring-inset ring-white/[0.08]" transition={{ type: "spring", stiffness: 500, damping: 38 }} />
      )}
      <button
        onClick={onSelect}
        className={`relative flex h-full items-center gap-1.5 px-3 text-[13px] font-medium transition-colors ${active ? "text-white" : "text-zinc-400 hover:text-zinc-200"}`}
      >
        {icon}
        {label}
      </button>
      {children}
    </div>
  );
}

/** A collection's tab. The ⋯ button (or a right-click) opens Rename / Delete. */
function CollectionTab({ id, name, active, onSelect, onRename }: { id: string; name: string; active: boolean; onSelect: () => void; onRename: () => void }) {
  const [menu, setMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const setOpen = (v: boolean) => {
    setMenu(v);
    if (!v) setConfirmDelete(false);
  };
  return (
    <Popover
      align="left"
      width={232}
      open={menu}
      onOpenChange={setOpen}
      trigger={(open) => (
        <Tab
          label={name}
          active={active}
          onSelect={onSelect}
          onContextMenu={(e) => {
            e.preventDefault();
            setOpen(true);
          }}
        >
          {(active || open) && (
            <button
              title="Rename or delete this collection"
              aria-label={`Options for ${name}`}
              onClick={() => setOpen(!open)}
              className={`relative -ml-1.5 mr-1 flex size-6 items-center justify-center rounded-md transition-colors ${open ? "bg-white/15 text-white" : "text-zinc-400 hover:bg-white/10 hover:text-white"}`}
            >
              <Ellipsis size={15} />
            </button>
          )}
        </Tab>
      )}
    >
      {(close) => (
        <>
          <div className="truncate px-2.5 pb-1.5 pt-1 text-[12px] font-semibold text-zinc-400">{name}</div>
          <MenuItem
            icon={<Pencil size={14} />}
            onClick={() => {
              close();
              onRename();
            }}
          >
            Rename
          </MenuItem>
          <MenuItem
            danger
            icon={<Trash2 size={14} />}
            hint={confirmDelete ? "Your games stay in the library." : "Games stay in your library."}
            onClick={() => {
              if (!confirmDelete) return setConfirmDelete(true);
              close();
              api.deleteCollection(id).catch((err) => useStore.getState().toast(errorText(err), "error"));
            }}
          >
            {confirmDelete ? "Click again to delete" : "Delete collection"}
          </MenuItem>
        </>
      )}
    </Popover>
  );
}

function SearchBox() {
  const search = useStore((s) => s.search);
  const setSearch = useStore((s) => s.setSearch);
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const open = focused || search.length > 0;
  return (
    <motion.div
      animate={{ width: open ? 240 : 36 }}
      transition={{ type: "spring", stiffness: 420, damping: 36 }}
      className={`relative flex h-9 items-center overflow-hidden rounded-lg ${open ? "bg-white/[0.06] ring-1 ring-inset ring-white/[0.1]" : "hover:bg-white/[0.07]"}`}
      onClick={() => ref.current?.focus()}
    >
      <Search size={16} className="pointer-events-none absolute left-[10px] text-zinc-400" />
      <input
        ref={ref}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => e.key === "Escape" && (setSearch(""), ref.current?.blur())}
        placeholder="Search games"
        aria-label="Search games"
        className={`h-full w-full bg-transparent pl-9 pr-8 text-[13px] outline-none placeholder:text-zinc-500 ${open ? "" : "cursor-pointer"}`}
      />
      {search && (
        <button aria-label="Clear search" onClick={() => setSearch("")} className="absolute right-2 text-zinc-500 hover:text-white">
          <X size={14} />
        </button>
      )}
    </motion.div>
  );
}

function FilterButton() {
  const filters = useStore((s) => s.filters);
  const setFilters = useStore((s) => s.setFilters);
  const clearFilters = useStore((s) => s.clearFilters);
  const games = useStore((s) => s.library?.games);
  const count = activeFilterCount(filters);
  const genres = useMemo(() => {
    const set = new Set<string>();
    games?.forEach((g) => !g.missing && g.meta.genres.forEach((x) => set.add(x)));
    return [...set].sort();
  }, [games]);
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <Popover
      width={340}
      trigger={(open, t) => (
        <IconButton label="Filters" active={open || count > 0} onClick={t} className="relative">
          <SlidersHorizontal size={16} />
          {count > 0 && <span className="absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-white text-[10px] font-bold text-zinc-950">{count}</span>}
        </IconButton>
      )}
    >
      {() => (
        <div className="p-2">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[13px] font-semibold">Filters</span>
            {count > 0 && (
              <button onClick={clearFilters} className="text-[12px] text-zinc-400 hover:text-white">
                Clear all
              </button>
            )}
          </div>
          <MenuLabel>Played</MenuLabel>
          <div className="mb-3 flex gap-1 rounded-lg bg-white/[0.04] p-1">
            {(["all", "played", "unplayed"] as PlayedFilter[]).map((p) => (
              <button
                key={p}
                onClick={() => setFilters({ played: p })}
                className={`h-7 flex-1 rounded-md text-[12.5px] font-medium transition-colors ${filters.played === p ? "bg-white/[0.12] text-white" : "text-zinc-400 hover:text-zinc-200"}`}
              >
                {p === "all" ? "All" : p === "played" ? "Played" : "Never played"}
              </button>
            ))}
          </div>
          <MenuLabel>Status</MenuLabel>
          <div className="mb-3 flex flex-wrap gap-1.5 px-1">
            {[...STATUSES.map((s) => ({ id: s.id as string, label: s.label })), { id: "none", label: "No status" }].map((s) => (
              <Chip key={s.id} active={filters.statuses.includes(s.id)} onClick={() => setFilters({ statuses: toggle(filters.statuses, s.id) })}>
                {s.label}
              </Chip>
            ))}
          </div>
          <MenuLabel>Features</MenuLabel>
          <div className="mb-3 flex flex-wrap gap-1.5 px-1">
            {FEATURE_GROUPS.map((f) => (
              <Chip key={f.id} active={filters.features.includes(f.id)} onClick={() => setFilters({ features: toggle(filters.features, f.id) })}>
                {f.label}
              </Chip>
            ))}
          </div>
          {genres.length > 0 && (
            <>
              <MenuLabel>Genres</MenuLabel>
              <div className="mb-2 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto px-1">
                {genres.map((g) => (
                  <Chip key={g} active={filters.genres.includes(g)} onClick={() => setFilters({ genres: toggle(filters.genres, g) })}>
                    {g}
                  </Chip>
                ))}
              </div>
            </>
          )}
          <MenuSeparator />
          <div className="px-1">
            <Toggle checked={filters.showHidden} onChange={(v) => setFilters({ showHidden: v })} label="Show hidden games" />
          </div>
        </div>
      )}
    </Popover>
  );
}

/** Grid or list, and how big the covers are. */
function ViewButton() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const cardSize = useStore((s) => s.cardSize);
  const setCardSize = useStore((s) => s.setCardSize);
  return (
    <Popover
      width={240}
      trigger={(open, t) => (
        <IconButton label="View" active={open} onClick={t}>
          {view === "grid" ? <LayoutGrid size={16} /> : <List size={17} />}
        </IconButton>
      )}
    >
      {() => (
        <div className="p-2">
          <div className="flex gap-1 rounded-lg bg-white/[0.04] p-1">
            {(["grid", "list"] as const).map((v) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={`flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md text-[12.5px] font-medium transition-colors ${view === v ? "bg-white/[0.12] text-white" : "text-zinc-400 hover:text-zinc-200"}`}
              >
                {v === "grid" ? <LayoutGrid size={14} /> : <List size={15} />}
                {v === "grid" ? "Grid" : "List"}
              </button>
            ))}
          </div>
          <div className={`mt-4 px-1 transition-opacity ${view === "grid" ? "" : "pointer-events-none opacity-35"}`}>
            <div className="mb-2 flex items-center justify-between text-[12px] text-zinc-400">
              <span>Cover size</span>
              <button onClick={() => setCardSize(176)} className="text-zinc-500 hover:text-white">
                Reset
              </button>
            </div>
            <input
              type="range"
              min={130}
              max={280}
              step={2}
              value={cardSize}
              onChange={(e) => setCardSize(Number(e.target.value))}
              aria-label="Cover size"
              className="w-full accent-white"
            />
          </div>
        </div>
      )}
    </Popover>
  );
}

function SortButton() {
  const sort = useStore((s) => s.sort);
  const setSort = useStore((s) => s.setSort);
  return (
    <Popover
      width={210}
      trigger={(open, t) => (
        <button
          onClick={t}
          className={`flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 text-[13px] font-medium transition-colors ${open ? "bg-white/[0.12] text-white" : "text-zinc-300 hover:bg-white/[0.07] hover:text-white"}`}
        >
          <ArrowDownUp size={14} className="text-zinc-400" />
          {SORT_LABELS[sort]}
        </button>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>Sort by</MenuLabel>
          {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
            <MenuItem
              key={k}
              active={sort === k}
              onClick={() => {
                setSort(k);
                close();
              }}
              trailing={sort === k ? <Check size={14} /> : null}
            >
              {SORT_LABELS[k]}
            </MenuItem>
          ))}
        </>
      )}
    </Popover>
  );
}
