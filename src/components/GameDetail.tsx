import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import DOMPurify from "dompurify";
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  Gamepad2,
  Globe,
  Glasses,
  Handshake,
  Layers,
  Monitor,
  Network,
  Play,
  Settings2,
  Star,
  Sun,
  Swords,
  User,
  Users,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from "lucide-react";
import { api, errorText, mediaSrc } from "../lib/api";
import { accentColors, type AccentSet } from "../lib/color";
import { formatElapsed, formatPlaytimeShort, formatSize, relativeTime, releaseYear } from "../lib/format";
import type { Game, GameDetails } from "../lib/types";
import { launchGame, patchGame, useGame, useStore, useCollections } from "../store";
import { HlsVideo } from "./HlsVideo";
import { RatingStars, StatusPicker } from "./StatusRating";
import { Checkbox, IconButton, MenuLabel, MenuSeparator, Popover, Spinner } from "./ui";

const ease = [0.16, 1, 0.3, 1] as const;

export function GameDetail() {
  const id = useStore((s) => s.detailId);
  const game = useGame(id);
  return <AnimatePresence>{game && <DetailPage key={game.id} game={game} />}</AnimatePresence>;
}

function DetailPage({ game }: { game: Game }) {
  const close = () => useStore.getState().openDetail(null);
  const accent = accentColors(game.accent);
  const [details, setDetails] = useState<GameDetails | null>(null);
  const [galleryPlaying, setGalleryPlaying] = useState(false);
  const [compact, setCompact] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  // Reload details whenever the metadata changes (e.g. after "Fix match")
  const metaKey = `${game.meta.steamAppId ?? ""}-${game.meta.launchboxId ?? ""}-${game.metaStatus}`;
  useEffect(() => {
    let alive = true;
    api.getDetails(game.id).then((d) => alive && setDetails(d));
    return () => {
      alive = false;
    };
  }, [game.id, metaKey]);

  return (
    <motion.div
      className="fixed inset-0 z-50 bg-bg"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.28, ease }}
    >
      <div ref={scroller} className="relative h-full overflow-y-auto overflow-x-hidden" onScroll={(e) => setCompact(e.currentTarget.scrollTop > 360)}>
        <Hero game={game} accent={accent} details={details} paused={galleryPlaying} scroller={scroller} />
        {/* Accent glow sits over the bottom of the banner too, so there is no seam */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-[1400px]"
          style={{ background: `radial-gradient(80% 60% at 30% 40%, ${accent.tint}, transparent 70%)` }}
        />

        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, ease, delay: 0.15 }}
          className="relative mx-auto grid max-w-[1440px] grid-cols-[minmax(0,1fr)_340px] gap-10 px-10 pb-24 pt-2 max-[1100px]:grid-cols-1"
        >
          <main className="min-w-0 space-y-12">
            <MetaNotice game={game} />
            {details && <MediaGallery details={details} onPlayingChange={setGalleryPlaying} />}
            {details?.aboutHtml && <About html={details.aboutHtml} />}
            {(details?.requirementsMin || details?.requirementsRec) && <Requirements min={details.requirementsMin} rec={details.requirementsRec} />}
          </main>
          <aside className="space-y-5">
            <Notes game={game} />
            {game.meta.features.length > 0 && <Features features={game.meta.features} />}
            <DetailsCard game={game} />
            <FilesCard game={game} />
          </aside>
        </motion.div>
      </div>

      <CompactBar game={game} accent={accent} visible={compact} />

      <motion.button
        initial={{ opacity: 0, x: -10 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.4, ease, delay: 0.1 }}
        onClick={close}
        className="fixed left-6 top-[48px] z-[55] flex h-9 items-center gap-1.5 rounded-full bg-black/45 pl-2.5 pr-3.5 text-[13px] font-medium text-white/90 ring-1 ring-white/10 backdrop-blur-xl transition-colors hover:bg-black/65"
      >
        <ArrowLeft size={16} /> Library
      </motion.button>
    </motion.div>
  );
}

/** Slim bar that slides in once the hero has scrolled away. */
function CompactBar({ game, accent, visible }: { game: Game; accent: AccentSet; visible: boolean }) {
  const running = useStore((s) => s.status.running[game.id] != null);
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.3, ease }}
          className="fixed inset-x-0 top-0 z-[54] h-[92px] border-b border-white/[0.06] bg-bg/75 backdrop-blur-2xl"
        >
          <div className="absolute inset-x-0 bottom-0 flex h-[52px] items-center gap-4 pl-[136px] pr-6">
            <span className="min-w-0 truncate text-[14px] font-semibold">{game.title}</span>
            <div className="ml-auto">
              {running ? (
                <span className="text-[13px] font-medium text-emerald-400">Playing</span>
              ) : (
                <button
                  onClick={() => launchGame(game.id)}
                  className="flex h-8 items-center gap-1.5 rounded-lg px-4 text-[13px] font-semibold transition-transform hover:scale-105"
                  style={{ background: accent.solid, color: accent.onSolid }}
                >
                  {game.exe ? <Play size={13} className="fill-current" /> : <Wrench size={13} />}
                  {game.exe ? "Play" : "Choose exe"}
                </button>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ---------------- Hero ----------------

function Hero({
  game,
  accent,
  details,
  paused,
  scroller,
}: {
  game: Game;
  accent: AccentSet;
  details: GameDetails | null;
  paused: boolean;
  scroller: React.RefObject<HTMLDivElement | null>;
}) {
  const heroSrc = mediaSrc(game.art.hero) ?? mediaSrc(game.art.header);
  const coverSrc = mediaSrc(game.art.cover);
  const logo = mediaSrc(game.art.logo);
  const [logoFailed, setLogoFailed] = useState(false);
  const [heroLoaded, setHeroLoaded] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [muted, setMuted] = useState(true);
  const [inView, setInView] = useState(true);
  const ref = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const trailer = details?.trailers.find((t) => !t.hls.startsWith("youtube:"))?.hls ?? game.meta.previewVideo ?? null;

  // Start the background trailer after a moment, like a streaming service
  useEffect(() => {
    if (!trailer) return;
    const t = setTimeout(() => setShowVideo(true), 2200);
    return () => clearTimeout(t);
  }, [trailer]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setInView(e.intersectionRatio > 0.35), { root: scroller.current, threshold: [0, 0.35, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, [scroller]);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (inView && !paused) v.play().catch(() => {});
    else v.pause();
  }, [inView, paused, showVideo]);

  const year = releaseYear(game.meta.releaseDate);
  const metaBits = [year, game.meta.developers[0], ...game.meta.genres.slice(0, 3)].filter(Boolean) as string[];

  return (
    <section ref={ref} className="relative h-[min(64vh,680px)] min-h-[480px] overflow-hidden">
      {heroSrc ? (
        <motion.img
          src={heroSrc}
          alt=""
          onLoad={() => setHeroLoaded(true)}
          initial={{ scale: 1.08 }}
          animate={{ scale: 1 }}
          transition={{ duration: 1.6, ease }}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-700 ${heroLoaded ? "opacity-100" : "opacity-0"}`}
        />
      ) : coverSrc ? (
        <img src={coverSrc} alt="" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-50 blur-3xl" />
      ) : (
        <div className="absolute inset-0" style={{ background: `linear-gradient(135deg, ${accent.solid}, transparent 70%)`, opacity: 0.35 }} />
      )}

      {showVideo && trailer && (
        <HlsVideo
          ref={video}
          src={trailer}
          startAt={5}
          muted={muted}
          autoPlay
          loop
          onPlaying={() => setVideoReady(true)}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-[1500ms] ${videoReady ? "opacity-100" : "opacity-0"}`}
        />
      )}

      <div className="absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-black/60 to-transparent" />
      <div className="absolute inset-y-0 left-0 w-3/4 bg-gradient-to-r from-bg/95 via-bg/45 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-3/4 bg-gradient-to-t from-bg via-bg/60 to-transparent" />

      <div className="absolute inset-x-0 bottom-0">
        <div className="mx-auto max-w-[1440px] px-10 pb-10">
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease, delay: 0.05 }}>
            {logo && !logoFailed ? (
              <img
                src={logo}
                alt={game.title}
                onError={() => setLogoFailed(true)}
                className="mb-5 max-h-[132px] max-w-[min(480px,60%)] object-contain object-left drop-shadow-[0_8px_30px_rgb(0_0_0/0.6)]"
              />
            ) : (
              <h1 className="mb-4 max-w-3xl text-[44px] font-bold leading-[1.05] tracking-tight" style={{ textWrap: "balance" }}>
                {game.title}
              </h1>
            )}
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease, delay: 0.12 }}>
            {metaBits.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-white/60">
                {metaBits.map((b, i) => (
                  <span key={i} className="flex items-center gap-2">
                    {i > 0 && <span className="text-white/25">•</span>}
                    {b}
                  </span>
                ))}
              </div>
            )}
            {game.meta.description && <p className="mb-7 line-clamp-3 max-w-2xl text-[14.5px] leading-relaxed text-white/75">{game.meta.description}</p>}
          </motion.div>

          <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease, delay: 0.2 }}>
            <ActionRow game={game} accent={accent} />
          </motion.div>
        </div>
      </div>

      <AnimatePresence>
        {videoReady && (
          <motion.button
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? "Unmute trailer" : "Mute trailer"}
            className="absolute bottom-10 right-10 flex size-10 items-center justify-center rounded-full bg-black/40 text-white/85 ring-1 ring-white/15 backdrop-blur-xl transition-colors hover:bg-black/60"
          >
            {muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
          </motion.button>
        )}
      </AnimatePresence>
    </section>
  );
}

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

function ActionRow({ game, accent }: { game: Game; accent: AccentSet }) {
  const startedAt = useStore((s) => s.status.running[game.id]);
  const running = startedAt != null;
  const now = useNow(running);
  const openSettings = useStore((s) => s.openSettings);
  const pt = formatPlaytimeShort(game.playtimeSecs);

  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
      <div className="flex items-center gap-2">
        {running ? (
          <div className="flex h-12 items-center gap-3 rounded-xl bg-emerald-500/15 px-6 text-[15px] font-semibold text-emerald-300 ring-1 ring-inset ring-emerald-400/25">
            <span className="relative flex size-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400/70" />
              <span className="relative inline-flex size-2 rounded-full bg-emerald-400" />
            </span>
            Playing · {formatElapsed(now - startedAt)}
          </div>
        ) : (
          <motion.button
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.97 }}
            onClick={() => launchGame(game.id)}
            className="flex h-12 items-center gap-2.5 rounded-xl px-8 text-[15px] font-semibold shadow-[0_12px_40px_-10px_var(--glow)]"
            style={{ background: accent.solid, color: accent.onSolid, ["--glow" as string]: accent.glow }}
          >
            {game.exe ? (
              <>
                <Play size={17} className="fill-current" /> Play
              </>
            ) : (
              <>
                <Wrench size={17} /> Choose exe
              </>
            )}
          </motion.button>
        )}
        <div className="ml-1 flex items-center gap-1 rounded-xl bg-white/[0.06] p-1 ring-1 ring-inset ring-white/[0.08] backdrop-blur-xl">
          <IconButton label={game.favorite ? "Remove from favorites" : "Add to favorites"} onClick={() => patchGame(game.id, { favorite: !game.favorite })}>
            <Star size={17} className={game.favorite ? "fill-amber-300 text-amber-300" : ""} />
          </IconButton>
          <CollectionsPicker game={game} />
          <IconButton label="Open game folder" onClick={() => api.openFolder(game.folder)}>
            <FolderOpen size={17} />
          </IconButton>
          <IconButton label="Game settings" onClick={() => openSettings(game.id)}>
            <Settings2 size={17} />
          </IconButton>
        </div>
      </div>

      <div className="flex items-center gap-7">
        <Stat label="Playtime" value={pt.value} unit={pt.unit} />
        <Divider />
        <Stat label="Last played" value={relativeTime(game.lastPlayed)} />
        <Divider />
        <Stat label="Size" value={formatSize(game.installSize)} />
        <Divider />
        <div>
          <div className="text-[11px] font-medium uppercase tracking-wider text-white/45">Status</div>
          <div className="mt-0.5">
            <StatusPicker game={game} />
          </div>
        </div>
        <Divider />
        <div>
          <div className="text-[11px] font-medium uppercase tracking-wider text-white/45">Your rating</div>
          <div className="mt-1">
            <RatingStars game={game} />
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div>
      <div className="text-[11px] font-medium uppercase tracking-wider text-white/45">{label}</div>
      <div className="mt-0.5 text-[15px] font-semibold tabular-nums">
        {value}
        {unit && <span className="ml-1 text-[13px] font-medium text-white/55">{unit}</span>}
      </div>
    </div>
  );
}

function Divider() {
  return <div className="h-8 w-px bg-white/10" />;
}

export function CollectionsPicker({ game }: { game: Game }) {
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
    <Popover
      align="left"
      width={250}
      trigger={(open, t) => (
        <IconButton label="Add to collection" active={open} onClick={t}>
          <FolderPlus size={17} />
        </IconButton>
      )}
    >
      {() => (
        <div>
          <MenuLabel>Collections</MenuLabel>
          {collections.length === 0 && <p className="px-2.5 py-1.5 text-[12.5px] text-zinc-500">No collections yet.</p>}
          {collections.map((c) => (
            <Checkbox key={c.id} checked={game.collections.includes(c.id)} onChange={() => toggle(c.id)} label={c.name} />
          ))}
          <MenuSeparator />
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && create()}
            placeholder="New collection…"
            className="h-8 w-full rounded-lg bg-white/[0.04] px-2.5 text-[13px] outline-none ring-1 ring-inset ring-white/[0.08] placeholder:text-zinc-500 focus:ring-white/25"
          />
        </div>
      )}
    </Popover>
  );
}

// ---------------- Main column ----------------

function MetaNotice({ game }: { game: Game }) {
  const openSettings = useStore((s) => s.openSettings);
  if (game.metaStatus === "matched") return null;
  const pending = game.metaStatus === "pending";
  return (
    <div className="flex items-center gap-4 rounded-2xl bg-white/[0.03] px-5 py-4 ring-1 ring-white/[0.06]">
      {pending ? <Spinner size={18} /> : <Globe size={18} className="text-zinc-500" />}
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-medium">{pending ? "Getting game info…" : game.metaStatus === "unlinked" ? "Store info removed" : "No store info found"}</div>
        <div className="text-[12.5px] text-zinc-500">
          {pending ? "Trailers, artwork and details will appear in a moment." : "Search for the right game, or add details yourself."}
        </div>
      </div>
      {!pending && (
        <button onClick={() => openSettings(game.id, "metadata")} className="rounded-lg bg-white/[0.07] px-3 py-1.5 text-[13px] font-medium hover:bg-white/[0.12]">
          Find match
        </button>
      )}
    </div>
  );
}

type MediaItem = { kind: "video"; src: string; thumb: string; name: string } | { kind: "image"; src: string; thumb: string };

function MediaGallery({ details, onPlayingChange }: { details: GameDetails; onPlayingChange: (p: boolean) => void }) {
  const items: MediaItem[] = useMemo(
    () => [
      ...details.trailers.map((t) => ({ kind: "video" as const, src: t.hls, thumb: t.thumb, name: t.name })),
      ...details.screenshots.map((s) => ({ kind: "image" as const, src: s.full, thumb: s.thumb })),
    ],
    [details],
  );
  const [index, setIndex] = useState(0);
  const [started, setStarted] = useState(false);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  if (items.length === 0) return null;
  const current = items[Math.min(index, items.length - 1)];
  const images = items.filter((i) => i.kind === "image");

  const select = (i: number) => {
    setIndex(i);
    setStarted(items[i].kind === "video" && started);
    strip.current?.children[i]?.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
  };

  return (
    <section>
      <SectionTitle>Media</SectionTitle>
      <div className="group/media relative aspect-video overflow-hidden rounded-2xl bg-black ring-1 ring-white/[0.07]">
        <AnimatePresence mode="wait">
          <motion.div key={index} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }} className="absolute inset-0">
            {current.kind === "video" ? (
              started ? (
                <HlsVideo
                  src={current.src}
                  controls
                  autoPlay
                  onPlay={() => onPlayingChange(true)}
                  onPause={() => onPlayingChange(false)}
                  onEnded={() => onPlayingChange(false)}
                  className="h-full w-full bg-black object-contain"
                />
              ) : (
                <button
                  className="group/play absolute inset-0"
                  onClick={() => (current.src.startsWith("youtube:") ? api.openUrl(`https://www.youtube.com/watch?v=${current.src.slice(8)}`) : setStarted(true))}
                  aria-label={`Play ${current.name}`}
                >
                  <img src={current.thumb.replace("movie.293x165", "movie.616x353")} onError={(e) => ((e.target as HTMLImageElement).src = current.thumb)} alt="" className="h-full w-full object-cover opacity-80" />
                  <span className="absolute inset-0 bg-gradient-to-t from-black/70 to-transparent" />
                  <span className="absolute left-1/2 top-1/2 flex size-[72px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-zinc-950 shadow-2xl transition-transform duration-300 group-hover/play:scale-110">
                    <Play size={28} className="ml-1 fill-current" />
                  </span>
                  <span className="absolute bottom-5 left-6 text-[14px] font-medium text-white/90">{current.name}</span>
                </button>
              )
            ) : (
              <button className="absolute inset-0 cursor-zoom-in" onClick={() => setLightbox(images.indexOf(current))}>
                <img src={current.src} alt="" className="h-full w-full object-cover" />
              </button>
            )}
          </motion.div>
        </AnimatePresence>
        {items.length > 1 && (
          <>
            <GalleryArrow side="left" onClick={() => select((index - 1 + items.length) % items.length)} />
            <GalleryArrow side="right" onClick={() => select((index + 1) % items.length)} />
          </>
        )}
      </div>

      {items.length > 1 && (
        <div ref={strip} className="no-scrollbar mt-3 flex gap-2.5 overflow-x-auto pb-1">
          {items.map((it, i) => (
            <button
              key={i}
              onClick={() => select(i)}
              className={`relative aspect-video w-[132px] shrink-0 overflow-hidden rounded-lg transition-all duration-200 ${
                i === index ? "opacity-100 ring-2 ring-white" : "opacity-50 ring-1 ring-white/10 hover:opacity-90"
              }`}
            >
              <img src={it.thumb} alt="" loading="lazy" className="h-full w-full object-cover" />
              {it.kind === "video" && (
                <span className="absolute inset-0 flex items-center justify-center bg-black/30">
                  <Play size={18} className="fill-white text-white" />
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      <Lightbox images={images.map((i) => i.src)} index={lightbox} onChange={setLightbox} />
    </section>
  );
}

function GalleryArrow({ side, onClick }: { side: "left" | "right"; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label={side === "left" ? "Previous" : "Next"}
      className={`absolute top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white opacity-0 ring-1 ring-white/15 backdrop-blur-md transition-all duration-200 hover:bg-black/70 group-hover/media:opacity-100 ${
        side === "left" ? "left-4" : "right-4"
      }`}
    >
      {side === "left" ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
    </button>
  );
}

function Lightbox({ images, index, onChange }: { images: string[]; index: number | null; onChange: (i: number | null) => void }) {
  useEffect(() => {
    if (index == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onChange(null);
      else if (e.key === "ArrowRight") onChange((index + 1) % images.length);
      else if (e.key === "ArrowLeft") onChange((index - 1 + images.length) % images.length);
      else return;
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [index, images.length, onChange]);

  return (
    <AnimatePresence>
      {index != null && (
        <motion.div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/90 p-12 backdrop-blur-xl"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => onChange(null)}
        >
          <AnimatePresence mode="wait">
            <motion.img
              key={index}
              src={images[index]}
              alt=""
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.99 }}
              transition={{ duration: 0.25, ease }}
              className="max-h-full max-w-full rounded-xl shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            />
          </AnimatePresence>
          <button className="absolute right-6 top-12 flex size-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20" onClick={() => onChange(null)} aria-label="Close">
            <X size={18} />
          </button>
          {images.length > 1 && (
            <>
              <button
                className="absolute left-6 flex size-12 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange((index - 1 + images.length) % images.length);
                }}
                aria-label="Previous"
              >
                <ChevronLeft size={22} />
              </button>
              <button
                className="absolute right-6 flex size-12 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange((index + 1) % images.length);
                }}
                aria-label="Next"
              >
                <ChevronRight size={22} />
              </button>
              <div className="absolute bottom-6 text-[13px] text-white/60 tabular-nums">
                {index + 1} / {images.length}
              </div>
            </>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function sanitize(html: string) {
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: ["style", "script", "iframe", "form", "input"],
    FORBID_ATTR: ["style", "onerror", "onload"],
  });
}

/** Steam links open in the default browser instead of inside the launcher. */
function openLinksExternally(e: React.MouseEvent) {
  const a = (e.target as HTMLElement).closest("a");
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute("href");
  if (href && /^https?:/.test(href)) api.openUrl(href);
}

function About({ html }: { html: string }) {
  const clean = useMemo(() => sanitize(html), [html]);
  const [expanded, setExpanded] = useState(false);
  const [tall, setTall] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setTall(el.scrollHeight > 560);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [clean]);

  return (
    <section>
      <SectionTitle>About this game</SectionTitle>
      <div className="relative">
        <motion.div
          initial={false}
          animate={{ height: expanded || !tall ? "auto" : 520 }}
          transition={{ duration: 0.5, ease }}
          className="overflow-hidden"
        >
          <div ref={ref} className="steam-html selectable" onClick={openLinksExternally} dangerouslySetInnerHTML={{ __html: clean }} />
        </motion.div>
        {tall && !expanded && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-bg to-transparent" />}
      </div>
      {tall && (
        <button onClick={() => setExpanded((e) => !e)} className="mt-3 flex items-center gap-1.5 text-[13px] font-medium text-zinc-300 hover:text-white">
          {expanded ? "Show less" : "Read more"}
          <ChevronDown size={15} className={`transition-transform duration-300 ${expanded ? "rotate-180" : ""}`} />
        </button>
      )}
    </section>
  );
}

function Requirements({ min, rec }: { min?: string | null; rec?: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <button onClick={() => setOpen((o) => !o)} className="group flex w-full items-center justify-between">
        <SectionTitle className="mb-0">System requirements</SectionTitle>
        <ChevronDown size={18} className={`text-zinc-500 transition-transform duration-300 group-hover:text-white ${open ? "rotate-180" : ""}`} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.4, ease }} className="overflow-hidden">
            <div className="mt-5 grid grid-cols-2 gap-8 rounded-2xl bg-white/[0.025] p-6 ring-1 ring-white/[0.06] max-[900px]:grid-cols-1">
              {min && <div className="steam-html requirements selectable" onClick={openLinksExternally} dangerouslySetInnerHTML={{ __html: sanitize(min) }} />}
              {rec && <div className="steam-html requirements selectable" onClick={openLinksExternally} dangerouslySetInnerHTML={{ __html: sanitize(rec) }} />}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

function SectionTitle({ children, className = "mb-5" }: { children: ReactNode; className?: string }) {
  return <h2 className={`text-[17px] font-semibold tracking-tight ${className}`}>{children}</h2>;
}

// ---------------- Sidebar ----------------

function Card({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-2xl bg-white/[0.03] p-5 ring-1 ring-white/[0.06]">
      <div className="mb-3.5 flex items-center justify-between">
        <h3 className="text-[12px] font-semibold uppercase tracking-wider text-zinc-500">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

function Notes({ game }: { game: Game }) {
  const [text, setText] = useState(game.notes);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const latest = useRef(text);
  const timer = useRef<number | undefined>(undefined);
  latest.current = text;

  useEffect(() => {
    return () => {
      // Save on close if a change is still waiting
      if (timer.current) {
        window.clearTimeout(timer.current);
        api.updateGame(game.id, { notes: latest.current });
      }
    };
  }, [game.id]);

  const onChange = (v: string) => {
    setText(v);
    setState("saving");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      timer.current = undefined;
      await patchGame(game.id, { notes: v }).catch(() => {});
      setState("saved");
    }, 600);
  };

  return (
    <Card
      title="Notes"
      action={
        <AnimatePresence mode="wait">
          {state !== "idle" && (
            <motion.span key={state} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="text-[11.5px] text-zinc-500">
              {state === "saving" ? "Saving…" : "Saved"}
            </motion.span>
          )}
        </AnimatePresence>
      }
    >
      <textarea
        value={text}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Progress, tips, controls, mods… anything you want to remember."
        rows={5}
        className="field-sizing-content min-h-[110px] w-full resize-none rounded-xl bg-white/[0.03] px-3.5 py-3 text-[13.5px] leading-relaxed text-zinc-200 outline-none ring-1 ring-inset ring-white/[0.06] placeholder:text-zinc-600 focus:ring-white/20"
      />
    </Card>
  );
}

function featureIcon(f: string) {
  const s = f.toLowerCase();
  if (s.includes("single")) return <User size={15} />;
  if (s.includes("co-op")) return <Handshake size={15} />;
  if (s.includes("pvp")) return <Swords size={15} />;
  if (s.includes("lan")) return <Network size={15} />;
  if (s.includes("cross-platform")) return <Layers size={15} />;
  if (s.includes("multi") || s.includes("mmo")) return <Users size={15} />;
  if (s.includes("controller")) return <Gamepad2 size={15} />;
  if (/\bvr\b/.test(s)) return <Glasses size={15} />;
  if (s.includes("hdr")) return <Sun size={15} />;
  if (s.includes("online")) return <Globe size={15} />;
  return <Monitor size={15} />;
}

function Features({ features }: { features: string[] }) {
  return (
    <Card title="Features">
      <ul className="space-y-2.5">
        {features.map((f) => (
          <li key={f} className="flex items-center gap-3 text-[13.5px] text-zinc-200">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.05] text-zinc-400">{featureIcon(f)}</span>
            {f}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-[13px]">
      <span className="shrink-0 text-zinc-500">{label}</span>
      <span className="min-w-0 text-right text-zinc-200">{children}</span>
    </div>
  );
}

function DetailsCard({ game }: { game: Game }) {
  const m = game.meta;
  const rows: [string, ReactNode][] = [];
  if (m.developers.length) rows.push(["Developer", m.developers.join(", ")]);
  if (m.publishers.length) rows.push(["Publisher", m.publishers.join(", ")]);
  if (m.releaseDate) rows.push(["Released", m.releaseDate]);
  if (m.genres.length) rows.push(["Genres", m.genres.join(", ")]);
  if (m.metacritic)
    rows.push([
      "Metacritic",
      <span className={`inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1.5 text-[12px] font-bold ${m.metacritic >= 75 ? "bg-emerald-500 text-emerald-950" : m.metacritic >= 50 ? "bg-amber-400 text-amber-950" : "bg-red-500 text-white"}`}>
        {m.metacritic}
      </span>,
    ]);
  if (m.website)
    rows.push([
      "Website",
      <button onClick={() => api.openUrl(m.website!)} className="inline-flex items-center gap-1 text-zinc-200 hover:text-white hover:underline">
        Visit <ExternalLink size={12} />
      </button>,
    ]);
  if (m.steamAppId)
    rows.push([
      "Store page",
      <button onClick={() => api.openUrl(`https://store.steampowered.com/app/${m.steamAppId}`)} className="inline-flex items-center gap-1 text-zinc-200 hover:text-white hover:underline">
        Steam <ExternalLink size={12} />
      </button>,
    ]);
  if (m.launchboxId)
    rows.push([
      "Info from",
      <button onClick={() => api.openUrl(`https://gamesdb.launchbox-app.com/games/details/${m.launchboxId}`)} className="inline-flex items-center gap-1 text-zinc-200 hover:text-white hover:underline">
        LaunchBox <ExternalLink size={12} />
      </button>,
    ]);
  if (rows.length === 0) return null;
  return (
    <Card title="Details">
      <div className="-my-2 divide-y divide-white/[0.05]">
        {rows.map(([label, value]) => (
          <Row key={label} label={label}>
            {value}
          </Row>
        ))}
      </div>
    </Card>
  );
}

function FilesCard({ game }: { game: Game }) {
  const openSettings = useStore((s) => s.openSettings);
  const exeRel = game.exe ? (game.exe.toLowerCase().startsWith(game.folder.toLowerCase()) ? game.exe.slice(game.folder.length + 1) : game.exe) : null;
  return (
    <Card
      title="Install"
      action={
        <button onClick={() => openSettings(game.id, "general")} className="text-[12px] font-medium text-zinc-400 hover:text-white">
          Change exe
        </button>
      }
    >
      <div className="-my-2 divide-y divide-white/[0.05]">
        <Row label="Folder">
          <button title={game.folder} onClick={() => api.openFolder(game.folder)} className="block max-w-[200px] truncate text-zinc-200 hover:text-white hover:underline">
            {game.folder}
          </button>
        </Row>
        <Row label="Launches">
          <span title={game.exe ?? undefined} className={`block max-w-[200px] truncate ${exeRel ? "" : "text-amber-300"}`}>
            {exeRel ?? "Not set"}
          </span>
        </Row>
        <Row label="Size">{formatSize(game.installSize)}</Row>
        <Row label="Added">{new Date(game.addedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</Row>
      </div>
    </Card>
  );
}
