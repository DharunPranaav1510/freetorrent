// The real app on a stage. Its own code runs unchanged, from the first line. Only
// what is around it is a stand-in: the home folder, the Finder, the Trash, the
// Mac's own dialogs, the network and the battery. So a test never touches the
// computer it runs on, and can also be somebody's Mac on a Linux computer.

import cp from 'node:child_process'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import * as electron from 'electron'

const { app, BrowserWindow, dialog, Notification, powerMonitor, shell } = electron
const HOME = process.env.UNDERTOW_STAGE
const ROOT = path.join(import.meta.dirname, '..', '..')
const MAC = process.platform === 'darwin'

for (const [name, folder] of Object.entries({ home: '', userData: 'Data', sessionData: 'Data', downloads: 'Downloads', desktop: 'Desktop', pictures: 'Pictures', videos: 'Movies', music: 'Music' })) {
  fs.mkdirSync(path.join(HOME, folder), { recursive: true })
  app.setPath(name, path.join(HOME, folder))
}
app.setName('Undertow')

/** What the Mac says when it is asked, and what the app asked of it. */
const stage = globalThis.stage = {
  network: { router: 'f0:09:0d:12:34:56', address: '192.168.68.53' }, // Null when there is none.
  battery: false,
  opensWith: { mkv: 'VLC', mp3: 'Music' }, // Everything else opens with QuickTime Player.
  saysYes: true, // To "Do you want to open these with Undertow?"
  magnets: false,
  choose: [], // What is picked in the next open or save dialog. Nothing means Cancel.
  answer: 0, // The button that is pressed in the Mac's own question.
  did: [], // Everything the app asked for, in order.
  farDisk: false, // Whether OneDrive is on another disk, where a copy takes its time.
  take: () => stage.did.splice(0),
  list: () => BrowserWindow.getAllWindows().find(one => !one.webContents.getURL().startsWith('undertow-player:')),
  player: () => BrowserWindow.getAllWindows().find(one => one.webContents.getURL().startsWith('undertow-player:'))
}
const did = (...what) => stage.did.push(what)

// --- Finder, the Trash and the Mac's own dialogs ------------------------------

shell.showItemInFolder = file => did('show', file)
shell.openPath = async file => { did('open', file); return '' }
shell.openExternal = async url => did('browse', url)
shell.trashItem = async file => {
  did('trash', file)
  const trash = path.join(HOME, 'Trash')
  fs.mkdirSync(trash, { recursive: true })
  fs.renameSync(file, path.join(trash, path.basename(file)))
}
dialog.showOpenDialog = async (...args) => {
  did('choose', args.at(-1))
  const filePaths = stage.choose.splice(0)
  return { canceled: !filePaths.length, filePaths }
}
dialog.showSaveDialog = async (...args) => {
  did('save', args.at(-1))
  const [filePath] = stage.choose.splice(0)
  return { canceled: !filePath, filePath }
}
dialog.showMessageBox = async (...args) => { did('question', args.at(-1)); return { response: stage.answer } }
dialog.showErrorBox = (...words) => did('error', ...words)
Notification.isSupported = () => true
Notification.prototype.show = function () { did('notification', this.title, this.body) }
app.isDefaultProtocolClient = () => stage.magnets
app.setAsDefaultProtocolClient = name => { did('magnets', name); return (stage.magnets = true) }

// --- The network, the battery and the Mac's small programs ---------------------

powerMonitor.isOnBatteryPower = () => stage.battery
os.networkInterfaces = () => stage.network ? { en0: [{ internal: false, family: 'IPv4', address: stage.network.address }] } : {}

const PROGRAMS = {
  '/usr/sbin/networksetup': () => 'Hardware Port: Wi-Fi\nDevice: en0\nEthernet Address: 00:00:00:00:00:00\n',
  '/usr/sbin/scutil': (args, typed) => {
    if (!stage.network) return '  No such key\n'
    if (typed.startsWith('list')) return '  subKey [0] = State:/Network/Service/AB-12/IPv4\n'
    return `<dictionary> {\n  ARPResolvedHardwareAddress : ${stage.network.router}\n  InterfaceName : en0\n}\n`
  },
  '/usr/bin/osascript': ([, , , , , wanted, ...formats]) => {
    did('opens with', wanted)
    if (wanted && stage.saysYes) stage.opensWith[wanted] = 'Undertow'
    return JSON.stringify(formats.map(format => ({ app: stage.opensWith[format] ?? 'QuickTime Player', ours: stage.opensWith[format] === 'Undertow' })))
  },
  '/usr/bin/open': args => { did('start', args.at(-1)); return '' }
}
const { execFile } = cp
cp.execFile = (file, args, ...rest) => {
  if (!Object.hasOwn(PROGRAMS, file)) return execFile(file, args, ...rest)
  const stdin = new PassThrough()
  let typed = ''
  stdin.on('data', data => { typed += data })
  setTimeout(() => rest.at(-1)(null, PROGRAMS[file](args, typed), ''), 50)
  return { stdin }
}
const { copyFile } = fs.promises
fs.promises.copyFile = async (from, to, mode) => {
  if (stage.farDisk && mode & fs.constants.COPYFILE_FICLONE_FORCE) throw Object.assign(new Error('Another disk'), { code: 'EXDEV' })
  return copyFile(from, to, mode)
}
syncBuiltinESMExports()

if (MAC) app.dock.setBadge = text => { stage.badge = text }
else {
  // The app's own files see a Mac. Electron and the packages see what is there.
  Object.defineProperty(process, 'platform', {
    get: () => /\/src\/(?!player\/ffmpeg)/.test(new Error('').stack.split('\n')[2]) ? 'darwin' : 'linux'
  })
  Object.defineProperty(app, 'dock', { value: { setBadge: text => { stage.badge = text }, downloadFinished () {} } })
  BrowserWindow.prototype.setWindowButtonVisibility = () => {}
}

// --- The test's own way in ----------------------------------------------------

process.on('message', async ({ id, code, args }) => {
  try {
    const value = await new Function('electron', 'stage', `return (${code})`)(electron, stage)(...args)
    process.send({ id, value })
  } catch (err) {
    process.send({ id, error: err.stack })
  }
})
process.on('disconnect', () => app.exit())

await import(path.join(ROOT, 'src', 'main.js'))
