import { AnimatePresence, motion } from "motion/react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { useStore } from "../store";

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed bottom-6 left-1/2 z-[100] flex -translate-x-1/2 flex-col items-center gap-2">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.button
            key={t.id}
            layout
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 500, damping: 36 }}
            onClick={() => dismiss(t.id)}
            className="pointer-events-auto flex max-w-[520px] items-start gap-2.5 rounded-xl bg-[#1b1b20]/95 px-4 py-3 text-left text-[13px] text-zinc-100 ring-1 ring-white/[0.09] shadow-[0_20px_50px_-12px_rgb(0_0_0/0.7)] backdrop-blur-xl"
          >
            {t.tone === "error" ? <AlertCircle size={16} className="mt-px shrink-0 text-red-400" /> : <CheckCircle2 size={16} className="mt-px shrink-0 text-emerald-400" />}
            <span className="whitespace-pre-line">{t.text}</span>
          </motion.button>
        ))}
      </AnimatePresence>
    </div>
  );
}
