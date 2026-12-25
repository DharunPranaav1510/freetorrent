// Fetches the FFmpeg programs that play films and music, for the Mac app.
// They end up in vendor/ffmpeg/darwin-arm64 or vendor/ffmpeg/darwin-x64.
//   node scripts/get-ffmpeg.js         for this Mac's own chip
//   node scripts/get-ffmpeg.js x64     for Intel; arm64 is Apple Silicon
//   node scripts/get-ffmpeg.js arm64 /some/folder

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

const VERSION = '9.1'
// Exactly these downloads were checked. Anything else is refused.
const CHIPS = {
  arm64: {
    site: 'https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1',
    programs: {
      ffmpeg: '1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1',
      ffprobe: '6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd'
    }
  },
  x64: {
    site: 'https://ffmpeg.martin-riedl.de/download/macos/amd64/1795212433_9.1',
    programs: {
      ffmpeg: '35b3d82cccc2c1d644d49d15f5e57eb913a08ef68f798042c90eecec62c51f1e',
      ffprobe: '41ca7b7cba7992e33f1da3f1bf54db8ec103a4d387b1bfac3162062e8b1074ad'
    }
  }
}
const chip = process.argv[2] || (process.platform === 'darwin' ? process.arch : 'arm64')
if (!Object.hasOwn(CHIPS, chip)) {
  console.error(`There is no FFmpeg for “${chip}”. Choose arm64 or x64.`)
  process.exit(1)
}
const { site: SITE, programs: PROGRAMS } = CHIPS[chip]
const root = path.join(import.meta.dirname, '..')
const folder = path.resolve(process.argv[3] || path.join(root, 'vendor', 'ffmpeg', `darwin-${chip}`))
const note = path.join(folder, 'version.json')
const licence = path.join(root, 'assets', 'ffmpeg-licence.txt')

const wanted = JSON.stringify({ version: VERSION, ...PROGRAMS }, null, 2) + '\n'
const there = await Promise.all([
  fs.readFile(note, 'utf8').then(text => text === wanted, () => false),
  ...Object.keys(PROGRAMS).map(name => fs.access(path.join(folder, name), fs.constants.X_OK).then(() => true, () => false))
])

if (there.every(Boolean)) {
  console.log(`FFmpeg ${VERSION} for ${chip} is already here.`)
} else {
  // Made in a folder next to it first, so a broken download never looks finished.
  await fs.mkdir(path.dirname(folder), { recursive: true })
  const half = await fs.mkdtemp(`${folder}-`)
  try {
    for (const [name, sum] of Object.entries(PROGRAMS)) await get(name, sum, half)
    await fs.writeFile(path.join(half, 'version.json'), wanted)
    await fs.chmod(half, 0o755)
    await fs.rm(folder, { recursive: true, force: true })
    await fs.rename(half, folder)
  } catch (err) {
    await fs.rm(half, { recursive: true, force: true })
    console.error(err.message)
    process.exit(1)
  }
  console.log(`FFmpeg ${VERSION} is ready in ${path.relative(process.cwd(), folder) || folder}.`)
}
await fs.copyFile(licence, path.join(folder, 'LICENCE.txt'))

async function get (name, sum, into) {
  console.log(`Downloading ${name} ${VERSION} for ${chip}…`)
  const answer = await fetch(`${SITE}/${name}.zip`).catch(err => { throw new Error(`Couldn’t reach ${new URL(SITE).host}: ${err.cause?.message || err.message}`) })
  if (!answer.ok) throw new Error(`Couldn’t download ${name}: the site answered ${answer.status}.`)
  const bytes = Buffer.from(await answer.arrayBuffer())
  const found = createHash('sha256').update(bytes).digest('hex')
  if (found !== sum) throw new Error(`${name} isn’t the file that was expected, so it wasn’t used.\n  expected ${sum}\n  got      ${found}`)
  const zip = path.join(into, `${name}.zip`)
  await fs.writeFile(zip, bytes)
  if (process.platform === 'darwin') execFileSync('/usr/bin/ditto', ['-x', '-k', zip, into], { stdio: 'inherit' })
  else execFileSync('unzip', ['-q', '-o', zip, '-d', into], { stdio: 'inherit' })
  await fs.rm(zip)
  await fs.rm(path.join(into, '__MACOSX'), { recursive: true, force: true })
  await fs.chmod(path.join(into, name), 0o755)
}
