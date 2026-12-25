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
import { Engine, TEXT, describe } from '../src/engine.js'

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
const tempDir = name => fs.mkdtemp(path.join(root, `${name}-`))
const row = (engine, id) => engine.snapshot().list.find(r => r.id === id)
const settled = rec => until(() => !rec.rt.loop, 'everything to settle')
const fail = code => Object.assign(new Error(`${code}: something`), { code, syscall: 'write' })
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
function makeTorrent (name, files, { pieceLength = 16384, announce, secret } = {}) {
  const all = Buffer.concat(Object.values(files))
  const pieces = []
  for (let at = 0; at < all.length; at += pieceLength) pieces.push(hash('sha1', all.subarray(at, at + pieceLength)))
  const info = {
    name,
    'piece length': pieceLength,
    pieces: Buffer.concat(pieces),
    files: Object.entries(files).map(([file, data]) => ({ length: data.length, path: file.split('/') })),
    ...(secret && { private: 1 })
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
  if (!rec) return // Removed meanwhile.
  for (const { address } of senders) {
    rec.rt.peers.add(address)
    // One that is just being stopped takes nobody new. The next run gets the address.
    const { phase, torrent } = rec.rt.run || {}
    if (phase === 'running' && !torrent.destroyed) torrent.addPeer(address)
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
  await settled(rec)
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
  }, 'the download to finish', 90_000) // GitHub's Intel Macs make files slowly.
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
  const torrent = makeTorrent('Clock', { 'a.bin': randomBytes(3000 * KB), 'b.bin': randomBytes(KB) })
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
    await until(() => row(engine, id).have > have, 'more data', 1500)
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
  await settled(rec)
  await engine.resume(id)
  await until(() => ['downloading', 'sharing', 'done'].includes(row(engine, id).status), 'carrying on')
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
  await settled(engine.records[0])
  await engine.resume(id)
  await until(() => row(engine, id).error === TEXT.gone, 'the error')
  assert.ok(engine.logs.length)
  for (const line of engine.logs) assert.doesNotMatch(line, new RegExp(`secret|holiday|${id}|${path.basename(dir)}`, 'i'))
})

test('r13. a full or broken disk gives a clear answer, and trying again carries on', async t => {
  // Slow and big enough that it can't be done before the last of the three.
  const torrent = makeTorrent('Full', { 'a.bin': randomBytes(5000 * KB), 'b.bin': randomBytes(KB) })
  const sender = await send(torrent, { uploadLimit: 400 * KB })
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  meet(engine, id, sender)
  const { open } = fs
  t.after(() => { fs.open = open }) // Or every test after a failure would fail too.
  for (const [code, text] of [['ENOSPC', TEXT.full], ['EIO', TEXT.disk], ['EACCES', TEXT.permission]]) {
    const before = row(engine, id).have
    await until(() => row(engine, id).have > before, 'some data')
    fs.open = async (...args) => {
      const handle = await open.apply(fs, args)
      handle.write = async () => { throw fail(code) }
      return handle
    }
    await engine.pause(id)
    await engine.resume(id)
    await until(() => row(engine, id).status === 'error', `the error for ${code}`)
    fs.open = open
    assert.equal(row(engine, id).error, text)
    assert.ok(row(engine, id).have >= before, 'nothing was lost')
    await engine.resume(id)
  }
  sender.client.throttleUpload(-1)
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Full'), torrent)
})

test('r14. names too long for the disk say what to do', async () => {
  const torrent = makeTorrent('Deep', { [`${`${'x'.repeat(200)}/`.repeat(25)}a.bin`]: randomBytes(KB), 'b.bin': randomBytes(KB) })
  const { engine } = await fresh()
  const id = await add(engine, torrent)
  await until(() => row(engine, id).error, 'the error')
  assert.equal(row(engine, id).error, TEXT.long)
})

// --- Crashes ------------------------------------------------------------------

test('r15. a crash while files are being put in place leaves no second copy', async () => {
  const torrent = makeTorrent('Halfway', { 'a.bin': randomBytes(50 * KB), 'b.bin': randomBytes(50 * KB), 'c.bin': randomBytes(50 * KB) })
  const sender = await send(torrent)
  const { engine, dir, home } = await fresh()
  // Copies everything just before the second file is made, like a crash would leave it.
  const later = await tempDir('later')
  const { open: openFile } = fs
  let made = 0
  fs.open = async (...args) => {
    if (args[1] === 'wx' && ++made === 2) {
      await fs.cp(home, path.join(later, 'home'), { recursive: true })
      await fs.cp(dir, path.join(later, 'dir'), { recursive: true })
    }
    return openFile.apply(fs, args)
  }
  const id = await add(engine, torrent)
  await until(() => made === 3, 'the files').finally(() => { fs.open = openFile })
  await engine.close()
  const state = path.join(later, 'home/state.json')
  await fs.writeFile(state, (await fs.readFile(state, 'utf8')).replaceAll(dir, path.join(later, 'dir')))
  const second = await open(path.join(later, 'home'), path.join(later, 'dir'))
  meet(second, id, sender)
  await isFinished(second, id)
  assert.deepEqual(await fs.readdir(path.join(later, 'dir')), ['Halfway'])
  assert.deepEqual((await fs.readdir(path.join(later, 'dir/Halfway'))).sort(), ['a.bin', 'b.bin', 'c.bin'])
  await assertFiles(path.join(later, 'dir/Halfway'), torrent)
})

test('r16. killed again and again, the files still come out right', async () => {
  const files = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`${i % 2}/${i}.bin`, randomBytes(200 * KB + i)]))
  const torrent = makeTorrent('Killed', files)
  const sender = await send(torrent, { uploadLimit: 1500 * KB })
  const home = await tempDir('home')
  const dir = await tempDir('downloads')
  const file = path.join(root, 'killed.torrent')
  await fs.writeFile(file, torrent.bytes)
  const child = `
    import fs from 'node:fs/promises'
    import { Engine } from ${JSON.stringify(new URL('../src/engine.js', import.meta.url).href)}
    const engine = new Engine(${JSON.stringify({ home, defaultDir: dir, client: LOCAL })})
    await engine.init()
    await engine.setSettings({ careful: false })
    if (!engine.records.length) await engine.confirm({ key: (await engine.preview(await fs.readFile(${JSON.stringify(file)}))).key })
    const [rec] = engine.records
    rec.rt.peers.add(${JSON.stringify(sender.address)})
    console.log('up')
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, Math.random() * 80))
      if (Math.random() < 0.3) await engine.pause(rec.id)
      else if (Math.random() < 0.7) await engine.resume(rec.id)
      else await engine.select(rec.id, rec.files.map((f, i) => i).filter(i => !i || Math.random() < 0.6))
    }`
  for (let i = 0; i < 5; i++) {
    const process_ = spawn(process.execPath, ['--input-type=module', '-e', child], { cwd: path.dirname(import.meta.dirname), stdio: ['ignore', 'pipe', 'inherit'] })
    await new Promise(resolve => process_.stdout.once('data', resolve))
    await sleep(Math.random() * 400)
    const gone = new Promise(resolve => process_.once('exit', resolve))
    process_.kill('SIGKILL')
    await gone
  }
  const engine = await open(home, dir)
  const { id } = torrent
  await engine.resume(id)
  await engine.select(id, Object.keys(files).map((_, i) => i))
  meet(engine, id, sender)
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Killed'), torrent)
  assert.deepEqual(await fs.readdir(dir), ['Killed'])
  assert.equal((await fs.readdir(path.join(dir, 'Killed'), { recursive: true })).length, 10, 'eight files, two folders and nothing else')
})

test('r17. random clicking always ends with the right files', async () => {
  const torrents = [1, 2, 3].map(n => makeTorrent(`Click ${n}`, { 'a.bin': randomBytes(300 * KB), 'b/c.bin': randomBytes(300 * KB), 'd.bin': randomBytes(10 * KB) }))
  const senders = await Promise.all(torrents.map(torrent => send(torrent, { uploadLimit: 1500 * KB })))
  const { engine, dir } = await fresh({ maxActive: 2 })
  const pick = list => list[Math.floor(Math.random() * list.length)]
  const steps = []
  for (let i = 0; i < 150; i++) {
    const torrent = pick(torrents)
    const { id } = torrent
    const step = pick(['add', 'pause', 'resume', 'select', 'remove', 'pauseAll', 'resumeAll', 'limit'])
    const there = engine.records.some(rec => rec.id === id && !rec.removed)
    if (step === 'add' ? there : !there && step !== 'limit') continue
    steps.push({
      add: () => add(engine, torrent).then(() => meet(engine, id, senders[torrents.indexOf(torrent)])),
      pause: () => engine.pause(id),
      resume: () => engine.resume(id),
      select: () => engine.select(id, [0, 1, 2].filter(n => n === 2 || Math.random() < 0.5)),
      remove: async () => {
        const { files } = await engine.remove(id)
        await Promise.all(files.map(file => fs.rm(file)))
      },
      pauseAll: () => engine.pauseAll(),
      resumeAll: () => engine.resumeAll(),
      limit: () => engine.setSettings({ maxActive: 1 + i % 3 })
    }[step]().catch(err => { if (!Object.values(TEXT).includes(err.message) || err.message === TEXT.other) throw err }))
    if (Math.random() < 0.6) await sleep(Math.random() * 25)
  }
  await Promise.all(steps)
  await engine.resumeAll()
  for (const [i, torrent] of torrents.entries()) {
    if (!engine.records.some(rec => rec.id === torrent.id)) await add(engine, torrent)
    await engine.select(torrent.id, [0, 1, 2])
    const rec = meet(engine, torrent.id, senders[i])
    await isFinished(engine, torrent.id)
    for (const [n, data] of Object.values(torrent.files).entries()) assert.ok(data.equals(await fs.readFile(engine._dest(rec, n))))
  }
  assert.equal(engine.logs.filter(line => !line.includes(TEXT.gone)).length, 0, engine.logs.join('\n'))
  assert.ok((await fs.readdir(dir)).length)
})

test('r17b. pausing and resuming at the same moment doesn’t leave it stuck', async () => {
  const torrent = makeTorrent('Blink', { 'a.bin': randomBytes(900 * KB), 'b.bin': randomBytes(KB) })
  const sender = await send(torrent, { uploadLimit: 900 * KB })
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  meet(engine, id, sender)
  await until(() => row(engine, id).have > 100 * KB, 'some data')
  await Promise.all([engine.pause(id), engine.resume(id)])
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Blink'), torrent)
})

test('r17c. unticking a file just as a download is being paused works', async () => {
  const torrent = makeTorrent('Tick', { 'a.bin': randomBytes(20 * KB), 'b.bin': randomBytes(900 * KB) })
  const sender = await send(torrent, { uploadLimit: 900 * KB })
  const { engine } = await fresh()
  const id = await add(engine, torrent)
  meet(engine, id, sender)
  await until(() => engine.snapshot(id).open.files[0].done, 'the first file')
  const pausing = engine.pause(id)
  while (!engine.records[0].rt.run.torrent.destroyed) await null
  await engine.select(id, [1])
  await pausing
  await engine.resume(id)
  await isFinished(engine, id)
  assert.equal(row(engine, id).size, 900 * KB)
})

test('r18. when the network part breaks, everything starts again', async () => {
  const torrent = makeTorrent('Restart', { 'a.bin': randomBytes(900 * KB), 'b.bin': randomBytes(KB) })
  const sender = await send(torrent, { uploadLimit: 900 * KB })
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  meet(engine, id, sender)
  await until(() => row(engine, id).have > 100 * KB, 'some data')
  engine.client._destroy(new Error('the port was taken away'))
  await until(() => engine.client, 'a new start', 5000)
  await isFinished(engine, id)
  await assertFiles(path.join(dir, 'Restart'), torrent)
})

// --- Hostile links and lists ----------------------------------------------------

test('r19. odd parts of a link can’t freeze or spoil it', async () => {
  const { engine } = await fresh()
  const id = 'a'.repeat(40)
  const start = performance.now()
  const { key, name } = await engine.preview(`magnet:?xt=urn:btih:${id}&dn=Fine&so=0-9999999&tr=%&store=1&__proto__=1`)
  assert.deepEqual([key, name], [id, 'Fine'])
  assert.ok(performance.now() - start < 200, `took ${performance.now() - start} ms`)
  engine.cancelPreview(key)
})

test('r20. a saved list with nonsense in it still opens', async () => {
  const torrent = makeTorrent('Nonsense', { 'a.bin': randomBytes(40 * KB), 'b.bin': randomBytes(KB) })
  const { engine, home, dir } = await fresh()
  const id = await add(engine, torrent)
  await engine.pause(id)
  await engine.close()
  const good = await fs.readFile(path.join(home, 'state.json'), 'utf8')
  for (const [key, value] of [['folder', 5], ['folder', '../x'], ['pieceCount', 2 ** 40], ['pieceLength', 0.5], ['id', [id]], ['files', {}], ['files', null], ['error', 'gone'], ['source', 7], ['bits', 'x'], ['stamp', [1]], ['dir', 'x/../..'], ['selected', 1]]) {
    const state = JSON.parse(good)
    state.records[0][key] = value
    const copy = await tempDir('copy')
    await fs.cp(home, copy, { recursive: true })
    await fs.writeFile(path.join(copy, 'state.json'), JSON.stringify(state))
    const again = await open(copy, dir)
    again.snapshot(id)
    for (const rec of [...again.records]) {
      await again.resume(rec.id)
      await settled(rec)
      again.snapshot(id)
      assert.notEqual(rec.error, 'other', `${key} = ${JSON.stringify(value)}`)
      await again.remove(rec.id)
    }
    await again.close()
  }
})

test('r21. connections are shared out when many torrents run', async () => {
  const { engine } = await fresh({ maxActive: 20 })
  for (let i = 0; i < 20; i++) await add(engine, makeTorrent(`Many ${i}`, { 'a.bin': randomBytes(KB), 'b.bin': randomBytes(KB) }))
  assert.equal(engine.client.maxConns, 50)
  await engine.setSettings({ maxActive: 4 })
  assert.equal(engine.client.maxConns, 100)
})

// --- The engine's own process -----------------------------------------------------

/** Runs engine-host.js in plain Node, with messages as Electron would send them. */
function host (extra = '') {
  const shim = `import { EventEmitter } from 'node:events'
    const port = process.parentPort = new EventEmitter()
    port.postMessage = message => process.send(message)
    process.on('message', data => port.emit('message', { data }))
    ${extra}`
  const child = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(shim)}`, new URL('../src/engine-host.js', import.meta.url).pathname], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })
  undo.push(() => child.kill('SIGKILL'))
  const heard = []
  child.on('message', message => heard.push(message))
  child.exit = new Promise(resolve => child.once('exit', resolve))
  return { child, heard }
}

test('r22. an engine that can’t start says why, without names', async () => {
  const file = path.join(root, 'Secret name')
  await fs.writeFile(file, '')
  const { child, heard } = host()
  child.send({ type: 'begin', home: path.join(file, 'x'), defaultDir: root })
  assert.equal(await child.exit, 1)
  assert.match(heard[0].line, /^The engine couldn’t start: ENOTDIR \(mkdir\)\n +at /)
  assert.doesNotMatch(heard[0].line, /Secret/)
})

test('r23. the window hears plain words, and keeps hearing after the clock is set back', async () => {
  const { child, heard } = host(`
    const { now } = Date
    let back = 0
    Date.now = () => now() - back
    process.on('message', data => {
      if (data.type === 'clock') back = 3600_000
      if (data.type === 'throw') Promise.reject(new Error('broke on "Secret name" at http://secret.example/x'))
    })`)
  child.send({ type: 'begin', home: await tempDir('home'), defaultDir: root })
  await until(() => heard.some(m => m.type === 'ready'), 'the engine to be ready')
  child.send({ n: 1, command: 'checkDir', args: [path.join(root, 'x'.repeat(5000)), 'a'] })
  child.send({ n: 2, command: 'nonsense', args: [] })
  await until(() => heard.filter(m => m.type === 'reply').length === 2, 'both answers')
  const [one, two] = heard.filter(m => m.type === 'reply').sort((a, b) => a.n - b.n)
  assert.equal(one.error.message, TEXT.long)
  assert.equal(two.error.message, TEXT.other)
  child.send({ type: 'throw' })
  const line = await until(() => heard.find(m => m.type === 'log' && m.line.startsWith('Ignored'))?.line, 'the line in the log')
  assert.equal(line.split('\n')[0], 'Ignored an error: broke on (name) at (link)')
  await sleep(1100)
  child.send({ type: 'clock' })
  await sleep(100)
  // Nothing is sent while nothing changes, so change something, twice.
  for (const maxActive of [7, 8]) {
    child.send({ n: maxActive, command: 'setSettings', args: [{ maxActive }] })
    await until(() => heard.findLast(m => m.type === 'snapshot').data.settings.maxActive === maxActive, 'a snapshot with the change', 5000)
  }
  child.kill('SIGKILL')
  await child.exit
})

test('r24. the log leaves out names, links, folders and addresses', () => {
  for (const [err, line] of [
    [fail('ENOENT'), 'ENOENT (write)'],
    [new Error('Invalid tracker URL: My holiday'), 'Invalid tracker URL'],
    [new Error('error connecting to http://tracker.example:80/announce?x'), 'error connecting to (link)'],
    [new Error('connection to 10.1.2.3:4000 lost'), 'connection to (address) lost'],
    [new Error(`Cannot add duplicate torrent ${'a'.repeat(40)}`), 'Cannot add duplicate torrent (hash)'],
    [new Error('no room for /Users/me/My holiday'), 'no room for (path)'],
    [new SyntaxError('Unexpected token, "My holiday"'), 'SyntaxError']
  ]) assert.equal(describe(err), line)
})

test('r25. a private torrent is not announced on the local network', async () => {
  const { engine } = await fresh()
  engine.client.lsd = true
  const id = await add(engine, makeTorrent('Private', { 'a.bin': randomBytes(50 * KB) }, { secret: true }))
  const { discovery } = await until(() => engine.records.find(r => r.id === id).rt.run?.torrent?.discovery && engine.records.find(r => r.id === id).rt.run.torrent, 'the search for people')
  assert.equal(discovery.lsd, null)
  assert.equal(engine.client.lsd, true, 'others still are')
})
