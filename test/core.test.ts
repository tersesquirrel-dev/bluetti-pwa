// Ported from the Android app's CoreTest.kt (itself from the PC app's tests/test_core.py).
import { describe, expect, test } from "bun:test";
import { fromHex, hex, word } from "../src/protocol/bytes";
import { Devices, Enums } from "../src/protocol/devices";
import { hexsum } from "../src/protocol/encryption";
import { History } from "../src/protocol/history";
import { ReadCommand, WriteCommand } from "../src/protocol/modbus";
import { enumText, formatMinutes, formatPower, formatValue, planReads, Reading } from "../src/protocol/reading";
import { encryptedFrameLength, isChallenge } from "../src/protocol/client";

describe("core", () => {
  test("model from name", () => {
    expect(Devices.modelFromName("Elite 200 V22439000498574")).toBe("Elite 200 V2");
    expect(Devices.modelFromName("E200V22512004479393")).toBe("E200V2");
    expect(Devices.modelFromName("PR200V22513003331388")).toBe("PR200V2");
    expect(Devices.modelFromName("AC200PL2425000061395")).toBe("AC200PL");
    expect(Devices.modelFromName("AC180P2425000061395")).toBe("AC180P");
    expect(Devices.modelFromName("EL100V22400000000001")).toBe("EL100V2");
    expect(Devices.modelFromName("Handsfree 12345")).toBe("Handsfree 1");
    expect(Devices.modelFromName("Elite 200 V2")).toBeNull();
    expect(Devices.modelFromName("JBL TUNE FLEX-LE")).toBeNull();
    expect(Devices.modelFromName(null)).toBeNull();
  });

  test("all models build", () => {
    expect(Devices.supportedModels.size).toBe(32); // 29 from bluetti-bt-lib + 3 Elite 200 V2 names
    for (const model of Devices.supportedModels) {
      const d = Devices.build(model);
      expect(d).not.toBeNull();
      expect(d!.fields.some((f) => f.name === "total_battery_percent")).toBe(true);
      expect(d!.model).toBe(model);
      expect(planReads(d!).every(([, count]) => count >= 1 && count <= 32)).toBe(true);
    }
  });

  test("Elite 200 V2 profile", () => {
    const device = Devices.build("Elite 200 V2")!;
    const names = new Set(device.fields.map((f) => f.name));
    for (const n of ["total_battery_percent", "ac_input_power", "dc_output_power", "ctrl_ac", "ctrl_dc"]) {
      expect(names.has(n)).toBe(true);
    }
    const switches = device.switchFields.map((f) => f.name);
    expect(switches).toContain("ctrl_ac");
    expect(switches).toContain("ctrl_dc");
    const reads = planReads(device);
    expect(reads[0]).toEqual([102, 3]);
    expect(reads).toContainEqual([140, 7]);
    expect(Devices.displayName("E200V2")).toBe("Elite 200 V2");
    expect(Devices.capacityWh("Elite 200 V2")).toBe(2073.6);
  });

  test("parse Elite registers", () => {
    // Values captured from a real Elite 200 V2 (registers 100-109).
    const device = Devices.build("Elite 200 V2")!;
    const words = [3997, 0, 99, 0, 5994, 5994, 0, 1, 1, 0];
    const payload = new Uint8Array(words.flatMap((w) => [w >> 8, w & 0xff]));
    const values = device.parse(100, payload);
    expect(values.get("total_battery_percent")).toBe(99);
    const r = Reading.fromValues("Elite 200 V2", values);
    expect(r.soc).toBe(99);
    expect(r.reportedMinutes).toBeNull(); // 99.9 h = idle
  });

  test("reading eta and format", () => {
    let r = new Reading({ model: "Elite 200 V2", soc: 50, acIn: 1100, dcIn: 0, acOut: 100, dcOut: 0 });
    expect(r.eta()).toEqual({ kind: "toFull", minutes: 62 });
    r = new Reading({ model: "Elite 200 V2", soc: 50, acIn: 0, dcIn: 0, acOut: 500, dcOut: 18 });
    expect(r.eta()?.kind).toBe("toEmpty");
    expect(new Reading({ model: "Elite 200 V2", soc: 100, acIn: 200, acOut: 200 }).eta()).toEqual({ kind: "charged" });
    expect(new Reading({ model: "Elite 200 V2", soc: 60, acIn: 10, acOut: 0 }).eta()).toBeNull();
    expect(formatMinutes(62)).toBe("1 h 2 min");
    expect(formatMinutes(45)).toBe("45 min");
    expect(formatMinutes(120)).toBe("2 h");
    expect(formatPower(null)).toBe("—");
    expect(formatPower(410)).toBe("410 W");
    expect(formatPower(1450)).toBe("1.5 kW");
    r = Reading.fromValues("EL100V2", new Map<string, number>([["time_remaining", 3.0], ["ac_input_voltage", 121.3]]));
    expect(r.reportedMinutes).toBeCloseTo(180, 9);
    expect(r.gridVoltage).toBeCloseTo(121.3, 9);
  });

  test("value formatting", () => {
    expect(enumText("INVERTER_OUTPUT")).toBe("Inverter Output");
    expect(enumText("HOURS1")).toBe("Hours1");
    expect(formatValue(true)).toBe("on");
    expect(formatValue(12.5)).toBe("12.5");
    expect(formatValue(3.0)).toBe("3");
    expect(formatValue(Enums.ChargingMode.of(1))).toBe("Silent");
    expect(formatValue(18446744073709551615n)).toBe("18446744073709551615");
  });

  test("frames", () => {
    expect(hex(new ReadCommand(102, 1).bytes)).toBe("0103006600016415");
    expect(hex(new ReadCommand(140, 7).bytes)).toBe("0103008c0007c5e3");
    expect(hex(new WriteCommand(2012, 0).bytes)).toBe("010607dc00004944");
    expect(isChallenge(fromHex("2a2a0104a1b2c3d402ef"))).toBe(true);
    expect(isChallenge(fromHex("2a2a0104a1b2c3d40000"))).toBe(false);
    expect(isChallenge(fromHex("0103020057f9ba"))).toBe(false);
    const body = new Uint8Array(130);
    body[0] = 0x05;
    body[1] = 0x80;
    expect(hex(hexsum(body))).toBe("0085");
    const response = fromHex("0007010203047dc57feb64a2f04b7390b3ae53c72153");
    expect(encryptedFrameLength(response, true)).toBe(response.length);
    expect(encryptedFrameLength(new Uint8Array([0]), false)).toBeNull();
  });

  test("modbus responses", () => {
    const cmd = new ReadCommand(102, 1);
    const ok = fromHex("0103020057f9ba");
    expect(cmd.isValidResponse(ok)).toBe(true);
    expect(word(cmd.parseResponse(ok), 0)).toBe(87);
    expect(cmd.isValidResponse(fromHex("0103020057f9bb"))).toBe(false);
    expect(cmd.isExceptionResponse(fromHex("01830201"))).toBe(true);
    expect(cmd.expectedSize(fromHex("0183"))).toBe(5);
  });

  test("switch writes", () => {
    const d = Devices.build("Elite 200 V2")!;
    const on = d.buildWriteCommand("ctrl_dc", true)!;
    expect(on.address).toBe(2012);
    expect(on.value).toBe(1);
    expect(d.buildWriteCommand("ctrl_ac", false)!.value).toBe(0);
    expect(d.buildWriteCommand("ctrl_charging_mode", "TURBO")!.value).toBe(2);
    expect(d.buildWriteCommand("total_battery_percent", 5)).toBeNull();
  });

  test("history averages and persists", () => {
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const h = new History(store);
    const t0 = 1_700_000_000 - (1_700_000_000 % 60);
    h.add(100, 50, 80, t0 + 1);
    h.add(300, 50, null, t0 + 30);
    h.add(10, 10, 81, t0 + 61); // next minute flushes the first
    expect(h.series(600, t0 + 70).length).toBe(3);
    const day = h.series(86_400, t0 + 70);
    expect(day.length).toBe(2);
    expect(day[0].powerIn).toBeCloseTo(200, 9);
    expect(day[0].soc).toBeCloseTo(80, 9);
    expect(day[0].t).toBeCloseTo(t0 + 30, 9);
    h.save();
    const lines = mem.get("history")!.trim().split("\n");
    expect(lines[0]).toBe("v1");
    expect(lines.filter((l) => l.startsWith("r,")).length).toBe(3);
    expect(lines.filter((l) => l.startsWith("m,")).length).toBe(2);

    // Recent samples come back after a reload.
    const t = Date.now() / 1000;
    const live = new History(store, "live");
    live.add(5, 6, 50, t - 10);
    live.save();
    expect(new History(store, "live").series(600).length).toBe(1);
  });
});
