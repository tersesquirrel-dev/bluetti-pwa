/**
 * Reading history: every sample for the last hour, one-minute averages for 24 hours
 * (ported from the Android app's History.kt). Saved to a string store (localStorage
 * in the browser), so the 24 h chart survives reloads.
 */

/** One point of history; t in epoch seconds. */
export interface Sample {
  t: number;
  powerIn: number;
  powerOut: number;
  soc: number | null;
}

export const RAW_SECONDS = 3600;
export const MINUTE_SECONDS = 24 * 3600;

export const now = () => Date.now() / 1000;

/** Where history is saved: localStorage in the browser, a Map in tests. */
export interface TextStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function average(samples: Sample[]): Sample {
  const n = samples.length;
  const socs = samples.map((s) => s.soc).filter((s): s is number => s !== null);
  const t0 = samples[0].t;
  return {
    t: t0 - (t0 % 60) + 30,
    powerIn: samples.reduce((a, s) => a + s.powerIn, 0) / n,
    powerOut: samples.reduce((a, s) => a + s.powerOut, 0) / n,
    soc: socs.length ? socs.reduce((a, b) => a + b, 0) / socs.length : null,
  };
}

export class History {
  private raw: Sample[] = [];
  private minutes: Sample[] = [];
  private bucket: Sample[] = [];
  private bucketStart: number | null = null;

  constructor(private readonly store: TextStore | null = null, private readonly key = "history") {
    if (store) this.load();
  }

  add(powerIn: number, powerOut: number, soc: number | null, t = now()): void {
    const s = { t, powerIn, powerOut, soc };
    this.raw.push(s);
    const minute = t - (t % 60);
    if (this.bucketStart !== null && minute !== this.bucketStart) this.flushBucket();
    this.bucketStart = minute;
    this.bucket.push(s);
    this.trim(t);
  }

  /** Samples for the last [seconds]: raw up to an hour, minute averages beyond. */
  series(seconds: number, at = now()): Sample[] {
    const start = at - seconds;
    if (seconds <= RAW_SECONDS) return this.raw.filter((s) => s.t >= start);
    const current = this.bucket.length ? [average(this.bucket)] : [];
    return [...this.minutes, ...current].filter((s) => s.t >= start);
  }

  private flushBucket() {
    if (this.bucket.length) this.minutes.push(average(this.bucket));
    this.bucket = [];
  }

  private trim(at: number) {
    if (this.raw.length && this.raw[0].t < at - RAW_SECONDS) this.raw = this.raw.filter((s) => s.t >= at - RAW_SECONDS);
    if (this.minutes.length && this.minutes[0].t < at - MINUTE_SECONDS) {
      this.minutes = this.minutes.filter((s) => s.t >= at - MINUTE_SECONDS);
    }
  }

  // Text, one sample per line: "r|m,t,in,out,soc" (soc empty when unknown), as on Android.

  serialize(): string {
    const line = (k: string, s: Sample) => `${k},${s.t},${s.powerIn},${s.powerOut},${s.soc ?? ""}\n`;
    let text = "v1\n";
    for (const s of this.raw) text += line("r", s);
    for (const s of this.minutes) text += line("m", s);
    if (this.bucket.length) text += line("m", average(this.bucket));
    return text;
  }

  save(): void {
    try {
      this.store?.setItem(this.key, this.serialize());
    } catch {
      // Storage full or blocked: history just isn't kept across reloads.
    }
  }

  private load(): void {
    try {
      const text = this.store?.getItem(this.key);
      if (!text) return;
      const raw: Sample[] = [];
      const minutes: Sample[] = [];
      for (const line of text.split("\n").slice(1)) {
        const p = line.split(",");
        if (p.length !== 5) continue;
        const s = { t: +p[1], powerIn: +p[2], powerOut: +p[3], soc: p[4] === "" ? null : +p[4] };
        if (p[0] === "r") raw.push(s);
        else if (p[0] === "m") minutes.push(s);
      }
      this.raw = raw;
      this.minutes = minutes;
    } catch {
      this.raw = [];
      this.minutes = [];
    }
    this.trim(now());
  }
}
