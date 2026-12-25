// All of Undertow's torrent logic. Nothing here knows about Electron or the
// window, so the tests can run it in plain Node.
//
// Two words used throughout:
//   record  what is remembered about a torrent. Saved in state.json.
//   run     one period of a torrent being live inside WebTorrent. Pausing ends
//           the run and keeps the record.

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import './quick-keys.js'
import WebTorrent from 'webtorrent'
import parseTorrent from 'parse-torrent'
import FSChunkStore from 'fs-chunk-store'
import { DownloadLog, reviveTrace } from './download-log.js'
import { isMedia } from './player/describe.js'
import { LOOKS, alsoPlain, fillPadding, keepLooking, longLists, waitForDisk } from './repairs.js'
import { addWebSeeds } from './web-seed.js'

const CELLS = 96
const SAVE_EVERY = 30_000
const MEASURE_EVERY = 200
const HURRY_FOR = 15_000 // Milliseconds.
const HURRY_MOST = 4_000_000 // Bytes, for one connection.
const HURRY_ALL = 8_000_000 // Bytes, for all connections of a torrent together.
const PEERS_EACH = 100 // Connections for each torrent. WebTorrent's own default is 55.
const PEERS_ALL = 1000 // A Mac lets one app have only so many connections and files open.
const PEERS_KNOWN = 200 // Addresses remembered for each torrent, the best ones last.
const OPEN_FILES = 128
const BUSY_FILES = 16 // Read or written at the same moment. This also limits memory.
const STEP = 1 << 20 // Written at once, so that stopping doesn't wait long for a slow disk.
const LAST_WRITES = 2000 // Milliseconds to write what has arrived, when stopping.
const NAME_BYTES = 240
const FAT_LIMIT = 2 ** 32 // A FAT disk can’t hold a file of this size.

export const TEXT = {
  full: 'Your disk is full. Free up some space, then try again.',
  permission: 'No permission to write to that folder. Allow it in System Settings, under Privacy & Security, Files and Folders.',
  folder: 'The download folder is missing. If it’s on an external drive, connect it and try again.',
  readOnly: 'That disk is read-only.',
  notMagnet: 'That isn’t a magnet link. It should start with magnet:?',
  incomplete: 'That magnet link is incomplete. Copy the whole link and try again.',
  badFile: 'That file isn’t a valid torrent.',
  v2: 'This link is for a v2-only torrent, which this app can’t open yet.',
  duplicate: 'That torrent is already in your list.',
  gone: 'The downloaded files are missing. Try again to download them again.',
  noFiles: 'Choose at least one file.',
  expired: 'That torrent is no longer open. Add it again.',
  notInList: 'That torrent isn’t in your list any more.',
  notReady: 'That file isn’t ready yet.',
  disk: 'The disk isn’t answering. Check that it’s connected and working, then try again.',
  long: 'The file names in this torrent are too long for that folder. Remove it, then add it again in a folder with a shorter path, such as Downloads.',
  big: 'That disk can’t hold files of 4 GB or more. Remove the torrent, then add it again in a folder on another disk.',
  other: 'Something went wrong with this download. Try again.'
}

/** An error whose message is meant to be read by the person using the app. */
export class PlainError extends Error {
  constructor (code, extra = {}) {
    super(TEXT[code])
    this.code = code
    Object.assign(this, extra)
  }
}

/** Turns any error into one of the plain sentences above. */
export function plainCode (err) {
  if (err instanceof PlainError) return err.code
  switch (err?.code) {
    case 'ENOSPC': case 'EDQUOT': return 'full'
    case 'EACCES': case 'EPERM': return 'permission'
    case 'EROFS': return 'readOnly'
    case 'ENOENT': case 'ENXIO': case 'ENODEV': return 'folder'
    case 'EIO': return 'disk'
    case 'ENAMETOOLONG': return 'long'
    case 'EFBIG': return 'big'
    default: return 'other'
  }
}

/** What went wrong, for the log. Leaves out names, folders, links and addresses.
 *  `where` adds the place in the code. */
export function describe (err, where = false) {
  const lines = where ? String(err?.stack ?? '').split('\n').filter(line => /^ +at /.test(line)).slice(0, 6) : []
  return [cause(err), ...lines].join('\n')
}

function cause (err) {
  if (err instanceof PlainError) return err.message
  if (err?.syscall) return `${err.code} (${err.syscall})`
  if (err instanceof SyntaxError) return err.name // Its message quotes what it was reading.
  return String(err?.message ?? err).split('\n')[0]
    .replace(/\b[a-z][\w+.-]*:(\/\/|\?)\S*/gi, '(link)')
    .replace(/(['"“]).*['"”]/g, '(name)')
    .replace(/\/.*/g, '(path)')
    .replace(/: .*/, '') // Often what a torrent or a tracker said.
    .replace(/\b[0-9a-f]{40}\b/gi, '(hash)')
    .replace(/\b\d+\.\d+\.\d+\.\d+(:\d+)?|\[?[0-9a-f]*:[0-9a-f]*:[0-9a-f:]+\]?(:\d+)?/gi, '(address)')
}

// ---------------------------------------------------------------------------
// Settings

export function defaultSettings (defaultDir) {
  return { dir: defaultDir, downLimit: 0, upLimit: 0, maxActive: 4, ratio: 1, router: true, awake: true, careful: true, home: null, log: null }
}

/** Returns a complete, safe set of settings, whatever it is given. */
export function cleanSettings (input, defaultDir) {
  const safe = defaultSettings(defaultDir)
  const from = input && typeof input === 'object' ? input : {}
  const number = (value, fallback, min, max) => {
    if (typeof value === 'string' && value.trim() !== '') value = Number(value)
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
    return Math.min(max, Math.max(min, value))
  }
  const ratio = number(from.ratio, safe.ratio, -1, 100)
  return {
    dir: usableDir(from.dir) ? path.resolve(from.dir) : safe.dir,
    downLimit: Math.round(number(from.downLimit, safe.downLimit, 0, 10_000_000)),
    upLimit: Math.round(number(from.upLimit, safe.upLimit, 0, 10_000_000)),
    maxActive: Math.round(number(from.maxActive, safe.maxActive, 1, 20)),
    ratio: ratio < 0 ? -1 : ratio,
    router: typeof from.router === 'boolean' ? from.router : safe.router,
    awake: typeof from.awake === 'boolean' ? from.awake : safe.awake,
    // Send to other people only on the home network and plugged in.
    careful: typeof from.careful === 'boolean' ? from.careful : safe.careful,
    home: typeof from.home === 'string' && /^[\w.:-]{1,64}$/.test(from.home) ? from.home : safe.home,
    // Whether they agreed to the anonymous log. Null means they haven't been asked.
    log: typeof from.log === 'boolean' ? from.log : safe.log
  }
}

function usableDir (dir) {
  return typeof dir === 'string' && path.isAbsolute(dir) && !dir.includes('\0')
}

// ---------------------------------------------------------------------------
// File names

const sameName = name => name.normalize('NFC').toLowerCase()

/** Makes one file or folder name safe. That includes hidden characters that turn
 *  text around and can make "photo.exe" look like a picture. `refused` are more
 *  characters to leave out. Returns '' if nothing usable is left. */
export function cleanName (raw, refused = new Set()) {
  const name = [...String(raw).toWellFormed()].filter(letter => !refused.has(letter)).join('').replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim()
  if (name === '.' || name === '..') return ''
  return shorten(name)
}

function splitExt (name) {
  const ext = path.extname(name)
  return Buffer.byteLength(ext) > 32 ? [name, ''] : [name.slice(0, name.length - ext.length), ext]
}

function shorten (name) {
  if (Buffer.byteLength(name) <= NAME_BYTES) return name
  const [stem, ext] = splitExt(name)
  let room = NAME_BYTES - Buffer.byteLength(ext)
  let short = ''
  for (const letter of stem) {
    room -= Buffer.byteLength(letter)
    if (room < 0) break
    short += letter
  }
  return short.trimEnd() + ext
}

function numbered (name, n) {
  const [stem, ext] = splitExt(name)
  return `${stem} ${n}${ext}`
}

const asText = value => ArrayBuffer.isView(value) ? new TextDecoder().decode(value) : String(value ?? '')

/**
 * Works out the safe name and place of every file in a parsed torrent.
 * Paths are relative to the torrent's own folder, whose name is not included.
 */
export function layout (parsed, refused) {
  const info = parsed.info
  const name = cleanName(asText(info['name.utf-8'] || info.name), refused) || parsed.infoHash
  const folder = Array.isArray(info.files)
  const files = new Set()
  const dirs = new Set()
  const counters = new Map()

  const free = (parent, wanted, taken) => {
    let candidate = wanted
    const counterKey = parent + '/' + sameName(wanted)
    let n = counters.get(counterKey) || 1
    while (taken(parent + '/' + sameName(candidate))) candidate = numbered(wanted, ++n)
    counters.set(counterKey, n)
    return candidate
  }

  let offset = 0
  const list = (folder ? info.files : [info]).map((file, i) => {
    const rawParts = folder ? [].concat(file['path.utf-8'] || file.path || []).map(asText) : [name]
    const parts = rawParts.map(part => cleanName(part, refused)).filter(Boolean)
    const pad = folder && (asText(file.attr).includes('p') || (rawParts[0] === '.pad' && /^\d+$/.test(rawParts.at(-1))) || /^_____padding_file/.test(rawParts.at(-1) || ''))
    const entry = { path: '', length: file.length, offset, pad, own: false }
    offset += file.length
    if (pad) return entry

    const last = parts.pop() || `file ${i + 1}`
    const place = []
    let key = ''
    for (const part of parts) {
      const dir = free(key, part, k => files.has(k))
      key += '/' + sameName(dir)
      dirs.add(key)
      place.push(dir)
    }
    const file_ = free(key, last, k => files.has(k) || dirs.has(k))
    files.add(key + '/' + sameName(file_))
    entry.path = [...place, file_].join('/')
    return entry
  })
  return { name, folder, files: list }
}

/** Where the value that starts at this place in a .torrent file ends. */
function valueEnd (raw, at) {
  const kind = String.fromCharCode(raw[at])
  if (kind === 'i') return raw.indexOf('e', at) + 1
  if (kind === 'l' || kind === 'd') {
    at++
    while (raw[at] !== 101) at = valueEnd(raw, at) // 101 is an "e", the end of a list.
    return at + 1
  }
  const start = raw.indexOf(':', at) + 1
  const length = Number(raw.toString('latin1', at, start - 1))
  if (!start || !(start + length <= raw.length)) throw new Error('This ends too early')
  return start + length
}

/** Where the part that the torrent is known by starts and ends in the file. */
function infoRange (raw) {
  for (let at = 1; raw[at] !== 101;) {
    const start = valueEnd(raw, at)
    const end = valueEnd(raw, start)
    if (raw.toString('latin1', at, start) === '4:info') return [start, end]
    at = end
  }
}

async function readTorrent (bytes) {
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let parsed
  try {
    parsed = await parseTorrent(bytes)
    // The parser puts this part in order first. If it wasn't, the hash comes out
    // different from everyone else's, and nobody would ever be found.
    parsed.infoBuffer = raw.subarray(...infoRange(raw))
    parsed.infoHashBuffer = createHash('sha1').update(parsed.infoBuffer).digest()
    parsed.infoHash = parsed.infoHashBuffer.toString('hex')
  } catch {
    const v2 = raw.includes('12:meta versioni2e') && !raw.includes('6:pieces')
    throw new PlainError(v2 ? 'v2' : 'badFile')
  }
  const size = n => Number.isSafeInteger(n) && n >= 0
  const good = parsed.info && /^[0-9a-f]{40}$/.test(parsed.infoHash) &&
    Number.isSafeInteger(parsed.pieceLength) && parsed.pieceLength > 0 &&
    parsed.files.every(f => size(f.length)) && size(parsed.length) && parsed.length > 0 &&
    parsed.pieces.length === Math.ceil(parsed.length / parsed.pieceLength)
  if (!good) throw new PlainError('badFile')
  const plan = layout(parsed)
  if (plan.files.every(f => f.pad)) throw new PlainError('badFile')
  return { parsed, plan }
}

/** Reads a magnet link or a bare hash, also when a web page, a mail or another app
 *  has changed it a little on its way. Keeps only the parts we use. */
async function readLink (input) {
  const text = input.trim().replace(/^[<("'“‘]+(?=magnet:)/i, '').replace(/\s*[\r\n]\s*/g, '').replace(/&amp;/gi, '&')
  const bare = /^([0-9a-f]{40}|[a-z2-7]{32})$/i.test(text)
  if (!bare && !/^magnet:\?/i.test(text)) throw new PlainError('notMagnet')
  const found = { xt: [], dn: [], tr: [], ws: [], as: [], 'x.pe': [] }
  for (const part of bare ? [`xt=urn:btih:${text}`] : text.slice('magnet:?'.length).split('&')) {
    const [, key = '', value] = /^([^=]*)=(.*)$/.exec(part) ?? []
    const kind = decode(key).toLowerCase().replace(/\.\d+$/, '') // Some apps number them: tr.1, tr.2.
    if (Object.hasOwn(found, kind)) found[kind].push(value)
  }
  const kinds = found.xt.map(decode)
  const hash = kinds.map(xt => /^urn:btih:([0-9a-f]{40}|[a-z2-7]{32})(?![0-9a-z])/i.exec(xt)?.[1]).find(Boolean)
  if (!hash) throw new PlainError(kinds.some(xt => /^urn:btmh:/i.test(xt)) && !kinds.some(xt => /^urn:btih:/i.test(xt)) ? 'v2' : 'incomplete')
  return cleanSource({
    infoHash: (await parseTorrent(hash)).infoHash,
    name: decode((found.dn[0] ?? '').replace(/\+/g, ' ')),
    announce: [...new Set(found.tr.map(decode))],
    urlList: [...new Set([...found.ws, ...found.as].map(decode))],
    peerAddresses: found['x.pe'].map(decode)
  })
}

function decode (text) {
  try {
    return decodeURIComponent(text)
  } catch {
    return text // A stray %.
  }
}

function cleanSource (from) {
  const strings = list => Array.isArray(list) ? list.filter(s => typeof s === 'string') : []
  const name = Array.isArray(from.name) ? from.name[0] : from.name
  return {
    infoHash: from.infoHash,
    name: typeof name === 'string' ? name : '',
    announce: strings(from.announce),
    urlList: strings(from.urlList),
    peerAddresses: strings(from.peerAddresses)
  }
}

// ---------------------------------------------------------------------------
// Files on disk

const statOrNull = file => fs.lstat(file).catch(err => {
  if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null
  throw err
})

/** False if `dir` is on an external disk that isn't connected. A leftover
 *  folder in /Volumes is on the same disk as /Volumes itself, so it fails too. */
export async function diskConnected (dir, root = '/Volumes') {
  const rel = path.relative(root, dir)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return true
  const disk = await statOrNull(path.join(root, rel.split(path.sep)[0]))
  if (!disk) return false
  if (disk.isSymbolicLink()) return true
  return disk.dev !== (await fs.stat(root)).dev
}

async function requireDir (dir) {
  if (!await diskConnected(dir)) throw new PlainError('folder')
  const stat = await fs.stat(dir).catch(err => {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null
    throw err
  })
  if (!stat?.isDirectory()) throw new PlainError('folder')
}

/** Which characters of these names the disk doesn't know, such as an emoji that
 *  is newer than the Mac. Only ones that aren't in ordinary words are tried. */
async function refusedLetters (dir, names) {
  const odd = new Set(names.join('').match(/[^\p{ASCII}\p{L}\p{M}\p{N}\p{P}]/gu))
  const refused = new Set()
  if (!odd.size) return refused
  const trial = await fs.mkdtemp(path.join(dir, '.undertow-')).catch(() => null)
  if (!trial) return refused // Whatever is wrong here will come up again.
  for (const letter of odd) {
    await fs.mkdir(path.join(trial, `x${letter}`)).catch(err => { if (err.code === 'EILSEQ') refused.add(letter) })
  }
  await fs.rm(trial, { recursive: true, force: true }).catch(() => {})
  return refused
}

/** Whether a folder is on a FAT disk, as many USB sticks are. */
async function onFat (dir) {
  if (process.platform !== 'darwin') return false
  const { stdout } = await promisify(execFile)('/sbin/mount', ['-t', 'msdos']).catch(() => ({ stdout: '' }))
  return [...stdout.matchAll(/ on (.+) \(msdos/g)].some(([, disk]) => dir === disk || dir.startsWith(`${disk}/`))
}

async function move (from, to) {
  await fs.mkdir(path.dirname(to), { recursive: true })
  try {
    await fs.rename(from, to)
  } catch (err) {
    if (err.code !== 'EXDEV') throw err
    const { atime, mtime } = await fs.stat(from)
    try {
      await fs.copyFile(from, to)
      await fs.utimes(to, atime, mtime)
    } catch (copyErr) {
      await fs.rm(to, { force: true })
      throw copyErr
    }
    await fs.rm(from)
  }
}

/** Removes each folder only if nothing but .DS_Store is left in it. */
export async function removeEmptyDirs (dirs) {
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
    try {
      const names = await fs.readdir(dir)
      if (names.some(name => name !== '.DS_Store')) continue
      if (names.length) await fs.rm(path.join(dir, '.DS_Store'), { force: true })
      await fs.rmdir(dir)
    } catch {} // Already gone, or in use: leave it alone.
  }
}

/** Opens files when they are needed, and closes those not used for longest.
 *  Shared by all torrents, because one torrent can have more files than an app
 *  may have open. A door is one way into one file: `open` opens it. */
class OpenFiles {
  constructor () {
    this.handles = new Map() // Door to { handle, users }, longest unused first.
    this.busy = 0
    this.queue = []
  }

  async use (door, work, stopped) {
    if (this.busy < BUSY_FILES) this.busy++
    else await new Promise(resolve => this.queue.push(resolve))
    if (stopped()) {
      this._next()
      throw new Error('Storage is closed')
    }
    const entry = this.handles.get(door) || { handle: door.open(), users: 0 }
    this.handles.delete(door)
    this.handles.set(door, entry)
    entry.users++
    try {
      return await work(await entry.handle)
    } catch (err) {
      // It may have been on a disk that is gone, so open it again next time.
      if (this.handles.get(door) === entry) this.handles.delete(door)
      entry.dropped = true
      throw err
    } finally {
      entry.users--
      if (entry.dropped) await this._shut(entry)
      for (const [old, other] of this.handles) {
        if (this.handles.size <= OPEN_FILES) break
        if (!other.users) await this.close(old)
      }
      this._next()
    }
  }

  _next () {
    const next = this.queue.shift()
    if (next) next()
    else this.busy--
  }

  async close (door) {
    const entry = this.handles.get(door)
    this.handles.delete(door)
    if (entry) await this._shut(entry)
  }

  async _shut (entry) {
    if (!entry.users) await entry.handle.then(handle => handle.close()).catch(() => {})
  }
}

const openFiles = new OpenFiles()

/** fs-chunk-store changes some file names, and can merge two files into one.
 *  This gives every file the exact path the engine chose. */
export class PathStore extends FSChunkStore {
  constructor (chunkLength, { paths, files, pads = [], there = [], guard = async () => {}, onClosed, ...opts }) {
    super(chunkLength, {
      ...opts,
      path: undefined,
      files: files.map((f, i) => ({ path: `file-${i}`, length: f.length, offset: f.offset }))
    })
    this.onClosed = onClosed
    this.late = false
    this.working = new Set()
    this.doors = []
    this.files.forEach((file, i) => {
      file.path = paths[i]
      const reader = { open: () => fs.open(file.path, 'r') }
      const writer = {
        open: async () => {
          try {
            const handle = await fs.open(file.path, 'r+')
            there[i] = true
            return handle
          } catch (err) {
            if (err.code !== 'ENOENT') throw err
          }
          // Making a file also makes its folders, so be sure the disk is there.
          await guard()
          if (there[i]) throw new PlainError('gone')
          await fs.mkdir(path.dirname(file.path), { recursive: true })
          const handle = await fs.open(file.path, fs.constants.O_RDWR | fs.constants.O_CREAT)
          there[i] = true
          return handle
        }
      }
      if (pads[i]) { // Always zeros, so there is nothing to keep.
        file.open = cb => cb(null, {
          read: (at, size, cb) => queueMicrotask(() => cb(null, Buffer.alloc(size))),
          write: (at, data, cb) => queueMicrotask(cb)
        })
        return
      }
      this.doors.push(reader, writer)
      const stopped = () => this.late
      const run = (door, work, cb) => {
        const job = openFiles.use(door, work, stopped)
        this.working.add(job)
        job.then(value => cb(null, value), cb).finally(() => this.working.delete(job))
      }
      const ways = {
        read: (at, size, cb) => run(reader, handle => readAll(handle, at, size), cb),
        // A disk that was pulled out gives all kinds of errors. The guard's is clear.
        write: (at, data, cb) => run(writer, handle => writeAll(handle, at, data, stopped), err => {
          if (err) guard().then(() => cb(err), cb)
          else cb(null)
        })
      }
      file.open = cb => cb(null, ways)
    })
    // An empty file has no bytes to read or write, and may not exist yet.
    this.chunkMap = this.chunkMap.map(targets => targets.filter(t => t.to > t.from))
  }

  close (cb = () => {}) {
    if (this.closed) return queueMicrotask(() => cb(new Error('Storage is closed')))
    this.closed = true
    // What still waits for a slow disk by then is given up. It doesn't count as here yet.
    const timer = setTimeout(() => { this.late = true }, LAST_WRITES)
    Promise.allSettled(this.working).then(async () => {
      clearTimeout(timer)
      for (const door of this.doors) await openFiles.close(door)
      this.onClosed?.()
      cb(null)
    })
  }
}

async function readAll (handle, at, size) {
  const data = Buffer.allocUnsafe(size)
  let done = 0
  while (done < size) {
    const { bytesRead } = await handle.read(data, done, size - done, at + done)
    if (!bytesRead) throw new Error('The file is too short')
    done += bytesRead
  }
  return data
}

async function writeAll (handle, at, data, stopped) {
  let done = 0
  while (done < data.length) {
    if (done && stopped()) throw new Error('Storage is closed')
    done += (await handle.write(data, done, Math.min(STEP, data.length - done), at + done)).bytesWritten
  }
}

/** Used while only the file list is wanted. It can't write anything. */
class NoStore {
  constructor (chunkLength) { this.chunkLength = chunkLength }
  put (index, buf, cb) { queueMicrotask(() => cb(new Error('Nothing is stored yet'))) }
  get (index, opts, cb) { queueMicrotask(() => (cb || opts)(new Error('Nothing is stored yet'))) }
  close (cb) { queueMicrotask(cb) }
  destroy (cb) { queueMicrotask(cb) }
}

// ---------------------------------------------------------------------------
// Pieces

const hasBit = (bits, i) => (bits[i >> 3] & (128 >> (i & 7))) !== 0

function pieceRange (rec, file) {
  return [Math.floor(file.offset / rec.pieceLength), Math.floor((file.offset + file.length - 1) / rec.pieceLength)]
}

function fileComplete (rec, file, bits) {
  if (!file.length) return true
  if (!bits) return false
  const [first, last] = pieceRange(rec, file)
  for (let i = first; i <= last; i++) if (!hasBit(bits, i)) return false
  return true
}

function wantedPieces (rec) {
  const wanted = new Uint8Array(rec.pieceCount)
  rec.files.forEach((file, i) => {
    if (!rec.selected[i] || !file.length) return
    const [first, last] = pieceRange(rec, file)
    wanted.fill(1, first, last + 1)
  })
  return wanted
}

const wantedSize = rec => rec.files ? rec.files.reduce((sum, f, i) => sum + (rec.selected[i] ? f.length : 0), 0) : 0

/** Counts what has arrived, for the whole torrent, each file and each cell. */
function measure (rec, torrent) {
  const files = new Array(rec.files?.length || 0).fill(0)
  if (!rec.files) return { size: 0, have: 0, files, map: '0'.repeat(CELLS) }
  const live = torrent?.bitfield && torrent.pieces.length === rec.pieceCount
  const bits = live ? torrent.bitfield.buffer : rec.bits
  const part = new Float32Array(rec.pieceCount)
  for (let i = 0; i < part.length; i++) {
    if (bits && hasBit(bits, i)) part[i] = 1
    else if (live && torrent.pieces[i]?.length) part[i] = Math.min(0.999, 1 - torrent.pieces[i].missing / torrent.pieces[i].length)
  }

  let have = 0
  rec.files.forEach((file, n) => {
    if (!file.length || file.pad) return
    const [first, last] = pieceRange(rec, file)
    const end = file.offset + file.length
    let got = 0
    for (let i = first; i <= last; i++) {
      const start = i * rec.pieceLength
      got += part[i] * (Math.min(end, start + rec.pieceLength) - Math.max(file.offset, start))
    }
    files[n] = Math.floor(got)
    if (rec.selected[n]) have += files[n]
  })

  const wanted = wantedPieces(rec)
  let map = ''
  for (let cell = 0; cell < CELLS; cell++) {
    const first = Math.floor(cell * rec.pieceCount / CELLS)
    const last = Math.max(first + 1, Math.floor((cell + 1) * rec.pieceCount / CELLS))
    let count = 0
    let sum = 0
    let whole = true
    for (let i = first; i < last; i++) {
      if (!wanted[i]) continue
      count++
      sum += part[i]
      if (part[i] < 1) whole = false
    }
    map += !count ? 'x' : whole ? '9' : sum === 0 ? '0' : Math.min(8, Math.max(1, Math.floor(sum / count * 9)))
  }
  const plays = rec.files.some((file, i) => rec.selected[i] && !file.pad && isMedia(file.path))
  return { size: wantedSize(rec), have, files, map, plays }
}

// ---------------------------------------------------------------------------

/** WebTorrent asks for as much at once as someone sent per second lately. That is
 *  an average over 5 seconds, so with people who answer slowly it takes long to
 *  get going. In the first seconds, whatever arrived counts in full: each answer
 *  then asks for twice as much as the last, and a slow person still gets little.
 *  The connections share a limit. If many each asked for a lot, everything would
 *  soon be asked for, and WebTorrent would search all pieces again and again for
 *  something left. */
export function hurry (wire, wires) {
  const speed = wire.downloadSpeed
  const until = performance.now() + HURRY_FOR
  wire.downloadSpeed = bytes => {
    const real = speed(bytes)
    if (performance.now() < until) return Math.max(real, Math.min(wire.downloaded, HURRY_MOST, HURRY_ALL / wires.length))
    wire.downloadSpeed = speed
    return real
  }
}

export class Engine extends EventEmitter {
  constructor ({ home, defaultDir, client = {}, about }) {
    super()
    this.home = home
    this.defaultDir = defaultDir
    this.clientOptions = client
    this.settings = defaultSettings(defaultDir)
    this.wasHeld = true
    this.place = { network: null, power: false } // Until main.js says otherwise, send nothing.
    this.records = [] // Oldest first.
    this.previews = new Map()
    this.stateFile = path.join(home, 'state.json')
    this.downloadLog = new DownloadLog(path.join(home, 'download-log.csv'), about)
    this.client = null
    this.closing = false
    this.saving = null
    this.saveAgain = null
    this.saved = '' // A checksum of what state.json holds.
    this.nextSave = 0 // Not before this, so that saving takes a tenth of the time at most.
    this.placing = Promise.resolve()
    this.looks = LOOKS
    this.lookers = new Set() // One for each live torrent. They look for people at once.
  }

  // --- Opening and closing -------------------------------------------------

  async init () {
    await fs.mkdir(path.join(this.home, 'torrents'), { recursive: true })
    await fs.mkdir(path.join(this.home, 'parts'), { recursive: true })
    await this._load()
    this.downloadLog.allow(this.settings.log === true)
    this.logTimer = setInterval(() => this._note(), 1000)
    this.logTimer.unref()
    this._connect()
    this.saveTimer = setInterval(() => { this.save(); this.downloadLog.flush() }, SAVE_EVERY)
    this.saveTimer.unref()
    await Promise.all(this.records.map(rec => rec.kept ? null : this._checkGone(rec)))
    await this.checkKept()
    this._schedule()
    return this
  }

  /** Stops everything cleanly, so the next start doesn't need a full check. */
  async close () {
    if (this.closing) return
    this.closing = true
    clearInterval(this.saveTimer)
    clearInterval(this.logTimer)
    await this.downloadLog.flush()
    clearTimeout(this.reconnectTimer)
    this.cancelPreview()
    await Promise.all(this.records.map(rec => this._reconcile(rec)))
    this.saved = '' // The last save is always written, whatever happened to the file.
    await this.save()
    const client = this.client
    this.client = null
    if (!client || client.destroyed) return
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 2000)
      client.destroy(() => { clearTimeout(timer); resolve() })
    })
  }

  _connect () {
    const limit = kb => kb ? kb * 1000 : -1
    const client = new WebTorrent({
      tracker: { wrtc: false },
      utp: false,
      maxConns: PEERS_EACH,
      natUpnp: this.settings.router,
      natPmp: this.settings.router,
      downloadLimit: limit(this.settings.downLimit),
      uploadLimit: limit(this.settings.upLimit),
      ...this.clientOptions
    })
    // Its notes for developers fail if a torrent is stopped just as its check ends.
    client.on('add', torrent => { torrent._debug = () => {} })
    client.on('error', err => {
      this._log(`Network problem: ${describe(err)}`)
      if (this.client !== client || !client.destroyed || this.closing) return
      // The whole client has stopped. Stop every run, then begin again.
      this.client = null
      this._schedule()
      this.reconnectTimer = setTimeout(() => {
        this._connect()
        this._schedule()
      }, 3000)
    })
    this.client = client
  }

  // --- Saving --------------------------------------------------------------

  async _load () {
    let raw
    try {
      raw = await fs.readFile(this.stateFile, 'utf8')
    } catch (err) {
      if (err.code === 'ENOENT') return
      this._log(`Couldn’t read the saved list: ${describe(err)}`)
    }
    const aside = `${this.stateFile}.unreadable-${Date.now()}`
    // Saving replaces the file, so a second name for it is as good as a copy, and
    // needs no room on a full disk.
    const keepCopy = () => fs.link(this.stateFile, aside).catch(() => fs.copyFile(this.stateFile, aside))
      .catch(err => this._log(`Couldn’t keep a copy of the list: ${describe(err)}`))
    try {
      const state = JSON.parse(raw)
      if (!state || !Array.isArray(state.records)) throw new Error('not a list')
      this.settings = cleanSettings(state.settings, this.defaultDir)
      const seen = new Set()
      for (const saved of state.records) {
        const rec = reviveRecord(saved, this.settings.dir)
        if (rec && !seen.has(rec.id)) this.records.push(rec)
        if (rec) seen.add(rec.id)
      }
      if (this.records.length !== state.records.length) {
        this._log('Some of the saved list was damaged. A copy was kept.')
        await keepCopy()
      } else if (state.version > 1) {
        this._log('The saved list is from a newer version. A copy was kept.')
        await keepCopy()
      }
    } catch (err) {
      this._log(`The saved list was damaged, so it was set aside: ${describe(err)}`)
      this.records = []
      await fs.rename(this.stateFile, aside)
    }
  }

  /** Saves run one at a time. A save asked for during another one runs after it. */
  save () {
    if (this.saving) {
      this.saveAgain ??= this.saving.then(() => {
        this.saveAgain = null
        return this.save()
      })
      return this.saveAgain
    }
    this.saving = this._write().catch(err => this._log(`Couldn’t save the list: ${describe(err)}`)).finally(() => { this.saving = null })
    return this.saving
  }

  async _write () {
    // With a thousand torrents starting or stopping, one save has to do for many.
    const early = this.nextSave - performance.now()
    if (early > 0) await new Promise(resolve => setTimeout(resolve, early))
    const begun = performance.now()
    const records = this.records.map(rec => {
      const torrent = rec.rt.run?.torrent
      if (torrent?.ready && torrent.bitfield) rec.bits = Buffer.from(torrent.bitfield.buffer)
      const { rt, bits, ...saved } = rec
      return { ...saved, bits: bits ? Buffer.from(bits).toString('base64') : null }
    })
    const data = JSON.stringify({ version: 1, settings: this.settings, records })
    // Usually nothing is new since half a minute ago, and writing wakes the disk.
    const sum = createHash('sha1').update(data).digest('hex')
    const now = performance.now()
    this.nextSave = now + Math.min(500, 10 * (now - begun))
    if (sum === this.saved) return
    await writeWhole(this.stateFile, data)
    this.saved = sum
  }

  _changed () {
    this.emit('change')
    return this.save()
  }

  _log (message) {
    this.emit('log', message)
  }

  /** The log says which torrent by its place in the list, never by name. */
  _logFor (rec, err) {
    this._log(`Download ${this.records.indexOf(rec) + 1}: ${describe(err, plainCode(err) === 'other')}`)
  }

  // --- Adding --------------------------------------------------------------

  _torrentFile (id) { return path.join(this.home, 'torrents', `${id}.torrent`) }
  _partsDir (id) { return path.join(this.home, 'parts', id) }
  _find (id) { return this.records.find(rec => rec.id === id) }

  _get (id) {
    const rec = this._getAny(id)
    if (rec.kept) throw new PlainError('notInList')
    return rec
  }

  /** The same, but also one that was removed while its files stayed. */
  _getAny (id) {
    const rec = this._find(id)
    if (!rec) throw new PlainError('notInList')
    return rec
  }

  _refuseDuplicate (id) {
    if (this._find(id)) throw new PlainError('duplicate', { id })
  }

  /** Looks at a link or a .torrent file. Writes nothing. For a link, `files`
   *  is null at first; previewReady() answers when the list has arrived. */
  async preview (input) {
    let source
    let bytes = null
    let meta = null
    if (typeof input === 'string') {
      source = await readLink(input)
    } else if (ArrayBuffer.isView(input) && input.byteLength) {
      bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      meta = await readTorrent(bytes)
      source = cleanSource(meta.parsed)
    } else {
      throw new PlainError('badFile')
    }
    const key = source.infoHash
    if (this._find(key)?.kept) await this.checkKept() // Forgets it if its files are gone.
    this._refuseDuplicate(key)

    let preview = this.previews.get(key)
    if (!preview || (meta && !preview.meta) || preview.failed) {
      preview?.stop.abort()
      preview = { key, source, bytes, meta, fromLink: !meta, peers: new Set(), stop: new AbortController() }
      preview.ready = meta ? Promise.resolve() : this._fetchPreview(preview)
      preview.ready.catch(() => { preview.failed = true })
      this.previews.set(key, preview)
    }
    return this._previewInfo(preview)
  }

  async _fetchPreview (preview) {
    const bytes = await this._fetchList(preview.source, preview.stop.signal, preview.peers)
      .catch(err => { throw err instanceof PlainError ? err : new PlainError('other') })
    preview.meta = await readTorrent(bytes)
    preview.bytes = bytes
  }

  _previewInfo ({ key, source, meta }) {
    if (!meta) return { key, name: cleanName(source.name) || key, files: null }
    const files = meta.plan.files.flatMap((f, index) => f.pad ? [] : [{ index, path: f.path, size: f.length }])
    return { key, name: meta.plan.name, files }
  }

  async previewReady (key) {
    const preview = this.previews.get(key)
    if (!preview) throw new PlainError('expired')
    await preview.ready
    return this._previewInfo(preview)
  }

  cancelPreview (key) {
    for (const preview of key ? [this.previews.get(key)] : [...this.previews.values()]) {
      if (!preview) continue
      this.previews.delete(preview.key)
      preview.stop.abort()
    }
  }

  /** The magnet link for a torrent in the list, to pass on to someone. */
  async link (id) {
    const { source, name } = this._getAny(id)
    return [`magnet:?xt=urn:btih:${id}`, `dn=${encodeURIComponent(name)}`, ...source.announce.map(url => `tr=${encodeURIComponent(url)}`)].join('&')
  }

  /** Lets a torrent reach more people, and look for them for as long as it needs any. */
  _reach (torrent, people, needed) {
    alsoPlain(torrent)
    const look = keepLooking(torrent, { people, needed, looks: this.looks })
    this.lookers.add(look)
    torrent.once('close', () => this.lookers.delete(look))
  }

  /** Asks peers for the file list, using a temporary torrent that stores nothing. */
  _fetchList (source, signal, peers) {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new PlainError('expired'))
      if (!this.client) return reject(new Error('not connected'))
      const known = [...new Set([...source.peerAddresses, ...peers])]
      const torrent = this.client.add({ ...source, peerAddresses: known }, { store: NoStore, deselect: true })
      this._reach(torrent, peers)
      longLists(torrent)
      let raw = null // As they sent it, because WebTorrent puts it in order.
      torrent.on('wire', ({ ut_metadata: list }) => list.prependListener('metadata', () => { raw ??= list.metadata }))
      const stop = () => {
        signal.removeEventListener('abort', onAbort)
        torrent.destroy({ destroyStore: false })
      }
      const onAbort = () => {
        reject(new PlainError('expired'))
        stop()
      }
      signal.addEventListener('abort', onAbort)
      torrent.on('peer', peer => { if (isAddress(peer)) peers.add(peer) })
      torrent.on('warning', () => {})
      torrent.on('close', () => reject(new Error('disconnected')))
      torrent.on('error', err => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      })
      torrent.on('metadata', () => {
        const file = Buffer.from(torrent.torrentFile)
        const [start, end] = infoRange(file)
        resolve(raw ? Buffer.concat([file.subarray(0, start), raw, file.subarray(end)]) : file)
        stop()
      })
    })
  }

  /** Free space in a folder, and whether this torrent's name is taken there. */
  async checkDir (dir, key) {
    if (!usableDir(dir)) throw new PlainError('folder')
    await requireDir(dir).catch(err => { throw new PlainError(plainCode(err)) })
    const space = await fs.statfs(dir)
    const plan = this.previews.get(key)?.meta?.plan
    let exists = false
    if (plan) {
      const stat = await statOrNull(path.join(dir, plan.name)).catch(() => null)
      exists = canReuse(stat, plan.folder) && !this._reserved(dir, plan.name)
    }
    return { free: space.bavail * space.bsize, exists }
  }

  /** Adds a previewed torrent to the list. `selected` is a list of file
   *  numbers, or null for every file. */
  async confirm ({ key, dir, selected = null, reuse = false }) {
    const preview = this.previews.get(key)
    if (!preview) throw new PlainError('expired')
    this._refuseDuplicate(key)
    if (dir != null && !usableDir(dir)) throw new PlainError('folder')
    const chosen = preview.meta ? chosenFiles(preview.meta.plan.files, selected) : null

    this.previews.delete(key)
    const rec = newRecord(preview.source, path.resolve(dir || this.settings.dir), Boolean(reuse))
    try {
      if (preview.meta) {
        await writeWhole(this._torrentFile(key), preview.bytes)
        adoptPlan(rec, preview.meta)
        rec.selected = chosen
        await this._place(rec, preview.meta)
      }
      this._refuseDuplicate(key)
    } catch (err) {
      if (!this._find(key)) this.previews.set(key, preview)
      throw new PlainError(plainCode(err), { id: err.id })
    }
    rec.rt.peers = preview.peers
    preview.stop.abort()
    this.records.push(rec)
    rec.trace = this.downloadLog.begin(preview.fromLink ? 'magnet' : 'file')
    this._schedule()
    await this._changed()
    return { id: rec.id }
  }

  // --- Choosing where files go ---------------------------------------------

  /** True if another torrent in the list already uses this name in this folder. */
  _reserved (dir, name, except) {
    return this.records.some(rec => rec !== except && rec.files && sameName(rec.dir) === sameName(dir) &&
      sameName(rec.folder || rec.files[0].path) === sameName(name))
  }

  /** Picks the torrent's folder: its own name, or "name 2", "name 3" if taken.
   *  One torrent at a time, so two can't pick the same name. */
  _place (rec, { parsed }) {
    const job = this.placing.then(async () => {
      if (rec.placed) return
      const refused = await refusedLetters(rec.dir, [rec.name, ...rec.files.map(file => file.path)])
      if (refused.size) {
        const plan = layout(parsed, refused)
        rec.name = plan.name
        rec.files.forEach((file, i) => { file.path = plan.files[i].path })
      }
      const taken = async name => {
        if (this._reserved(rec.dir, name, rec)) return true
        const stat = await statOrNull(path.join(rec.dir, name))
        return Boolean(stat) && !(rec.reuse && name === rec.name && canReuse(stat, rec.multi))
      }
      if (!await taken(rec.name)) {
        rec.folder = rec.multi ? rec.name : null
        return
      }
      let n = 2
      while (await taken(`${rec.name} ${n}`)) n++
      rec.folder = `${rec.name} ${n}`
    })
    this.placing = job.catch(() => {})
    return job
  }

  _base (rec) { return rec.folder ? path.join(rec.dir, rec.folder) : rec.dir }
  _dest (rec, i) { return path.join(this._base(rec), rec.files[i].path) }
  _where (rec, i) { return rec.files[i].own ? this._dest(rec, i) : path.join(this._partsDir(rec.id), String(i)) }

  _stats (rec) {
    return inBatches(rec.files, (file, i) => file.pad ? null : statOrNull(this._where(rec, i)))
  }

  /** True if any file still has to move because of what is ticked. */
  _unsettled (rec, bits) {
    return rec.files.some((f, i) => rec.selected[i] ? !f.own : f.own && !fileComplete(rec, f, bits))
  }

  /** After a crash halfway through moving files, what was saved can be ahead of
   *  what was done. A file that isn't in the download folder isn't ours there. */
  async _recount (rec) {
    if (!rec.placed || rec.finished) return
    const stats = await this._stats(rec)
    rec.files.forEach((file, i) => { if (file.own && file.length && !stats[i]) file.own = false })
  }

  /** Moves files so that ticked ones are in the download folder, and unticked,
   *  unfinished ones are in the parts folder. Finished files stay put. */
  async _settle (rec, bits) {
    if (!this._unsettled(rec, bits)) return
    const part = i => path.join(this._partsDir(rec.id), String(i))
    const names = new Set(rec.files.map(f => sameName(f.path)))
    const fresh = Boolean(rec.folder) && !await statOrNull(this._base(rec)) // Then nothing in it can be taken.
    const claimed = []
    for (const [i, file] of rec.files.entries()) {
      if (!rec.selected[i] || file.own) continue
      const wanted = file.path
      let n = 1
      for (;;) {
        const stat = fresh ? null : await statOrNull(this._dest(rec, i))
        if (!stat || (rec.reuse && stat.isFile())) break
        do {
          file.path = path.posix.join(path.posix.dirname(wanted), numbered(path.posix.basename(wanted), ++n))
        } while (names.has(sameName(file.path)))
      }
      names.add(sameName(file.path))
      claimed.push(i)
    }
    // Remembered first. After a crash in between, these files are known to be ours.
    for (const i of claimed) rec.files[i].own = true
    rec.placed = true
    await this.save()
    const settled = new Set()
    try {
      // The names are taken straight away, by empty files. Otherwise another app
      // could save something there before the first piece arrives.
      const folders = new Map()
      const take = async i => {
        const dest = this._dest(rec, i)
        if (await statOrNull(part(i))) await move(part(i), dest)
        else if (rec.files[i].length && (fresh || !await statOrNull(dest))) {
          const folder = path.dirname(dest)
          if (!folders.has(folder)) folders.set(folder, fs.mkdir(folder, { recursive: true }))
          await folders.get(folder)
          await (await fs.open(dest, 'wx')).close()
        }
        settled.add(i)
      }
      for (let i = 0; i < claimed.length; i += BUSY_FILES) {
        const failed = (await Promise.allSettled(claimed.slice(i, i + BUSY_FILES).map(take))).find(one => one.reason)
        if (failed) throw failed.reason
      }
    } finally {
      for (const i of claimed) if (!settled.has(i)) rec.files[i].own = false
    }

    const left = new Set()
    for (const [i, file] of rec.files.entries()) {
      if (rec.selected[i] || !file.own || !bits || fileComplete(rec, file, bits)) continue
      const dest = this._dest(rec, i)
      if (await statOrNull(dest)) await move(dest, part(i))
      file.own = false
      this._parents(rec, i).forEach(dir => left.add(dir))
    }
    await removeEmptyDirs(left)
  }

  /** The folders between the download folder and a file, not including it. */
  _parents (rec, i) {
    const dirs = []
    for (let dir = path.dirname(this._dest(rec, i)); dir !== rec.dir && dir.length > rec.dir.length; dir = path.dirname(dir)) dirs.push(dir)
    return dirs
  }

  /** The saved bitfield, but only if no file has changed since it was saved. */
  async _trustedBits (rec) {
    if (!rec.stamp || !rec.bits || rec.bits.length !== Math.ceil(rec.pieceCount / 8)) return null
    return JSON.stringify(makeStamp(await this._stats(rec))) === JSON.stringify(rec.stamp) ? rec.bits : null
  }

  /** Shows an error on a finished torrent whose files have been deleted. */
  async _checkGone (rec) {
    if (!rec.finished || rec.error || !rec.files) return
    try {
      await this._requireFinishedFiles(rec)
    } catch (err) {
      this._setError(rec, err)
    }
  }

  async _requireFinishedFiles (rec) {
    await requireDir(rec.dir)
    const stats = await this._stats(rec)
    if (rec.files.some((f, i) => rec.selected[i] && f.length && !stats[i])) throw new PlainError('gone')
  }

  _setError (rec, err) {
    const code = plainCode(err)
    rec.error = code
    this._logFor(rec, err)
  }

  // --- Running -------------------------------------------------------------

  /** Why nothing may be sent right now, or null if it may. */
  _held () {
    const { careful, home } = this.settings
    if (!careful) return null
    if (!home) return 'setup'
    const away = this.place.network !== home
    if (away) return this.place.power ? 'network' : 'both'
    return this.place.power ? null : 'power'
  }

  /** Told by main.js at the start and whenever the network or the power changes. */
  async setPlace ({ network, power }) {
    const before = this.place.network
    this.place = { network: typeof network === 'string' ? network : null, power: power === true }
    this._applyHold()
    this._schedule()
    // Woken up, or on another network. The old connections are gone or useless.
    if (this.place.network && this.place.network !== before) for (const look of this.lookers) look()
    this.emit('change')
  }

  /** Stops sending to everyone at once, or lets people back in. */
  _applyHold () {
    const held = Boolean(this._held())
    const changed = held !== this.wasHeld
    this.wasHeld = held
    for (const torrent of this.client?.torrents || []) {
      if (!held) {
        if (changed) torrent._rechoke() // Otherwise it can take WebTorrent ten seconds.
        continue
      }
      for (const wire of [...torrent.wires]) {
        // Anyone being sent to may have data queued, which only hanging up stops.
        if (!wire.amChoking && wire.peerInterested) wire.destroy()
        else wire.choke()
      }
    }
  }

  /** While sending is held, nobody is let in and every request is turned down. */
  _guardWire (wire, pieceCount) {
    const { unchoke, piece } = wire
    if (this._held()) wire.choke()
    // WebTorrent takes everyone for a seeder at first, and doesn't correct that
    // for people with part of the torrent. It never lets seeders back in.
    const judge = () => { wire.isSeeder = isSeeder(wire, pieceCount) }
    wire.on('bitfield', judge)
    queueMicrotask(judge)
    wire.unchoke = () => { if (!this._held()) unchoke.call(wire) }
    wire.piece = (index, offset, buffer) => {
      if (!this._held()) piece.call(wire, index, offset, buffer)
      else if (wire.hasFast) wire.reject(index, offset, buffer.length)
    }
  }

  /** Once a second, if they agreed: how every download is doing. */
  _note () {
    if (!this.downloadLog.on) return
    const rows = new Map(this.snapshot().list.map(row => [row.id, row]))
    for (const rec of this.records) {
      const row = rows.get(rec.id)
      if (!row) continue
      if (!rec.trace && !rec.finished) rec.trace = this.downloadLog.begin('file', row.have)
      if (rec.trace) this.downloadLog.look(rec.trace, row, { files: rec.files?.filter(f => !f.pad).length, pieceLength: rec.pieceLength, error: rec.error })
    }
  }

  logInfo () { return this.downloadLog.info() }

  /** Deletes the log. Downloads still going get new random numbers. */
  async clearLog () {
    await this.downloadLog.clear()
    for (const rec of this.records) rec.trace = null
    await this._changed()
  }

  _shared (rec) {
    if (this.settings.ratio < 0) return false
    return this.settings.ratio === 0 || rec.uploaded >= this.settings.ratio * wantedSize(rec)
  }

  /** Decides which torrents should be running, then makes it so. */
  _schedule () {
    let running = 0
    let slots = this.settings.maxActive
    for (const rec of this.records) {
      let on = !this.closing && this.client && !rec.removed && !rec.kept && !rec.paused && !rec.error
      if (on && rec.finished) {
        if (rec.share === 'auto' && this._shared(rec)) rec.share = 'stopped'
        on = rec.share !== 'stopped' && !this._held()
      } else if (on) {
        on = slots > 0
        slots--
      }
      rec.rt.on = Boolean(on)
      if (on) running++
      rec.rt.measured = null
      // Every start and finish comes through here, so with hundreds of torrents
      // only the few that something changes for may cost anything.
      if (!this._settled(rec)) this._reconcile(rec).catch(err => this._logFor(rec, err))
    }
    if (this.client) this.client.maxConns = Math.max(8, Math.min(PEERS_EACH, Math.floor(PEERS_ALL / running)))
    queueMicrotask(() => this.emit('change')) // After the caller has finished what it was changing.
  }

  /** True if a torrent is already doing what is wanted. */
  _settled ({ rt }) {
    if (rt.loop || rt.restart || Boolean(rt.run) !== rt.on) return false
    return !rt.run?.stop.signal.aborted
  }

  /** Brings one torrent in line with what is wanted. Only one of these loops
   *  exists per torrent, so fast clicking can never start it twice. */
  _reconcile (rec) {
    const rt = rec.rt
    if (this.closing) rt.on = false
    if (rt.run && (!rt.on || rt.restart)) rt.run.stop.abort()
    rt.loop ??= this._loop(rec)
    return rt.loop
  }

  async _loop (rec) {
    const rt = rec.rt
    await null // Let the caller finish what it was changing first.
    try {
      for (;;) {
        // Told to stop and then to go on, before this got its turn: stop all the
        // same, because a run that was told to stop no longer counts pieces.
        if (rt.run && (!rt.on || rt.restart || rt.run.stop.signal.aborted)) {
          await this._stop(rec)
        } else if (!rt.run && rt.on) {
          rt.restart = false
          await this._start(rec)
        } else if (!rt.run && rt.restart) {
          rt.restart = false
          await this._settleStopped(rec)
        } else {
          return
        }
      }
    } finally {
      // Cleared at once, so a change made right now begins a new loop.
      rt.loop = null
      rt.measured = null
      this.emit('change')
    }
  }

  /** Moves files for a torrent that isn't running. If a crash left us unsure
   *  what is complete, the next start checks everything and then does it. */
  async _settleStopped (rec) {
    if (!rec.files || !rec.placed) return
    try {
      await requireDir(rec.dir)
      await this._recount(rec)
      const bits = await this._trustedBits(rec)
      if (!bits) return
      await this._settle(rec, bits)
      rec.stamp = makeStamp(await this._stats(rec))
    } catch (err) {
      this._setError(rec, err)
      this._schedule()
    }
    await this.save()
  }

  async _start (rec) {
    const rt = rec.rt
    const run = { token: ++rt.token, stop: new AbortController(), torrent: null, phase: 'checking', closed: null, swarm: new Map(), givers: new Map(), strikes: new Map(), banned: new Set() }
    const current = () => rt.run === run && !run.stop.signal.aborted
    rt.run = run
    try {
      const meta = await this._meta(rec, run)
      if (!current()) return
      rt.measured = null
      this.emit('change')

      await requireDir(rec.dir)
      if (rec.finished) await this._requireFinishedFiles(rec)
      else await fs.access(rec.dir, fs.constants.W_OK)
      if (rec.files.some((f, i) => rec.selected[i] && f.length >= FAT_LIMIT) && await onFat(rec.dir)) throw new PlainError('big')
      await this._place(rec, meta)

      await this._recount(rec)
      let bits = await this._trustedBits(rec)
      await this._settle(rec, bits)
      rec.placed = true
      const stats = await this._stats(rec)
      if (!bits && stats.every(s => !s?.size)) bits = new Uint8Array(Math.ceil(rec.pieceCount / 8))
      for (const [i, file] of rec.files.entries()) {
        if (file.own && stats[i]?.size > file.length) await fs.truncate(this._dest(rec, i), file.length)
      }
      if (bits) rec.bits = Buffer.from(bits)
      // From here until a clean stop, a crash must lead to a full check. That
      // can take hours, so not for finished files, which are only read.
      rec.stamp = rec.finished && bits ? makeStamp(stats) : null
      await this.save()
      if (!current()) {
        // Nothing has been written since, so the check isn't needed after all.
        if (bits) rec.stamp = makeStamp(await this._stats(rec))
        return
      }

      const closed = Promise.withResolvers()
      // Its own way of using web servers is left out, by not telling it about them.
      const torrent = this.client.add({ ...meta.parsed, urlList: [] }, {
        path: rec.dir,
        store: PathStore,
        storeOpts: {
          paths: rec.files.map((_, i) => this._where(rec, i)),
          pads: rec.files.map(file => file.pad),
          there: stats.map(Boolean),
          guard: () => requireDir(rec.dir),
          onClosed: closed.resolve
        },
        storeCacheSlots: 0, // macOS keeps recent data in memory by itself, once for all torrents.
        deselect: true,
        bitfield: bits || undefined
      })
      keepPrivate(torrent)
      // WebTorrent would still read a piece of every file. The size and the time of
      // each one are the same as when we last let go of it, so there is no need.
      if (bits) torrent._verifyPiecesUsingBitfield = done => queueMicrotask(done)
      waitForDisk(torrent)
      fillPadding(torrent, rec.files, rec.pieceLength)
      this._reach(torrent, rt.peers, () => !rec.finished)
      run.torrent = torrent
      run.closed = closed.promise
      run.stamp = bits && makeStamp(stats)
      run.meta = meta.parsed
      // What people who only have a link are sent.
      torrent.once('metadata', () => { torrent.metadata = new Uint8Array(meta.parsed.infoBuffer) })
      this._listen(rec, run)
    } catch (err) {
      if (run.stop.signal.aborted && !run.torrent) return
      this._setError(rec, err)
      this._schedule()
    } finally {
      // A start that never got as far as a torrent leaves nothing to stop.
      if (!run.torrent && rt.run === run) rt.run = null
    }
  }

  /** The parsed torrent, from our saved copy or, failing that, from peers. */
  async _meta (rec, run) {
    let bytes = await fs.readFile(this._torrentFile(rec.id)).catch(() => null)
    let meta = bytes && await readTorrent(bytes).catch(() => null)
    if (meta?.parsed.infoHash !== rec.id) {
      run.phase = 'finding'
      this.emit('change')
      bytes = await this._fetchList(rec.source, run.stop.signal, rec.rt.peers)
      meta = await readTorrent(bytes)
      await writeWhole(this._torrentFile(rec.id), bytes)
      run.phase = 'checking'
    }
    if (!rec.files) adoptPlan(rec, meta)
    return meta
  }

  _listen (rec, run) {
    const { torrent } = run
    const rt = rec.rt
    const current = () => rt.run === run && !run.stop.signal.aborted
    torrent.on('error', err => {
      if (!current()) return
      this._setError(rec, err)
      this._schedule()
      this._changed()
    })
    torrent.on('warning', err => {
      const spoiled = /^Piece (\d+) failed verification$/.exec(err.message)
      if (spoiled) this._blame(run, Number(spoiled[1]))
      else this._log(`Download ${this.records.indexOf(rec) + 1}: ${describe(err)}`)
    })
    torrent.on('peer', peer => { if (isAddress(peer) && rt.peers.size < PEERS_KNOWN) rt.peers.add(peer) })
    torrent.on('wire', (wire, address) => {
      if (wire.type === 'tcpOutgoing') { // They were there, so remember them before the others.
        rt.peers.delete(address)
        rt.peers.add(address)
        if (rt.peers.size > PEERS_KNOWN) rt.peers.delete(rt.peers.values().next().value)
      }
      this._guardWire(wire, rec.pieceCount)
      if (run.banned.has(wire.peerId)) return wire.destroy()
      if (wire.type !== 'webSeed') hurry(wire, torrent.wires)
      wire.on('piece', index => {
        if (torrent.bitfield?.get(index)) return // Too late, someone else's was used.
        if (!run.givers.has(index)) run.givers.set(index, new Set())
        run.givers.get(index).add(wire.peerId)
      })
      if (current()) this.emit('change')
      // Counted here because the torrent's own total includes handshakes.
      wire.on('upload', bytes => {
        rec.uploaded += bytes
        if (run.enough || !current() || !rec.finished || rec.share !== 'auto' || !this._shared(rec)) return
        // These bytes are only on their way out, so give them time to arrive.
        run.enough = setTimeout(() => {
          if (!current()) return
          this._schedule()
          this._changed()
        }, 1500)
      })
    })
    torrent.on('ready', () => {
      if (!current()) return
      run.phase = 'running'
      rt.measured = null // That was from halfway through the check.
      // Each tracker says how many people have all of it, and how many don't yet.
      torrent.discovery?.tracker?.on('update', data => {
        if (current()) run.swarm.set(data.announce, { seeders: count(data.complete), leechers: count(data.incomplete) })
      })
      if (this._unsettled(rec, torrent.bitfield.buffer)) {
        rt.restart = true
        this._reconcile(rec)
        return
      }
      this._choose(rec, run)
      // Peers from the last run, so carrying on doesn't wait for a tracker.
      for (const peer of [...rt.peers].reverse()) torrent.addPeer(peer)
      addWebSeeds(torrent, run.meta.urlList, run.meta.info, rec.files)
    })
    torrent.on('verified', index => {
      for (const id of run.givers.get(index) || []) run.strikes.delete(id)
      run.givers.delete(index)
      if (!current() || run.phase !== 'running') return
      if (run.wanted[index]) {
        run.wanted[index] = 0
        if (--run.missing === 0) this._finish(rec, run)
      }
      this.emit('change')
    })
  }

  /** A piece was wrong. WebTorrent would ask the same people for it for ever, so
   *  whoever sent it alone, or keeps being involved, is turned away. */
  _blame ({ torrent, givers, strikes, banned }, index) {
    const ids = givers.get(index) || []
    givers.delete(index)
    for (const id of ids) {
      strikes.set(id, (strikes.get(id) || 0) + 1 / ids.size)
      if (strikes.get(id) < 1) continue
      banned.add(id)
      for (const wire of [...torrent.wires]) if (wire.peerId === id) wire.destroy()
    }
  }

  /** Tells WebTorrent which pieces to get, and counts the missing ones. */
  _choose (rec, run) {
    const { torrent } = run
    run.wanted = wantedPieces(rec)
    run.missing = 0
    torrent.deselect(0, rec.pieceCount - 1)
    for (let i = 0; i < rec.pieceCount; i++) {
      if (!run.wanted[i]) continue
      if (torrent.bitfield.get(i)) run.wanted[i] = 0
      else run.missing++
    }
    if (!run.missing) {
      this._finish(rec, run)
      return
    }
    for (let i = 0; i < rec.pieceCount; i++) {
      if (!run.wanted[i]) continue
      let end = i
      while (end + 1 < rec.pieceCount && run.wanted[end + 1]) end++
      torrent._selections.insert({ from: i, to: end, offset: 0, priority: 0, isStreamSelection: false })
      i = end
    }
    torrent._updateSelections()
    rec.stamp = null
    if (rec.finished) {
      // A finished file was damaged. Get the bad parts again.
      rec.finished = false
      this._schedule()
    }
    this._changed()
  }

  async _finish (rec, run) {
    const current = () => rec.rt.run === run && !run.stop.signal.aborted
    let stats
    try {
      await this._requireFinishedFiles(rec)
      // WebTorrent never creates empty files.
      for (const [i, file] of rec.files.entries()) {
        if (file.length || file.pad || !rec.selected[i]) continue
        await fs.mkdir(path.dirname(this._dest(rec, i)), { recursive: true })
        await (await fs.open(this._dest(rec, i), 'a')).close()
      }
      stats = await this._stats(rec)
    } catch (err) {
      if (!current()) return
      this._setError(rec, err)
      this._schedule()
      this._changed()
      return
    }
    // Something may have been ticked, paused or removed while that ran.
    if (!current() || run.missing) return
    if (rec.files.some((f, i) => rec.selected[i] && stats[i]?.size !== f.length)) {
      // Something else changed a file. Check everything again.
      Object.assign(run, { phase: 'checking', stamp: null })
      rec.stamp = null
      rec.rt.restart = true
      this._reconcile(rec)
      return
    }
    rec.finished = true
    const tell = !rec.notified
    rec.notified = true
    this._schedule()
    await this._changed()
    if (tell) this.emit('done', { id: rec.id, name: rec.name, path: this._shown(rec) })
  }

  async _stop (rec) {
    const run = rec.rt.run
    const { torrent } = run
    run.stop.abort()
    const known = run.phase === 'running' && torrent.bitfield
    const store = torrent.store
    const closing = store ? run.closed : Promise.resolve()
    if (!torrent.destroyed) torrent.destroy({ destroyStore: false })
    // A torrent that stopped by itself has let go of its store, which is closing.
    await Promise.race([torrent.metadata ? run.closed : closing, wait(5000)])
    if (known) {
      rec.bits = Buffer.from(torrent.bitfield.buffer)
      rec.stamp = await this._stats(rec).then(makeStamp, () => null)
    } else if (run.phase === 'checking' && run.stamp) {
      rec.stamp = run.stamp
    }
    rec.rt.run = null
    rec.rt.measured = null
    await this.save()
  }

  // --- What the person can do ----------------------------------------------

  async pause (id) {
    const rec = this._get(id)
    if (rec.error || (rec.finished && rec.share === 'stopped')) return
    rec.paused = true
    this._schedule()
    await this._changed()
  }

  /** Resume, "Try again" and "Share again". */
  async resume (id) {
    const rec = this._get(id)
    if (rec.error) {
      if (rec.error === 'gone') {
        const stats = await this._stats(rec).catch(() => [])
        rec.files.forEach((f, i) => { if (f.length && !stats[i]) f.own = false })
        if (rec.files.some((f, i) => rec.selected[i] && !f.own)) {
          Object.assign(rec, { finished: false, notified: false, stamp: null, bits: null, share: 'auto' })
        }
      }
      rec.error = null
      rec.paused = false
      await this._checkGone(rec)
    } else if (rec.paused) {
      rec.paused = false
    } else if (rec.finished && rec.share === 'stopped') {
      rec.share = this._shared(rec) ? 'forever' : 'auto'
    }
    this._schedule()
    await this._changed()
  }

  async pauseAll () {
    for (const rec of this.records) {
      if (!rec.kept && !rec.error && !(rec.finished && rec.share === 'stopped')) rec.paused = true
    }
    this._schedule()
    await this._changed()
  }

  async resumeAll () {
    for (const rec of this.records) if (!rec.kept) rec.paused = false
    this._schedule()
    await this._changed()
  }

  /** Changes which files are ticked. */
  async select (id, selected) {
    const rec = this._get(id)
    if (!rec.files) throw new PlainError('notReady')
    const chosen = chosenFiles(rec.files, selected)
    if (chosen.every((on, i) => on === rec.selected[i])) return
    rec.selected = chosen
    const run = rec.rt.run
    const live = run?.phase === 'running' ? run.torrent.bitfield.buffer : null
    const bits = live || rec.bits
    if (rec.finished && rec.files.some((f, i) => chosen[i] && (!f.own || !fileComplete(rec, f, bits)))) {
      rec.finished = false
      rec.notified = false
      rec.share = 'auto'
    }
    if (live && !run.stop.signal.aborted && !run.torrent.destroyed && !this._unsettled(rec, live)) this._choose(rec, run)
    else rec.rt.restart = true
    this._schedule()
    await this._changed()
  }

  /** Takes a torrent off the list. Returns the files that belong to it and the
   *  folders they were in, for the app to move to the Trash if asked. With
   *  `keep` it stays under "Downloaded" for as long as its files are there. */
  async remove (id, keep = false) {
    const rec = this._getAny(id)
    if (rec.trace) this.downloadLog.removed(rec.trace, this.snapshot().list.find(row => row.id === id))
    rec.removed = true
    this._schedule()
    await this._reconcile(rec)
    const files = []
    const dirs = new Set()
    if (rec.files) {
      for (const [i, file] of rec.files.entries()) {
        if (!file.own) continue
        const dest = this._dest(rec, i)
        const stat = await statOrNull(dest).catch(() => null)
        // An empty file that only held the name is no use to anyone.
        if (stat && !stat.size && file.length) {
          await fs.rm(dest, { force: true }).catch(() => {})
          if (rec.stamp) rec.stamp[i] = null // Or everything would be checked again if it's put back.
        } else if (stat) files.push(dest)
        this._parents(rec, i).forEach(dir => dirs.add(dir))
      }
    }
    const kept = keep && !rec.kept && await this._stillThere(rec) !== false
    this.records = this.records.filter(other => other !== rec)
    if (kept) {
      Object.assign(rec, { kept: true, removed: false, trace: null })
      this.records.push(rec) // The last one removed is shown first.
    } else {
      await fs.rm(this._torrentFile(id), { force: true })
    }
    // A finished one needs the few pieces it shares with skipped files, or it
    // would no longer be finished when it is put back.
    if (!kept || !rec.finished) await fs.rm(this._partsDir(id), { recursive: true, force: true })
    this._schedule()
    await this._changed()
    const deepestFirst = [...dirs].sort((a, b) => b.length - a.length)
    if (!files.length && !kept) await removeEmptyDirs(deepestFirst)
    return { files, dirs: deepestFirst, kept }
  }

  /** Whether any of a torrent's files is still in its folder. Null if there is
   *  no telling, because the disk isn't connected or the folder is gone. */
  async _stillThere (rec) {
    if (!rec.placed || !rec.files?.some(file => file.own && file.length)) return false
    try {
      await requireDir(rec.dir)
      const stats = await inBatches(rec.files, (file, i) => file.own && file.length ? statOrNull(this._dest(rec, i)) : null)
      return stats.some(stat => stat?.size)
    } catch {
      return null
    }
  }

  /** Looks again at the torrents that were removed while their files stayed, and
   *  forgets those whose files have since been moved or deleted. */
  async checkKept () {
    const gone = new Set()
    let changed = false
    await Promise.all(this.records.filter(rec => rec.kept).map(async rec => {
      const there = await this._stillThere(rec)
      if (!rec.kept) return // Put back meanwhile.
      if (there === false) gone.add(rec)
      changed ||= there === false || rec.rt.away !== (there === null)
      rec.rt.away = there === null
    }))
    if (!changed) return
    this.records = this.records.filter(rec => !gone.has(rec))
    for (const { id } of gone) {
      await fs.rm(this._torrentFile(id), { force: true })
      await fs.rm(this._partsDir(id), { recursive: true, force: true })
    }
    await this._changed()
  }

  /** Puts one of those back in the list, as it was when it was removed. */
  async putBack (id) {
    const rec = this._getAny(id)
    if (!rec.kept) return
    Object.assign(rec, { kept: false, error: null })
    this.records = [...this.records.filter(other => other !== rec), rec]
    await this._checkGone(rec)
    this._schedule()
    await this._changed()
  }

  async setSettings (changes) {
    this.settings = cleanSettings({ ...this.settings, ...changes }, this.defaultDir)
    const limit = kb => kb ? kb * 1000 : -1
    this.client?.throttleDownload(limit(this.settings.downLimit))
    this.client?.throttleUpload(limit(this.settings.upLimit))
    this._applyHold()
    this.downloadLog.allow(this.settings.log === true)
    if (!this.downloadLog.on) this.records.forEach(rec => { rec.trace = null })
    this._schedule()
    await this._changed()
    return this.settings
  }

  // --- Looking -------------------------------------------------------------

  /** What "Show in Finder" points at. */
  _shown (rec) {
    if (rec.folder) return this._base(rec)
    return rec.files ? this._dest(rec, 0) : rec.dir
  }

  /** What to copy when a finished download goes to OneDrive, or to play. With
   *  `whole` off, files that are gone are left out. */
  async uploadPlan (id, whole = true) {
    const rec = this._getAny(id)
    if (!rec.finished) throw new PlainError('notReady')
    const files = []
    for (const [i, file] of rec.files.entries()) {
      if (!rec.selected[i] || file.pad || !file.own) continue
      const from = this._dest(rec, i)
      if (!await statOrNull(from)) {
        if (whole) throw new PlainError('gone')
        continue
      }
      files.push({ from, to: file.path, size: file.length })
    }
    return { name: path.basename(this._shown(rec)), folder: Boolean(rec.folder), files }
  }

  /** Remembers that a download was copied to OneDrive. */
  async setCloud (id) {
    this._getAny(id).cloud = true
    await this._changed()
  }

  /** The path to show for a torrent, or to open for one finished file. */
  async locate (id, index = null) {
    const rec = this._getAny(id)
    if (index === null) {
      const shown = this._shown(rec)
      if (rec.placed && await statOrNull(shown).catch(() => null)) return shown
      await requireDir(rec.dir)
      return rec.dir
    }
    const file = rec.files?.[index]
    const bits = rec.rt.run?.phase === 'running' ? rec.rt.run.torrent.bitfield.buffer : rec.bits
    if (!file?.own || !fileComplete(rec, file, bits)) throw new PlainError('notReady')
    if (!await statOrNull(this._dest(rec, index))) throw new PlainError('gone')
    return this._dest(rec, index)
  }

  status (rec) {
    if (rec.error) return 'error'
    if (rec.paused) return 'paused'
    if (rec.finished && (rec.share === 'stopped' || this._held())) return 'done'
    const run = rec.rt.run
    // Still being stopped, so what comes next hasn't begun.
    if (!run || !rec.rt.on || run.stop.signal.aborted) return rec.finished || rec.rt.on ? 'checking' : 'queued'
    if (run.phase !== 'running') return run.phase
    if (rec.finished) return 'sharing'
    return run.torrent.numPeers ? 'downloading' : 'looking'
  }

  _measured (rec) {
    const torrent = rec.rt.run?.torrent
    const now = performance.now() // Date.now() can jump back by hours.
    const old = rec.rt.measured
    if (old && (!torrent || now - old.at < MEASURE_EVERY)) return old
    rec.rt.measured = { at: now, ...measure(rec, torrent) }
    return rec.rt.measured
  }

  snapshot (openId = null) {
    let down = 0
    let up = 0
    const list = this.records.filter(rec => !rec.removed && !rec.kept).map(rec => {
      const status = this.status(rec)
      const torrent = rec.rt.run?.torrent
      const live = torrent && !torrent.destroyed
      const { size, have, map, plays } = this._measured(rec)
      const row = {
        id: rec.id,
        name: rec.name,
        status,
        error: rec.error ? TEXT[rec.error] : null,
        finished: rec.finished,
        plays: rec.finished && plays === true, // There is a film or a song in it.
        cloud: rec.cloud,
        size,
        have,
        map,
        uploaded: rec.uploaded,
        goal: rec.share === 'forever' || this.settings.ratio < 0 ? null : Math.round(this.settings.ratio * size),
        down: live && !rec.finished ? torrent.downloadSpeed : 0,
        up: live ? torrent.uploadSpeed : 0,
        peers: live ? torrent.numPeers : 0,
        held: rec.finished && rec.share === 'stopped' ? null : this._held(),
        swarm: live ? swarm(rec.rt.run) : null
      }
      row.left = status === 'downloading' && row.down > 1000 ? (size - have) / row.down : null
      down += row.down
      up += row.up
      return row
    }).reverse()
    const kept = this.records.filter(rec => rec.kept && !rec.removed).map(rec => {
      const { size, have, plays } = this._measured(rec)
      return {
        id: rec.id,
        name: rec.name,
        status: rec.rt.away ? 'away' : rec.finished ? 'kept' : 'part',
        kept: true,
        finished: rec.finished,
        plays: rec.finished && plays === true,
        cloud: rec.cloud,
        size,
        have,
        dir: rec.dir
      }
    }).reverse()

    let open = null
    const rec = openId && this._find(openId)
    if (rec && !rec.removed) {
      const measured = this._measured(rec)
      const bits = rec.rt.run?.phase === 'running' ? rec.rt.run.torrent.bitfield?.buffer : rec.bits
      open = {
        id: rec.id,
        dir: rec.folder && !rec.multi ? this._base(rec) : rec.dir,
        files: rec.files && rec.files.flatMap((f, index) => f.pad ? [] : [{
          index,
          path: f.path,
          size: f.length,
          have: measured.files[index],
          selected: rec.selected[index],
          plays: isMedia(f.path),
          done: f.own && fileComplete(rec, f, bits) && (f.length > 0 || rec.finished)
        }])
      }
    }
    return { list, kept, down, up, settings: { ...this.settings }, atHome: Boolean(this.settings.home) && this.place.network === this.settings.home, online: this.place.network !== null, open }
  }
}

const isAddress = peer => typeof peer === 'string' && !peer.includes('/') // And not a web server.

const firstGap = new WeakMap() // For each connection, the first piece they don't have.

/** WebTorrent's own `isSeeder` is also true for people with only part of it. */
function isSeeder (wire, pieceCount) {
  if (wire.type === 'webSeed') return true
  if (!pieceCount) return false
  let i = firstGap.get(wire) ?? 0
  while (i < pieceCount && wire.peerPieces.get(i)) i++
  firstGap.set(wire, i)
  return i === pieceCount
}

const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null

/** Who we are connected to, and the most any one tracker knows of. Trackers
 *  overlap, so adding them up would count people twice. */
function swarm ({ torrent, swarm }) {
  const seeders = torrent.wires.filter(wire => isSeeder(wire, torrent.pieces.length)).length
  const leechers = torrent.wires.length - seeders
  const most = (key, connected) => {
    const known = [...swarm.values()].map(from => from[key]).filter(n => n !== null)
    return known.length ? Math.max(connected, ...known) : null
  }
  return { seeders, leechers, allSeeders: most('seeders', seeders), allLeechers: most('leechers', leechers) }
}

// ---------------------------------------------------------------------------
// Records

function newRecord (source, dir, reuse) {
  return {
    id: source.infoHash,
    name: cleanName(source.name) || source.infoHash,
    added: Date.now(),
    source,
    dir,
    reuse,
    folder: null, // The folder the files are in, inside `dir`.
    multi: false, // Whether the torrent has a folder of its own.
    placed: false, // Whether that folder has been settled on for good.
    files: null, // { path, length, offset, pad, own }. `own`: in the download folder, and ours.
    selected: null,
    pieceLength: 0,
    pieceCount: 0,
    paused: false,
    finished: false,
    notified: false,
    share: 'auto', // auto, forever or stopped.
    error: null,
    uploaded: 0,
    bits: null,
    stamp: null,
    cloud: false, // Whether it was copied to OneDrive.
    kept: false, // Removed from the list, but its files are still here.
    trace: null, // What the anonymous log remembers, if there is one.
    rt: newRuntime()
  }
}

/** The part of a record that only matters while the app is open. */
function newRuntime () {
  return { token: 0, run: null, on: false, loop: null, restart: false, measured: null, peers: new Set() }
}

function adoptPlan (rec, { parsed, plan }) {
  rec.name = plan.name
  rec.multi = plan.folder
  rec.files = plan.files.map(f => ({ ...f }))
  rec.selected = plan.files.map(f => !f.pad)
  rec.pieceLength = parsed.pieceLength
  rec.pieceCount = parsed.pieces.length
}

/** WebTorrent hides private torrents from the DHT, but would still announce
 *  them to everyone on the same network. */
function keepPrivate (torrent) {
  const start = torrent._startDiscovery
  torrent._startDiscovery = function () {
    const { client } = this
    const { lsd } = client
    if (this.private) client.lsd = false
    try {
      start.call(this)
    } finally {
      client.lsd = lsd
    }
  }
}

function chosenFiles (files, selected) {
  const wanted = selected && new Set(selected)
  const chosen = files.map((f, i) => !f.pad && (!wanted || wanted.has(i)))
  if (!chosen.includes(true)) throw new PlainError('noFiles')
  return chosen
}

const canReuse = (stat, multi) => Boolean(stat) && (multi ? stat.isDirectory() : stat.isFile())

/** Rebuilds a record from state.json, or returns null if it can't be trusted. */
function reviveRecord (saved, defaultDir) {
  if (!saved || typeof saved.id !== 'string' || !/^[0-9a-f]{40}$/.test(saved.id) || !saved.source) return null
  const rec = newRecord(cleanSource({ ...saved.source, infoHash: saved.id }), usableDir(saved.dir) ? saved.dir : defaultDir, saved.reuse === true)
  rec.name = cleanName(saved.name ?? '') || rec.name
  if (Number.isFinite(saved.added)) rec.added = saved.added
  for (const key of ['multi', 'placed', 'paused', 'finished', 'notified', 'cloud', 'kept']) rec[key] = saved[key] === true
  if (['auto', 'forever', 'stopped'].includes(saved.share)) rec.share = saved.share
  if (Object.hasOwn(TEXT, saved.error ?? '')) rec.error = saved.error
  if (Number.isFinite(saved.uploaded) && saved.uploaded > 0) rec.uploaded = saved.uploaded
  if (saved.folder) {
    if (typeof saved.folder !== 'string' || cleanName(saved.folder) === '' || /[/\\]/.test(saved.folder)) return null
    rec.folder = saved.folder
  }
  if (saved.files) {
    if (!Array.isArray(saved.files) || !Array.isArray(saved.selected) || saved.selected.length !== saved.files.length) return null
    const size = n => Number.isSafeInteger(n) && n >= 0
    const inside = p => typeof p === 'string' && !p.includes('\0') && !p.split('/').some(part => part === '' || part === '.' || part === '..')
    if (!saved.files.every(f => f && size(f.length) && size(f.offset) && (f.pad === true || inside(f.path)))) return null
    const total = saved.files.reduce((sum, f) => f.offset === sum ? sum + f.length : NaN, 0)
    if (!(total > 0) || !Number.isSafeInteger(saved.pieceLength) || saved.pieceCount !== Math.ceil(total / saved.pieceLength)) return null
    rec.files = saved.files.map(f => ({ path: f.pad ? '' : f.path, length: f.length, offset: f.offset, pad: f.pad === true, own: f.own === true }))
    rec.selected = saved.selected.map((on, i) => on === true && !rec.files[i].pad)
    rec.pieceLength = saved.pieceLength
    rec.pieceCount = saved.pieceCount
    if (typeof saved.bits === 'string') rec.bits = Buffer.from(saved.bits, 'base64')
    if (rec.bits?.length !== Math.ceil(rec.pieceCount / 8)) rec.bits = null
    // Padding used to be kept in files, and isn't any more.
    if (Array.isArray(saved.stamp)) rec.stamp = saved.stamp.map((stamp, i) => rec.files[i]?.pad ? null : stamp)
    rec.trace = reviveTrace(saved.trace)
  } else {
    rec.finished = false
    rec.placed = false
    if (rec.error === 'gone') rec.error = null
    rec.kept = false
  }
  return rec
}

const makeStamp = stats => stats.map(s => s ? [s.size, s.mtimeMs] : null)

// ---------------------------------------------------------------------------
// Small helpers

const wait = ms => new Promise(resolve => setTimeout(resolve, ms).unref())

async function inBatches (items, work, size = 64) {
  const out = []
  for (let i = 0; i < items.length; i += size) {
    out.push(...await Promise.all(items.slice(i, i + size).map((item, n) => work(item, i + n))))
  }
  return out
}

/** Writes to a temporary file, then renames it, so a crash can't leave half a file. */
async function writeWhole (file, data) {
  const temp = `${file}.tmp`
  await fs.writeFile(temp, data, { flush: true })
  await fs.rename(temp, file)
}
