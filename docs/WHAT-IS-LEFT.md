# What is left

For whoever works on Undertow next, a person or an AI. Written on 25 December 2026 at 75b9a67. Read `CLAUDE.md`, `DESIGN.md` and `README.md` first, then this. Delete a line here when it is done.

## Rules that aren't written elsewhere

- Never run tests on the owner's own Mac. Use Linux, or GitHub's free standard Macs through `.github/workflows/mac.yml`. No paid Macs, no secrets.
- Merging a pull request, updating the owner's own copy, and making anything public need the owner's yes.
- Never say something works if it wasn't run.
- Plain JavaScript modules only: no framework, bundler, TypeScript or native modules. FFmpeg is a separate program inside the app. `webtorrent` stays at the exact version in `package.json`, because the engine uses parts of its insides.
- Keep the safety of the app: `sandbox`, `contextIsolation`, no `nodeIntegration`, the strict content policy, one channel with a fixed list of commands, names from torrents only through `textContent`, `destroyStore: false`, never write outside the download folder, never overwrite a file that isn't the torrent's, never delete a `state.json` that can't be read, only the torrent's own files go to the Trash.
- Don't skip or weaken a test to get a green run. Don't run `npm audit fix --force`.

## How to test

- `npm ci`, `node scripts/get-ffmpeg.js`, `npm test`. On Linux, run it as an ordinary user, not root. All 218 tests passed there at 75b9a67, in about a minute.
- A push to `claude/project-thread-8geqyq` that changes the code starts `mac.yml`: it makes the `.dmg`, runs the tests on four Macs, and `test/mac/use-app.js` installs and uses the app on the same four. Pictures and the `.dmg` stay on the run's page for 7 days. A newer push cancels the run before it.
- Only about five Macs run at once for the whole account, so a run can take 15 to 60 minutes. A job that GitHub cancels while it waits isn't a fault. Start it again.

## What GitHub's Macs have shown

The combined version, 75b9a67 with pull requests 5 to 8, ran in [51724452519](https://github.com/DharunPranaav1510/freetorrent/actions/runs/51724452519):

| Mac | `npm test` | `use-app.js` |
| --- | --- | --- |
| macOS 15, Apple Silicon | passed | passed |
| macOS 26, Apple Silicon | passed | passed |
| macOS 15, Intel | 16c failed, see pull request 11 | stopped at the film, a mistake in the test, see below |
| macOS 26, Intel | passed | stopped at the first start, see below |

The version before it, 4836f7c, passed all of `use-app.js` on macOS 15 with Intel too.

### macOS 26 with Intel: the first start seems to hang

`use-app.js` has never got to its end there. Undertow starts, but shows nothing for minutes. What is known:

- The main thread waits in `-[ISIconManager _init]`, for an answer from macOS's icon service. AppKit asks it for an icon while it makes the "Move Undertow to Applications?" question, and again for the Dock.
- Right after such a Mac has started, the icon service is slow for every app. A plain script that asked for Safari's icon waited 10, 13, 30, 53 and 65 seconds on five different machines.
- The question came after 87 and 163 seconds on two machines, and not within 240 seconds on two others.
- It isn't the layered icon. A copy without `Assets.car` and `CFBundleIconName` took 321 seconds.
- `iconservicesagent` and `iconservicesd` were doing nothing while Undertow waited, so what they wait for is not known.
- From Applications, about five minutes after the machine started, Undertow opened a film there within seconds.

So it looks like those virtual Macs and not Undertow, but no real Intel Mac with macOS 26 has tried it. What is left is to let the test wait longer: in `test/mac/use-app.js`, the limit for "the question about moving" is 240 seconds and should be about 600, and `quit()` can hit the 120 seconds of `run()` for the same reason. The `use` jobs in `mac.yml` then need `timeout-minutes: 30`. Someone with such a Mac should also just open the app once.

### Where one device both plays and records

macOS asks for the microphone when a film starts, on GitHub's Intel Macs and with some headsets. Undertow never records. A try to start the sound before the answer is lost, so `resume()` in `src/player/ui/sound.js` tries again every second. That retry is in 75b9a67, but hasn't been seen to work yet: by hand on such a Mac, one more `resume()` after the answer did start the film.

`refuse()` in `test/mac/use-app.js` should show it, by answering after ten seconds. In run 51724452519 it never pressed the button: the question was still on the screen in the last picture. The likely reason is that its AppleScript calls a variable `no`, which is a word AppleScript keeps for itself. Give it another name, such as `refusal`, and run it again.

### macOS 15

`ObjC.import('UniformTypeIdentifiers')` fails there. `src/default-app.js` loads that part by hand.

## Open pull requests

None of these is approved yet.

- **11** changes only test 16c, which fails now and then on a busy computer. It failed in run 51724452519 on macOS 15 with Intel. The app is right, the test had nothing left to send.
- **9** teaches the player more kinds of files. After it is merged, add the new endings to `MEDIA` in `scripts/pack.js`, so that Open With offers them:
  video `264 265 266 3gp2 3gpp amv avc bik dvr-ms evo gxf m2p mp2v mp4v mpeg1 mpeg2 mpv nsv nuv obu ogx roq tod tp trp vc1 vro vvc wm`,
  audio `3ga a52 aa3 adts aob awb bwf f4a f4b m4r mlp mp1 mpa mpga oma rf64 shn voc vqf weba`.
  Leave `ts` and `mts` out of `FORMATS` in `src/default-app.js`.
- **10** tests the whole app with real clicks and keys, and fixes what that found.

After each merge, run the tests on Linux and look at the Mac run.

## Not proven anywhere

- macOS 13 and 14, a real Intel Mac, and a Mac with a real graphics chip and real speakers.
- Sending that starts and stops by itself when a real Mac changes network or loses power.
- A real upload to OneDrive.
- Notifications, and a disk that is unplugged during a download.
- Signing and notarising. Without them people press "Open Anyway" once, see `docs/RELEASE.md`.

## Questions only the owner can answer

- Pay for an Apple Developer account, 99 US dollars a year, so that macOS doesn't block the app at first?
- Which licence should the code have? There is none yet.
- Is the author's name in `package.json` right?
- Should the anonymous download log ever be sent anywhere? Now it never leaves the Mac, and sending it would need its own consent.
