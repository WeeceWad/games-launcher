import { memo, useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { Clock, Play, Star, Wrench } from "lucide-react";
import { accentColors } from "../lib/color";
import { formatPlaytime } from "../lib/format";
import type { Game } from "../lib/types";
import { launchGame, useStore } from "../store";
import { Cover } from "./Cover";
import { HlsVideo } from "./HlsVideo";
import { RatingBadge, StatusDot, statusInfo } from "./StatusRating";

const ease = [0.16, 1, 0.3, 1] as const;
const PREVIEW_DELAY = 700;

export const GameCard = memo(function GameCard({ game, index }: { game: Game; index: number }) {
  const running = useStore((s) => s.status.running[game.id] != null);
  const openDetail = useStore((s) => s.openDetail);
  const openMenu = useStore((s) => s.openMenu);
  const [hover, setHover] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const accent = accentColors(game.accent);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const enter = () => {
    setHover(true);
    if (game.meta.previewVideo) {
      timer.current = window.setTimeout(() => setShowVideo(true), PREVIEW_DELAY);
    }
  };
  const leave = () => {
    setHover(false);
    window.clearTimeout(timer.current);
    setShowVideo(false);
    setVideoReady(false);
  };

  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.94, transition: { duration: 0.18 } }}
      transition={{ duration: 0.5, ease, delay: Math.min(index, 30) * 0.018, layout: { type: "spring", stiffness: 420, damping: 40 } }}
    >
      <motion.div
        onHoverStart={enter}
        onHoverEnd={leave}
        whileHover={{ y: -6, scale: 1.035 }}
        whileTap={{ scale: 0.985 }}
        transition={{ type: "spring", stiffness: 400, damping: 28 }}
        onClick={() => openDetail(game.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu(game.id, e.clientX, e.clientY);
        }}
        className="group relative aspect-[2/3] cursor-pointer overflow-hidden rounded-xl bg-surface ring-1 ring-white/[0.06] transition-shadow duration-300"
        style={{
          boxShadow: hover ? `0 26px 50px -18px ${accent.glow}, 0 0 0 1px rgb(255 255 255 / 0.1)` : "0 10px 30px -14px rgb(0 0 0 / 0.7)",
        }}
      >
        <Cover game={game} />

        {showVideo && game.meta.previewVideo && (
          <HlsVideo
            src={game.meta.previewVideo}
            preview
            startAt={6}
            muted
            autoPlay
            loop
            onPlaying={() => setVideoReady(true)}
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-700 ${videoReady ? "opacity-100" : "opacity-0"}`}
          />
        )}

        <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-black/55 to-transparent" />

        <div className="absolute left-2 top-2 flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-[3px] text-[11px] font-medium text-white/90 ring-1 ring-white/10 backdrop-blur-md">
          <Clock size={11} strokeWidth={2.4} className="opacity-80" />
          {formatPlaytime(game.playtimeSecs)}
        </div>

        {running ? (
          <div className="absolute right-2 top-2 flex items-center gap-1.5 rounded-md bg-emerald-500/90 px-1.5 py-[3px] text-[11px] font-semibold text-emerald-950 shadow-lg">
            <span className="relative flex size-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-950/60" />
              <span className="relative inline-flex size-1.5 rounded-full bg-emerald-950" />
            </span>
            Playing
          </div>
        ) : (
          game.favorite && (
            <div className="absolute right-2 top-2 flex size-[22px] items-center justify-center rounded-md bg-black/55 ring-1 ring-white/10 backdrop-blur-md">
              <Star size={12} className="fill-amber-300 text-amber-300" />
            </div>
          )
        )}

        {/* Hover: title and play button */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-3 pb-3 pt-20 opacity-0 transition-opacity duration-300 group-hover:opacity-100">
          <div className="flex translate-y-2 items-end justify-between gap-2 transition-transform duration-300 ease-out-expo group-hover:translate-y-0">
            <div className="min-w-0">
              <div className="line-clamp-2 text-[13px] font-semibold leading-tight text-white" style={{ textWrap: "balance" }}>
                {game.title}
              </div>
              {game.status || game.rating ? (
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-white/60">
                  <StatusDot status={game.status} size={6} />
                  {statusInfo(game.status)?.label}
                  {game.status && game.rating ? <span className="text-white/25">·</span> : null}
                  <RatingBadge rating={game.rating} />
                </div>
              ) : (
                game.meta.genres.length > 0 && <div className="mt-1 truncate text-[11px] text-white/55">{game.meta.genres.slice(0, 2).join(" · ")}</div>
              )}
            </div>
            <button
              type="button"
              aria-label={game.exe ? `Play ${game.title}` : "Choose the exe"}
              title={game.exe ? "Play" : "Choose the exe"}
              disabled={running}
              onClick={(e) => {
                e.stopPropagation();
                launchGame(game.id);
              }}
              className="pointer-events-auto flex size-9 shrink-0 items-center justify-center rounded-full shadow-lg transition-transform duration-200 hover:scale-110 active:scale-95 disabled:opacity-50"
              style={{ background: accent.solid, color: accent.onSolid }}
            >
              {game.exe ? <Play size={15} className="ml-0.5 fill-current" /> : <Wrench size={15} />}
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
});
