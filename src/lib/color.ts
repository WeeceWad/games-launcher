/** Colours derived from a game's cover art, tuned so they work on the dark UI. */
export interface AccentSet {
  /** Solid colour for buttons and highlights. */
  solid: string;
  /** Readable text colour on top of `solid`. */
  onSolid: string;
  /** Soft glow for shadows. */
  glow: string;
  /** Very faint tint for page backgrounds. */
  tint: string;
  rgb: [number, number, number];
}

const FALLBACK = "#8b8bf5";

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

const cache = new Map<string, AccentSet>();

export function accentColors(hex?: string | null): AccentSet {
  const key = hex || FALLBACK;
  const hit = cache.get(key);
  if (hit) return hit;
  const [h, s0, l0] = rgbToHsl(...hexToRgb(key));
  // Greyish covers get a calm neutral; colourful ones are nudged into a pleasant range.
  const grey = s0 < 0.12;
  const s = grey ? 0.06 : Math.min(0.9, Math.max(0.5, s0));
  const l = grey ? 0.86 : Math.min(0.66, Math.max(0.56, l0));
  const rgb = hslToRgb(h, s, l);
  const [r, g, b] = rgb;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const set: AccentSet = {
    solid: `rgb(${r} ${g} ${b})`,
    onSolid: lum > 0.6 ? "#0a0a0a" : "#ffffff",
    glow: `rgb(${r} ${g} ${b} / 0.35)`,
    tint: `rgb(${r} ${g} ${b} / 0.12)`,
    rgb,
  };
  cache.set(key, set);
  return set;
}

/** Stable hue from a string, for generated covers. */
export function hueFrom(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 360;
  return h;
}
