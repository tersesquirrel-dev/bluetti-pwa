/** Builds the static site into dist/: bundled app, service worker, public files. */
import { cpSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import pkg from "./package.json";

const out = "dist";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync("public", out, { recursive: true });
cpSync("src/index.html", join(out, "index.html"));
cpSync("src/styles.css", join(out, "styles.css"));

const version = `${pkg.version}`;
const app = await Bun.build({
  entrypoints: ["src/app.ts"],
  outdir: out,
  naming: "app.js",
  target: "browser",
  minify: true,
  sourcemap: "none",
  define: { __VERSION__: JSON.stringify(version) },
});
if (!app.success) throw new AggregateError(app.logs, "app build failed");

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [relative(out, p)];
  });
const shell = ["./", ...files(out)];
// Cache name changes whenever any file changes, so updates reach installed apps.
const hasher = new Bun.CryptoHasher("sha256");
for (const f of files(out).sort()) hasher.update(f).update(await Bun.file(join(out, f)).arrayBuffer());
const hash = hasher.digest("hex").slice(0, 10);

const sw = await Bun.build({
  entrypoints: ["src/sw.ts"],
  outdir: out,
  naming: "sw.js",
  target: "browser",
  minify: true,
  define: { __VERSION__: JSON.stringify(`${version}-${hash}`), __FILES__: JSON.stringify(shell) },
});
if (!sw.success) throw new AggregateError(sw.logs, "service worker build failed");
console.log(`built ${out}/ (${version}-${hash}, ${shell.length} cached files)`);
