import { describe, expect, test } from "bun:test";
import { FakeStation } from "../src/protocol/fake-station";
import { type MonitorState, StationMonitor } from "../src/monitor";

const registers = new Map([
  [102, 87], [140, 35], [142, 410], [144, 220], [146, 0], [2011, 1], [2012, 1],
]);
const station = { id: "fake", name: "EL100V22400000000001", model: "EL100V2", encrypted: false };

function until(m: StationMonitor, pred: (s: MonitorState) => boolean, ms = 3000): Promise<MonitorState> {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timed out; state ${m.state.status.state}: ${m.state.status.message}`)), ms);
    const off = m.subscribe((s) => {
      if (pred(s)) {
        clearTimeout(t);
        queueMicrotask(() => off());
        res(s);
      }
    });
  });
}

describe("monitor", () => {
  test("polls the station at the set interval", async () => {
    const fake = new FakeStation({ encrypted: false, registers });
    const m = new StationMonitor({ transportFor: async () => fake, intervalSeconds: 0.05 });
    await m.connect(station);
    const s = await until(m, (s) => s.reading?.soc === 87);
    expect(s.status.state).toBe("CONNECTED");
    expect(s.reading!.acOut).toBe(410);
    expect(s.switches).toContain("ctrl_dc");

    // A changed register shows up on a later poll.
    fake.regs.set(102, 88);
    await until(m, (s) => s.reading?.soc === 88);
    await m.disconnect();
    expect(m.state.status.state).toBe("IDLE");
  });

  test("reconnects after the link drops", async () => {
    const fake = new FakeStation({ encrypted: false, registers });
    let opens = 0;
    const m = new StationMonitor({
      transportFor: async () => {
        opens++;
        return fake;
      },
      intervalSeconds: 0.05,
      reconnectDelayMs: 20,
    });
    await m.connect(station);
    await until(m, (s) => s.status.state === "CONNECTED" && s.reading !== null);
    fake.drop();
    await until(m, (s) => s.status.state === "RECONNECTING");
    fake.regs.set(102, 50);
    await until(m, (s) => s.status.state === "CONNECTED" && s.reading?.soc === 50);
    expect(opens).toBe(2);
    await m.disconnect();
  });

  test("switches write and re-poll; a station the browser lost asks to pick again", async () => {
    const fake = new FakeStation({ encrypted: false, registers });
    const writes: string[] = [];
    const m = new StationMonitor({
      transportFor: async () => fake,
      intervalSeconds: 5,
      onWrite: (w) => writes.push(`${w.field}:${w.ok}`),
    });
    await m.connect(station);
    await until(m, (s) => s.reading !== null);
    await m.setSwitch("ctrl_dc", false);
    expect(fake.regs.get(2012)).toBe(0);
    await until(m, (s) => s.reading?.dcOn === false);
    expect(writes).toEqual(["ctrl_dc:true"]);
    await m.disconnect();

    const gone = new StationMonitor({ transportFor: async () => null });
    await gone.connect(station);
    await until(gone, (s) => s.status.state === "ERROR");
    expect(gone.state.status.message).toContain("Choose station");
  });
});
