/** A snapshot of the station's state (ported from the Android app's Reading.kt). */
import { Devices, type DeviceProfile } from "./devices";
import { EnumValue, type FieldValue } from "./fields";

/** Read once on connect, not on every poll. */
export const STATIC_FIELDS = new Set(["device_type", "device_sn", "wifi_name", "version_bms", "version_arm", "version_dsp"]);

/** Fields shown in the dashboard. Everything else lands in Reading.extra. */
const CORE = new Set([
  "total_battery_percent", "ac_input_power", "dc_input_power",
  "ac_output_power", "dc_output_power", "ctrl_ac", "ctrl_dc",
  "ac_output_on", "dc_output_on", "ac_input_voltage", "time_remaining",
  "device_type", "device_sn",
]);

/**
 * Merge nearby fields into as few [start, count] reads as possible.
 * bluetti-bt-lib reads every field on its own; merging cuts a poll from ~10
 * round trips to ~3. Static fields (type, serial, versions) are left out.
 */
export function planReads(device: DeviceProfile, maxGap = 8, maxCount = 32): [number, number][] {
  const groups: [number, number][] = [];
  const fields = device.fields.filter((f) => !STATIC_FIELDS.has(f.name)).sort((a, b) => a.address - b.address);
  for (const f of fields) {
    const end = f.address + f.size;
    const last = groups[groups.length - 1];
    if (last && f.address - (last[0] + last[1]) <= maxGap && end - last[0] <= maxCount) {
      last[1] = Math.max(last[1], end - last[0]);
    } else {
      groups.push([f.address, f.size]);
    }
  }
  return groups;
}

export type Eta = { kind: "charged" } | { kind: "toFull"; minutes: number } | { kind: "toEmpty"; minutes: number };

/** Kotlin's round(): half to even. */
function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

export interface ReadingInit {
  model: string;
  updated?: number;
  soc?: number | null;
  acIn?: number | null;
  dcIn?: number | null;
  acOut?: number | null;
  dcOut?: number | null;
  acOn?: boolean | null;
  dcOn?: boolean | null;
  gridVoltage?: number | null;
  reportedMinutes?: number | null;
  extra?: Map<string, FieldValue>;
}

export class Reading {
  readonly model: string;
  readonly updated: number;
  readonly soc: number | null;
  readonly acIn: number | null;
  readonly dcIn: number | null;
  readonly acOut: number | null;
  readonly dcOut: number | null;
  readonly acOn: boolean | null;
  readonly dcOn: boolean | null;
  readonly gridVoltage: number | null;
  readonly reportedMinutes: number | null;
  readonly extra: Map<string, FieldValue>;

  constructor(r: ReadingInit) {
    this.model = r.model;
    this.updated = r.updated ?? Date.now();
    this.soc = r.soc ?? null;
    this.acIn = r.acIn ?? null;
    this.dcIn = r.dcIn ?? null;
    this.acOut = r.acOut ?? null;
    this.dcOut = r.dcOut ?? null;
    this.acOn = r.acOn ?? null;
    this.dcOn = r.dcOn ?? null;
    this.gridVoltage = r.gridVoltage ?? null;
    this.reportedMinutes = r.reportedMinutes ?? null;
    this.extra = r.extra ?? new Map();
  }

  get totalIn(): number {
    return (this.acIn ?? 0) + (this.dcIn ?? 0);
  }
  get totalOut(): number {
    return (this.acOut ?? 0) + (this.dcOut ?? 0);
  }
  get isCharging(): boolean {
    return this.totalIn > this.totalOut + 30;
  }

  /** Every value, core fields under their register names, for the details list. */
  values(): Map<string, FieldValue> {
    const m = new Map<string, FieldValue>([
      ["total_battery_percent", this.soc],
      ["ac_input_power", this.acIn],
      ["dc_input_power", this.dcIn],
      ["ac_output_power", this.acOut],
      ["dc_output_power", this.dcOut],
      ["ctrl_ac", this.acOn],
      ["ctrl_dc", this.dcOn],
      ["ac_input_voltage", this.gridVoltage],
    ]);
    for (const [k, v] of this.extra) m.set(k, v);
    return m;
  }

  /**
   * Time to full/empty: a rough estimate from capacity and net power that ignores
   * inverter losses and charge tapering. Small net values are noise or passthrough.
   */
  eta(): Eta | null {
    const cap = Devices.capacityWh(this.model);
    const soc = this.soc;
    if (cap === null || soc === null) return null;
    const net = this.totalIn - this.totalOut;
    if (soc >= 100 && this.totalIn > 0) return { kind: "charged" };
    if (net > 30 && soc < 100) {
      const minutes = (((100 - soc) / 100) * cap) / net * 60;
      return minutes <= 99 * 60 ? { kind: "toFull", minutes: roundHalfEven(minutes) } : null;
    }
    if (net < -30 && soc > 0) {
      const minutes = ((soc / 100) * cap) / -net * 60;
      return minutes <= 99 * 60 ? { kind: "toEmpty", minutes: roundHalfEven(minutes) } : null;
    }
    return null;
  }

  static fromValues(model: string, values: Map<string, FieldValue>): Reading {
    const num = (v: FieldValue | undefined) => (typeof v === "number" ? v : null);
    const flag = (v: FieldValue | undefined) => (typeof v === "boolean" ? v : null);
    const voltage = num(values.get("ac_input_voltage"));
    const hours = num(values.get("time_remaining"));
    const extra = new Map([...values].filter(([k]) => !CORE.has(k)));
    return new Reading({
      model,
      soc: num(values.get("total_battery_percent")),
      acIn: num(values.get("ac_input_power")),
      dcIn: num(values.get("dc_input_power")),
      acOut: num(values.get("ac_output_power")),
      dcOut: num(values.get("dc_output_power")),
      acOn: flag(values.has("ctrl_ac") ? values.get("ctrl_ac") : values.get("ac_output_on")),
      dcOn: flag(values.has("ctrl_dc") ? values.get("ctrl_dc") : values.get("dc_output_on")),
      gridVoltage: voltage !== null && voltage >= 0 && voltage <= 300 ? voltage : null,
      // time_remaining is in hours (minutes / 60); 99.9 h means "idle".
      reportedMinutes: hours === null || hours <= 0 || hours >= 99.8 ? null : hours * 60,
      extra,
    });
  }
}

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.trunc(minutes / 60);
  const m = minutes % 60;
  return m !== 0 ? `${h} h ${m} min` : `${h} h`;
}

export function formatPower(w: number | null | undefined): string {
  if (w === null || w === undefined) return "—";
  // Java's %.1f rounds half up on the decimal value (1450 W is "1.5 kW"); toFixed would give 1.4.
  if (Math.abs(w) >= 1000) return `${((Math.sign(w) * Math.round(Math.abs(w) / 100)) / 10).toFixed(1)} kW`;
  return `${roundHalfEven(w)} W`;
}

/** Python's `name.replace("_", " ").title()`. */
export function enumText(name: string): string {
  let out = "";
  let prevLetter = false;
  for (const c of name.replace(/_/g, " ")) {
    out += prevLetter ? c.toLowerCase() : c.toUpperCase();
    prevLetter = /\p{L}/u.test(c);
  }
  return out;
}

/** A value from a field, for the details list ("on", "Inverter Output", "12.5"). */
export function formatValue(v: FieldValue | undefined): string {
  if (v === null || v === undefined) return "—";
  if (v instanceof EnumValue) return enumText(v.name);
  if (typeof v === "boolean") return v ? "on" : "off";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  if (typeof v === "bigint") return v.toString();
  if (Array.isArray(v)) return v.map((x) => formatValue(x)).join(", ");
  return String(v);
}
