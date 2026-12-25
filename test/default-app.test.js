import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultApps, FORMATS } from '../src/default-app.js'
import { isMedia } from '../src/player/describe.js'

test('the player can play every format it offers to open', () => {
  for (const { id } of FORMATS) assert.ok(isMedia(`film.${id}`), id)
})

test('says which app opens each format', async () => {
  let asked = null
  const answer = JSON.stringify(FORMATS.map(({ id }) => id === 'mkv' ? { app: 'Undertow', ours: true } : { app: 'VLC', ours: false }))
  const list = await defaultApps('/Applications/Undertow.app', 'mkv', async args => { asked = args; return answer })
  assert.deepEqual(asked, ['/Applications/Undertow.app', 'mkv', ...FORMATS.map(({ id }) => id)])
  assert.deepEqual(list[0], { id: 'mkv', label: 'MKV films', app: 'Undertow', ours: true })
  assert.equal(list.filter(({ ours }) => ours).length, 1)
})

test('a Mac that doesn’t answer is an error', async () => {
  await assert.rejects(defaultApps('/x', '', async () => { throw new Error('no') }))
})
