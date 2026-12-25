// Plays every common kind of film and song in Undertow's real player window, and
// checks the picture, the colours, the sound, jumping, the end and full screen.
//
//   npx electron test/media/play.js [folder for the films] [only these names, with commas]
//
// The films are made by make.js the first time, which takes a few minutes. On
// Linux it needs a screen, or xvfb-run, and --no-sandbox when it runs as root.
// Pictures of the window go to pictures/media.

import { app, session } from 'electron'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const root = path.join(import.meta.dirname, '..', '..')
const given = process.argv.slice(process.argv.findIndex(arg => arg.endsWith('play.js')) + 1).filter(arg => !arg.startsWith('--'))
const folder = path.resolve(given[0] ?? path.join(os.tmpdir(), 'undertow-test-media'))
const pictures = path.join(root, 'pictures', 'media')
const MAC = process.platform === 'darwin'
const run = promisify(execFile)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

let win
/** Runs code in the player's page. */
const page = code => Promise.race([
  win.webContents.executeJavaScript(`(async () => { ${code} })()`, true),
  sleep(20_000).then(() => { throw new Error('the window doesn’t answer') })
])
const state = () => page('return test.state()')
const act = (name, value) => win.webContents.send('undertow', { type: 'command', name, value })

async function until (check, ms) {
  const end = Date.now() + ms
  for (;;) {
    const now = await state()
    if (check(now)) return now
    if (Date.now() > end) return null
    await sleep(50)
  }
}

/** The same moment straight from the file, as FFmpeg sees it. */
async function original (ffmpeg, file, { hdr, duration, video }, at) {
  const { width, height, colours } = video
  const steps = [
    hdr && 'zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=mobius,zscale=t=bt709:m=bt709:r=tv,format=yuv420p',
    // FFmpeg takes every film that doesn't say for an old one.
    `scale=64:36:flags=area${hdr || colours.matrix === 'gbr' ? '' : `:in_color_matrix=${colours.matrix === 'bt709' ? 'bt709' : 'bt601'}`}`,
    'format=rgba'
  ].filter(Boolean)
  // Read from the start where that is quick, because a jump isn't always exact.
  const whole = duration < 100 && width * height < 3e6
  const from = Math.max(0, at - 0.004).toFixed(4)
  if (whole) steps.unshift(`select=gte(t\\,${from})`)
  const { stdout } = await run(ffmpeg, ['-v', 'error', '-nostdin', ...(whole ? [] : ['-ss', from]), '-i', `file:${file}`, '-map', `0:${video.index}`, '-frames:v', '1', '-vf', steps.join(','), '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: 1e6, timeout: 60_000 })
  return stdout
}
/** How far two pictures of 64 by 36 are apart, from 0 to 255. Compared in blocks,
 *  because no two programs make a picture smaller in quite the same way. */
function difference (a, b) {
  const blocks = dots => {
    const sums = new Array(8 * 4 * 3).fill(0)
    for (let n = 0; n < 64 * 36; n++) for (let c = 0; c < 3; c++) sums[(Math.floor(n / 64 / 9) * 8 + Math.floor(n % 64 / 8)) * 3 + c] += dots[n * 4 + c] / 72
    return sums
  }
  const [one, other] = [blocks(a), blocks(b)]
  return one.reduce((sum, value, n) => sum + Math.abs(value - other[n]), 0) / one.length
}

async function check (name, special, tools) {
  const { copied = false, hdr = false, short = false, seconds = 0, tones = [440] } = special
  const file = path.join(folder, name)
  const bad = []
  const notes = []
  const began = Date.now()
  // Paused first, because a film that is opened has to start by itself.
  if (win && !win.isDestroyed()) await page('document.querySelector("#video").pause(); test.shown = 0; test.at = null; test.encoder = null; test.errors.length = 0; for (const dialog of document.querySelectorAll("dialog")) dialog.close(); return 1')
  win = await tools.openMedia([file])
  let item
  const known = () => item?.duration && (!seconds || Math.abs(item.duration - seconds) < 0.5)
  for (let n = 0; n < 40 && !known(); n++) { // The length can come a little later.
    if (n) await sleep(100)
    item = await page('return (await undertow.call("hello")).value.items.at(-1)')
  }
  if (!known()) bad.push(`says it is ${item.duration} seconds long`)
  const film = item.kind === 'video'
  const first = await until(now => now.dialog || now.button === 'retry' || (now.ready > 2 && now.at > 0.02 && !now.seeking && (!film || now.shown > 0)), 30_000)
  if (!first) return { bad: [`didn’t start: ${JSON.stringify(await state())}`], notes }
  if (first.dialog) return { bad: [first.dialog], notes }
  notes.push(`started after ${Date.now() - began} ms`)

  const looks = async when => {
    if (!film || short) return
    const seen = await page('return test.picture()')
    if (!seen) return bad.push(`${when}: no picture`)
    const off = difference(seen.dots, await original(tools.ffmpeg, file, { hdr, duration: item.duration, video: item.videos[0] }, seen.at))
    notes.push(`${when} ${off.toFixed(1)}`)
    // HDR is made to fit an ordinary screen in more than one good way, and
    // so is a picture of a few dots made larger.
    if (off > (hdr ? 30 : item.videos[0].width < 64 ? 15 : 6)) bad.push(`${when}: the picture at ${seen.at.toFixed(2)} isn’t the film’s (${off.toFixed(1)} off)`)
  }
  const sounds = async (wanted, when) => {
    let heard
    for (let n = 0; n < 40; n++) { // The old sound plays on until the new one is there.
      heard = await page('return test.tone()')
      if (wanted ? Math.abs(heard - wanted) < 25 : !heard) return
      await sleep(100)
    }
    bad.push(`${when}: heard ${heard} Hz instead of ${wanted}`)
  }

  if (!short) {
    if (special.late) await until(now => now.at > special.late, 5000)
    await sounds(tones[0] ?? 0, 'sound')
    const a = await state()
    const then = performance.now()
    await sleep(1000)
    const b = await state()
    const speed = (b.at - a.at) / ((performance.now() - then) / 1000)
    const fine = speed > 0.85 && speed < 1.15
    if (!fine) (special.heavy && !tools.chip ? notes : bad).push(`plays at ${speed.toFixed(2)} times its speed`)
    if (film && item.videos[0].fps > 2) notes.push(`${b.shown - a.shown} pictures a second`)
    for (const [n, hertz] of tones.entries()) {
      if (n === 0) continue
      act('audioTrack')
      await sounds(hertz, `sound track ${n + 1}`)
    }
  }
  const encoder = await page('return test.encoder ?? null')
  if (encoder) notes.push(encoder)
  const able = film && await page(`return MediaSource.isTypeSupported(${JSON.stringify(item.videos[0].mime ?? '')})`)
  if (copied === 'maybe' && !able) notes.push('this computer can’t show it as it is')
  if ((copied === true || (copied === 'maybe' && able)) && encoder !== 'copy') bad.push(`was re-encoded by ${encoder}`)
  if (MAC && film && encoder === 'libx264') bad.push('the Mac’s chip wasn’t used')

  await page('document.querySelector("#video").pause(); return 1')
  await sleep(100)
  await looks('start')
  if (!short) {
    for (const [when, to] of [['middle', item.duration / 2], ['back', item.duration / 5]]) {
      const then = Date.now()
      act('goto', to)
      await sleep(50)
      const there = await until(now => !now.seeking && now.ready > 1 && !now.waiting, 20_000)
      notes.push(`${Date.now() - then} ms`)
      if (!there || Math.abs(there.at - to) > 0.5) { bad.push(`${when}: asked for ${to.toFixed(1)}, got ${(there ?? await state()).at.toFixed(1)}`); break }
      // The new picture can come a moment after the time.
      if (film) await until(now => Math.abs(now.shownAt - to) < 0.5, 5000)
      await looks(when)
    }
    if (film) await fs.writeFile(path.join(pictures, `${name}.png`), (await win.webContents.capturePage()).toPNG())
    act('goto', item.duration - 1)
  }
  await page('document.querySelector("#video").play().catch(() => {}); return 1')
  if (!await until(now => now.button === 'retry' || now.dialog, 20_000)) bad.push(`never ended: ${JSON.stringify(await state())}`)
  act('play') // From the start again.
  if (!await until(now => !now.paused && now.button !== 'retry' && now.at < item.duration, 10_000)) bad.push('didn’t play again after the end')
  bad.push(...(await page('return test.errors')))
  const { dialog } = await state()
  if (dialog) bad.push(dialog)
  return { bad, notes }
}

/** One picture on and back at both ends of a film, and sound moved both ways. */
async function steps (tools) {
  const bad = []
  win = await tools.openMedia([path.join(folder, 'mp4 h264 aac.mp4')])
  await until(now => now.ready > 2 && now.at > 0.1 && now.shown > 0, 20_000)
  await page('document.querySelector("#video").pause(); return 1')
  const step = async (to, name, low, high, times = 1) => {
    act('goto', to)
    await sleep(100)
    await until(now => !now.seeking && !now.waiting && Math.abs(now.shownAt - to) < 0.05, 10_000)
    for (let n = 0; n < times; n++) {
      act(name)
      await sleep(200)
      await until(now => !now.seeking && !now.waiting, 10_000)
      await sleep(400) // At the last picture it waits a moment for another one.
    }
    const at = await page('return test.at')
    if (at < low || at > high) bad.push(`${name} from ${to} shows the picture of ${at?.toFixed(3)}`)
  }
  await step(0, 'frameBack', -0.001, 0.001)
  await step(0, 'frame', 0.039, 0.041)
  await step(5.02, 'frameBack', 4.95, 4.97)
  await step(9.9, 'frame', 9.95, 9.97, 4) // Two to the last one, and it stays there.
  await page('document.querySelector("#video").currentTime = 4; document.querySelector("#video").play(); return 1')
  for (const [name, times] of [['audioDelayUp', 6], ['audioDelayDown', 12]]) {
    for (let n = 0; n < times; n++) { act(name); await sleep(20) }
    await sleep(300)
    const { at } = await state()
    if (!await until(now => now.at > at + 0.5 && !now.waiting, 10_000)) bad.push(`stood still after ${name}: ${JSON.stringify(await state())}`)
    else if (await page('return test.tone()') < 400) bad.push(`no sound after ${name}`)
  }
  return bad
}

/** In and out of full screen, and closing the window in it, which once took the app down. */
async function fullScreen (tools) {
  const bad = []
  const wait = async full => { for (let n = 0; n < 100 && win.isFullScreen() !== full; n++) await sleep(100); await sleep(700); return win.isFullScreen() === full }
  win = await tools.openMedia([path.join(folder, 'mkv hevc.mkv')])
  await until(now => now.ready > 2 && now.at > 0.1, 20_000)
  for (const full of [true, false, true]) {
    act('fullscreen')
    if (!await wait(full)) return [`didn’t ${full ? 'go to' : 'leave'} full screen`]
    const { shown } = await state()
    // A Mac without a chip for HEVC can take half a second for each picture of this film.
    if (!await until(now => now.shown > shown, 5000)) bad.push(`the picture stood still ${full ? 'in' : 'after'} full screen`)
  }
  await fs.writeFile(path.join(pictures, 'full screen.png'), (await win.webContents.capturePage()).toPNG())
  win.close()
  for (let n = 0; n < 100 && !win.isDestroyed(); n++) await sleep(100)
  if (!win.isDestroyed()) bad.push('the window didn’t close in full screen')
  return bad
}

app.on('window-all-closed', () => {})
app.setPath('userData', path.join(os.tmpdir(), `undertow-test-${process.pid}`)) // Before the player looks for its settings there.
const { openMedia, registerPlayer } = await import('../../src/player/main.js')
const { findTools, runningCount } = await import('../../src/player/ffmpeg.js')
const { KINDS, makeAll } = await import('./make.js')
app.whenReady().then(async () => {
  let failed = 0
  const tell = (name, bad, notes = []) => {
    if (bad.length) failed++
    console.log(`${bad.length ? '✗' : '✓'} ${name}${notes.length ? ` (${notes.join(', ')})` : ''}${bad.map(words => `\n    ${words}`).join('')}`)
  }
  try {
    const names = given[1]?.split(',') ?? Object.keys(KINDS)
    await makeAll(folder, names)
    await fs.mkdir(pictures, { recursive: true })
    session.fromPartition('player').registerPreloadScript({ type: 'frame', filePath: path.join(import.meta.dirname, 'listen.cjs') })
    registerPlayer()
    const tools = { openMedia, ffmpeg: findTools().ffmpeg }
    // A computer that shows HEVC by itself has a video chip.
    win = await openMedia([path.join(folder, names[0])])
    tools.chip = await page('return MediaSource.isTypeSupported(\'video/mp4; codecs="hvc1.1.6.L120.B0"\')')
    console.log(`This computer can${tools.chip ? '' : '’t'} show HEVC by itself`)
    for (const name of names) {
      const { bad, notes } = await check(name, KINDS[name][1], tools).catch(err => ({ bad: [err.message], notes: [] }))
      tell(name, bad, notes)
    }
    if (!given[1] || names.includes('mp4 h264 aac.mp4')) tell('step by step', await steps(tools).catch(err => [err.message]))
    if (MAC && !given[1]) tell('full screen', await fullScreen(tools).catch(err => [err.message]))
    if (win && !win.isDestroyed()) win.close()
    await sleep(500)
    tell('nothing left running', runningCount() ? [`${runningCount()} FFmpegs`] : [])
    console.log(failed ? `${failed} went wrong` : 'All fine')
  } catch (err) {
    failed++
    console.log(err.stack)
  }
  await fs.rm(app.getPath('userData'), { recursive: true, force: true }).catch(() => {})
  app.exit(failed ? 1 : 0)
})
