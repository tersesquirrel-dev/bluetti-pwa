# Bluetti Monitor for the browser

Monitor a Bluetti power station over Bluetooth, right in the browser. No cloud, no account, no install needed, and it can be installed as an app.

**Open it:** https://tersesquirrel-dev.github.io/bluetti-pwa/
**Try it without a station:** https://tersesquirrel-dev.github.io/bluetti-pwa/?demo

A port of [Bluetti Monitor for Android](https://github.com/TerseSquirrel/bluetti-android) to a Progressive Web App. Same dashboard, power flow, history chart, output switches, Details, Registers and Log screens, and the same encrypted Bluetooth handshake for newer models.

## Browser support

Web Bluetooth works in Chrome and Edge on Android, Windows, macOS, Linux and ChromeOS. iPhone and iPad browsers, Firefox and Safari don't have it.

A web page can't keep a Bluetooth connection after it is closed, so the Android app's background monitoring is not available: keep the tab open to stay connected.

## Develop

```sh
bun install
bun test
bun run build     # writes dist/
bun run serve     # serves dist/ on http://localhost:8091
```

Open `http://localhost:8091/?demo` for a simulated station.

## License

GPL-2.0-or-later. Unofficial, not affiliated with BLUETTI. Register maps and the encryption handshake come from bluetti-bt-lib (MIT); see NOTICE.
