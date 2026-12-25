// Installs the disk image in dist and uses Undertow the way a person would, on a
// Mac nobody works on. It replaces Undertow in Applications and its list, so it
// only runs on GitHub's Macs.

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { Server } from 'bittorrent-tracker'
import createTorrent from 'create-torrent'
import WebTorrent from 'webtorrent'

if (process.platform !== 'darwin' || !process.env.GITHUB_ACTIONS) {
  console.error('This replaces the Undertow in Applications and its list. It is only for GitHub’s Macs.')
  process.exit(1)
}

const root = path.join(import.meta.dirname, '..', '..')
const pictures = path.join(root, 'pictures')
const downloads = path.join(os.homedir(), 'Undertow test')
const data = path.join(os.homedir(), 'Library', 'Application Support', 'Undertow')
const APP = '/Applications/Undertow.app'
const PORT = 9333
const run = (command, ...args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 })
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const exists = file => fs.access(file).then(() => true, () => false)
const say = words => console.log(`✓ ${words}`)

async function until (check, what, ms = 40_000) {
  const end = Date.now() + ms
  let last
  for (;;) {
    try {
      const value = await check()
      if (value) return value
      last = null
    } catch (err) { last = err }
    if (Date.now() > end) throw new Error(`Waited too long for: ${what}${last ? ` (${last.message})` : ''}`)
    await sleep(200)
  }
}

let shot = 0
const screen = name => spawnSync('screencapture', ['-x', path.join(pictures, `${String(++shot).padStart(2, '0')} ${name}.png`)], { timeout: 20_000 })

// --- Talking to Undertow's windows ------------------------------------------

const pages = async () => (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).filter(({ type }) => type === 'page')

/** Runs `code` in the window whose address contains `part`. */
async function inWindow (part, code) {
  const page = (await pages()).find(({ url }) => url.includes(part))
  if (!page) throw new Error(`No window for ${part}`)
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  try {
    return await new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error('The window didn’t answer')), 15_000).unref()
      socket.onerror = () => reject(new Error('Couldn’t reach the window'))
      socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true, userGesture: true } }))
      socket.onmessage = ({ data }) => {
        const { result, error } = JSON.parse(data)
        if (error || result?.exceptionDetails) reject(new Error(error?.message || result.exceptionDetails.exception?.description))
        else resolve(result.result.value)
      }
    })
  } finally {
    socket.close()
  }
}
const inList = code => inWindow('/ui/index.html', code)
const inPlayer = code => inWindow('player/', code)
const rows = () => inList('return [...document.querySelectorAll(".row:not(.leaving)")].map(el => ({ name: el.querySelector(".name").textContent, status: el.dataset.status }))')
const press = (words, where = 'dialog') => inList(`const el = [...document.querySelectorAll(${JSON.stringify(`${where} button`)})].find(el => el.textContent.startsWith(${JSON.stringify(words)})); if (!el) throw new Error('No button ' + ${JSON.stringify(words)}); el.click(); return true`)
const tool = (name, title) => inList(`const row = [...document.querySelectorAll('.row:not(.leaving)')].find(el => el.textContent.includes(${JSON.stringify(name)})); row.querySelector('.tool[title=${JSON.stringify(title)}]').click(); return true`)
const alertText = () => inList('return document.querySelector("dialog.alert")?.textContent ?? null')

// --- A film, and someone to download it from --------------------------------

const hash = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex')

async function makeSender (ffmpeg) {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-sender-'))
  const film = path.join(work, 'Test film')
  await fs.mkdir(film)
  const picture = ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=25:duration=12', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12', '-pix_fmt', 'yuv420p']
  run(ffmpeg, '-v', 'error', ...picture, '-c:v', 'libx264', '-c:a', 'aac', path.join(film, 'film.mp4'))
  run(ffmpeg, '-v', 'error', ...picture, '-c:v', 'libx265', '-c:a', 'flac', path.join(work, 'from Finder.mkv'))
  await fs.writeFile(path.join(film, 'data.bin'), randomBytes(3_000_000))

  const tracker = new Server({ udp: false, ws: false, stats: false })
  tracker.on('error', () => {})
  tracker.on('warning', () => {})
  await new Promise(resolve => tracker.listen(0, '127.0.0.1', resolve))
  const announce = `http://127.0.0.1:${tracker.http.address().port}/announce`
  const bytes = await promisify(createTorrent)(film, { announceList: [[announce]] })
  await fs.writeFile(path.join(work, 'film.torrent'), bytes)
  const client = new WebTorrent({ dht: false, lsd: false, natUpnp: false, natPmp: false, utp: false, tracker: { wrtc: false } })
  client.on('error', err => console.log(`Sender: ${err.message}`))
  const seed = client.add(new Uint8Array(bytes), { path: work })
  await Promise.all(['done', 'trackerAnnounce'].map(event => new Promise(resolve => seed.once(event, resolve))))
  return { work, film, magnet: `magnet:?xt=urn:btih:${seed.infoHash}&dn=Test%20film&tr=${encodeURIComponent(announce)}`, torrent: path.join(work, 'film.torrent'), other: path.join(work, 'from Finder.mkv') }
}

// --- What a person would do --------------------------------------------------

const processes = () => spawnSync('pgrep', ['-f', 'Undertow.app/Contents/MacOS/Undertow'], { encoding: 'utf8' }).stdout.trim()
async function quit () {
  // On GitHub's Intel Macs with macOS 26 any app can be stuck for minutes at its first start.
  execFileSync('osascript', ['-e', 'with timeout of 600 seconds', '-e', 'tell application id "in.dharun.undertow" to quit', '-e', 'end timeout'], { timeout: 620_000 })
  await until(() => !processes(), 'Undertow to quit')
}
async function open (...args) {
  run('open', '-a', APP, ...args, '--args', `--remote-debugging-port=${PORT}`)
  await until(rows, 'the window')
}

/** Answers "Undertow would like to access the microphone" with no. macOS asks
 *  that where one device both plays and records, as on GitHub's Intel Macs. The
 *  answer takes ten seconds, because the film once got stuck after a slow one. */
const refuse = () => {
  const { status } = spawnSync('osascript', ['-e', 'tell application "System Events"', '-e', 'set refusal to first button of window 1 of process "UserNotificationCenter" whose name starts with "Don"', '-e', 'delay 10', '-e', 'click refusal', '-e', 'end tell'], { stdio: 'ignore', timeout: 30_000 })
  if (status === 0) console.log('  macOS asked for the microphone, and the answer was no')
}

/** Where Undertow's main thread is, the deepest part last. */
function busyWith (pid) {
  const { stdout = '' } = spawnSync('sample', [pid, '2'], { encoding: 'utf8', timeout: 60_000, maxBuffer: 1 << 28 })
  const [, main = ''] = stdout.split('com.apple.main-thread')
  return main.split(/\n +\d+ Thread_/)[0].split('\n').slice(-40).map(line => line.replace(/^[ +!:|]+/, '').slice(0, 200)).join('\n')
}

async function useIt () {
  await fs.mkdir(pictures, { recursive: true })
  console.log(run('sw_vers').trim(), `\n${os.cpus()[0].model}, ${process.arch}`)
  const image = (await fs.readdir(path.join(root, 'dist'))).find(name => name.endsWith('.dmg'))
  execFileSync('shasum', ['-a', '256', '-c', `${image}.sha256`], { cwd: path.join(root, 'dist'), stdio: 'inherit' })

  // Settings a first start would ask about. The folder isn't Downloads, because
  // macOS asks a person before it lets an app in there.
  await fs.rm(APP, { recursive: true, force: true })
  await fs.rm(data, { recursive: true, force: true })
  await fs.mkdir(data, { recursive: true })
  await fs.mkdir(downloads, { recursive: true })
  await fs.writeFile(path.join(data, 'state.json'), JSON.stringify({ version: 1, settings: { log: false, careful: false, dir: downloads }, records: [] }))

  // A Mac that has just been made takes up to two minutes to give any app its
  // first icon, and until then that app can't show a thing.
  const asked = Date.now()
  execFileSync('osascript', ['-l', 'JavaScript', '-e', 'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.iconForFile("/Applications/Safari.app").size.width'], { timeout: 300_000 })
  console.log(`  macOS gave its first icon after ${Math.round((Date.now() - asked) / 1000)} seconds`)

  run('hdiutil', 'attach', '-nobrowse', '-readonly', path.join(root, 'dist', image))
  const inImage = '/Volumes/Undertow/Undertow.app'
  assert.equal(await fs.readlink('/Volumes/Undertow/Applications'), '/Applications')
  run('codesign', '--verify', '--deep', '--strict', inImage)
  const verdict = spawnSync('spctl', ['--assess', '--type', 'execute', '-vv', inImage], { encoding: 'utf8' })
  console.log(`  macOS says: ${verdict.stderr.trim().replaceAll('\n', ', ')}`)
  say('The disk image opens and the app in it is whole')

  run('open', inImage)
  await until(processes, 'Undertow to start from the disk image')
  const opened = Date.now()
  const slow = setTimeout(() => console.log(`  Still starting after 45 seconds:\n${busyWith(processes().split('\n')[0])}`), 45_000)
  await until(() => Number(run('osascript', '-e', 'tell application "System Events" to count windows of process "Undertow"')), 'the question about moving', 600_000)
  clearTimeout(slow)
  console.log(`  The question came after ${Math.round((Date.now() - opened) / 1000)} seconds`)
  await sleep(1000)
  screen('opened from the disk image')
  run('osascript', '-e', 'tell application "System Events" to key code 36')
  await until(() => exists(path.join(APP, 'Contents', 'Info.plist')), 'Undertow to move to Applications', 60_000)
  await until(() => run('ps', '-axo', 'command').includes(`${APP}/Contents/MacOS/Undertow`), 'it to open from there', 60_000)
  run('codesign', '--verify', '--deep', '--strict', APP)
  await sleep(4000)
  screen('moved to Applications')
  // macOS 15 and newer ask about the local network. Nothing here needs it.
  spawnSync('osascript', ['-e', 'tell application "System Events" to click button "Allow" of window 1 of process "UserNotificationCenter"'], { timeout: 10_000 })
  await quit()
  spawnSync('hdiutil', ['detach', '/Volumes/Undertow', '-force']) // Undertow has often done it already.
  say('Opened from the disk image, it offers to move to Applications, and does')

  const sender = await makeSender(path.join(APP, 'Contents', 'Resources', 'ffmpeg', 'ffmpeg'))
  await open()
  assert.deepEqual(await rows(), [])
  await sleep(2000)
  screen('empty window')

  run('open', '-a', APP, sender.magnet)
  await until(() => inList('return document.querySelectorAll("dialog .file").length > 1'), 'the file list of a magnet link')
  screen('magnet link')
  await press('Download')
  await until(async () => ['sharing', 'done'].includes((await rows())[0]?.status), 'the download')
  for (const name of ['film.mp4', 'data.bin']) assert.equal(await hash(path.join(downloads, 'Test film', name)), await hash(path.join(sender.film, name)), name)
  screen('downloaded')
  say('A magnet link downloads, byte for byte')

  const playing = async () => {
    const at = await until(() => inPlayer('const v = document.querySelector("#video"); return v.videoWidth && v.currentTime > 0.5 && !v.paused && v.currentTime').then(at => at || refuse()), 'the film to play')
    await until(() => inPlayer(`return document.querySelector("#video").currentTime > ${at + 1}`), 'the film to go on')
    return inPlayer('const v = document.querySelector("#video"); const c = document.createElement("canvas"); c.width = 64; c.height = 36; const p = c.getContext("2d"); p.drawImage(v, 0, 0, 64, 36); const d = p.getImageData(0, 0, 64, 36).data; const seen = new Set(); for (let i = 0; i < d.length; i += 4) seen.add((d[i] >> 5) * 64 + (d[i + 1] >> 5) * 8 + (d[i + 2] >> 5)); return { width: v.videoWidth, colours: seen.size, dropped: v.getVideoPlaybackQuality().droppedVideoFrames }')
  }
  await tool('Test film', 'Play in Undertow')
  let picture = await playing()
  assert.ok(picture.colours > 10, `the picture has only ${picture.colours} colours`)
  screen('film playing')
  say(`A downloaded film plays, with a picture: ${JSON.stringify(picture)}`)
  run('open', '-a', APP, sender.other)
  await until(() => inPlayer('return document.body.textContent.includes("from Finder")'), 'the second film')
  picture = await playing()
  assert.ok(picture.colours > 10)
  screen('film from Finder')
  say(`An HEVC film in an MKV opens from Finder and plays: ${JSON.stringify(picture)}`)

  run('open', '-a', APP) // A covered window waits with closing its dialogs.
  await sleep(1000)
  screen('list in front again')
  await tool('Test film', 'Remove')
  await press('Keep files')
  await until(async () => !(await rows()).length, 'it to leave the list')
  await until(() => press('Downloaded1', '.tabs'), 'Downloaded to count it')
  await until(async () => (await rows())[0]?.status === 'kept', 'it to be under Downloaded')
  run('open', '-a', APP, sender.torrent) // Adding it again puts it back.
  await until(() => inList('return [...document.querySelectorAll(".tab")].find(el => el.textContent.startsWith("All")).textContent === "All1"'), 'it to be back in the list')
  say('Removed torrents wait under Downloaded, and a .torrent file from Finder puts one back')

  const told = JSON.parse(await inList('return JSON.stringify({ home: await window.undertow.call("setHome"), apps: await window.undertow.call("mediaApps") })'))
  console.log(`  Home network recognised: ${told.home.ok ? Boolean(told.home.value.home) : told.home.message}`)
  assert.equal(told.apps.ok, true, told.apps.message)
  console.log(`  Films open with: ${told.apps.value.map(({ id, app }) => `${id} ${app || 'nothing'}`).join(', ')}`)

  await quit()
  await open()
  await until(async () => (await rows()).length === 1, 'the list after opening again')
  say('The list is still there after quitting and opening again')

  await press('All', '.tabs')
  await tool('Test film', 'Remove')
  await press('Move files to Trash')
  await until(async () => !await exists(path.join(downloads, 'Test film', 'film.mp4')), 'the files to go')
  await sleep(1000)
  assert.equal(await alertText(), null)
  say('Its files go to the Trash')
  screen('the end')
  await quit()

  const crashes = (await fs.readdir(path.join(os.homedir(), 'Library', 'Logs', 'DiagnosticReports')).catch(() => [])).filter(name => name.startsWith('Undertow'))
  assert.deepEqual(crashes, [])
  say('No crash reports')
}

try {
  await useIt()
  process.exit(0)
} catch (err) {
  screen('where it went wrong')
  console.error(err)
  const [pid] = processes().split('\n')
  if (pid) {
    console.error(run('ps', '-axo', 'pid,etime,stat,command').split('\n').filter(line => line.includes('Undertow')).join('\n'))
    console.error(busyWith(pid))
    console.error(spawnSync('log', ['show', '--last', '3m', '--style', 'compact', '--predicate', 'process == "Undertow" OR eventMessage CONTAINS "in.dharun.undertow"'], { encoding: 'utf8', timeout: 60_000, maxBuffer: 1 << 28 }).stdout?.split('\n').slice(0, 60).join('\n'))
  }
  await inList('return document.body.innerText').then(text => console.error(text), () => {})
  process.exit(1)
}
