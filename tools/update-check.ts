/**
 * Browser check for the update bar: load the app (service worker installs), change the
 * served sw.js, load again in the same profile, and expect "Update ready".
 * Usage: bun tools/update-check.ts <chrome-binary> <url> <dist/sw.js> [screenshot.png]
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [chrome, url, swPath, shot] = process.argv.slice(2);
const profile = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "upd-"));
const port = 9300 + Math.floor(Math.random() * 500);
const proc = Bun.spawn([chrome, "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--window-size=412,700", "about:blank"], { stderr: "ignore", stdout: "ignore" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let wsUrl = "";
for (let i = 0; i < 50 && !wsUrl; i++) {
  await sleep(200);
  try {
    const tabs = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
    wsUrl = tabs.find((t) => t.type === "page")?.webSocketDebuggerUrl ?? "";
  } catch {}
}
if (!wsUrl) throw new Error("chrome did not start");
const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map<number, (v: any) => void>();
ws.onmessage = (e) => {
  const m = JSON.parse(String(e.data));
  if (m.id && pending.has(m.id)) pending.get(m.id)!(m.result ?? m.error);
};
const send = (method: string, params = {}) =>
  new Promise<any>((r) => {
    const i = ++id;
    pending.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const evaluate = async (expr: string) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.value;

let result = "fail";
try {
  await send("Page.navigate", { url });
  await sleep(1500);
  const controlled = await evaluate("navigator.serviceWorker.ready.then(() => new Promise(r => setTimeout(() => r(!!navigator.serviceWorker.controller), 1500)))");
  // second load: controlled by the first worker; now serve a changed worker
  await send("Page.navigate", { url });
  await sleep(1500);
  const before = await evaluate("!!navigator.serviceWorker.controller && !document.getElementById('update-bar')");
  const sw = await Bun.file(swPath).text();
  await Bun.write(swPath, sw.replace(/bluetti-([0-9.]+)-/, "bluetti-$1-changed-"));
  await send("Page.navigate", { url });
  let bar = false;
  for (let i = 0; i < 40 && !bar; i++) {
    await sleep(250);
    bar = await evaluate("!!document.getElementById('update-bar') && document.getElementById('update-bar').textContent.includes('Update ready')");
  }
  await Bun.write(swPath, sw);
  if (shot) {
    const png = await send("Page.captureScreenshot", { format: "png" });
    await Bun.write(shot, Buffer.from(png.data, "base64"));
  }
  if (bar) {
    await evaluate("document.getElementById('update-reload').click()");
    await sleep(1500);
    const after = await evaluate("!document.getElementById('update-bar')");
    result = `controlled=${controlled} noBarBeforeUpdate=${before} barShown=${bar} reloadClears=${after}`;
  } else result = `controlled=${controlled} noBarBeforeUpdate=${before} barShown=false`;
} finally {
  ws.close();
  proc.kill();
}
console.log(result);
process.exit(result.includes("barShown=true") && result.includes("reloadClears=true") ? 0 : 1);
