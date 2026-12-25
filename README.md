<img src="assets/icon.svg" width="112" alt="">

# Undertow

A calm torrent downloader for Mac. It opens magnet links and .torrent files, lets you choose files before anything downloads, and can pause, resume, queue and limit speed. It is for legal torrents, such as Linux images and open data. It has no torrent search, no catalogue and no ads.

## Install it

You need a Mac with macOS 13 or newer. Intel and Apple Silicon (M1 or newer) both work. Undertow takes about 1 GB, and making it yourself needs about 3 GB for a moment. You don't need an Apple Developer account.

**If someone gave you a file ending in `.dmg`:** open it and drag Undertow onto the Applications folder next to it. The same file works on every Mac. Then read "macOS won't open it" below, in case it is blocked the first time.

**To make it yourself:**

1. Install Node.js from [nodejs.org](https://nodejs.org). Choose the version marked LTS. Undertow needs 22.12 or newer.
2. Open the Terminal app and run `xcode-select --install`. Press Install in the window that opens and wait for it to finish. If it says the tools are already installed, carry on.
3. Run these, one line at a time:

```
git clone https://github.com/DharunPranaav1510/freetorrent.git
cd freetorrent
npm ci
npm run build
open dist/Undertow-darwin-*
```

4. Drag Undertow from the window that opens to your Applications folder, and open it from there.

Everything is made on your own Mac. `npm ci` gets the parts Undertow is made from, and `npm run build` puts them together. The first time also downloads Electron, so it takes a little longer.

## Get a newer version

Quit Undertow first (⌘Q). Your list, settings and downloads are kept.

```
cd freetorrent
git pull
npm ci
npm run build
open dist/Undertow-darwin-*
```

Drag the new one to Applications and press Replace. macOS may ask again about things you allowed before, such as OneDrive. Undertow doesn't look for newer versions by itself.

## If something goes wrong

- **macOS won't open it.** This happens with a copy that was downloaded from the internet and that Apple hasn't checked. Only go on if you trust where it came from. Try to open it once, then open System Settings, Privacy & Security, scroll down and press "Open Anyway". Apple explains it on [this page](https://support.apple.com/en-us/102445).
- **"Undertow wasn't made."** The words after it say what is missing and what to do.
- **`command not found: npm`.** Install Node.js, then open a new Terminal window.
- **`No such file or directory` after `cd freetorrent`.** The folder is where you ran `git clone`. In a new Terminal window that is normally your home folder.
- **`npm audit` shows problems.** Don't run `npm audit fix --force`. It replaces parts with versions that don't work.
- **macOS asks about the microphone when a film starts.** It does that when your speakers or headphones also have a microphone. Undertow never records. Press "Don't Allow", and the film still plays.
- **macOS asks about devices on your local network.** Undertow uses that to find people near you with the same torrent, and to ask your router to let others connect. Downloads also work without it, only sometimes slower.
- **Links in the browser don't open Undertow.** Open the copy in Applications, go to Settings and press "Open them with Undertow".

## Remove it

1. Quit Undertow (⌘Q) and move it from Applications to the Trash.
2. To remove its list, settings and log too, open Finder, press ⇧⌘G, paste `~/Library/Application Support/Undertow` and move that folder to the Trash.
3. If you made it yourself, the `freetorrent` folder can go too.

Your downloads stay in the folder you chose.

## When it sends to others

Undertow sends pieces of your torrents to other people only when all three are true:

- Undertow is open. Closing the window keeps it open in the background. ⌘Q stops it.
- Your Mac is plugged in.
- You are on your home network. Set it once: at home, open Settings and press "Use this network". A cable counts too, if it goes to the same router.

This also holds while something is downloading. Until you set your home network, nothing is sent. Finished torrents say "Downloaded" and start sharing by themselves when all three are true, until the limit under "Sharing".

macOS keeps the name of your Wi-Fi private, so Undertow recognises your router instead. If you get a new router, press "Use this network" again. To send everywhere, switch off "Only send to others at home".

Downloading always sends small messages, such as asking for the next piece. Some downloads can be slower away from home, because people prefer those who send something back.

## Watch and listen

Press Play next to a finished film or song, or the film button on its row. Undertow opens a player window of its own, and what else is in that torrent comes next. You can also use Playback, Open Files (⇧⌘O), drop files on the player, or right-click a file in Finder and choose Open With.

It plays what [FFmpeg](https://ffmpeg.org) can read, which is nearly everything: MKV, MP4, AVI, WMV, WebM, MP3, FLAC and many more. Your Mac's own video chip does the work where it can.

- **Playing:** speed, jumps, single frames, chapters, bookmarks, repeating a part, playlists, and carrying on where you stopped.
- **Sound:** sound tracks, volume up to 200%, a 10-band equaliser with presets, compressor, room, even loudness, karaoke, headphones, pitch, balance, speakers, and moving the sound earlier or later.
- **Picture:** brightness, contrast, colour, sharpness, effects, shape, crop, zoom, turning, deinterlacing, snapshots, and recording a part.
- **Subtitles:** in the film or in a file next to it, with their own size, place, colours and timing.

To open a film or song from Finder, right-click it and choose Open With, Undertow. To make a double-click do that, open Settings, press Choose next to “Films and music”, and press “Use Undertow” for each kind of file. Your Mac may ask you to confirm. This needs the built app, not `npm start`.

Press `?` in the player for all its keys. Snapshots go to Pictures, in a folder called "Undertow", and recordings to Movies. The colours follow the picture; the switch for that is in the panel, under Picture.

`npm run build` downloads FFmpeg by itself (about 60 MB) and checks that it is exactly the copy Undertow was made with. With `npm start`, run `node scripts/get-ffmpeg.js` once first. FFmpeg is a separate program with its own licence, the GPL. The licence and links to its source are in `assets/ffmpeg-licence.txt`, and inside the app.

## Removed torrents

Remove a torrent and choose "Keep files", and it moves to the Downloaded page, next to the filters. There you can still play it, show it in Finder, upload it to OneDrive or put it back in the list. Undertow doesn't share it or use the internet for it while it is there.

- Adding the same torrent again puts it back too, so nothing is downloaded twice.
- If you move or delete the files in Finder, it leaves the page by itself. Files on a disk that isn't connected stay on it.
- The cross asks again: "Keep files" takes it off the page, "Move files to Trash" does both.

## Upload to OneDrive

Press the cloud button on a finished torrent, or right-click it and choose "Upload to OneDrive". Undertow puts a copy in a folder called "Undertow" in your OneDrive, and Microsoft's OneDrive app uploads it.

- You need Microsoft's OneDrive app, signed in. Undertow never sees your Microsoft account.
- The first time, macOS may ask whether Undertow can use files from OneDrive. Press Allow.
- Undertow opens the OneDrive app if it is closed. Look at the cloud in the menu bar for how the upload is going.
- Your download stays where it is, and nothing already in OneDrive is replaced. On the Mac's own disk the copy normally takes no extra space.
- This uses whatever network you are on. The "at home" rule is only for sending to other people in a torrent.

## Privacy

Undertow has no account and no ads, and sends nothing about you to its makers. Your list and settings stay on your Mac, and so does what the player remembers: the last files you played, where you stopped and your bookmarks.

Torrents do need other computers. The trackers named in a torrent, the public network that finds people without a tracker, and the people you exchange pieces with can all **see your IP address** and which torrent it is. Undertow doesn't hide that. It also looks for people on your own network. It asks your router to let others connect to you, and you can switch that off in Settings.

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
| ⇧F10, ⌃Return | The menu of the selected torrent, like a right-click |
| ⌘, | Settings |

## Work on it

`npm start` opens Undertow without making an app. Browsers can only open links with the built app.

`npm test` runs the tests. Run `node scripts/get-ffmpeg.js` once before that, or the tests of the player fail. They take a minute or two. The tests send real torrents from one part of your computer to another, and use nothing on the internet.

`npx electron test/media/play.js` plays a film or song of every common kind in the player, and checks the picture, the sound and jumping. It takes a few minutes, and makes the films itself the first time.

`node --test --test-concurrency=1 test/app/*.test.js` opens the real app and uses all of it with real clicks and keys, in about seven minutes on a Mac. The home folder, the Finder, the Trash, the network and OneDrive are stand-ins, so your own files and list aren’t touched. Windows open and close while it runs. On Linux it needs Xvfb and an ordinary user, not root.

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
| `src/guard.js` | Checks everything the window asks for, and asks before opening files that can run |
| `src/download-log.js` | The anonymous log |
| `src/default-app.js` | Asks the Mac which app opens films and music, and changes it |
| `src/network.js` | Recognises your home network |
| `src/onedrive.js` | Copies finished downloads to OneDrive |
| `src/player/` | The player: `main.js` is its window and files, `ffmpeg.js` runs FFmpeg, `ui/` is what you see |
| `scripts/get-ffmpeg.js` | Downloads FFmpeg for the player |
| `src/preload.cjs` | The only bridge between the window and the app |
| `src/ui/` | What you see. `theme.css` and `kit.js` hold the look and parts every window shares, `format.js` turns numbers into words |
| `scripts/build.js` | Makes `Undertow.app`, and with `npm run release` a `.dmg` too. The files next to it do the steps |
| `build/` | What macOS lets the signed app do |
| `docs/RELEASE.md` | How to give Undertow to other people |
| `stubs/` | Small stand-ins for two packages that need compiled code |
| `test/` | The tests |
| `design/kit/` | The UI kit |
| `DESIGN.md` | The design rules: look, behaviour and words |
| `CLAUDE.md` | The same rules in short, for Claude |

Undertow keeps its list in `~/Library/Application Support/Undertow`. If the list is ever damaged, it is renamed and kept there, not deleted.

## Known limits

- It connects over TCP only, with no uTP or WebRTC peers.
- v2-only torrents don't open. Hybrid ones do.
- The player doesn't open discs, internet streams or copy-protected files, and can't cast to a TV. Dolby Vision films without an ordinary version inside (profile 5) show wrong colours.
- A download has to be finished before you can play it.
- `npm audit` reports a problem in the `ip` package. Only a tracker server uses the affected code, and the app never runs one.
- It is always light, even if your Mac is in dark mode.

## Other people's work

Undertow is made with Electron, WebTorrent and many smaller packages. Their licences are inside the app: right-click Undertow in Applications, choose Show Package Contents, and open Contents, Resources, licences.
