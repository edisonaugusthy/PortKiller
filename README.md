<div align="center">

<img src="docs/screenshots/icon.png" width="96" height="96" alt="PortKiller icon">

# PortKiller

See which apps are holding your ports, and stop them safely.<br>
A free, open-source menu bar and tray app for macOS and Windows.

[PortKiller on Mac Utility Kit](https://macutilitykit.com/products/port-killer/)

[![CI](https://github.com/edisonaugusthy/PortKiller/actions/workflows/ci.yml/badge.svg)](https://github.com/edisonaugusthy/PortKiller/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/edisonaugusthy/PortKiller?label=release)](https://github.com/edisonaugusthy/PortKiller/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

</div>

| macOS | Windows |
| :---: | :---: |
| <img src="docs/screenshots/macos-light.png" width="340" alt="PortKiller on macOS, light"> | <img src="docs/screenshots/windows-light.png" width="340" alt="PortKiller on Windows, light"> |
| <img src="docs/screenshots/macos-dark.png" width="340" alt="PortKiller on macOS, dark"> | <img src="docs/screenshots/windows-dark.png" width="340" alt="PortKiller on Windows, dark"> |

<sub>Screenshots of the real interface with sample processes (`npm run dev`, then open `/?demo`).</sub>

## Download

| Platform | Download |
| --- | --- |
| Windows 10 and 11 | [PortKiller-Windows-Setup.exe](https://github.com/edisonaugusthy/PortKiller/releases/latest/download/PortKiller-Windows-Setup.exe) |
| macOS 14.5 and later | [PortKiller-macOS.dmg](https://github.com/edisonaugusthy/PortKiller/releases/latest/download/PortKiller-macOS.dmg) |

The download always points at the newest release. PortKiller updates itself: when a new version is out, a dot appears on the settings gear and **Update** is at the top of settings. If an update cannot be installed, the button becomes **Download** and opens the newest installer.

PortKiller isn't signed by Apple or Microsoft, so the first launch takes one extra step. On macOS, open it once, then choose **Open Anyway** in **System Settings › Privacy & Security**. On Windows, choose **More info › Run anyway**.

## What it does

- **Every listening app at a glance.** One row per app, port first: the port, its icon and its name (the project folder when there is one, so two Node servers read as `storefront` and `api`). `+2` means it listens on more ports.
- **Pinned, Running and Idle.** Pinned apps stay at the top. Apps with no noticeable CPU for 30 minutes (configurable) move to Idle, largest first, with **Stop all** to free them in one go.
- **Open or stop from the list.** Hover or select a row for **Open in browser** and **Stop**. Right-click a row for Open, Copy address, Pin, Stop and Force quit.
- **Keyboard first.** ↑ ↓ select, ↩ open or close, ⌘O open, ⌘C copy, ⌘P pin, ⌘⌫ stop, ⌥⌘⌫ force quit, ⌘F search, Esc back. On Windows: Ctrl+O, Ctrl+C, Ctrl+P, Del, Ctrl+F, and Shift+F10 for the menu.
- **One click for details.** A row opens in place: every port with Open and Copy, its folder and memory, Stop and Pin.
- **Stop with confidence.** The confirmation takes the app's place in the list and names every port that will be freed. On macOS, Stop asks the app to quit and Option-click forces it; on Windows, End task ends it.
- **Docker containers, one by one.** Ports published by Docker containers show as one row per container (`storefront/db`, `minio`), not one Docker row. Stop runs `docker stop` on that container only; Docker and your other containers keep running. Works with Docker Desktop, OrbStack, Colima and Rancher Desktop.
- **Search anything.** Start typing or press ⌘F / Ctrl+F to filter by port, app, project or PID. A single match opens by itself.
- **Looks native.** Liquid Glass on macOS 26, Acrylic on Windows 11, light and dark, and solid colors when transparency is reduced.
- **Light on resources.** No dock icon and no background timers. The window is created when you open it and destroyed when you close it. About 24 KB of JavaScript.

## Safety

All process inspection and stopping happens in Rust; the interface cannot run commands or touch files. Before every stop PortKiller checks again that the process:

- belongs to you (UID on macOS, Windows user SID),
- is the same process (its start time hasn't changed, so a recycled PID is never hit),
- still listens on exactly the ports you confirmed,
- is not a system process or PortKiller itself.

If anything changed, the stop is refused and you review it again. No `sudo`, admin rights or helper tools are used.

A Docker container is stopped through the Docker engine's own socket, and only if it is still running with exactly the ports you confirmed. The Docker engine itself is never stopped from a container row.

## Command line and agents

The app is also a command: `/Applications/PortKiller.app/Contents/MacOS/portkiller` on macOS and `portkiller.exe` in the install folder on Windows. To type just `portkiller` on macOS:

```sh
ln -s /Applications/PortKiller.app/Contents/MacOS/portkiller /usr/local/bin/portkiller
```

```sh
portkiller list            # PORTS, NAME, APP, PID; add --json for scripts
portkiller free 3000       # stop whatever listens on :3000
```

`free` makes the same checks as the menu. If the app also listens on ports you did not name (a Node server on `:3000` with its debugger on `:9229`), a terminal asks first and a script gets exit code 2 with the exact command to run: `portkiller free 3000 9229`. System services, other users' apps and PortKiller itself are never stopped.

Coding agents can use it as an MCP server with two tools, `list_ports` and `stop_port`, instead of `kill -9`:

```sh
claude mcp add portkiller -- /Applications/PortKiller.app/Contents/MacOS/portkiller mcp
```

Other clients take the same command with the argument `mcp`, for example `{"mcpServers": {"portkiller": {"command": "/Applications/PortKiller.app/Contents/MacOS/portkiller", "args": ["mcp"]}}}`.

## Privacy

PortKiller has no analytics or telemetry. Its only network request is the update check, which asks GitHub Releases for a newer version at most every six hours while the menu is open. Updates are verified against a signing key built into the app before they are installed.

## Build from source

You need Node.js 22.12+, Rust 1.90+, and either macOS 14.5+ with the Xcode Command Line Tools, or Windows 10/11 with the Visual Studio C++ Build Tools and WebView2 (preinstalled on Windows 11).

```sh
git clone https://github.com/edisonaugusthy/PortKiller.git
cd PortKiller
npm install
npm run tauri dev      # run the app from source
npm run tauri build    # build PortKiller.app or the Windows installer
```

To work on the interface in a browser with sample processes, run `npm run dev` and open `http://127.0.0.1:1420/?demo`. Add `&windows` for the Windows look, `&theme=dark`, `&dense` for a long list, `&empty`, `&loading`, `&error` for a failed scan, `&update` to show the update dot, or `&update=fail` for an update that cannot be installed. The demo is removed from release builds.

Checks (CI runs the same on macOS and Windows):

```sh
npm run build
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

## How it is built

```
src/                     Interface: one TypeScript file, one stylesheet, no framework
src-tauri/src/
  scanner.rs             Shared: grouping, CPU and idle tracking, stop validation
  docker.rs              Shared: one row per Docker container, docker stop
  cli.rs, mcp.rs         Shared: the portkiller command and its MCP server
  ports.rs               Tray, window, settings, updates and the commands the interface calls
  platform/macos.rs      lsof, libproc, signals, app icons from macOS
  platform/windows.rs    TCP table, process info, End task
.github/workflows/       CI on macOS and Windows; the manual Release workflow
```

Everything that differs between macOS and Windows sits in `src-tauri/src/platform/` behind the same ten functions, so the rest of the app is shared. Measurements and test notes are in [`docs/verification.md`](docs/verification.md).

## Releasing

Run **Actions › Release › Run workflow** and enter the new version, for example `0.2.0`. The workflow sets that version in the code and commits it, then builds the Windows and macOS installers and update packages into a draft release with `latest.json`. A draft is not public, and installed apps do not see it. Locally, `node scripts/set-version.mjs 0.2.0` sets the version the same way.

The draft's Mac build is ad-hoc signed. On the maintainer's Mac, check out the exact commit recorded in the draft's `windows-source.txt`. From that clean checkout, `node scripts/release-mac.mjs --upload` builds the Developer ID signed and notarized app for Apple silicon and Intel and puts it into the draft, and `node scripts/publish-release.mjs` publishes it. Installed apps then show **Update** the next time the menu is opened (they check at most every six hours).

Publishing goes through that script and never through `gh release edit`. It first checks every download in the draft the way an installed app reads it (`scripts/verify-updater.mjs`): each platform is offered, each package is signed for this version by the key built into the app, and the Mac archive unpacks the way the updater unpacks it into a notarized app of this version for both processors. After publishing it checks the live feed the same way; `node scripts/verify-updater.mjs` repeats that check at any time. Release 0.3.0 was published by hand with a Mac package that had been packed with `tar`, whose extra metadata entries no installed app could unpack.

The workflow needs the `TAURI_SIGNING_PRIVATE_KEY` secret (from `npm run tauri signer generate`).

## Limits

PortKiller shows TCP servers, not outgoing connections or UDP. Docker containers get their own rows; other virtual machines show their host-side proxy process. Containers show no memory and never count as idle. Process managers and Docker restart policies may restart what you stop.

## Contributing

Bug reports, ideas and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md); for security issues, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

[MIT](LICENSE) © Edison Augusthy
