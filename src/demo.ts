/**
 * Demo mode (?demo): the real client and monitor against a simulated encrypted Elite 200 V2,
 * with the readings and the sunny-afternoon history of the Android app's README screenshots.
 */
import { BluettiEncryption } from "./protocol/encryption";
import { FakeStation, signingKeyPair, spki } from "./protocol/fake-station";
import { History, now } from "./protocol/history";
import type { FoundStation } from "./monitor";

export const DEMO_STATION: FoundStation = {
  id: "demo",
  name: "Elite 200 V22400000000001",
  model: "Elite 200 V2",
  encrypted: null,
};

/** Registers holding text as the station stores it: two characters per word, bytes swapped. */
function swappedString(start: number, text: string): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < text.length; i += 2) {
    out.push([start + i / 2, (text.charCodeAt(i + 1) || 0) * 256 + text.charCodeAt(i)]);
  }
  return out;
}

/** Registers of the Elite 100 V2 map, which the Elite 200 V2 uses. */
const REGISTERS = new Map([
  [102, 76], // battery %
  [104, 5994], // time remaining (idle)
  ...swappedString(110, "ELITE 200 V2"), // device_type
  [140, 18], // DC out
  [142, 286], // AC out
  [144, 412], // solar / DC in
  [146, 0], // grid in
  [1314, 0], // grid voltage
  [2011, 1], // AC switch
  [2012, 1], // DC switch
  [2020, 0], // charging mode: standard
  [6175, 41275], // BMS version
]);

export async function demoStation(): Promise<{ station: FakeStation; encryption: () => BluettiEncryption }> {
  const signing = await signingKeyPair();
  const der = await spki(signing.publicKey);
  return {
    station: new FakeStation({ encrypted: true, signing, registers: REGISTERS }),
    encryption: () => new BluettiEncryption(der),
  };
}

/** A seeded random generator, so the demo history looks the same every time. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** An hour of a sunny afternoon: solar rising and falling, a fridge cycling on AC. */
export function sampleHistory(): History {
  const h = new History();
  const end = now();
  const rnd = random(7);
  let soc = 64;
  for (let t = end - 3600; t <= end; t += 3) {
    const f = (t - (end - 3600)) / 3600;
    const solar = Math.max(0, 330 + 120 * Math.sin(f * Math.PI * 0.9) + (rnd() * 12 - 6));
    const fridge = Math.trunc(t / 600) % 3 === 0 ? 0 : 190;
    const out = 70 + fridge + (rnd() * 6 - 3) + (f > 0.8 ? 30 : 0);
    soc = Math.min(100, Math.max(0, soc + ((solar - out) * 3) / 3600 / 2073.6 * 100));
    h.add(solar, out, soc, t);
  }
  return h;
}
