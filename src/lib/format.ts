export function formatPlaytime(secs: number): string {
  const mins = Math.floor(secs / 60);
  if (mins < 120) return `${mins} ${mins === 1 ? "minute" : "minutes"}`;
  const hours = secs / 3600;
  const shown = hours < 10 ? hours.toFixed(1).replace(/\.0$/, "") : Math.round(hours).toString();
  return `${shown} hours`;
}

/** Short form for stat blocks: "12.5h", "45m". */
export function formatPlaytimeShort(secs: number): { value: string; unit: string } {
  const mins = Math.floor(secs / 60);
  if (mins < 60) return { value: String(mins), unit: mins === 1 ? "minute" : "minutes" };
  const hours = secs / 3600;
  return { value: hours < 10 ? hours.toFixed(1).replace(/\.0$/, "") : Math.round(hours).toString(), unit: "hours" };
}

export function formatSize(bytes?: number | null): string {
  if (bytes == null) return "—";
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(gb >= 100 ? 0 : 1)} GB`;
  const mb = bytes / 1024 ** 2;
  return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
}

export function relativeTime(ms?: number | null): string {
  if (!ms) return "Never";
  const diff = Date.now() - ms;
  const min = 60_000;
  const hour = 60 * min;
  const day = 24 * hour;
  if (diff < 2 * min) return "Just now";
  if (diff < hour) return `${Math.floor(diff / min)} minutes ago`;
  if (diff < day) {
    const h = Math.floor(diff / hour);
    return `${h} ${h === 1 ? "hour" : "hours"} ago`;
  }
  if (diff < 2 * day) return "Yesterday";
  if (diff < 30 * day) return `${Math.floor(diff / day)} days ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** For "Last played …": "just now", "5 minutes ago", "yesterday", "on 3 Nov 2026". */
export function lastPlayedText(ms?: number | null): string {
  if (!ms) return "never";
  if (Date.now() - ms >= 30 * 86_400_000) {
    return `on ${new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`;
  }
  const rel = relativeTime(ms);
  return rel.charAt(0).toLowerCase() + rel.slice(1);
}

export function releaseYear(date?: string | null): string | null {
  if (!date) return null;
  const m = date.match(/\b(19|20)\d{2}\b/);
  return m ? m[0] : date;
}

export function releaseTime(date?: string | null): number {
  if (!date) return 0;
  const t = Date.parse(date);
  if (!Number.isNaN(t)) return t;
  const y = releaseYear(date);
  return y && /^\d{4}$/.test(y) ? Date.UTC(Number(y), 0, 1) : 0;
}

export function splitList(text: string): string[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Elapsed time of a running session: "12:04" or "1:02:33". */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
