# Undertow

A calm torrent downloader for Mac. It opens magnet links and .torrent files, lets you choose files before anything downloads, and can pause, resume, queue and limit speed. It is for legal torrents, such as Linux images and open data. It has no torrent search, no catalogue and no ads.

## What you need

- A Mac with Apple Silicon (M1 or newer) and macOS 13 or newer.
- Node.js 22.12 or newer, from [nodejs.org](https://nodejs.org). To check what you have, open the Terminal app and type `node --version`.

## Get it running

In Terminal, one line at a time:

```
git clone https://github.com/DharunPranaav1510/freetorrent.git
cd freetorrent
npm install
npm start
```

`npm install` fetches the parts Undertow is made from. `npm start` opens the app. The first start also downloads Electron, so it takes a little longer.

Use `npm install`, not `npm audit fix --force`. The second one replaces parts with versions that don't work.

## Make a real app

```
npm run build
open dist/Undertow-darwin-arm64
```

This makes `Undertow.app`. Drag it to your Applications folder. Do this before pressing "Open them with Undertow" in Settings, because browsers need the built app, not the one from `npm start`.

A copy you build on your own Mac should open normally. Undertow isn't registered with Apple, so a copy **downloaded from the internet** is blocked the first time. To allow it, open System Settings, Privacy & Security, scroll down and press "Open Anyway".

## Get a newer version

Quit Undertow first (⌘Q). Your list and downloads are kept.

```
cd freetorrent
git pull
npm install
npm run build
open dist/Undertow-darwin-arm64
```

## Shortcuts

| Keys | What they do |
|---|---|
| ⌘V | Add the magnet link you copied |
| ⌘N, ⌘O | Add a magnet link, open a .torrent file |
| ⌘F | Search your torrents. Escape clears it |
| Up, Down | Move between torrents, once one is selected |
| Return, Delete | Open the selected torrent, or remove it |
| ⌘, | Settings |

## Run the tests

```
npm test
```

This takes about a minute. The tests send real torrents from one part of your computer to another, and use nothing on the internet.

## What each file does

| File | What it does |
|---|---|
| `src/engine.js` | All the torrent work |
| `src/engine-host.js` | Runs the engine separately, so the window never freezes |
| `src/main.js` | Window, menus, Dock, notifications, Finder, browser links, Trash |
| `src/preload.cjs` | The only bridge between the window and the app |
| `src/ui/` | What you see. `format.js` turns numbers into words |
| `scripts/build.js` | Makes `Undertow.app` |
| `stubs/` | Small stand-ins for two packages that need compiled code |
| `test/` | The tests |
| `DESIGN.md` | Colours, lettering and the thinking behind the look |

Undertow keeps its list in `~/Library/Application Support/Undertow`. If the list is ever damaged, it is renamed and kept there, not deleted.

## Known limits

- **Other people in a torrent can see your IP address.** That is how torrents work.
- It connects over TCP only, with no uTP or WebRTC peers.
- v2-only torrents don't open. Hybrid ones do.
- `npm audit` reports a problem in the `ip` package. Only a tracker server uses the affected code, and the app never runs one.
- It is always light, even if your Mac is in dark mode.
