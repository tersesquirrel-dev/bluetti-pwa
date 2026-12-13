/**
 * One persistent connection to a Bluetti power station (Modbus over GATT),
 * ported from the Android app's StationClient.kt.
 *
 * Responses may arrive split over several notifications. Encrypted stations
 * start a key exchange right after we subscribe; every frame is then wrapped in
 * AES. Notifications are handled strictly in arrival order (one promise chain),
 * since decrypting is asynchronous in Web Crypto.
 */
import { concat, hex, startsWith } from "./bytes";
import {
  AES_BLOCK_SIZE,
  BluettiEncryption,
  CHALLENGE,
  CHALLENGE_ACCEPTED,
  hexsum,
  KEX_MAGIC,
  KexMessage,
  PEER_PUBKEY,
  PUBKEY_ACCEPTED,
} from "./encryption";
import { type ModbusCommand, ReadCommand, WriteCommand } from "./modbus";

/** A user-presentable failure talking to the station. */
export class StationError extends Error {}

/** The GATT link: FF02 to write requests, FF01 notifications for responses. */
export interface StationTransport {
  readonly isConnected: boolean;
  /** Connect, find the characteristics and subscribe; notifications go to onNotify. */
  open(onNotify: (data: Uint8Array) => void, onDisconnect: () => void): Promise<void>;
  /** Write with response. */
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

/** The station's plain key-exchange challenge: `2a 2a 01 04 <4 bytes> <sum>`. */
export function isChallenge(data: Uint8Array): boolean {
  return (
    data.length === 10 &&
    data[0] === 0x2a &&
    data[1] === 0x2a &&
    data[2] === 0x01 &&
    data[3] === 0x04 &&
    hex(hexsum(data.slice(2, 8))) === hex(data.slice(8, 10))
  );
}

/** Total length of the encrypted frame at the start of buffer. */
export function encryptedFrameLength(buffer: Uint8Array, secure: boolean): number | null {
  if (buffer.length < 2) return null;
  const length = (buffer[0] << 8) | buffer[1];
  const header = secure ? 6 : 2;
  return header + Math.ceil(length / AES_BLOCK_SIZE) * AES_BLOCK_SIZE;
}

/** A promise with its resolve/reject handles, like Kotlin's CompletableDeferred. */
class Deferred<T> {
  promise: Promise<T>;
  resolve!: (v: T) => void;
  reject!: (e: unknown) => void;
  done = false;
  constructor() {
    this.promise = new Promise<T>((res, rej) => {
      this.resolve = (v) => {
        if (!this.done) {
          this.done = true;
          res(v);
        }
      };
      this.reject = (e) => {
        if (!this.done) {
          this.done = true;
          rej(e);
        }
      };
    });
    this.promise.catch(() => {}); // a rejection nobody awaits is not an error
  }
}

/** Resolves true when p settles first, false after ms. */
function within(p: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise((res) => {
    const t = setTimeout(() => res(false), ms);
    p.then(
      () => {
        clearTimeout(t);
        res(true);
      },
      () => {
        clearTimeout(t);
        res(true);
      },
    );
  });
}

export interface ClientOptions {
  encryptedHint: boolean | null;
  onDisconnect?: () => void;
  log?: (message: string) => void;
  encryptionFactory?: () => BluettiEncryption;
  /** How long to wait for a challenge when the hint is unknown (ms). */
  challengeWaitMs?: number;
}

export class StationClient {
  private readonly encryptedHint: boolean | null;
  private readonly onDisconnect: () => void;
  private readonly log: (m: string) => void;
  private readonly encryptionFactory: () => BluettiEncryption;
  private readonly challengeWaitMs: number;

  private encryption: BluettiEncryption | null = null;
  private encBuffer = new Uint8Array(0);
  private handshakeDone = new Deferred<void>();
  private challengeSeen = new Deferred<void>();
  private handshakeError: string | null = null;

  private pendingCmd: ModbusCommand | null = null;
  private pendingResult: Deferred<Uint8Array> | null = null;
  private response = new Uint8Array(0);

  /** Notifications run one after another, in order. */
  private chain: Promise<void> = Promise.resolve();
  /** Requests run one after another. */
  private lock: Promise<unknown> = Promise.resolve();
  private closing = false;

  isEncrypted = false;

  constructor(private readonly transport: StationTransport, o: ClientOptions) {
    this.encryptedHint = o.encryptedHint;
    this.onDisconnect = o.onDisconnect ?? (() => {});
    this.log = o.log ?? (() => {});
    this.encryptionFactory = o.encryptionFactory ?? (() => new BluettiEncryption());
    this.challengeWaitMs = o.challengeWaitMs ?? 2500;
  }

  get isConnected(): boolean {
    return this.transport.isConnected;
  }

  // ------------------------------------------------------------ connection

  async connect(): Promise<void> {
    this.closing = false;
    this.encryption = this.encryptedHint === true ? this.encryptionFactory() : null;
    this.isEncrypted = this.encryption !== null;

    this.log("Connecting…");
    try {
      await this.transport.open(
        (data) => {
          const copy = data.slice();
          this.chain = this.chain.then(() => this.onNotified(copy));
        },
        () => this.disconnected(),
      );
    } catch (e) {
      await this.safeClose();
      if (e instanceof StationError) throw e;
      throw new StationError(`Cannot connect: ${(e as Error)?.message ?? e}`);
    }
    this.log("Subscribed to notifications");

    // Encrypted stations send their challenge right after we subscribe. If we
    // don't know yet, give it a moment to show up.
    if (this.encryptedHint === null) {
      if (!(await within(this.challengeSeen.promise, this.challengeWaitMs))) {
        this.log("No key-exchange challenge: plain (unencrypted) protocol");
      }
    }

    if (this.encryption !== null) {
      if (!(await within(this.handshakeDone.promise, 15_000))) {
        await this.safeClose();
        throw new StationError(
          "Encryption handshake did not finish. Close the BLUETTI app " +
            "(the station accepts one connection at a time) and try again.",
        );
      }
      if (this.handshakeError) {
        await this.safeClose();
        throw new StationError(`Encryption handshake failed: ${this.handshakeError}`);
      }
      this.log("Encryption handshake complete");
    }
  }

  async disconnect(): Promise<void> {
    this.closing = true;
    await this.safeClose();
  }

  private async safeClose() {
    this.failPending(new StationError("Disconnected"));
    try {
      await this.transport.close();
    } catch (e) {
      this.log(`Disconnect error (ignored): ${(e as Error)?.message}`);
    }
  }

  private disconnected() {
    this.log(this.closing ? "Connection closed" : "Connection lost");
    this.failPending(new StationError("Connection lost"));
    if (!this.handshakeDone.done) {
      this.handshakeError = "connection lost";
      this.handshakeDone.resolve();
    }
    if (!this.closing) this.onDisconnect();
  }

  // --------------------------------------------------------------- requests

  /** Read count 16-bit registers from address; returns the raw payload. */
  async read(address: number, count: number, timeoutMs = 5000): Promise<Uint8Array> {
    const cmd = new ReadCommand(address, count);
    return cmd.parseResponse(await this.request(cmd, timeoutMs));
  }

  /** Write one 16-bit register (Modbus function 6). */
  async write(address: number, value: number, timeoutMs = 5000): Promise<void> {
    await this.request(new WriteCommand(address, value), timeoutMs);
  }

  private request(cmd: ModbusCommand, timeoutMs: number): Promise<Uint8Array> {
    const run = this.lock.then(() => this.doRequest(cmd, timeoutMs));
    this.lock = run.catch(() => {});
    return run;
  }

  private async doRequest(cmd: ModbusCommand, timeoutMs: number): Promise<Uint8Array> {
    if (!this.transport.isConnected) throw new StationError("Not connected");
    let data = cmd.bytes;
    const enc = this.encryption;
    if (enc) {
      if (!enc.isReadyForCommands) throw new StationError("Encryption handshake not finished");
      data = await enc.aesEncrypt(data, enc.secureAesKey!, null);
    }
    const result = new Deferred<Uint8Array>();
    this.pendingCmd = cmd;
    this.pendingResult = result;
    this.response = new Uint8Array(0);

    let resp: Uint8Array;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      this.log(`TX ${hex(cmd.bytes, " ")}`);
      await this.writeRaw(data);
      const timeout = new Promise<never>((_, rej) => {
        timer = setTimeout(() => rej(new StationError("No response from the power station")), timeoutMs);
      });
      resp = await Promise.race([result.promise, timeout]);
    } finally {
      clearTimeout(timer);
      if (this.pendingResult === result) {
        this.pendingCmd = null;
        this.pendingResult = null;
      }
    }
    if (!cmd.isValidResponse(resp)) throw new StationError("Bad checksum in response");
    if (cmd.isExceptionResponse(resp)) throw new StationError(`Station refused the request (Modbus code ${resp[2]})`);
    return resp;
  }

  private async writeRaw(data: Uint8Array) {
    try {
      await this.transport.write(data);
    } catch (e) {
      if (e instanceof StationError) throw e;
      throw new StationError(`Write failed: ${(e as Error)?.message ?? e}`);
    }
  }

  private failPending(err: Error) {
    this.pendingResult?.reject(err);
  }

  // ---------------------------------------------------------- notifications

  private async onNotified(data: Uint8Array) {
    if (this.encryption === null && this.encryptedHint !== false && this.response.length === 0 && isChallenge(data)) {
      this.log("Station uses BLE encryption; starting key exchange");
      this.encryption = this.encryptionFactory();
      this.isEncrypted = true;
    }
    if (this.encryption === null) {
      this.deliver(data);
      return;
    }
    try {
      await this.handleEncrypted(data);
    } catch (e) {
      // Crypto/protocol errors end the session.
      const reason = (e as Error)?.message || (e as Error)?.name || "error";
      this.log(`Encryption error: ${reason}`);
      this.handshakeError = reason;
      this.handshakeDone.resolve();
      this.failPending(new StationError(`Encryption error: ${reason}`));
    }
  }

  private async handleEncrypted(data: Uint8Array) {
    const enc = this.encryption!;

    if (this.encBuffer.length === 0 && data.length >= 5 && startsWith(data, KEX_MAGIC)) {
      const msg = new KexMessage(data);
      if (msg.type === CHALLENGE) {
        if (enc.isReadyForCommands) throw new Error("station restarted the key exchange");
        this.challengeSeen.resolve();
        const reply = enc.msgChallenge(msg);
        if (!reply) throw new Error("bad challenge");
        this.sendSoon(reply);
      } else if (msg.type === CHALLENGE_ACCEPTED) {
        this.log("Challenge accepted");
      }
      return;
    }

    if (enc.unsecureAesKey === null) return; // encrypted data before a challenge: not for us

    this.encBuffer = concat(this.encBuffer, data);
    for (;;) {
      const length = encryptedFrameLength(this.encBuffer, enc.secureAesKey !== null);
      if (length === null || this.encBuffer.length < length) return;
      const frame = this.encBuffer.slice(0, length);
      this.encBuffer = this.encBuffer.slice(length);
      const [key, iv] = enc.keyIv();
      const plain = await enc.aesDecrypt(frame, key, iv);

      if (plain.length >= 5 && startsWith(plain, KEX_MAGIC)) {
        const msg = new KexMessage(plain);
        if (msg.type === PEER_PUBKEY) {
          this.sendSoon(await enc.msgPeerPubkey(msg));
        } else if (msg.type === PUBKEY_ACCEPTED) {
          await enc.msgKeyAccepted(msg);
          this.handshakeDone.resolve();
        }
        continue;
      }
      this.deliver(plain);
    }
  }

  private sendSoon(data: Uint8Array) {
    this.writeRaw(data).catch((e) => {
      this.handshakeError = (e as Error)?.message ?? "write failed";
      this.handshakeDone.resolve();
    });
  }

  /** Collect a (decrypted) Modbus response. */
  private deliver(data: Uint8Array) {
    const cmd = this.pendingCmd;
    const result = this.pendingResult;
    if (!cmd || !result || result.done) return;
    this.response = concat(this.response, data);
    const size = cmd.expectedSize(this.response);
    if (this.response.length >= size) {
      const resp = this.response.slice(0, size);
      this.log(`RX ${hex(resp, " ")}`);
      result.resolve(resp);
    }
  }
}
