// An anonymous log of how downloads went, kept only if the person agrees. It
// holds numbers and a few fixed words. It must never hold a name, link, info
// hash, tracker, folder or address, nor an exact size, which could give a
// torrent away just as well.

import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'

const COLUMNS = [
  'event', // open, start, sample, status, finish, error or remove
  'download', // A random number, made up for this log.
  'started', // The hour it was added, in local time.
  'seconds', // How long it has been working on the download, not counting pauses.
  'status',
  'percent',
  'down_kbs',
  'up_kbs',
  'seeders',
  'leechers',
  'known_seeders', // Rounded, from the tracker.
  'known_leechers',
  'sending', // no while the home network rule stops it.
  'size_mb', // Rounded to two digits.
  'files', // Rounded to two digits.
  'piece_kb',
  'added_from', // magnet or file
  'first_data_after', // Seconds until the first data arrived.
  'average_kbs',
  'fastest_kbs',
  'error', // One of the app's own fixed codes.
  'app',
  'system'
]
const HEADER = `${COLUMNS.join(',')}\n`
const SAMPLE_EVERY = 30 // Seconds, while downloading.
const SHARING_SAMPLE_EVERY = 300
const BIGGEST = 5_000_000 // Bytes. After that the older half goes.
const WORKING = new Set(['finding', 'checking', 'looking', 'downloading'])

const kb = bytes => Math.round(bytes / 1000)

/** 7,340,032 becomes 7,300,000: enough to compare, too vague to recognise. */
export function rough (n) {
  if (!Number.isFinite(n)) return ''
  return n > 0 ? Number(n.toPrecision(2)) : 0
}

/** Only numbers and plain words get in, whatever it is given. */
function cell (value) {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  return typeof value === 'string' && /^[\w .:-]{1,24}$/.test(value) ? value : ''
}

function thisHour () {
  const now = new Date()
  const two = n => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}:00`
}

/** What is remembered about one download between its lines. Saved in the list. */
export function reviveTrace (saved) {
  if (!saved || !/^[0-9a-f]{8}$/.test(saved.id) || typeof saved.started !== 'string') return null
  const number = value => Number.isFinite(value) && value >= 0 ? value : 0
  return {
    id: saved.id,
    started: cell(saved.started),
    source: saved.source === 'magnet' ? 'magnet' : 'file',
    seconds: number(saved.seconds),
    from: number(saved.from),
    fastest: number(saved.fastest),
    first: Number.isFinite(saved.first) ? saved.first : null,
    over: saved.over === true,
    status: null,
    sampled: 0
  }
}

export class DownloadLog {
  constructor (file, about = {}) {
    this.file = file
    this.about = about
    this.on = false
    this.lines = []
    this.writing = Promise.resolve()
  }

  /** Nothing is noted before this is called with true. */
  allow (on) {
    if (on && !this.on) {
      this.on = true
      this._add({ event: 'open', started: thisHour(), ...this.about })
    }
    this.on = on
  }

  /** Starts following a download. `have` is what was already there. */
  begin (source, have = 0) {
    return this.on ? { ...reviveTrace({ id: randomBytes(4).toString('hex'), started: thisHour(), source, from: have }), fresh: true } : null
  }

  /** Called once a second for each torrent that is being followed. */
  look (trace, row, about) {
    if (!this.on) return
    if (trace.fresh && row.size) {
      trace.fresh = false
      trace.status = row.status // The line below says it already.
      this._add({ event: 'start', ...this._basics(trace, row), size_mb: rough(row.size / 1e6), files: rough(about.files), piece_kb: Math.round(about.pieceLength / 1024), added_from: trace.source })
    }
    if (!trace.over && !row.finished && WORKING.has(row.status)) {
      trace.seconds++
      trace.fastest = Math.max(trace.fastest, row.down)
      if (trace.first === null && row.have > trace.from) trace.first = trace.seconds
    }
    if (row.finished && !trace.over) {
      trace.over = true
      this._add({
        event: 'finish',
        ...this._basics(trace, row),
        size_mb: rough(row.size / 1e6),
        first_data_after: trace.first ?? trace.seconds,
        average_kbs: kb((row.have - trace.from) / Math.max(1, trace.seconds)),
        fastest_kbs: kb(trace.fastest)
      })
    } else if (row.status !== trace.status) {
      this._add({ event: row.status === 'error' ? 'error' : 'status', ...this._basics(trace, row), error: about.error })
    } else if (++trace.sampled >= (row.status === 'sharing' ? SHARING_SAMPLE_EVERY : SAMPLE_EVERY)) {
      if (row.status === 'sharing' || WORKING.has(row.status)) this._add({ event: 'sample', ...this._basics(trace, row) })
      trace.sampled = 0
    }
    if (!row.finished) trace.over = false // Asked for more files, or repairing.
    if (row.status !== trace.status) trace.sampled = 0
    trace.status = row.status
  }

  removed (trace, row) {
    if (this.on && !trace.over) this._add({ event: 'remove', ...this._basics(trace, row) })
  }

  _basics (trace, row) {
    const { swarm } = row
    return {
      download: trace.id,
      started: trace.started,
      seconds: trace.seconds,
      status: row.status,
      percent: row.size ? Math.floor(row.have / row.size * 100) : 0,
      down_kbs: kb(row.down),
      up_kbs: kb(row.up),
      seeders: swarm?.seeders,
      leechers: swarm?.leechers,
      known_seeders: rough(swarm?.allSeeders ?? NaN),
      known_leechers: rough(swarm?.allLeechers ?? NaN),
      sending: row.held ? 'no' : 'yes'
    }
  }

  _add (values) {
    this.lines.push(`${COLUMNS.map(name => cell(values[name])).join(',')}\n`)
  }

  /** Writes what is waiting. One write at a time. */
  flush () {
    this.writing = this.writing.then(async () => {
      if (!this.lines.length) return
      const text = this.lines.splice(0).join('')
      const size = await fs.stat(this.file).then(stat => stat.size, () => 0)
      if (size + text.length > BIGGEST) {
        const old = (await fs.readFile(this.file, 'utf8')).slice(-BIGGEST / 2)
        await fs.writeFile(this.file, HEADER + old.slice(old.indexOf('\n') + 1) + text)
      } else {
        await fs.appendFile(this.file, (size ? '' : HEADER) + text, { mode: 0o600 })
      }
    }).catch(() => {}) // The log is never a reason to stop a download.
    return this.writing
  }

  /** How many lines there are and where, for the Settings dialog. */
  async info () {
    await this.flush()
    const text = await fs.readFile(this.file, 'utf8').catch(() => '')
    return { lines: Math.max(0, text.split('\n').length - 2), bytes: text.length, file: text ? this.file : null }
  }

  async clear () {
    this.lines = []
    await this.flush()
    await fs.rm(this.file, { force: true })
  }
}
