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

## When it sends to others

Undertow sends pieces of your torrents to other people only when all three are true:

- Undertow is open. Closing the window keeps it open in the background. ⌘Q stops it.
- Your Mac is plugged in.
- You are on your home Wi-Fi. Set it once: at home, open Settings and press "Use this Wi-Fi".

This also holds while something is downloading. Until you set your home Wi-Fi, nothing is sent. Finished torrents say "Downloaded" and start sharing by themselves when all three are true, until the limit under "Sharing".

macOS keeps the name of your Wi-Fi private, so Undertow recognises your router instead. If you get a new router, press "Use this Wi-Fi" again. To send everywhere, switch off "Only send to others at home".

Downloading always sends small messages, such as asking for the next piece. Some downloads can be slower away from home, because people prefer those who send something back.

## Watch and listen

Press Play next to a finished film or song, or the film button on its row. Undertow opens a player window of its own, and what else is in that torrent comes next. You can also use Playback, Open Media (⇧⌘O), drop files on the player, or right-click a file in Finder and choose Open With.

It plays what [FFmpeg](https://ffmpeg.org) can read, which is nearly everything: MKV, MP4, AVI, WMV, WebM, MP3, FLAC and many more. Your Mac's own video chip does the work where it can.

- **Playing:** speed, jumps, single frames, chapters, bookmarks, repeating a part, playlists, and carrying on where you stopped.
- **Sound:** sound tracks, volume up to 200%, a 10-band equaliser with presets, compressor, room, even loudness, karaoke, headphones, pitch, balance, speakers, and moving the sound earlier or later.
- **Picture:** brightness, contrast, colour, sharpness, effects, shape, crop, zoom, turning, deinterlacing, snapshots, and recording a part.
- **Subtitles:** in the film or in a file next to it, with their own size, place, colours and timing.

Press `?` in the player for all its keys. Snapshots go to Pictures, in a folder called "Undertow", and recordings to Movies. The colours follow the picture; the switch for that is in the panel, under Picture.

`npm run build` downloads FFmpeg by itself (about 60 MB) and checks that it is exactly the copy Undertow was made with. With `npm start`, run `node scripts/get-ffmpeg.js` once first. FFmpeg is a separate program with its own licence, the GPL. The licence and links to its source are in `assets/ffmpeg-licence.txt`, and inside the app.

## Upload to OneDrive

Press the cloud button on a finished torrent, or right-click it and choose "Upload to OneDrive". Undertow puts a copy in a folder called "Undertow" in your OneDrive, and Microsoft's OneDrive app uploads it.

- You need Microsoft's OneDrive app, signed in. Undertow never sees your Microsoft account.
- The first time, macOS may ask whether Undertow can use files from OneDrive. Press Allow.
- Undertow opens the OneDrive app if it is closed. Look at the cloud in the menu bar for how the upload is going.
- Your download stays where it is, and nothing already in OneDrive is replaced. On the Mac's own disk the copy normally takes no extra space.
- This uses whatever network you are on. The "at home" rule is only for sending to other people in a torrent.

## The anonymous log

Undertow asks once whether it may keep a log of how your downloads go. Nothing is written before you say yes, and you can change your mind in Settings, where you can also see, export or delete the log.

- **It keeps:** speeds, times (the start only to the hour), rounded sizes, number of files, seeders and leechers, errors, and the versions of Undertow and macOS.
- **It never keeps:** names of files or torrents, links, trackers, folders, or anyone's address.
- **Where it goes:** nowhere. It is a table on your Mac, at `~/Library/Application Support/Undertow/download-log.csv`, and opens in Numbers or Excel. It never grows past 5 MB.

Every line is one moment of one download. The first column says which: `start`, `sample` (every 30 seconds), `status`, `finish`, `error` or `remove`. The `download` column is a random number, so you can tell downloads apart without knowing what they were.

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

## See the UI kit

```
npm run kit
```

This opens a page in your browser with every colour, button, dialog and screen, and when to use each. The screens are the real app with sample torrents, so you can press everything and nothing is downloaded. Press Control-C in Terminal to stop it.

## What each file does

| File | What it does |
|---|---|
| `src/engine.js` | All the torrent work |
| `src/engine-host.js` | Runs the engine separately, so the window never freezes |
| `src/main.js` | Window, menus, Dock, notifications, Finder, browser links, Trash |
| `src/download-log.js` | The anonymous log |
| `src/network.js` | Recognises your home Wi-Fi |
| `src/onedrive.js` | Copies finished downloads to OneDrive |
| `src/player/` | The player: `main.js` is its window and files, `ffmpeg.js` runs FFmpeg, `ui/` is what you see |
| `scripts/get-ffmpeg.js` | Downloads FFmpeg for the player |
| `src/preload.cjs` | The only bridge between the window and the app |
| `src/ui/` | What you see. `theme.css` and `kit.js` hold the look and parts every window shares, `format.js` turns numbers into words |
| `scripts/build.js` | Makes `Undertow.app` |
| `stubs/` | Small stand-ins for two packages that need compiled code |
| `test/` | The tests |
| `design/kit/` | The UI kit |
| `DESIGN.md` | The design rules: look, behaviour and words |
| `CLAUDE.md` | The same rules in short, for Claude |

Undertow keeps its list in `~/Library/Application Support/Undertow`. If the list is ever damaged, it is renamed and kept there, not deleted.

## Known limits

- **Other people in a torrent can see your IP address.** That is how torrents work.
- It connects over TCP only, with no uTP or WebRTC peers.
- v2-only torrents don't open. Hybrid ones do.
- The player doesn't open discs, internet streams or copy-protected files, and can't cast to a TV. Dolby Vision films without an ordinary version inside (profile 5) show wrong colours.
- A download has to be finished before you can play it.
- `npm audit` reports a problem in the `ip` package. Only a tracker server uses the affected code, and the app never runs one.
- It is always light, even if your Mac is in dark mode.
