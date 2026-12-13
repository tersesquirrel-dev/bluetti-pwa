---
phase: climbing
progress: 24/33
name: "Bluetti PWA"
task: "Port Bluetti Monitor for Android to a PWA"
slug: bluetti-pwa
started: 2026-12-13T06:20:00Z
updated: 2026-12-13T06:20:00Z
principal_stated_goal: "it will be a pwa as close to identical to the existing github.com/tersesquirrel/bluetti-android application but I think none of the background functionality will be supported so just gray it out or remove it."
principal_stated_goal_source: prompt
absence_review: skipped — a port of an existing app; the Android app is the reference, and acceptance compares against it
---

# Bluetti PWA

## Ideal State

### L3 · One sentence

A web app, installable as a PWA, that does what Bluetti Monitor for Android does: it talks to a Bluetti power station over Web Bluetooth and shows the same dashboard, history, details, registers and log, looking like the Android app, with background monitoring greyed out because a browser tab can't do it.

### L2 · Summary

Someone with Chrome or Edge opens one page, picks their station, and sees the same screens they'd see in the Android app.

- The same screens and layout as the Android app: power-flow dashboard, history chart, output switches, settings, details, registers, log, licenses, in light and dark.
- The protocol and encryption are a faithful TypeScript port, proven against the Android app's own test vectors and simulated stations.
- Background monitoring and notifications are shown greyed out with a short reason; the app disconnects when the tab closes.
- Browsers without Web Bluetooth (iPhone, Firefox, Safari) get a clear page saying so, never a broken app.

### L1 · Full articulation

The Android app (`TerseSquirrel/bluetti-android`, GPL-2.0-or-later) is the reference: its README screenshots (`docs/screenshot-light.png`, `docs/screenshot-dark.png`) and its screens are what this app should look like. The PWA is a static site (no server, no cloud, no account) built from TypeScript with bun into `dist/`. Readings and settings stay in the browser (localStorage). History (15 min, 1 h, 24 h) is kept and saved while the tab is open. Web Bluetooth differs from Android: there is no background scan list, so "Nearby / Scan" becomes the browser's own station chooser; reconnecting to the saved station uses `navigator.bluetooth.getDevices()` where the browser has it and otherwise asks the person to pick the station again. A demo station (`#demo`) runs the real client against a simulated station so the app can be seen and tested without hardware.

## Out of Scope

- Background monitoring, the persistent notification and its Refresh/Stop actions (greyed out, not built).
- iOS support (no Web Bluetooth in any iPhone browser).
- Hosting anywhere but GitHub Pages.

## Constraints

- GPL-2.0-or-later, keeping the Android app's credits and third-party notices.
- No network requests beyond the app's own origin; nothing about the station leaves the device.
- bun for build and tests; no framework dependency.
- Writes to the station only through the AC/DC output switches, as in the Android app.

## Features

### F0 · Cross-cutting
Why: the app is a faithful, installable, offline-capable port that keeps its licenses and sends nothing anywhere.

- [x] ISC-1: `bun test` passes with every Android protocol test ported.
- [x] ISC-2: `bun run build` writes a `dist/` with index.html, the bundle, manifest and service worker.
- [ ] ISC-3: The manifest is valid with 192 and 512 px icons, and the service worker caches the app shell for offline loads.
- [x] ISC-4: LICENSE (GPL-2.0) and NOTICE ship in the repo, and the Licenses screen shows both.
- [x] ISC-5: Anti: the built bundle contains no fetch or XHR to any other origin.
- [x] ISC-31: Every push to master runs the tests, builds, and deploys to https://tersesquirrel-dev.github.io/bluetti-pwa/ (HTTP redirects to HTTPS).
- [x] ISC-33: When a new version takes over an open page, an "Update ready · Reload" bar appears; Reload loads the new version. Nothing reloads by itself, so the Bluetooth link is never dropped unasked.

### F1 · Protocol
Why: the station speaks exactly what the Android app speaks, byte for byte.

- [x] ISC-6: Modbus frames and CRCs match the Android vectors (read 102+1, 140+7, write 2012=0).
- [x] ISC-7: The challenge step derives the same key, IV and reply as the Python vectors.
- [x] ISC-8: AES frames match the Python vectors and seeded frames round-trip.
- [x] ISC-9: A peer public key signed by the Python test key verifies, and our reply verifies against the L1 public key.
- [x] ISC-10: All 32 models build, each with `total_battery_percent`, and every planned read is 1–32 registers.
- [x] ISC-11: Model names, display names, capacities, Elite 200 V2 reads and register parsing match the Android tests.
- [x] ISC-12: ETA, power, minutes, enum and value formatting match the Android tests.
- [x] ISC-13: History keeps raw samples for an hour, minute averages for 24 h, and persists across reloads.

### F2 · Connection
Why: one tap connects to the station and keeps it connected while the tab is open.
Reach: / → button "Choose station"

- [x] ISC-14: The client reads and writes against a simulated plain station.
- [x] ISC-15: The client detects encryption from the challenge, completes the handshake, and reads and writes against a simulated encrypted station.
- [x] ISC-16: A wrong station signing key fails with "handshake failed".
- [ ] ISC-17: The monitor polls at the set interval and reconnects with backoff after the link drops.
- [ ] ISC-32: After the app is closed and reopened, it reconnects to the saved station with no chooser where the browser keeps the permission (getDevices); otherwise the dashboard offers one Connect tap, and the Log says which path ran.
- [x] ISC-18: A browser without Web Bluetooth shows a page explaining which browsers work, and no broken controls.

### F3 · Dashboard
Why: the first screen shows battery, power flow, history and output switches as the Android app does.
Reach: / → header "Bluetti"

- [x] ISC-19: The power-flow diagram draws four nodes, animated flow dots and the battery gauge with time to full or empty.
- [ ] ISC-20: The history chart switches between 15 min, 1 h and 24 h and shows values at a touched point.
- [ ] ISC-21: AC mode and charging mode rows appear when the station reports them.
- [ ] ISC-22: Turning an output off asks first; switches are disabled while not connected or pending.
- [x] ISC-23: The footer shows the connection dot and "Updated N s ago".
- [ ] ISC-24: The ⋮ menu offers Refresh now and Disconnect/Stop.
- [ ] ISC-25: The dashboard in demo mode looks like the Android screenshots in light and dark at phone width.

### F4 · Settings and advanced screens
Why: every Android settings and advanced screen exists, with background monitoring greyed out.
Reach: / → button "Settings"

- [x] ISC-26: Settings shows the saved station with Forget, Choose station, update interval (1–300 s) and Connect on start.
- [x] ISC-27: The Background section is greyed out and says browsers can't keep watching after the tab closes.
- [x] ISC-28: Details lists every reported field, sorted, formatted like Android.
- [ ] ISC-29: Registers reads raw registers (start 0–65535, count 1–64) into a Register/Decimal/Hex/ASCII table.
- [x] ISC-30: Log shows connection and Bluetooth traffic with a Copy button.

## Test Strategy

| isc | type | check | threshold | tool |
|---|---|---|---|---|
| ISC-1 | bun-test | all tests pass | exit 0 | bun test |
| ISC-2 | bash | dist files exist | exit 0 | bun run build && test -f dist/index.html && test -f dist/app.js && test -f dist/sw.js && test -f dist/manifest.webmanifest |
| ISC-3 | bun-test | manifest and sw shell | pass | bun test test/pwa.test.ts |
| ISC-4 | bash | license files and screen | exit 0 | test -f LICENSE && test -f NOTICE && rg -q "Open-source licenses" src |
| ISC-5 | bun-test | no foreign origins in bundle | pass | bun test test/pwa.test.ts |
| ISC-31 | bash | live site over https | exit 0 | curl -sf -o /dev/null https://tersesquirrel-dev.github.io/bluetti-pwa/ && curl -sI http://tersesquirrel-dev.github.io/bluetti-pwa/ \| grep -q "301" |
| ISC-33 | bash | update bar in a real browser | exit 0 | bun run build && bun serve.ts 8091 & bun tools/update-check.ts ~/.local/bin/headless-chrome "http://localhost:8091/?demo" dist/sw.js |
| ISC-6 | bun-test | frames | pass | bun test test/core.test.ts |
| ISC-7 | bun-test | challenge vectors | pass | bun test test/encryption.test.ts |
| ISC-8 | bun-test | AES vectors | pass | bun test test/encryption.test.ts |
| ISC-9 | bun-test | signatures | pass | bun test test/encryption.test.ts |
| ISC-10 | bun-test | all models | pass | bun test test/core.test.ts |
| ISC-11 | bun-test | models and parsing | pass | bun test test/core.test.ts |
| ISC-12 | bun-test | formatting | pass | bun test test/core.test.ts |
| ISC-13 | bun-test | history | pass | bun test test/core.test.ts |
| ISC-14 | bun-test | plain station | pass | bun test test/client.test.ts |
| ISC-15 | bun-test | encrypted station | pass | bun test test/client.test.ts |
| ISC-16 | bun-test | wrong key | pass | bun test test/client.test.ts |
| ISC-17 | bun-test | poll and reconnect | pass | bun test test/monitor.test.ts |
| ISC-32 | manual | reopen the installed app beside a real station | reconnects, or one Connect tap | Chrome on Android, Log screen |
| ISC-18 | screenshot | unsupported page renders | looks right | headless-chrome screenshot of dist without Web Bluetooth |
| ISC-19 | screenshot | power flow in demo | matches reference | headless-chrome screenshot #demo |
| ISC-20 | screenshot | chart ranges and hover | matches reference | headless-chrome screenshot #demo |
| ISC-21 | screenshot | mode rows in demo | present | headless-chrome screenshot #demo |
| ISC-22 | manual | confirm dialog on off | dialog shown | driven in headless Chrome |
| ISC-23 | screenshot | footer | present | headless-chrome screenshot #demo |
| ISC-24 | manual | menu items | present | driven in headless Chrome |
| ISC-25 | pairwise | demo vs Android screenshots | close match | headless-chrome screenshots light and dark vs docs/screenshot-*.png |
| ISC-26 | screenshot | settings screen | present | headless-chrome screenshot #demo-settings |
| ISC-27 | screenshot | background greyed | present | headless-chrome screenshot #demo-settings |
| ISC-28 | screenshot | details | present | headless-chrome screenshot |
| ISC-29 | screenshot | registers table | present | headless-chrome screenshot |
| ISC-30 | screenshot | log with copy | present | headless-chrome screenshot |

## Harness

```yaml
launch: bun run build && bun run serve   # serves dist/ on http://localhost:8091
ready: curl -sf http://localhost:8091/ >/dev/null
drive: ~/.local/bin/headless-chrome --hide-scrollbars --window-size=400,940 --screenshot=OUT.png "http://localhost:8091/?demo"
evidence: evidence/
surface: web
```

## Decisions

- 2026-12-13: L3 and L2 confirmed by the principal ("1. yes"); repo private for now ("2. yes private for now").
- 2026-12-13: Android's scan list becomes the browser's device chooser; Web Bluetooth has no open scan.
- 2026-12-13: Colours come from the Android ScreenshotTest's fixed light and dark schemes, since a browser has no dynamic colour.
- 2026-12-13: A `#demo` simulated station is added (not in Android) so the app can be seen and tested without hardware.
- 2026-12-13: Demo mode moved from `#demo` to `?demo`, since the hash routes screens (`?demo#settings`). It runs the real client and monitor through the full encrypted handshake against FakeStation.
- 2026-12-13: Fonts fall back to the system sans where Roboto is missing; on this box the long title ellipsizes ("Bluetti Elite 200 …"), on Android Chrome Roboto fits it like the Android app.
- 2026-12-13: Repo made public and served on GitHub Pages over HTTPS, at the principal's request ("make the repo public and setup a github pages with https").
- 2026-12-13: Reconnect after restart (ERR-20261213-070234-bbbc; principal: "won't connect automatically after the app is shutdown and restarted"). Cause: a new page has no BluetoothDevice; only getDevices() returns earlier grants, and whether it is on by default in current Chrome is unconfirmed. Fix: getDevices + watchAdvertisements when available, else a one-tap Connect that opens the chooser.
- 2026-12-13: Version bumped to 0.1.1 (principal: "bump the version so I can make sure I have the newest code"); Settings → About shows it, so the installed app can be checked for the reconnect fix (ISC-32).
- 2026-12-13: Update-ready bar with Reload (ERR-20261213-071016-fa1d; principal: "do the tap to reload thing", after asking whether the PWA auto-updates); version 0.1.2. A reload is offered, never forced, because it drops the Bluetooth link. The app also checks for updates when it comes to the front and hourly.

## Status

- 2026-12-13: 22/30 proven by `bun test` (26 pass) and screenshots in `evidence/`. Open: offline load in a real browser (3), connect backoff test (17), chart range/touch (20), AC mode row (21), off-confirm dialog (22), ⋮ menu (24), acceptance against the Android screenshots by a fresh reviewer (25), a register read rendered (29), and a real station over Web Bluetooth.
