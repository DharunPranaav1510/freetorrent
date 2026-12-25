// Every setting, the anonymous log, and sending to others only at home.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { exists, makeWorld, open, problem, sleep, until } from './drive.js'

const skip = problem
const LABEL = 'dialog .setting'
let world, app, page, song, slow
const setting = async () => (await app.saved()).settings
const saves = (key, value) => until(async () => (await setting())[key] === value, `${key} to be ${value}`)
const says = async (name, words) => until(async () => (await page.words(LABEL)).some(line => line.startsWith(name) && line.includes(words)), `“${name}” to say “${words}”`)

before(async () => {
  if (skip) return
  world = await makeWorld()
  song = await world.torrent('Song.bin', randomBytes(1_200_000))
  slow = await world.torrent('Slow.bin', randomBytes(6_000_000))
  app = await open()
  page = app.page
})
after(async () => { await app?.close(); await world?.close() })

test('app 20. numbers are kept within what makes sense', { skip }, async () => {
  await app.menu('Undertow', 'Settings…')
  await page.wait('dialog h2', 'Settings')
  await page.picture('settings')
  assert.deepEqual(await page.unnamed(), [])
  const inputs = await page.run('() => find("dialog input[type=number]").map(el => el.ariaLabel ?? el.labels[0]?.innerText.split("\\n")[0])')
  assert.deepEqual(inputs, ['Download limit', 'Upload limit', 'Downloads at once'])
  for (const [i, key, all] of [[0, 'downLimit', [['250', 250], ['-5', 0], ['99999999999', 10_000_000], ['', 0]]], [1, 'upLimit', [['100', 100], ['0', 0]]], [2, 'maxActive', [['0', 1], ['50', 20], ['4', 4]]]]) {
    for (const [typed, value] of all) {
      await page.run('i => { const el = find("dialog input[type=number]")[i]; el.focus(); el.select() }', i)
      await page.key('Backspace')
      await page.type(typed)
      await page.key('Tab')
      await until(async () => (await setting())[key] === value && Number(await page.run('i => find("dialog input[type=number]")[i].value', i)) === value, `${key} ${JSON.stringify(typed)} to become ${value}`)
    }
  }
})

test('app 21. switches, the folder, sharing and magnet links are saved', { skip }, async () => {
  for (const [name, key] of [['Only send to others at home', 'careful'], ['Ask the router to open ports', 'router'], ['Keep the Mac awake while downloading', 'awake']]) {
    await page.click(LABEL, name)
    await saves(key, false)
    await page.click(LABEL, name)
    await saves(key, true)
  }
  const music = path.join(app.home, 'Music')
  await app.set({ choose: [music] })
  await page.press('Change')
  await saves('dir', music)
  await says('Download folder', '~/Music')
  await app.set({ choose: [app.downloads] })
  await page.press('Change')
  await saves('dir', app.downloads)
  await page.run('() => { const el = find("dialog select")[0]; el.value = "2"; el.dispatchEvent(new Event("change", { bubbles: true })) }')
  await saves('ratio', 2)
  await page.run('() => { const el = find("dialog select")[0]; el.value = "1"; el.dispatchEvent(new Event("change", { bubbles: true })) }')
  await saves('ratio', 1)
  await says('Magnet links', 'They open with another app')
  await page.press('Open them with Undertow')
  await says('Magnet links', 'They open with Undertow')
  await page.press('Done')
  await page.gone('dialog[open]')
})

test('app 22. nothing is sent until the home network is set, then only there and plugged in', { skip }, async () => {
  await app.add(song)
  const line = async words => until(async () => (await app.row('Song.bin')).text.includes(words), `“${words}”`)
  await line('Downloaded. Set your home network in Settings to share it')
  await song.leave()
  const taker = await world.taker(song, { downloadLimit: 150_000 })
  await sleep(1500)
  assert.equal(taker.downloaded, 0)

  await page.press('Settings')
  await says('Home network', 'Not set, so nothing is sent yet')
  await page.press('Use this network')
  await says('Home network', 'You’re on it now')
  await page.press('Done')
  await line('Sharing with 1 leecher')
  await until(() => taker.downloaded > 0, 'someone to get some of it')
  await page.picture('sharing')

  await app.set({ battery: true })
  await line('Downloaded. Shares when your Mac is plugged in')
  await sleep(500)
  const before = taker.downloaded
  await app.set({ network: { router: 'aa:aa:aa:aa:aa:aa', address: '10.0.0.7' } })
  await line('Downloaded. Shares when you’re on your home network and plugged in')
  await app.set({ battery: false })
  await line('Downloaded. Shares when you’re on your home network')
  await sleep(1000)
  assert.equal(taker.downloaded, before, 'not one byte while away')
  await page.press('Settings')
  await says('Home network', 'You’re on a different network')
  await app.set({ network: null })
  await says('Home network', 'Not connected to a network right now')
  await page.press('Done')
  await app.set({ network: { router: 'f0:09:0d:12:34:56', address: '192.168.68.53' } })
  await until(() => taker.downloaded > before, 'more of it, back at home')
  await line('Song.bin Downloaded 1.2 MB')
  assert.ok((await app.row('Song.bin')).tools.includes('Share again'), 'sent back as much as it got')
})

test('app 23. the speed limit holds, and the queue waits its turn', { skip }, async () => {
  await page.press('Settings')
  for (const [i, typed] of [[0, '300'], [2, '1']]) {
    await page.run('i => { const el = find("dialog input[type=number]")[i]; el.focus(); el.select() }', i)
    await page.type(typed)
    await page.key('Tab')
  }
  await saves('maxActive', 1)
  await page.press('Done')
  const next = await world.torrent('Next.bin', randomBytes(100_000))
  await app.add(slow, { wait: false })
  await app.add(next, { wait: false })
  await app.is('Slow.bin', 'downloading')
  await app.is('Next.bin', 'queued')
  await sleep(6000)
  const speed = Number((await app.row('Slow.bin')).text.match(/(\d+) KB\/s/)[1])
  assert.ok(speed > 200 && speed < 360, `${speed} KB a second, with a limit of 300`)
  await app.tool('Slow.bin', 'Pause')
  await app.is('Next.bin', 'sharing')
  await app.tool('Slow.bin', 'Remove')
  await page.press('Move files to Trash')
})

test('app 24. the anonymous log is only kept when it is switched on, and holds no names', { skip }, async () => {
  const file = path.join(app.home, 'Data', 'download-log.csv')
  assert.equal(await exists(file), false, 'the first answer was no')
  await page.press('Settings')
  await page.click(LABEL, 'Keep an anonymous log')
  await saves('log', true)
  await page.press('Done')
  const secret = await world.torrent('Private name.bin', randomBytes(123_457))
  await app.add(secret)
  await page.press('Settings')
  await says('Download log', 'on this Mac only')
  await until(async () => /\nfinish,[0-9a-f]{8},/.test(await fs.readFile(file, 'utf8')), 'the line about the end of it')
  const text = await fs.readFile(file, 'utf8')
  assert.match(text, /^event,download,started/)
  for (const clue of ['Private', secret.id, '127.0.0.1', '123457', '0.123457', app.home]) assert.equal(text.includes(clue), false, clue)

  await app.take()
  await page.press('Show')
  await until(async () => (await app.main(() => stage.did.length)), 'the log to open')
  assert.deepEqual(await app.take(), [['open', file]])
  const copy = path.join(app.home, 'Desktop', 'my log.csv')
  await app.set({ choose: [copy] })
  await page.press('Export')
  await until(() => exists(copy), 'the copy')
  assert.equal(await fs.readFile(copy, 'utf8'), await fs.readFile(file, 'utf8'))
  await page.press('Delete')
  await says('Download log', 'Empty')
  assert.equal(await exists(file), false)
  await page.click(LABEL, 'Keep an anonymous log')
  await saves('log', false)
})

test('app 25. Films and music asks the Mac, one kind at a time', { skip }, async () => {
  await app.main(() => { Object.defineProperty(electron.app, 'isPackaged', { value: true }) }) // Only an installed app can open them.
  await page.press('Done')
  await page.press('Settings')
  await page.press('Choose which films and music open with Undertow')
  await says('MKV films', 'Opens with VLC')
  await page.picture('films-and-music')
  await page.press('Open MKV films with Undertow')
  await says('MKV films', 'Opens with Undertow')
  assert.equal(await page.sees('button', 'Open MKV films with Undertow'), false)
  await app.set({ saysYes: false })
  await page.press('Open MP4 films with Undertow')
  await page.wait('dialog .notice', 'MP4 films still open with another app.')
  await says('MP4 films', 'Opens with QuickTime Player')
  await page.key('Escape', 'Escape')
  await page.gone('dialog[open]')
  app.quiet()
})
