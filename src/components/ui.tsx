import { AnimatePresence, motion } from "motion/react";
import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";

const ease = [0.16, 1, 0.3, 1] as const;

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-white text-zinc-950 hover:bg-zinc-200 shadow-[0_1px_0_rgb(255_255_255/0.4)_inset]",
  secondary: "bg-white/[0.06] text-zinc-100 hover:bg-white/[0.1] ring-1 ring-inset ring-white/[0.06]",
  ghost: "text-zinc-300 hover:text-white hover:bg-white/[0.06]",
  danger: "bg-red-500/10 text-red-300 hover:bg-red-500/20 ring-1 ring-inset ring-red-500/20",
};

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: "sm" | "md"; icon?: ReactNode }
>(function Button({ variant = "secondary", size = "md", icon, className = "", children, ...rest }, ref) {
  const sizing = size === "sm" ? "h-8 px-3 text-[13px] gap-1.5 rounded-lg" : "h-9 px-3.5 text-[13px] gap-2 rounded-lg";
  return (
    <button
      ref={ref}
      className={`inline-flex items-center justify-center font-medium whitespace-nowrap transition-colors duration-150 disabled:opacity-40 disabled:pointer-events-none ${sizing} ${variants[variant]} ${className}`}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
});

export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean; size?: "sm" | "md" | "lg" }
>(function IconButton({ label, active, size = "md", className = "", children, ...rest }, ref) {
  const dim = size === "sm" ? "size-8" : size === "lg" ? "size-11" : "size-9";
  return (
    <button
      ref={ref}
      aria-label={label}
      title={label}
      className={`inline-flex items-center justify-center rounded-lg transition-colors duration-150 disabled:opacity-40 ${dim} ${
        active ? "bg-white/[0.12] text-white" : "text-zinc-400 hover:text-white hover:bg-white/[0.07]"
      } ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
});

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex w-full items-center justify-between gap-6 py-3 text-left group">
      <span>
        <span className="block text-[13.5px] font-medium text-zinc-100">{label}</span>
        {hint && <span className="mt-0.5 block text-[12.5px] text-zinc-500">{hint}</span>}
      </span>
      <span className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors duration-200 ${checked ? "bg-white" : "bg-white/[0.12]"}`}>
        <motion.span
          layout
          transition={{ type: "spring", stiffness: 600, damping: 35 }}
          className={`absolute top-[3px] size-4 rounded-full ${checked ? "right-[3px] bg-zinc-950" : "left-[3px] bg-zinc-400"}`}
        />
      </span>
    </button>
  );
}

export function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[13.5px] text-zinc-200 hover:bg-white/[0.05]">
      <span className={`flex size-[18px] shrink-0 items-center justify-center rounded-[5px] transition-colors ${checked ? "bg-white text-zinc-950" : "ring-1 ring-inset ring-white/20"}`}>
        {checked && <Check size={13} strokeWidth={3} />}
      </span>
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
}

export function Chip({ active, onClick, children }: { active?: boolean; onClick?: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-7 rounded-full px-3 text-[12.5px] font-medium transition-colors duration-150 ${
        active ? "bg-white text-zinc-950" : "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.1] hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12px] font-medium uppercase tracking-wider text-zinc-500">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[12px] text-zinc-500">{hint}</span>}
    </label>
  );
}

/** Input look without a width (for small fixed-width fields). */
export const inputBase =
  "rounded-lg bg-white/[0.04] px-3 py-2 text-[13.5px] text-zinc-100 placeholder:text-zinc-600 ring-1 ring-inset ring-white/[0.08] outline-none transition focus:bg-white/[0.06] focus:ring-white/25";

export const inputClass = `w-full ${inputBase}`;

/** A centered dialog with a blurred backdrop. */
export function Modal({ open, onClose, children, className = "" }: { open: boolean; onClose: () => void; children: ReactNode; className?: string }) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[60] flex items-center justify-center p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={onClose} />
          <motion.div
            role="dialog"
            aria-modal="true"
            className={`relative overflow-hidden rounded-2xl bg-[#121215]/95 ring-1 ring-white/[0.08] shadow-[0_40px_120px_-20px_rgb(0_0_0/0.8)] ${className}`}
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.32, ease }}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ModalHeader({ title, subtitle, onClose }: { title: string; subtitle?: string; onClose: () => void }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-white/[0.06] px-6 py-4">
      <div className="min-w-0">
        <h2 className="truncate text-[16px] font-semibold tracking-tight">{title}</h2>
        {subtitle && <p className="mt-0.5 truncate text-[12.5px] text-zinc-500">{subtitle}</p>}
      </div>
      <IconButton label="Close" size="sm" onClick={onClose}>
        <X size={17} />
      </IconButton>
    </div>
  );
}

/**
 * Dropdown anchored to its trigger. Rendered at the top level of the page, so scrolling
 * or clipped containers (like the collection tab bar) can't hide it.
 * Closes on outside click, Escape, scrolling or resizing. Can be opened from code with
 * `open`/`onOpenChange` (used for right-click menus).
 */
export function Popover({
  trigger,
  children,
  align = "right",
  width = 260,
  open: openProp,
  onOpenChange,
}: {
  trigger: (open: boolean, toggle: () => void) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "left" | "right";
  width?: number;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (v: boolean) => {
    if (openProp === undefined) setOpenState(v);
    onOpenChange?.(v);
  };
  const anchor = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const r = anchor.current.getBoundingClientRect();
    const left = align === "right" ? r.right - width : r.left;
    setPos({ top: r.bottom + 8, left: Math.max(8, Math.min(left, window.innerWidth - width - 8)) });
  }, [open, align, width]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!anchor.current?.contains(t) && !panel.current?.contains(t)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    const onScroll = (e: Event) => {
      if (!panel.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <div ref={anchor} className="relative">
      {trigger(open, () => setOpen(!open))}
      {createPortal(
        <AnimatePresence>
          {open && pos && (
            <motion.div
              ref={panel}
              initial={{ opacity: 0, y: -6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.98 }}
              transition={{ duration: 0.18, ease }}
              style={{ width, top: pos.top, left: pos.left, transformOrigin: align === "right" ? "top right" : "top left" }}
              className="fixed z-[95] rounded-xl bg-[#17171b]/95 p-1.5 ring-1 ring-white/[0.08] shadow-[0_24px_60px_-12px_rgb(0_0_0/0.7)] backdrop-blur-xl"
            >
              {children(() => setOpen(false))}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}

export function MenuItem({
  icon,
  children,
  hint,
  onClick,
  active,
  danger,
  trailing,
}: {
  icon?: ReactNode;
  children: ReactNode;
  hint?: ReactNode;
  onClick?: () => void;
  active?: boolean;
  danger?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[13px] transition-colors ${hint ? "items-start" : "items-center"} ${
        danger ? "text-red-300 hover:bg-red-500/10" : active ? "bg-white/[0.08] text-white" : "text-zinc-300 hover:bg-white/[0.06] hover:text-white"
      }`}
    >
      {icon && <span className={`flex w-4 shrink-0 justify-center opacity-80 ${hint ? "mt-[2px]" : ""}`}>{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{children}</span>
        {hint && <span className={`mt-0.5 block text-[11.5px] leading-snug ${danger ? "text-red-300/60" : "text-zinc-500"}`}>{hint}</span>}
      </span>
      {trailing}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="my-1.5 h-px bg-white/[0.06]" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wider text-zinc-500">{children}</div>;
}

/** A button that asks for a second click before doing something destructive. */
export function ConfirmButton({ children, confirmText, onConfirm, variant = "danger", icon }: { children: ReactNode; confirmText: string; onConfirm: () => void; variant?: ButtonVariant; icon?: ReactNode }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3500);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <Button
      variant={variant}
      size="sm"
      icon={icon}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
    >
      {armed ? confirmText : children}
    </Button>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className="animate-spin" fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
