/**
 * Connects to a station, polls it and reconnects when the link drops (ported from the
 * Android app's StationMonitor.kt). The UI subscribes to its state and calls its methods.
 */
import { StationClient, StationError, type StationTransport } from "./protocol/client";
import type { BluettiEncryption } from "./protocol/encryption";
import { type DeviceProfile, Devices } from "./protocol/devices";
import type { FieldValue } from "./protocol/fields";
import { planReads, Reading, STATIC_FIELDS } from "./protocol/reading";

export type State = "IDLE" | "SCANNING" | "CONNECTING" | "CONNECTED" | "RECONNECTING" | "ERROR";

export interface Status {
  state: State;
  message: string;
}

/** A station the browser can reach; id is the browser's opaque device id. */
export interface FoundStation {
  id: string;
  name: string;
  model: string;
  encrypted: boolean | null;
}

export interface WriteResult {
  field: string;
  ok: boolean;
  message: string;
}

/** Result of a raw register read: payload or error message. */
export interface RawResult {
  start: number;
  count: number;
  payload: Uint8Array | null;
  error: string | null;
}

export interface MonitorState {
  status: Status;
  station: FoundStation | null;
  reading: Reading | null;
  info: Map<string, FieldValue>;
  switches: string[];
  raw: RawResult | null;
  log: string[];
  wantConnected: boolean;
}

/** Opens the link to a station, or null when the browser can't reach it any more. */
export type TransportFor = (station: FoundStation) => Promise<StationTransport | null>;

export interface MonitorOptions {
  transportFor: TransportFor;
  intervalSeconds?: number;
  /** Backoff after a failed connect, doubling up to 60 s (ms). */
  firstBackoffMs?: number;
  /** Pause before reconnecting after the link drops (ms). */
  reconnectDelayMs?: number;
  challengeWaitMs?: number;
  /** Only for simulated stations, which sign with their own key. */
  encryptionFactory?: () => BluettiEncryption;
  onWrite?: (w: WriteResult) => void;
}

export const LOG_LINES = 5000;

const pad = (n: number) => String(n).padStart(2, "0");
const clock = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

export class StationMonitor {
  intervalSeconds: number;
  private readonly transportFor: TransportFor;
  private readonly firstBackoffMs: number;
  private readonly reconnectDelayMs: number;
  private readonly challengeWaitMs: number | undefined;
  private readonly encryptionFactory: (() => BluettiEncryption) | undefined;
  private readonly onWrite: (w: WriteResult) => void;

  private s: MonitorState = {
    status: { state: "IDLE", message: "Not connected" },
    station: null,
    reading: null,
    info: new Map(),
    switches: [],
    raw: null,
    log: [],
    wantConnected: false,
  };
  private listeners = new Set<(s: MonitorState) => void>();

  private client: StationClient | null = null;
  private device: DeviceProfile | null = null;
  private run: Promise<void> | null = null;
  /** Bumped on every connect/disconnect so a stale loop stops. */
  private generation = 0;
  private wake: (() => void) | null = null;
  private woken = false;

  constructor(o: MonitorOptions) {
    this.transportFor = o.transportFor;
    this.intervalSeconds = o.intervalSeconds ?? 3;
    this.firstBackoffMs = o.firstBackoffMs ?? 3000;
    this.reconnectDelayMs = o.reconnectDelayMs ?? 2000;
    this.challengeWaitMs = o.challengeWaitMs;
    this.encryptionFactory = o.encryptionFactory;
    this.onWrite = o.onWrite ?? (() => {});
  }

  // ---------------------------------------------------------------- state

  get state(): MonitorState {
    return this.s;
  }

  subscribe(fn: (s: MonitorState) => void): () => void {
    this.listeners.add(fn);
    fn(this.s);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<MonitorState>) {
    this.s = { ...this.s, ...patch };
    for (const fn of this.listeners) fn(this.s);
  }

  private setState(state: State, message = "") {
    this.set({ status: { state, message } });
  }

  log(message: string) {
    const line = `${clock()}  ${message}`;
    const log = this.s.log.length >= LOG_LINES ? this.s.log.slice(this.s.log.length - LOG_LINES + 1) : this.s.log;
    this.set({ log: [...log, line] });
  }

  // ------------------------------------------------------------ public API

  connect(station: FoundStation): Promise<void> {
    return this.doConnect(station);
  }

  disconnect(): Promise<void> {
    return this.doDisconnect();
  }

  /** Poll now, or retry now while waiting. */
  pollNow() {
    this.woken = true;
    this.wake?.();
  }

  /** Clear what belonged to the forgotten station. */
  async forgetStation() {
    await this.doDisconnect();
    this.device = null;
    this.set({ station: null, reading: null, info: new Map() });
  }

  async setSwitch(field: string, on: boolean): Promise<void> {
    const c = this.client;
    const d = this.device;
    if (!c || !d) return this.onWrite({ field, ok: false, message: "Not connected" });
    const cmd = d.buildWriteCommand(field, on);
    if (!cmd) return this.onWrite({ field, ok: false, message: `${field} is not writable on this model` });
    this.log(`Setting ${field} -> ${on ? "on" : "off"}`);
    try {
      await c.write(cmd.address, cmd.value);
    } catch (e) {
      return this.onWrite({ field, ok: false, message: (e as Error).message || "Write failed" });
    }
    this.onWrite({ field, ok: true, message: "" });
    await sleep(500);
    this.pollNow();
  }

  async readRaw(start: number, count: number): Promise<void> {
    const c = this.client;
    if (!c) return this.set({ raw: { start, count, payload: null, error: "Not connected" } });
    try {
      this.set({ raw: { start, count, payload: await c.read(start, count), error: null } });
    } catch (e) {
      this.set({ raw: { start, count, payload: null, error: (e as Error).message } });
    }
  }

  // -------------------------------------------------------------- internals

  /** Sleep, but wake early on pollNow. */
  private nap(ms: number): Promise<void> {
    if (this.woken) {
      this.woken = false;
      return Promise.resolve();
    }
    return new Promise((res) => {
      const t = setTimeout(done, ms);
      const self = this;
      function done() {
        clearTimeout(t);
        if (self.wake === done) self.wake = null;
        self.woken = false;
        res();
      }
      this.wake = done;
    });
  }

  private async doConnect(station: FoundStation) {
    await this.doDisconnect();
    const gen = ++this.generation;
    this.set({ wantConnected: true });
    this.run = this.runStation(station, gen).catch((e) => {
      this.log(`Internal error: ${e}`);
      this.setState("ERROR", `Error: ${(e as Error).message}`);
    });
  }

  private async doDisconnect() {
    this.generation++;
    this.set({ wantConnected: false });
    this.pollNow();
    const run = this.run;
    this.run = null;
    await this.closeClient();
    await run;
    this.woken = false;
    if (this.s.status.state !== "IDLE" && this.s.status.state !== "SCANNING") this.setState("IDLE", "Disconnected");
  }

  private async closeClient() {
    const c = this.client;
    if (!c) return;
    this.client = null;
    try {
      await c.disconnect();
    } catch {
      // ignored
    }
  }

  private live(gen: number) {
    return this.s.wantConnected && gen === this.generation;
  }

  private use(station: FoundStation): boolean {
    this.set({ station });
    this.device = Devices.build(station.model);
    if (!this.device) {
      this.setState("ERROR", `Unsupported model ${station.model}`);
      this.set({ wantConnected: false });
      return false;
    }
    return true;
  }

  /** Connect, poll until told to stop, reconnect with backoff on failure. */
  private async runStation(station: FoundStation, gen: number) {
    let backoff = this.firstBackoffMs;
    let first = true;
    if (!this.use(station)) return;
    while (this.live(gen)) {
      const name = Devices.displayName(station.model);
      this.setState(first ? "CONNECTING" : "RECONNECTING", `Connecting to ${name}…`);
      const transport = await this.transportFor(station);
      if (!this.live(gen)) return;
      if (!transport) {
        this.setState("ERROR", "Can't reach your station. Tap Choose station and pick it again.");
        this.set({ wantConnected: false });
        return;
      }
      const c = new StationClient(transport, {
        encryptedHint: station.encrypted,
        onDisconnect: () => this.pollNow(),
        log: (m) => this.log(m),
        challengeWaitMs: this.challengeWaitMs,
        encryptionFactory: this.encryptionFactory,
      });
      try {
        await c.connect();
      } catch (e) {
        if (!this.live(gen)) return;
        const msg = (e as Error).message || "Connect failed";
        this.log(msg);
        this.setState("RECONNECTING", `${msg} Retrying in ${Math.round(backoff / 1000)} s…`);
        await this.nap(backoff);
        backoff = Math.min(backoff * 2, 60_000);
        first = false;
        continue;
      }
      if (!this.live(gen)) {
        await c.disconnect().catch(() => {});
        return;
      }
      this.client = c;
      backoff = this.firstBackoffMs;
      first = false;
      if (c.isEncrypted !== station.encrypted) {
        station = { ...station, encrypted: c.isEncrypted };
        this.set({ station });
      }
      this.set({ switches: this.device!.switchFields.map((f) => f.name) });
      this.setState("CONNECTED", `Connected to ${name}${c.isEncrypted ? " (encrypted)" : ""}`);
      await this.readStatic(c);
      try {
        await this.pollLoop(c, station.model, gen);
      } catch (e) {
        this.log(`Polling stopped: ${(e as Error).message}`);
      }
      if (this.client === c) await this.closeClient();
      this.set({ switches: [] });
      if (this.live(gen)) {
        this.setState("RECONNECTING", "Connection lost, reconnecting…");
        await sleep(this.reconnectDelayMs);
      }
    }
  }

  private async readStatic(c: StationClient) {
    const d = this.device;
    if (!d) return;
    const info = new Map<string, FieldValue>();
    for (const f of d.fields) {
      if (!STATIC_FIELDS.has(f.name)) continue;
      try {
        for (const [k, v] of d.parse(f.address, await c.read(f.address, f.size))) info.set(k, v);
      } catch (e) {
        if (!(e instanceof StationError)) throw e;
        this.log(`Could not read ${f.name}: ${e.message}`);
      }
    }
    if (info.size) this.set({ info });
  }

  private async pollLoop(c: StationClient, model: string, gen: number) {
    const d = this.device;
    if (!d) return;
    const reads = planReads(d);
    let failures = 0;
    while (this.live(gen)) {
      if (!c.isConnected) return;
      const values = new Map<string, FieldValue>();
      let ok = false;
      for (const [start, count] of reads) {
        let payload: Uint8Array;
        try {
          payload = await c.read(start, count);
        } catch (e) {
          if (!(e instanceof StationError)) throw e;
          this.log(`Read ${start}+${count} failed: ${e.message}`);
          if (!c.isConnected) return;
          continue;
        }
        ok = true;
        for (const [k, v] of d.parse(start, payload)) values.set(k, v);
      }
      if (!this.live(gen)) return;
      if (ok) {
        failures = 0;
        this.set({ reading: Reading.fromValues(model, values) });
      } else if (++failures >= 3) {
        throw new StationError("station stopped answering");
      }
      await this.nap(this.intervalSeconds * 1000);
    }
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
