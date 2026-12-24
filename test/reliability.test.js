// What happens when things go wrong: full disks, deleted files, crashes, bad
// peers and a clock that jumps. Everything stays on this computer.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import WebTorrent from 'webtorrent'
import { Engine, PathStore, TEXT } from '../src/engine.js'

const LOCAL = { dht: false, lsd: false, natUpnp: false, natPmp: false, utp: false, tracker: { wrtc: false } }
const KB = 1000

let root
const undo = []
const clients = []
const engines = []

before(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-rel-')) })
after(async () => {
  await Promise.all(engines.map(engine => engine.close()))
  await Promise.all(clients.map(client => new Promise(resolve => client.destroyed ? resolve() : client.destroy(resolve))))
  for (const step of undo) step()
  await fs.rm(root, { recursive: true, force: true })
})

// --- Helpers ----------------------------------------------------------------

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const hash = (kind, data) => createHash(kind).update(data).digest()
const exists = file => fs.lstat(file).then(() => true, () => false)
const tempDir = name => fs.mkdtemp(path.join(root, `${name}-`))
const row = (engine, id) => engine.snapshot().list.find(r => r.id === id)
const openFiles = async () => (await fs.readdir('/dev/fd')).length

async function until (check, what, ms = 20_000) {
  const end = performance.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (performance.now() > end) assert.fail(`Waited too long for: ${what}`)
    await sleep(15)
  }
}

function bencode (value) {
  if (typeof value === 'number') return Buffer.from(`i${value}e`)
  if (Array.isArray(value)) return Buffer.concat([Buffer.from('l'), ...value.map(bencode), Buffer.from('e')])
  if (typeof value === 'string' || Buffer.isBuffer(value)) return Buffer.concat([Buffer.from(`${Buffer.byteLength(value)}:`), Buffer.from(value)])
  return Buffer.concat([Buffer.from('d'), ...Object.keys(value).sort().flatMap(key => [bencode(key), bencode(value[key])]), Buffer.from('e')])
}

/** A torrent made by hand, so its names can be anything. */
function makeTorrent (name, files, { pieceLength = 16384, announce } = {}) {
  const all = Buffer.concat(Object.values(files))
  const pieces = []
  for (let at = 0; at < all.length; at += pieceLength) pieces.push(hash('sha1', all.subarray(at, at + pieceLength)))
  const info = {
    name,
    'piece length': pieceLength,
    pieces: Buffer.concat(pieces),
    files: Object.entries(files).map(([file, data]) => ({ length: data.length, path: file.split('/') }))
  }
  return { name, files, all, bytes: bencode(announce ? { announce, info } : { info }), id: hash('sha1', bencode(info)).toString('hex') }
}

/** Keeps the data in memory. `spoil` can change what is sent. */
class MemoryStore {
  constructor (chunkLength, { all, spoil }) { Object.assign(this, { chunkLength, all, spoil }) }
  put (index, buf, cb) { queueMicrotask(cb) }
  get (index, opts, cb) {
    if (typeof opts === 'function') [opts, cb] = [{}, opts]
    const from = index * this.chunkLength + (opts?.offset || 0)
    const part = this.all.subarray(from, Math.min(this.all.length, from + (opts?.length || this.chunkLength)))
    queueMicrotask(() => cb(null, this.spoil ? this.spoil(part, index) : part))
  }

  close (cb) { queueMicrotask(cb) }
  destroy (cb) { queueMicrotask(cb) }
}

async function send (torrent, { spoil, ...options } = {}) {
  const client = new WebTorrent({ ...LOCAL, ...options })
  client.on('error', () => {})
  clients.push(client)
  const seed = client.add(torrent.bytes, { store: MemoryStore, storeOpts: { all: torrent.all, spoil }, storeCacheSlots: 0, skipVerify: true })
  await new Promise(resolve => seed.once('ready', resolve))
  return { client, seed, address: `127.0.0.1:${client.torrentPort || client.address().port}` }
}

async function open (home, dir, settings) {
  const engine = new Engine({ home, defaultDir: dir, client: LOCAL })
  engine.finished = []
  engine.logs = []
  engine.on('done', info => engine.finished.push(info))
  engine.on('log', line => engine.logs.push(line))
  engines.push(engine)
  await engine.init()
  await engine.setSettings({ careful: false, ...settings })
  return engine
}

async function fresh (settings) {
  const home = await tempDir('home')
  const dir = await tempDir('downloads')
  return { home, dir, engine: await open(home, dir, settings) }
}

async function add (engine, torrent, options = {}) {
  const { key } = await engine.preview(torrent.bytes)
  await engine.confirm({ key, ...options })
  return key
}

/** Introduces the engine to a sender now, and again after every pause. */
function meet (engine, id, ...senders) {
  const rec = engine.records.find(r => r.id === id)
  for (const { address } of senders) {
    rec.rt.peers.add(address)
    if (rec.rt.run?.phase === 'running') rec.rt.run.torrent.addPeer(address)
  }
  return rec
}

async function assertFiles (base, torrent) {
  for (const [name, data] of Object.entries(torrent.files)) {
    assert.ok(data.equals(await fs.readFile(path.join(base, name))), `${name} is identical`)
  }
}

const isFinished = (engine, id) => until(() => row(engine, id)?.finished, 'the download to finish')

// --- The disk ---------------------------------------------------------------

test('r1. a file deleted during the download is not called finished', async () => {
  const torrent = makeTorrent('Deleted', { 'a.bin': randomBytes(300 * KB), 'b.bin': randomBytes(1500 * KB) })
  const sender = await send(torrent, { uploadLimit: 1500 * KB })
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  meet(engine, id, sender)
  await until(() => engine.snapshot(id).open.files[0].done, 'the first file')
  await fs.rm(path.join(dir, 'Deleted/a.bin'))
  await until(() => row(engine, id).finished || row(engine, id).error, 'an answer')
  assert.equal(row(engine, id).error, TEXT.gone)
  assert.equal(engine.finished.length, 0)
  await engine.resume(id)
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Deleted'), torrent)
})

test('r2. a file deleted while paused is downloaded again', async () => {
  const torrent = makeTorrent('Paused', { 'a.bin': randomBytes(300 * KB), 'b.bin': randomBytes(1500 * KB) })
  const sender = await send(torrent, { uploadLimit: 1500 * KB })
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  const rec = meet(engine, id, sender)
  await until(() => engine.snapshot(id).open.files[0].done, 'the first file')
  await fs.rm(path.join(dir, 'Paused/a.bin'))
  await engine.pause(id)
  await until(() => !rec.rt.loop, 'pausing')
  await engine.resume(id)
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Paused'), torrent)
})

test('r3. a file cut short during the download is repaired', async () => {
  const torrent = makeTorrent('Cut', { 'a.bin': randomBytes(300 * KB), 'b.bin': randomBytes(1500 * KB) })
  const sender = await send(torrent, { uploadLimit: 1500 * KB })
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  meet(engine, id, sender)
  await until(() => engine.snapshot(id).open.files[0].done, 'the first file')
  await fs.truncate(path.join(dir, 'Cut/a.bin'), 1000)
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Cut'), torrent)
})

test('r4. a torrent with very many files keeps few of them open', async () => {
  const files = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`${i % 50}/${i}.txt`, randomBytes(200)]))
  const torrent = makeTorrent('Many', files, { pieceLength: 65536 })
  const sender = await send(torrent)
  const { engine, dir } = await fresh()
  const before = await openFiles()
  let most = 0
  const id = await add(engine, torrent)
  meet(engine, id, sender)
  await until(async () => {
    most = Math.max(most, await openFiles())
    return row(engine, id).finished
  }, 'the download to finish')
  assert.ok(most - before < 250, `${most - before} more files open`)
  await assertFiles(path.join(dir, 'Many'), torrent)
})

test('r5. after a crash, finished torrents need no full check', async () => {
  const torrent = makeTorrent('Shared', { 'a.bin': randomBytes(400 * KB), 'b.bin': randomBytes(400 * KB) })
  const sender = await send(torrent)
  const { engine, dir, home } = await fresh({ ratio: -1 })
  const id = await add(engine, torrent)
  meet(engine, id, sender)
  await isFinished(engine, id)
  await engine.close()
  const second = await open(home, dir)
  await until(() => row(second, id).status === 'sharing', 'sharing')
  await second.save()
  // What a crash now would leave behind.
  const crashed = await tempDir('crashed')
  await fs.copyFile(path.join(home, 'state.json'), path.join(crashed, 'state.json'))
  await second.close()
  const third = await open(crashed, dir)
  const rec = third.records[0]
  assert.ok(await third._trustedBits(rec), 'nothing was written, so what is saved can be trusted')
})

test('r6. a finished file that is locked against changes still checks out', { skip: process.getuid?.() === 0 && 'the administrator can write anywhere' }, async () => {
  const torrent = makeTorrent('Locked', { 'a.bin': randomBytes(100 * KB), 'b.bin': randomBytes(100 * KB) })
  const { engine, dir } = await fresh({ ratio: -1 })
  const base = path.join(dir, 'Locked')
  await fs.mkdir(base)
  for (const [name, data] of Object.entries(torrent.files)) await fs.writeFile(path.join(base, name), data, { mode: 0o444 })
  const id = await add(engine, torrent, { reuse: true })
  await isFinished(engine, id)
})

// --- The saved list -----------------------------------------------------------

test('r7. a partly damaged list keeps its good half, even with no room for a copy', async () => {
  const torrent = makeTorrent('Kept', { 'a.bin': randomBytes(KB), 'b.bin': randomBytes(KB) })
  const { engine, dir, home } = await fresh()
  const id = await add(engine, torrent)
  await engine.close()
  const file = path.join(home, 'state.json')
  const state = JSON.parse(await fs.readFile(file, 'utf8'))
  state.records.push({ id: 'nonsense' })
  await fs.writeFile(file, JSON.stringify(state))
  const { copyFile } = fs
  fs.copyFile = async () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC', syscall: 'copyfile' }) }
  try {
    const second = await open(home, dir)
    assert.deepEqual(second.records.map(rec => rec.id), [id])
  } finally {
    fs.copyFile = copyFile
  }
})

test('r8. a list from a newer version is copied before it is changed', async () => {
  const torrent = makeTorrent('Newer', { 'a.bin': randomBytes(KB), 'b.bin': randomBytes(KB) })
  const { engine, dir, home } = await fresh()
  const id = await add(engine, torrent)
  await engine.close()
  const file = path.join(home, 'state.json')
  const newer = JSON.stringify({ ...JSON.parse(await fs.readFile(file, 'utf8')), version: 2, extra: 'keep me' })
  await fs.writeFile(file, newer)
  const second = await open(home, dir)
  assert.deepEqual(second.records.map(rec => rec.id), [id])
  const aside = (await fs.readdir(home)).filter(name => name.startsWith('state.json.unreadable-'))
  assert.equal(aside.length, 1)
  assert.equal(await fs.readFile(path.join(home, aside[0]), 'utf8'), newer)
})

// --- The clock and the network ------------------------------------------------

test('r9. progress still moves after the clock is set back', async () => {
  const torrent = makeTorrent('Clock', { 'a.bin': randomBytes(900 * KB), 'b.bin': randomBytes(KB) })
  const sender = await send(torrent, { uploadLimit: 600 * KB })
  const { engine } = await fresh()
  const id = await add(engine, torrent)
  meet(engine, id, sender)
  await until(() => row(engine, id).have > 200 * KB, 'some data')
  await sleep(50) // Starting up is over.
  row(engine, id)
  const { now } = Date
  Date.now = () => now() - 3600_000
  try {
    const have = row(engine, id).have
    await until(() => row(engine, id).have > have, 'more data', 3000)
  } finally {
    Date.now = now
  }
})

test('r10. a tracker that never answers holds nothing up', async () => {
  const sockets = new Set()
  const server = net.createServer(socket => { sockets.add(socket); socket.on('error', () => {}) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  undo.push(() => { sockets.forEach(s => s.destroy()); server.close() })
  const torrent = makeTorrent('Hang', { 'a.bin': randomBytes(900 * KB), 'b.bin': randomBytes(KB) }, { announce: `http://127.0.0.1:${server.address().port}/announce` })
  const sender = await send({ ...torrent, bytes: makeTorrent('Hang', torrent.files).bytes }, { uploadLimit: 900 * KB })
  const { engine } = await fresh()
  const id = await add(engine, torrent)
  const rec = meet(engine, id, sender)
  await until(() => sockets.size && row(engine, id).have, 'the tracker to be asked, and some data')
  const start = performance.now()
  await engine.pause(id)
  await until(() => !rec.rt.loop, 'pausing')
  await engine.resume(id)
  await until(() => row(engine, id).status === 'downloading', 'carrying on')
  await engine.remove(id)
  await engine.close()
  assert.ok(performance.now() - start < 4000, `took ${performance.now() - start} ms`)
})

test('r11. bad data from one person never reaches the file', async () => {
  const torrent = makeTorrent('Spoiled', { 'a.bin': randomBytes(1000 * KB), 'b.bin': randomBytes(KB) })
  const bad = await send(torrent, { spoil: part => { const copy = Buffer.from(part); copy[5] ^= 1; return copy } })
  const good = await send(torrent)
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  const rec = meet(engine, id, bad)
  await sleep(1500)
  assert.equal(row(engine, id).have, 0)
  const wasted = rec.rt.run.torrent.received
  assert.ok(wasted < 5 * torrent.all.length, `took ${wasted} bytes of bad data`)
  meet(engine, id, good)
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Spoiled'), torrent)
})

test('r12. the log never names a torrent', async () => {
  const torrent = makeTorrent('Secret Holiday', { 'secret.bin': randomBytes(900 * KB), 'b.bin': randomBytes(KB) })
  const sender = await send(torrent, { uploadLimit: 600 * KB })
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  meet(engine, id, sender)
  await until(() => row(engine, id).have, 'some data')
  await fs.rename(dir, `${dir}-away`)
  await until(() => row(engine, id).error, 'an error')
  assert.equal(row(engine, id).error, TEXT.folder)
  await fs.rename(`${dir}-away`, dir)
  await engine.resume(id)
  await isFinished(engine, id)
  await fs.rm(path.join(dir, 'Secret Holiday'), { recursive: true })
  await engine.pause(id)
  await until(() => !engine.records[0].rt.loop, 'pausing')
  await engine.resume(id)
  await until(() => row(engine, id).error === TEXT.gone, 'the error')
  assert.ok(engine.logs.length)
  for (const line of engine.logs) assert.doesNotMatch(line, new RegExp(`secret|holiday|${id}|${path.basename(dir)}`, 'i'))
})
