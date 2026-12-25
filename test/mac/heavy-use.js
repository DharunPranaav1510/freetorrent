// Measures what heavy use costs, on a Mac or on Linux:
//   node test/mac/heavy-use.js [folder of another version, to compare with]
// It starts 1,000 finished torrents, sets up 50 connections' keys, and sees how
// many files the engine may have open when macOS allows an app only 256.

import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = fileURLToPath(import.meta.url)
const ROOT = path.join(path.dirname(HERE), '..', '..')
const LOCAL = { dht: false, lsd: false, natUpnp: false, natPmp: false, utp: false, tracker: { wrtc: false } }
const COUNT = 1000
const PIECE = 1 << 20
const FILES = 700 // More than 4 downloads with 100 connections each need.

function bencode (value) {
  if (typeof value === 'number') return Buffer.from(`i${value}e`)
  if (typeof value === 'string' || Buffer.isBuffer(value)) return Buffer.concat([Buffer.from(`${Buffer.byteLength(value)}:`), Buffer.from(value)])
  return Buffer.concat([Buffer.from('d'), ...Object.keys(value).sort().flatMap(key => [bencode(key), bencode(value[key])]), Buffer.from('e')])
}

async function measure (root) {
  const { Engine } = await import(pathToFileURL(path.join(root, 'src', 'engine.js')))
  const crypto = await import('node:crypto')
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-heavy-'))
  const open = async () => {
    const engine = new Engine({ home, defaultDir: home, client: LOCAL })
    await engine.init()
    return engine
  }
  const running = async engine => {
    while (!engine.records.every(({ rt }) => rt.run?.phase === 'running' && !rt.loop)) await new Promise(resolve => setTimeout(resolve, 10))
  }

  const pieces = createHash('sha1').update(Buffer.alloc(PIECE)).digest()
  const first = await open()
  await first.setSettings({ careful: false, ratio: -1 })
  for (let i = 0; i < COUNT; i++) {
    const name = `${i}.bin`
    await fs.writeFile(path.join(home, name), '')
    await fs.truncate(path.join(home, name), PIECE)
    const { key } = await first.preview(bencode({ info: { name, length: PIECE, 'piece length': PIECE, pieces } }))
    await first.confirm({ key, reuse: true })
  }
  await running(first)
  await first.close()

  const from = performance.now()
  const cpu = process.cpuUsage()
  const engine = await open()
  await running(engine)
  const { user, system } = process.cpuUsage(cpu)
  const startMs = Math.round(performance.now() - from)
  const startCpuMs = Math.round((user + system) / 1000)
  await engine.close()

  const PRIME = 'ffffffffffffffffc90fdaa22168c234c4c6628b80dc1cd129024e088a67cc74020bbea63b139b22514a08798e3404ddef9519b3cd3a431b302b0a6df25f14374fe1356d6d51c245e485b576625e7ec6f44c42e9a63a36210000000000090563'
  const keys = performance.now()
  for (let i = 0; i < 50; i++) crypto.default.createDiffieHellman(PRIME, 'hex', 2).generateKeys()
  const keysMs = Math.round(performance.now() - keys)
  await fs.rm(home, { recursive: true })
  return { startMs, startCpuMs, keysMs, memoryMB: Math.round(process.memoryUsage.rss() / 1e6) }
}

/** Opens files in a process like the engine's, begun the way Finder begins apps. */
async function openFiles () {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-files-'))
  await fs.writeFile(path.join(dir, 'package.json'), '{ "main": "main.cjs" }')
  await fs.writeFile(path.join(dir, 'main.cjs'), `const { app, utilityProcess } = require('electron')
    app.whenReady().then(() => utilityProcess.fork(__dirname + '/child.cjs').on('message', text => { console.log('opened ' + text); app.quit() }))`)
  await fs.writeFile(path.join(dir, 'child.cjs'), `let n = 0
    try { while (n < ${FILES}) { require('node:fs').openSync(__filename); n++ } } catch {}
    process.parentPort.postMessage(String(n))`)
  const electron = execFileSync(process.execPath, ['-p', 'require("electron")'], { cwd: ROOT, encoding: 'utf8' }).trim()
  const { stdout, stderr } = spawnSync('/bin/sh', ['-c', `ulimit -S -n 256; exec "$0" "$@"`, electron, dir, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], { encoding: 'utf8', timeout: 60_000 })
  await fs.rm(dir, { recursive: true })
  const found = /opened (\d+)/.exec(stdout)
  if (!found) throw new Error(`Electron said nothing: ${stderr.slice(-500)}`)
  return Number(found[1])
}

if (process.argv[2] === 'one') {
  console.log(JSON.stringify(await measure(process.argv[3])))
  process.exit()
}
for (const [name, root] of [['before', process.argv[2]], ['now', ROOT]]) {
  if (root) console.log(name.padEnd(7), execFileSync(process.execPath, [HERE, 'one', path.resolve(root)], { encoding: 'utf8' }).trim())
}
const opened = await openFiles()
console.log(`The engine could open ${opened} files at once${opened < FILES ? ', which is too few' : ', which is enough'}.`)
if (opened < FILES) process.exitCode = 1
