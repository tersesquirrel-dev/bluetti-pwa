/**
 * Register field types, ported from the Android app's Fields.kt (from bluetti-bt-lib, MIT).
 *
 * Every register is a big-endian 16-bit word. A field may parse to null (an invalid value).
 */
import { word } from "./bytes";

export type FieldValue = number | boolean | string | bigint | EnumValue | number[] | null;

type Range = { multiplier?: number; min?: number | null; max?: number | null };

export abstract class DeviceField {
  constructor(readonly name: string, readonly address: number, readonly size: number) {}
  abstract parse(data: Uint8Array): FieldValue;
  inRange(_value: FieldValue): boolean {
    return true;
  }
  get writable(): boolean {
    return false;
  }
}

export class UIntField extends DeviceField {
  readonly multiplier: number;
  readonly min: number | null;
  readonly max: number | null;
  constructor(name: string, address: number, o: Range = {}) {
    super(name, address, 1);
    this.multiplier = o.multiplier ?? 1;
    this.min = o.min ?? null;
    this.max = o.max ?? null;
  }
  parse(data: Uint8Array) {
    const v = word(data, 0);
    if (this.multiplier === 1) return v;
    return Math.round(v * this.multiplier * 100) / 100;
  }
  inRange(value: FieldValue) {
    if (typeof value !== "number") return true;
    if (this.min !== null && this.min > value) return false;
    if (this.max !== null && this.max < value) return false;
    return value >= 0;
  }
}

export class DecimalField extends DeviceField {
  readonly scale: number;
  readonly multiplier: number;
  readonly min: number | null;
  readonly max: number | null;
  constructor(name: string, address: number, o: Range & { scale?: number } = {}) {
    super(name, address, 1);
    this.scale = o.scale ?? 1;
    this.multiplier = o.multiplier ?? 1;
    this.min = o.min ?? null;
    this.max = o.max ?? null;
  }
  parse(data: Uint8Array) {
    return (word(data, 0) / 10 ** this.scale) * this.multiplier;
  }
  inRange(value: FieldValue) {
    if (typeof value !== "number") return true;
    if (this.min !== null && this.min > value) return false;
    if (this.max !== null && this.max < value) return false;
    return true;
  }
}

export class DecimalArrayField extends DeviceField {
  readonly scale: number;
  constructor(name: string, address: number, size: number, o: { scale: number }) {
    super(name, address, size);
    this.scale = o.scale;
  }
  parse(data: Uint8Array) {
    return Array.from({ length: this.size }, (_, i) => word(data, i) / 10 ** this.scale);
  }
}

export class BoolField extends DeviceField {
  constructor(name: string, address: number) {
    super(name, address, 1);
  }
  parse(data: Uint8Array) {
    const v = word(data, 0);
    return v === 0 ? false : v === 1 ? true : null;
  }
}

/** Only 1 means on (the AC2P reports 3 for off). */
export class BoolFieldNonZero extends DeviceField {
  constructor(name: string, address: number) {
    super(name, address, 1);
  }
  parse(data: Uint8Array) {
    return word(data, 0) === 1;
  }
}

/** A writable on/off register (output switches and similar). */
export class SwitchField extends BoolField {
  get writable() {
    return true;
  }
}

export class EnumDef {
  constructor(readonly typeName: string, readonly values: Record<number, string>) {}
  of(value: number): EnumValue | null {
    const name = this.values[value];
    return name === undefined ? null : new EnumValue(this, value, name);
  }
  byName(name: string): EnumValue | null {
    const e = Object.entries(this.values).find(([, n]) => n === name);
    return e ? this.of(Number(e[0])) : null;
  }
}

/** A named value of one of the register enums. */
export class EnumValue {
  constructor(readonly def: EnumDef, readonly value: number, readonly name: string) {}
  toString() {
    return this.name;
  }
}

export class EnumField extends DeviceField {
  constructor(name: string, address: number, readonly enumDef: EnumDef) {
    super(name, address, 1);
  }
  parse(data: Uint8Array) {
    return this.enumDef.of(word(data, 0));
  }
}

/** A writable enum register. */
export class SelectField extends EnumField {
  get writable() {
    return true;
  }
}

/** Python's `bytes.rstrip(b"\0").decode("ascii", errors="ignore")`. */
function asciiTrimmed(data: Uint8Array): string {
  let end = data.length;
  while (end > 0 && data[end - 1] === 0) end--;
  let s = "";
  for (let i = 0; i < end; i++) if (data[i] < 128) s += String.fromCharCode(data[i]);
  return s;
}

export class StringField extends DeviceField {
  parse(data: Uint8Array) {
    return asciiTrimmed(data);
  }
}

/** A string whose bytes are swapped in each 16-bit word. */
export class SwapStringField extends DeviceField {
  parse(data: Uint8Array) {
    const s = data.slice();
    for (let i = 0; i + 1 < s.length; i += 2) [s[i], s[i + 1]] = [s[i + 1], s[i]];
    return asciiTrimmed(s);
  }
}

export class SerialNumberField extends DeviceField {
  constructor(name: string, address: number) {
    super(name, address, 4);
  }
  parse(data: Uint8Array) {
    if (data.length !== 8) return null;
    // Unsigned 64-bit, as Kotlin's Long printed through toULong().
    return (
      (BigInt(word(data, 0)) + (BigInt(word(data, 1)) << 16n) + (BigInt(word(data, 2)) << 32n) + (BigInt(word(data, 3)) << 48n)) &
      0xffffffffffffffffn
    );
  }
}

export class VersionField extends DeviceField {
  constructor(name: string, address: number) {
    super(name, address, 2);
  }
  parse(data: Uint8Array) {
    if (data.length !== 4) return null;
    return (word(data, 0) + word(data, 1) * 65536) / 100;
  }
}
