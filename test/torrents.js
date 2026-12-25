// Torrents of any size, worked out instead of stored. Every byte follows from
// its place, so a sender needs no disk, and a finished file can be checked
// without an original. The people who send them can also misbehave.

import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import net from 'node:net'
import Wire from 'bittorrent-protocol'
import utMetadata from 'ut_metadata'

export const BLOCK = 16384
const NOTHING = Buffer.alloc(4 * 1024 * 1024)

export function bencode (value) {
  if (typeof value === 'number') return Buffer.from(`i${value}e`)
  if (Array.isArray(value)) return Buffer.concat([Buffer.from('l'), ...value.map(bencode), Buffer.from('e')])
  if (typeof value === 'string' || ArrayBuffer.isView(value)) return Buffer.concat([Buffer.from(`${Buffer.byteLength(value)}:`), Buffer.from(value)])
  const order = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))
  return Buffer.concat([Buffer.from('d'), ...Object.keys(value).sort(order).flatMap(key => [bencode(key), bencode(value[key])]), Buffer.from('e')])
}

/** The bytes of a whole torrent. `blank` says which parts are only zeros. */
export class Content {
  constructor (length, seed, blank = []) {
    this.length = length
    this.key = createHash('sha256').update(String(seed)).digest().subarray(0, 16)
    this.blank = blank // [from, to], in order.
  }

  read (from, size) {
    const out = Buffer.alloc(size)
    const end = from + size
    let at = from
    for (const [start, stop] of this._blanksIn(from, end)) {
      if (start > at) this._fill(out, from, at, start)
      at = Math.max(at, stop)
    }
    if (at < end) this._fill(out, from, at, end)
    return out
  }

  _blanksIn (from, end) {
    let low = 0
    let high = this.blank.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (this.blank[middle][1] <= from) low = middle + 1
      else high = middle
    }
    const found = []
    while (low < this.blank.length && this.blank[low][0] < end) found.push(this.blank[low++])
    return found
  }

  _fill (out, base, from, to) {
    const counter = Buffer.alloc(16)
    counter.writeBigUInt64BE(BigInt(Math.floor(from / 16)), 8)
    const cipher = createCipheriv('aes-128-ctr', this.key, counter)
    cipher.update(NOTHING.subarray(0, from % 16))
    for (let at = from; at < to; at += NOTHING.length) cipher.update(NOTHING.subarray(0, Math.min(NOTHING.length, to - at))).copy(out, at - base)
  }
}

/**
 * files: [{ path: 'a/b.txt', length: 5 }]. A path may also be a list of names, as text or bytes.
 *   blank  only zeros
 *   pad    a padding file, as hybrid torrents have
 *   more   other keys for this file, such as attr
 * `known(index)` false gives a piece a made-up hash, to save time in huge torrents.
 */
export function makeTorrent (name, files, { pieceLength = BLOCK, single = false, seed = name, announce, urlList, info: extra, top, known = () => true } = {}) {
  let length = 0
  const list = files.map(file => {
    const placed = { ...file, offset: length }
    length += file.length
    return placed
  })
  const blank = list.filter(file => (file.blank || file.pad) && file.length).map(file => [file.offset, file.offset + file.length])
  const content = new Content(length, seed, blank)
  const count = Math.ceil(length / pieceLength)
  const pieces = Buffer.alloc(count * 20)
  for (let i = 0; i < count; i++) {
    if (known(i)) createHash('sha1').update(content.read(i * pieceLength, Math.min(pieceLength, length - i * pieceLength))).digest().copy(pieces, i * 20)
    else randomBytes(20).copy(pieces, i * 20)
  }
  const info = { name, 'piece length': pieceLength, pieces, ...extra }
  if (single) info.length = length
  else info.files = list.map(({ path, length, pad, more }) => ({ length, path: Array.isArray(path) ? path : path.split('/'), ...(pad && { attr: 'p' }), ...more }))
  const raw = bencode(info)
  const id = createHash('sha1').update(raw).digest('hex')
  const head = { ...(announce && { announce: [announce].flat()[0], 'announce-list': [announce].flat().map(url => [url]) }), ...(urlList && { 'url-list': urlList }), ...top }
  // The info part goes in as it is, because encoding it again could differ.
  const bytes = Buffer.concat([Buffer.from('d'), ...Object.keys({ ...head, info }).sort().flatMap(key => [bencode(key), key === 'info' ? raw : bencode(head[key])]), Buffer.from('e')])
  return { name, id, bytes, raw, files: list, length, pieceLength, count, content, single }
}

/** Compares a file on disk with what it should be. Returns where it first
 *  differs, or null. */
export async function difference (path, torrent, file) {
  const handle = await fs.open(path, 'r')
  try {
    const { size } = await handle.stat()
    if (size !== file.length) return `it has ${size} bytes, not ${file.length}`
    const part = Buffer.allocUnsafe(NOTHING.length)
    for (let at = 0; at < size;) {
      const { bytesRead } = await handle.read(part, 0, part.length, at)
      if (!bytesRead) return `it ends at ${at}`
      const good = torrent.content.read(file.offset + at, bytesRead)
      if (!good.equals(part.subarray(0, bytesRead))) {
        for (let i = 0; i < bytesRead; i++) if (good[i] !== part[i]) return `byte ${at + i} differs`
      }
      at += bytesRead
    }
    return null
  } finally {
    await handle.close()
  }
}

/**
 * Somebody who has a torrent and sends it. Much lighter than a whole client.
 *   has(index)      which pieces they have. Everything, if left out.
 *   delay           milliseconds before each answer
 *   spoil(block)    changes what is sent
 *   answer(request) return false to leave a request unanswered
 *   plain           doesn't know encryption, and hangs up when somebody starts with it
 */
export class Person {
  constructor (torrent, { has, delay = 0, spoil, answer, fast = true, metadata = true, plain = false, rate = 0, host = '127.0.0.1' } = {}) {
    Object.assign(this, { torrent, has, delay, spoil, answer, fast, metadata, plain, rate, host })
    this.id = Buffer.concat([Buffer.from('-UT0001-'), randomBytes(12)])
    this.sockets = new Set()
    this.wires = new Set()
    this.sent = 0
    this.met = 0
    this.port = 0
    this.next = 0
  }

  get address () { return `${this.host}:${this.port}` }

  async listen (port = this.port) {
    this.server = net.createServer(socket => this._meet(socket))
    await new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(port, this.host, resolve)
    })
    this.port = this.server.address().port
    return this
  }

  /** Gone, like a computer whose connection dropped. `listen` brings them back. */
  async leave () {
    const { server } = this
    this.server = null
    for (const socket of this.sockets) socket.destroy()
    if (server) await new Promise(resolve => server.close(resolve))
  }

  _meet (socket) {
    const { torrent } = this
    this.met++
    this.sockets.add(socket)
    const wire = new Wire('tcpIncoming', this.plain ? 0 : 1)
    this.wires.add(wire)
    const end = () => {
      this.sockets.delete(socket)
      this.wires.delete(wire)
      socket.destroy()
      wire.destroy()
    }
    for (const one of [socket, wire]) for (const event of ['error', 'close', 'end']) one.on(event, end)
    socket.setNoDelay(true)
    socket.pipe(wire)
    // Written by hand, because waiting for "drain" keeps memory low.
    wire.on('data', data => { if (!socket.destroyed && !socket.write(data)) { wire.pause(); socket.once('drain', () => wire.resume()) } })
    wire.on('crypto-infohash', () => wire.setInfoHash(torrent.id))
    if (this.metadata) wire.use(utMetadata(new Uint8Array(torrent.raw)))
    wire.on('handshake', hash => {
      if (hash !== torrent.id) return end()
      wire.handshake(torrent.id, this.id, { fast: this.fast })
      if (!this.has && wire.hasFast) return wire.haveAll()
      const bits = new Uint8Array(Math.ceil(torrent.count / 8))
      for (let i = 0; i < torrent.count; i++) if (!this.has || this.has(i)) bits[i >> 3] |= 128 >> (i & 7)
      wire.bitfield(bits)
    })
    wire.on('interested', () => wire.unchoke())
    wire.on('request', (index, offset, length, respond) => {
      if (this.answer?.(index, offset, length) === false) return
      const send = () => {
        if (wire.destroyed) return
        let block = torrent.content.read(index * torrent.pieceLength + offset, length)
        if (this.spoil) block = this.spoil(block, index, offset)
        this.sent += block.length
        respond(null, block)
      }
      let wait = this.delay
      if (this.rate) {
        const now = performance.now()
        this.next = Math.max(now, this.next) + length / this.rate * 1000
        wait += this.next - now
      }
      if (wait > 0) setTimeout(send, wait)
      else send()
    })
  }
}
