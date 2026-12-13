/** Modbus RTU frames as Bluetti stations use them (unit id 1). */

export const READ = 3;
export const WRITE = 6;

export function crc16(data: Uint8Array, length = data.length): number {
  let crc = 0xffff;
  for (let i = 0; i < length; i++) {
    crc ^= data[i];
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}

/** A request: read registers (function 3) or write one register (function 6). */
export abstract class ModbusCommand {
  readonly bytes: Uint8Array;

  constructor(readonly fn: number, a: number, b: number) {
    const f = new Uint8Array(8);
    f[0] = 1;
    f[1] = fn;
    f[2] = (a >> 8) & 0xff;
    f[3] = a & 0xff;
    f[4] = (b >> 8) & 0xff;
    f[5] = b & 0xff;
    const crc = crc16(f, 6);
    f[6] = crc & 0xff;
    f[7] = crc >> 8;
    this.bytes = f;
  }

  /** Expected response length in bytes. */
  abstract responseSize(): number;

  isExceptionResponse(r: Uint8Array): boolean {
    return r.length >= 2 && r[1] === this.fn + 0x80;
  }

  isValidResponse(r: Uint8Array): boolean {
    if (r.length < 3) return false;
    const crc = crc16(r, r.length - 2);
    return r[r.length - 2] === (crc & 0xff) && r[r.length - 1] === crc >> 8;
  }

  /** Size of the response that starts with [buffer] (an exception reply is shorter). */
  expectedSize(buffer: Uint8Array): number {
    return this.isExceptionResponse(buffer) ? 5 : this.responseSize();
  }
}

export class ReadCommand extends ModbusCommand {
  constructor(readonly address: number, readonly count: number) {
    super(READ, address, count);
  }
  responseSize() {
    return 2 * this.count + 5;
  }
  /** The register payload: 2 bytes per register. */
  parseResponse(r: Uint8Array): Uint8Array {
    return r.slice(3, r.length - 2);
  }
}

export class WriteCommand extends ModbusCommand {
  constructor(readonly address: number, readonly value: number) {
    super(WRITE, address, value);
  }
  responseSize() {
    return 8;
  }
}
