# Giving Undertow to other people

One command makes a disk image, on your own Mac:

```
npm run release
```

It works on every Mac with macOS 13 or newer, Intel and Apple Silicon, whichever of the two you make it on. That needs about 6 GB of free space for a moment. You get two files in the `dist` folder:

- `Undertow-1.0.0.dmg`, which people open, and then drag Undertow to Applications.
- `Undertow-1.0.0.dmg.sha256`, a checksum. With both files in one folder, `shasum -a 256 -c Undertow-1.0.0.dmg.sha256` says whether the download arrived undamaged.

Without an Apple Developer account this works, but macOS blocks the app the first time on every other Mac. People have to press "Open Anyway" in System Settings. The rest of this page is only for getting rid of that.

## Before each release

1. Change `version` in `package.json`, such as `1.1.0`, and commit it. The build number is counted for you.
2. Run `npm ci`, then `node scripts/get-ffmpeg.js` (the tests of the player need it), then `npm test`, then `npm run release`.
3. Open the `.dmg` on a Mac that has never had Undertow, and check that it opens and downloads something. GitHub's Macs do this too, see below.

## Try it on Macs you don't have

`.github/workflows/mac.yml` makes the disk image on one of GitHub's Macs, then installs and uses that same file on four others: Intel and Apple Silicon, on macOS 15 and macOS 26. It runs when the code changes, and with the Run workflow button under Actions, "Mac". GitHub's standard Macs are free for public projects.

`test/mac/use-app.js` is what it does there: opens the disk image, lets Undertow move itself to Applications, downloads from another program on the same Mac, plays a film, and removes it again. Don't run it on a Mac you use. It replaces Undertow in Applications and its list.

## Set up signing, once

### 1. Join the Apple Developer Program

It costs 99 US dollars a year, or a similar amount in your own currency. Apple shows the exact price before you pay. (Checked on Apple's page on 24 December 2026.)

Go to [developer.apple.com/programs/enroll](https://developer.apple.com/programs/enroll/) and join as an individual. You need:

- An Apple Account with two-factor authentication.
- To be an adult where you live.
- Your legal name in that Apple Account. A nickname slows it down.

Apple may take some time to approve you. Your legal name becomes part of the app's signature, where other people can see it.

### 2. Get a certificate

You don't need Xcode for this.

1. Open Keychain Access. In its menu choose Certificate Assistant, "Request a Certificate from a Certificate Authority". Fill in your email address and a name, leave the CA Email Address empty, choose "Saved to disk" and press Continue. ([Apple's page](https://developer.apple.com/help/account/certificates/create-a-certificate-signing-request/))
2. Go to [your certificates](https://developer.apple.com/account/resources/certificates/list) and press +. Under Software choose Developer ID, and then **Developer ID Application**. Upload the file from step 1 and download the certificate. ([Apple's page](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/))
3. Double-click the downloaded `.cer` file.

Now run this:

```
security find-identity -v -p codesigning
```

It should show a line with `Developer ID Application: Your Name (ABCDE12345)`. The ten letters and numbers in brackets are your Team ID. If the line is missing, download "Developer ID - G2" from [Apple's list](https://www.apple.com/certificateauthority/), double-click it and look again.

The private key exists only on this Mac. To keep a copy, find the certificate under My Certificates in Keychain Access, export it with a strong password, and store it somewhere safe. Never put it in this project's folder.

### 3. Save a sign-in for Apple's check

Apple scans every app before macOS trusts it. That is called notarising, and it needs its own password.

1. Sign in at [account.apple.com](https://account.apple.com). Under Sign-In and Security choose App-Specific Passwords and make one. ([Apple's page](https://support.apple.com/en-us/102654))
2. Run this with your own email address and Team ID:

```
xcrun notarytool store-credentials undertow --apple-id you@example.com --team-id ABCDE12345
```

It asks for the password. Paste the app-specific one, not your normal one. It is kept in your Mac's keychain under the name `undertow`. Undertow's scripts only ever use that name and never see the password.

## Make a signed release

```
export UNDERTOW_SIGN_IDENTITY="Developer ID Application: Your Name (ABCDE12345)"
export UNDERTOW_NOTARY_PROFILE="undertow"
npm run release
```

These are names, not passwords. They last until you close the Terminal window. If macOS asks whether `codesign` may use your key, press Always Allow.

The script signs the app, has Apple check it, attaches Apple's answer, and then does the same for the disk image. Apple's part happens twice and usually takes a few minutes each time. If anything fails, it stops and says why.

To check the result yourself:

```
spctl --assess --type execute -vv dist/Undertow-darwin-universal/Undertow.app
```

It should say `accepted` and `source=Notarized Developer ID`.

If Apple refuses the app, run `xcrun notarytool history --keychain-profile undertow` to find its number, and `xcrun notarytool log NUMBER --keychain-profile undertow` to read why.

## When the certificate expires

Copies signed before that can still be downloaded, installed and opened. ([Apple's page](https://developer.apple.com/support/certificates/)) To sign new versions you need a current membership and a new certificate.

## What the finished app does differently

- It can't be used as a plain Node.js, ignores `NODE_OPTIONS`, and can't be opened with a debugger.
- It only starts from its own `app.asar`, and stops if that file was changed.
- With a Developer ID it uses Apple's hardened runtime with one permission, which Electron needs to run JavaScript quickly.
