// Upload to OneDrive. Undertow only copies into the folder that Microsoft's app
// keeps in step, so an ordinary folder with the same name is enough here.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { exists, makeWorld, open, problem, sha, until } from './drive.js'

const skip = problem
let world, app, page, film, big, cloud
const drive = name => path.join(app.home, 'Library', 'CloudStorage', `OneDrive-${name}`)

before(async () => {
  if (skip) return
  world = await makeWorld()
  film = await world.torrent('Our film', { 'film.bin': randomBytes(400_000), 'extras/notes.txt': randomBytes(2000) })
  big = await world.torrent('Big.bin', Buffer.alloc(600_000_000, 'undertow '))
  app = await open()
  page = app.page
  await app.add(film)
})
after(async () => { await app?.close(); await world?.close() })

test('app 30. without OneDrive it says what to do', { skip }, async () => {
  await app.tool('Our film', 'Upload to OneDrive')
  await page.wait('dialog p', 'OneDrive isn’t set up on this Mac. Open Microsoft’s OneDrive app, sign in, and try again.')
  await page.press('OK')
  await page.gone('dialog[open]')
})

test('app 31. a copy goes into OneDrive, and nothing there is replaced', { skip }, async () => {
  cloud = drive('Personal')
  await fs.mkdir(cloud, { recursive: true })
  for (const [title, folder] of [['Upload to OneDrive', 'Our film'], ['Upload to OneDrive again', 'Our film 2']]) {
    await app.tool('Our film', title)
    await until(() => exists(path.join(cloud, 'Undertow', folder, 'extras', 'notes.txt')), folder)
    await until(async () => (await app.row('Our film')).tools.includes('Upload to OneDrive again'), 'the copy to end')
    assert.equal(sha(await fs.readFile(path.join(cloud, 'Undertow', folder, 'film.bin'))), sha(film.files['Our film/film.bin']))
  }
  await page.wait('.toast', 'Copied. OneDrive uploads it from here')
  await page.picture('onedrive')
  const did = (await app.take()).filter(([what]) => what === 'start')
  assert.deepEqual(did[0], ['start', 'OneDrive'], 'Microsoft’s app is woken')
  await page.click('.toast button', 'Show')
  const [, shown] = await until(async () => (await app.take()).find(([what]) => what === 'show'), 'Finder')
  assert.match(shown, /OneDrive-Personal\/Undertow\/Our film( 2)?$/)
})

test('app 32. with two accounts it asks which one', { skip }, async () => {
  await fs.mkdir(drive('Contoso Ltd'), { recursive: true })
  await app.tool('Our film', 'Upload to OneDrive again')
  await page.wait('dialog h2', 'Which OneDrive?')
  assert.deepEqual(await page.words('dialog button'), ['Contoso Ltd', 'Personal', 'Cancel'])
  await page.press('Contoso Ltd')
  await until(() => exists(path.join(drive('Contoso Ltd'), 'Undertow', 'Our film', 'film.bin')), 'the copy')
  await fs.rm(drive('Contoso Ltd'), { recursive: true })
})

test('app 33. a copy can be stopped, and leaves nothing half done', { skip }, async () => {
  await app.link(big.magnet)
  await page.wait('dialog h2', 'Big.bin')
  await page.press('Download')
  await app.is('Big.bin', 'done', 60_000).catch(async err => { throw new Error(`${err.message}. Its line says: ${(await app.row('Big.bin')).text}`) })
  await app.set({ farDisk: true })
  await app.tool('Big.bin', 'Upload to OneDrive')
  await until(async () => (await app.row('Big.bin')).tools.includes('Stop copying to OneDrive'), 'the stop button', 3000)
  await app.tool('Big.bin', 'Stop copying to OneDrive')
  await until(async () => (await app.row('Big.bin')).tools.includes('Upload to OneDrive'), 'it to stop')
  await until(async () => !(await fs.readdir(path.join(cloud, 'Undertow'))).some(name => /Big/.test(name)), 'nothing left')
  assert.equal(await page.sees('dialog[open]'), false, 'stopping isn’t an error')
  app.quiet()
})
