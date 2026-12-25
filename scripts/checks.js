// What this computer needs before a build can start, and clear words when
// something is missing. Uses nothing that needs a new Node.js or npm install.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

// The app is made in a temporary folder, copied and then packed. One for every
// Mac is made twice first, and then joined.
const ROOM = 3_000_000_000
const ROOM_FOR_BOTH = 6_000_000_000

/** Something the person can fix. Shown without a stack of code lines. */
export class Stop extends Error {}

/** True if version `have` is at least `need`, such as "22.24.0" and "22.12". */
export function atLeast (have, need) {
  const a = have.replace(/^v/, '').split('.').map(Number)
  const b = need.split('.').map(Number)
  for (let i = 0; i < b.length; i++) {
    if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i]
  }
  return true
}

/** Reads the two settings for a build that Apple has checked, or null for the usual build. */
export function appleSettings (env) {
  const identity = env.UNDERTOW_SIGN_IDENTITY?.trim()
  const profile = env.UNDERTOW_NOTARY_PROFILE?.trim()
  if (!identity && !profile) return null
  if (!identity || !profile) {
    throw new Stop(`${identity ? 'UNDERTOW_NOTARY_PROFILE' : 'UNDERTOW_SIGN_IDENTITY'} is missing. Set both, or neither. The steps are in docs/RELEASE.md.`)
  }
  return { identity, profile }
}

/** Finds one Developer ID in what `security find-identity -v -p codesigning` prints. */
export function findIdentity (output, wanted) {
  const all = [...output.matchAll(/^\s*\d+\) ([0-9A-F]{40}) "(.+)"$/gm)].map(([, hash, name]) => ({ hash, name }))
  const found = all.filter(({ hash, name }) => name.startsWith('Developer ID Application:') &&
    (hash === wanted.toUpperCase() || name.includes(wanted)))
  const hashes = new Set(found.map(({ hash }) => hash))
  if (!hashes.size) {
    throw new Stop('This Mac has no working “Developer ID Application” certificate that matches UNDERTOW_SIGN_IDENTITY. The steps to get one are in docs/RELEASE.md.')
  }
  if (hashes.size > 1) {
    throw new Stop('More than one certificate matches UNDERTOW_SIGN_IDENTITY. Set it to the 40 letters and numbers in front of the one you want. This shows them: security find-identity -v -p codesigning')
  }
  return found[0].hash
}

const works = (command, args) => spawnSync(command, args, { stdio: 'ignore' }).status === 0

export function checkComputer (root, apple, both = false) {
  const room = both ? ROOM_FOR_BOTH : ROOM
  const { engines } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const need = engines.node.replace(/[^\d.]/g, '')
  if (!atLeast(process.version, need)) {
    throw new Stop(`Undertow needs Node.js ${need} or newer, and this is ${process.version}. Get the version marked LTS from https://nodejs.org, then open a new Terminal window and try again.`)
  }
  if (!fs.existsSync(path.join(root, 'node_modules', '@electron', 'packager'))) {
    throw new Stop('The parts Undertow is made from are missing. Run this first: npm install')
  }
  const { bavail, bsize } = fs.statfsSync(root)
  if (bavail * bsize < room) {
    throw new Stop(`There is only ${(bavail * bsize / 1e9).toFixed(1)} GB free, and making the app needs about ${room / 1e9} GB for a moment. Free up some space, for example by emptying the Trash, and try again.`)
  }
  if (process.platform !== 'darwin') {
    if (apple) throw new Stop('Signing with a Developer ID only works on a Mac.')
    return
  }
  if (!works('xcode-select', ['-p']) || !works('xcrun', ['--find', 'codesign_allocate'])) {
    throw new Stop('Apple’s command line tools are missing. Run this, press Install in the window that opens, wait for it to finish, then try again: xcode-select --install')
  }
  if (!apple) return
  for (const tool of ['notarytool', 'stapler']) {
    if (!works('xcrun', ['--find', tool])) throw new Stop(`Apple’s “${tool}” is missing. Update the command line tools in System Settings, General, Software Update, then try again.`)
  }
}
