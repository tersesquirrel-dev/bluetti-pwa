// Ported from the Android app's EncryptionTest.kt: vectors from the Python
// implementation, so the port matches what real stations expect.
import { describe, expect, test } from "bun:test";
import { concat, fromHex, hex } from "../src/protocol/bytes";
import { BluettiEncryption, hexsum, KexMessage } from "../src/protocol/encryption";
import { md5 } from "../src/protocol/md5";

const challengeMsg = fromHex("2a2a0104a1b2c3d402ef");

describe("encryption", () => {
  test("md5 matches known digests", () => {
    expect(hex(md5(new Uint8Array()))).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(hex(md5(new TextEncoder().encode("The quick brown fox jumps over the lazy dog")))).toBe(
      "9e107d9d372bb6826bd81d3542a419d6",
    );
  });

  test("challenge derives the same keys as Python", () => {
    const enc = new BluettiEncryption();
    const reply = enc.msgChallenge(new KexMessage(challengeMsg))!;
    expect(hex(reply)).toBe("2a2a020405a255130115");
    expect(hex(enc.unsecureAesKey!)).toBe("1327c87827aa44d57533b58aecdb0e37");
    expect(hex(enc.unsecureAesIv!)).toBe("56b80d4da723052405a25513d238e70a");
  });

  test("AES frames match Python", async () => {
    const enc = new BluettiEncryption();
    enc.msgChallenge(new KexMessage(challengeMsg));
    const frame = await enc.aesEncrypt(fromHex("0103006600016415"), enc.unsecureAesKey!, enc.unsecureAesIv);
    expect(hex(frame)).toBe("0008ae6260bb3a2de6090cebae51f9a7a7d4");

    // Python encrypted this with a random IV seed; we decrypt it.
    const key = fromHex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
    const plain = await enc.aesDecrypt(fromHex("0007830371a217e760901b7ae8252497634afdb313b7"), key, null);
    expect(hex(plain)).toBe("010302005779ba");

    // And our seeded frames round-trip.
    const ours = await enc.aesEncrypt(fromHex("010302005779ba"), key, null);
    expect(ours.length).toBe(2 + 4 + 16);
    expect(hex(await enc.aesDecrypt(ours, key, null))).toBe("010302005779ba");
  });

  test("peer pubkey signed by Python verifies, and our reply is signed with L1", async () => {
    const testK2 = fromHex(
      "3059301306072a8648ce3d020106082a8648ce3d03010703420004f9ebe464147cc102d92324d099d927c1" +
        "a50e42d57a08a116ffec0a29819d8c6570baf7d12888902a6a0c1d67add103123c859ab69bf8e9431c9384930d4b7eee",
    );
    const peerMsg = fromHex(
      "2a2a048035a4be82a7fa78707d129ded7452922c40f9c37f1d2031cef901def15259456c0dca54c5dd91f8051311" +
        "31bf50bb1327795fae9199393f6f82cedfddfc247faa5c8476eab034e044f6ebb9adcdcf0ec03de1c46338f53ab6fa6f636cb97065" +
        "36c46a30766d2e195103050231c03ef38e1d65ff2eff2db154f7ced159b6dabd0b4150",
    );
    const enc = new BluettiEncryption(testK2);
    enc.msgChallenge(new KexMessage(challengeMsg));
    const encrypted = await enc.msgPeerPubkey(new KexMessage(peerMsg)); // throws if the signature doesn't verify

    const plain = await enc.aesDecrypt(encrypted, enc.unsecureAesKey!, enc.unsecureAesIv);
    expect(hex(plain.slice(0, 4))).toBe("2a2a0580");
    expect(plain.length).toBe(4 + 128 + 2);
    const body = plain.slice(2, plain.length - 2);
    expect(hex(hexsum(body))).toBe(hex(plain.slice(plain.length - 2)));

    const l1Public = fromHex(
      "3059301306072a8648ce3d020106082a8648ce3d030107034200043f29e1b8b29d8422bbb0e0f09000cf2ee293" +
        "1da13cdac8129f8c09deac07f519b5ac5509ca3f3f59b234b7777a231ae595ca5aa1745fd7a62bc4d02037117dd1",
    );
    const verifier = await crypto.subtle.importKey("spki", l1Public, { name: "ECDSA", namedCurve: "P-256" }, false, [
      "verify",
    ]);
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      verifier,
      plain.slice(68, 132),
      concat(plain.slice(4, 68), enc.unsecureAesIv!),
    );
    expect(ok).toBe(true);
  });

  test("a bad station signature is refused", async () => {
    const enc = new BluettiEncryption();
    enc.msgChallenge(new KexMessage(challengeMsg));
    const bogus = concat(new Uint8Array([0x2a, 0x2a, 0x04, 0x80]), new Uint8Array(128).fill(7), new Uint8Array(2));
    await expect(enc.msgPeerPubkey(new KexMessage(bogus))).rejects.toThrow();
  });
});
