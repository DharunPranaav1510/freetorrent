// The list: what a download can go through, the buttons, menu and keys on its
// line, the filters and the search, and the Downloaded page.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { exists, makeWorld, open, problem, sha, sleep, until } from './drive.js'

const skip = problem
let world, app, page, slow, second, tools, gone
const tab = name => page.click('.tab', name)
const names = async () => (await app.rows()).map(row => row.name)
const count = name => page.run('name => Number(find(".tab", name)[0].querySelector(".count").textContent)', name)

before(async () => {
  if (skip) return
  world = await makeWorld()
  slow = await world.torrent('Slow archive', { 'one.bin': randomBytes(4_000_000), 'two.bin': randomBytes(2_000_000), 'read me.txt': randomBytes(3000) }, { speed: 700_000 })
  second = await world.torrent('Second.bin', randomBytes(900_000))
  tools = await world.torrent('Tools', { 'notes.txt': randomBytes(4000), 'set up.sh': Buffer.from('#!/bin/sh\n'.repeat(300)) })
  gone = await world.torrent('Nobody has this', randomBytes(50_000), { speed: 0 })
  app = await open({ log: true })
  page = app.page
})
after(async () => { await app?.close(); await world?.close() })

test('app 10. a download shows its speed, pauses, goes on, and never starts twice', { skip }, async () => {
  await app.add(slow, { wait: false })
  await page.click('.row .name', 'Slow archive')
  await page.wait('.row.open .file', 'two.bin')
  const height = () => page.run('() => document.querySelector(".row.open .files").offsetTop')
  const before = await height()
  await until(async () => (await page.words('.row.open .speed-box')).join().includes('Fastest'), 'the graph')
  assert.ok(Math.abs(await height() - before) < 10, 'the files stay where they are when the graph starts') // Opening moves them a little.
  await page.click('.row.open .name', 'Slow archive')
  await page.gone('.row.open')
  await until(async () => /Downloading, .* left, from 1 seeder .* of 6\.0 MB, \d+% .*KB\/s/.test((await app.row('Slow archive')).text), 'the whole line')
  assert.equal(await app.main(() => stage.badge), '1', 'the Dock counts it')
  await app.tool('Slow archive', 'Pause')
  await app.is('Slow archive', 'paused')
  for (const title of ['Resume', 'Pause', 'Resume', 'Pause', 'Resume']) await app.tool('Slow archive', title)
  await app.is('Slow archive', 'downloading')
  await page.press('Pause all')
  await app.is('Slow archive', 'paused')
  await page.press('Resume all')
  await app.is('Slow archive', 'downloading')
  await app.menu('File', 'Pause All')
  await app.is('Slow archive', 'paused')
  await app.menu('File', 'Resume All')
  await app.is('Slow archive', 'downloading')
})

test('app 11. an open torrent shows its files, and unticked ones aren’t downloaded', { skip }, async () => {
  await page.click('.row .name', 'Slow archive')
  await page.wait('.row.open .file', 'All 3 files')
  await page.wait('.row.open .facts', 'Seeders 1 of 1')
  await page.picture('open-row')
  await page.click('.row.open .file .what', 'two.bin')
  // With the comma, because the line of one.bin ends with "of 4.0 MB" too.
  await until(async () => (await app.row('Slow archive')).text.includes('of 4.0 MB,'), 'less to download')
  await until(async () => !await exists(path.join(app.downloads, 'Slow archive', 'two.bin')), 'nothing left of the other one')
  await page.click('.row.open .file .what', 'two.bin')
  await until(async () => (await app.row('Slow archive')).text.includes('of 6.0 MB,'), 'all of it again')
  await app.is('Slow archive', 'done', 30_000)
  for (const [name, data] of Object.entries(slow.files)) assert.equal(sha(await fs.readFile(path.join(app.downloads, name))), sha(data), name)
})

test('app 12. every button and menu item on a line does what it says', { skip }, async () => {
  await app.add(tools)
  await until(() => app.main(() => stage.did.some(([what, , name]) => what === 'notification' && name === 'Tools')), 'the notification')
  await app.take()
  await app.tool('Tools', 'Show in Finder')
  await until(async () => (await app.main(() => stage.did.length)), 'Finder')
  assert.deepEqual(await app.take(), [['show', path.join(app.downloads, 'Tools')]])

  await page.click('.row .name', 'Tools')
  await page.click('.row.open .file:has([title="notes.txt"]) button')
  await until(async () => (await app.main(() => stage.did.length)), 'the file to open')
  assert.deepEqual(await app.take(), [['open', path.join(app.downloads, 'Tools', 'notes.txt')]])

  // The Mac asks first about a file that can run something. The first button is "Don't Open".
  const run = '.row.open .file:has([title="set up.sh"]) button'
  await page.click(run)
  await until(async () => (await app.main(() => stage.did.length)), 'the question')
  assert.equal((await app.take())[0][1].message, 'This file can install or run a program on your Mac. Open it?')
  await app.set({ answer: 1 })
  await page.click(run)
  await until(async () => (await app.main(() => stage.did.length)) > 1, 'the file to open')
  assert.deepEqual((await app.take())[1], ['open', path.join(app.downloads, 'Tools', 'set up.sh')])

  await page.click('.row .name', 'Tools', { button: 'right' })
  await page.wait('.menu')
  assert.deepEqual(await page.words('.menu button'), ['Pause sharing', 'Show in Finder', 'Copy magnet link', 'Upload to OneDrive', 'Remove'])
  await page.picture('menu')
  await page.press('Copy magnet link')
  await page.wait('.toast', 'Magnet link copied')
  assert.match(await app.main(() => electron.clipboard.readText()), new RegExp(`^magnet:\\?xt=urn:btih:${tools.id}&dn=Tools&tr=`))
})

test('app 13. the list works from the keyboard', { skip }, async () => {
  const at = () => page.run('() => document.activeElement.closest(".row")?.querySelector(".name").innerText')
  const [first, next] = await names()
  await page.run('() => document.querySelector(".row .name").focus()')
  await page.key('ArrowDown')
  assert.equal(await at(), next)
  await page.key('ArrowUp')
  assert.equal(await at(), first)
  await page.key('Shift+F10')
  await page.wait('.menu')
  await page.key('ArrowDown')
  assert.equal(await page.run('() => document.activeElement.innerText'), 'Show in Finder')
  await page.key('Escape')
  await page.gone('.menu')
  await page.key('Delete')
  await page.wait('dialog h2', 'Remove from the list?')
  assert.equal(await page.run('() => document.activeElement.innerText'), 'Keep files', 'the safe choice')
  await page.key('Escape')
  await page.gone('dialog[open]')
  assert.equal(await at(), first, 'and back to where it was')
})

test('app 14. filters count, and search looks inside them', { skip }, async () => {
  await app.add(second)
  await app.add(gone, { wait: false })
  await app.is('Nobody has this', 'finding')
  const counts = () => Promise.all(['All', 'Downloading', 'Finished', 'Paused', 'Downloaded'].map(count))
  await until(async () => (await counts()).join() === '4,1,3,0,0', 'the filters to count 4, 1, 3, 0 and 0')
  // Adding shows the new one once. After that the list goes by what is chosen here.
  const { id } = await app.row('Nobody has this')
  await tab('Finished')
  for (const command of ['pause', 'resume']) await page.run('(command, id) => window.undertow.call(command, id)', command, id)
  await sleep(400)
  assert.equal((await names()).length, 3, 'the filter stays as it was chosen')
  await tab('Downloading')
  assert.deepEqual(await names(), ['Nobody has this'])
  await tab('Paused')
  await page.wait('#none', 'Nothing is paused.')
  await tab('Finished')
  await page.fill('#find', 'SEC')
  assert.deepEqual(await names(), ['Second.bin'])
  await page.key('Escape')
  await until(async () => (await names()).length === 3, 'all that are finished')
  await app.menu('Edit', 'Find')
  assert.equal(await page.run('() => document.activeElement.id'), 'find')
  await page.run('() => document.activeElement.blur()')
  await tab('All')
})

test('app 15. finished torrents stay under Finished after Pause all', { skip }, async () => {
  await page.press('Pause all')
  await app.is('Nobody has this', 'paused')
  assert.deepEqual(await Promise.all(['Finished', 'Paused'].map(count)), [3, 1])
  await tab('Finished')
  assert.equal((await names()).length, 3)
  await tab('All')
  await page.press('Resume all')
  await app.is('Nobody has this', 'finding')
})

test('app 16. removing with Keep files moves it to Downloaded, and it can come back', { skip }, async () => {
  await app.tool('Second.bin', 'Remove')
  await page.press('Keep files')
  await page.wait('.toast', 'Moved to Downloaded')
  await until(async () => !(await names()).includes('Second.bin'), 'it to leave the list')
  await tab('Downloaded')
  assert.equal((await app.row('Second.bin')).text, 'Second.bin Saved in ~/Downloads 900 KB')
  await page.picture('downloaded')
  assert.deepEqual(await page.unnamed(), [])
  await app.tool('Second.bin', 'Put back in the list')
  await tab('All')
  await app.is('Second.bin', 'done')
  assert.equal(await count('Downloaded'), 0)
})

test('app 17. Downloaded forgets what was moved in Finder, and says when files are gone', { skip }, async () => {
  for (const name of ['Second.bin', 'Tools']) {
    await app.tool(name, 'Remove')
    await page.press('Keep files')
    await until(async () => !(await names()).includes(name), `${name} to leave`)
  }
  await fs.rename(path.join(app.downloads, 'Tools'), path.join(app.home, 'Desktop', 'Tools'))
  await tab('Downloaded')
  await until(async () => (await names()).join() === 'Second.bin', 'only the one that is still there')
  await fs.rm(path.join(app.downloads, 'Second.bin'))
  await app.tool('Second.bin', 'Put back in the list')
  await tab('All')
  const row = await app.is('Second.bin', 'error')
  assert.match(row.text, /The downloaded files are missing\. Try again to download them again\./)
  await app.tool('Second.bin', 'Try again')
  await app.is('Second.bin', 'done')
  assert.equal(sha(await fs.readFile(path.join(app.downloads, 'Second.bin'))), sha(second.files['Second.bin']))
})

test('app 18. Move files to Trash takes the files too, and nothing else', { skip }, async () => {
  await fs.writeFile(path.join(app.downloads, 'mine.txt'), 'mine')
  for (const name of ['Second.bin', 'Slow archive', 'Nobody has this']) {
    await app.tool(name, 'Remove')
    await page.press('Move files to Trash')
    await until(async () => !(await names()).includes(name), `${name} to go`)
  }
  await page.wait('#empty', 'Nothing downloading')
  await until(async () => (await fs.readdir(app.downloads)).join() === 'mine.txt', 'only my own file')
  assert.deepEqual((await fs.readdir(path.join(app.home, 'Trash'))).sort(), ['Second.bin', 'one.bin', 'read me.txt', 'two.bin'].sort())
  await sleep(200)
  app.quiet()
})
