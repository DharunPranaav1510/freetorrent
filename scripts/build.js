// Makes Undertow. Everything happens on this computer.
//   npm run build     Undertow for this Mac, in the dist folder
//   npm run release   Undertow for every Mac, Intel and Apple Silicon, and
//                     dist/Undertow-<version>.dmg to give to others
// Without an Apple Developer account the app is signed for this Mac. To have it
// signed and checked by Apple, follow docs/RELEASE.md.

import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { appleSettings, checkComputer, findIdentity, Stop } from './checks.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const show = file => path.relative(root, file)

async function build () {
  const mac = process.platform === 'darwin'
  const image = process.argv.includes('--dmg')
  const settings = appleSettings(process.env)
  checkComputer(root, settings, image)
  if (image && !mac) throw new Stop('A disk image can only be made on a Mac. Use: npm run build')
  const ready = settings && {
    profile: settings.profile,
    hash: findIdentity(execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' }), settings.identity)
  }

  // Loaded only now, because these need the right Node.js and npm install.
  const { pack } = await import('./pack.js')
  const app = await pack(root, { arch: image ? 'universal' : mac ? process.arch : 'arm64' })
  if (mac) {
    const { signHere, signForEveryone, makeImage } = await import('./sign.js')
    if (ready) await signForEveryone(app, ready, root)
    else signHere(app)
    console.log(ready ? 'Signed, and checked by Apple.' : 'Signed for this Mac.')
    if (image) {
      const file = await makeImage(app, path.join(root, 'dist'), ready)
      console.log(`Made ${show(file)}, with its checksum next to it.`)
      if (!ready) console.log('Apple has not checked it, so other Macs will block it at first. README.md says how to open it.')
    }
  } else {
    console.log('Not signed: signing only works on a Mac. This copy won’t open on Apple Silicon until it is signed.')
  }
  console.log(`Made ${show(app.bundle)}, version ${app.version} (${app.build}).`)
}

try {
  await build()
} catch (err) {
  console.error(`\nUndertow wasn’t made. ${err instanceof Stop ? err.message : err.stack}`)
  process.exitCode = 1
}
