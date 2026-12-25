// What keeps Undertow light with hundreds of torrents and connections: nothing
// is worked out, sent to the window or written to the disk without a reason.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import crypto, { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Engine, hurry } from '../src/engine.js'

const LOCAL = { dht: false, lsd: false, natUpnp: false, natPmp: false, utp: false, tracker: { wrtc: false } }

let root
const undo = []

before(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-heavy-')) })
after(async () => {
  for (const step of undo) await step()
  await fs.rm(root, { recursive: true, force: true })
})

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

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
  if (typeof value === 'string' || Buffer.isBuffer(value)) return Buffer.concat([Buffer.from(`${Buffer.byteLength(value)}:`), Buffer.from(value)])
  return Buffer.concat([Buffer.from('d'), ...Object.keys(value).sort().flatMap(key => [bencode(key), bencode(value[key])]), Buffer.from('e')])
}

/** A torrent of 40 kB that nobody has. */
const makeTorrent = name => bencode({ info: { name, length: 40_000, 'piece length': 16_384, pieces: randomBytes(60) } })

async function open (torrents) {
  const engine = new Engine({ home: await fs.mkdtemp(path.join(root, 'home-')), defaultDir: await fs.mkdtemp(path.join(root, 'downloads-')), client: LOCAL })
  undo.push(() => engine.close())
  await engine.init()
  for (let i = 0; i < torrents; i++) {
    const { key } = await engine.preview(makeTorrent(`${i}.bin`))
    await engine.confirm({ key })
  }
  await until(() => engine.records.every(({ rt }) => !rt.loop && Boolean(rt.run?.torrent?.ready) === rt.on), 'everything to settle')
  return engine
}

test('h1. the quick keys agree with the original ones, and each connection has its own', async () => {
  const PRIME = 'ffffffffffffffffc90fdaa22168c234c4c6628b80dc1cd129024e088a67cc74020bbea63b139b22514a08798e3404ddef9519b3cd3a431b302b0a6df25f14374fe1356d6d51c245e485b576625e7ec6f44c42e9a63a36210000000000090563'
  const quick = Array.from({ length: 600 }, () => crypto.createDiffieHellman(PRIME, 'hex', 2))
  // One key in 256 begins with a zero, which is left out. WebTorrent puts it back.
  const whole = key => Buffer.concat([Buffer.alloc(96 - key.length), key])
  const publics = quick.map(keys => whole(keys.generateKeys()))
  assert.equal(new Set(publics.map(key => key.toString('hex'))).size, quick.length)

  // Any other way of asking, such as with bytes, still gets Node's own.
  const node = crypto.createDiffieHellman(Buffer.from(PRIME, 'hex'), 2)
  assert.ok(node instanceof crypto.DiffieHellman)
  const nodePublic = whole(node.generateKeys())
  for (const [i, keys] of quick.entries()) {
    const next = (i + 1) % quick.length
    assert.deepEqual(keys.computeSecret(publics[next]), quick[next].computeSecret(publics[i]))
    assert.deepEqual(keys.computeSecret(nodePublic), node.computeSecret(publics[i]))
  }

  // WebTorrent must be the one that gets them. An update could change how it asks.
  const { MessageStreamEncryptor } = await import('../node_modules/bittorrent-protocol/mse.js')
  assert.ok(!(new MessageStreamEncryptor({}).dh instanceof crypto.DiffieHellman))
})

test('h2. a change for one torrent leaves all the others alone', async () => {
  const engine = await open(12)
  assert.equal(engine.records.filter(({ rt }) => rt.run).length, 4)
  const loops = []
  const { _loop } = engine
  engine._loop = function (rec) { loops.push(rec.name); return _loop.call(this, rec) }
  let changes = 0
  engine.on('change', () => changes++)
  engine._schedule()
  await sleep(100)
  assert.deepEqual(loops, [])
  assert.equal(changes, 1)

  await engine.pause(engine.records[0].id)
  await until(() => engine.records[4].rt.run?.torrent?.ready, 'the next one to start')
  assert.deepEqual([...new Set(loops)].sort(), ['0.bin', '4.bin'])
})

test('h3. the list is only written when something in it is new, and always at the end', async () => {
  const engine = await open(2)
  await engine.save()
  const inode = async () => (await fs.stat(engine.stateFile)).ino // Saving replaces the file.
  const first = await inode()
  await engine.save()
  assert.equal(await inode(), first)
  await engine.setSettings({ maxActive: 7 })
  await engine.save()
  assert.notEqual(await inode(), first)
  assert.equal(JSON.parse(await fs.readFile(engine.stateFile, 'utf8')).settings.maxActive, 7)
  await fs.rm(engine.stateFile)
  await engine.close()
  assert.ok(existsSync(engine.stateFile))
})

test('h4. the window hears nothing while nothing changes, and at once when something does', async () => {
  const shim = `import { EventEmitter } from 'node:events'
    const port = process.parentPort = new EventEmitter()
    port.postMessage = message => process.send(message)
    process.on('message', data => port.emit('message', { data }))`
  const child = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(shim)}`, new URL('../src/engine-host.js', import.meta.url).pathname], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })
  undo.push(() => child.kill('SIGKILL'))
  const snapshots = []
  const shown = new Map() // What the window showed when each answer came.
  let ready = false
  child.on('message', ({ type, data, n }) => {
    if (type === 'ready') ready = true
    if (type === 'snapshot') snapshots.push(data)
    if (type === 'reply') shown.set(n, snapshots.at(-1))
  })
  const home = await fs.mkdtemp(path.join(root, 'home-'))
  child.send({ type: 'begin', home, defaultDir: root })
  await until(() => ready && snapshots.length, 'the first snapshot')
  await sleep(300)
  const heard = snapshots.length
  await sleep(2200)
  assert.equal(snapshots.length, heard)

  child.send({ n: 1, command: 'setSettings', args: [{ maxActive: 7 }] })
  await until(() => snapshots.at(-1).settings.maxActive === 7, 'the change', 1000)
  // Right after a click on "Keep files", the list has to be right too.
  child.send({ n: 4, command: 'setSettings', args: [{ maxActive: 8 }] })
  await until(() => shown.has(4), 'the answer', 1000)
  assert.equal(shown.get(4).settings.maxActive, 8)

  // Someone who opens the window again must see how things are now.
  const known = snapshots.length
  child.send({ n: 2, command: 'seen', args: [false] })
  await until(() => snapshots.length > known, 'the last picture before it rests')
  const rested = snapshots.length
  child.send({ n: 3, command: 'seen', args: [true] })
  await until(() => snapshots.length > rested, 'a new picture for the window', 1000)
})

test('h5. files that nobody touched are not read again at a start, and changed ones are', async () => {
  const data = randomBytes(40_000)
  const pieces = Buffer.concat([0, 16_384, 32_768].map(at => createHash('sha1').update(data.subarray(at, at + 16_384)).digest()))
  const engine = await open(0)
  const file = path.join(engine.settings.dir, 'mine.bin')
  await fs.writeFile(file, data)
  const { key } = await engine.preview(bencode({ info: { name: 'mine.bin', length: data.length, 'piece length': 16_384, pieces } }))
  const { id } = await engine.confirm({ key, reuse: true })
  await engine.setSettings({ careful: false })
  const [rec] = engine.records
  const starts = async () => {
    await engine.resume(id)
    return until(() => rec.rt.run?.phase === 'running' && rec.rt.run.torrent, 'it to run')
  }
  await until(() => rec.finished && !rec.rt.loop, 'the first check')
  const read = async () => {
    await engine.pause(id)
    await until(() => !rec.rt.run && !rec.rt.loop, 'it to stop')
    let reads = 0
    const add = engine.client.add
    engine.client.add = function (...args) {
      const torrent = add.apply(this, args)
      const check = torrent._verifyPiecesUsingHash
      torrent._verifyPiecesUsingHash = function (list, ...rest) { reads += list.length; return check.call(this, list, ...rest) }
      return torrent
    }
    const torrent = await starts()
    engine.client.add = add
    return { reads, has: [0, 1, 2].map(i => torrent.bitfield.get(i)) }
  }
  assert.deepEqual(await read(), { reads: 0, has: [true, true, true] })

  await engine.pause(id)
  await until(() => !rec.rt.run && !rec.rt.loop, 'it to stop')
  await fs.writeFile(file, Buffer.concat([data.subarray(0, 20_000), randomBytes(20_000)]))
  const torrent = await starts()
  assert.deepEqual([0, 1, 2].map(i => torrent.bitfield.get(i)), [true, false, false])
})

test('h6. a new connection asks for more with each answer, and later goes by its real speed', t => {
  let now = 0
  t.mock.method(performance, 'now', () => now)
  const heard = []
  const measured = bytes => { if (bytes) heard.push(bytes); return 100 }
  const wire = { downloaded: 0, downloadSpeed: measured }
  hurry(wire)
  assert.equal(wire.downloadSpeed(), 100)
  wire.downloaded = 500_000
  assert.equal(wire.downloadSpeed(16_384), 500_000)
  assert.deepEqual(heard, [16_384])
  wire.downloaded = 1e9
  assert.equal(wire.downloadSpeed(), 4_000_000)
  now = 60_000
  assert.equal(wire.downloadSpeed(), 100)
  assert.equal(wire.downloadSpeed, measured)
})
