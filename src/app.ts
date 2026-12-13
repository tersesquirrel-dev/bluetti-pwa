/**
 * Bluetti Monitor for the browser: application state (the Android app's BluettiApp.kt and
 * MainActivity.kt), screen routing by #hash, and the dashboard.
 */
import { NAME_PREFIXES, SERVICE_UUID, WebBluetoothTransport, hasWebBluetooth } from "./ble/transport";
import { DEMO_STATION, demoStation, sampleHistory } from "./demo";
import { type FoundStation, type MonitorState, StationMonitor, type State } from "./monitor";
import { historyStore, Prefs } from "./prefs";
import { Devices } from "./protocol/devices";
import type { StationTransport } from "./protocol/client";
import type { BluettiEncryption } from "./protocol/encryption";
import { EnumValue } from "./protocol/fields";
import { History } from "./protocol/history";
import { enumText } from "./protocol/reading";
import { prepare, reducedMotion } from "./ui/canvas";
import { drawChart, RANGES } from "./ui/chart";
import { alertDialog, esc, switchHtml } from "./ui/dom";
import * as Icons from "./ui/icons";
import { describe, drawPowerFlow } from "./ui/powerflow";
import { renderScreen, type Screen } from "./ui/screens";

declare const __VERSION__: string;
export const VERSION = typeof __VERSION__ === "string" ? __VERSION__ : "dev";

// ------------------------------------------------------------------ app state

export class App {
  readonly demo = new URLSearchParams(location.search).has("demo");
  readonly supported = this.demo || hasWebBluetooth();
  readonly prefs = new Prefs();
  readonly history: History;
  readonly monitor: StationMonitor;
  /** Output switches waiting for the station to confirm a change. */
  pending = new Set<string>();
  /** Stations the person picked in this session, by the browser's device id. */
  private readonly devices = new Map<string, BluetoothDevice>();
  private demoLink: Promise<{ station: StationTransport; encryption: () => BluettiEncryption }> | null = null;
  private listeners = new Set<() => void>();
  private lastReading: unknown = null;

  constructor() {
    this.history = this.demo ? sampleHistory() : new History(historyStore);
    if (this.demo) this.demoLink = demoStation();
    let demoEncryption: (() => BluettiEncryption) | undefined;
    this.monitor = new StationMonitor({
      transportFor: (s) => this.transportFor(s),
      intervalSeconds: this.prefs.interval,
      encryptionFactory: this.demo ? () => demoEncryption!() : undefined,
      onWrite: (w) => {
        this.pending.delete(w.field);
        if (!w.ok) alertDialog("Could not switch", w.message, [{ label: "OK" }]);
        this.changed();
      },
    });
    this.demoLink?.then((l) => (demoEncryption = l.encryption));

    this.monitor.subscribe((s) => {
      if (s.reading && s.reading !== this.lastReading) {
        this.lastReading = s.reading;
        this.history.add(s.reading.totalIn, s.reading.totalOut, s.reading.soc);
      }
      // Remember the model and encryption flag of the station we connected to.
      const saved = this.prefs.station;
      if (!this.demo && s.station && saved?.id === s.station.id && s.station.encrypted !== saved.encrypted) {
        this.prefs.setStation({ ...saved, encrypted: s.station.encrypted ?? saved.encrypted });
      }
      this.changed();
    });

    setInterval(() => this.saveHistory(), 5 * 60 * 1000);
    addEventListener("pagehide", () => {
      this.saveHistory();
      this.monitor.disconnect();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") this.saveHistory();
    });
    // Retry right away when Bluetooth comes back on.
    if (hasWebBluetooth()) {
      navigator.bluetooth.addEventListener?.("availabilitychanged", (e: Event) => {
        if ((e as Event & { value?: boolean }).value) this.monitor.pollNow();
      });
    }
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
  }

  changed() {
    for (const fn of this.listeners) fn();
  }

  get state(): MonitorState {
    return this.monitor.state;
  }

  private async transportFor(station: FoundStation): Promise<StationTransport | null> {
    if (this.demo) return (await this.demoLink!).station;
    const device = await this.knownDevice(station);
    if (!device) return null;
    await waitForAdvert(device, (m) => this.monitor.log(m));
    return new WebBluetoothTransport(device);
  }

  /**
   * The station as a device this page may use without the chooser: picked in this visit,
   * or remembered by the browser from an earlier visit (getDevices). Null when the
   * browser didn't keep the permission, so the person must tap Connect.
   */
  private async knownDevice(station: FoundStation): Promise<BluetoothDevice | null> {
    const known = this.devices.get(station.id);
    if (known) return known;
    if (!navigator.bluetooth.getDevices) {
      this.monitor.log("This browser doesn't remember Bluetooth stations between visits (no getDevices); tap Connect");
      return null;
    }
    let all: BluetoothDevice[] = [];
    try {
      all = await navigator.bluetooth.getDevices();
    } catch (e) {
      this.monitor.log(`getDevices failed: ${(e as Error).message}`);
    }
    const device = all.find((d) => d.id === station.id) ?? all.find((d) => d.name === station.name) ?? null;
    if (!device) {
      this.monitor.log(`The browser didn't keep permission for ${station.name} (${all.length} remembered); tap Connect`);
      return null;
    }
    this.monitor.log(`Browser remembered ${device.name ?? station.name}`);
    this.devices.set(station.id, device);
    return device;
  }

  /** Connect to the saved station: silently when the browser allows it, else through the chooser (needs a tap). */
  async reconnect() {
    const saved = this.demo ? DEMO_STATION : this.prefs.station;
    if (!saved) return this.chooseStation();
    if (this.demo || (await this.knownDevice(saved))) return this.monitor.connect(saved);
    return this.chooseStation();
  }

  /** First start: connect to the saved station when allowed. */
  start() {
    if (this.demo) {
      this.useStation(DEMO_STATION);
      return;
    }
    const saved = this.prefs.station;
    if (this.supported && saved && this.prefs.autoConnect) this.monitor.connect(saved);
  }

  /** The browser's station chooser (stands in for the Android app's scan list). Needs a tap. */
  async chooseStation() {
    if (this.demo) return this.useStation(DEMO_STATION);
    if (!hasWebBluetooth()) return;
    let device: BluetoothDevice;
    try {
      device = await navigator.bluetooth.requestDevice({
        filters: NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
        optionalServices: [SERVICE_UUID],
      });
    } catch (e) {
      const name = (e as Error)?.name;
      if (name === "NotFoundError" || name === "AbortError") return; // chooser closed
      alertDialog("Bluetooth isn't available", (e as Error)?.message || String(e), [{ label: "OK" }]);
      return;
    }
    const model = Devices.modelFromName(device.name);
    if (!model) {
      alertDialog("Not a supported station", `${device.name ?? "This device"} isn't a Bluetti model this app knows.`, [
        { label: "OK" },
      ]);
      return;
    }
    this.devices.set(device.id, device);
    const saved = this.prefs.station;
    const same = saved && (saved.id === device.id || saved.name === device.name);
    this.useStation({
      id: device.id,
      name: device.name ?? model,
      model,
      encrypted: same ? saved!.encrypted : null,
    });
  }

  useStation(station: FoundStation) {
    if (!this.demo) this.prefs.setStation(station);
    this.monitor.connect(station);
  }

  async forget() {
    this.prefs.setStation(null);
    await this.monitor.forgetStation();
    this.changed();
  }

  /** Poll now if connected, else reconnect to the saved station. */
  refresh() {
    const saved = this.demo ? DEMO_STATION : this.prefs.station;
    if (this.state.status.state === "CONNECTED") this.monitor.pollNow();
    else if (saved) this.reconnect();
  }

  setInterval(seconds: number) {
    this.prefs.setInterval(seconds);
    this.monitor.intervalSeconds = this.prefs.interval;
  }

  setSwitch(field: string, on: boolean) {
    this.pending.add(field);
    this.changed();
    this.monitor.setSwitch(field, on);
  }

  stopMonitoring() {
    this.monitor.disconnect();
    this.saveHistory();
  }

  saveHistory() {
    if (!this.demo) this.history.save();
  }
}

/**
 * Wait until a remembered station is advertising, where the browser supports it: Chrome
 * may refuse a GATT connect to a device it hasn't seen since it started. Best effort.
 */
async function waitForAdvert(device: BluetoothDevice, log: (m: string) => void, ms = 10_000): Promise<void> {
  if (typeof device.watchAdvertisements !== "function" || device.gatt?.connected) return;
  const abort = new AbortController();
  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => {
        log("No advertisement seen; trying to connect anyway");
        resolve();
      }, ms);
      device.addEventListener("advertisementreceived", () => {
        clearTimeout(t);
        resolve();
      }, { once: true });
      device.watchAdvertisements({ signal: abort.signal }).catch((e: Error) => {
        clearTimeout(t);
        reject(e);
      });
    });
  } catch (e) {
    log(`watchAdvertisements unavailable: ${(e as Error).message}`);
  } finally {
    abort.abort();
  }
}

// ------------------------------------------------------------------ dashboard

const OUTPUTS: [string, string][] = [
  ["ctrl_ac", "AC output"],
  ["ctrl_dc", "DC / USB output"],
];

const AC_MODES: Record<string, string> = {
  STOP: "Off",
  INVERTER_OUTPUT: "Inverter (from battery)",
  BYPASS_OUTPUT_C: "Grid passthrough",
  BYPASS_OUTPUT_D: "Grid passthrough",
  LOAD_MATCHING: "Load matching",
};

/** Short footer text while not connected; the header shows the full message. */
function footerStatus(state: State): string {
  if (state === "SCANNING") return "Scanning…";
  if (state === "CONNECTING") return "Connecting…";
  if (state === "RECONNECTING") return "Reconnecting…";
  return "Not connected";
}

function stationPicture(canvas: HTMLCanvasElement) {
  const { ctx, w } = prepare(canvas);
  const ink = getComputedStyle(canvas).color;
  ctx.globalAlpha = 1;
  Icons.station(ctx, { x: 0, y: 0, w }, ink, getComputedStyle(document.documentElement).getPropertyValue("--orange").trim());
}

class Dashboard {
  private root: HTMLElement;
  private flow!: HTMLCanvasElement;
  private chart!: HTMLCanvasElement;
  private hoverX: number | null = null;
  private frame = 0;
  private start = performance.now();
  private tick: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly app: App, host: HTMLElement) {
    this.root = host;
    host.innerHTML = `
      <header class="appbar">
        <div class="titles">
          <canvas class="pic" width="40" height="40" style="width:40px;height:40px;color:var(--on-surface);opacity:.82"></canvas>
          <div><h1 id="title"></h1><div class="sub" id="subtitle"></div></div>
        </div>
        <button class="icon-btn" id="settings" aria-label="Settings" title="Settings">${Icons.svgIcon(Icons.SVG.settings)}</button>
        <button class="icon-btn" id="more" aria-label="More" title="More" aria-haspopup="menu">${Icons.svgIcon(Icons.SVG.more)}</button>
      </header>
      <main>
        <div id="notice"></div>
        <div class="gap8"></div>
        <canvas id="flow" role="img"></canvas>
        <div class="gap16"></div>
        <div class="section">
          <div class="segmented" role="group" aria-label="Chart range">${RANGES.map(
            ([label], i) => `<button data-range="${i}">${label}</button>`,
          ).join("")}</div>
          <div class="gap12"></div>
          <canvas id="chart" aria-label="Power and battery history"></canvas>
          <div class="legend"><span style="--c:var(--green)">In</span><span style="--c:var(--orange)">Out</span><span style="--c:var(--blue)">Battery</span></div>
        </div>
        <div id="info"></div>
        <div class="gap12"></div>
        <div class="section" id="outputs"></div>
        <div class="gap12"></div>
        <div class="footer"><span class="dot" id="dot"></span><span id="updated"></span></div>
        <div class="gap24"></div>
      </main>`;
    this.flow = host.querySelector("#flow")!;
    this.chart = host.querySelector("#chart")!;
    stationPicture(host.querySelector(".pic")!);

    host.querySelector("#settings")!.addEventListener("click", () => (location.hash = "settings"));
    host.querySelector("#more")!.addEventListener("click", (e) => this.menu(e));
    host.querySelectorAll<HTMLButtonElement>("[data-range]").forEach((b) =>
      b.addEventListener("click", () => {
        app.prefs.setChartRange(Number(b.dataset.range));
        this.update();
      }),
    );
    host.querySelector("#outputs")!.addEventListener("change", (e) => this.onSwitch(e));
    host.querySelector("#notice")!.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("#choose")) app.chooseStation();
    });
    const scrub = (e: PointerEvent) => {
      this.hoverX = e.offsetX;
      this.drawChart();
    };
    this.chart.addEventListener("pointermove", scrub);
    this.chart.addEventListener("pointerdown", scrub);
    this.chart.addEventListener("pointerleave", () => {
      this.hoverX = null;
      this.drawChart();
    });
    this.chart.addEventListener("pointerup", (e) => {
      if (e.pointerType !== "mouse") {
        this.hoverX = null;
        this.drawChart();
      }
    });

    // Keep the time axis and "updated" text moving between readings.
    this.tick = setInterval(() => this.footer(), 1000);
    this.update();
    this.loop();
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    if (this.tick) clearInterval(this.tick);
  }

  private menu(e: Event) {
    e.stopPropagation();
    const old = this.root.querySelector(".menu");
    if (old) return old.remove();
    const connected = this.app.state.status.state === "CONNECTED";
    const m = document.createElement("div");
    m.className = "menu";
    m.setAttribute("role", "menu");
    m.innerHTML = `<button role="menuitem" data-a="refresh">${Icons.svgIcon(Icons.SVG.refresh)}Refresh now</button>
      <button role="menuitem" data-a="stop"><span style="width:24px"></span>${connected ? "Disconnect" : "Stop"}</button>`;
    m.addEventListener("click", (ev) => {
      const a = (ev.target as HTMLElement).closest("button")?.dataset.a;
      m.remove();
      if (a === "refresh") this.app.refresh();
      if (a === "stop") this.app.stopMonitoring();
    });
    this.root.append(m);
    setTimeout(() => document.addEventListener("click", () => m.remove(), { once: true }));
  }

  private onSwitch(e: Event) {
    const input = e.target as HTMLInputElement;
    const field = input.id;
    const label = OUTPUTS.find(([f]) => f === field)?.[1] ?? field;
    if (input.checked) {
      this.app.setSwitch(field, true);
      return;
    }
    input.checked = true; // stays on until confirmed
    alertDialog("Turn off?", `Turn off ${label}? Anything plugged into it loses power.`, [
      { label: "Cancel" },
      { label: "Turn off", action: () => this.app.setSwitch(field, false) },
    ]);
  }

  update() {
    const app = this.app;
    const s = app.state;
    const connected = s.status.state === "CONNECTED";
    const st = s.station;
    const model = st?.model ?? (app.prefs.station?.model || null);

    this.root.querySelector("#title")!.textContent = model ? `Bluetti ${Devices.displayName(model)}` : "Bluetti Monitor";
    this.root.querySelector("#subtitle")!.textContent =
      connected && st ? st.name + (st.encrypted ? " · encrypted" : "") : s.status.message || "Not connected";

    // Unsupported browser, or nothing connected and nothing happening: say what to do.
    const notice = this.root.querySelector("#notice")!;
    const idle = s.status.state === "IDLE" || s.status.state === "ERROR";
    let html = "";
    if (!app.supported) {
      html = `<div class="section" style="margin-top:8px">
        <div class="card-title">This browser can't use Bluetooth</div>
        <div class="hint" style="font-size:14px;line-height:20px">Bluetti Monitor talks to the station over Web Bluetooth, which works in Chrome and Edge on Android, Windows, macOS, Linux and ChromeOS. iPhone and iPad browsers, Firefox and Safari don't have it.</div>
      </div>`;
    } else if (idle && !connected) {
      const saved = app.prefs.station;
      const text = saved
        ? `Connect to your ${Devices.displayName(saved.model)}, or pick another station. Close the BLUETTI app first: a station accepts one connection at a time.`
        : "Pick your power station to connect. Close the BLUETTI app first: a station accepts one connection at a time.";
      html = `<div class="section" style="margin-top:8px">
        <div class="card-title">${saved ? "Not connected" : "No station selected"}</div>
        <div class="hint" style="font-size:14px;line-height:20px">${esc(text)}</div>
        <div class="gap8"></div>
        <div class="row" style="padding:0">
          ${saved ? `<button class="btn" id="reconnect">Connect</button><button class="btn text" id="choose">Choose another</button>` : `<button class="btn" id="choose">Choose station</button>`}
        </div>
      </div>`;
    }
    if (notice.innerHTML !== html) {
      notice.innerHTML = html;
      notice.querySelector("#reconnect")?.addEventListener("click", () => app.reconnect());
    }

    this.root.querySelectorAll<HTMLButtonElement>("[data-range]").forEach((b) =>
      b.setAttribute("aria-pressed", String(Number(b.dataset.range) === app.prefs.chartRange)),
    );

    const r = s.reading;
    const rows: [string, string][] = [];
    const mode = r?.extra.get("ac_output_mode");
    if (mode instanceof EnumValue) rows.push(["AC mode", AC_MODES[mode.name] ?? enumText(mode.name)]);
    const charging = r?.extra.get("ctrl_charging_mode");
    if (charging instanceof EnumValue) rows.push(["Charging mode", enumText(charging.name)]);
    const info = this.root.querySelector("#info")!;
    const infoHtml = rows.length
      ? `<div class="gap12"></div><div class="section">${rows
          .map(([l, v]) => `<div class="row"><span class="grow">${esc(l)}</span><span class="value">${esc(v)}</span></div>`)
          .join("")}</div>`
      : "";
    if (info.innerHTML !== infoHtml) info.innerHTML = infoHtml;

    const values = r?.values() ?? new Map();
    const outputs = this.root.querySelector("#outputs")!;
    const outHtml = OUTPUTS.map(([field, label], i) => {
      const available = connected && s.switches.includes(field);
      const on = values.get(field);
      const enabled = available && typeof on === "boolean" && !app.pending.has(field);
      return `${i ? '<div class="divider"></div>' : ""}<div class="row">
        <label class="grow" for="${field}" style="color:${available ? "var(--on-surface)" : "var(--muted)"}">${label}</label>
        ${switchHtml(field, on === true, enabled, label)}</div>`;
    }).join("");
    if (outputs.innerHTML !== outHtml) outputs.innerHTML = outHtml;

    this.flow.setAttribute("aria-label", describe(r));
    this.footer();
    this.drawChart();
    this.drawFlow();
  }

  private footer() {
    const s = this.app.state;
    const state = s.status.state;
    const color =
      state === "CONNECTED" ? "var(--green)"
      : state === "ERROR" ? "var(--red)"
      : state === "IDLE" ? "var(--muted)"
      : "var(--orange)";
    let text = footerStatus(state);
    const updated = s.reading?.updated;
    if (state === "CONNECTED" && updated) {
      const ago = Math.max(0, Math.floor((Date.now() - updated) / 1000));
      text = ago < 2 ? "Updated just now" : ago < 120 ? `Updated ${ago} s ago` : `Updated ${Math.floor(ago / 60)} min ago`;
    }
    (this.root.querySelector("#dot") as HTMLElement).style.setProperty("--c", color);
    this.root.querySelector("#updated")!.textContent = text;
    if (Date.now() % 10_000 < 1000) this.drawChart();
  }

  private drawChart() {
    drawChart(this.chart, this.app.history, this.app.prefs.chartRange, this.app.prefs.interval, this.hoverX);
  }

  private drawFlow() {
    const s = this.app.state;
    drawPowerFlow(this.flow, s.reading, s.status.state === "CONNECTED", (performance.now() - this.start) / 1000);
  }

  /** Animate the flow dots and charging band only while power flows. */
  private loop() {
    const step = () => {
      const r = this.app.state.reading;
      if (r && (r.totalIn > 0 || r.totalOut > 0) && !reducedMotion()) this.drawFlow();
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
}

// ------------------------------------------------------------------ updates

/**
 * The service worker caches each new version in the background and takes over at once
 * (skipWaiting + claim), but the open page keeps running the code it loaded. When a new
 * worker takes over a page that already had one, offer a reload instead of forcing it:
 * reloading drops the Bluetooth connection.
 */
function watchForUpdates() {
  const sw = navigator.serviceWorker;
  const hadController = !!sw.controller;
  sw.register("sw.js")
    .then((reg) => {
      const check = () => reg.update().catch(() => {});
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") check();
      });
      setInterval(check, 60 * 60 * 1000);
    })
    .catch(() => {});
  sw.addEventListener("controllerchange", () => {
    if (hadController) showUpdateBar();
  });
}

function showUpdateBar() {
  if (document.getElementById("update-bar")) return;
  const bar = document.createElement("div");
  bar.id = "update-bar";
  bar.className = "update-bar";
  bar.setAttribute("role", "status");
  bar.innerHTML = `<span>Update ready</span><button class="btn text" id="update-reload">Reload</button>`;
  bar.querySelector("button")!.addEventListener("click", () => location.reload());
  document.body.append(bar);
}

// ------------------------------------------------------------------ routing

function boot() {
  const app = new App();
  const host = document.getElementById("app")!;
  let dashboard: Dashboard | null = null;
  let screen: { update(): void } | null = null;

  const route = () => {
    dashboard?.destroy();
    dashboard = null;
    screen = null;
    (document.getElementById("dialog") as HTMLDialogElement).close();
    const name = location.hash.slice(1) as Screen | "";
    if (!name) {
      dashboard = new Dashboard(app, host);
    } else {
      screen = renderScreen(name, app, host);
    }
    scrollTo(0, 0);
  };
  app.subscribe(() => (dashboard ?? screen)?.update());
  addEventListener("hashchange", route);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", route);
  let resize: ReturnType<typeof setTimeout>;
  addEventListener("resize", () => {
    clearTimeout(resize);
    resize = setTimeout(() => dashboard?.update(), 100);
  });
  route();
  app.start();

  if ("serviceWorker" in navigator && location.protocol !== "file:") watchForUpdates();
}

if (typeof document !== "undefined") boot();
