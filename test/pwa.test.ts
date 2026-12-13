import { beforeAll, describe, expect, test } from "bun:test";
import { $ } from "bun";

describe("pwa build", () => {
  beforeAll(async () => {
    await $`bun build.ts`.quiet();
  });

  test("manifest is installable", async () => {
    const m = await Bun.file("dist/manifest.webmanifest").json();
    expect(m.display).toBe("standalone");
    expect(m.start_url).toBeTruthy();
    const sizes = m.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
    for (const i of m.icons) expect(await Bun.file(`dist/${i.src}`).exists()).toBe(true);
  });

  test("service worker caches every shipped file", async () => {
    const sw = await Bun.file("dist/sw.js").text();
    for (const f of ["index.html", "app.js", "styles.css", "manifest.webmanifest", "licenses/LICENSE", "licenses/NOTICE"]) {
      expect(sw).toContain(`"${f}"`);
    }
  });

  test("background monitoring is shown but disabled", async () => {
    const js = await Bun.file("dist/app.js").text();
    expect(js).toContain("Keep watching in the background");
    expect(js).toContain("Not available in the browser");
  });

  test("the app makes no requests to other hosts", async () => {
    const js = await Bun.file("dist/app.js").text();
    const hosts = [...js.matchAll(/fetch\(\s*["'`](https?:)?\/\//g)];
    expect(hosts).toEqual([]);
  });
});
