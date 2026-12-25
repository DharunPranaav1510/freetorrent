// Quitting and opening again, and what happens when something goes wrong.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { makeWorld, open, problem, sha, until } from './drive.js'

const skip = problem
let world, app, page, slow, done
before(async () => {
  if (skip) return
  world = await makeWorld()
  slow = await world.torrent('Slow.bin', randomBytes(5_000_000), { speed: 900_000 })
  done = await world.torrent('Done.bin', randomBytes(200_000))
  app = await open()
  page = app.page
})
after(async () => { await app?.close(); await world?.close() })
const again = async args => { await app.start(args); page = await app.list() }

test('app 40. closing the window keeps downloads going, and the Dock brings it back', { skip }, async () => {
  await app.add(done)
  await app.add(slow, { wait: false })
  await app.is('Slow.bin', 'downloading')
  await app.main(() => { electron.BrowserWindow.getAllWindows()[0].close() })
  assert.equal(await app.main(() => electron.BrowserWindow.getAllWindows()[0].isVisible()), false)
  await app.main(() => { electron.app.emit('activate', {}, false) })
  assert.equal(await app.main(() => electron.BrowserWindow.getAllWindows()[0].isVisible()), true)
  await app.is('Slow.bin', 'downloading')
})

test('app 41. quitting in the middle saves everything, and it goes on where it was', { skip }, async () => {
  await until(async () => /[1-4]\.\d MB of 5/.test((await app.row('Slow.bin')).text), 'some of it')
  const before = Date.now()
  assert.equal(await app.quit(), 0)
  assert.ok(Date.now() - before < 6000, 'quickly')
  await again()
  const row = await until(() => app.row('Slow.bin'), 'the list')
  assert.match((await app.is('Slow.bin', 'downloading')).text, /[1-4]\.\d MB of 5/, row.text)
  assert.equal((await app.row('Done.bin')).status, 'done', 'not checked or downloaded again')
  assert.equal(await page.sees('dialog[open]'), false, 'the question about the log isn’t asked twice')
})

test('app 42. after a crash it checks the files and goes on', { skip }, async () => {
  app.child.kill('SIGKILL')
  await app.ended
  await again()
  await app.is('Slow.bin', 'done', 30_000)
  assert.equal(sha(await fs.readFile(path.join(app.downloads, 'Slow.bin'))), sha(slow.files['Slow.bin']))
})

test('app 43. when the part that downloads stops, it starts again by itself', { skip }, async () => {
  const pid = await app.main(() => electron.app.getAppMetrics().find(one => one.type === 'Utility' && /node/i.test(one.serviceName ?? one.name ?? ''))?.pid)
  assert.ok(pid, 'the engine runs')
  process.kill(pid, 'SIGKILL')
  const next = await world.torrent('After.bin', randomBytes(150_000))
  await until(async () => (await app.main(() => electron.app.getAppMetrics().find(one => one.type === 'Utility' && /node/i.test(one.serviceName ?? one.name ?? ''))?.pid) ?? pid) !== pid, 'a new one')
  await app.is('Done.bin', 'done')
  await app.add(next)
})

test('app 44. a reloaded or crashed window comes back with the list', { skip }, async () => {
  await app.main(() => { electron.BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer() })
  await until(async () => (page = await app.list()) && (await app.rows()).length === 3, 'the list', 20_000)
})

test('app 45. links and films that open the app are not lost', { skip }, async () => {
  assert.equal(await app.quit(), 0)
  const late = await world.torrent('Late.bin', randomBytes(100_000))
  await again([late.magnet])
  await page.wait('dialog h2', 'Late.bin')
  await page.press('Download')
  await app.is('Late.bin', 'done')
})

test('app 46. a list that can’t be read is put aside, never deleted', { skip }, async () => {
  assert.equal(await app.quit(), 0)
  const data = path.join(app.home, 'Data')
  await fs.writeFile(path.join(data, 'state.json'), '{"version":1,"settings":{"dir"')
  await app.start()
  page = await app.list()
  await page.wait('dialog h2', 'Keep an anonymous log of your downloads?')
  await page.press('Don’t keep a log')
  await page.wait('#empty', 'Nothing downloading')
  assert.equal((await fs.readdir(data)).filter(name => name.startsWith('state.json.unreadable-')).length, 1)
  app.quiet()
})
