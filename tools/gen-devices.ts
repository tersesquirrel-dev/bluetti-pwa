#!/usr/bin/env bun
/**
 * Regenerates src/protocol/generated.ts from the Android app's GeneratedDevices.kt
 * (itself generated from bluetti-bt-lib, MIT), so both apps share one register map.
 *
 *   bun tools/gen-devices.ts ../bluetti-android/app/src/main/java/dev/tersesquirrel/bluetti/protocol/GeneratedDevices.kt > src/protocol/generated.ts
 */
const src = await Bun.file(process.argv[2] ?? "").text();
if (!src.includes("object GeneratedDevices")) throw new Error("usage: gen-devices.ts <GeneratedDevices.kt>");

const header = src.match(/^\/\/ GENERATED from (bluetti-bt-lib [^ ]+)/m)?.[1] ?? "bluetti-bt-lib";
const pattern = src.match(/NAME_PATTERN = """(.+?)"""/)![1];

/** `UIntField("x", 102, multiplier = 1.0, min = 0.0, max = 100.0)` → TypeScript. */
function field(line: string): string {
  const m = line.match(/^\s*(\w+)\("([^"]+)", (\d+)(.*)\),\s*$/);
  if (!m) throw new Error(`cannot parse field: ${line}`);
  const [, kind, name, address, rest] = m;
  const positional: string[] = [];
  const named: string[] = [];
  for (const part of rest.split(",").map((s) => s.trim()).filter(Boolean)) {
    const kv = part.match(/^(\w+) = (.+)$/);
    if (kv) named.push(`${kv[1]}: ${kv[2]}`);
    else positional.push(part.replace(/^Enums\./, "Enums."));
  }
  const args = [`"${name}"`, address, ...positional];
  if (named.length) args.push(`{ ${named.join(", ")} }`);
  return `new ${kind}(${args.join(", ")})`;
}

const out: string[] = [];
out.push(`// GENERATED from ${header} (MIT) by tools/gen-devices.ts, via the Android app's GeneratedDevices.kt. Do not edit by hand.`);
out.push(
  `import { BoolField, BoolFieldNonZero, DecimalArrayField, DecimalField, EnumDef, EnumField, SelectField, SerialNumberField, StringField, SwapStringField, SwitchField, UIntField, VersionField } from "./fields";`,
);
out.push(`import { DeviceProfile } from "./devices";`, "");

// Enums first: the profiles refer to them.
out.push("export const Enums = {");
for (const m of src.matchAll(/val (\w+) = EnumDef\("(\w+)", mapOf\((.+?)\)\)/g)) {
  const entries = m[3].split(", ").map((e) => {
    const [k, v] = e.split(" to ");
    return `${k}: ${v}`;
  });
  out.push(`  ${m[1]}: new EnumDef("${m[2]}", { ${entries.join(", ")} }),`);
}
out.push("};", "");

out.push(`export const NAME_PATTERN = ${JSON.stringify(pattern)};`, "");
out.push("export const all: Record<string, () => DeviceProfile> = {");

const blocks = src.split(/\n\s+"([^"]+)" to \{\n/).slice(1);
for (let i = 0; i < blocks.length; i += 2) {
  const model = blocks[i];
  const body = blocks[i + 1];
  const iot = body.match(/iotVersion = (\d+)/)![1];
  const maxPacks = body.match(/maxPacks = (\d+)/)![1];
  const list = (key: string) => {
    const m = body.match(new RegExp(`${key} = listOf\\(\\n([\\s\\S]*?)\\n\\s+\\),`));
    if (!m) return [];
    return m[1].split("\n").filter((l) => l.trim()).map(field);
  };
  const fields = list("fields");
  const packs = list("packFields");
  out.push(`  ${JSON.stringify(model)}: () =>`);
  out.push(`    new DeviceProfile(${JSON.stringify(model)}, ${iot}, [`);
  for (const f of fields) out.push(`      ${f},`);
  out.push(`    ], [`);
  for (const f of packs) out.push(`      ${f},`);
  out.push(`    ], ${maxPacks}),`);
}
out.push("};");
console.log(out.join("\n"));
export {};
