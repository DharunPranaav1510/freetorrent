// What the player remembers between days: where each film was stopped,
// bookmarks, settings and recently opened files. All in one small file.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

const MOST_FILES = 1000
const MOST_RECENT = 30
const MOST_BOOKMARKS = 500
const LONG_SOUND = 20 * 60 // Songs start over; audio books and concerts don't.

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const isTime = value => Number.isFinite(value) && value >= 0

export class Library {
  constructor (file) {
    this.file = file
    this.data = { prefs: {}, places: {}, bookmarks: {}, recent: [] }
    this.unsaved = false
    this.timer = null
    this.writing = Promise.resolve()
    let text
    try { text = readFileSync(file, 'utf8') } catch { return } // Nothing remembered yet.
    try {
      const saved = JSON.parse(text)
      if (!isObject(saved)) throw new Error('Not an object')
      for (const part of ['prefs', 'places', 'bookmarks']) if (isObject(saved[part])) this.data[part] = saved[part]
      for (const [key, place] of Object.entries(this.data.places)) if (!isTime(place?.at)) delete this.data.places[key]
      for (const [key, list] of Object.entries(this.data.bookmarks)) if (!Array.isArray(list)) delete this.data.bookmarks[key]
      if (Array.isArray(saved.recent)) this.data.recent = saved.recent.filter(entry => typeof entry?.path === 'string').slice(0, MOST_RECENT)
    } catch {
      // Damaged. Kept aside in case someone wants to rescue it.
      try { renameSync(file, `${file}.damaged`) } catch {}
    }
  }

  get prefs () { return this.data.prefs }

  setPrefs (prefs) {
    this.data.prefs = prefs
    this.changed()
  }

  /** Where to carry on, in seconds. Zero means from the beginning. */
  place (file) { return Object.hasOwn(this.data.places, file) ? this.data.places[file].at : 0 }

  /** Remembers a place, unless it is so near the beginning or end that it isn't worth it. */
  setPlace (file, at, duration, kind) {
    delete this.data.places[file] // So that the newest is always last.
    if (at >= 30 && at <= duration * 0.95 && (kind === 'video' || duration >= LONG_SOUND)) this.data.places[file] = { at: Math.round(at * 10) / 10 }
    this.changed()
  }

  bookmarks (file) { return Object.hasOwn(this.data.bookmarks, file) ? this.data.bookmarks[file] : [] }

  setBookmarks (file, list) {
    delete this.data.bookmarks[file]
    if (list.length) this.data.bookmarks[file] = list.slice(0, MOST_BOOKMARKS)
    this.changed()
  }

  get recent () { return this.data.recent }

  opened (file) {
    this.data.recent = [{ path: file, when: Date.now() }, ...this.data.recent.filter(entry => entry.path !== file)].slice(0, MOST_RECENT)
    this.changed()
  }

  clearRecent () {
    this.data.recent = []
    this.changed()
  }

  changed () {
    for (const part of ['places', 'bookmarks']) {
      const old = Object.keys(this.data[part]).slice(0, -MOST_FILES)
      for (const key of old) delete this.data[part][key]
    }
    this.unsaved = true
    this.timer ??= setTimeout(() => this.save(), 1000)
  }

  /** Written next to the old file first, so a crash can't leave half a file. */
  save () {
    clearTimeout(this.timer)
    this.timer = null
    this.writing = this.writing.then(async () => {
      if (!this.unsaved) return
      this.unsaved = false
      const text = JSON.stringify(this.data)
      const half = `${this.file}.new`
      await fs.mkdir(path.dirname(this.file), { recursive: true })
      await fs.writeFile(half, text)
      if (!this.closed) await fs.rename(half, this.file)
    }).catch(err => { this.unsaved = true; console.log(`Player memory: ${err.message}`) })
    return this.writing
  }

  /** The last save, for when the app quits and nothing can wait any more. */
  close () {
    clearTimeout(this.timer)
    this.closed = true
    try {
      const half = `${this.file}.last`
      mkdirSync(path.dirname(this.file), { recursive: true })
      writeFileSync(half, JSON.stringify(this.data))
      renameSync(half, this.file)
    } catch (err) {
      console.log(`Player memory: ${err.message}`)
    }
  }
}
