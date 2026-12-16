import { useState } from "react";
import { Check, Star } from "lucide-react";
import type { Game, GameStatus } from "../lib/types";
import { patchGame, STATUSES } from "../store";
import { MenuItem, MenuLabel, Popover } from "./ui";

export function statusInfo(status?: string | null) {
  return STATUSES.find((s) => s.id === status);
}

export function StatusDot({ status, size = 7 }: { status?: string | null; size?: number }) {
  const info = statusInfo(status);
  if (!info) return null;
  return <span className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: info.dot }} />;
}

export function setStatus(game: Game, status: GameStatus | "") {
  return patchGame(game.id, { status: game.status === status ? "" : status }).catch(() => {});
}

/** Menu entries for picking a status (clicking the current one clears it). */
export function StatusMenuItems({ game, onPick }: { game: Game; onPick?: () => void }) {
  return (
    <>
      <MenuLabel>Status</MenuLabel>
      {STATUSES.map((s) => (
        <MenuItem
          key={s.id}
          icon={<span className="inline-block size-[7px] rounded-full" style={{ background: s.dot }} />}
          trailing={game.status === s.id ? <Check size={14} /> : null}
          onClick={() => {
            setStatus(game, s.id);
            onPick?.();
          }}
        >
          {s.label}
        </MenuItem>
      ))}
    </>
  );
}

/** A quiet status picker: shows the current status, opens a small menu. */
export function StatusPicker({ game }: { game: Game }) {
  const info = statusInfo(game.status);
  return (
    <Popover
      align="left"
      width={200}
      trigger={(open, toggle) => (
        <button onClick={toggle} className={`flex items-center gap-2 text-[15px] font-semibold transition-colors ${open ? "text-white" : "hover:text-white"} ${info ? "" : "text-white/45"}`}>
          {info ? <StatusDot status={game.status} size={8} /> : null}
          {info?.label ?? "Set"}
        </button>
      )}
    >
      {(close) => <StatusMenuItems game={game} onPick={close} />}
    </Popover>
  );
}

/** Five small stars. Hover to preview, click to rate, click the same star again to clear. */
export function RatingStars({ game, size = 15 }: { game: Game; size?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const value = hover ?? game.rating ?? 0;
  return (
    <div className="flex items-center gap-0.5" onMouseLeave={() => setHover(null)} role="radiogroup" aria-label="Your rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          role="radio"
          aria-checked={game.rating === n}
          aria-label={`${n} ${n === 1 ? "star" : "stars"}`}
          onMouseEnter={() => setHover(n)}
          onClick={() => patchGame(game.id, { rating: game.rating === n ? 0 : n }).catch(() => {})}
          className="p-[1px] transition-transform hover:scale-110"
        >
          <Star size={size} className={n <= value ? "fill-amber-300 text-amber-300" : "text-white/25"} strokeWidth={2} />
        </button>
      ))}
    </div>
  );
}

/** Read-only "★ 4" for cards and rows. */
export function RatingBadge({ rating }: { rating?: number | null }) {
  if (!rating) return null;
  return (
    <span className="inline-flex items-center gap-0.5 tabular-nums">
      <Star size={10} className="fill-amber-300 text-amber-300" />
      {rating}
    </span>
  );
}
