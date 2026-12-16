import { useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { FolderPlus, Play, SearchX } from "lucide-react";
import { mediaSrc } from "../lib/api";
import { accentColors } from "../lib/color";
import { formatPlaytime, lastPlayedText } from "../lib/format";
import type { Game } from "../lib/types";
import { activeFilterCount, launchGame, useStore, useVisibleGames } from "../store";
import { GameCard } from "./GameCard";
import { GameList } from "./GameList";
import { Toolbar, addFolders } from "./Toolbar";
import { Logo } from "./TitleBar";
import { Button, Spinner } from "./ui";

const ease = [0.16, 1, 0.3, 1] as const;

export function LibraryView() {
  const library = useStore((s) => s.library);
  const status = useStore((s) => s.status);
  const collection = useStore((s) => s.collection);
  const search = useStore((s) => s.search);
  const filters = useStore((s) => s.filters);
  const games = useVisibleGames();
  const view = useStore((s) => s.view);
  const cardSize = useStore((s) => s.cardSize);
  const [scrolled, setScrolled] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  const recent = useMemo(
    () =>
      (library?.games ?? [])
        .filter((g) => !g.missing && !g.hidden && g.lastPlayed)
        .sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))
        .slice(0, 4),
    [library],
  );

  if (!library) return null;
  const noFolders = library.folders.length === 0;
  const totalVisible = library.games.filter((g) => !g.missing && !g.hidden).length;
  const browsing = collection === "all" && !search && activeFilterCount(filters) === 0;

  return (
    <div ref={scroller} className="h-full overflow-y-auto overflow-x-hidden" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 8)}>
      <div className="mx-auto max-w-[1800px] px-8 pb-16">
        <Toolbar scrolled={scrolled} />

        {noFolders ? (
          <Welcome />
        ) : (
          <>
            {browsing && recent.length > 0 && <ContinueRow games={recent} />}

            <div className="mb-4 mt-2 flex items-baseline gap-3">
              <h2 className="text-[15px] font-semibold tracking-tight">{browsing ? "Library" : collectionTitle(collection, library.collections)}</h2>
              <span className="text-[13px] text-zinc-500">
                {games.length} {games.length === 1 ? "game" : "games"}
              </span>
            </div>

            {games.length === 0 ? (
              totalVisible === 0 && status.scanning ? (
                <div className="flex items-center gap-3 py-24 justify-center text-zinc-400 text-[14px]">
                  <Spinner size={18} /> Looking for games…
                </div>
              ) : (
                <NothingHere empty={totalVisible === 0} />
              )
            ) : (
              view === "list" ? (
                <GameList games={games} />
              ) : (
                <div className="grid gap-x-5 gap-y-6" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${cardSize}px, 1fr))` }}>
                  <AnimatePresence mode="popLayout" initial={true}>
                    {games.map((g, i) => (
                      <GameCard key={g.id} game={g} index={i} />
                    ))}
                  </AnimatePresence>
                </div>
              )
            )}
          </>
        )}
      </div>
    </div>
  );
}

function collectionTitle(id: string, collections: { id: string; name: string }[]) {
  if (id === "all") return "Results";
  if (id === "favorites") return "Favorites";
  return collections.find((c) => c.id === id)?.name ?? "Collection";
}

function ContinueRow({ games }: { games: Game[] }) {
  return (
    <section className="mb-10 mt-2">
      <h2 className="mb-4 text-[15px] font-semibold tracking-tight">Continue playing</h2>
      <div className="grid gap-5" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}>
        {games.map((g, i) => (
          <ContinueCard key={g.id} game={g} index={i} />
        ))}
      </div>
    </section>
  );
}

function ContinueCard({ game, index }: { game: Game; index: number }) {
  const openDetail = useStore((s) => s.openDetail);
  const openMenu = useStore((s) => s.openMenu);
  const running = useStore((s) => s.status.running[game.id] != null);
  const accent = accentColors(game.accent);
  const bg = mediaSrc(game.art.hero) ?? mediaSrc(game.art.header) ?? mediaSrc(game.art.cover);
  const logo = mediaSrc(game.art.logo);
  const [logoFailed, setLogoFailed] = useState(false);
  const [bgLoaded, setBgLoaded] = useState(false);

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.55, ease, delay: index * 0.05 }}
      whileHover={{ y: -4 }}
      onClick={() => openDetail(game.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(game.id, e.clientX, e.clientY);
      }}
      className="group relative aspect-[16/7] cursor-pointer overflow-hidden rounded-2xl bg-surface ring-1 ring-white/[0.07] transition-shadow duration-300 hover:shadow-[0_24px_50px_-20px_var(--glow)]"
      style={{ ["--glow" as string]: accent.glow }}
    >
      {bg ? (
        <img
          src={bg}
          alt=""
          onLoad={() => setBgLoaded(true)}
          className={`absolute inset-0 h-full w-full object-cover transition-[transform,opacity] duration-700 ease-out-expo group-hover:scale-[1.04] ${bgLoaded ? "opacity-100" : "opacity-0"}`}
        />
      ) : (
        <div className="absolute inset-0" style={{ background: `linear-gradient(135deg, ${accent.solid}, #09090b)` }} />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/40 to-transparent" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />

      <div className="absolute inset-0 flex flex-col justify-end p-5">
        {logo && !logoFailed ? (
          <img src={logo} alt={game.title} onError={() => setLogoFailed(true)} className="mb-3 max-h-14 max-w-[55%] origin-bottom-left object-contain object-left drop-shadow-[0_4px_20px_rgb(0_0_0/0.6)]" />
        ) : (
          <div className="mb-2 max-w-[70%] text-[20px] font-bold leading-tight tracking-tight" style={{ textWrap: "balance" }}>
            {game.title}
          </div>
        )}
        <div className="flex items-center gap-2 text-[12.5px] text-white/65">
          {running ? <span className="font-medium text-emerald-400">Playing now</span> : <span>Last played {lastPlayedText(game.lastPlayed)}</span>}
          <span className="text-white/25">•</span>
          <span>{formatPlaytime(game.playtimeSecs)}</span>
        </div>
      </div>

      <button
        type="button"
        aria-label={`Play ${game.title}`}
        disabled={running}
        onClick={(e) => {
          e.stopPropagation();
          launchGame(game.id);
        }}
        className="absolute bottom-5 right-5 flex h-10 translate-y-2 items-center gap-2 rounded-full px-4 text-[13px] font-semibold opacity-0 shadow-xl transition-all duration-300 ease-out-expo hover:scale-105 group-hover:translate-y-0 group-hover:opacity-100 disabled:opacity-0"
        style={{ background: accent.solid, color: accent.onSolid }}
      >
        <Play size={14} className="fill-current" /> Play
      </button>
    </motion.div>
  );
}

function Welcome() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.7, ease }}
      className="relative mx-auto mt-10 flex max-w-2xl flex-col items-center overflow-hidden rounded-3xl px-10 py-20 text-center ring-1 ring-white/[0.06]"
      style={{ background: "radial-gradient(100% 70% at 50% 0%, rgb(255 255 255 / 0.07), transparent 70%), #0d0d10" }}
    >
      <Logo size={56} />
      <h1 className="mt-8 text-[32px] font-semibold tracking-tight">Add your games folder</h1>
      <p className="mt-3 max-w-md text-[15px] leading-relaxed text-zinc-400">
        Pick the folder where your games live. Every folder inside it becomes a game, ready to play. New games you add there show up on their own.
      </p>
      <Button variant="primary" className="mt-8 h-11 px-5 text-[14px]" icon={<FolderPlus size={17} />} onClick={addFolders}>
        Choose folder
      </Button>
      <p className="mt-4 text-[12.5px] text-zinc-500">
        You can add more than one folder, or{" "}
        <button onClick={() => useStore.getState().setAddGame(true)} className="text-zinc-300 underline-offset-2 hover:text-white hover:underline">
          add a single game
        </button>
        .
      </p>
    </motion.div>
  );
}

function NothingHere({ empty }: { empty: boolean }) {
  const clearFilters = useStore((s) => s.clearFilters);
  const setCollection = useStore((s) => s.setCollection);
  if (empty) {
    return (
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col items-center py-24 text-center">
        <div className="flex size-14 items-center justify-center rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.06]">
          <FolderPlus size={24} className="text-zinc-500" />
        </div>
        <p className="mt-5 text-[15px] font-medium">No games found yet</p>
        <p className="mt-1.5 max-w-sm text-[13.5px] text-zinc-500">
          Each folder inside your games folder becomes a game, as long as it has an exe in it. New ones appear here on their own.
        </p>
        <Button variant="secondary" className="mt-5" icon={<FolderPlus size={15} />} onClick={addFolders}>
          Add another folder
        </Button>
      </motion.div>
    );
  }
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col items-center py-24 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl bg-white/[0.04] ring-1 ring-white/[0.06]">
        <SearchX size={24} className="text-zinc-500" />
      </div>
      <p className="mt-5 text-[15px] font-medium">No games here</p>
      <p className="mt-1.5 text-[13.5px] text-zinc-500">Try a different search, filter or collection.</p>
      <Button
        variant="secondary"
        className="mt-5"
        onClick={() => {
          clearFilters();
          setCollection("all");
        }}
      >
        Show all games
      </Button>
    </motion.div>
  );
}
