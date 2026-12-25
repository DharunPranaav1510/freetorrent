// The player's side of the app: its window, and the files and streams that
// window may ask for. Everything reaches it through undertow-player://app/.

import { app, BrowserWindow, dialog, Menu, powerSaveBlocker, protocol, screen, session, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { coverIn, decodeText, describe, fontsIn, isList, isMedia, isSubtitle, MEDIA_EXTENSIONS, readList, subLanguage, SUBTITLE_EXTENSIONS, VIDEO_EXTENSIONS, writeList } from './describe.js'
import { attachment, audioArgs, clipArgs, cover, measure, probe, run, SHIFT, stopAll, stopStreams, stream, subsArgs, subsFromText, supArgs, thumbArgs, videoStream } from './ffmpeg.js'
import { Library } from './library.js'
import { playerMenu as menuTemplate } from './menu.js'

export { isMedia, MEDIA_EXTENSIONS }

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCHEME = 'undertow-player'
const ORIGIN = `${SCHEME}://app`
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.woff2': 'font/woff2' }
const FOLDERS = { player: path.join(HERE, 'ui'), ui: path.join(HERE, '..', 'ui') }
const MODULES = path.join(HERE, '..', '..', 'node_modules')
const PACKAGES = new Set(['jassub', 'rvfc-polyfill', 'abslink', 'throughput', 'lfa-ponyfill'])
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self'; img-src 'self' data: blob:; media-src blob:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store'
}
const MOST_ITEMS = 2000
const MOST_AHEAD = 50
const MOST_THUMBS = 400
const FAILED = 'That didn’t work. Try again.'

protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

let library = null
let window = null
let closing = null // Resolves when a window that is closing is really gone.
let pageReady = false
let turn = 0 // Goes up each time something else is opened.
let opened = { items: [], start: 0 } // What the page should be showing.
let current = null // The file that was asked for last.
let playing = null // The file that is counted as "recently opened".
let recentShown = []
let blocker = null
let lastSnapshot = null
let lastRecording = null
let crashed = -Infinity // When the page last broke.
let sayCrashed = false
const unfinished = new Set() // Recordings that are being written.
const files = new Map() // Only files opened here can be read: id -> { path, item, info, subs }.

function check (good, message = FAILED) {
  if (!good) throw new Error(message)
}

// ---------------------------------------------------------------------------
// What the page can fetch

const respond = (body, type, more) => new Response(body, { headers: { ...HEADERS, 'Content-Type': type, ...more } })
const nothing = (status = 404) => new Response(null, { status, headers: HEADERS })

const live = { video: [], audio: [] }

/** The page stops old streams itself. This makes sure of it: only the newest
 *  two of each kind may run, however fast someone drags along the time line. */
function newest (kind, signal) {
  const stop = new AbortController()
  live[kind].push(stop)
  while (live[kind].length > 2) live[kind].shift().abort()
  return AbortSignal.any([signal, stop.signal])
}

/** Lets only so many jobs run at once. The newest goes first, as that is what
 *  the person is looking at. */
function queue (most) {
  const waiting = []
  let busy = 0
  const next = () => {
    if (busy >= most || !waiting.length) return
    const { job, resolve } = waiting.pop()
    busy++
    resolve(job().finally(() => { busy--; next() }))
  }
  return job => new Promise(resolve => { waiting.push({ job, resolve }); next() })
}
const oneOfTwo = queue(2)
const thumbs = new Map()

async function thumb (id, entry, ask, signal) {
  const video = entry.item.videos[0]
  if (!video) return nothing()
  const at = Math.round(seconds(ask, entry) * 2) / 2
  const width = Math.min(640, Math.max(48, Math.round(Number(ask.get('w')) / 2) * 2 || 200))
  const key = `${id} ${at} ${width}`
  let picture = thumbs.get(key)
  thumbs.delete(key)
  if (!picture) {
    const take = at => run('ffmpeg', thumbArgs(entry.path, video, { at, width }), { signal, timeout: 20_000 })
    picture = await oneOfTwo(async () => {
      const taken = await take(at)
      return taken.length || !at ? taken : take(Math.max(0, at - 12)) // Nothing whole after this: near the end of some files.
    })
  }
  if (!picture.length) return nothing()
  thumbs.set(key, picture)
  if (thumbs.size > MOST_THUMBS) thumbs.delete(thumbs.keys().next().value)
  return respond(picture, 'image/jpeg')
}

function imageType (bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg'
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png'
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'image/gif'
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp'
  if (bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

async function coverOf (entry, signal) {
  const index = coverIn(entry.info)
  const bytes = index >= 0 ? await cover(entry.path, index, signal) : entry.coverFile ? await readSmall(entry.coverFile) : null
  const type = bytes && imageType(bytes)
  return type ? respond(bytes, type) : nothing()
}

function seconds (ask, entry) {
  const at = Number(ask.get('at'))
  return at > 0 ? Math.min(at, entry.item.duration || at) : 0
}

const within = (value, least, most) => Math.min(most, Math.max(least, Number(value) || 0))

// These kinds of file have nowhere to write down how long they are, so what
// FFmpeg says is a guess by their first moments, which can be five times too long.
const GUESSED = /^(aac|ac3|dts|eac3|loas|m4v|mp3|mpegvideo)$/

/** Some recordings don't say how long they are. The one that is played is read
 *  to its end, to find out. */
function findLength (id, entry) {
  const { path: file, item, info } = entry
  if (entry.measured || (item.duration && !GUESSED.test(info.format.format_name))) return
  entry.measured = true
  measure(file, item.videos[0] ?? item.audios[0], item.start).then(duration => {
    if (!(duration > 0) || Math.abs(duration - item.duration) < 0.5) return
    item.duration = duration
    tell({ type: 'length', id, duration })
  }).catch(() => {}) // The window goes by what it has loaded until then.
}

async function media ([id, kind, part], ask, signal) {
  const entry = files.get(id)
  if (!entry) return nothing()
  const { path: file, item } = entry
  if (kind === 'video' || kind === 'audio') await fs.access(file) // Gone is "not found", which the page can tell from broken.
  const number = /^\d{1,5}$/.test(part) ? Number(part) : -1
  if (kind === 'video') {
    const video = item.videos.find(({ index }) => index === Number(ask.get('track'))) || (ask.has('track') ? null : item.videos[0])
    if (!video) return nothing()
    current = id
    findLength(id, entry)
    const burn = item.subs.find(({ index, kind }) => ask.has('burn') && kind !== 'text' && index === Number(ask.get('burn')))
    const choice = { at: seconds(ask, entry), copy: ask.get('copy') !== '0', deinterlace: ask.get('deinterlace') === '1', burn: burn ? burn.index : null, burnDelay: within(ask.get('burnDelay'), -60, 60), hdr: ask.get('hdr') === '1', begin: item.start, format: entry.info.format.format_name }
    const { body, encoder } = await videoStream(file, video, choice, newest('video', signal))
    return respond(body, 'video/mp4', { 'X-Encoder': encoder })
  }
  if (kind === 'audio') {
    const audio = item.audios.find(({ index }) => index === Number(ask.get('track'))) || (ask.has('track') ? null : item.audios[0])
    if (!audio) return nothing()
    current = id
    findLength(id, entry)
    // Sound that is played late begins a little before zero, with silence.
    const early = within(ask.get('at'), -SHIFT + 1, 0)
    return respond(await stream(audioArgs(file, audio, { at: early || seconds(ask, entry), pitch: within(ask.get('pitch'), -12, 12), begin: item.start, format: entry.info.format.format_name }), newest('audio', signal)), 'audio/mp4')
  }
  if (kind === 'thumb') return thumb(id, entry, ask, signal)
  if (kind === 'cover') return coverOf(entry, signal)
  if (kind === 'subs' || kind === 'sup') {
    const sub = item.subs.find(({ index }) => index === number)
    if (sub?.kind !== (kind === 'subs' ? 'text' : 'pgs')) return nothing()
    return respond(await stream(kind === 'subs' ? subsArgs(file, sub) : supArgs(file, sub), signal), kind === 'subs' ? 'text/plain; charset=utf-8' : 'application/octet-stream')
  }
  if (kind === 'file-subs') {
    const sub = entry.subs[number]
    if (!sub) return nothing()
    const text = sub.text ?? decodeText(await readSmall(sub.path), ask.get('charset') || 'auto')
    return respond(await subsFromText(text, sub.name, { fps: item.videos[0]?.fps, signal }), 'text/plain; charset=utf-8')
  }
  if (kind === 'fonts') {
    const fonts = fontsIn(entry.info)
    if (part === undefined) return respond(JSON.stringify(fonts.map((font, n) => n)), 'application/json')
    return fonts[number] ? respond(await attachment(file, fonts[number].index, signal), fonts[number].type) : nothing()
  }
  return nothing()
}

/** Which file `import 'name/sub'` means, by the package's own list. */
async function findModule (name) {
  const [packageName, ...sub] = name.split('/')
  const about = JSON.parse(await fs.readFile(path.join(MODULES, packageName, 'package.json'), 'utf8'))
  let found = about.exports ? about.exports[sub.length ? `./${sub.join('/')}` : '.'] ?? about.exports : sub.join('/') || about.main || 'index.js'
  while (found && typeof found === 'object') found = found.import ?? found.default
  if (typeof found !== 'string') throw new Error(`No ${name}`)
  return `/vendor/${packageName}/${path.posix.normalize(found)}`
}

const modules = new Map()

/** Browsers don't know where "abslink/w3c" is, so names become addresses. */
async function vendor (parts) {
  if (!PACKAGES.has(parts[0]) || parts.includes('..') || parts.includes('node_modules')) return nothing()
  let file = path.join(MODULES, ...parts)
  if (!path.extname(file)) file += '.js' // One of JASSUB's own imports leaves it out.
  const type = TYPES[path.extname(file)]
  if (!type) return nothing()
  if (path.extname(file) !== '.js') return respond(await fs.readFile(file), type)
  if (!modules.has(file)) {
    let text = await fs.readFile(file, 'utf8')
    if (/^module\.exports\b/m.test(text)) text = `const module = { exports: {} }\n${text}\nexport default module.exports`
    const names = new Set([...text.matchAll(/\b(?:from|import)\s*\(?\s*(['"])([a-z][\w./-]*)\1/g)].map(found => found[2]).filter(name => PACKAGES.has(name.split('/')[0])))
    for (const name of names) {
      const address = await findModule(name)
      text = text.replace(new RegExp(`(\\b(?:from|import)\\s*\\(?\\s*)(['"])${name}\\2`, 'g'), (all, before) => `${before}'${address}'`)
    }
    modules.set(file, text)
  }
  return respond(modules.get(file), type)
}

async function answer (request) {
  const url = new URL(request.url)
  if (url.host !== 'app' || request.method !== 'GET') return nothing()
  const [kind, ...rest] = decodeURIComponent(url.pathname).slice(1).split('/')
  if (kind === 'media') return media(rest, url.searchParams, request.signal)
  if (kind === 'vendor') return vendor(rest)
  const type = TYPES[path.extname(rest[0] || '')]
  if (!Object.hasOwn(FOLDERS, kind) || rest.length !== 1 || !type) return nothing()
  return respond(await fs.readFile(path.join(FOLDERS[kind], rest[0])), type)
}

// ---------------------------------------------------------------------------
// Opening files

const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare

async function readSmall (file) {
  check((await fs.stat(file)).size < 30_000_000, 'That file is too big for this.')
  return fs.readFile(file)
}

const listDir = dir => fs.readdir(dir, { withFileTypes: true }).then(list => list.sort((a, b) => natural(a.name, b.name)), () => [])

/** Folders and playlists become the files in them. Returns full paths. */
async function expand (paths, deep = 0) {
  const all = []
  for (const file of paths) {
    if (all.length >= MOST_ITEMS) break
    const stat = await fs.stat(file).catch(() => null)
    if (stat?.isDirectory()) {
      if (deep > 6) continue
      const inside = (await listDir(file)).filter(entry => !entry.name.startsWith('.') && (entry.isDirectory() || (isMedia(entry.name) && !isList(entry.name))))
      all.push(...await expand(inside.map(entry => path.join(file, entry.name)), deep + 1))
    } else if (stat && isList(file) && deep < 6) {
      const text = decodeText(await readSmall(file))
      // An "HLS" list is one film cut into pieces, not a list of films.
      if (/^#EXT-X-/m.test(text)) all.push(file)
      else all.push(...await expand(readList(text, file).filter(name => name !== file), 6))
    } else {
      all.push(file) // Also what isn't there, so that it can be named as a problem.
    }
  }
  return all.slice(0, MOST_ITEMS)
}

/** Subtitle files that belong to a film: beside it, or in a "Subs" folder. */
async function subsBeside (file) {
  const dir = path.dirname(file)
  const stem = path.basename(file, path.extname(file)).toLowerCase()
  const beside = await listDir(dir)
  const belongs = ({ name }) => name.toLowerCase().startsWith(stem) && !/^[\p{L}\p{N}]/u.test(name.slice(stem.length))
  const only = beside.filter(({ name }) => VIDEO_EXTENSIONS.includes(path.extname(name).slice(1).toLowerCase())).length === 1
  const found = beside.filter(belongs).map(({ name }) => path.join(dir, name))
  for (const folder of beside.filter(entry => entry.isDirectory() && /^(subs?|subtitles?)$/i.test(entry.name))) {
    const inside = await listDir(path.join(dir, folder.name))
    for (const entry of inside) {
      if (entry.isDirectory() && belongs(entry)) found.push(...(await listDir(path.join(dir, folder.name, entry.name))).map(({ name }) => path.join(dir, folder.name, entry.name, name)))
      else if (only || belongs(entry)) found.push(path.join(dir, folder.name, entry.name))
    }
  }
  // ".sub" with an ".idx" next to it holds pictures instead of words.
  const pictures = new Set(found.filter(name => /\.idx$/i.test(name)).map(name => name.slice(0, -4).toLowerCase()))
  return found.filter(name => isSubtitle(name) && !/\.txt$/i.test(name) && !(/\.sub$/i.test(name) && pictures.has(name.slice(0, -4).toLowerCase()))).slice(0, 100)
}

async function coverBeside (file) {
  const names = (await listDir(path.dirname(file))).map(({ name }) => name)
  const found = ['cover', 'folder', 'front', 'albumart'].map(word => names.find(name => new RegExp(`^${word}\\.(jpe?g|png|webp)$`, 'i').test(name))).find(Boolean)
  return found ? path.join(path.dirname(file), found) : null
}

const subList = entry => entry.subs.map((sub, n) => ({ n, name: sub.name, language: subLanguage(sub.name, entry.item.name) }))

async function look (file) {
  if (!(await fs.stat(file)).isFile()) throw new Error('Not a file') // Reading a device or a pipe may never end.
  const info = await probe(file)
  const item = describe(info, file)
  if (!item) throw new Error('Not media')
  const entry = { path: file, info, item, subs: [], coverFile: null }
  if (item.kind === 'video') entry.subs = (await subsBeside(file)).map(name => ({ name: path.basename(name), path: name }))
  else if (!item.cover) entry.coverFile = await coverBeside(file)
  const id = randomUUID()
  entry.item = { id, ...item, cover: item.cover || entry.coverFile !== null }
  entry.item.subFiles = subList(entry)
  entry.item.resume = library.place(file)
  entry.item.bookmarks = library.bookmarks(file)
  files.set(id, entry)
  return entry.item
}

/** Looks at several files, a few at a time, and keeps their order. */
async function lookAll (paths, failed) {
  const items = []
  await Promise.all([0, 1, 2, 3].map(async first => {
    for (let n = first; n < paths.length; n += 4) {
      items[n] = await look(paths[n]).catch(err => {
        if (/media tools are missing/.test(err.message)) throw err
        console.log(`Can’t play ${path.extname(paths[n])}: ${err.message.slice(-300)}`)
        failed.push(paths[n])
      })
    }
  }))
  return items.filter(Boolean)
}

function sorry (failed) {
  const [name] = failed.map(file => path.basename(file))
  if (failed.length === 1) return `“${name}” couldn’t be opened. It may be damaged, or it isn’t a film or music.`
  return `${failed.length} files couldn’t be opened. They may be damaged, or they aren’t films or music.`
}

/**
 * Opens films and music in the player's window, making the window if needed.
 * `start` is which of the paths to play first; `add` puts them after what is
 * already there. Throws a plain message if none of them can be played.
 */
export async function openMedia (paths, { start = 0, add = false } = {}) {
  check(Array.isArray(paths) && paths.length && paths.every(file => typeof file === 'string' && file), 'There is nothing to open.')
  await closing
  if (!window) add = false
  const now = add ? turn : ++turn
  const before = await expand(paths.slice(0, start))
  const rest = await expand(paths.slice(start))
  // Looking at hundreds of files takes a while, so the far ones go to the end.
  rest.push(...before.splice(0, before.length - MOST_AHEAD))
  check(before.length + rest.length, 'There are no films or music in there.')
  const failed = []
  const ahead = await lookAll(before, failed)
  // The one to play first comes up right away; a long list follows bit by bit.
  let first = []
  while (!first.length && rest.length) first = await lookAll(rest.splice(0, 1), failed)
  const items = [...ahead, ...first]
  if (now !== turn) return window
  if (!add && items.length) {
    // What was open until now is kept for one more turn: the page still has to
    // say where it stopped.
    for (const id of files.keys()) if (!items.some(item => item.id === id) && !opened.items.some(item => item.id === id)) files.delete(id)
    opened = { items, start: Math.min(ahead.length, items.length - 1) }
    tell({ type: 'open', ...opened, play: true })
    await showWindow()
  } else if (items.length) {
    enqueue(items)
  }
  while (rest.length) {
    enqueue(await lookAll(rest.splice(0, 24), failed), now)
    if (now !== turn) break // Something else was opened meanwhile.
  }
  if (now !== turn) return window
  if (failed.length) {
    if (!items.length) throw new Error(sorry(failed))
    tell({ type: 'problem', message: sorry(failed) })
  }
  return window
}

function enqueue (items, now = turn) {
  if (!items.length || now !== turn) return
  opened = { ...opened, items: [...opened.items, ...items] }
  tell({ type: 'enqueue', items })
}

/** Asks which files to open. Resolves with false if the person changed their mind. */
export async function chooseMedia (add = false) {
  const options = {
    buttonLabel: add ? 'Add' : 'Open',
    properties: ['openFile', 'openDirectory', 'multiSelections'],
    filters: [{ name: 'Films, music and playlists', extensions: MEDIA_EXTENSIONS }, { name: 'All files', extensions: ['*'] }]
  }
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
  if (result.canceled) return false
  await openMedia(result.filePaths, { add })
  return true
}

// ---------------------------------------------------------------------------
// The window

function tell (message) {
  if (pageReady && window && !window.isDestroyed()) window.webContents.send('undertow', message)
}

function tellState () {
  if (!window) return
  tell({ type: 'window', fullscreen: window.isFullScreen(), onTop: window.isAlwaysOnTop() })
  updateMenu()
}

/** Menu items only work while the player is in front, so their keys can't get
 *  in the way of the main window. */
function updateMenu () {
  const front = Boolean(window && !window.isDestroyed() && window.isFocused())
  const go = items => {
    for (const item of items) {
      if (item.submenu) go(item.submenu.items)
      if (!item.id?.startsWith('player-')) continue
      item.enabled = front || item.id === 'player-open'
      if (item.id === 'player-fullscreen') item.checked = front && window.isFullScreen()
      if (item.id === 'player-onTop') item.checked = front && window.isAlwaysOnTop()
    }
  }
  go(Menu.getApplicationMenu()?.items || [])
}

/** Menus for the menu bar: Playback, Audio, Video and Subtitles. */
export const playerMenu = () => menuTemplate((name, value) => {
  if (name === 'open' && !window?.isFocused()) return chooseMedia().catch(err => dialog.showErrorBox('That can’t be played', plainly(err)))
  tell({ type: 'command', name, value })
  updateMenu() // Only the window knows whether it is full screen, not the click.
})

async function showWindow () {
  if (window) {
    if (window.isMinimized()) window.restore()
    window.show()
    return
  }
  const made = window = new BrowserWindow({
    width: 1100,
    height: 680,
    minWidth: 480,
    minHeight: 270,
    show: false,
    title: 'Undertow',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    backgroundColor: '#0f0e0d',
    webPreferences: { preload: path.join(HERE, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: !app.isPackaged, spellcheck: false, partition: 'player', autoplayPolicy: 'no-user-gesture-required' }
  })
  const contents = window.webContents
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-navigate', event => event.preventDefault())
  contents.on('will-attach-webview', event => event.preventDefault())
  contents.on('did-navigate', () => { pageReady = false; stopStreams() })
  contents.on('render-process-gone', (event, details) => {
    console.log(`The player stopped (${details.reason}).`)
    pageReady = false
    stopStreams()
    stayAwake(null)
    if (details.reason === 'clean-exit' || window !== made) return
    const index = opened.items.findIndex(item => item.id === playing)
    if (index >= 0) opened.start = index
    // Something in a file that breaks the page would do so again and again.
    if (performance.now() - crashed < 30_000) {
      opened = { items: [], start: 0 }
      sayCrashed = true
    }
    crashed = performance.now()
    contents.reload()
  })
  contents.ipc.handle('undertow', (event, command, args) => reply(event, () => {
    check(Object.hasOwn(commands, command) && Array.isArray(args))
    return commands[command](...args)
  }))
  contents.ipc.handle('undertow-drop', (event, paths, add) => reply(event, () => dropped(paths, add === true)))
  window.once('ready-to-show', () => made.show())
  for (const name of ['enter-full-screen', 'leave-full-screen', 'always-on-top-changed']) window.on(name, tellState)
  for (const name of ['focus', 'blur']) window.on(name, updateMenu)
  window.on('page-title-updated', event => event.preventDefault())
  window.on('close', () => { closing ??= new Promise(resolve => made.once('closed', resolve)) })
  window.on('closed', () => {
    window = closing = null
    pageReady = false
    turn++
    opened = { items: [], start: 0 }
    current = playing = null
    files.clear()
    thumbs.clear()
    stopStreams()
    stayAwake(null)
    library.save()
    updateMenu()
  })
  await window.loadURL(`${ORIGIN}/player/index.html`).catch(err => { if (!closing && !made.isDestroyed()) throw err })
}

/** What a person may read about an error. Technical text never gets that far. */
export const plainly = err => err.code || /\n|Error|ffmpeg|Cannot/i.test(err.message) ? FAILED : err.message

async function reply (event, work) {
  try {
    if (!window || event.senderFrame !== window.webContents.mainFrame) throw new Error('Not allowed')
    return { ok: true, value: await work() }
  } catch (err) {
    if (err.code || !/’|^There /.test(err.message)) console.log(`Player: ${err.message}`)
    return { ok: false, message: plainly(err) }
  }
}

/** Films stop the screen from going dark; music only keeps the Mac awake. */
function stayAwake (kind) {
  if (blocker?.kind === kind || (!blocker && !kind)) return
  if (blocker) powerSaveBlocker.stop(blocker.id)
  blocker = kind && { kind, id: powerSaveBlocker.start(kind === 'video' ? 'prevent-display-sleep' : 'prevent-app-suspension') }
}

// ---------------------------------------------------------------------------
// What the page may ask for

function entryOf (id) {
  check(typeof id === 'string' && files.has(id))
  return files.get(id)
}
const isTime = value => Number.isFinite(value) && value >= 0 && value < 1e7

/** Makes an empty "Film 1.02.03.png", or "Film 1.02.03 2.png" if that is taken. */
async function newFile (dir, item, at, ext) {
  await fs.mkdir(dir, { recursive: true })
  const time = [Math.floor(at / 3600), Math.floor(at / 60) % 60, Math.floor(at) % 60].map((n, place) => place ? String(n).padStart(2, '0') : n).join('.')
  const name = [...item.name.replace(/[/\\:\0]/g, '-')].slice(0, 80).join('')
  for (let n = 1; ; n++) {
    const file = path.join(dir, `${name} ${time}${n > 1 ? ` ${n}` : ''}${ext}`)
    try {
      await fs.writeFile(file, '', { flag: 'wx' })
      return file
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
    }
  }
}

function showRecent () {
  recentShown = library.recent.map(entry => entry.path)
  return library.recent.map((entry, n) => ({ n, name: path.basename(entry.path, path.extname(entry.path)), folder: path.basename(path.dirname(entry.path)), when: entry.when, resume: library.place(entry.path) }))
}

function addSubFiles (id, subs) {
  const entry = entryOf(id)
  check(entry.subs.length + subs.length <= 200, 'That is more subtitle files than fit.')
  for (const sub of subs) if (sub.text !== undefined || !entry.subs.some(old => old.path === sub.path)) entry.subs.push(sub)
  entry.item.subFiles = subList(entry)
  tell({ type: 'subs', id, subFiles: entry.item.subFiles })
  // The one to switch on: the newest, or the one that was already there.
  const last = subs.at(-1)
  return entry.subs.findIndex(sub => sub === last || (last.path && sub.path === last.path))
}

/** Subtitle files go with what is playing, the rest is opened. */
async function dropped (paths, add) {
  check(Array.isArray(paths) && paths.length > 0 && paths.length <= MOST_ITEMS && paths.every(file => typeof file === 'string' && path.isAbsolute(file)), 'That can’t be opened here.')
  const subs = paths.filter(isSubtitle)
  const others = paths.filter(file => !isSubtitle(file))
  if (subs.length && !others.length) check(files.has(current), 'Open a film first, then drop its subtitles here.')
  if (others.length) await openMedia(others, { add })
  if (subs.length && files.has(current) && !others.length) {
    return { subFile: addSubFiles(current, subs.map(file => ({ name: path.basename(file), path: file }))) }
  }
  return {}
}

const commands = {
  hello () {
    pageReady = true
    tellState()
    if (sayCrashed) tell({ type: 'problem', message: 'The player broke down twice, so it stopped playing. One of the files may be damaged.' })
    sayCrashed = false
    return { ...opened, prefs: library.prefs, recent: showRecent() }
  },
  chooseMedia (add) { return chooseMedia(add === true) },
  async chooseSubs (id) {
    const entry = entryOf(id)
    const result = await dialog.showOpenDialog(window, {
      buttonLabel: 'Add',
      defaultPath: path.dirname(entry.path),
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Subtitles', extensions: SUBTITLE_EXTENSIONS }]
    })
    if (result.canceled) return null
    return addSubFiles(id, result.filePaths.map(file => ({ name: path.basename(file), path: file })))
  },
  addSubs (id, name, text) {
    check(typeof name === 'string' && name.length < 1000 && isSubtitle(name), 'That isn’t a subtitle file.')
    check(typeof text === 'string' && text.length < 30_000_000, 'That file is too big for this.')
    return addSubFiles(id, [{ name: path.basename(name), text }])
  },
  savePrefs (prefs) {
    check(prefs !== null && typeof prefs === 'object' && !Array.isArray(prefs) && JSON.stringify(prefs).length < 200_000)
    library.setPrefs(prefs)
  },
  savePosition (id, at, duration) {
    const { path: file, item } = entryOf(id)
    check(isTime(at) && isTime(duration))
    library.setPlace(file, at, duration, item.kind)
    item.resume = library.place(file)
  },
  saveBookmarks (id, list) {
    const { path: file, item } = entryOf(id)
    check(Array.isArray(list) && list.length <= 500 && list.every(mark => isTime(mark?.at) && typeof mark.name === 'string' && mark.name.length <= 500))
    item.bookmarks = list.map(({ at, name }) => ({ at, name }))
    library.setBookmarks(file, item.bookmarks)
  },
  async snapshot (id, at, bytes) {
    const { item } = entryOf(id)
    check(isTime(at) && bytes instanceof Uint8Array && bytes.byteLength < 200_000_000 && imageType(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)) === 'image/png')
    const file = await newFile(path.join(app.getPath('pictures'), 'Undertow'), item, at, '.png').catch(cantSave)
    await fs.writeFile(file, bytes).catch(async err => {
      await fs.rm(file, { force: true })
      cantSave(err)
    })
    lastSnapshot = file
    return path.basename(file)
  },
  showSnapshot () { check(lastSnapshot); shell.showItemInFolder(lastSnapshot) },
  async record (id, from, to, { audio } = {}) {
    const { path: file, item } = entryOf(id)
    check(isTime(from) && isTime(to) && (audio === undefined || audio === null || Number.isInteger(audio)))
    check(to - from >= 0.5, 'That part is too short to keep.')
    const out = await newFile(path.join(app.getPath('videos'), 'Undertow'), item, from, item.kind === 'video' ? '.mkv' : '.mka').catch(cantSave)
    unfinished.add(out)
    try {
      await run('ffmpeg', clipArgs(file, item, { from, to, audio, out }))
    } catch (err) {
      await fs.rm(out, { force: true })
      console.log(`Recording: ${err.message}`)
      throw new Error('That part couldn’t be saved. Check that there is space left on this Mac.')
    } finally {
      unfinished.delete(out)
    }
    lastRecording = out
    return path.basename(out)
  },
  showRecording () { check(lastRecording); shell.showItemInFolder(lastRecording) },
  fullscreen (on) { window.setFullScreen(on === true) },
  /** The Mac's own three buttons hide and show together with the controls. */
  buttons (on) { if (process.platform === 'darwin') window.setWindowButtonVisibility(on === true) },
  onTop (on) { window.setAlwaysOnTop(on === true, 'floating'); tellState() },
  setSize (width, height) {
    check(width > 0 && height > 0 && width < 1e5 && height < 1e5)
    if (window.isFullScreen()) return
    if (window.isMaximized()) window.unmaximize()
    const { workArea } = screen.getDisplayMatching(window.getBounds())
    const [least, lowest] = window.getMinimumSize()
    // Keeps its shape when it has to shrink to the screen or grow to the smallest size.
    let scale = Math.max(1, least / width, lowest / height)
    scale = Math.min(scale, workArea.width / width, workArea.height / height)
    const size = [Math.round(width * scale), Math.round(height * scale)]
    const old = window.getBounds()
    const place = (start, was, now, from, room) => Math.round(Math.max(from, Math.min(start + (was - now) / 2, from + room - now)))
    window.setContentBounds({ x: place(old.x, old.width, size[0], workArea.x, workArea.width), y: place(old.y, old.height, size[1], workArea.y, workArea.height), width: size[0], height: size[1] }, true)
  },
  show (id) { shell.showItemInFolder(entryOf(id).path) },
  playing (state) {
    check(state !== null && typeof state === 'object')
    const id = files.has(state.id) ? state.id : current
    const entry = files.get(id)
    const on = state.playing === true && Boolean(entry)
    stayAwake(on ? entry.item.kind : null)
    if (typeof state.title === 'string') window.setTitle(state.title.slice(0, 300) || 'Undertow')
    if (on && playing !== id) {
      playing = id
      library.opened(entry.path)
    }
  },
  async savePlaylist (ids) {
    check(Array.isArray(ids) && ids.length > 0 && ids.length <= MOST_ITEMS)
    const entries = ids.map(entryOf)
    const result = await dialog.showSaveDialog(window, { defaultPath: path.join(app.getPath('music'), 'Playlist.m3u8'), filters: [{ name: 'Playlist', extensions: ['m3u8'] }] })
    if (result.canceled) return false
    await fs.writeFile(result.filePath, writeList(entries.map(({ path: file, item }) => ({ path: file, duration: item.duration, title: [item.tags.artist, item.tags.title].filter(Boolean).join(' - ') || item.name })), result.filePath)).catch(cantSave)
    return true
  },
  recent () { return showRecent() },
  clearRecent () { library.clearRecent() },
  async openRecent (n) {
    check(Number.isInteger(n) && recentShown[n] !== undefined)
    await openMedia([recentShown[n]])
  },
  close () { window.close() }
}

function cantSave (err) {
  console.log(`Player: ${err.message}`)
  throw new Error(err.code === 'ENOSPC' ? 'There isn’t enough space on this Mac.' : 'macOS didn’t let Undertow save there. Check System Settings, under Privacy & Security, Files and Folders.')
}

// ---------------------------------------------------------------------------
// Starting and quitting

/** Listing the speakers with their names counts as "media, sound" to Chromium.
 *  Asking to record always goes through a request, and those are refused. */
function allowed (permission, details) {
  if (permission === 'media') return details?.mediaType === 'audio'
  return permission === 'speaker-selection' || permission === 'local-fonts'
}

/** Call once, after the app is ready. */
export function registerPlayer () {
  library = new Library(path.join(app.getPath('userData'), 'player.json'))
  const own = session.fromPartition('player')
  own.protocol.handle(SCHEME, request => answer(request).catch(err => {
    if (!request.signal.aborted && err.name !== 'AbortError' && err.code !== 'ENOENT') console.log(`Player: ${err.message.slice(-500)}`)
    return nothing(err.code === 'ENOENT' ? 404 : 500)
  }))
  own.setPermissionCheckHandler((contents, permission, origin, details) => allowed(permission, details))
  own.setPermissionRequestHandler((contents, permission, answer) => answer(permission !== 'media' && allowed(permission)))
  own.setDevicePermissionHandler(() => false)
  own.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'file://*/*'] }, (details, answer) => answer({ cancel: true }))
  own.on('will-download', event => event.preventDefault())
  app.on('will-quit', () => {
    stopAll()
    for (const file of unfinished) rmSync(file, { force: true })
    library.close()
  })
}

/** Closes the player's window, if there is one. */
export function closePlayer () { window?.close() }
