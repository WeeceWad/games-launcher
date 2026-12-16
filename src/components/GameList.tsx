import { memo } from "react";
import { motion } from "motion/react";
import { Play, Star, Wrench } from "lucide-react";
import { accentColors } from "../lib/color";
import { formatPlaytime, formatSize, relativeTime } from "../lib/format";
import type { Game } from "../lib/types";
import { launchGame, useStore } from "../store";
import { Cover } from "./Cover";
import { RatingBadge, StatusDot, statusInfo } from "./StatusRating";

const ease = [0.16, 1, 0.3, 1] as const;
// Same columns for the header and every row; the less important ones drop out on narrow windows
const COLS = "grid grid-cols-[44px_minmax(0,1fr)_120px_56px_110px_120px_80px_40px] items-center gap-4 max-[1200px]:grid-cols-[44px_minmax(0,1fr)_120px_56px_110px_40px]";
const WIDE_ONLY = "max-[1200px]:hidden";

export function GameList({ games }: { games: Game[] }) {
  return (
    <div>
      <div className={`${COLS} px-3 pb-2 text-[11px] font-medium uppercase tracking-wider text-zinc-600`}>
        <span />
        <span>Name</span>
        <span>Status</span>
        <span>Rating</span>
        <span className="text-right">Playtime</span>
        <span className={`text-right ${WIDE_ONLY}`}>Last played</span>
        <span className={`text-right ${WIDE_ONLY}`}>Size</span>
        <span />
      </div>
      <div className="space-y-0.5">
        {games.map((g, i) => (
          <Row key={g.id} game={g} index={i} />
        ))}
      </div>
    </div>
  );
}

const Row = memo(function Row({ game, index }: { game: Game; index: number }) {
  const running = useStore((s) => s.status.running[game.id] != null);
  const openDetail = useStore((s) => s.openDetail);
  const openMenu = useStore((s) => s.openMenu);
  const accent = accentColors(game.accent);
  const status = statusInfo(game.status);

  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease, delay: Math.min(index, 20) * 0.012, layout: { type: "spring", stiffness: 420, damping: 40 } }}
      onClick={() => openDetail(game.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(game.id, e.clientX, e.clientY);
      }}
      className={`${COLS} group cursor-pointer rounded-xl px-3 py-2 transition-colors hover:bg-white/[0.04]`}
    >
      <div className="relative h-[60px] w-[40px] overflow-hidden rounded-md bg-surface ring-1 ring-white/[0.06]">
        <Cover game={game} small />
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate text-[14px] font-medium text-zinc-100">{game.title}</span>
          {game.favorite && <Star size={12} className="shrink-0 fill-amber-300 text-amber-300" />}
          {running && <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-px text-[10.5px] font-semibold text-emerald-300">Playing</span>}
        </div>
        <div className="mt-0.5 truncate text-[12px] text-zinc-500">{game.meta.genres.slice(0, 3).join(" · ") || " "}</div>
      </div>
      <div className="flex items-center gap-2 text-[12.5px] text-zinc-400">
        <StatusDot status={game.status} />
        {status?.label ?? <span className="text-zinc-700">—</span>}
      </div>
      <div className="text-[12.5px] text-zinc-400">{game.rating ? <RatingBadge rating={game.rating} /> : <span className="text-zinc-700">—</span>}</div>
      <div className="text-right text-[12.5px] tabular-nums text-zinc-400">{formatPlaytime(game.playtimeSecs)}</div>
      <div className={`text-right text-[12.5px] text-zinc-500 ${WIDE_ONLY}`}>{game.lastPlayed ? relativeTime(game.lastPlayed) : "Never"}</div>
      <div className={`text-right text-[12.5px] tabular-nums text-zinc-500 ${WIDE_ONLY}`}>{formatSize(game.installSize)}</div>
      <div className="flex justify-end">
        <button
          type="button"
          aria-label={game.exe ? `Play ${game.title}` : "Choose the exe"}
          title={game.exe ? "Play" : "Choose the exe"}
          disabled={running}
          onClick={(e) => {
            e.stopPropagation();
            launchGame(game.id);
          }}
          className="flex size-8 items-center justify-center rounded-full opacity-0 transition-all duration-200 hover:scale-110 group-hover:opacity-100 disabled:opacity-0"
          style={{ background: accent.solid, color: accent.onSolid }}
        >
          {game.exe ? <Play size={13} className="ml-0.5 fill-current" /> : <Wrench size={13} />}
        </button>
      </div>
    </motion.div>
  );
});
