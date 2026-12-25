// The steps that only work on a Mac: signing, Apple's check and the disk image.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { notarize } from '@electron/notarize'
import { sign } from '@electron/osx-sign'

const run = (command, ...args) => {
  try {
    return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 })
  } catch (err) {
    throw new Error(`${path.basename(command)} ${args[0]} didn’t work.\n${err.stderr || err.message}`)
  }
}

/** ffmpeg sits in Resources, where signing the app doesn't reach, so it goes first. */
function signTools (tools, identity) {
  for (const tool of tools) {
    run('codesign', '--force', '--options', 'runtime', ...(identity === '-' ? [] : ['--timestamp']), '--sign', identity, tool)
    run('codesign', '--verify', '--strict', tool)
    run(tool, '-version') // Fails if it is for another kind of Mac or can't start.
  }
}

/** Signs for this Mac only. Needs no account. */
export function signHere ({ bundle, tools }) {
  // Finder and iCloud can add notes to files that make signing fail.
  run('xattr', '-cr', bundle)
  signTools(tools, '-')
  // No hardened runtime: without a team it would refuse to load Electron itself.
  run('codesign', '--force', '--deep', '--sign', '-', bundle)
  run('codesign', '--verify', '--deep', '--strict', bundle)
}

/** Signs with a Developer ID and has Apple check the app. */
export async function signForEveryone ({ bundle, tools }, { hash, profile }, root) {
  run('xattr', '-cr', bundle)
  signTools(tools, hash)
  await sign({
    app: bundle,
    platform: 'darwin',
    identity: hash,
    preAutoEntitlements: false,
    ignore: file => file.includes('/Contents/Resources/ffmpeg/'),
    optionsForFile: () => ({ hardenedRuntime: true, entitlements: path.join(root, 'build', 'entitlements.plist') })
  })
  await apple(bundle, profile)
  run('codesign', '--verify', '--deep', '--strict', bundle)
  run('spctl', '--assess', '--type', 'execute', bundle)
}

async function apple (file, profile) {
  console.log(`Apple is checking ${path.basename(file)}. This usually takes a few minutes…`)
  await notarize({ appPath: file, keychainProfile: profile }) // Also staples the result to the file.
  run('xcrun', 'stapler', 'validate', file)
}

async function sha256 (file) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

/** Makes the disk image that people open and drag Undertow out of. */
export async function makeImage ({ bundle, version }, out, ready) {
  const image = path.join(out, `Undertow-${version}.dmg`)
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-'))
  try {
    const inside = path.join(work, 'image')
    await fs.mkdir(inside)
    run('ditto', bundle, path.join(inside, 'Undertow.app'))
    await fs.symlink('/Applications', path.join(inside, 'Applications'))
    // ULMO packs it smallest. macOS has opened that kind since 10.15.
    run('hdiutil', 'create', '-volname', 'Undertow', '-srcfolder', inside, '-fs', 'HFS+', '-format', 'ULMO', '-ov', image)
    if (ready) {
      run('codesign', '--force', '--timestamp', '--sign', ready.hash, image)
      await apple(image, ready.profile)
      run('spctl', '--assess', '--type', 'open', '--context', 'context:primary-signature', image)
    }
    run('hdiutil', 'verify', image)
    const mount = path.join(work, 'mount')
    await fs.mkdir(mount)
    run('hdiutil', 'attach', '-nobrowse', '-readonly', '-mountpoint', mount, image)
    try {
      run('codesign', '--verify', '--deep', '--strict', path.join(mount, 'Undertow.app'))
    } finally {
      run('hdiutil', 'detach', mount, '-force')
    }
  } finally {
    await fs.rm(work, { recursive: true, force: true })
  }
  await fs.writeFile(`${image}.sha256`, `${await sha256(image)}  ${path.basename(image)}\n`)
  return image
}
