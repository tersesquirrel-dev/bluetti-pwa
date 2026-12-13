/**
 * Plays a Bluetti station's side of the GATT link, plain or encrypted (ported from the
 * Android app's StationClientTest FakeStation). The tests use it, and so does the demo
 * mode (#demo), so the app can be seen and checked without a real station.
 */
import { concat, fromHex, hex, word } from "./bytes";
import {
  aesCbcDecrypt,
  aesCbcEncrypt,
  generateKeyPair,
  kexFrame,
  LOCAL_AES_KEY,
  md5,
  pubkeyFromBytes,
  pubkeyToBytes,
} from "./encryption";
import { crc16 } from "./modbus";
import type { StationTransport } from "./client";

export function modbusReply(request: Uint8Array, regs: Map<number, number>): Uint8Array {
  const fn = request[1];
  const addr = word(request, 1);
  const value = word(request, 2);
  let frame: Uint8Array;
  if (fn === 3) {
    const body = new Uint8Array(2 * value);
    for (let i = 0; i < value; i++) {
      const v = regs.get(addr + i) ?? 0;
      body[2 * i] = (v >> 8) & 0xff;
      body[2 * i + 1] = v & 0xff;
    }
    frame = concat(new Uint8Array([1, 3, body.length]), body);
  } else if (fn === 6) {
    regs.set(addr, value);
    frame = request.slice(0, 6);
  } else {
    frame = new Uint8Array([1, fn | 0x80, 1]);
  }
  const crc = crc16(frame);
  return concat(frame, new Uint8Array([crc & 0xff, crc >> 8]));
}

async function frameOf(plain: Uint8Array, key: Uint8Array, iv: Uint8Array | null): Promise<Uint8Array> {
  let header = new Uint8Array([(plain.length >> 8) & 0xff, plain.length & 0xff]);
  let realIv = iv;
  if (!realIv) {
    const seed = new Uint8Array([9, 8, 7, 6]);
    header = concat(header, seed);
    realIv = md5(seed);
  }
  const padded = concat(plain, new Uint8Array((16 - (plain.length % 16)) % 16));
  return concat(header, await aesCbcEncrypt(key, realIv, padded));
}

async function unframe(data: Uint8Array, key: Uint8Array, iv: Uint8Array | null): Promise<Uint8Array> {
  const length = word(data, 0);
  const realIv = iv ?? md5(data.slice(2, 6));
  const body = iv ? data.slice(2) : data.slice(6);
  return (await aesCbcDecrypt(key, realIv, body)).slice(0, length);
}

const kex = (kind: number, data: Uint8Array) => kexFrame(concat(new Uint8Array([kind, data.length]), data));

export interface FakeStationOptions {
  encrypted: boolean;
  /** ECDSA P-256 key pair the station signs its public key with (encrypted only). */
  signing?: CryptoKeyPair;
  registers?: Map<number, number>;
  /** Bytes per notification; real stations split responses. */
  chunk?: number;
}

export class FakeStation implements StationTransport {
  readonly regs: Map<number, number>;
  isConnected = false;
  private notify: (d: Uint8Array) => void = () => {};
  private onDrop: () => void = () => {};
  private secureKey: Uint8Array | null = null;
  private readonly challenge = fromHex("a1b2c3d4");
  private readonly iv = md5(fromHex("a1b2c3d4").reverse());
  private readonly tmpKey: Uint8Array;
  private ecdh: CryptoKeyPair | null = null;

  constructor(private readonly o: FakeStationOptions) {
    this.regs = new Map(o.registers ?? []);
    const local = fromHex(LOCAL_AES_KEY);
    this.tmpKey = this.iv.map((b, i) => b ^ local[i]);
  }

  /** Notifications arrive asynchronously and in chunks, like real GATT notifications. */
  private send(data: Uint8Array) {
    const n = this.o.chunk ?? 20;
    for (let i = 0; i < data.length; i += n) {
      const part = data.slice(i, i + n);
      setTimeout(() => this.isConnected && this.notify(part), 0);
    }
  }

  async open(onNotify: (d: Uint8Array) => void, onDisconnect: () => void) {
    this.notify = onNotify;
    this.onDrop = onDisconnect;
    this.isConnected = true;
    this.secureKey = null;
    if (this.o.encrypted) {
      this.ecdh = await generateKeyPair();
      this.send(kex(1, this.challenge));
    }
  }

  async write(data: Uint8Array) {
    if (!this.isConnected) throw new Error("not connected");
    if (!this.o.encrypted) return this.send(modbusReply(data, this.regs));
    if (data[0] === 0x2a && data[1] === 0x2a) {
      // Challenge reply, plain.
      if (data[2] !== 2 || hex(data.slice(4, 8)) !== hex(this.iv.slice(8, 12))) throw new Error("bad challenge reply");
      this.send(kex(3, new Uint8Array([0])));
      const pub = await pubkeyToBytes(this.ecdh!.publicKey);
      const sig = new Uint8Array(
        await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.o.signing!.privateKey, concat(pub, this.iv)),
      );
      this.send(await frameOf(kex(4, concat(pub, sig)), this.tmpKey, this.iv));
      return;
    }
    if (!this.secureKey) {
      const msg = await unframe(data, this.tmpKey, this.iv);
      if (hex(msg.slice(0, 4)) !== "2a2a0580") throw new Error("bad public key message");
      const peer = await pubkeyFromBytes(msg.slice(4, 68));
      this.secureKey = new Uint8Array(
        await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, this.ecdh!.privateKey, 256),
      );
      this.send(await frameOf(kex(6, new Uint8Array([0])), this.tmpKey, this.iv));
      return;
    }
    const request = await unframe(data, this.secureKey, null);
    this.send(await frameOf(modbusReply(request, this.regs), this.secureKey, null));
  }

  async close() {
    this.isConnected = false;
  }

  /** Simulate the station going out of range. */
  drop() {
    if (!this.isConnected) return;
    this.isConnected = false;
    this.onDrop();
  }
}

export async function signingKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>;
}

export async function spki(key: CryptoKey): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.exportKey("spki", key));
}
