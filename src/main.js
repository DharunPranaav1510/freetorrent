// The Mac side of Undertow: the window, menus, Dock, notifications, Finder,
// links from browsers and the Trash. Torrents themselves are in engine.js.

import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, Notification, powerMonitor, powerSaveBlocker, session, shell, utilityProcess } from 'electron'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppError, canRun, forPage, fromEngine, isId, isIndex, isIndexes, isText, pageSettings } from './guard.js'
import { defaultApps, FORMATS } from './default-app.js'
import { addresses, currentNetwork } from './network.js'
import { oneDrives, putInOneDrive, wakeOneDrive } from './onedrive.js'
import { firstFilm, isList } from './player/describe.js'
import { isMedia, openMedia, plainly, playerMenu, registerPlayer } from './player/main.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PAGE = path.join(HERE, 'ui', 'index.html')
const MAX_TORRENT_FILE = 50 * 1000 * 1000
const INTERRUPTED = 'Downloads were interrupted. Try again.'
const ACTIVE = new Set(['finding', 'checking', 'looking', 'downloading'])

let window = null
let pageReady = false
let quitting = false
let saved = false
let latest = null // The last snapshot from the engine.
let awake = null
let badge = ''
let shownPart = -1 // What the Dock shows. Setting it, even to nothing, waits for macOS to draw the icon.
const waiting = [] // Links and files that arrived before the page was ready.
const notes = new Set() // Keeps notifications alive until they are clicked.
const allowedDirs = new Set() // Folders the person has picked themselves.
const gathered = [] // Films and songs opened from Finder at the same moment.
let gathering = null

/** For the anonymous log: which versions, and nothing about whose Mac it is. */
function about () {
  const system = process.getSystemVersion().split('.').slice(0, 2).join('.')
  return { app: app.getVersion(), system: `${process.platform === 'darwin' ? 'macOS' : process.platform} ${system} ${process.arch}` }
}

// If Undertow was started from a Terminal window that has since been closed,
// there is nowhere left to write to. That is no reason to stop.
for (const out of [process.stdout, process.stderr]) out.on('error', () => {})

// Without these, macOS shows a window full of code. Downloads run in a process
// of their own, so they carry on.
process.on('uncaughtException', err => console.log(`Unexpected error: ${err?.stack || err}`))
process.on('unhandledRejection', err => console.log(`Unexpected error: ${err?.stack || err}`))

// ---------------------------------------------------------------------------
// The engine's process

const engine = {
  child: null,
  ready: false,
  restarts: 0,
  next: 1,
  calls: new Map(),
  queue: [],

  start () {
    const child = utilityProcess.fork(path.join(HERE, 'engine-host.js'), [], {
      serviceName: 'Undertow Engine',
      // These two stop the "ws" package looking for compiled helpers we don't ship.
      env: { ...process.env, WS_NO_BUFFER_UTIL: '1', WS_NO_UTF_8_VALIDATE: '1' }
    })
    this.child = child
    child.on('message', message => this.heard(message))
    child.on('error', type => console.log(`The engine failed (${type}).`)) // "exit" follows.
    child.once('exit', code => this.stopped(code))
    child.postMessage({ type: 'begin', home: app.getPath('userData'), defaultDir: app.getPath('downloads'), about: about() })
  },

  heard (message) {
    if (message.type === 'ready') {
      this.ready = true
      place.tell()
      this.steady = setTimeout(() => { this.restarts = 0 }, 10 * 60 * 1000)
      for (const { data } of this.queue.splice(0)) this.child.postMessage(data)
    } else if (message.type === 'reply') {
      const call = this.calls.get(message.n)
      this.calls.delete(message.n)
      if (message.ok) call?.resolve(message.value)
      else call?.reject(fromEngine(message.error))
    } else if (message.type === 'snapshot') {
      latest = message.data
      tell({ type: 'snapshot', data: latest })
      updateMac()
    } else if (message.type === 'done') {
      finished(message.info)
    } else if (message.type === 'log') {
      console.log(message.line)
    }
  },

  stopped (code) {
    this.child = null
    this.ready = false
    this.queue = []
    clearTimeout(this.steady)
    for (const call of this.calls.values()) call.reject(new AppError(INTERRUPTED))
    this.calls.clear()
    if (quitting) return
    console.log(`The engine stopped (${code}).`)
    if (this.restarts >= 5) {
      if (latest) {
        latest.list = []
        updateMac()
      }
      tell({ type: 'stopped' })
      return
    }
    this.restarts++
    setTimeout(() => { if (!quitting) this.start() }, 500 * 2 ** (this.restarts - 1))
  },

  call (command, ...args) {
    return new Promise((resolve, reject) => {
      if (!this.child && this.restarts >= 5) return reject(new AppError(INTERRUPTED))
      const n = this.next++
      const data = { n, command, args }
      this.calls.set(n, { resolve, reject })
      if (this.ready) this.child.postMessage(data)
      else this.queue.push({ data })
    })
  }
}

// ---------------------------------------------------------------------------
// Where the Mac is: which network, and whether it is plugged in

const place = {
  network: null,
  power: false,
  seen: '',
  checks: 0,

  start () {
    const power = () => {
      this.power = !powerMonitor.isOnBatteryPower()
      this.tell()
    }
    powerMonitor.on('on-ac', power)
    powerMonitor.on('on-battery', power)
    powerMonitor.on('suspend', () => this.leave()) // It may wake up somewhere else.
    powerMonitor.on('resume', () => { power(); this.look() })
    power()
    this.look()
    // Notices another network within two seconds, and checks properly every 30.
    let beat = 0
    setInterval(() => {
      if (!powerMonitor.isOnBatteryPower() !== this.power) power()
      if (addresses() !== this.seen) {
        beat = 0
        this.leave()
        this.look()
      } else if (++beat % 15 === 0 || (!this.network && beat < 6)) {
        this.look()
      }
    }, 2000)
  },

  /** Send nothing until the network is known again. */
  leave () {
    this.checks++
    this.network = null
    this.tell()
  },

  async look () {
    const check = ++this.checks
    const seen = addresses()
    const network = await currentNetwork().catch(() => null) // Unknown counts as away.
    if (check !== this.checks) return this.network
    this.seen = seen
    this.network = addresses() === seen ? network : null
    this.tell()
    return this.network
  },

  tell () {
    const now = JSON.stringify([this.network, this.power, engine.child?.pid])
    if (!engine.ready || now === this.told) return
    this.told = now
    engine.call('setPlace', { network: this.network, power: this.power }).catch(() => { this.told = null })
  }
}

// ---------------------------------------------------------------------------
// The window

function tell (message) {
  if (pageReady && window && !window.isDestroyed()) window.webContents.send('undertow', message)
}

function openWindow () {
  if (quitting || !app.isReady()) return
  if (window) {
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    return
  }
  window = new BrowserWindow({
    name: 'main', // Electron remembers the size and place under this name, and keeps it on a screen.
    windowStatePersistence: { displayMode: false },
    width: 940,
    height: 680,
    minWidth: 620,
    minHeight: 420,
    show: false,
    title: 'Undertow',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 20 },
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(HERE, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: !app.isPackaged,
      spellcheck: false
    }
  })
  window.once('ready-to-show', () => window.show())
  // Closing only hides the window, so downloads and the Dock's progress carry on.
  window.on('close', event => {
    if (quitting) return
    event.preventDefault()
    // Hiding a full screen window would leave an empty black screen behind.
    if (window.isFullScreen()) {
      window.once('leave-full-screen', () => window?.hide())
      window.setFullScreen(false)
    } else {
      window.hide()
    }
  })
  window.on('closed', () => {
    window = shownPart = null
    pageReady = false
    engine.call('seen', false).catch(() => {})
  })
  window.webContents.on('did-navigate', () => { pageReady = false })
  window.webContents.on('render-process-gone', (event, details) => {
    console.log(`The page stopped (${details.reason}).`)
    pageReady = false
    if (!quitting) revive()
  })
  window.loadFile(PAGE)
}

const crashes = []

/** Loads the page again after a crash, but asks first if it keeps happening. */
async function revive () {
  crashes.push(Date.now())
  if (crashes.filter(time => Date.now() - time < 60_000).length <= 3) return window.reload()
  crashes.length = 0
  const { response } = await dialog.showMessageBox({
    type: 'warning',
    message: 'Undertow’s window keeps closing by itself.',
    detail: 'Your downloads carry on. Try to open the window again, or quit Undertow and open it later.',
    buttons: ['Try Again', 'Quit'],
    defaultId: 0,
    cancelId: 0
  })
  if (response === 1) app.quit()
  else if (!quitting) window?.reload()
}

/** No page may open windows, go elsewhere or ask for permissions. */
function lockDown () {
  session.defaultSession.setPermissionRequestHandler((contents, permission, answer) => answer(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  app.on('web-contents-created', (event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', e => e.preventDefault())
    contents.on('will-attach-webview', e => e.preventDefault())
  })
}

// ---------------------------------------------------------------------------
// OneDrive

const NO_ONEDRIVE = 'OneDrive isn’t set up on this Mac. Open Microsoft’s OneDrive app, sign in, and try again.'
const uploads = new Map() // Running copies: { stop, ended }.
const uploaded = new Map() // Where each copy went, while the app is open.

async function upload (id, account) {
  if (uploads.has(id)) throw new AppError('That is already being copied to OneDrive.')
  const stop = new AbortController()
  const ended = Promise.withResolvers()
  uploads.set(id, { stop, ended: ended.promise })
  try {
    const drives = await oneDrives(app.getPath('home'))
    if (!drives.length) throw new AppError(NO_ONEDRIVE)
    const drive = drives.length === 1 ? drives[0] : drives.find(({ name }) => name === account)
    if (!drive) return { choose: drives.map(({ name }) => name) }
    const plan = await engine.call('uploadPlan', id)
    let last = 0
    const onprogress = (done, total) => {
      if (Date.now() - last < 150) return
      last = Date.now()
      tell({ type: 'upload', id, done, total })
    }
    tell({ type: 'upload', id, done: 0, total: 1 })
    uploaded.set(id, await putInOneDrive(drive.path, plan, { signal: stop.signal, onprogress }))
    wakeOneDrive()
    await engine.call('setCloud', id).catch(() => {}) // It may have been removed meanwhile.
    return { done: true }
  } catch (err) {
    if (stop.signal.aborted) return { cancelled: true }
    if (err instanceof AppError) throw err
    console.log(`OneDrive: ${err.message}`)
    throw new AppError({
      EPERM: 'macOS didn’t let Undertow into OneDrive. Allow it in System Settings, under Privacy & Security, Files and Folders.',
      ODDFILE: 'One of the files is no longer an ordinary file, so nothing was copied.',
      EACCES: 'macOS didn’t let Undertow into OneDrive. Allow it in System Settings, under Privacy & Security, Files and Folders.',
      ENOSPC: 'There isn’t enough space on this Mac to make the copy. Free up some space, then try again.',
      ENOENT: 'The files or the OneDrive folder are missing. Check both, then try again.'
    }[err.code] || 'The copy to OneDrive didn’t work. Try again.')
  } finally {
    uploads.delete(id)
    ended.resolve()
    tell({ type: 'upload', id, ended: true })
  }
}

// ---------------------------------------------------------------------------
// The player

const inOrder = new Intl.Collator('en', { numeric: true }).compare

/** Plays one file of a torrent, or all of it. With a finished torrent, what
 *  else is in it comes next. */
async function playTorrent (id, index) {
  const first = index === undefined ? null : await engine.call('locate', id, index)
  const open = (...what) => openMedia(...what).catch(err => { throw new AppError(plainly(err)) })
  if (![...latest?.list ?? [], ...latest?.kept ?? []].find(row => row.id === id)?.finished) return open([first])
  const { files } = await engine.call('uploadPlan', id, false)
  const films = files.filter(({ to }) => isMedia(to))
  if (!films.length) await engine.call('uploadPlan', id) // Says so if they are gone.
  // An album often comes with a playlist of itself, which would play it twice.
  const alone = films.filter(({ to }) => !isList(to))
  const all = (alone.length ? alone : films).sort((a, b) => inOrder(a.to, b.to))
  const paths = all.map(({ from }) => from)
  const start = first ? paths.indexOf(first) : firstFilm(all)
  await open(start < 0 ? [first] : paths, { start: Math.max(0, start) })
}

/** Plays files from Finder. There is no page to show a problem on, so the Mac does. */
const playFiles = files => openMedia(files).catch(err => dialog.showErrorBox('That can’t be played', plainly(err)))

// ---------------------------------------------------------------------------
// What the page may ask for

function check (good) {
  if (!good) throw new AppError('That didn’t work. Try again.')
}

function checkDir (dir) {
  check(isText(dir, 4096) && (allowedDirs.has(dir) || dir === latest?.settings.dir || dir === app.getPath('downloads')))
}

const commands = {
  async hello () {
    pageReady = true
    engine.call('seen', true).catch(() => {})
    if (latest) tell({ type: 'snapshot', data: latest })
    if (waiting.length) tell({ type: 'add', items: waiting.splice(0) })
    return { home: app.getPath('home') }
  },
  preview (input) {
    check(typeof input === 'string' ? input.length < 100_000 : input instanceof Uint8Array && input.byteLength < MAX_TORRENT_FILE)
    return engine.call('preview', input)
  },
  previewReady (key) { check(isId(key)); return engine.call('previewReady', key) },
  cancelPreview (key) { check(key === undefined || isId(key)); return engine.call('cancelPreview', key) },
  checkDir (dir, key) { checkDir(dir); check(isId(key)); return engine.call('checkDir', dir, key) },
  confirm (choice) {
    check(choice && isId(choice.key) && (choice.selected === null || isIndexes(choice.selected)))
    checkDir(choice.dir)
    return engine.call('confirm', { key: choice.key, dir: choice.dir, selected: choice.selected, reuse: choice.reuse === true })
  },
  pause (id) { check(isId(id)); return engine.call('pause', id) },
  resume (id) { check(isId(id)); return engine.call('resume', id) },
  pauseAll () { return engine.call('pauseAll') },
  resumeAll () { return engine.call('resumeAll') },
  async copyLink (id) { check(isId(id)); clipboard.writeText(await engine.call('link', id)) },
  select (id, files) {
    check(isId(id) && isIndexes(files))
    return engine.call('select', id, files)
  },
  open (id) { check(id === null || isId(id)); return engine.call('open', id) },
  seen (on) { check(typeof on === 'boolean'); return engine.call('seen', on) },
  setSettings (given) {
    const changes = pageSettings(given)
    check(changes)
    if (changes.dir !== undefined) checkDir(changes.dir)
    return engine.call('setSettings', changes)
  },
  async setHome () {
    const home = await place.look()
    if (!home) throw new AppError('Undertow can’t tell which network this is. Connect to your home network and try again.')
    return engine.call('setSettings', { home })
  },
  async logInfo () {
    const { lines, bytes } = await engine.call('logInfo')
    return { lines, bytes }
  },
  async showLog () {
    const { file } = await engine.call('logInfo')
    if (!file) throw new AppError('There is nothing in the log yet.')
    const problem = await shell.openPath(file)
    if (problem) shell.showItemInFolder(file)
  },
  async exportLog () {
    const { file } = await engine.call('logInfo')
    if (!file) throw new AppError('There is nothing in the log yet.')
    const result = await dialog.showSaveDialog(window, {
      defaultPath: path.join(app.getPath('desktop'), 'Undertow log.csv'),
      filters: [{ name: 'Table', extensions: ['csv'] }]
    })
    if (result.canceled) return false
    await fs.copyFile(file, result.filePath)
    return true
  },
  clearLog () { return engine.call('clearLog') },
  async openFile (id, index) {
    check(isId(id) && isIndex(index))
    const file = await engine.call('locate', id, index)
    if (canRun(file, (await fs.stat(file)).mode) && !await sureToOpen(file)) return
    const problem = await shell.openPath(file)
    if (problem) throw new AppError('No app on this Mac can open that file. Use Show in Finder instead.')
  },
  async play (id, index) {
    check(isId(id) && (index === undefined || isIndex(index)))
    await playTorrent(id, index)
  },
  upload (id, account) {
    check(isId(id) && (account === undefined || isText(account, 1000)))
    return upload(id, account)
  },
  cancelUpload (id) { check(isId(id)); uploads.get(id)?.stop.abort() },
  showUpload (id) { check(isId(id) && uploaded.has(id)); shell.showItemInFolder(uploaded.get(id)) },
  async show (id) {
    check(isId(id))
    shell.showItemInFolder(await engine.call('locate', id))
  },
  async remove (id, trash) {
    check(isId(id))
    if (trash === true && uploads.has(id)) throw new AppError('This is still being copied to OneDrive. Wait until it’s done, or stop the copy first.')
    const { files, dirs, kept } = await engine.call('remove', id, trash !== true)
    if (trash !== true) return kept
    let failed = 0
    for (const file of files) await shell.trashItem(file).catch(() => { failed++ })
    await engine.call('removeEmptyDirs', dirs)
    if (failed) throw new AppError(failed === files.length ? 'The files couldn’t be moved to the Trash. They are still in their folder.' : 'Some files couldn’t be moved to the Trash. They are still in their folder.')
  },
  putBack (id) { check(isId(id)); return engine.call('putBack', id) },
  checkKept () { return engine.call('checkKept') },
  async chooseDir (current) {
    const result = await dialog.showOpenDialog(window, {
      defaultPath: isText(current, 4096) && path.isAbsolute(current) ? current : undefined,
      buttonLabel: 'Choose',
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled) return null
    allowedDirs.add(result.filePaths[0])
    return result.filePaths[0]
  },
  chooseTorrent () { return chooseTorrent() },
  opensMagnets () { return app.isDefaultProtocolClient('magnet') },
  openMagnets () { return app.setAsDefaultProtocolClient('magnet') },
  mediaApps () { return ownBundle() && defaultApps(ownBundle()) },
  openMediaType (format) {
    check(ownBundle() && FORMATS.some(({ id }) => id === format))
    return defaultApps(ownBundle(), format)
  }
}

/** Where the built Mac app is, or null when there isn't one, as with npm start. */
const ownBundle = () => process.platform === 'darwin' && app.isPackaged ? path.resolve(process.execPath, '..', '..', '..') : null

/** Asked here rather than in the page, so nothing in the page can skip it. */
async function sureToOpen (file) {
  const { response } = await dialog.showMessageBox(window, {
    type: 'warning',
    message: 'This file can install or run a program on your Mac. Open it?',
    detail: `${path.basename(file).slice(0, 120)}\n\nOpen it only if you trust where this torrent came from. Films, music, pictures and documents never need that.`,
    buttons: ['Don’t Open', 'Open'],
    defaultId: 0,
    cancelId: 0
  })
  return response === 1
}

ipcMain.handle('undertow', async (event, command, args) => {
  try {
    if (!window || event.senderFrame !== window.webContents.mainFrame) throw new Error('Not allowed')
    if (typeof command !== 'string' || !Object.hasOwn(commands, command) || !Array.isArray(args) || args.length > 4) throw new Error('Unknown command')
    return { ok: true, value: await commands[command](...args) }
  } catch (err) {
    if (!(err instanceof AppError)) console.log(`Couldn’t answer the page: ${err?.stack || err}`)
    return { ok: false, ...forPage(err) }
  }
})

// ---------------------------------------------------------------------------
// Links and files from browsers and Finder

function deliver (items) {
  if (!items.length) return
  if (app.isReady()) openWindow()
  if (pageReady) tell({ type: 'add', items })
  else waiting.push(...items)
}

async function readTorrentFile (file) {
  let handle
  try {
    // Something like a pipe could keep us waiting, or never end.
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NONBLOCK)
    const stat = await handle.stat()
    if (!stat.isFile()) throw new Error('Not a file')
    if (stat.size >= MAX_TORRENT_FILE) return { error: 'That file is too big to be a torrent.' }
    return { bytes: new Uint8Array(await handle.readFile()) }
  } catch {
    return { error: 'That file couldn’t be opened.' }
  } finally {
    await handle?.close().catch(() => {})
  }
}

const openFiles = async files => deliver(await Promise.all(files.map(readTorrentFile)))

function openArguments (argv, folder = process.cwd()) {
  deliver(argv.filter(arg => /^magnet:/i.test(arg)).map(text => ({ text })))
  const files = argv.filter(arg => /\.torrent$/i.test(arg) && !arg.startsWith('-'))
  if (files.length) openFiles(files.map(file => path.resolve(folder, file)))
  const media = argv.filter(arg => !arg.startsWith('-') && !/^magnet:/i.test(arg) && isMedia(arg))
  if (media.length) playFiles(media.map(file => path.resolve(folder, file)))
}

async function chooseTorrent () {
  openWindow()
  const result = await dialog.showOpenDialog(window, {
    buttonLabel: 'Open',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Torrent files', extensions: ['torrent'] }]
  })
  if (result.canceled) return false
  await openFiles(result.filePaths)
  return true
}

// ---------------------------------------------------------------------------
// Dock, notifications and sleep

function updateMac () {
  const active = latest.list.filter(row => !row.finished && ACTIVE.has(row.status))
  const text = active.length ? String(active.length) : ''
  if (text !== badge) {
    badge = text
    app.dock?.setBadge(text)
  }
  if (window && !window.isDestroyed()) {
    const size = active.reduce((sum, row) => sum + row.size, 0)
    const have = active.reduce((sum, row) => sum + row.have, 0)
    // The Dock draws its icon again each time, so only when there is something to see.
    const part = size ? Math.floor(Math.min(1, have / size) * 200) / 200 : -1
    if (part !== shownPart) window.setProgressBar(part)
    shownPart = part
  }
  const stayAwake = latest.settings.awake && active.length > 0
  if (stayAwake && awake === null) {
    awake = powerSaveBlocker.start('prevent-app-suspension')
  } else if (!stayAwake && awake !== null) {
    powerSaveBlocker.stop(awake)
    awake = null
  }
}

function finished (info) {
  app.dock?.downloadFinished(info.path)
  if (!Notification.isSupported()) return
  const note = new Notification({ title: 'Download finished', body: info.name })
  notes.add(note)
  note.on('click', () => {
    notes.delete(note)
    engine.call('locate', info.id).then(file => shell.showItemInFolder(file), () => openWindow())
  })
  note.on('failed', (event, error) => console.log(`No notification: ${error}`))
  note.on('close', () => notes.delete(note))
  note.show()
}

// ---------------------------------------------------------------------------
// Menus

function buildMenu () {
  const ask = name => () => {
    openWindow()
    if (pageReady) tell({ type: 'command', name })
    else waiting.push({ command: name })
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'Undertow',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: ask('settings') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'File',
      submenu: [
        { label: 'Add Magnet Link…', accelerator: 'CmdOrCtrl+N', click: ask('add') },
        { label: 'Open Torrent File…', accelerator: 'CmdOrCtrl+O', click: () => chooseTorrent() },
        { type: 'separator' },
        { label: 'Pause All', click: () => engine.call('pauseAll').catch(() => {}) },
        { label: 'Resume All', click: () => engine.call('resumeAll').catch(() => {}) },
        { type: 'separator' },
        { role: 'close' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Find', accelerator: 'CmdOrCtrl+F', click: ask('find') }
      ]
    },
    ...playerMenu(),
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Licences', enabled: app.isPackaged, click: () => shell.openPath(path.join(process.resourcesPath, 'licences')) }
      ]
    }
  ]))
}

// ---------------------------------------------------------------------------
// Starting and quitting

/** Opened from its disk image, or from where it was downloaded, macOS runs the
 *  app from a place that goes away again. Then links and films can't open it. */
function moveToApplications () {
  if (process.platform !== 'darwin' || !app.isPackaged || !/^\/Volumes\/|\/AppTranslocation\//.test(process.execPath)) return false
  const answer = dialog.showMessageBoxSync({
    type: 'question',
    message: 'Move Undertow to Applications?',
    detail: 'It isn’t installed yet. From Applications it can open links and films, and stays when you eject the disk image.',
    buttons: ['Move to Applications', 'Not now'],
    defaultId: 0,
    cancelId: 1
  })
  if (answer !== 0) return false
  try {
    if (app.moveToApplicationsFolder()) return true
  } catch (err) {
    console.log(`Couldn’t move to Applications: ${err.message}`)
  }
  dialog.showErrorBox('Couldn’t move Undertow', 'Drag it to the Applications folder yourself, then open it from there.')
  return false
}

if (!app.requestSingleInstanceLock()) {
  app.exit()
} else {
  app.on('second-instance', (event, argv, folder) => {
    if (app.isReady()) openWindow()
    openArguments(argv.slice(1), folder)
  })
  app.on('open-url', (event, url) => {
    event.preventDefault()
    if (/^magnet:/i.test(url)) deliver([{ text: url }])
  })
  app.on('open-file', (event, file) => {
    event.preventDefault()
    if (!isMedia(file)) return openFiles([file])
    // Several files arrive one by one, so they are gathered into one playlist.
    clearTimeout(gathering)
    gathered.push(file)
    gathering = setTimeout(() => app.whenReady().then(() => playFiles(gathered.splice(0))), 150)
  })
  app.on('activate', openWindow)
  app.on('window-all-closed', () => {}) // Downloads carry on without a window.

  app.on('before-quit', event => {
    if (saved) return
    event.preventDefault()
    if (quitting) return
    quitting = true
    const giveUp = new Promise(resolve => setTimeout(resolve, 6000))
    for (const { stop } of uploads.values()) stop.abort()
    const closed = Promise.all([
      ...[...uploads.values()].map(({ ended }) => ended),
      engine.child ? engine.call('close').catch(() => {}) : null
    ])
    Promise.race([closed, giveUp]).then(() => {
      saved = true
      engine.child?.kill()
      app.quit()
    })
  })

  app.whenReady().then(() => {
    if (moveToApplications()) return // It opens again from there.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => app.quit())
    lockDown()
    registerPlayer()
    // The list of torrents is nobody else's business on a shared Mac.
    fs.chmod(app.getPath('userData'), 0o700).catch(() => {})
    nativeTheme.themeSource = 'light' // Undertow has a light look only, for now.
    buildMenu()
    engine.start()
    place.start()
    // Opened with a film from Finder, so only the player shows. A click on
    // Undertow in the Dock brings up the list.
    if (!gathered.length) openWindow()
    openArguments(process.argv.slice(1))
  }).catch(err => {
    console.log(`Couldn’t start: ${err?.stack || err}`)
    dialog.showErrorBox('Undertow couldn’t start', 'Open it again. If this keeps happening, restart your Mac.')
    app.exit(1)
  })
}
