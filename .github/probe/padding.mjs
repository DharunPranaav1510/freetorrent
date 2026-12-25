// Only for now: where does the time go in test d10 on a slow Mac?
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { webcrypto, createHash } from 'node:crypto'
import inspector from 'node:inspector/promises'
import { Engine } from '../../src/engine.js'
import { Person, makeTorrent } from '../../test/torrents.js'

const LOCAL = { dht: false, lsd: false, natUpnp: false, natPmp: false, utp: false, tracker: { wrtc: false } }
const MB1 = 1 << 20
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'probe-'))
const now = () => performance.now()
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const time = async (name, times, work) => {
  const all = []
  for (let i = 0; i < times; i++) { const start = now(); await work(i); all.push(now() - start) }
  all.sort((a, b) => a - b)
  console.log(`  ${name}: middle ${all[times >> 1].toFixed(2)} ms, worst ${all.at(-1).toFixed(2)} ms`)
}

async function basics () {
  const mb = Buffer.alloc(MB1, 7)
  const blocks = Array.from({ length: 64 }, () => mb.subarray(0, 16384))
  await time('Buffer.alloc 1 MB', 30, () => { Buffer.alloc(MB1)[5] = 1 })
  await time('join 64 blocks', 30, () => Buffer.concat(blocks))
  await time('sha1 of 1 MB, at once', 30, () => createHash('sha1').update(mb).digest())
  await time('sha1 of 1 MB, webcrypto', 30, () => webcrypto.subtle.digest('SHA-1', mb))
  await time('sleep(1)', 30, () => sleep(1))
  await time('write a 20 KB file', 30, i => fs.writeFile(path.join(root, `w${i}`), mb.subarray(0, 20000)))
}

async function download (name, files) {
  const steps = []
  let last = now()
  const step = what => { steps.push(`${what} ${(now() - last).toFixed(0)}`); last = now() }
  const torrent = makeTorrent(name, files, { pieceLength: MB1 }); step('make')
  const home = path.join(root, `home-${name}-${Math.random()}`)
  const dir = path.join(root, `dir-${name}-${Math.random()}`)
  await fs.mkdir(home, { recursive: true }); await fs.mkdir(dir, { recursive: true })
  const engine = new Engine({ home, defaultDir: dir, client: LOCAL })
  await engine.init(); await engine.setSettings({ careful: false, ratio: -1 }); step('open')
  const { key } = await engine.preview(torrent.bytes); await engine.confirm({ key }); step('add')
  const one = await new Person(torrent).listen()
  const rec = engine.records[0]
  rec.rt.peers.add(one.address)
  if (rec.rt.run?.phase === 'running') rec.rt.run.torrent.addPeer(one.address)
  const start = now()
  const line = []
  let seen = -1
  let shots = 0
  while (!engine.snapshot().list[0].finished && now() - start < 60_000) {
    shots++
    const t = rec.rt.run?.torrent
    const done = t?.bitfield ? Array.from({ length: torrent.count }, (_, i) => +t.bitfield.get(i)).reduce((a, b) => a + b, 0) : -1
    if (done !== seen) { seen = done; line.push(`${(now() - start).toFixed(0)}:${done}/${t?.wires?.[0]?.requests.length ?? '-'}`) }
    await sleep(10)
  }
  step('download')
  console.log(`  ${name}: ${steps.join(', ')} ms; looked ${shots} times; sent ${one.sent}; ms:pieces/asked ${line.join(' ')}`)
  await engine.close(); await one.leave(); step('close')
}

const pads = Array.from({ length: 30 }, (_, i) => [
  { path: `${i}.bin`, length: 20_000 + i },
  { path: `.pad/${MB1 - 20_000 - i}`, length: MB1 - 20_000 - i, pad: true }
]).flat()
const plain = Array.from({ length: 30 }, (_, i) => ({ path: `${i}.bin`, length: MB1 }))
const small = Array.from({ length: 30 }, (_, i) => ({ path: `${i}.bin`, length: 20_000 + i }))

console.log(process.version, os.release(), os.cpus()[0].model, os.cpus().length, 'load', os.loadavg().map(n => n.toFixed(1)).join(' '))
await basics()
for (let i = 0; i < 2; i++) for (const [name, files] of [['pads', pads], ['plain', plain], ['small', small]]) await download(name, files)

const session = new inspector.Session()
session.connect()
await session.post('Profiler.enable')
await session.post('Profiler.start')
await download('pads', pads)
const { profile } = await session.post('Profiler.stop')
const self = new Map()
const spent = new Map()
profile.samples.forEach((id, i) => spent.set(id, (spent.get(id) || 0) + profile.timeDeltas[i]))
for (const node of profile.nodes) {
  const { functionName, url, lineNumber } = node.callFrame
  const name = `${functionName || '?'} ${url.split('/').slice(-2).join('/')}:${lineNumber + 1}`
  self.set(name, (self.get(name) || 0) + (spent.get(node.id) || 0))
}
console.log('  busiest:', [...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([name, us]) => `\n    ${(us / 1000).toFixed(0)} ms ${name}`).join(''))
await fs.rm(root, { recursive: true, force: true })
process.exit()
