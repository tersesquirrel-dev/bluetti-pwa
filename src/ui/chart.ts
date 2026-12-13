/**
 * History chart (ported from the Android app's HistoryChart.kt): input and output power
 * as filled areas, battery level as a line over the full height (0–100 %). Gaps in the
 * data break the lines. Touch and drag (or hover) to read the values at a point in time.
 */
import type { History, Sample } from "../protocol/history";
import { now } from "../protocol/history";
import { formatPower } from "../protocol/reading";
import { alpha, colors, drawText, measure, prepare } from "./canvas";

/** Label, span and tick spacing in seconds. */
export const RANGES: [string, number, number][] = [
  ["15 min", 15 * 60, 5 * 60],
  ["1 h", 3600, 15 * 60],
  ["24 h", 24 * 3600, 6 * 3600],
];

function niceMax(value: number): number {
  for (const step of [100, 200, 250, 500, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000]) {
    if (value <= step) return step;
  }
  return (Math.trunc(value / 5000) + 1) * 5000;
}

const axisLabel = (w: number) => (w >= 1000 ? `${(w / 1000).toFixed(1)} kW` : `${Math.trunc(w)} W`);

function is24h(): boolean {
  return !new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12;
}

function tickTime(t: number): string {
  const d = new Date(t * 1000);
  const m = String(d.getMinutes()).padStart(2, "0");
  if (is24h()) return `${String(d.getHours()).padStart(2, "0")}:${m}`;
  return `${d.getHours() % 12 || 12}:${m}`;
}

function hoverTime(t: number): string {
  const d = new Date(t * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  if (is24h()) return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  return `${d.getHours() % 12 || 12}:${p(d.getMinutes())}:${p(d.getSeconds())} ${d.getHours() < 12 ? "AM" : "PM"}`;
}

function segments(data: Sample[], maxGap: number): Sample[][] {
  const out: Sample[][] = [[data[0]]];
  for (let i = 1; i < data.length; i++) {
    if (data[i].t - data[i - 1].t > maxGap) out.push([data[i]]);
    else out[out.length - 1].push(data[i]);
  }
  return out;
}

export function drawChart(
  canvas: HTMLCanvasElement,
  history: History,
  rangeIndex: number,
  intervalSeconds: number,
  hoverX: number | null,
  at = now(),
) {
  const { ctx, w: W, h: H } = prepare(canvas);
  const c = colors();
  const [, seconds, tick] = RANGES[Math.min(2, Math.max(0, rangeIndex))];
  const start = at - seconds;
  const data = history.series(seconds, at);
  const labelH = measure(ctx, "8", 11, c.muted).height;

  const peak = Math.max(50, ...data.map((s) => Math.max(s.powerIn, s.powerOut)));
  const topW = niceMax(peak * 1.05);
  const labelW = measure(ctx, "8888 W", 11, c.muted).width + 6;
  const plot = { left: labelW, top: 6, right: W - 4, bottom: H - labelH - 6 };
  const pw = plot.right - plot.left;
  const ph = plot.bottom - plot.top;

  const xOf = (t: number) => plot.left + ((t - start) / seconds) * pw;
  const yOf = (w: number) => plot.bottom - (Math.min(w, topW) / topW) * ph;
  const ySoc = (s: number) => plot.bottom - (s / 100) * ph;

  const hline = (y: number, dashed: boolean) => {
    ctx.beginPath();
    ctx.setLineDash(dashed ? [4, 4] : []);
    ctx.moveTo(plot.left, y);
    ctx.lineTo(plot.right, y);
    ctx.lineWidth = 1;
    ctx.strokeStyle = c.faint;
    ctx.stroke();
    ctx.setLineDash([]);
  };

  // Grid: dashed lines at the top and middle, labels on the left.
  for (const frac of [1, 0.5]) {
    const y = plot.bottom - frac * ph;
    hline(y, true);
    const l = measure(ctx, axisLabel(topW * frac), 11, c.muted);
    drawText(ctx, l, labelW - 6 - l.width, y - l.height / 2);
  }
  hline(plot.bottom, false);

  // Time ticks.
  for (let t = (Math.trunc(start / tick) + 1) * tick; t < at; t += tick) {
    const x = xOf(t);
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.moveTo(x, plot.top);
    ctx.lineTo(x, plot.bottom);
    ctx.strokeStyle = c.faint;
    ctx.stroke();
    ctx.setLineDash([]);
    const l = measure(ctx, tickTime(t), 11, c.muted);
    drawText(ctx, l, x - l.width / 2, plot.bottom + 3);
  }

  if (!data.length) {
    const l = measure(ctx, "No data yet", 13, c.muted);
    drawText(ctx, l, plot.left + pw / 2 - l.width / 2, plot.top + ph / 2 - l.height / 2);
    return;
  }

  const maxGap = Math.max(intervalSeconds * 4, seconds > 3600 ? 90 : 20);
  const segs = segments(data, maxGap);
  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.left - 1, plot.top - 4, pw + 2, ph + 5);
  ctx.clip();
  ctx.lineWidth = 1.8;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const [value, color] of [
    [(s: Sample) => s.powerIn, c.green],
    [(s: Sample) => s.powerOut, c.orange],
  ] as [(s: Sample) => number, string][]) {
    for (const seg of segs) {
      ctx.beginPath();
      seg.forEach((s, i) => (i ? ctx.lineTo(xOf(s.t), yOf(value(s))) : ctx.moveTo(xOf(s.t), yOf(value(s)))));
      const line = new Path2D();
      seg.forEach((s, i) => (i ? line.lineTo(xOf(s.t), yOf(value(s))) : line.moveTo(xOf(s.t), yOf(value(s)))));
      ctx.lineTo(xOf(seg[seg.length - 1].t), plot.bottom);
      ctx.lineTo(xOf(seg[0].t), plot.bottom);
      ctx.closePath();
      ctx.fillStyle = alpha(color, 0.22);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.stroke(line);
    }
  }
  for (const seg of segs) {
    ctx.beginPath();
    let started = false;
    for (const s of seg) {
      if (s.soc === null) continue;
      if (!started) ctx.moveTo(xOf(s.t), ySoc(s.soc));
      else ctx.lineTo(xOf(s.t), ySoc(s.soc));
      started = true;
    }
    ctx.strokeStyle = c.blue;
    ctx.stroke();
  }
  ctx.restore();

  if (hoverX !== null && hoverX >= plot.left && hoverX <= plot.right) {
    const t = start + ((hoverX - plot.left) / pw) * seconds;
    const s = data.reduce((best, d) => (Math.abs(d.t - t) < Math.abs(best.t - t) ? d : best));
    const x = xOf(s.t);
    ctx.beginPath();
    ctx.moveTo(x, plot.top);
    ctx.lineTo(x, plot.bottom);
    ctx.lineWidth = 1;
    ctx.strokeStyle = c.muted;
    ctx.stroke();
    const lines = [hoverTime(s.t), `In ${formatPower(s.powerIn)}`, `Out ${formatPower(s.powerOut)}`];
    if (s.soc !== null) lines.push(`Battery ${Math.trunc(s.soc)}%`);
    const layouts = lines.map((l) => measure(ctx, l, 12, c.text));
    const pad = 8;
    const bw = Math.max(...layouts.map((l) => l.width)) + 2 * pad;
    const lineH = layouts[0].height;
    const bh = lineH * layouts.length + pad;
    const bx = x + pad + bw < plot.right ? x + pad : x - pad - bw;
    const top = plot.top + 4;
    ctx.beginPath();
    ctx.roundRect(bx, top, bw, bh, 6);
    ctx.fillStyle = c.card;
    ctx.fill();
    layouts.forEach((l, i) => drawText(ctx, l, bx + pad, top + pad / 2 + i * lineH));
  }
}
