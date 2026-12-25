// Downloads of every size and shape, from people, web servers and links that
// aren't quite as they should be. Every finished file is compared byte for
// byte. Everything stays on this computer.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { Server as Tracker } from 'bittorrent-tracker'
import { Engine } from '../src/engine.js'
import { Person, bencode, difference, makeTorrent } from './torrents.js'

const LOCAL = { dht: false, lsd: false, natUpnp: false, natPmp: false, utp: false, tracker: { wrtc: false } }
const MB = 1e6

let root
const engines = []
const people = []
const servers = []

before(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-dl-')) })
after(async () => {
  await Promise.all(engines.map(engine => engine.close()))
  await Promise.all(people.map(person => person.leave()))
  for (const server of servers) server.closeAllConnections?.()
  await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))))
  await fs.rm(root, { recursive: true, force: true })
})

// --- Helpers ----------------------------------------------------------------

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const tempDir = name => fs.mkdtemp(path.join(root, `${name}-`))
const row = (engine, id) => engine.snapshot().list.find(r => r.id === id)

async function until (check, what, ms = 20_000) {
  const end = performance.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (performance.now() > end) assert.fail(`Waited too long for: ${what}`)
    await sleep(10)
  }
}

async function open (home, dir, settings) {
  const engine = new Engine({ home, defaultDir: dir, client: LOCAL })
  engine.logs = []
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

async function person (torrent, how) {
  const one = await new Person(torrent, how).listen()
  people.push(one)
  return one
}

async function add (engine, torrent, options = {}) {
  const { key } = await engine.preview(torrent.bytes)
  await engine.confirm({ key, ...options })
  return key
}

/** Tells the engine where people are, for this run and the next ones. */
function meet (engine, id, ...some) {
  const rec = engine.records.find(r => r.id === id)
  for (const { address } of some) {
    rec.rt.peers.add(address)
    if (rec.rt.run?.phase === 'running') rec.rt.run.torrent.addPeer(address)
  }
  return rec
}

const isFinished = (engine, id, ms) => until(() => {
  const { finished, error } = row(engine, id)
  assert.equal(error, null)
  return finished
}, 'the download to finish', ms)

async function assertFiles (engine, torrent) {
  const rec = engine.records.find(r => r.id === torrent.id)
  for (const [i, file] of torrent.files.entries()) {
    if (file.pad || !rec.selected[i]) continue
    assert.equal(await difference(engine._dest(rec, i), torrent, file), null, `${rec.files[i].path} is exactly right`)
  }
}

/** Makes every disk take this many bytes a second, until `undo` is called. */
function slowDisk (speed) {
  const { open } = fs
  const disk = { written: 0, undo: () => { fs.open = open } }
  let free = 0
  fs.open = async (...args) => {
    const handle = await open.apply(fs, args)
    const write = handle.write.bind(handle)
    handle.write = async (data, offset, length, at) => {
      const now = performance.now()
      free = Math.max(now, free) + length / speed * 1000
      await sleep(free - now)
      disk.written += length
      return write(data, offset, length, at)
    }
    return handle
  }
  return disk
}

// --- Sizes --------------------------------------------------------------------

test('d1. any size in pieces of any size arrives exactly', async () => {
  const { engine } = await fresh({ maxActive: 20 })
  const sizes = [[1, 16384], [16383, 16384], [16384, 16384], [16385, 16384], [100_000, 1000], [100_001, 40_000], [1_000_000, 999_999], [3, 1 << 28], [20_000_000, 1 << 24], [5_000_000, 3_000_017]]
  await Promise.all(sizes.map(async ([length, pieceLength], i) => {
    const half = length >> 1
    const files = i % 2 ? [{ path: 'x', length }] : [{ path: 'first', length: half }, { path: 'empty', length: 0 }, { path: 'last', length: length - half }, { path: 'empty too', length: 0 }]
    const torrent = makeTorrent(`Size ${i}`, files, { pieceLength, single: i % 2 === 1 })
    const id = await add(engine, torrent)
    meet(engine, id, await person(torrent))
    await isFinished(engine, id)
    await assertFiles(engine, torrent)
  }))
})

test('d2. thousands of files are all there, and trusted after opening again', async () => {
  const files = Array.from({ length: 3000 }, (_, i) => ({ path: `${i % 40}/${i}.txt`, length: i % 7 ? (i * 37) % 3000 : 0 }))
  const torrent = makeTorrent('Thousands', files, { pieceLength: 65536 })
  const { engine, home, dir } = await fresh({ ratio: -1 })
  const id = await add(engine, torrent)
  meet(engine, id, await person(torrent))
  await isFinished(engine, id)
  await assertFiles(engine, torrent)
  await engine.close()
  const again = await open(home, dir, { ratio: -1 })
  assert.ok(await again._trustedBits(again.records[0]), 'nothing needs to be checked')
})

test('d17. a half-finished download that was removed and put back needs no check', async () => {
  const torrent = makeTorrent('Back', [{ path: 'a.bin', length: 4 * MB }, { path: 'not begun.bin', length: 4 * MB }], { pieceLength: 65536 })
  const { engine, dir } = await fresh()
  const id = await add(engine, torrent)
  const sender = await person(torrent, { rate: 2 * MB })
  const rec = meet(engine, id, sender)
  await until(() => row(engine, id).have > MB, 'the first part')
  await engine.remove(id, true)
  assert.deepEqual(await fs.readdir(path.join(dir, 'Back')), ['a.bin'], 'the empty file is gone')
  assert.ok(await engine._trustedBits(rec), 'nothing needs to be checked')
  const { have } = engine.snapshot().kept[0]
  await engine.putBack(id)
  await until(() => row(engine, id).status !== 'checking', 'it to go on')
  assert.ok(row(engine, id).have >= have, 'all of it still counts')
  sender.rate = 0
  await isFinished(engine, id)
  await assertFiles(engine, torrent)
})

// --- People -----------------------------------------------------------------------

test('d3. people whose app has no encryption are reached too', async () => {
  const torrent = makeTorrent('Plain', [{ path: 'a.bin', length: 500_000 }])
  const { engine } = await fresh()
  const id = await add(engine, torrent)
  meet(engine, id, await person(torrent, { plain: true }))
  await isFinished(engine, id)
  await assertFiles(engine, torrent)
})

test('d4. a download goes on by itself after a long time without a connection', async () => {
  const torrent = makeTorrent('Gap', [{ path: 'a.bin', length: 4 * MB }], { pieceLength: 65536 })
  const { engine } = await fresh()
  engine.looks = [0.2]
  const sender = await person(torrent, { rate: 2 * MB })
  const id = await add(engine, torrent)
  meet(engine, id, sender)
  await until(() => row(engine, id).have > MB, 'the first part')
  await sender.leave()
  await until(() => row(engine, id).status === 'looking', 'the connection to be gone')
  await sleep(1500) // WebTorrent's own second try has failed by now, and its third is far away.
  const { have } = row(engine, id)
  await sender.listen()
  await until(() => row(engine, id).have > have, 'it to go on', 2000)
  await isFinished(engine, id)
  await assertFiles(engine, torrent)
})

test('d5. on a new network, or after waking up, people are looked for at once', async () => {
  const torrent = makeTorrent('Woken', [{ path: 'a.bin', length: 500_000 }])
  const { engine } = await fresh()
  engine.looks = [600]
  const id = await add(engine, torrent)
  const sender = await person(torrent)
  await sender.leave()
  meet(engine, id, sender)
  await until(() => engine.records[0].rt.run?.torrent?._numConns === 0 && row(engine, id).status === 'looking', 'the first try to fail')
  await sleep(1500)
  await sender.listen()
  await engine.setPlace({ network: 'another', power: true })
  await isFinished(engine, id, 2000)
})

test('d6. a tracker that wasn’t there at first is asked again', async () => {
  const start = async port => {
    const tracker = new Tracker({ udp: false, ws: false, stats: false, interval: 1_800_000 })
    tracker.on('warning', () => {})
    await new Promise(resolve => tracker.listen(port, '127.0.0.1', resolve))
    return tracker
  }
  const first = await start(0)
  const { port } = first.http.address()
  await new Promise(resolve => first.close(resolve))
  const announce = `http://127.0.0.1:${port}/announce`
  const torrent = makeTorrent('Tracker', [{ path: 'a.bin', length: 500_000 }], { announce })
  const { engine } = await fresh()
  engine.looks = [0.3]
  const id = await add(engine, torrent)
  await until(() => row(engine, id).status === 'looking', 'it to look')
  await sleep(700)
  servers.push(await start(port))
  const sender = await person(torrent)
  const hash = Buffer.from(id, 'hex').reduce((text, byte) => `${text}%${byte.toString(16).padStart(2, '0')}`, '')
  await fetch(`${announce}?info_hash=${hash}&peer_id=-UT0001-123456789012&port=${sender.port}&left=0&uploaded=0&downloaded=0&compact=1`)
  await isFinished(engine, id, 3000)
})

// --- Slow disks -----------------------------------------------------------------------

test('d7. a disk slower than the internet doesn’t fill the memory', async () => {
  const torrent = makeTorrent('Slow disk', [{ path: 'a.bin', length: 120 * MB }], { pieceLength: 1 << 20 })
  const { engine } = await fresh()
  const id = await add(engine, torrent)
  const disk = slowDisk(25 * MB)
  try {
    const sender = await person(torrent, { rate: 100 * MB })
    meet(engine, id, sender)
    let most = 0
    await until(() => {
      most = Math.max(most, sender.sent - disk.written)
      return row(engine, id).finished
    }, 'the download to finish')
    // Without a limit, 90 MB of it would wait in memory.
    assert.ok(most < 75 * MB, `${Math.round(most / MB)} MB had arrived without being written`)
    await assertFiles(engine, torrent)
  } finally {
    disk.undo()
  }
})

test('d8. pausing on a slow disk is quick, shows no step back and needs no check', async () => {
  const torrent = makeTorrent('Slow pause', [{ path: 'a.bin', length: 60 * MB }], { pieceLength: 4 << 20 })
  const { engine } = await fresh()
  const id = await add(engine, torrent)
  const rec = meet(engine, id, await person(torrent, { rate: 50 * MB }))
  const disk = slowDisk(20 * MB)
  try {
    await until(() => row(engine, id).have > 30 * MB, 'some of it')
    rec.rt.measured = null
    const { have } = row(engine, id)
    const start = performance.now()
    await engine.pause(id)
    await until(() => {
      rec.rt.measured = null
      // Only pieces that hadn't arrived completely are lost.
      assert.ok(row(engine, id).have > have - 3 * torrent.pieceLength, `${have} became ${row(engine, id).have}`)
      return !rec.rt.run && !rec.rt.loop
    }, 'it to stop')
    assert.ok(performance.now() - start < 3500, `stopped after ${Math.round(performance.now() - start)} ms`)
    assert.ok(await engine._trustedBits(rec), 'nothing needs to be checked')
  } finally {
    disk.undo()
  }
  await engine.resume(id)
  await isFinished(engine, id)
  await assertFiles(engine, torrent)
})

test('d9. a file is filled from its start, because some disks can’t leave gaps', async () => {
  const torrent = makeTorrent('In order', [{ path: 'a.bin', length: 30 * MB }], { pieceLength: 16384 })
  const { engine } = await fresh()
  const id = await add(engine, torrent)
  const some = await Promise.all(Array.from({ length: 5 }, () => person(torrent, { rate: 4 * MB })))
  const rec = meet(engine, id, ...some)
  await until(() => row(engine, id).have > 2 * MB, 'the first part')
  const { size } = await fs.stat(engine._dest(rec, 0))
  assert.ok(size < 15 * MB, `the file is ${size} bytes long already`)
  await engine.close() // Or the rest of it slows down the next test.
})

// --- Padding ----------------------------------------------------------------------------

test('d10. padding between files is neither downloaded nor kept', async () => {
  const files = Array.from({ length: 30 }, (_, i) => [
    { path: `${i}.bin`, length: 20_000 + i },
    { path: `.pad/${(1 << 20) - 20_000 - i}`, length: (1 << 20) - 20_000 - i, pad: true }
  ]).flat()
  const torrent = makeTorrent('Hybrid', files, { pieceLength: 1 << 20 })
  const { engine, home, dir } = await fresh({ ratio: -1 })
  const id = await add(engine, torrent)
  const sender = await person(torrent)
  meet(engine, id, sender)
  await isFinished(engine, id)
  await assertFiles(engine, torrent)
  assert.ok(sender.sent < 3 * MB, `${sender.sent} bytes were sent for ${row(engine, id).size}`)
  assert.deepEqual(await fs.readdir(path.join(home, 'parts', id)).catch(() => []), [])
  // They can be passed on, and stay trusted.
  const { store } = engine.records[0].rt.run.torrent
  const piece = await new Promise((resolve, reject) => store.get(3, {}, (err, data) => err ? reject(err) : resolve(data)))
  assert.ok(torrent.content.read(3 << 20, 1 << 20).equals(piece))
  await engine.close()
  const again = await open(home, dir, { ratio: -1 })
  assert.ok(await again._trustedBits(again.records[0]), 'nothing needs to be checked')
})

// --- Web servers --------------------------------------------------------------------------

/** A web server with a torrent's files. `refuse` may answer a request with an error. */
async function webServer (torrent, refuse = () => 0) {
  const asked = []
  const server = http.createServer(async (req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname.slice(1))
    asked.push(name)
    const file = torrent().files.find(file => !file.pad && `${torrent().name}/${file.path}` === name)
    const status = refuse(name) || (file ? 0 : 404)
    if (status) return res.writeHead(status).end('no')
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(req.headers.range).map(Number)
    if (from >= file.length) return res.writeHead(416).end()
    res.writeHead(206, { 'content-range': `bytes ${from}-${to}/${file.length}` })
    res.end(torrent().content.read(file.offset + from, to - from + 1))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  servers.push(server)
  return { asked, url: `http://127.0.0.1:${server.address().port}/` }
}

test('d11. a web server can give files with odd names, empty ones and padding', async () => {
  let torrent
  const { url } = await webServer(() => torrent)
  torrent = makeTorrent('Web #1', [
    { path: 'a #1.bin', length: 90_000 }, { path: 'nothing', length: 0 }, { path: 'what?.bin', length: 90_000 }, { path: 'x/100%.bin', length: 90_000 },
    { path: '.pad/57680', length: 57_680, pad: true }, { path: 'é 日本 😀.bin', length: 90_000 }
  ], { pieceLength: 65536, urlList: [url] })
  const { engine } = await fresh()
  const id = await add(engine, torrent)
  await isFinished(engine, id)
  await assertFiles(engine, torrent)
})

test('d12. a web server that fails is left alone for a while, and a missing file comes from elsewhere', async () => {
  let torrent
  let gone
  const broken = await webServer(() => torrent, () => 503)
  const partly = await webServer(() => gone, name => name.endsWith('b.bin') ? 404 : 0)
  torrent = makeTorrent('Broken server', [{ path: 'a.bin', length: 3 * MB }], { pieceLength: 32768, urlList: [broken.url] })
  gone = makeTorrent('Missing file', ['a.bin', 'b.bin', 'c.bin'].map(path => ({ path, length: 30 * 32768 })), { pieceLength: 32768, urlList: [partly.url] })
  const { engine } = await fresh()
  const [first, second] = [await add(engine, torrent), await add(engine, gone)]
  await until(() => engine.snapshot(second).open.files[2].done, 'the files that are there')
  await sleep(1000)
  assert.equal(row(engine, second).finished, false)
  assert.ok(broken.asked.length < 15, `asked ${broken.asked.length} times in about a second`)
  const { length } = partly.asked.filter(name => name.endsWith('b.bin'))
  assert.ok(length < 15, `asked ${length} times for a file that isn’t there`)
  meet(engine, first, await person(torrent))
  meet(engine, second, await person(gone))
  await Promise.all([isFinished(engine, first), isFinished(engine, second)])
  await Promise.all([assertFiles(engine, torrent), assertFiles(engine, gone)])
})

// --- Names ---------------------------------------------------------------------------------

test('d16. characters this disk doesn’t know are left out of the names', async () => {
  const torrent = makeTorrent('New \u{1faea} emoji', [{ path: 'x\u{1faea}/a.bin', length: 50_000 }, { path: 'x/a.bin', length: 50_000 }, { path: 'x/old 😀.bin', length: 50_000 }])
  const { engine, dir } = await fresh()
  const { mkdir, open } = fs
  // A Mac answers like this to an emoji that came out after it.
  const refuse = work => (file, ...rest) => String(file).includes('\u{1faea}') ? Promise.reject(Object.assign(new Error('EILSEQ: illegal byte sequence'), { code: 'EILSEQ' })) : work.call(fs, file, ...rest)
  Object.assign(fs, { mkdir: refuse(mkdir), open: refuse(open) })
  try {
    const id = await add(engine, torrent)
    meet(engine, id, await person(torrent))
    await isFinished(engine, id)
    await assertFiles(engine, torrent)
    assert.deepEqual((await fs.readdir(path.join(dir, 'New  emoji/x'))).sort(), ['a 2.bin', 'a.bin', 'old 😀.bin'])
    assert.deepEqual(await fs.readdir(dir), ['New  emoji'], 'nothing else is left behind')
  } finally {
    Object.assign(fs, { mkdir, open })
  }
})

// --- Links and torrent files ------------------------------------------------------------

test('d13. links that were changed a little on their way still work', async () => {
  const { engine } = await fresh()
  const id = createHash('sha1').update('link').digest('hex')
  const tracker = 'http://127.0.0.1:1/announce'
  const tr = encodeURIComponent(tracker)
  const whole = `magnet:?xt=urn:btih:${id}&dn=A+film&tr=${tr}`
  for (const link of [
    whole, ` ${whole}\n`, `<${whole}`, `“${whole}`, whole.replaceAll('&', '&amp;'), whole.replace('&dn', '\r\n&dn'),
    `MAGNET:?XT=URN:BTIH:${id.toUpperCase()}&DN=A%20film&TR=${tr}`,
    `magnet:?xt=urn%3Abtih%3A${id}&dn=A%20film&tr=${tr}`,
    `magnet:?xt.1=urn:btih:${id}&xt.2=urn:btmh:1220${'0'.repeat(64)}&dn=A%20film&tr.1=${tr}&tr.2=${tr}`,
    `magnet:?dn=A film&tr=${tr}&xt=urn:btih:${id}&so=0-99999999&constructor=1`
  ]) {
    const { key, name } = await engine.preview(link)
    assert.deepEqual([key, name], [id, 'A film'], link)
    assert.deepEqual(engine.previews.get(key).source.announce, [tracker], link)
    engine.cancelPreview(key)
  }
  for (const link of ['magnet:?xt=urn:btih:12345', `magnet:?xt=urn:btih:${id}0`, 'magnet:?dn=Only+a+name']) {
    await assert.rejects(engine.preview(link), { code: 'incomplete' }, link)
  }
})

test('d14. a torrent whose parts aren’t in the usual order is the same one as everybody else’s', async () => {
  const usual = makeTorrent('Order', [{ path: 'a.bin', length: 300_000 }], { single: true })
  // "name" and "piece length" before "length", which a well made torrent doesn't have.
  const pieces = usual.raw.subarray(usual.raw.indexOf('6:pieces'), -1)
  const raw = Buffer.concat([Buffer.from('d'), bencode('name'), bencode('Order'), bencode('piece length'), bencode(16384), pieces, bencode('length'), bencode(300_000), Buffer.from('e')])
  const id = createHash('sha1').update(raw).digest('hex')
  const torrent = { ...usual, raw, id, bytes: Buffer.concat([Buffer.from('d4:info'), raw, Buffer.from('e')]) }
  const sender = await person(torrent)
  const { engine } = await fresh()
  assert.equal(await add(engine, torrent), id)
  meet(engine, id, sender)
  await isFinished(engine, id)
  await assertFiles(engine, torrent)

  // From a link, the same comes from people, and is still known after opening again.
  const { engine: other, home, dir } = await fresh({ ratio: -1 })
  const { key } = await other.preview(`magnet:?xt=urn:btih:${id}&x.pe=${sender.address}`)
  await other.previewReady(key)
  await other.confirm({ key })
  await isFinished(other, id)
  await other.close()
  const again = await open(home, dir)
  assert.equal((await again._meta(again.records[0], {})).parsed.infoHash, id)
})

test('d15. a link to a torrent with a very long file list works', async () => {
  const torrent = makeTorrent('Long list', [{ path: 'a.bin', length: 100_000 }], { info: { filler: Buffer.alloc(10.5 * MB, 'x') } })
  const senders = await Promise.all(Array.from({ length: 4 }, () => person(torrent)))
  const { engine } = await fresh()
  const { key } = await engine.preview(`magnet:?xt=urn:btih:${torrent.id}${senders.map(({ address }) => `&x.pe=${address}`).join('')}`)
  const { files } = await engine.previewReady(key)
  assert.deepEqual(files.map(file => file.path), ['a.bin'])
  await engine.confirm({ key })
  meet(engine, key, ...senders)
  await isFinished(engine, key)
  await assertFiles(engine, torrent)
})
