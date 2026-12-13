/** Canvas helpers: crisp drawing at any pixel ratio, theme colours, Compose-like text. */

export const FONT = 'Roboto, "Segoe UI", system-ui, -apple-system, sans-serif';

/** Size the canvas backing store to its CSS box and return a context in CSS pixels. */
export function prepare(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

/** A CSS custom property's current value (follows the light/dark scheme). */
export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function colors() {
  return {
    text: cssVar("--on-surface"),
    muted: cssVar("--muted"),
    faint: cssVar("--faint"),
    bg: cssVar("--bg"),
    card: cssVar("--surface-container-highest"),
    green: cssVar("--green"),
    orange: cssVar("--orange"),
    blue: cssVar("--blue"),
    red: cssVar("--red"),
  };
}

/** `#rrggbb` with an alpha, as Compose's Color.copy(alpha = a). */
export function alpha(color: string, a: number): string {
  const m = color.match(/^#([0-9a-f]{6})$/i);
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgb(${n >> 16} ${(n >> 8) & 255} ${n & 255} / ${a})`;
}

export interface TextLayout {
  text: string;
  font: string;
  color: string;
  width: number;
  /** Line box height, as Compose measures it. */
  height: number;
  /** Distance from the top of the line box to the baseline. */
  baseline: number;
}

/** Measure text the way Compose's TextMeasurer reports it (Roboto's natural line box). */
export function measure(
  ctx: CanvasRenderingContext2D,
  text: string,
  size: number,
  color: string,
  weight = 400,
  maxWidth?: number,
): TextLayout {
  const font = `${weight} ${size}px ${FONT}`;
  ctx.font = font;
  let t = text;
  if (maxWidth !== undefined && ctx.measureText(t).width > maxWidth) {
    while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
    t = `${t}…`;
  }
  return { text: t, font, color, width: ctx.measureText(t).width, height: size * 1.172, baseline: size * 0.928 };
}

/** Draw a measured text with its line box's top-left corner at (x, y). */
export function drawText(ctx: CanvasRenderingContext2D, l: TextLayout, x: number, y: number) {
  ctx.font = l.font;
  ctx.fillStyle = l.color;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(l.text, x, y + l.baseline);
}

export function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}
