/** Icons drawn in code (ported from the Android app's DrawnIcons.kt), so they scale and take any colour. */

interface Box {
  x: number;
  y: number;
  w: number;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, width: number, color: string) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.strokeStyle = color;
  ctx.stroke();
}

export function sun(ctx: CanvasRenderingContext2D, r: Box, color: string) {
  const s = r.w;
  const cx = r.x + s / 2;
  const cy = r.y + s / 2;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.17, 0, Math.PI * 2);
  ctx.fill();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    line(ctx, cx + Math.cos(a) * s * 0.3, cy + Math.sin(a) * s * 0.3, cx + Math.cos(a) * s * 0.42, cy + Math.sin(a) * s * 0.42, s * 0.075, color);
  }
}

/** Mains plug lying sideways: two prongs left, body, cable right. */
export function plug(ctx: CanvasRenderingContext2D, r: Box, color: string) {
  const s = r.w;
  const x = r.x;
  const y = r.y + s / 2;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x + s * 0.34, y - s * 0.26);
  ctx.lineTo(x + s * 0.52, y - s * 0.26);
  ctx.quadraticCurveTo(x + s * 0.7, y - s * 0.26, x + s * 0.7, y);
  ctx.quadraticCurveTo(x + s * 0.7, y + s * 0.26, x + s * 0.52, y + s * 0.26);
  ctx.lineTo(x + s * 0.34, y + s * 0.26);
  ctx.closePath();
  ctx.fill();
  const w = s * 0.085;
  line(ctx, x + s * 0.12, y - s * 0.12, x + s * 0.34, y - s * 0.12, w, color);
  line(ctx, x + s * 0.12, y + s * 0.12, x + s * 0.34, y + s * 0.12, w, color);
  line(ctx, x + s * 0.7, y, x + s * 0.92, y, w, color);
}

/** USB plug standing up, cable down. */
export function usb(ctx: CanvasRenderingContext2D, r: Box, color: string) {
  const s = r.w;
  const x = r.x + s / 2;
  const y = r.y;
  roundRect(ctx, x - s * 0.09, y + s * 0.12, s * 0.18, s * 0.18, s * 0.02);
  ctx.lineWidth = s * 0.06;
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.stroke();
  roundRect(ctx, x - s * 0.13, y + s * 0.3, s * 0.26, s * 0.28, s * 0.05);
  ctx.fillStyle = color;
  ctx.fill();
  line(ctx, x, y + s * 0.58, x, y + s * 0.88, s * 0.08, color);
}

/** AC outlet face: a disc with two slots. */
export function socket(ctx: CanvasRenderingContext2D, r: Box, color: string, hole: string) {
  const s = r.w;
  const cx = r.x + s / 2;
  const cy = r.y + s / 2;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.36, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = hole;
  for (const dx of [-0.13, 0.13]) {
    roundRect(ctx, cx + dx * s - s * 0.045, cy - s * 0.11, s * 0.09, s * 0.17, s * 0.04);
    ctx.fill();
  }
  roundRect(ctx, cx - s * 0.06, cy + s * 0.12, s * 0.12, s * 0.07, s * 0.03);
  ctx.fill();
}

/** A generic portable power station: box, handle, screen, sockets. */
export function station(ctx: CanvasRenderingContext2D, r: Box, color: string, accent: string) {
  const s = r.w;
  const x = r.x;
  const y = r.y;
  const bl = x + s * 0.06;
  const bt = y + s * 0.24;
  const bw = s * 0.88;
  const bh = s * 0.62;
  roundRect(ctx, bl, bt, bw, bh, s * 0.1);
  ctx.fillStyle = color;
  ctx.fill();
  roundRect(ctx, x + s * 0.28, y + s * 0.1, s * 0.44, s * 0.2, s * 0.06);
  ctx.lineWidth = s * 0.06;
  ctx.strokeStyle = color;
  ctx.stroke();
  roundRect(ctx, bl + s * 0.1, bt + s * 0.12, s * 0.3, s * 0.18, s * 0.03);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.fillStyle = "rgb(255 255 255 / 0.67)";
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(bl + s * 0.55 + i * s * 0.1, bt + s * 0.21, s * 0.035, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = accent;
  ctx.fillRect(bl, bt + bh - s * 0.16, bw, s * 0.05);
}

/** Material symbols used in the app bars and menus (24 px viewBox paths). */
export const SVG = {
  settings:
    "M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z",
  more: "M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z",
  refresh:
    "M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z",
  back: "M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z",
  chevron: "M8.59 16.59 13.17 12 8.59 7.41 10 6l6 6-6 6-1.41-1.41z",
  check: "M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z",
};

export function svgIcon(path: string, cls = ""): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true" class="${cls}"><path d="${path}"/></svg>`;
}
