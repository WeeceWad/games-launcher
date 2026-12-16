import { useState } from "react";
import { mediaSrc } from "../lib/api";
import { hueFrom } from "../lib/color";
import type { Game } from "../lib/types";

/** Portrait cover art, with a generated cover when there's no image. */
export function Cover({ game, className = "", small }: { game: Game; className?: string; small?: boolean }) {
  const src = mediaSrc(game.art.cover);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const ok = src && failed !== src;
  const loading = game.metaStatus === "pending" && !src;

  return (
    <div className={`absolute inset-0 ${className}`}>
      {loading ? (
        <div className="absolute inset-0 shimmer bg-white/[0.02]" />
      ) : !ok ? (
        <GeneratedCover title={game.title} accent={game.accent} small={small} />
      ) : null}
      {loading && !small && <GeneratedTitle title={game.title} faint />}
      {ok && (
        <img
          key={src}
          src={src}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(src)}
          onError={() => setFailed(src)}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${loaded === src ? "opacity-100" : "opacity-0"}`}
        />
      )}
    </div>
  );
}

function GeneratedCover({ title, accent, small }: { title: string; accent?: string | null; small?: boolean }) {
  const hue = hueFrom(title);
  const base = accent ?? `hsl(${hue} 45% 32%)`;
  return (
    <div
      className="absolute inset-0"
      style={{
        background: `radial-gradient(120% 80% at 20% 0%, color-mix(in oklab, ${base} 85%, white 15%) 0%, transparent 60%), linear-gradient(160deg, ${base} 0%, color-mix(in oklab, ${base} 35%, #09090b) 100%)`,
      }}
    >
      {!small && <GeneratedTitle title={title} />}
    </div>
  );
}

function GeneratedTitle({ title, faint }: { title: string; faint?: boolean }) {
  return (
    <div className="absolute inset-0 flex items-end p-4">
      <span className={`text-[17px] font-bold leading-[1.15] tracking-tight ${faint ? "text-white/25" : "text-white/90"}`} style={{ textWrap: "balance" }}>
        {title}
      </span>
    </div>
  );
}
