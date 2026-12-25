// The first launch, and every way to add a torrent.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { exists, makeWorld, open, problem, sha, until } from './drive.js'

const skip = problem
let world, app, page, park, note, songs
const title = () => page.words('dialog h2').then(all => all[0])

before(async () => {
  if (skip) return
  world = await makeWorld()
  park = await world.torrent('Park map', { 'map.pdf': randomBytes(300_000), 'photos/oak.jpg': randomBytes(90_000), 'photos/lake.jpg': randomBytes(60_000) })
  note = await world.torrent('note.txt', randomBytes(40_000))
  songs = await world.torrent('Songs', { 'one.txt': randomBytes(20_000), 'two.txt': randomBytes(30_000) })
  app = await open({ log: null })
  page = await app.list()
})
after(async () => { await app?.close(); await world?.close() })

test('app 1. the first launch asks one question, and Escape means no', { skip }, async () => {
  await page.wait('dialog h2', 'Keep an anonymous log of your downloads?')
  await page.picture('first-launch')
  await page.key('Escape')
  await page.gone('dialog[open]')
  await until(async () => (await app.saved()).settings.log === false, 'the answer to be saved')
  await page.wait('#empty', 'Nothing downloading')
  await page.picture('empty')
  assert.deepEqual(await page.unnamed(), [])
})

test('app 2. a wrong link is explained, and the dialog stays open', { skip }, async () => {
  await page.press('Add torrent')
  assert.equal(await page.run('() => find("button", "Continue")[0].disabled'), true, 'nothing to continue with yet')
  for (const [typed, words] of [
    ['hello', 'That isn’t a magnet link. It should start with magnet:?'],
    ['magnet:?xt=urn:btih:123', 'That magnet link is incomplete. Copy the whole link and try again.'],
    ['magnet:?xt=urn:btmh:1220caf1e1c30e81cb361b9ee167c4aa64228a7fa4fa9f6105232b28ad099f3a302e', 'This link is for a v2-only torrent, which this app can’t open yet.']
  ]) {
    await page.fill('dialog input', typed)
    await page.key('Enter')
    await page.wait('dialog .notice', words)
  }
  await page.picture('add-error')
  await page.press('Cancel')
  await page.gone('dialog[open]')
})

test('app 3. a link shows its files, and only the ticked ones are downloaded', { skip }, async () => {
  await app.menu('File', 'Add Magnet Link…')
  await page.click('dialog input')
  await page.paste(park.magnet)
  await page.press('Continue')
  await page.wait('dialog .file', 'All 3 files')
  await page.wait('dialog .sub', '450 KB to download')
  await page.picture('confirm')
  assert.deepEqual(await page.unnamed(), [])

  await page.click('dialog .file', 'All 3 files')
  await page.wait('dialog .sub', 'Nothing to download')
  assert.equal(await page.run('() => find("button", "Download")[0].disabled'), true)
  await page.click('dialog .file', 'photos/oak.jpg')
  await page.wait('dialog .sub', '90 KB to download')

  await app.set({ choose: [path.join(app.home, 'Desktop')] })
  await page.press('Change')
  await page.wait('dialog .save-to', 'Save to ~/Desktop')
  await page.press('Download')
  await app.is('Park map', 'done')
  await page.wait('.toast', 'Finished: Park map')
  assert.equal(sha(await fs.readFile(path.join(app.home, 'Desktop', 'Park map', 'photos', 'oak.jpg'))), sha(park.files['Park map/photos/oak.jpg']))
  assert.equal(await exists(path.join(app.home, 'Desktop', 'Park map', 'map.pdf')), false, 'the rest leaves nothing behind')
  assert.deepEqual((await app.take()).at(-1), ['notification', 'Download finished', 'Park map'])
  await page.picture('finished')
})

test('app 4. the same torrent again opens the one in the list, also when a search hides it', { skip }, async () => {
  await page.fill('#find', 'zzz')
  await page.wait('#none', 'Nothing matches “zzz”.')
  await page.run('() => document.activeElement.blur()')
  await page.paste(park.magnet)
  await page.wait('dialog p', 'That torrent is already in your list.')
  await page.press('OK')
  await page.gone('dialog[open]')
  await page.wait('.row.open .name', 'Park map')
  assert.equal(await page.run('() => document.querySelector("#find").value'), '')
})

test('app 5. several links pasted together are asked about one by one', { skip }, async () => {
  await page.paste(`${note.magnet}\n${songs.magnet}`)
  await until(async () => await title() === 'note.txt', 'the first')
  await page.wait('dialog .sub', '40 KB to download')
  await page.press('Download')
  await until(async () => await title() === 'Songs', 'the second')
  await page.press('Cancel')
  await page.gone('dialog[open]')
  await app.is('note.txt', 'done')
  assert.equal(await app.row('Songs'), undefined)
})

test('app 6. torrent files open from the menu, by dropping them and from Finder', { skip }, async () => {
  const broken = path.join(app.home, 'broken.torrent')
  await fs.writeFile(broken, '<html>Not found</html>')
  await app.set({ choose: [broken] })
  await app.menu('File', 'Open Torrent File…')
  await page.wait('dialog p', 'That file isn’t a valid torrent.')
  await page.press('OK')
  await page.gone('dialog[open]')

  await app.menu('File', 'Open Torrent File…') // And Cancel.
  assert.equal((await app.take()).filter(([what]) => what === 'choose').length, 2)
  assert.equal(await page.sees('dialog[open]'), false)

  await page.drop(broken, songs.file)
  await page.wait('dialog p', 'That file isn’t a valid torrent.')
  await page.press('OK')
  await until(async () => await title() === 'Songs', 'the good one after the broken one')
  await page.press('Cancel')
  await page.gone('dialog[open]')

  await app.file(songs.file)
  await until(async () => await title() === 'Songs', 'the confirm window')
  await page.press('Download')
  await app.is('Songs', 'done')
})

test('app 7. a taken name is said, and nothing is overwritten', { skip }, async () => {
  const mine = path.join(app.downloads, 'Park map')
  await fs.mkdir(mine)
  await fs.writeFile(path.join(mine, 'map.pdf'), 'my own map')
  await app.tool('Park map', 'Remove')
  await page.press('Move files to Trash')
  await until(async () => !await app.row('Park map'), 'it to go')
  await app.link(park.magnet)
  await page.wait('dialog .reuse', 'Something with this name is already there.')
  await page.picture('name-taken')
  await page.press('Download')
  await app.is('Park map', 'done')
  assert.equal(await fs.readFile(path.join(mine, 'map.pdf'), 'utf8'), 'my own map')
  assert.equal(sha(await fs.readFile(path.join(app.downloads, 'Park map 2', 'map.pdf'))), sha(park.files['Park map/map.pdf']))
  app.quiet()
})
