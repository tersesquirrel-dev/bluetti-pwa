/**
 * Settings and its sub-screens (ported from the Android app's SettingsScreens.kt and
 * LicensesScreen.kt). Background monitoring is shown greyed out: a web page can't keep
 * a Bluetooth link open after it is closed.
 */
import type { App } from "../app";
import { VERSION } from "../app";
import { Devices } from "../protocol/devices";
import { formatValue } from "../protocol/reading";
import { prepare } from "./canvas";
import { esc, switchHtml, toast } from "./dom";
import * as Icons from "./icons";

export type Screen = "settings" | "details" | "registers" | "log" | "licenses";

export const PROJECT_URL = "https://github.com/tersesquirrel-dev/bluetti-pwa";

interface View {
  update(): void;
}

function subScreen(host: HTMLElement, title: string, body: string, back: string, actions = ""): void {
  host.innerHTML = `<header class="appbar sub-screen">
      <button class="icon-btn" id="back" aria-label="Back" title="Back">${Icons.svgIcon(Icons.SVG.back)}</button>
      <h1>${esc(title)}</h1>${actions}
    </header><main>${body}</main>`;
  host.querySelector("#back")!.addEventListener("click", () => (location.hash = back));
}

const navRow = (screen: Screen, title: string, hint: string) =>
  `<a class="nav-row" href="#${screen}" style="text-decoration:none;color:inherit">
    <span class="grow" style="flex:1"><span style="display:block">${esc(title)}</span><span class="hint">${esc(hint)}</span></span>
    ${Icons.svgIcon(Icons.SVG.chevron, "chev")}</a>`;

// ------------------------------------------------------------------ settings

function settings(app: App, host: HTMLElement): View {
  subScreen(
    host,
    "Settings",
    `<div class="heading">Power station</div>
    <div class="section"><div class="station-card">
      <canvas width="46" height="46" style="color:var(--on-surface);opacity:.82"></canvas>
      <div style="flex:1" id="saved"></div>
      <button class="btn outlined" id="forget">Forget</button>
    </div></div>

    <div class="heading-row"><div class="heading">Nearby</div>
      <button class="btn text" id="scan">Choose station</button></div>
    <div class="hint" style="margin:0 4px">Your browser lists the stations in range. The station accepts one Bluetooth connection at a time: close the BLUETTI app first.</div>

    <div class="heading">Updates</div>
    <div class="section">
      <div class="row"><div style="flex:1"><div>Update every</div><div class="hint">1 to 300 seconds</div></div>
        <div class="field" id="interval-field"><input id="interval" inputmode="numeric" maxlength="3" aria-label="Update every, seconds" value="${app.prefs.interval}"><span class="value">s</span></div></div>
      <div class="divider"></div>
      <label class="switch-row" for="autoconnect"><span style="flex:1">Connect to this station on start</span>
        ${switchHtml("autoconnect", app.prefs.autoConnect, true, "Connect to this station on start")}</label>
    </div>

    <div class="heading">Background</div>
    <div class="section">
      <div class="switch-row disabled-block" style="cursor:default"><span style="flex:1">
        <span style="display:block">Keep watching in the background</span>
        <span class="hint" style="display:block">Not available in the browser: a web page can't keep a Bluetooth connection after it is closed. Keep this tab open to stay connected.</span></span>
        ${switchHtml("background", false, false, "Keep watching in the background (not available)")}</div>
    </div>

    <div class="heading">Advanced</div>
    <div class="section">
      ${navRow("details", "Details", "Every field the station reports")}<div class="divider"></div>
      ${navRow("registers", "Registers", "Read raw Modbus registers")}<div class="divider"></div>
      ${navRow("log", "Log", "Connection and Bluetooth traffic")}
    </div>

    <div class="heading">About</div>
    <div class="section">
      <div>Bluetti Monitor ${esc(VERSION)}</div><div class="gap8" style="height:4px"></div>
      <div class="hint">Unofficial, not affiliated with BLUETTI. Talks to the station directly over Bluetooth LE; no cloud, no account. GPL-2.0-or-later. A port of Bluetti Monitor for Android.</div>
      <a class="btn text" style="padding:0;display:inline-flex;align-items:center;text-decoration:none" href="${PROJECT_URL}" target="_blank" rel="noopener">${esc(PROJECT_URL.replace("https://", ""))}</a>
      <div class="divider"></div>
      ${navRow("licenses", "Open-source licenses", "This app's license and the code it builds on")}
    </div><div class="gap24"></div>`,
    "",
  );
  const pic = host.querySelector("canvas")!;
  const { ctx, w } = prepare(pic);
  Icons.station(ctx, { x: 0, y: 0, w }, getComputedStyle(pic).color, getComputedStyle(document.documentElement).getPropertyValue("--orange").trim());

  host.querySelector("#forget")!.addEventListener("click", () => app.forget());
  host.querySelector("#scan")!.addEventListener("click", () => app.chooseStation());
  if (!app.supported) (host.querySelector("#scan") as HTMLButtonElement).disabled = true;
  const input = host.querySelector("#interval") as HTMLInputElement;
  input.addEventListener("input", () => {
    input.value = input.value.replace(/\D/g, "").slice(0, 3);
    const v = Number(input.value);
    const ok = input.value !== "" && v >= 1 && v <= 300;
    host.querySelector("#interval-field")!.classList.toggle("error", !ok);
    if (ok) app.setInterval(v);
  });
  host.querySelector("#autoconnect")!.addEventListener("change", (e) => app.prefs.setAutoConnect((e.target as HTMLInputElement).checked));

  const update = () => {
    const s = app.demo ? app.state.station : app.prefs.station;
    const connected = app.state.status.state === "CONNECTED";
    host.querySelector("#saved")!.innerHTML = s
      ? `<div style="font-size:16px;font-weight:500">${esc(s.model ? `Bluetti ${Devices.displayName(s.model)}` : s.name)}</div>
         <div class="hint">${esc(s.name)}${s.encrypted ? " · encrypted" : ""}${connected ? " · connected" : ""}</div>`
      : `<div style="font-size:16px;font-weight:500">No station selected</div><div class="hint">Tap Choose station to pick one</div>`;
    (host.querySelector("#forget") as HTMLButtonElement).disabled = !s || app.demo;
  };
  update();
  return { update };
}

// ------------------------------------------------------------------ details

function details(app: App, host: HTMLElement): View {
  subScreen(host, "Details", `<div id="list"></div>`, "settings");
  const list = host.querySelector("#list")!;
  const update = () => {
    const s = app.state;
    const values = new Map(s.reading?.values() ?? []);
    for (const [k, v] of s.info) values.set(k, v);
    const rows = [...values].filter(([, v]) => v !== null && v !== undefined).sort(([a], [b]) => a.localeCompare(b));
    const html = rows.length
      ? `<div class="select">${rows
          .map(([k, v]) => `<div class="kv"><span class="k">${esc(k)}</span><span class="v">${esc(formatValue(v))}</span></div>`)
          .join("")}</div><div class="gap24"></div>`
      : `<div class="hint" style="padding:16px 0">No readings yet. Connect to a station first.</div>`;
    if (list.innerHTML !== html) list.innerHTML = html;
  };
  update();
  return { update };
}

// ------------------------------------------------------------------ registers

function registers(app: App, host: HTMLElement): View {
  subScreen(
    host,
    "Registers",
    `<div class="hint" style="margin:8px 0 16px">Read raw Modbus registers to explore what your model reports. Read-only: nothing is written to the station.</div>
    <div class="row" style="gap:8px">
      <div class="labeled"><label for="start">Start</label><div class="field" id="start-f"><input id="start" inputmode="numeric" value="100"></div></div>
      <div class="labeled"><label for="count">Count</label><div class="field" id="count-f"><input id="count" inputmode="numeric" value="16"></div></div>
      <button class="btn" id="read">Read</button>
    </div><div class="gap12"></div><div id="result"></div>`,
    "settings",
  );
  const start = host.querySelector("#start") as HTMLInputElement;
  const count = host.querySelector("#count") as HTMLInputElement;
  const read = host.querySelector("#read") as HTMLButtonElement;
  let busy = false;
  const parsed = () => {
    const s = /^\d+$/.test(start.value) && Number(start.value) <= 65535 ? Number(start.value) : null;
    const c = /^\d+$/.test(count.value) && Number(count.value) >= 1 && Number(count.value) <= 64 ? Number(count.value) : null;
    host.querySelector("#start-f")!.classList.toggle("error", s === null);
    host.querySelector("#count-f")!.classList.toggle("error", c === null);
    return { s, c };
  };
  for (const i of [start, count]) {
    i.addEventListener("input", () => {
      i.value = i.value.replace(/\D/g, "").slice(0, 5);
      update();
    });
  }
  read.addEventListener("click", async () => {
    const { s, c } = parsed();
    if (s === null || c === null) return;
    busy = true;
    update();
    await app.monitor.readRaw(s, c);
    busy = false;
    update();
  });

  const update = () => {
    const connected = app.state.status.state === "CONNECTED";
    const { s, c } = parsed();
    read.disabled = !connected || busy || s === null || c === null;
    const r = app.state.raw;
    let html: string;
    if (!r) html = connected ? "" : `<div class="hint">Connect to a station first.</div>`;
    else if (r.error) html = `<div class="error-text">Register ${r.start}: Error: ${esc(r.error)}</div>`;
    else {
      const p = r.payload!;
      const cell = (b: number) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : "·");
      const rows = [];
      for (let i = 0; i < p.length / 2; i++) {
        const v = (p[2 * i] << 8) | p[2 * i + 1];
        rows.push(
          `<div class="tr"><span>${r.start + i}</span><span>${v}</span><span>0x${v.toString(16).toUpperCase().padStart(4, "0")}</span><span>${esc(cell(p[2 * i]) + cell(p[2 * i + 1]))}</span></div>`,
        );
      }
      html = `<div class="table"><div class="tr th"><span>Register</span><span>Decimal</span><span>Hex</span><span>ASCII</span></div><div class="select">${rows.join("")}</div></div>`;
    }
    const out = host.querySelector("#result")!;
    if (out.innerHTML !== html) out.innerHTML = html;
  };
  update();
  return { update };
}

// ------------------------------------------------------------------ log

function log(app: App, host: HTMLElement): View {
  subScreen(host, "Log", `<div class="section log" id="log"></div><div class="gap24"></div>`, "settings", `<button class="btn text" id="copy">Copy</button>`);
  host.querySelector("#copy")!.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(app.state.log.join("\n"));
      toast("Log copied");
    } catch {
      toast("Could not copy the log");
    }
  });
  const el = host.querySelector("#log")!;
  let shown = -1;
  const update = () => {
    const lines = app.state.log;
    if (lines.length === shown) return;
    const atBottom = innerHeight + scrollY >= document.body.scrollHeight - 40;
    shown = lines.length;
    el.textContent = lines.length ? lines.join("\n") : "Nothing logged yet.";
    if (atBottom) scrollTo(0, document.body.scrollHeight);
  };
  update();
  return { update };
}

// ------------------------------------------------------------------ licenses

const LICENSES: [string, string, string, string][] = [
  ["Bluetti Monitor", "GPL-2.0-or-later", "This app. A port of Bluetti Monitor for Android; portions derived from bluetti-mac.", "LICENSE"],
  ["bluetti-bt-lib and bluetti_mqtt", "MIT", "Register maps and the encryption handshake, ported to TypeScript.", "NOTICE"],
];

function licenses(_app: App, host: HTMLElement): View {
  subScreen(
    host,
    "Open-source licenses",
    LICENSES.map(
      ([name, license, what, file], i) => `<div class="gap12"></div><div class="section">
        <div class="card-title">${esc(name)}</div><div class="value" style="font-size:14px">${esc(license)}</div>
        <div class="gap8" style="height:4px"></div><div class="hint">${esc(what)}</div>
        <button class="btn text" style="padding:0" data-i="${i}" data-file="${file}">Show license</button>
        <div class="license" id="lic${i}" hidden></div></div>`,
    ).join("") + `<div class="gap24"></div>`,
    "settings",
  );
  host.querySelectorAll<HTMLButtonElement>("[data-file]").forEach((b) =>
    b.addEventListener("click", async () => {
      const box = host.querySelector(`#lic${b.dataset.i}`) as HTMLElement;
      if (!box.hidden) {
        box.hidden = true;
        b.textContent = "Show license";
        return;
      }
      if (!box.textContent) {
        try {
          const r = await fetch(`licenses/${b.dataset.file}`);
          if (!r.ok) throw new Error();
          box.textContent = await r.text();
        } catch {
          box.textContent = `The license file is missing from this build: ${b.dataset.file}`;
        }
      }
      box.hidden = false;
      b.textContent = "Hide license";
    }),
  );
  return { update() {} };
}

export function renderScreen(name: Screen, app: App, host: HTMLElement): View {
  const screens: Record<Screen, (a: App, h: HTMLElement) => View> = { settings, details, registers, log, licenses };
  return (screens[name] ?? settings)(app, host);
}
