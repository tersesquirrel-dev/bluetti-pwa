/**
 * Power-flow diagram (ported from the Android app's PowerFlow.kt): solar/DC and grid at
 * the top, DC/USB and AC at the bottom, the battery gauge in the middle. While power
 * flows, a line takes the node's colour and dots travel along it (towards the battery
 * for inputs, away for outputs), faster with more power.
 */
import { formatMinutes, formatPower, type Reading } from "../protocol/reading";
import { alpha, colors, drawText, measure, prepare } from "./canvas";
import * as Icons from "./icons";

type NodeIcon = "sun" | "plug" | "usb" | "socket";

interface Node {
  label: string;
  watts: number | null;
  cx: number;
  cy: number;
  isInput: boolean;
  icon: NodeIcon;
  top: boolean;
  left: boolean;
}

const active = (n: Node) => (n.watts ?? 0) > 0;

/** A path as straight segments, so positions along it can be found (Compose's PathMeasure). */
class Polyline {
  pts: [number, number][] = [];
  lens: number[] = [0];
  add(x: number, y: number) {
    const p = this.pts[this.pts.length - 1];
    if (p) this.lens.push(this.lens[this.lens.length - 1] + Math.hypot(x - p[0], y - p[1]));
    this.pts.push([x, y]);
  }
  get length() {
    return this.lens[this.lens.length - 1];
  }
  at(d: number): [number, number] {
    let i = 1;
    while (i < this.lens.length - 1 && this.lens[i] < d) i++;
    const seg = this.lens[i] - this.lens[i - 1] || 1;
    const t = (d - this.lens[i - 1]) / seg;
    const [x0, y0] = this.pts[i - 1];
    const [x1, y1] = this.pts[i];
    return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
  }
  stroke(ctx: CanvasRenderingContext2D) {
    ctx.beginPath();
    this.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  }
}

/** Node → vertical → rounded corner → horizontal → gauge side. */
function flowPath(n: Node, cx: number, cy: number, nodeR: number, gaugeR: number): Polyline {
  const lineY = n.top ? cy - 13 : cy + 13;
  const gaugeX = n.left ? cx - gaugeR - 10 : cx + gaugeR + 10;
  const gap = nodeR + 4;
  const sx = n.cx;
  const sy = n.cy + (n.top ? gap : -gap);
  const corner = Math.min(16, Math.abs(lineY - sy));
  const dirY = n.top ? 1 : -1;
  const dirX = n.left ? 1 : -1;
  const p = new Polyline();
  p.add(sx, sy);
  p.add(sx, lineY - dirY * corner);
  // quadratic corner, control point at (sx, lineY)
  const x0 = sx, y0 = lineY - dirY * corner, x2 = sx + dirX * corner, y2 = lineY;
  for (let i = 1; i <= 8; i++) {
    const t = i / 8;
    const u = 1 - t;
    p.add(u * u * x0 + 2 * u * t * sx + t * t * x2, u * u * y0 + 2 * u * t * lineY + t * t * y2);
  }
  p.add(gaugeX, lineY);
  return p;
}

export function describe(r: Reading | null): string {
  if (!r) return "No reading yet";
  const soc = r.soc !== null ? `Battery ${Math.trunc(r.soc)} percent. ` : "";
  return (
    `${soc}Solar ${formatPower(r.dcIn)}, grid ${formatPower(r.acIn)}, ` +
    `DC output ${formatPower(r.dcOut)}, AC output ${formatPower(r.acOut)}.`
  );
}

function etaLines(r: Reading | null): [string, string] {
  if (!r) return ["", ""];
  const eta = r.eta();
  if (!eta) {
    return r.reportedMinutes !== null ? [formatMinutes(Math.round(r.reportedMinutes)), "left"] : ["", "idle"];
  }
  if (eta.kind === "charged") return ["Full", ""];
  if (eta.kind === "toFull") return [formatMinutes(eta.minutes), "to full"];
  return [formatMinutes(eta.minutes), "left"];
}

export function drawPowerFlow(canvas: HTMLCanvasElement, reading: Reading | null, connected: boolean, seconds: number) {
  const { ctx, w, h } = prepare(canvas);
  const c = colors();
  const nodeR = 23;
  const gaugeR = 60;
  const cx = w / 2;
  const cy = h / 2 + 2;
  const lx = nodeR + 6;
  const rx = w - nodeR - 6;
  const ty = nodeR + 6;
  const by = h - nodeR - 6;

  const gv = reading?.gridVoltage ?? null;
  const gridLabel = gv === null ? "Grid" : gv > 0 ? `Grid · ${Math.trunc(gv)} V` : "Grid off";
  const nodes: Node[] = [
    { label: "Solar / DC", watts: reading?.dcIn ?? null, cx: lx, cy: ty, isInput: true, icon: "sun", top: true, left: true },
    { label: gridLabel, watts: reading?.acIn ?? null, cx: rx, cy: ty, isInput: true, icon: "plug", top: true, left: false },
    { label: "DC / USB", watts: reading?.dcOut ?? null, cx: lx, cy: by, isInput: false, icon: "usb", top: false, left: true },
    { label: "AC", watts: reading?.acOut ?? null, cx: rx, cy: by, isInput: false, icon: "socket", top: false, left: false },
  ];
  const color = (n: Node) => (n.isInput ? c.green : c.orange);

  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const n of nodes) {
    const path = flowPath(n, cx, cy, nodeR, gaugeR);
    if (!active(n)) {
      path.stroke(ctx);
      ctx.lineWidth = 3;
      ctx.strokeStyle = c.faint;
      ctx.stroke();
      continue;
    }
    path.stroke(ctx);
    ctx.lineWidth = 4;
    ctx.strokeStyle = alpha(color(n), 0.3);
    ctx.stroke();
    const gap = 16;
    const speed = 14 + (Math.min(n.watts!, 2500) / 2500) * 46; // px/s
    ctx.fillStyle = color(n);
    for (let d = (seconds * speed) % gap; d < path.length; d += gap) {
      const [x, y] = path.at(n.isInput ? d : path.length - d);
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  for (const n of nodes) {
    let iconColor: string;
    if (active(n)) {
      ctx.fillStyle = alpha(color(n), 0.28);
      ctx.beginPath();
      ctx.arc(n.cx, n.cy, nodeR + 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = color(n);
      iconColor = "#ffffff";
    } else {
      ctx.fillStyle = c.faint;
      iconColor = c.muted;
    }
    ctx.beginPath();
    ctx.arc(n.cx, n.cy, nodeR, 0, Math.PI * 2);
    ctx.fill();
    const half = nodeR * 0.62;
    const box = { x: n.cx - half, y: n.cy - half, w: 2 * half };
    if (n.icon === "sun") Icons.sun(ctx, box, iconColor);
    else if (n.icon === "plug") Icons.plug(ctx, box, iconColor);
    else if (n.icon === "usb") Icons.usb(ctx, box, iconColor);
    else Icons.socket(ctx, box, iconColor, active(n) ? color(n) : c.bg);

    // Value and label beside the node.
    const gap = nodeR + 12;
    const width = w / 2 - gap - 20;
    const value = measure(ctx, formatPower(n.watts), 20, c.text, 700, width);
    const label = measure(ctx, n.label, 12, c.muted, 400, width);
    const x = (l: { width: number }) => (n.left ? n.cx + gap : n.cx - gap - Math.min(l.width, width));
    drawText(ctx, value, x(value), n.cy - value.height + 2);
    drawText(ctx, label, x(label), n.cy + 3);
  }

  drawGauge(ctx, reading, connected, cx, cy, gaugeR, c, seconds);
}

function drawGauge(
  ctx: CanvasRenderingContext2D,
  r: Reading | null,
  connected: boolean,
  cx: number,
  cy: number,
  gaugeR: number,
  c: ReturnType<typeof colors>,
  seconds: number,
) {
  const w = 11;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const start = 135;
  const sweep = 270;
  const arc = (from: number, span: number, color: string, width: number) => {
    ctx.beginPath();
    ctx.arc(cx, cy, gaugeR, rad(from), rad(from + span));
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  arc(start, sweep, c.faint, w);

  const soc = r?.soc ?? null;
  if (r && soc !== null) {
    const span = (sweep * Math.max(soc, 1)) / 100;
    arc(start, span, soc <= 15 ? c.red : c.green, w);
    if (r.isCharging && soc < 100) {
      // Charging: a lighter band sweeps along the filled arc.
      const band = 26;
      const pulse = (seconds / 2.2) % 1;
      const pos = (span + band) * pulse - band;
      const lo = Math.max(pos, 0);
      const hi = Math.min(pos + band, span);
      if (hi > lo) arc(start + lo, hi - lo, "rgb(255 255 255 / 0.45)", w - 3);
    }
  }

  // Percentage: big number, small "%".
  const num = soc !== null ? `${Math.trunc(soc)}` : connected ? "…" : "—";
  const big = measure(ctx, num, 40, c.text, 700);
  const pct = soc !== null ? measure(ctx, "%", 17, c.text, 700) : null;
  const total = big.width + (pct?.width ?? 0);
  const x0 = cx - total / 2;
  const baseline = cy + 8;
  drawText(ctx, big, x0, baseline - big.baseline);
  if (pct) drawText(ctx, pct, x0 + big.width, baseline - pct.baseline);

  const [main, sub] = etaLines(r);
  if (main) {
    const m = measure(ctx, main, 13, c.text, 700);
    drawText(ctx, m, cx - m.width / 2, cy + 14);
  }
  if (sub) {
    const s = measure(ctx, sub, 12, c.muted);
    drawText(ctx, s, cx - s.width / 2, cy + 31);
  }
}
