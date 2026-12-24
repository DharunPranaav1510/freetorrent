import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AppError, canRun, forPage, fromEngine, isId, isIndexes, pageSettings } from '../src/guard.js'

test('23. only ids and file numbers get through', () => {
  assert.ok(isId('a'.repeat(40)))
  for (const bad of ['a'.repeat(39), 'A'.repeat(40), `${'a'.repeat(40)}\n`, '../'.repeat(13) + 'a', ['a'.repeat(40)], null, {}]) assert.ok(!isId(bad))
  assert.ok(isIndexes([0, 5]))
  for (const bad of [[-1], [1.5], [NaN], ['1'], [1e12], new Array(1_000_001).fill(0), { length: 0 }, 'x']) assert.ok(!isIndexes(bad))
})

test('23. the page can change its own settings and nothing else', () => {
  assert.deepEqual(pageSettings({ downLimit: '200', ratio: -1, log: true, dir: '/tmp' }), { downLimit: '200', ratio: -1, log: true, dir: '/tmp' })
  const tricky = JSON.parse('{"__proto__": {"dir": "/etc"}}')
  for (const bad of [null, [], 'x', { home: 'aa:bb' }, { constructor: 1 }, tricky, { log: 'yes' }, { dir: 5 }, { downLimit: '9'.repeat(33) }, { ratio: {} }]) assert.equal(pageSettings(bad), null)
})

test('23. technical text never reaches the page', () => {
  assert.deepEqual(forPage(new AppError('Choose at least one file.', 'noFiles')), { message: 'Choose at least one file.', code: 'noFiles', id: undefined })
  for (const err of [new TypeError("Cannot read properties of undefined (reading 'x')"), null, 'text', Object.assign(new Error('ENOENT: no such file, stat \'/Users/me/x\''), { code: 'ENOENT' })]) {
    assert.deepEqual(Object.keys(forPage(err)), ['message'])
    assert.doesNotMatch(forPage(err).message, /ENOENT|\/Users|undefined|text/)
  }
  const id = 'b'.repeat(40)
  assert.deepEqual(forPage(fromEngine({ message: 'Already there.', code: 'duplicate', id })), { message: 'Already there.', code: 'duplicate', id })
  assert.doesNotMatch(forPage(fromEngine({ message: "EACCES: permission denied, open '/Users/me'", code: 'EACCES' })).message, /Users/)
  assert.doesNotMatch(forPage(fromEngine({ message: 'x is not a function' })).message, /function/)
})

test('23. files that can run something are recognised', () => {
  for (const file of ['a.command', 'A.PKG', 'film.mp4.app', 'x.terminal', 'y.inetloc', 'setup.exe', 'z.Command ', 'i.dmg']) assert.ok(canRun(`/d/${file}`), file)
  for (const file of ['film.mkv', 'song.mp3', 'notes.txt', 'app', 'linux.iso', 'data.csv', 'photo.command.jpg']) assert.ok(!canRun(`/d/${file}`, 0o644), file)
  assert.ok(canRun('/d/install', 0o755), 'Terminal runs a program without an ending')
  assert.ok(!canRun('/d/film.mkv', 0o755), 'external disks mark every file this way')
})
