// Ported from the Android app's StationClientTest.kt: the client against simulated stations.
import { describe, expect, test } from "bun:test";
import { word } from "../src/protocol/bytes";
import { StationClient, StationError } from "../src/protocol/client";
import { BluettiEncryption } from "../src/protocol/encryption";
import { FakeStation, signingKeyPair, spki } from "../src/protocol/fake-station";

const registers = new Map([
  [102, 87], [140, 35], [142, 410], [144, 220], [146, 0], [2011, 0], [2012, 1],
]);

describe("client", () => {
  test("plain station", async () => {
    const station = new FakeStation({ encrypted: false, registers });
    const client = new StationClient(station, { encryptedHint: null, challengeWaitMs: 200 });
    await client.connect();
    expect(client.isEncrypted).toBe(false);
    const payload = await client.read(140, 7);
    expect(word(payload, 2)).toBe(410); // register 142
    await client.write(2011, 1);
    expect(station.regs.get(2011)).toBe(1);
    await client.disconnect();
  });

  test("encrypted station: handshake, read, write", async () => {
    const signing = await signingKeyPair();
    const der = await spki(signing.publicKey);
    const station = new FakeStation({ encrypted: true, signing, registers });
    const client = new StationClient(station, {
      encryptedHint: null, // detect from the challenge
      encryptionFactory: () => new BluettiEncryption(der),
    });
    await client.connect();
    expect(client.isEncrypted).toBe(true);
    expect(word(await client.read(102, 1), 0)).toBe(87);
    await client.write(2012, 0);
    expect(station.regs.get(2012)).toBe(0);
    // Several reads in a row, responses split over many notifications.
    for (let i = 0; i < 5; i++) expect(word(await client.read(140, 7), 0)).toBe(35);
    await client.disconnect();
  });

  test("encrypted station with the wrong signing key", async () => {
    // The real station key (K2) does not match this fake station's signature.
    const station = new FakeStation({ encrypted: true, signing: await signingKeyPair(), registers });
    const client = new StationClient(station, { encryptedHint: true });
    const err = await client.connect().then(
      () => null,
      (e) => e,
    );
    expect(err).toBeInstanceOf(StationError);
    expect(String(err.message)).toContain("handshake failed");
  });

  test("a dropped link fails the pending request and reports the loss", async () => {
    const station = new FakeStation({ encrypted: false, registers });
    let lost = 0;
    const client = new StationClient(station, { encryptedHint: false, onDisconnect: () => lost++ });
    await client.connect();
    station.drop();
    await expect(client.read(102, 1)).rejects.toThrow("Not connected");
    expect(lost).toBe(1);
  });
});
