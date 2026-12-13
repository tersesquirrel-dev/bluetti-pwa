/**
 * The BLE encryption newer Bluetti firmware uses, ported from the Android app's
 * Encryption.kt, which ports bluetti-bt-lib (MIT), which builds on bluetti_mqtt (MIT).
 *
 * 1. The station sends a plain challenge (4 random bytes). Both sides derive a
 *    temporary AES key and IV from it and a static key.
 * 2. The station sends its P-256 public key, signed with a well-known key (K2),
 *    encrypted with the temporary key. We answer with our own public key, signed
 *    with another well-known key (L1).
 * 3. After the station accepts it, ECDH gives the session key. Each frame then
 *    carries a 4-byte seed whose MD5 is that frame's IV.
 *
 * Web Crypto only offers AES-CBC with PKCS#7 padding, so the unpadded CBC the
 * station uses is built on top of it (see aesCbcEncrypt / aesCbcDecrypt).
 */
import { concat, fromHex } from "./bytes";
import { md5 } from "./md5";

export { md5 };

const subtle = globalThis.crypto.subtle;

export const AES_BLOCK_SIZE = 16;
export const LOCAL_AES_KEY = "459FC535808941F17091E0993EE3E93D";
export const SECP_256R1_PUBLIC_PREFIX = "3059301306072a8648ce3d020106082a8648ce3d03010703420004";
export const PUBLIC_KEY_K2 =
  SECP_256R1_PUBLIC_PREFIX +
  "A73ABF5D2232C8C1C72E68304343C272495E3A8FD6F30EA96DE2F4B3CE60B251" +
  "EE21AC667CF8A71E18B46B664EAEFFE3C489F24F695B6411DB7E22CCC85A8594";

/** The L1 signing key; Web Crypto needs its public point too, so all three parts are here. */
const L1 = {
  d: "4F19A16E3E87BDD9BD24D3E5495B88041511943CBC8B969ADE9641D0F56AF337",
  x: "3f29e1b8b29d8422bbb0e0f09000cf2ee2931da13cdac8129f8c09deac07f519",
  y: "b5ac5509ca3f3f59b234b7777a231ae595ca5aa1745fd7a62bc4d02037117dd1",
};

export const KEX_MAGIC = new Uint8Array([0x2a, 0x2a]);
export const CHALLENGE = 1;
export const CHALLENGE_ACCEPTED = 3;
export const PEER_PUBKEY = 4;
export const PUBKEY_ACCEPTED = 6;

/** 16-bit big-endian byte sum. */
export function hexsum(body: Uint8Array): Uint8Array {
  let sum = 0;
  for (const b of body) sum += b;
  return new Uint8Array([(sum >> 8) & 0xff, sum & 0xff]);
}

/** `** <body> <sum>` */
export function kexFrame(body: Uint8Array): Uint8Array {
  return concat(KEX_MAGIC, body, hexsum(body));
}

/** A key-exchange message: `2a 2a <body> <checksum[2]>`; body = type, length, data. */
export class KexMessage {
  constructor(readonly buffer: Uint8Array) {}
  get type(): number {
    return this.buffer[2];
  }
  get data(): Uint8Array {
    return this.buffer.slice(4, this.buffer.length - 2);
  }
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function buf(b: Uint8Array): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}

async function aesKey(key: Uint8Array): Promise<CryptoKey> {
  return subtle.importKey("raw", buf(key), "AES-CBC", false, ["encrypt", "decrypt"]);
}

/** AES-CBC without padding; [data] must be a whole number of blocks. */
export async function aesCbcEncrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await aesKey(key);
  const out = new Uint8Array(await subtle.encrypt({ name: "AES-CBC", iv: buf(iv) }, k, buf(data)));
  return out.slice(0, data.length); // drop the PKCS#7 block Web Crypto adds
}

/** AES-CBC without padding: append the block a PKCS#7 sender would have added, then decrypt. */
export async function aesCbcDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await aesKey(key);
  const last = data.length ? data.slice(data.length - AES_BLOCK_SIZE) : iv;
  const padBlock = new Uint8Array(await subtle.encrypt({ name: "AES-CBC", iv: buf(last) }, k, new ArrayBuffer(0)));
  const plain = await subtle.decrypt({ name: "AES-CBC", iv: buf(iv) }, k, buf(concat(data, padBlock)));
  return new Uint8Array(plain);
}

export async function generateKeyPair(): Promise<CryptoKeyPair> {
  return subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as Promise<CryptoKeyPair>;
}

/** The 64-byte X || Y of an uncompressed P-256 point. */
export async function pubkeyToBytes(key: CryptoKey): Promise<Uint8Array> {
  return new Uint8Array(await subtle.exportKey("raw", key)).slice(1);
}

export async function pubkeyFromBytes(data: Uint8Array, usage: "ecdh" | "ecdsa" = "ecdh"): Promise<CryptoKey> {
  const raw = buf(concat(new Uint8Array([4]), data));
  return usage === "ecdh"
    ? subtle.importKey("raw", raw, { name: "ECDH", namedCurve: "P-256" }, true, [])
    : subtle.importKey("raw", raw, { name: "ECDSA", namedCurve: "P-256" }, true, ["verify"]);
}

const ECDSA = { name: "ECDSA", hash: "SHA-256" } as const;

export class BluettiEncryption {
  /** Temporary key and IV from the challenge, used for the key exchange. */
  unsecureAesKey: Uint8Array | null = null;
  unsecureAesIv: Uint8Array | null = null;
  /** Session key from ECDH; every frame has its own IV. */
  secureAesKey: Uint8Array | null = null;

  private peerPubkey: CryptoKey | null = null;
  private myKeyPair: CryptoKeyPair | null = null;

  constructor(
    /** The station's signing key as SPKI DER (K2 for real stations). */
    private readonly stationSigningKeyDer: Uint8Array = fromHex(PUBLIC_KEY_K2),
    private readonly randomBytes: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n)),
  ) {}

  get isReadyForCommands(): boolean {
    return this.secureAesKey !== null && this.peerPubkey !== null;
  }

  /** Key and IV for the next frame from the station (IV null: taken from the frame). */
  keyIv(): [Uint8Array, Uint8Array | null] {
    if (this.secureAesKey) return [this.secureAesKey, null];
    if (!this.unsecureAesKey) throw new Error("no key yet");
    return [this.unsecureAesKey, this.unsecureAesIv];
  }

  async aesDecrypt(data: Uint8Array, key: Uint8Array, iv: Uint8Array | null): Promise<Uint8Array> {
    const length = (data[0] << 8) | data[1];
    const realIv = iv ?? md5(data.slice(2, 6));
    const encrypted = iv ? data.slice(2) : data.slice(6);
    if (encrypted.length % AES_BLOCK_SIZE) throw new Error("Data not aligned on AES block size");
    const plain = await aesCbcDecrypt(key, realIv, encrypted);
    return plain.slice(0, Math.min(length, plain.length));
  }

  async aesEncrypt(data: Uint8Array, key: Uint8Array, iv: Uint8Array | null): Promise<Uint8Array> {
    let header = new Uint8Array([(data.length >> 8) & 0xff, data.length & 0xff]);
    let realIv = iv;
    if (!realIv) {
      const seed = this.randomBytes(4);
      header = concat(header, seed);
      realIv = md5(seed);
    }
    const padding = (AES_BLOCK_SIZE - (data.length % AES_BLOCK_SIZE)) % AES_BLOCK_SIZE;
    return concat(header, await aesCbcEncrypt(key, realIv, concat(data, new Uint8Array(padding))));
  }

  /** Step 1: derive the temporary key from the challenge; returns the plain reply. */
  msgChallenge(message: KexMessage): Uint8Array | null {
    const data = message.data;
    if (data.length !== 4) return null;
    const iv = md5(data.slice().reverse());
    const local = fromHex(LOCAL_AES_KEY);
    this.unsecureAesIv = iv;
    this.unsecureAesKey = iv.map((b, i) => b ^ local[i]);
    return kexFrame(concat(new Uint8Array([0x02, 0x04]), iv.slice(8, 12)));
  }

  /** Step 2: check the station's signed public key; returns our encrypted, signed key. */
  async msgPeerPubkey(message: KexMessage): Promise<Uint8Array> {
    const iv = this.unsecureAesIv;
    if (!iv) throw new Error("public key before challenge");
    const data = message.data;
    if (data.length !== 128) throw new Error("Unexpected message length");
    const key = data.slice(0, 64);
    const sig = data.slice(64, 128);
    const verifier = await subtle.importKey(
      "spki",
      buf(this.stationSigningKeyDer),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    if (!(await subtle.verify(ECDSA, verifier, buf(sig), buf(concat(key, iv))))) throw new Error("InvalidSignature");
    this.peerPubkey = await pubkeyFromBytes(key);

    this.myKeyPair = await generateKeyPair();
    const myBytes = await pubkeyToBytes(this.myKeyPair.publicKey);
    const signingKey = await subtle.importKey(
      "jwk",
      { kty: "EC", crv: "P-256", d: b64url(fromHex(L1.d)), x: b64url(fromHex(L1.x)), y: b64url(fromHex(L1.y)) },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    const rawSig = new Uint8Array(await subtle.sign(ECDSA, signingKey, buf(concat(myBytes, iv))));
    const msg = kexFrame(concat(new Uint8Array([0x05, 0x80]), myBytes, rawSig));
    return this.aesEncrypt(msg, this.unsecureAesKey!, iv);
  }

  /** Step 3: the station accepted our key; compute the session key. */
  async msgKeyAccepted(message: KexMessage): Promise<void> {
    const data = message.data;
    if (data.length !== 1) throw new Error("Unexpected message length");
    if (data[0] !== 0) throw new Error("Key acceptance response is not 0");
    const bits = await subtle.deriveBits({ name: "ECDH", public: this.peerPubkey! }, this.myKeyPair!.privateKey, 256);
    this.secureAesKey = new Uint8Array(bits);
  }
}
