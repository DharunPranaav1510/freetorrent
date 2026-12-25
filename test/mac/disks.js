// Downloads onto the kinds of disk that people plug into a Mac: USB sticks,
// older drives, full ones, and one that is pulled out halfway. Only for
// GitHub's Macs, because it makes and removes disk images.

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Engine, TEXT } from '../../src/engine.js'
import { Person, difference, makeTorrent } from '../torrents.js'

if (process.platform !== 'darwin' || !process.env.GITHUB_ACTIONS) {
  console.error('This is only for GitHub’s Macs.')
  process.exit(1)
}

const LOCAL = { dht: false, lsd: false, natUpnp: false, natPmp: false, utp: false, tracker: { wrtc: false } }
const MB = 1e6
const work = await fs.mkdtemp(path.join(os.homedir(), 'disks-'))
const people = []
after(async () => {
  await Promise.all(people.map(person => person.leave()))
  await fs.rm(work, { recursive: true, force: true })
})

const run = (command, ...args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180_000 })
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const row = (engine, id) => engine.snapshot().list.find(r => r.id === id)

async function until (check, what, ms = 60_000) {
  const end = performance.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (performance.now() > end) assert.fail(`Waited too long for: ${what}`)
    await sleep(15)
  }
}

/** On a busy Mac, macOS sometimes isn't done looking at a new disk yet, and refuses it. */
function mount (device) {
  for (let left = 5; ; left--) {
    try {
      return run('diskutil', 'mount', device)
    } catch (err) {
      if (!left) throw err
      run('sleep', '3')
    }
  }
}

let count = 0
/** A disk image that is a disk of its own under /Volumes, for as long as `job` runs. */
async function disk (format, size, job) {
  const name = `STICK${++count}`
  const image = path.join(work, `${name}.sparseimage`)
  const place = `/Volumes/${name}`
  const fat = format === 'FAT32'
  run('hdiutil', 'create', '-size', size, '-type', 'SPARSE', ...(fat ? ['-layout', 'NONE'] : ['-fs', format, '-volname', name]), image)
  const plugIn = () => {
    const device = run('hdiutil', 'attach', '-nobrowse', ...(fat ? ['-nomount'] : []), image).match(/^\/dev\/disk\d+/m)[0]
    if (fat) {
      if (!formatted) run('newfs_msdos', '-F', '32', '-v', name, device.replace('/dev/', '/dev/r'))
      mount(device)
    }
    formatted = true
    return device
  }
  let formatted = false
  let device = plugIn()
  const pullOut = () => run('hdiutil', 'detach', '-force', device)
  try {
    return await job(place, { pullOut, plugIn: () => { device = plugIn() } })
  } finally {
    try { pullOut() } catch {}
  }
}

async function open (home, dir) {
  const engine = new Engine({ home, defaultDir: dir, client: LOCAL })
  await engine.init()
  await engine.setSettings({ careful: false, ratio: -1 })
  return engine
}

async function start (torrent, dir, senders = 1, how = {}) {
  const home = await fs.mkdtemp(path.join(work, 'home-'))
  const engine = await open(home, dir)
  const { key } = await engine.preview(torrent.bytes)
  await engine.confirm({ key })
  const rec = engine.records[0]
  for (let i = 0; i < senders; i++) {
    const person = await new Person(torrent, how).listen()
    people.push(person)
    rec.rt.peers.add(person.address)
    if (rec.rt.run?.phase === 'running') rec.rt.run.torrent.addPeer(person.address)
  }
  return { engine, id: key, rec, home }
}

async function assertFiles (engine, torrent) {
  const [rec] = engine.records
  for (const [i, file] of torrent.files.entries()) {
    if (rec.selected[i]) assert.equal(await difference(engine._dest(rec, i), torrent, file), null, `${rec.files[i].path} is exactly right`)
  }
}

const mixed = name => makeTorrent(name, [
  { path: 'film.bin', length: 30 * MB }, { path: 'empty.txt', length: 0 }, { path: 'dot at the end./x.', length: 1234 }, { path: `${'é'.repeat(100)}.txt`, length: 4321 },
  { path: 'new \u{1faea}.txt', length: 100 }, { path: 'none \uffff.txt', length: 100 }, { path: 'same.txt', length: 10 }, { path: 'SAME.txt', length: 20 }
], { pieceLength: 262144 })

for (const format of ['APFS', 'HFS+J', 'ExFAT', 'FAT32']) {
  test(`a download onto a disk with ${format} is right, and still trusted when the disk is plugged in again`, async t => {
    const torrent = mixed(`On ${format}`)
    await disk(format, '1g', async (dir, { pullOut, plugIn }) => {
      const { engine, id, home } = await start(torrent, dir)
      await until(() => row(engine, id).finished || row(engine, id).error, 'the download')
      assert.equal(row(engine, id).error, null)
      await assertFiles(engine, torrent)
      await engine.close()
      pullOut()
      plugIn()
      const again = await open(home, dir)
      const trusted = Boolean(await again._trustedBits(again.records[0]))
      if (format === 'FAT32' && !trusted) t.diagnostic('FAT32 rounds times, so everything is checked again')
      else assert.ok(trusted, 'nothing needs to be checked')
      await until(() => row(again, id).status === 'sharing', 'it to be known again')
      await assertFiles(again, torrent)
      await again.close()
    })
  })

  test(`a full disk with ${format} is said plainly, and choosing less helps`, async () => {
    const torrent = makeTorrent(`Full ${format}`, [{ path: 'small.bin', length: 10 * MB }, { path: 'big.bin', length: 60 * MB }], { pieceLength: 262144 })
    await disk(format, '60m', async dir => {
      const { engine, id } = await start(torrent, dir)
      await until(() => row(engine, id).error, 'the disk to be full')
      assert.equal(row(engine, id).error, TEXT.full)
      await engine.select(id, [0])
      await engine.resume(id)
      await until(() => row(engine, id).finished, 'the small file')
      assert.equal(row(engine, id).error, null)
      await assertFiles(engine, torrent)
      await engine.close()
    })
  })
}

test('a file of 4 GB or more is refused at once on a FAT disk, and starts quickly on exFAT', async t => {
  const pieceLength = 4 << 20
  const torrent = makeTorrent('Huge', [{ path: 'film.bin', length: 4.5e9 }], { pieceLength, single: true, known: index => index < 40 })
  // A small one will do, because the answer comes before anything is written. macOS
  // doesn't open a FAT image of 6 GB that was made like this.
  await disk('FAT32', '1g', async dir => {
    const { engine, id } = await start(torrent, dir)
    const error = await until(() => row(engine, id).error, 'an answer', 5000)
    assert.equal(error, TEXT.big)
    await engine.close()
    // What the disk itself says, in case the look beforehand misses it.
    const handle = await fs.open(path.join(dir, 'x'), 'w')
    const code = await handle.write(Buffer.alloc(10), 0, 10, 2 ** 32 + 5).then(() => 'nothing', err => err.code)
    t.diagnostic(`FAT32 says ${code} after 4 GB`)
    await handle.close()
  })
  await disk('ExFAT', '6g', async dir => {
    const { engine, id, rec } = await start(torrent, dir, 8, { has: index => index < 40, rate: 30 * MB })
    const from = performance.now()
    await until(() => row(engine, id).have > 100 * MB, 'the first part')
    t.diagnostic(`100 MB after ${Math.round(performance.now() - from)} ms, and the file has ${(await fs.stat(engine._dest(rec, 0))).size} bytes`)
    await engine.close()
  })
})

test('a disk that is pulled out halfway can be plugged in again', async () => {
  const torrent = makeTorrent('Pulled out', [{ path: 'a.bin', length: 60 * MB }, { path: 'b.bin', length: 60 * MB }], { pieceLength: 1 << 20 })
  await disk('ExFAT', '500m', async (dir, { pullOut, plugIn }) => {
    const { engine, id } = await start(torrent, dir, 1, { rate: 20 * MB })
    await until(() => row(engine, id).have > 30 * MB, 'some of it')
    pullOut()
    const error = await until(() => row(engine, id).error, 'it to notice')
    assert.equal(error, TEXT.folder)
    plugIn()
    await engine.resume(id)
    await until(() => row(engine, id).finished || row(engine, id).error, 'the rest')
    assert.equal(row(engine, id).error, null)
    await assertFiles(engine, torrent)
    await engine.close()
  })
})

test('thousands of small files on a USB stick', async t => {
  const torrent = makeTorrent('Many', Array.from({ length: 3000 }, (_, i) => ({ path: `${i % 30}/${i}.txt`, length: 1 + i })), { pieceLength: 65536 })
  await disk('ExFAT', '1g', async dir => {
    const { engine, id, rec } = await start(torrent, dir)
    const from = performance.now()
    await until(() => rec.rt.run?.phase === 'running', 'it to start')
    t.diagnostic(`started after ${Math.round(performance.now() - from)} ms`)
    await until(() => row(engine, id).finished, 'the download', 120_000)
    t.diagnostic(`finished after ${Math.round(performance.now() - from)} ms`)
    await assertFiles(engine, torrent)
    await engine.close()
  })
})
