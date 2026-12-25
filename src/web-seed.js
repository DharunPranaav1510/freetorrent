// Downloading from ordinary web servers, which some torrents name as another
// place to get their files. WebTorrent can do this too, but never finishes when
// a name has a # in it, when there is an empty or a padding file, or when a
// piece takes longer than a minute, and it asks a server that is gone for ever.

import WebConn from 'webtorrent/lib/webconn.js'

const AT_ONCE = 10 // Servers used at the same time. Some torrents name hundreds.
const FILES_AT_ONCE = 4 // From one server, for one piece.
const QUIET = 30_000 // Milliseconds without a byte before giving up on an answer.
const RETRY = 10_000
const RESTS = [10, 30, 60, 120, 300] // Seconds a failing server is left alone, longer each time.
const SKIP = 16e6 // Bytes thrown away at most, on a server that only sends whole files.

/** `files` say where everything is in the torrent, and `info` what it is called there. */
export function addWebSeeds (torrent, urls, info, files) {
  const spare = urls.filter(url => /^https?:\/\/./i.test(url))
  if (spare.length > AT_ONCE) spare.sort(() => Math.random() - 0.5)
  const next = () => {
    if (!spare.length || torrent.destroyed) return
    const url = spare.shift()
    const seed = new WebSeed(url, torrent, places(url, info, files), () => spare.length > 0)
    torrent.addWebSeed(seed)
    seed.once('close', next)
  }
  for (let i = 0; i < AT_ONCE; i++) next()
}

/** The address of every file on one server. */
function places (url, info, files) {
  const folder = url.endsWith('/') ? url : `${url}/`
  const name = escape(info['name.utf-8'] ?? info.name)
  return files.map((file, i) => {
    const parts = info.files?.[i]['path.utf-8'] ?? info.files?.[i].path
    return { ...file, url: parts ? folder + [name, ...[].concat(parts).map(escape)].join('/') : url.endsWith('/') ? url + name : url }
  })
}

const escape = name => Array.from(Buffer.from(name), byte => {
  const letter = String.fromCharCode(byte)
  return /[\w.~-]/.test(letter) ? letter : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`
}).join('')

class WebSeed extends WebConn {
  constructor (url, torrent, files, spare) {
    super(url, torrent)
    this.files = files
    this.spare = spare // Whether there is another server to try instead.
    this.failures = 0 // In a row.
    this.stops = new Set()
  }

  _init (url) {
    super._init(url)
    this.removeAllListeners('request')
    this.on('request', async (index, offset, length, answer) => {
      let data = null
      let problem = null
      try {
        data = await this._read(index * this._torrent.pieceLength + offset, length)
        this.failures = 0
      } catch (err) {
        problem = err
      }
      if (this.destroyed) return
      if (problem) this._failed(index, problem)
      answer(problem, data)
    })
  }

  async _read (from, length) {
    const to = from + length
    const parts = this.files.filter(file => file.length && file.offset < to && file.offset + file.length > from)
    const found = new Array(parts.length)
    let next = 0
    const work = async () => {
      while (next < parts.length) {
        const i = next++
        const file = parts[i]
        const start = Math.max(from, file.offset)
        const size = Math.min(to, file.offset + file.length) - start
        found[i] = file.pad ? Buffer.alloc(size) : await this._fetch(file, start - file.offset, size)
      }
    }
    await Promise.all(Array.from({ length: FILES_AT_ONCE }, work))
    return parts.length === 1 ? found[0] : Buffer.concat(found, length)
  }

  async _fetch (file, start, size) {
    if (file.gone) throw Object.assign(new Error('The web server doesn’t have this file'), { file })
    const stop = new AbortController()
    this.stops.add(stop)
    let timer
    const alive = () => {
      clearTimeout(timer)
      timer = setTimeout(() => stop.abort(new Error('The web server went quiet')), QUIET)
    }
    alive()
    try {
      const res = await fetch(file.url, {
        headers: { range: `bytes=${start}-${start + size - 1}`, 'accept-encoding': 'identity', 'user-agent': 'WebTorrent (https://webtorrent.io)' },
        signal: stop.signal
      })
      const part = res.status === 206
      if (!res.ok || (!part && start > SKIP)) {
        // Asking again won't help, except when it is only busy.
        const gone = res.ok || (res.status < 500 && ![408, 425, 429].includes(res.status))
        throw Object.assign(new Error(`The web server answered ${res.status}`), gone && { file })
      }
      const data = Buffer.allocUnsafe(size)
      let skip = part ? 0 : start // Without "part", it sends everything from the beginning.
      let got = 0
      for await (const chunk of res.body) {
        alive()
        const useful = chunk.subarray(Math.min(skip, chunk.length))
        skip -= chunk.length - useful.length
        data.set(useful.subarray(0, size - got), got)
        got = Math.min(size, got + useful.length)
        if (got === size && !part) break
      }
      if (got < size) throw new Error('The web server stopped early')
      return data
    } finally {
      clearTimeout(timer)
      stop.abort()
      this.stops.delete(stop)
    }
  }

  _failed (index, { file }) {
    if (file) { // Every piece with something of this file in it has to come from elsewhere.
      if (file.gone) return
      file.gone = true
      const { pieceLength } = this._torrent
      for (let i = Math.floor(file.offset / pieceLength); i * pieceLength < file.offset + file.length; i++) this.lt_donthave.donthave(i)
      return
    }
    this.lt_donthave.donthave(index)
    this._later(RETRY, () => this.have(index))
    if (++this.failures < 3) return
    if (this.spare()) return this.destroy()
    this.choke()
    this._later(RESTS[Math.min(this.failures - 3, RESTS.length - 1)] * 1000, () => this.unchoke())
  }

  _later (ms, work) {
    setTimeout(() => { if (!this.destroyed) work() }, ms).unref()
  }

  destroy () {
    for (const stop of this.stops) stop.abort()
    super.destroy()
  }
}
