// Real transfers, on this computer only: a private tracker on 127.0.0.1 and a
// real WebTorrent sender. DHT, local discovery and port mapping are all off.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import createTorrentCallback from 'create-torrent'
import { Server as Tracker } from 'bittorrent-tracker'
import WebTorrent from 'webtorrent'
import { Engine, PathStore, TEXT, cleanName, cleanSettings, diskConnected, removeEmptyDirs } from '../src/engine.js'

const createTorrent = promisify(createTorrentCallback)
const LOCAL = { dht: false, lsd: false, natUpnp: false, natPmp: false, utp: false, tracker: { wrtc: false } }
const KB = 1000

let root
let tracker
let announce
const senders = []
const engines = []

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-test-'))
  tracker = new Tracker({ udp: false, ws: false, stats: false, interval: 60_000 })
  tracker.on('error', () => {})
  tracker.on('warning', () => {})
  await new Promise(resolve => tracker.listen(0, '127.0.0.1', resolve))
  announce = `http://127.0.0.1:${tracker.http.address().port}/announce`
})

after(async () => {
  await Promise.all(engines.map(engine => engine.close()))
  await Promise.all(senders.map(client => stopSender(client)))
  await new Promise(resolve => tracker.close(resolve))
  await fs.rm(root, { recursive: true, force: true })
})

// --- Helpers ----------------------------------------------------------------

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const sha = data => createHash('sha256').update(data).digest('hex')
const exists = file => fs.lstat(file).then(() => true, () => false)

async function until (check, what, ms = 40_000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) assert.fail(`Waited too long for: ${what}`)
    await sleep(25)
  }
}

const tempDir = name => fs.mkdtemp(path.join(root, `${name}-`))

/** files: { 'a/b.txt': Buffer }. A string name alone makes a one-file torrent. */
async function makeTorrent (name, files, { pieceLength = 16384, single = false } = {}) {
  // create-torrent leaves out the folder when there is only one file.
  if (!single && Object.keys(files).length === 1) files = { ...files, 'note.txt': randomBytes(100) }
  const input = Object.entries(files).map(([file, data]) => {
    // create-torrent miscounts an empty buffer as one byte, but not an empty stream.
    const copy = data.length ? Buffer.from(data) : Readable.from([])
    if (single) copy.name = name
    else copy.fullPath = `${name}/${file}`
    return copy
  })
  const bytes = await createTorrent(single ? input[0] : input, { name, pieceLength, announceList: [[announce]], filterJunkFiles: false })
  return { name, bytes: new Uint8Array(bytes), files, datas: Object.values(files) }
}

/** A real WebTorrent sender. Its files are named by number, so odd names in
 *  the torrent can't trip it up. */
async function send (torrent, options = {}) {
  const dir = await tempDir('sender')
  const paths = await Promise.all(torrent.datas.map(async (data, i) => {
    const file = path.join(dir, `${i}.bin`)
    await fs.writeFile(file, data)
    return file
  }))
  const client = new WebTorrent({ ...LOCAL, ...options })
  client.on('error', () => {})
  senders.push(client)
  const seed = client.add(torrent.bytes, { store: PathStore, storeOpts: { paths } })
  await Promise.all(['done', 'trackerAnnounce'].map(event => new Promise(resolve => seed.once(event, resolve))))
  torrent.magnet = `magnet:?xt=urn:btih:${seed.infoHash}&dn=${encodeURIComponent(torrent.name)}&tr=${encodeURIComponent(announce)}`
  torrent.id = seed.infoHash
  return { client, seed }
}

const stopSender = client => new Promise(resolve => client.destroyed ? resolve() : client.destroy(resolve))

async function open (home, dir, settings) {
  const engine = new Engine({ home, defaultDir: dir, client: LOCAL })
  engine.finished = []
  engine.logs = []
  engine.on('done', info => engine.finished.push(info))
  engine.on('log', line => engine.logs.push(line))
  engines.push(engine)
  await engine.init()
  if (settings) await engine.setSettings(settings)
  return engine
}

async function fresh (settings) {
  const home = await tempDir('home')
  const dir = await tempDir('downloads')
  return { home, dir, engine: await open(home, dir, { careful: false, ...settings }) }
}

const row = (engine, id) => engine.snapshot().list.find(r => r.id === id)
const details = (engine, id) => engine.snapshot(id).open
const isFinished = (engine, id) => until(() => row(engine, id)?.finished, 'the download to finish')

async function add (engine, torrent, options = {}) {
  const { key } = await engine.preview(options.magnet ? torrent.magnet : torrent.bytes)
  if (options.magnet && !options.early) await engine.previewReady(key)
  return (await engine.confirm({ key, ...options })).id
}

async function assertFiles (base, torrent, only) {
  for (const [name, data] of Object.entries(torrent.files)) {
    if (only && !only.includes(name)) continue
    assert.equal(sha(await fs.readFile(path.join(base, name))), sha(data), `${name} is identical`)
  }
}

async function allFiles (dir) {
  const found = await fs.readdir(dir, { recursive: true, withFileTypes: true })
  return found.filter(f => !f.isDirectory()).map(f => path.relative(dir, path.join(f.parentPath, f.name))).sort()
}

// --- Downloading ------------------------------------------------------------

test('1. a .torrent download matches byte for byte', async () => {
  const torrent = await makeTorrent('Plain', {
    'one.bin': randomBytes(300 * KB),
    'empty.txt': Buffer.alloc(0),
    'inner/two.bin': randomBytes(70 * KB),
    'inner/also-empty': Buffer.alloc(0)
  })
  await send(torrent)
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Plain'), torrent)
  assert.equal((await fs.stat(path.join(dir, 'Plain/empty.txt'))).size, 0)
  assert.equal(row(engine, id).map, '9'.repeat(96))
  await engine.pause(id)
  await engine.resume(id)
  await until(() => row(engine, id).status === 'sharing', 'sharing again')
  await sleep(300)
  assert.equal(engine.finished.length, 1, '“done” fired once')
  assert.equal(engine.finished[0].path, path.join(dir, 'Plain'))
})

test('2. a magnet link shows its files without writing anything', async () => {
  const torrent = await makeTorrent('Magnet', { 'a.bin': randomBytes(50 * KB), 'b.bin': randomBytes(50 * KB) })
  await send(torrent)
  const { engine, dir, home } = await fresh()
  const first = await engine.preview(torrent.magnet)
  assert.equal(first.files, null)
  assert.equal(first.name, 'Magnet')
  const ready = await engine.previewReady(first.key)
  assert.deepEqual(ready.files.map(f => [f.path, f.size]), [['a.bin', 50 * KB], ['b.bin', 50 * KB]])
  assert.equal((await engine.checkDir(dir, first.key)).exists, false)
  assert.deepEqual(await fs.readdir(dir), [])
  assert.deepEqual(await fs.readdir(path.join(home, 'torrents')), [])
  assert.deepEqual(engine.snapshot().list, [])
  await until(() => engine.client.torrents.length === 0, 'the temporary torrent to go away')
  const { id } = await engine.confirm({ key: first.key })
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Magnet'), torrent)
})

test('3. a magnet link can be confirmed before its file list arrives', async () => {
  const torrent = await makeTorrent('Early', { 'a.bin': randomBytes(80 * KB), 'b.bin': randomBytes(20 * KB) })
  const sender = await send(torrent)
  await stopSender(sender.client)
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent, { magnet: true, early: true })
  await until(() => row(engine, id).status === 'finding', 'the finding status')
  assert.equal(details(engine, id).files, null)
  const again = await send(torrent)
  // The sender dials us, as the tracker tells it we are here.
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Early'), torrent)
  await stopSender(again.client)
})

test('4. only the chosen files download, and the rest when asked', async () => {
  const torrent = await makeTorrent('Choose', {
    'a.bin': randomBytes(90 * KB),
    'skip/b.bin': randomBytes(90 * KB),
    'c.bin': randomBytes(90 * KB)
  })
  await send(torrent)
  const { engine, dir, home } = await fresh()
  const id = await add(engine, torrent, { selected: [0, 2] })
  await isFinished(engine, id)
  const base = path.join(dir, 'Choose')
  assert.deepEqual(await allFiles(dir), ['Choose/a.bin', 'Choose/c.bin'])
  assert.equal(await exists(path.join(base, 'skip')), false, 'no empty folder left behind')
  await assertFiles(base, torrent, ['a.bin', 'c.bin'])
  assert.equal(row(engine, id).size, 180 * KB)
  assert.match(row(engine, id).map, /^9+x+9+$/)

  // Fewer files: still finished, with no second notification.
  await engine.select(id, [0])
  await sleep(200)
  assert.equal(row(engine, id).finished, true)
  assert.equal(engine.finished.length, 1)
  assert.equal(await exists(path.join(base, 'c.bin')), true, 'a finished file stays when unticked')

  await engine.select(id, [0, 1, 2])
  assert.equal(row(engine, id).finished, false)
  await isFinished(engine, id)
  await assertFiles(base, torrent)
  assert.deepEqual(await allFiles(path.join(home, 'parts')), [])
  await assert.rejects(engine.select(id, []), { message: TEXT.noFiles })
})

test('5. skipping a half-finished file and taking it back keeps its data', async () => {
  const torrent = await makeTorrent('Half', { 'big.bin': randomBytes(1500 * KB), 'other.bin': randomBytes(1500 * KB) })
  await send(torrent, { uploadLimit: 500 * KB })
  const { engine, dir, home } = await fresh()
  const id = await add(engine, torrent)
  await until(() => details(engine, id).files[0].have > 300 * KB, 'some of the first file')
  await engine.select(id, [1])
  await until(async () => !await exists(path.join(dir, 'Half/big.bin')) && await exists(path.join(home, 'parts', id, '0')), 'the skipped file to move out')
  await until(() => row(engine, id).status === 'downloading', 'downloading to carry on')
  const kept = details(engine, id).files[0].have
  assert.ok(kept > 200 * KB, `kept ${kept}`)
  await engine.pause(id)
  await until(() => !engine.records[0].rt.loop, 'pausing')
  await engine.select(id, [0, 1])
  await until(async () => await exists(path.join(dir, 'Half/big.bin')), 'the file to move back')
  assert.ok(details(engine, id).files[0].have >= 200 * KB)
  assert.equal(await exists(path.join(home, 'parts', id, '0')), false)
  await engine.resume(id)
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Half'), torrent)
})

test('6. awkward names work, also after reopening', async () => {
  const long = 'é'.repeat(200) + '.bin'
  const names = ['what?.txt', 'Photo.jpg', 'photo.JPG', 'caf\u00e9.txt', 'cafe\u0301.txt', long, 'plain', 'Plain/inside.txt']
  const files = Object.fromEntries(names.map(name => [name, randomBytes(20 * KB)]))
  const torrent = await makeTorrent('Odd: names?', files)
  await send(torrent)
  const { engine, dir, home } = await fresh()
  const id = await add(engine, torrent)
  await isFinished(engine, id)
  const base = path.join(dir, 'Odd names')
  const saved = details(engine, id).files.map(f => f.path)
  assert.deepEqual(saved.slice(0, 3), ['what.txt', 'Photo.jpg', 'photo 2.JPG'])
  assert.equal(saved[4], 'cafe\u0301 2.txt')
  assert.ok(Buffer.byteLength(saved[5]) <= 240 && saved[5].endsWith('.bin'))
  assert.equal(saved[7], 'Plain 2/inside.txt')
  assert.equal(new Set(saved.map(s => s.normalize('NFC').toLowerCase())).size, names.length)
  for (const [i, file] of saved.entries()) assert.equal(sha(await fs.readFile(path.join(base, file))), sha(files[names[i]]))
  await engine.close()

  const second = await open(home, dir)
  await until(() => row(second, id).status === 'sharing', 'sharing after reopening')
  assert.deepEqual(details(second, id).files.map(f => f.path), saved)
  assert.equal(row(second, id).have, row(second, id).size)
  assert.equal(second.finished.length, 0)
})

// --- Pausing and quitting ----------------------------------------------------

test('7. pausing closes the connection, and resuming carries on from there', async () => {
  const torrent = await makeTorrent('Pause', { 'a.bin': randomBytes(2000 * KB) })
  const { seed } = await send(torrent, { uploadLimit: 600 * KB })
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  await until(() => row(engine, id).have > 400 * KB, 'some data')
  await engine.pause(id)
  await until(() => seed.numPeers === 0, 'the sender to lose us')
  await until(() => !engine.records[0].rt.run, 'the run to end')
  assert.equal(engine.client.torrents.length, 0)
  assert.equal(row(engine, id).status, 'paused')
  const before = row(engine, id).have
  assert.ok(before > 300 * KB)
  const sent = seed.uploaded
  await sleep(400)
  assert.equal(seed.uploaded, sent, 'nothing moves while paused')
  await engine.resume(id)
  await until(() => row(engine, id).status === 'downloading', 'downloading again')
  assert.ok(row(engine, id).have >= before, 'nothing was lost')
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Pause'), torrent)
  assert.ok(seed.uploaded < 2500 * KB, `the sender didn’t send it all twice (${seed.uploaded})`)
})

test('7b. seeders and leechers are counted apart', async () => {
  const torrent = await makeTorrent('Swarm', { 'a.bin': randomBytes(3000 * KB) })
  await send(torrent, { uploadLimit: 300 * KB })
  const one = await fresh()
  const two = await fresh()
  const id = await add(one.engine, torrent)
  await until(() => row(one.engine, id).have > 200 * KB, 'some data')
  await add(two.engine, torrent)
  const swarm = await until(() => {
    const { swarm } = row(two.engine, id)
    return swarm?.seeders === 1 && swarm.leechers === 1 && swarm.allSeeders !== null && swarm
  }, 'one seeder and one leecher')
  assert.ok(swarm.allSeeders >= 1)
  assert.ok(swarm.allLeechers >= 1)
  await one.engine.pause(id)
  assert.equal(row(one.engine, id).swarm, null)
})

test('8. fast pausing and resuming never starts a torrent twice', async () => {
  const torrent = await makeTorrent('Fast', { 'a.bin': randomBytes(1500 * KB) })
  await send(torrent, { uploadLimit: 800 * KB })
  const { engine, dir } = await fresh()
  let most = 0
  const id = await add(engine, torrent)
  engine.client.on('add', () => { most = Math.max(most, engine.client.torrents.length) })
  for (let i = 0; i < 40; i++) {
    engine.pause(id)
    if (i % 3 === 0) await sleep(i % 7)
    engine.resume(id)
    if (i % 5 === 0) await sleep(i * 2)
  }
  await isFinished(engine, id)
  assert.equal(most, 1)
  assert.equal(engine.client.torrents.length, 1)
  // “done” is announced once the list is saved. Leave time for a wrong second one.
  await until(() => engine.finished.length, 'the notification')
  await sleep(300)
  assert.equal(engine.finished.length, 1)
  assert.deepEqual(engine.logs.filter(line => /duplicate/i.test(line)), [])
  await assertFiles(path.join(dir, 'Fast'), torrent)
})

test('9. quitting halfway carries on later', async () => {
  const torrent = await makeTorrent('Quit', { 'a.bin': randomBytes(2000 * KB) })
  await send(torrent, { uploadLimit: 600 * KB })
  const { engine, dir, home } = await fresh()
  const id = await add(engine, torrent)
  await until(() => row(engine, id).have > 500 * KB, 'some data')
  await engine.close()
  const saved = JSON.parse(await fs.readFile(path.join(home, 'state.json'), 'utf8')).records[0]
  assert.ok(saved.stamp, 'the stamp is saved')

  const second = await open(home, dir)
  assert.ok(second.records[0].rt.run || row(second, id).have > 300 * KB)
  await until(() => ['looking', 'downloading'].includes(row(second, id).status), 'running again')
  assert.ok(row(second, id).have > 300 * KB)
  assert.equal(JSON.parse(await fs.readFile(path.join(home, 'state.json'), 'utf8')).records[0].stamp, null, 'the stamp is cleared while running')
  await isFinished(second, id)
  await assertFiles(path.join(dir, 'Quit'), torrent)
})

test('10. a damaged file is found and repaired', async () => {
  const torrent = await makeTorrent('Repair', { 'a.bin': randomBytes(400 * KB) })
  await send(torrent)
  const { engine, dir, home } = await fresh({ ratio: -1 })
  const id = await add(engine, torrent)
  await isFinished(engine, id)
  await engine.close()
  const file = path.join(dir, 'Repair/a.bin')
  const handle = await fs.open(file, 'r+')
  await handle.write(Buffer.alloc(100), 0, 100, 200 * KB)
  await handle.close()
  await fs.appendFile(file, 'extra')

  const second = await open(home, dir)
  await until(async () => sha(await fs.readFile(file)) === sha(torrent.files['a.bin']), 'the file to be repaired')
  await isFinished(second, id)
  assert.equal(second.finished.length, 0, 'no second notification')
})

test('deleted files show an error, and trying again downloads them', async () => {
  const torrent = await makeTorrent('Gone', { 'a.bin': randomBytes(100 * KB) })
  await send(torrent)
  const { engine, dir, home } = await fresh({ ratio: 0 })
  const id = await add(engine, torrent)
  await until(() => row(engine, id).status === 'done', 'done')
  await engine.close()
  await fs.rm(path.join(dir, 'Gone'), { recursive: true })
  const second = await open(home, dir)
  assert.equal(row(second, id).status, 'error')
  assert.equal(row(second, id).error, TEXT.gone)
  await second.resume(id)
  await until(() => row(second, id).status === 'done', 'done again')
  await assertFiles(path.join(dir, 'Gone'), torrent)
})

// --- Protecting files ---------------------------------------------------------

test('11. an unrelated file with the same name is never overwritten', async () => {
  const single = await makeTorrent('report.pdf', { 'report.pdf': randomBytes(60 * KB) }, { single: true })
  const multi = await makeTorrent('Photos', { 'a.jpg': randomBytes(60 * KB), 'b.jpg': randomBytes(KB) })
  await send(single)
  await send(multi)
  const { engine, dir } = await fresh()
  await fs.writeFile(path.join(dir, 'report.pdf'), 'mine')
  await fs.mkdir(path.join(dir, 'Photos'))
  await fs.mkdir(path.join(dir, 'Photos 2'))
  await fs.writeFile(path.join(dir, 'Photos/a.jpg'), 'mine too')
  const { key } = await engine.preview(single.bytes)
  assert.equal((await engine.checkDir(dir, key)).exists, true)
  const ids = [await add(engine, single), await add(engine, multi)]
  for (const id of ids) await isFinished(engine, id)
  assert.equal(await fs.readFile(path.join(dir, 'report.pdf'), 'utf8'), 'mine')
  assert.equal(await fs.readFile(path.join(dir, 'Photos/a.jpg'), 'utf8'), 'mine too')
  await assertFiles(path.join(dir, 'report.pdf 2'), single)
  await assertFiles(path.join(dir, 'Photos 3'), multi)
})

test('11b. a file put there while waiting, or in a skipped file’s place, is safe', async () => {
  const waiting = await makeTorrent('Waiting', { 'a.bin': randomBytes(30 * KB), 'b.bin': randomBytes(30 * KB) })
  await send(waiting)
  const { engine, dir } = await fresh()
  await engine.pauseAll()
  const { key } = await engine.preview(waiting.bytes)
  const id = (await engine.confirm({ key, selected: [0] })).id
  engine.pause(id)
  await until(() => !engine.records[0].rt.loop, 'pausing')
  await engine.resume(id)
  await isFinished(engine, id)
  await fs.writeFile(path.join(dir, 'Waiting/b.bin'), 'mine')
  await engine.select(id, [0, 1])
  await isFinished(engine, id)
  assert.equal(await fs.readFile(path.join(dir, 'Waiting/b.bin'), 'utf8'), 'mine')
  assert.equal(sha(await fs.readFile(path.join(dir, 'Waiting/b 2.bin'))), sha(waiting.files['b.bin']))
  const { files } = await engine.remove(id)
  assert.equal(files.includes(path.join(dir, 'Waiting/b.bin')), false)
})

test('11c. a file saved there before the first piece arrives is safe', async () => {
  const torrent = await makeTorrent('report.pdf', { 'report.pdf': randomBytes(60 * KB) }, { single: true })
  await stopSender((await send(torrent)).client)
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  await until(() => row(engine, id).status === 'looking', 'looking for peers')
  // The name is taken, so another app has to choose a different one.
  await assert.rejects(fs.writeFile(path.join(dir, 'report.pdf'), 'mine', { flag: 'wx' }), { code: 'EEXIST' })
  await send(torrent)
  await isFinished(engine, id)
  assert.equal(sha(await fs.readFile(path.join(dir, 'report.pdf'))), sha(torrent.datas[0]))
})

test('11d. removing a torrent before anything arrives leaves nothing behind', async () => {
  const torrent = await makeTorrent('Nothing', { 'sub/a.bin': randomBytes(60 * KB) })
  await stopSender((await send(torrent)).client)
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  await until(() => row(engine, id).status === 'looking', 'looking for peers')
  assert.match(await engine.link(id), new RegExp(`^magnet:\\?xt=urn:btih:${id}&dn=Nothing&tr=http`))
  assert.deepEqual((await engine.remove(id)).files, [])
  assert.deepEqual(await allFiles(dir), [])
  assert.deepEqual(await fs.readdir(dir), [])
})

const kept = (engine, id) => engine.snapshot().kept.find(r => r.id === id)

test('11e. removed with its files kept, a torrent waits under Downloaded and can go back', async () => {
  const torrent = await makeTorrent('Kept', { 'a.bin': randomBytes(90 * KB), 'skip/b.bin': randomBytes(90 * KB), 'c.bin': randomBytes(90 * KB) })
  const sender = await send(torrent)
  const { engine, dir, home } = await fresh()
  const id = await add(engine, torrent, { selected: [0, 2] })
  await isFinished(engine, id)
  assert.equal((await engine.remove(id, true)).kept, true)
  assert.equal(row(engine, id), undefined)
  assert.equal(kept(engine, id).status, 'kept')
  assert.equal(kept(engine, id).size, 180 * KB)
  await engine.resumeAll()
  await engine.pauseAll()
  await until(() => !engine.client.torrents.length, 'everything to stop')
  for (const job of ['pause', 'resume']) await assert.rejects(engine[job](id), { code: 'notInList' })
  await assert.rejects(engine.select(id, [0]), { code: 'notInList' })
  await engine.close()
  await stopSender(sender.client)

  const again = await open(home, dir)
  assert.equal(kept(again, id).finished, true)
  assert.equal(again.client.torrents.length, 0)
  assert.deepEqual((await again.uploadPlan(id)).files.map(f => f.to), ['a.bin', 'c.bin'])
  assert.equal(await again.locate(id, 0), path.join(dir, 'Kept/a.bin'))
  assert.equal(details(again, id).files.filter(f => f.done).length, 2)
  await again.putBack(id)
  assert.equal(kept(again, id), undefined)
  await until(() => row(again, id).status === 'sharing', 'sharing again')
  assert.equal(row(again, id).finished, true)
  assert.equal(again.finished.length, 0, 'no second “done”')
  await assertFiles(path.join(dir, 'Kept'), torrent, ['a.bin', 'c.bin'])
  await again.remove(id, true)
  await again.remove(id)
  assert.deepEqual(await fs.readdir(path.join(home, 'parts')), [], 'no hidden leftovers')
})

test('11f. a kept torrent is not downloaded twice, and is forgotten once its files are gone', async () => {
  const torrent = await makeTorrent('Again', { 'a.bin': randomBytes(90 * KB) })
  await send(torrent)
  const { engine, dir, home } = await fresh()
  const id = await add(engine, torrent)
  await isFinished(engine, id)
  await engine.remove(id, true)
  await assert.rejects(engine.preview(torrent.bytes), { code: 'duplicate', id })

  // The folder can't be found, as when a disk isn't connected: it stays.
  await fs.rename(dir, `${dir}-away`)
  await engine.checkKept()
  assert.equal(kept(engine, id).status, 'away')
  await fs.rename(`${dir}-away`, dir)
  await engine.checkKept()
  assert.equal(kept(engine, id).status, 'kept')

  await fs.rm(path.join(dir, 'Again'), { recursive: true })
  await engine.checkKept()
  assert.equal(kept(engine, id), undefined)
  assert.deepEqual(await fs.readdir(path.join(home, 'torrents')), [])
  await isFinished(engine, await add(engine, torrent))

  // Removing it from Downloaded too gives its files, for the Trash.
  await engine.remove(id, true)
  const { files, kept: still } = await engine.remove(id, true)
  assert.equal(still, false)
  assert.equal(files.length, 2)
  assert.deepEqual(engine.records, [])
  await assertFiles(path.join(dir, 'Again'), torrent)
})

test('11g. an unfinished torrent is kept too, and carries on when it goes back', async () => {
  const torrent = await makeTorrent('Half', { 'a.bin': randomBytes(900 * KB), 'b.bin': randomBytes(900 * KB) })
  await send(torrent, { uploadLimit: 300 * KB })
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  await until(() => row(engine, id).have > 200 * KB, 'some of it')
  await engine.remove(id, true)
  assert.equal(kept(engine, id).status, 'part')
  const before = kept(engine, id).have
  assert.ok(before > 0)
  await engine.putBack(id)
  await until(() => row(engine, id).status !== 'checking', 'the check')
  assert.ok(row(engine, id).have >= before - 100 * KB, 'what was there still counts')
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Half'), torrent)
})

test('12. files that are already there can be reused', async () => {
  const torrent = await makeTorrent('Reuse', { 'a.bin': randomBytes(600 * KB), 'b.bin': randomBytes(100 * KB) })
  const { seed } = await send(torrent)
  const { engine, dir } = await fresh()
  await fs.mkdir(path.join(dir, 'Reuse'))
  await fs.writeFile(path.join(dir, 'Reuse/a.bin'), torrent.files['a.bin'])
  await fs.writeFile(path.join(dir, 'Reuse/b.bin'), randomBytes(150 * KB))
  const id = await add(engine, torrent, { reuse: true })
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Reuse'), torrent)
  assert.equal(await exists(path.join(dir, 'Reuse 2')), false)
  assert.ok(seed.uploaded < 300 * KB, `only the missing part was sent (${seed.uploaded})`)
})

test('13. a hostile torrent can’t write outside the folder', async () => {
  const data = randomBytes(20 * KB)
  const torrent = await makeTorrent('Bad', {
    '../../escape.txt': data,
    '../escape2.txt': data,
    './..?/deep/../x.txt': data,
    'ok.txt': data
  })
  await send(torrent)
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  await isFinished(engine, id)
  assert.deepEqual(await allFiles(dir), ['Bad/deep/x.txt', 'Bad/escape.txt', 'Bad/escape2.txt', 'Bad/ok.txt'])
  assert.equal(await exists(path.join(root, 'escape.txt')), false)
  for (const bad of ['..', '.', '..?', '../..', '/', '\u0000', ' ']) assert.ok(!['..', '.'].includes(cleanName(bad)), bad)
  assert.equal(cleanName('../../etc/passwd'), '....etcpasswd')

  const named = await makeTorrent('..', { 'a.txt': data, 'b.txt': data })
  const info = await engine.preview(named.bytes)
  assert.equal(info.name, info.key, 'a torrent called “..” gets a harmless name')
  // Extra parts of a link must never reach WebTorrent’s own settings.
  const sly = await engine.preview(`magnet:?xt=urn:btih:${'a'.repeat(40)}&path=/tmp/evil&store=x&dn=ok`)
  assert.deepEqual(Object.keys(engine.previews.get(sly.key).source).sort(), ['announce', 'infoHash', 'name', 'peerAddresses', 'urlList'])
  await assert.rejects(engine.preview(`magnet:?xt=urn:btih:${'../'.repeat(13)}x`), { message: TEXT.incomplete })
})

// --- Limits, queue and sharing -------------------------------------------------

test('14. the download limit holds', async () => {
  const torrent = await makeTorrent('Slow', { 'a.bin': randomBytes(1200 * KB) })
  await send(torrent)
  const { engine } = await fresh({ downLimit: 300 })
  const started = Date.now()
  const id = await add(engine, torrent)
  await isFinished(engine, id)
  const seconds = (Date.now() - started) / 1000
  assert.ok(seconds > 2.5, `1.2 MB at 300 KB/s took ${seconds.toFixed(1)} s`)
  assert.ok(seconds < 15, `1.2 MB at 300 KB/s took ${seconds.toFixed(1)} s`)
})

test('15. the queue waits, then starts the next one', async () => {
  const torrents = []
  for (const name of ['First', 'Second', 'Third']) {
    const torrent = await makeTorrent(name, { 'a.bin': randomBytes(500 * KB) })
    await send(torrent, { uploadLimit: 500 * KB })
    torrents.push(torrent)
  }
  const { engine } = await fresh({ maxActive: 1 })
  const ids = []
  for (const torrent of torrents) ids.push(await add(engine, torrent))
  assert.deepEqual(engine.snapshot().list.map(r => r.name), ['Third', 'Second', 'First'], 'newest first')
  await until(() => row(engine, ids[0]).status === 'downloading', 'the first to start')
  assert.deepEqual(ids.slice(1).map(id => row(engine, id).status), ['queued', 'queued'])
  await engine.pause(ids[0])
  await until(() => row(engine, ids[1]).status === 'downloading', 'the second to take over')
  assert.equal(row(engine, ids[2]).status, 'queued')
  await engine.resume(ids[0])
  await until(() => row(engine, ids[1]).status === 'queued', 'the older one to go first again')
  await isFinished(engine, ids[0])
  await isFinished(engine, ids[1])
  assert.equal(row(engine, ids[0]).status, 'sharing', 'sharing doesn’t use a place in the queue')
  await isFinished(engine, ids[2])
})

test('16. sharing stops at the ratio', async () => {
  const torrent = await makeTorrent('Share', { 'a.bin': randomBytes(400 * KB) })
  const sender = await send(torrent)
  const { engine } = await fresh({ ratio: 1 })
  const id = await add(engine, torrent)
  await isFinished(engine, id)
  assert.equal(row(engine, id).status, 'sharing')
  await stopSender(sender.client)

  const other = await fresh({ ratio: 0 })
  const otherId = await add(other.engine, torrent)
  await until(() => row(other.engine, otherId).status === 'done', 'the second copy, which shares nothing')
  assert.equal(row(other.engine, otherId).uploaded, 0)
  await until(() => row(engine, id).status === 'done', 'the first to stop after sending one copy')
  assert.ok(row(engine, id).uploaded >= 400 * KB)

  // “Share again” carries on, whatever the ratio says.
  await engine.resume(id)
  await until(() => row(engine, id).status === 'sharing', 'sharing again')
  assert.equal(row(engine, id).goal, null)
  await engine.setSettings({ ratio: 1 })
  assert.equal(row(engine, id).status, 'sharing')
  await engine.pause(id)
  assert.equal(row(engine, id).status, 'paused')
})

const HOME = { network: 'aa:bb:cc', power: true }

test('16b. finished downloads share only at home and plugged in', async () => {
  const torrent = await makeTorrent('Home', { 'a.bin': randomBytes(900 * KB) })
  const sender = await send(torrent)
  const { engine, home, dir } = await fresh({ careful: true, ratio: -1 })
  const id = await add(engine, torrent)
  await isFinished(engine, id)
  assert.equal(row(engine, id).status, 'done')
  assert.equal(row(engine, id).held, 'setup', 'nothing is sent before a home is chosen')
  await stopSender(sender.client)

  const other = await fresh({ ratio: 0 })
  await add(other.engine, torrent)
  await engine.setSettings({ home: HOME.network, upLimit: 200 })
  for (const [place, held] of [[{ network: 'other', power: true }, 'network'], [{ network: HOME.network, power: false }, 'power'], [{ network: null, power: false }, 'both']]) {
    await engine.setPlace(place)
    assert.equal(row(engine, id).status, 'done')
    assert.equal(row(engine, id).held, held)
  }
  await sleep(500)
  assert.equal(engine.client.torrents.length, 0, 'not even connected')
  assert.equal(row(other.engine, id).have, 0)

  await engine.setPlace(HOME)
  await until(() => row(other.engine, id).have > 100 * KB, 'sharing at home')
  await engine.setPlace({ ...HOME, power: false })
  const sent = engine.records[0].uploaded
  await sleep(700)
  assert.equal(engine.records[0].uploaded, sent, 'pulling the plug stops it straight away')
  assert.ok(!row(other.engine, id).finished)
  await engine.close()

  const again = await open(home, dir)
  assert.equal(row(again, id).status, 'done', 'nothing is sent after reopening until the place is known')
  await again.setPlace(HOME)
  await isFinished(other.engine, id)
})

test('16c. nothing is sent during a download either, away from home', async () => {
  const torrent = await makeTorrent('Away', { 'a.bin': randomBytes(12000 * KB) })
  const { client: sender } = await send(torrent, { uploadLimit: 2000 * KB })
  const one = await fresh({ careful: true, home: HOME.network })
  const two = await fresh()
  const id = await add(one.engine, torrent)
  // Far enough ahead to have parts the other hasn't asked the sender for yet.
  await until(() => row(one.engine, id).have > 5000 * KB, 'a head start')
  sender.throttleUpload(400 * KB)
  // They meet when both have a part. WebTorrent takes such people for seeders,
  // and wouldn't let them back in after a hold.
  await one.engine.pause(id)
  await add(two.engine, torrent)
  await until(() => row(two.engine, id).have > 300 * KB, 'a part of it')
  await one.engine.resume(id)
  await until(() => row(two.engine, id).swarm?.leechers === 1, 'the two to meet')
  const before = row(one.engine, id).have
  await sleep(3000)
  assert.equal(one.engine.records[0].uploaded, 0)
  // Being let in by a sender can take WebTorrent up to ten seconds.
  await until(() => row(one.engine, id).have > before, 'the download itself to carry on', 15000)
  assert.equal(one.engine.records[0].uploaded, 0)
  await one.engine.setPlace(HOME)
  await until(() => one.engine.records[0].uploaded > 0, 'sending at home', 5000)
  await one.engine.setPlace({ ...HOME, network: 'cafe' })
  const sent = one.engine.records[0].uploaded
  await sleep(1500)
  assert.equal(one.engine.records[0].uploaded, sent)
})

test('16d. the log needs consent, and gives nothing away', async () => {
  const names = { 'Secret Holiday/IMG_4471.bin': randomBytes(900 * KB), 'diary.txt': randomBytes(3 * KB) }
  const torrent = await makeTorrent('Private Album', names)
  const sender = await send(torrent, { uploadLimit: 300 * KB })
  const { engine, home, dir } = await fresh()
  const file = path.join(home, 'download-log.csv')
  const id = await add(engine, torrent, { magnet: true })
  await sleep(1500)
  assert.equal((await engine.logInfo()).lines, 0)
  assert.ok(!await exists(file), 'nothing is kept without a yes')
  assert.equal(engine.records[0].trace, null)

  await engine.setSettings({ log: true })
  await isFinished(engine, id)
  await sleep(1200)
  await engine.logInfo()
  const text = await fs.readFile(file, 'utf8')
  const [head, ...rows] = text.trim().split('\n').map(line => line.split(','))
  assert.ok(rows.every(cells => cells.length === head.length))
  const at = (cells, name) => cells[head.indexOf(name)]
  const events = rows.map(cells => cells[0])
  for (const event of ['open', 'start', 'finish']) assert.equal(events.filter(e => e === event).length, 1, event)
  const finish = rows.find(cells => cells[0] === 'finish')
  assert.ok(Number(at(finish, 'average_kbs')) > 100 && Number(at(finish, 'fastest_kbs')) > 100, finish.join())
  assert.equal(at(finish, 'size_mb'), '0.9')
  assert.equal(at(rows.find(cells => at(cells, 'status') === 'downloading'), 'seeders'), '1')

  // Look for anything that could say which torrent, whose Mac, or who else.
  const port = new URL(announce).port
  const clues = [...Object.keys(names), 'Secret', 'Holiday', 'IMG', 'diary', 'Private', 'Album', id, id.slice(0, 8), announce, '127.0.0', port, home, dir, os.userInfo().username, os.hostname(), '903000', '903100', engine.client.peerId, sender.client.peerId]
  for (const clue of clues) assert.ok(!text.toLowerCase().includes(String(clue).toLowerCase()), `the log has ${clue}`)

  // Turned off, it stops at once. Deleting removes it.
  await engine.setSettings({ log: false })
  const before = (await engine.logInfo()).lines
  await engine.pause(id)
  await sleep(1200)
  assert.equal((await engine.logInfo()).lines, before)
  await engine.clearLog()
  assert.ok(!await exists(file))
})

test('16e. only a finished download can go to OneDrive, with only its chosen files', async () => {
  const torrent = await makeTorrent('Cloud', { 'a.bin': randomBytes(600 * KB), 'sub/b.txt': Buffer.from('b'), 'skip.txt': Buffer.from('c') })
  await send(torrent, { uploadLimit: 400 * KB })
  const { engine, dir, home } = await fresh()
  const id = await add(engine, torrent, { selected: [0, 1] })
  await assert.rejects(engine.uploadPlan(id), { code: 'notReady' })
  await isFinished(engine, id)
  assert.deepEqual(await engine.uploadPlan(id), {
    name: 'Cloud',
    folder: true,
    files: [{ from: path.join(dir, 'Cloud', 'a.bin'), to: 'a.bin', size: 600 * KB }, { from: path.join(dir, 'Cloud', 'sub', 'b.txt'), to: 'sub/b.txt', size: 1 }]
  })
  await engine.setCloud(id)
  await engine.close()
  const again = await open(home, dir)
  assert.equal(row(again, id).cloud, true)
  await fs.rm(path.join(dir, 'Cloud', 'a.bin'))
  await assert.rejects(again.uploadPlan(id), { code: 'gone' })
  assert.deepEqual((await again.uploadPlan(id, false)).files.map(({ to }) => to), ['sub/b.txt'], 'the rest can still be played')
})

test('17. removing lists only its own files', async () => {
  const torrent = await makeTorrent('Mine', { 'a.bin': randomBytes(30 * KB), 'in/b.bin': randomBytes(30 * KB), 'in/deep/c.bin': randomBytes(30 * KB) })
  await send(torrent)
  const { engine, dir, home } = await fresh()
  const id = await add(engine, torrent, { selected: [0, 1] })
  await isFinished(engine, id)
  const base = path.join(dir, 'Mine')
  await fs.writeFile(path.join(base, 'my notes.txt'), 'keep')
  await fs.writeFile(path.join(base, 'in/.DS_Store'), '')
  const { files, dirs } = await engine.remove(id)
  assert.deepEqual(files.sort(), [path.join(base, 'a.bin'), path.join(base, 'in/b.bin')])
  assert.ok(!dirs.includes(dir) && dirs.every(d => d.startsWith(base)))
  assert.deepEqual(engine.snapshot().list, [])
  assert.equal(await exists(files[0]), true, 'the engine itself deletes no downloads')
  await Promise.all(files.map(file => fs.rm(file)))
  await removeEmptyDirs(dirs)
  assert.deepEqual(await allFiles(dir), ['Mine/my notes.txt'])
  assert.equal(await exists(path.join(base, 'in')), false)
  assert.deepEqual(await fs.readdir(path.join(home, 'torrents')), [])
  assert.deepEqual(await fs.readdir(path.join(home, 'parts')), [])
})

// --- Problems -----------------------------------------------------------------

test('18. bad input, duplicates and a damaged list are handled', async () => {
  const { engine, dir, home } = await fresh()
  const refuses = (input, message) => assert.rejects(engine.preview(input), { message })
  await refuses('hello', TEXT.notMagnet)
  await refuses('https://example.org/a.torrent', TEXT.notMagnet)
  await refuses('', TEXT.notMagnet)
  await refuses('magnet:?dn=nothing', TEXT.incomplete)
  await refuses('magnet:?xt=urn:btih:abc', TEXT.incomplete)
  await refuses(`magnet:?xt=urn:btmh:1220${'a'.repeat(64)}`, TEXT.v2)
  await refuses(Buffer.from('not a torrent'), TEXT.badFile)
  await refuses(new Uint8Array(0), TEXT.badFile)
  await refuses(Buffer.from('d4:infod9:file treede12:meta versioni2e4:name1:a12:piece lengthi16384eee'), TEXT.v2)
  await refuses(Buffer.from('d4:infod6:lengthi-5e4:name1:a12:piece lengthi0e6:pieces0:ee'), TEXT.badFile)
  await refuses(null, TEXT.badFile)

  const hash = 'c'.repeat(40)
  assert.equal((await engine.preview(hash.toUpperCase())).key, hash)
  assert.equal((await engine.preview('mzxw6ytboi======'.slice(0, 10).padEnd(32, 'a'))).key.length, 40)
  engine.cancelPreview()

  const torrent = await makeTorrent('Twice', { 'a.bin': randomBytes(KB), 'b.bin': randomBytes(KB) })
  const id = await add(engine, torrent)
  await assert.rejects(engine.preview(torrent.bytes), err => err.message === TEXT.duplicate && err.id === id)
  await assert.rejects(engine.confirm({ key: id }), { message: TEXT.expired })
  await engine.close()

  await fs.writeFile(path.join(home, 'state.json'), '{"version":1,"rec')
  const second = await open(home, dir)
  assert.deepEqual(second.snapshot().list, [])
  const aside = (await fs.readdir(home)).filter(name => name.startsWith('state.json.unreadable-'))
  assert.equal(aside.length, 1)
  assert.equal(await fs.readFile(path.join(home, aside[0]), 'utf8'), '{"version":1,"rec')
  await second.close()
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(home, 'state.json'), 'utf8')).records, [])
})

test('19. a folder without write permission gives a clear message', { skip: process.getuid?.() === 0 && 'the administrator can write anywhere' }, async () => {
  const torrent = await makeTorrent('Locked', { 'a.bin': randomBytes(40 * KB), 'b.bin': randomBytes(KB) })
  await send(torrent)
  const { engine, dir } = await fresh()
  await fs.chmod(dir, 0o555)
  const id = await add(engine, torrent)
  await until(() => row(engine, id).status === 'error', 'the error')
  assert.equal(row(engine, id).error, TEXT.permission)
  await fs.chmod(dir, 0o755)
  await engine.resume(id)
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Locked'), torrent)
})

test('19b. a missing folder is never created again', async () => {
  const torrent = await makeTorrent('NoDisk', { 'a.bin': randomBytes(40 * KB), 'b.bin': randomBytes(KB) })
  await send(torrent)
  const { engine, dir } = await fresh()
  const disk = path.join(dir, 'disk')
  await fs.mkdir(disk)
  const { key } = await engine.preview(torrent.bytes)
  await fs.rmdir(disk)
  const { id } = await engine.confirm({ key, dir: disk })
  await until(() => row(engine, id).status === 'error', 'the error')
  assert.equal(row(engine, id).error, TEXT.folder)
  assert.equal(await exists(disk), false)
  await fs.mkdir(disk)
  await engine.resume(id)
  await isFinished(engine, id)

  assert.equal(await diskConnected(path.join(disk, 'x'), dir), false, 'a leftover folder isn’t a disk')
  assert.equal(await diskConnected(path.join(dir, 'unplugged/x'), dir), false)
  assert.equal(await diskConnected('/somewhere/else', dir), true)
  if (existsSync('/dev/shm')) assert.equal(await diskConnected('/dev/shm/x', '/dev'), true, 'a real mounted disk')
})

test('20. settings stay in range', () => {
  const clean = input => cleanSettings(input, '/Users/me/Downloads')
  const safe = clean({})
  assert.deepEqual(safe, { dir: '/Users/me/Downloads', downLimit: 0, upLimit: 0, maxActive: 4, ratio: 1, router: true, awake: true, careful: true, home: null, log: null })
  for (const junk of [null, 'x', 7, { maxActive: NaN, ratio: 'lots', downLimit: null, dir: 'relative/path', router: 'yes' }]) assert.deepEqual(clean(junk), safe)
  assert.equal(clean({ maxActive: 0 }).maxActive, 1)
  assert.equal(clean({ maxActive: 999 }).maxActive, 20)
  assert.equal(clean({ downLimit: -4 }).downLimit, 0)
  assert.equal(clean({ upLimit: 1e12 }).upLimit, 10_000_000)
  assert.equal(clean({ downLimit: '250' }).downLimit, 250)
  assert.equal(clean({ ratio: -1 }).ratio, -1)
  assert.equal(clean({ ratio: -50 }).ratio, -1)
  assert.equal(clean({ ratio: 1000 }).ratio, 100)
  assert.equal(clean({ ratio: 0 }).ratio, 0)
  assert.equal(clean({ dir: '/Volumes/Disk/x/../y' }).dir, '/Volumes/Disk/y')
})
