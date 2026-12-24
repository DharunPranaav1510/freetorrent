import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Playlist } from '../src/player/ui/playlist.js'
import { clock, firstTracks, language, length, readClock, spoken, titleOf, trackName } from '../src/player/ui/format-time.js'

const make = (ids, random) => {
  const list = new Playlist(random)
  list.replace([...ids].map(id => ({ id, duration: 10 })))
  list.current = ids[0]
  return list
}
const ids = list => list.items.map(item => item.id).join('')

test('plays in order and stops at the end', () => {
  const list = make('abc')
  assert.equal(list.peek(1), 'b')
  assert.equal(list.peek(-1), null)
  list.current = 'c'
  assert.equal(list.after(), null)
  list.loop = 'all'
  assert.equal(list.after(), 'a')
})

test('one more time repeats by itself, but Next still moves on', () => {
  const list = make('abc')
  list.loop = 'one'
  assert.equal(list.after(), 'a')
  assert.equal(list.peek(1), 'b')
})

test('shuffling plays everything once, starting with what is open', () => {
  const list = make('abcdef')
  list.current = 'd'
  list.setShuffle(true)
  const heard = ['d']
  while (list.after()) heard.push(list.current = list.after())
  assert.equal(heard.length, 6)
  assert.equal(new Set(heard).size, 6)
  assert.equal(ids(list), 'abcdef')
})

test('a new round of shuffling never repeats the last item at once', () => {
  const list = make('abc', () => 0)
  list.loop = 'all'
  list.setShuffle(true)
  for (let i = 0; i < 30; i++) {
    const next = list.after()
    assert.notEqual(next, list.current)
    list.current = next
  }
})

test('items added while shuffling come after the open one', () => {
  const list = make('ab', () => 0)
  list.setShuffle(true)
  list.add([{ id: 'c' }, { id: 'a' }])
  assert.equal(list.mixed[0], 'a')
  assert.deepEqual([...list.mixed].sort(), ['a', 'b', 'c'])
})

test('moving and removing', () => {
  const list = make('abcd')
  list.move('a', 2)
  assert.equal(ids(list), 'bcad')
  assert.equal(list.remove('c'), null)
  assert.equal(list.remove('a'), 'd')
  assert.equal(list.current, null)
  assert.equal(ids(list), 'bd')
  const last = make('a')
  assert.equal(last.remove('a'), null)
  const looped = make('a')
  looped.loop = 'all'
  assert.equal(looped.remove('a'), null)
})

test('times in words', () => {
  assert.equal(clock(65.9), '1:05')
  assert.equal(clock(65, 4000), '0:01:05')
  assert.equal(clock(NaN), '0:00')
  assert.equal(spoken(3661), '1 hour 1 minute 1 second')
  assert.equal(spoken(0), '0 seconds')
  assert.equal(length(12000), '3 hr 20 min')
})

test('typed times', () => {
  assert.equal(readClock('90'), 90)
  assert.equal(readClock('1:30'), 90)
  assert.equal(readClock(' 1:02:03.5 '), 3723.5)
  assert.equal(readClock('1h 2m'), 3720)
  assert.equal(readClock(''), null)
  assert.equal(readClock('soon'), null)
})

test('names', () => {
  assert.equal(titleOf({ name: 'My.Film.2024.mkv', tags: {} }), 'My.Film.2024')
  assert.equal(titleOf({ name: 'x.mp3', tags: { title: 'Song' } }), 'Song')
  assert.equal(language('eng'), 'English')
  assert.equal(language('und'), '')
  assert.equal(trackName({ language: 'eng', title: 'English commentary' }, 0), 'English commentary')
  assert.equal(trackName({}, 1), 'Track 2')
})

test('sorting keeps what is open and the shuffled order', () => {
  const list = make('cab')
  list.sort((a, b) => a.id.localeCompare(b.id))
  assert.equal(ids(list), 'abc')
  assert.equal(list.current, 'c')
})

test('starts with the right sound and subtitles', () => {
  const film = {
    audios: [{ index: 1, language: 'eng', default: true }, { index: 2, language: 'tam' }],
    subs: [{ index: 3, language: 'eng' }, { index: 4, language: 'eng', forced: true }, { index: 5, language: 'fre' }, { index: 6, language: 'tam', forced: true }]
  }
  assert.deepEqual(firstTracks(film), { audio: 1, words: { track: 4 } }) // Forced ones in the language that is heard.
  assert.deepEqual(firstTracks(film, { sound: 'ta' }), { audio: 2, words: { track: 6 } })
  assert.deepEqual(firstTracks(film, { words: 'fr' }), { audio: 1, words: { track: 5 } })
  assert.deepEqual(firstTracks(film, { sound: 'ta', words: 'en' }), { audio: 2, words: { track: 3 } })
  assert.deepEqual(firstTracks(film, { words: 'off' }), { audio: 1, words: { track: 4 } })
  assert.deepEqual(firstTracks({ ...film, subFiles: [{ n: 0, language: '' }] }), { audio: 1, words: { file: 0 } })
  const foreign = { audios: [{ index: 1, language: 'eng' }], subs: [{ index: 2, language: 'fra', forced: true }] }
  assert.deepEqual(firstTracks(foreign), { audio: 1, words: null })
  assert.deepEqual(firstTracks({ audios: [], subs: [{ index: 2, language: 'und', default: true }] }), { audio: null, words: { track: 2 } })
})
