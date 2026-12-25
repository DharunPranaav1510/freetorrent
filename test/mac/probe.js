// Asks a real Mac how its disks behave, so that the engine's answers are not guesses.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

if (process.platform !== 'darwin' || !process.env.GITHUB_ACTIONS) {
  console.error('This is only for GitHub’s Macs.')
  process.exit(1)
}
const run = (command, ...args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000 })
const work = await fs.mkdtemp(path.join(os.homedir(), 'probe-'))
const timed = async job => { const start = performance.now(); const value = await job().catch(err => `${err.code} ${err.errno} ${err.syscall}`); return `${typeof value === 'string' ? value : JSON.stringify(value)} (${Math.round(performance.now() - start)} ms)` }
console.log(run('sw_vers').trim().replaceAll('\n', ' '), os.cpus()[0].model, process.version, run('sh', '-c', 'ulimit -Sn; ulimit -Hn; launchctl limit maxfiles').replaceAll('\n', ' '))

const names = {
  'dot at the end': 'name.', 'two dots at the end': 'name..', 'only dots': '...', unassigned: '\u0378 a.txt', 'emoji of 2024': '\u{1fae9} b.txt', 'emoji of 2025': '\u{1faea} b2.txt', noncharacter: '\uffff c.txt', 'other noncharacter': '\ufdd0 c2.txt',
  private: '\ue000 d.txt', 'private plane': '\u{f0000} d2.txt', 'tag characters': '\u{e0041} d3.txt', 'zero width': 'a\u200bb.txt', 'backslash': 'a\\b.txt', 'only a space inside': 'a b.txt', 'soft hyphen': 'a\u00adb.txt', 'bom': '\ufeffb3.txt', 'line separator': 'a\u2028b4.txt',
  'Icon': 'Icon', 'AppleDouble': '._thing.txt', '.DS_Store': '.DS_Store', '.Trashes': '.Trashes', '.fseventsd': '.fseventsd', CON: 'CON', 'NUL.txt': 'NUL.txt',
  '240 bytes ascii': 'x'.repeat(236) + '.txt', '255 bytes ascii': 'y'.repeat(251) + '.txt', '240 bytes emoji': '👩'.repeat(59) + '.txt', '240 bytes é': 'é'.repeat(118) + '.txt', '240 bytes 日': '日'.repeat(78) + '.txt', '240 bytes decomposing': '\u1f82'.repeat(78) + '.txt', '240 bytes hangul': '각'.repeat(78) + '.txt'
}

let n = 0
async function disk (kind, size, work_) {
  const name = `Probe${++n}`
  const image = path.join(work, name)
  run('hdiutil', 'create', '-size', size, '-type', 'SPARSE', '-fs', kind, '-volname', name, image)
  run('hdiutil', 'attach', '-nobrowse', `${image}.sparseimage`)
  const at = (await fs.readdir('/Volumes')).find(v => v.toLowerCase() === name.toLowerCase())
  const place = path.join('/Volumes', at)
  const again = async () => {
    run('hdiutil', 'detach', place, '-force')
    run('hdiutil', 'attach', '-nobrowse', `${image}.sparseimage`)
  }
  try {
    await work_(place, again)
  } finally {
    try { run('hdiutil', 'detach', place, '-force') } catch {}
    await fs.unlink(`${image}.sparseimage`).catch(() => {})
  }
}

for (const kind of ['APFS', 'Case-sensitive APFS', 'HFS+J', 'ExFAT', 'MS-DOS FAT32']) {
  console.log(`\n=== ${kind}`)
  await disk(kind, '8g', async (place, again) => {
    const s = await fs.statfs(place)
    console.log('statfs type', s.type, 'free', s.bavail * s.bsize, 'block', s.bsize)
    const odd = path.join(place, 'names')
    await fs.mkdir(odd)
    for (const [what, name] of Object.entries(names)) {
      const dir = path.join(odd, String(Object.keys(names).indexOf(what)))
      await fs.mkdir(dir)
      const file = path.join(dir, name)
      const wrote = await fs.open(file, 'wx').then(h => h.close()).then(() => null, err => `${err.code} ${err.errno}`)
      const there = await fs.readdir(dir)
      const found = await fs.lstat(file).then(() => true, err => err.code)
      const same = there.length === 1 && there[0] === name
      if (wrote || !same || found !== true) console.log(`  ${what}: ${wrote ?? 'made'}, listed as ${JSON.stringify(there.map(x => x.slice(0, 40)))}, found again: ${found}`)
    }
    const mkdir = await fs.mkdir(path.join(odd, 'folder.')).then(() => 'made', err => err.code)
    console.log('  folder with a dot at the end:', mkdir, (await fs.readdir(odd)).filter(x => x.startsWith('folder')))
    const big = path.join(place, 'big.bin')
    const handle = await fs.open(big, 'w+')
    for (const where of [0, 100_000_000, 2_000_000_000, 2 ** 32 - 16, 2 ** 32 - 5, 2 ** 32, 6_000_000_000]) {
      console.log(`  write at ${where}:`, await timed(async () => (await handle.write(Buffer.alloc(10, 7), 0, 10, where)).bytesWritten), 'size', (await handle.stat()).size, 'uses', (await handle.stat()).blocks * 512)
    }
    console.log('  read in a gap:', await timed(async () => { const b = Buffer.alloc(10, 1); await handle.read(b, 0, 10, 1_000_000); return [...b] }))
    console.log('  sync:', await timed(async () => { await handle.sync(); return 'ok' }))
    await handle.close()
    const little = path.join(place, 'little.txt')
    await fs.writeFile(little, 'hello')
    const before = await fs.stat(little)
    await again()
    const after = await fs.stat(little)
    console.log('  mtime before and after connecting again:', before.mtimeMs, after.mtimeMs, before.mtimeMs === after.mtimeMs)
    console.log('  .DS_Store and friends:', (await fs.readdir(place)).join())
    console.log('  making 3000 empty files:', await timed(async () => { await fs.mkdir(path.join(place, 'many')); for (let i = 0; i < 3000; i++) await (await fs.open(path.join(place, 'many', String(i)), 'wx')).close(); return 'ok' }))
  }).catch(err => console.log('  FAILED', err.message, err.stderr))
}

for (const kind of ['APFS', 'HFS+J', 'ExFAT', 'MS-DOS']) {
  console.log(`\n=== full ${kind}`)
  await disk(kind, '60m', async place => {
    const s = async () => { const x = await fs.statfs(place); return x.bavail * x.bsize }
    console.log('  free at first', await s())
    const file = path.join(place, 'a.bin')
    const handle = await fs.open(file, 'w+')
    const part = Buffer.alloc(262144, 9)
    let at = 0
    for (;;) {
      const err = await handle.write(part, 0, part.length, at).then(() => null, err => err)
      if (err) { console.log('  stopped at', at, err.code, err.errno, 'free', await s()); break }
      at += part.length
    }
    console.log('  write over old bytes when full:', await timed(async () => (await handle.write(part, 0, 1000, 5000)).bytesWritten))
    console.log('  new empty file when full:', await timed(async () => { await (await fs.open(path.join(place, 'b'), 'wx')).close(); return 'ok' }))
    console.log('  new folder when full:', await timed(async () => { await fs.mkdir(path.join(place, 'c')); return 'ok' }))
    console.log('  rename when full:', await timed(async () => { await fs.rename(file, path.join(place, 'd.bin')); return 'ok' }))
    console.log('  sync when full:', await timed(async () => { await handle.sync(); return 'ok' }))
    await handle.close()
    console.log('  delete when full:', await timed(async () => { await fs.unlink(path.join(place, 'd.bin')); return 'ok' }), 'free', await s())
  }).catch(err => console.log('  FAILED', err.message, err.stderr))
}

const many = path.join(work, 'many')
await fs.mkdir(many)
console.log('\nown disk, 5000 empty files one by one:', await timed(async () => { for (let i = 0; i < 5000; i++) await (await fs.open(path.join(many, `a${i}`), 'wx')).close(); return 'ok' }))
console.log('own disk, 5000 empty files 16 at a time:', await timed(async () => { for (let i = 0; i < 5000; i += 16) await Promise.all(Array.from({ length: 16 }, async (_, k) => (await fs.open(path.join(many, `b${i + k}`), 'wx')).close())); return 'ok' }))
console.log('own disk, 200 syncs:', await timed(async () => { for (let i = 0; i < 200; i++) { const h = await fs.open(path.join(many, `a${i}`), 'r+'); await h.write('x'); await h.sync(); await h.close() } return 'ok' }))
console.log('own disk, /bin/sync:', await timed(async () => { run('/bin/sync'); return 'ok' }))
await fs.rm(work, { recursive: true })
