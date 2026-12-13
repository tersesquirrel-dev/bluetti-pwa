/** One model's register map, and model lookup (ported from the Android app's Devices.kt). */
import { WriteCommand } from "./modbus";
import { type DeviceField, EnumValue, type FieldValue, SelectField, SwitchField } from "./fields";
import * as Generated from "./generated";

export class DeviceProfile {
  readonly fields: DeviceField[];
  readonly packFields: DeviceField[];

  constructor(
    readonly model: string,
    readonly iotVersion: number,
    fields: DeviceField[],
    packFields: DeviceField[] = [],
    readonly maxPacks = 0,
  ) {
    this.fields = [...fields].sort((a, b) => a.address - b.address);
    this.packFields = [...packFields].sort((a, b) => a.address - b.address);
  }

  get switchFields(): DeviceField[] {
    return this.fields.filter((f) => f instanceof SwitchField);
  }

  get selectFields(): DeviceField[] {
    return this.fields.filter((f) => f instanceof SelectField);
  }

  /** Parse a register payload read from [start]; fields not wholly inside it are skipped. */
  parse(start: number, data: Uint8Array, packNum: number | null = null): Map<string, FieldValue> {
    const end = start + Math.floor(data.length / 2); // exclusive
    const parsed = new Map<string, FieldValue>();
    for (const f of [...this.fields, ...this.packFields]) {
      if (f.address < start || f.address + f.size > end) continue;
      const offset = 2 * (f.address - start);
      const value = f.parse(data.slice(offset, offset + 2 * f.size));
      if (!f.inRange(value)) continue;
      const key = packNum !== null && this.packFields.includes(f) ? `pack_${packNum}_${f.name}` : f.name;
      parsed.set(key, value);
    }
    return parsed;
  }

  /** The write for a switch (boolean) or select (EnumValue, name or number) field, or null. */
  buildWriteCommand(name: string, value: boolean | number | string | EnumValue): WriteCommand | null {
    const field = this.fields.find((f) => f.name === name && f.writable);
    if (!field) return null;
    let raw: number | null = null;
    if (field instanceof SwitchField) {
      if (typeof value === "boolean") raw = value ? 1 : 0;
      else if (typeof value === "number") raw = value;
    } else if (field instanceof SelectField) {
      if (value instanceof EnumValue) raw = value.value;
      else if (typeof value === "number") raw = value;
      else if (typeof value === "string") raw = field.enumDef.byName(value)?.value ?? null;
    }
    return raw === null ? null : new WriteCommand(field.address, raw);
  }

  copy(model: string): DeviceProfile {
    return new DeviceProfile(model, this.iotVersion, this.fields, this.packFields, this.maxPacks);
  }
}

/**
 * The Elite 200 V2 is not in a bluetti-bt-lib release yet. A real unit
 * (encrypted BLE, BMS 41275) answers with the Elite 100 V2 register layout,
 * so that map is reused; writing the DC switch (2012) was confirmed on it.
 */
const nameRe = new RegExp(Generated.NAME_PATTERN);
const extraNameRe = /^(PR200V2|E200V2|Elite\s200\sV2)(\d+)$/;
const extraModels = new Set(["Elite 200 V2", "E200V2", "PR200V2"]);

const CAPACITY_WH: Record<string, number> = {
  AC2A: 204, AC60: 403, AC60P: 504, AC70: 768, AC70P: 864,
  AC180: 1152, AC180P: 1440, AC200L: 2048, AC200M: 2048,
  AC200PL: 2048, AC300: 3072, AC500: 5120, EB3A: 268,
  EP500: 5100, EP500P: 5100, EL30V2: 288, PR30V2: 288,
  EL100V2: 1024, PR100V2: 1024,
  "Elite 200 V2": 2073.6, E200V2: 2073.6, PR200V2: 2073.6,
};

const DISPLAY_NAMES: Record<string, string> = {
  EL30V2: "Elite 30 V2", PR30V2: "Elite 30 V2",
  EL100V2: "Elite 100 V2", PR100V2: "Elite 100 V2",
  E200V2: "Elite 200 V2", PR200V2: "Elite 200 V2",
  EL10: "Elite 10",
};

export const Devices = {
  get supportedModels(): Set<string> {
    return new Set([...Object.keys(Generated.all), ...extraModels]);
  },

  /** Model prefix from a BLE name such as `Elite 200 V22439000498574`. */
  modelFromName(name: string | null | undefined): string | null {
    if (!name) return null;
    for (const re of [nameRe, extraNameRe]) {
      const m = name.match(re);
      if (!m) continue;
      if (m[1] in Generated.all || extraModels.has(m[1])) return m[1];
    }
    return null;
  },

  build(model: string): DeviceProfile | null {
    const gen = Generated.all[model];
    if (gen) return gen();
    if (extraModels.has(model)) return Generated.all.EL100V2().copy(model);
    return null;
  },

  displayName(model: string): string {
    return DISPLAY_NAMES[model] ?? model;
  },

  capacityWh(model: string): number | null {
    return CAPACITY_WH[model] ?? null;
  },
};

export const Enums = Generated.Enums;
