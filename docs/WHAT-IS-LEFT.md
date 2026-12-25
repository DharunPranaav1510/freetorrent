# What is left

For whoever works on Undertow next, a person or an AI. Written on 25 December 2026, with pull requests 9 to 14 in it. No pull request is open. Read `CLAUDE.md`, `DESIGN.md` and `README.md` first, then this. Delete a line here when it is done.

## Rules that aren't written elsewhere

- Never run tests on the owner's own Mac. Use Linux, or GitHub's free standard Macs through `.github/workflows/mac.yml`. No paid Macs, no secrets.
- Merging a pull request, updating the owner's own copy, and making anything public need the owner's yes.
- Never say something works if it wasn't run.
- Plain JavaScript modules only: no framework, bundler, TypeScript or native modules. FFmpeg is a separate program inside the app. `webtorrent` stays at the exact version in `package.json`, because the engine uses parts of its insides.
- Keep the safety of the app: `sandbox`, `contextIsolation`, no `nodeIntegration`, the strict content policy, one channel with a fixed list of commands, names from torrents only through `textContent`, `destroyStore: false`, never write outside the download folder, never overwrite a file that isn't the torrent's, never delete a `state.json` that can't be read, only the torrent's own files go to the Trash.
- Don't skip or weaken a test to get a green run. Don't run `npm audit fix --force`.

## How to test

- `npm ci`, `node scripts/get-ffmpeg.js`, `npm test`. On Linux, run it as an ordinary user, not root, with FFmpeg 9 in `vendor/ffmpeg/linux-x64` (`ffmpeg` and `ffprobe`). With FFmpeg 6 one test of rare colour names fails, because that version doesn't know them. Otherwise all 229 pass there, in about a minute.
- `node --test --test-concurrency=3 test/app/*.test.js` uses the whole app with real clicks and keys. All 45 parts passed on Linux and on GitHub's Intel Mac (run [51801311095](https://github.com/DharunPranaav1510/freetorrent/actions/runs/51801311095)).
- `npx electron test/media/play.js` plays 53 kinds of films and songs. All were fine on GitHub's Macs, Intel and Apple Silicon (run [51797454922](https://github.com/DharunPranaav1510/freetorrent/actions/runs/51797454922)). In an earlier run `camera prores.mov` played at 0.82 times its speed on Apple Silicon, just under the limit of 0.85.
- A push to `claude/project-thread-8geqyq` that changes the code starts `mac.yml`: it makes the `.dmg`, runs the tests on four Macs, and `test/mac/use-app.js` installs and uses the app on the same four. Pictures and the `.dmg` stay on the run's page for 7 days. A newer push cancels the run before it.
- Only about five Macs run at once for the whole account, so a run can take 15 to 60 minutes. A job that GitHub cancels while it waits isn't a fault. Start it again.

## What GitHub's Macs have shown

The finished main version, 04c445d, on 25 December 2026, in run [51801311046](https://github.com/DharunPranaav1510/freetorrent/actions/runs/51801311046):

| Mac | `npm test` | `use-app.js` |
| --- | --- | --- |
| macOS 15, Apple Silicon | passed | passed |
| macOS 26, Apple Silicon | not run, GitHub had no free Mac. Passed in [51745748075](https://github.com/DharunPranaav1510/freetorrent/actions/runs/51745748075), before pull requests 13 and 14 | passed |
| macOS 15, Intel | passed | passed |
| macOS 26, Intel | passed | stopped at the first download, see below |

### macOS 26 with Intel: it can stand still for minutes

`use-app.js` has never got to its end there. Undertow waits for minutes, first before its question about moving, then at the first download. What is known:

- The main thread waits in `-[ISIconManager _init]`, for an answer from macOS's icon service. AppKit asks it for an icon while it makes the "Move Undertow to Applications?" question, and again when Undertow first shows something in the Dock.
- Right after such a Mac has started, the icon service is slow for every app. A plain script that asked for Safari's icon waited 10, 13, 30, 53, 65 and 136 seconds on six different machines.
- The question came after 87, 163 and 180 seconds on three machines, and not within 240 seconds on two others. The third one then answered nothing for ten more minutes after it had moved to Applications.
- Two later tries got the question after 31 and 144 seconds. The copy in Applications then waited more than ten minutes both times, so that part never passed on this Mac.
- In run [51793626097](https://github.com/DharunPranaav1510/freetorrent/actions/runs/51793626097) the copy in Applications waited in `_updateIconImageFromOriginal`, called from `window.setProgressBar(-1)` in `src/main.js`. Electron takes the app's icon for the Dock on the first such call, even when there is no progress to show. Undertow no longer makes that call at the start, and in both runs since then the copy in Applications opened and quit normally, for the first time.
- That only moved the wait. In run 51801311046 the first download stopped in the same `_updateIconImageFromOriginal`, most likely from the first progress in the Dock (`setProgressBar` or `setBadge` in `src/main.js`). The window still showed "Nothing downloading" after five minutes. One thing to try: on such a Mac, wait with the progress in the Dock until macOS has the icon ready. The question about moving also still needs the icon.
- It isn't the layered icon. A copy without `Assets.car` and `CFBundleIconName` took 321 seconds. Don't look there again.
- From Applications, about five minutes after the machine started, Undertow opened a film there within seconds.

So it looks like those virtual Macs and not Undertow, but no ordinary Intel Mac with macOS 26 has tried it. Someone with one should open the app once.

### Where one device both plays and records

macOS asks for the microphone when a film starts, on GitHub's Intel Macs and with some headsets. Undertow never records. Until the answer the sound can't start, and the film stands still. `resume()` in `src/player/ui/sound.js` tries again every five seconds, and stops the sound before each try. Trying again every one, three or six seconds without stopping it first left the film still for good after a slow answer. With the stop it played within two seconds of each answer, after 3 to 60 seconds.

### macOS 15

`ObjC.import('UniformTypeIdentifiers')` fails there. `src/default-app.js` loads that part by hand.

## Not proven anywhere

- macOS 13 and 14, an ordinary Intel Mac (above all with macOS 26), and any Mac with a real graphics chip, an HDR screen and real speakers.
- Downloads onto different kinds of disks on Apple Silicon. They were tried on an Intel Mac only.
- Sending that starts and stops by itself when a real Mac changes network or loses power.
- A real upload to OneDrive.
- Notifications, and a disk that is unplugged during a download.
- Signing and notarising. Without them people press "Open Anyway" once, see `docs/RELEASE.md`.

## Questions only the owner can answer

- Pay for an Apple Developer account, 99 US dollars a year, so that macOS doesn't block the app at first?
- Which licence should the code have? There is none yet.
- Is the author's name in `package.json` right?
- Should the anonymous download log ever be sent anywhere? Now it never leaves the Mac, and sending it would need its own consent.
