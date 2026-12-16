import { useEffect, useState, type ReactNode } from "react";
import { Copy, Minus, Square, X } from "lucide-react";
import { api, isTauri } from "../lib/api";

type Win = import("@tauri-apps/api/window").Window;

export function TitleBar() {
  const [win, setWin] = useState<Win | null>(null);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/window").then(async ({ getCurrentWindow }) => {
      const w = getCurrentWindow();
      setWin(w);
      setMaximized(await w.isMaximized());
      unlisten = await w.onResized(async () => setMaximized(await w.isMaximized()));
    });
    return () => unlisten?.();
  }, []);

  return (
    <div data-tauri-drag-region className="absolute inset-x-0 top-0 z-[70] flex h-10 items-center justify-between pl-4">
      <div className="pointer-events-none flex items-center gap-2.5 text-[12.5px] font-medium tracking-tight text-white/60">
        <Logo />
        Games Launcher
      </div>
      <div className="flex h-full">
        <WinButton label="Minimize" onClick={() => win?.minimize()}>
          <Minus size={15} />
        </WinButton>
        <WinButton label={maximized ? "Restore" : "Maximize"} onClick={() => win?.toggleMaximize()}>
          {maximized ? <Copy size={12} className="-scale-x-100" /> : <Square size={11.5} />}
        </WinButton>
        <WinButton label="Close" danger onClick={() => api.closeWindow()}>
          <X size={16} />
        </WinButton>
      </div>
    </div>
  );
}

function WinButton({ children, onClick, label, danger }: { children: ReactNode; onClick: () => void; label: string; danger?: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`flex h-full w-[46px] items-center justify-center text-white/60 transition-colors duration-100 ${
        danger ? "hover:bg-[#e81123] hover:text-white" : "hover:bg-white/[0.08] hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

export function Logo({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden>
      <rect x="2" y="2" width="28" height="28" rx="8" fill="url(#lg)" />
      <path d="M13 10.5v11l9-5.5-9-5.5Z" fill="#09090b" />
      <defs>
        <linearGradient id="lg" x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
          <stop stopColor="#ffffff" />
          <stop offset="1" stopColor="#a1a1aa" />
        </linearGradient>
      </defs>
    </svg>
  );
}
