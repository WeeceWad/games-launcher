import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Eye, EyeOff, FolderOpen, Info, Play, Settings2, Star } from "lucide-react";
import { api } from "../lib/api";
import { launchGame, patchGame, useGame, useStore, useCollections } from "../store";
import { MenuItem, MenuLabel, MenuSeparator } from "./ui";
import { StatusMenuItems } from "./StatusRating";

/** Right-click menu for game cards. */
export function ContextMenu() {
  const menu = useStore((s) => s.menu);
  const close = useStore((s) => s.closeMenu);
  const game = useGame(menu?.id);
  const collections = useCollections();
  const running = useStore((s) => (menu ? s.status.running[menu.id] != null : false));
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({
      x: Math.min(menu.x, window.innerWidth - r.width - 8),
      y: Math.min(menu.y, window.innerHeight - r.height - 8),
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", close);
    window.addEventListener("wheel", close, { passive: true });
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("wheel", close);
    };
  }, [menu, close]);

  const act = (fn: () => void) => () => {
    close();
    fn();
  };

  return (
    <AnimatePresence>
      {menu && game && (
        <motion.div
          ref={ref}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.1 } }}
          transition={{ duration: 0.14 }}
          style={{ left: pos.x || menu.x, top: pos.y || menu.y, transformOrigin: "top left" }}
          className="fixed z-[90] w-[230px] rounded-xl bg-[#17171b]/95 p-1.5 ring-1 ring-white/[0.08] shadow-[0_24px_60px_-12px_rgb(0_0_0/0.75)] backdrop-blur-xl"
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="truncate px-2.5 pb-1.5 pt-1 text-[12px] font-semibold text-zinc-400">{game.title}</div>
          <MenuItem icon={<Play size={14} />} onClick={act(() => launchGame(game.id))}>
            {running ? "Running" : "Play"}
          </MenuItem>
          <MenuItem icon={<Info size={14} />} onClick={act(() => useStore.getState().openDetail(game.id))}>
            View details
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Star size={14} className={game.favorite ? "fill-amber-300 text-amber-300" : ""} />} onClick={act(() => patchGame(game.id, { favorite: !game.favorite }))}>
            {game.favorite ? "Remove from favorites" : "Add to favorites"}
          </MenuItem>
          <StatusMenuItems game={game} onPick={close} />
          {collections.length > 0 && (
            <>
              <MenuLabel>Collections</MenuLabel>
              {collections.map((c) => {
                const inIt = game.collections.includes(c.id);
                return (
                  <MenuItem
                    key={c.id}
                    trailing={inIt ? <Check size={14} /> : null}
                    onClick={() =>
                      patchGame(game.id, {
                        collections: inIt ? game.collections.filter((x) => x !== c.id) : [...game.collections, c.id],
                      })
                    }
                  >
                    {c.name}
                  </MenuItem>
                );
              })}
            </>
          )}
          <MenuSeparator />
          <MenuItem icon={game.hidden ? <Eye size={14} /> : <EyeOff size={14} />} onClick={act(() => patchGame(game.id, { hidden: !game.hidden }))}>
            {game.hidden ? "Unhide" : "Hide"}
          </MenuItem>
          <MenuItem icon={<FolderOpen size={14} />} onClick={act(() => api.openFolder(game.folder))}>
            Open folder
          </MenuItem>
          <MenuItem icon={<Settings2 size={14} />} onClick={act(() => useStore.getState().openSettings(game.id))}>
            Settings
          </MenuItem>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
