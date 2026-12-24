import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Library } from '../src/player/library.js'

let dir, file
before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-library-'))
  file = path.join(dir, 'new', 'player.json')
})
after(() => fs.rm(dir, { recursive: true, force: true }))

test('places, bookmarks, settings and recent files are still there tomorrow', async () => {
  const library = new Library(file)
  library.setPlace('/film.mkv', 600.04, 5400, 'video')
  library.setBookmarks('/film.mkv', [{ at: 5, name: 'Here' }])
  library.setPrefs({ volume: 0.5 })
  library.opened('/film.mkv')
  await library.save()
  const later = new Library(file)
  assert.equal(later.place('/film.mkv'), 600)
  assert.deepEqual(later.bookmarks('/film.mkv'), [{ at: 5, name: 'Here' }])
  assert.deepEqual(later.prefs, { volume: 0.5 })
  assert.deepEqual(later.recent.map(entry => entry.path), ['/film.mkv'])
  assert.deepEqual(await fs.readdir(path.dirname(file)), ['player.json'], 'nothing half written is left')
})

test('a film stopped near its beginning or end starts over, and so do songs', () => {
  const library = new Library(path.join(dir, 'a.json'))
  const place = (at, duration, kind) => { library.setPlace('/x', at, duration, kind); return library.place('/x') }
  assert.equal(place(29, 1000, 'video'), 0)
  assert.equal(place(31, 1000, 'video'), 31)
  assert.equal(place(951, 1000, 'video'), 0, 'forgotten once it has been seen')
  assert.equal(place(100, 240, 'audio'), 0)
  assert.equal(place(100, 3600, 'audio'), 100)
  assert.equal(library.place('constructor'), 0)
  library.close()
})

test('only so much is remembered', () => {
  const library = new Library(path.join(dir, 'b.json'))
  for (let n = 0; n < 1100; n++) library.setPlace(`/${n}`, 60, 1000, 'video')
  for (let n = 0; n < 40; n++) library.opened(`/${n % 35}`)
  assert.equal(library.place('/0'), 0)
  assert.equal(library.place('/1099'), 60)
  assert.equal(library.recent.length, 30)
  assert.equal(library.recent[0].path, '/4')
  assert.equal(new Set(library.recent.map(entry => entry.path)).size, 30)
  library.clearRecent()
  assert.deepEqual(library.recent, [])
  library.close()
})

test('a damaged file is put aside, and closing writes at once', async () => {
  const damaged = path.join(dir, 'c.json')
  await fs.writeFile(damaged, '{"prefs":')
  const library = new Library(damaged)
  assert.deepEqual(library.prefs, {})
  assert.equal(await fs.readFile(`${damaged}.damaged`, 'utf8'), '{"prefs":')
  library.setPrefs({ a: 1 })
  library.close()
  assert.deepEqual(new Library(damaged).prefs, { a: 1 })
  await fs.writeFile(damaged, '{"prefs":[],"places":{"/a":7,"/b":{"at":40}},"bookmarks":{"/a":"x"},"recent":[1,{"path":"/a"}]}')
  const odd = new Library(damaged)
  assert.deepEqual([odd.prefs, odd.place('/a'), odd.place('/b'), odd.bookmarks('/a'), odd.recent.length], [{}, 0, 40, [], 1])
})
