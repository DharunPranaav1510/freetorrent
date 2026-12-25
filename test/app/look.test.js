// What everything looks like when there is little room, and the water that can be
// played with. What it should look like is checked in design.test.js.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { makeWorld, open, problem, sleep, until } from './drive.js'

const skip = problem
let world, app, page
const reduceMotion = on => page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] })
before(async () => {
  if (skip) return
  world = await makeWorld()
  app = await open()
  page = app.page
  await reduceMotion(false) // Some computers in the cloud have it on.
})
after(async () => { await app?.close(); await world?.close() })

/** How many dots of a small copy of the water change in a short while. */
const moves = async () => {
  const look = () => page.run(`() => {
    const pen = Object.assign(document.createElement('canvas'), { width: 200, height: 60 }).getContext('2d')
    pen.drawImage(document.querySelector('#wave'), 0, 0, 200, 60)
    return [...pen.getImageData(0, 0, 200, 60).data].filter((value, i) => i % 4 === 3)
  }`)
  const before = await look()
  await sleep(150)
  const now = await look()
  return now.filter((value, i) => Math.abs(value - before[i]) > 40).length
}

test('app 60. the water rests, moves when it is touched, and settles again', { skip }, async () => {
  await until(async () => (await moves()) === 0, 'the water to rest', 20_000)
  const { x, y } = await page.spot('#wave')
  await page.clickAt(x, y)
  await until(async () => (await moves()) > 5, 'a splash', 3000)
  await page.picture('water')
  await until(async () => (await moves()) === 0, 'the water to rest', 20_000)
})

test('app 61. with Reduce Motion the water keeps still', { skip }, async () => {
  await reduceMotion(true)
  const { x, y } = await page.spot('#wave')
  await page.clickAt(x, y)
  for (let i = 0; i < 5; i++) assert.equal(await moves(), 0)
  await reduceMotion(false)
})

/** What is cut off, pushed out of the window or can't be named. */
const wrong = () => page.run(`() => {
  const place = [...document.querySelectorAll('dialog[open]')].at(-1)
  const box = place?.getBoundingClientRect()
  return [
    ...(document.documentElement.scrollWidth > innerWidth ? ['the page is wider than the window'] : []),
    ...(box && (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) ? ['the dialog is bigger than the window'] : []),
    ...[...(place ?? document).querySelectorAll('*')].filter(el => el.checkVisibility() && el.scrollWidth > el.clientWidth + 1 && ['auto', 'scroll'].includes(getComputedStyle(el).overflowX)).map(el => el.className + ' scrolls sideways'),
    ...[...(place ?? document).querySelectorAll('button')].filter(el => el.checkVisibility()).filter(el => { const { left, right } = el.getBoundingClientRect(); return left < 0 || right > innerWidth }).map(el => el.innerText + ' is outside')
  ]
}`)
const fits = async name => {
  await sleep(300)
  await page.picture(`small-${name}`)
  assert.deepEqual(await wrong(), [], name)
  assert.deepEqual(await page.unnamed(), [], name)
}

test('app 62. the smallest window shows every dialog whole, with a name for every button', { skip }, async () => {
  await app.main(() => {
    const window = stage.list()
    window.setSize(300, 200) // It can’t be this small.
    window.setSize(...window.getMinimumSize())
  })
  await until(() => page.run('() => innerWidth <= 620 && innerHeight <= 420'), 'the small window')
  assert.ok(await page.run('() => innerWidth >= 600 && innerHeight >= 380'))
  await fits('empty')

  const long = 'A very long name for a torrent that nobody could ever read in one go because it never seems to end 2160p'
  const many = await world.torrent(long, Object.fromEntries(Array.from({ length: 40 }, (all, i) => [`Folder ${i % 4}/${long} ${i}.bin`, randomBytes(3000)])))
  await app.link(many.magnet)
  await page.wait('dialog h2', long)
  await fits('confirm')
  await page.press('Download')
  await app.is(long, 'done')
  await fits('list')
  await page.click('.row .name', long)
  await page.wait('.row.open .file')
  await fits('open')
  await page.click('.row .name', long)

  await page.press('Add torrent')
  await page.fill('dialog input', 'nonsense')
  await page.key('Enter')
  await page.wait('dialog .notice')
  await fits('add')
  await page.key('Escape')
  await page.press('Settings')
  await fits('settings')
  await page.run('() => find("dialog .setting").at(-1).scrollIntoView()')
  await fits('settings-end')
  await page.press('Done')
  for (const name of ['Personal', 'A company with a name that is much too long for any button']) await fs.mkdir(path.join(app.home, 'Library', 'CloudStorage', `OneDrive-${name}`), { recursive: true })
  await app.tool(long, 'Upload to OneDrive')
  await page.wait('dialog h2', 'Which OneDrive?')
  await fits('onedrive')
  await page.press('Cancel')
  await app.tool(long, 'Remove')
  await fits('remove')
  await page.press('Cancel')
  app.quiet()
})
