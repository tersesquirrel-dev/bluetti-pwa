/** Settings, kept in localStorage (the Android app's Prefs.kt). Storage may be missing or full. */
import type { FoundStation } from "./monitor";

function get(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function put(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // storage blocked or full: the setting lasts until the tab closes
  }
}

export class Prefs {
  station: FoundStation | null = this.loadStation();
  interval = clampInterval(Number(get("poll_interval") ?? 3));
  autoConnect = get("station_autoconnect") !== "false";
  chartRange = Math.min(2, Math.max(0, Number(get("chart_range") ?? 1) || 0));

  private loadStation(): FoundStation | null {
    try {
      const s = JSON.parse(get("station") ?? "null");
      return s && typeof s.id === "string" ? s : null;
    } catch {
      return null;
    }
  }

  setStation(s: FoundStation | null) {
    this.station = s;
    put("station", s ? JSON.stringify(s) : null);
  }

  setInterval(seconds: number) {
    this.interval = clampInterval(seconds);
    put("poll_interval", String(this.interval));
  }

  setAutoConnect(v: boolean) {
    this.autoConnect = v;
    put("station_autoconnect", String(v));
  }

  setChartRange(i: number) {
    this.chartRange = i;
    put("chart_range", String(i));
  }
}

function clampInterval(v: number): number {
  return Number.isFinite(v) ? Math.min(300, Math.max(1, Math.round(v))) : 3;
}

export const historyStore = {
  getItem: get,
  setItem: (k: string, v: string) => put(k, v),
};
