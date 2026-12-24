// The player's side of the app: its window, and the files and streams that
// window may ask for. Everything reaches it through undertow-player://app/.

import { BrowserWindow, ipcMain, protocol, session } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { audioArgs, probe, stream, videoArgs } from './ffmpeg.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCHEME = 'undertow-player'
const ORIGIN = `${SCHEME}://app`
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.woff2': 'font/woff2' }
const FOLDERS = { player: path.join(HERE, 'ui'), ui: path.join(HERE, '..', 'ui') }
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self'; img-src 'self' data: blob:; media-src blob:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cache-Control': 'no-store'
}

protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

const files = new Map() // Only files opened here can be read: id -> path.
let window = null

async function answer (request) {
  const url = new URL(request.url)
  const [kind, ...rest] = decodeURIComponent(url.pathname).slice(1).split('/')
  const ask = url.searchParams
  if (kind === 'media') {
    const file = files.get(rest[0])
    if (!file) return new Response(null, { status: 404 })
    const at = Math.max(0, Number(ask.get('at')) || 0)
    const track = Number(ask.get('track')) || 0
    if (rest[1] === 'video') return new Response(stream(videoArgs(file, { at, track, copy: ask.get('copy') === '1', hevc: ask.get('hevc') === '1' }), request.signal), { headers: HEADERS })
    if (rest[1] === 'audio') return new Response(stream(audioArgs(file, { at, track }), request.signal), { headers: HEADERS })
  }
  if (FOLDERS[kind] && rest.length === 1 && TYPES[path.extname(rest[0])]) {
    return new Response(await fs.readFile(path.join(FOLDERS[kind], rest[0])), { headers: { ...HEADERS, 'Content-Type': TYPES[path.extname(rest[0])] } })
  }
  return new Response(null, { status: 404 })
}

export async function openMedia (paths) {
  const items = await Promise.all(paths.map(async file => {
    const id = randomUUID()
    files.set(id, file)
    return { id, name: path.basename(file), raw: await probe(file) }
  }))
  if (!window) {
    window = new BrowserWindow({
      width: 1100, height: 680, minWidth: 480, minHeight: 320, show: false, backgroundColor: '#0f0e0d',
      titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 },
      webPreferences: { preload: path.join(HERE, '..', 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'player', autoplayPolicy: 'no-user-gesture-required' }
    })
    window.once('ready-to-show', () => window.show())
    window.on('closed', () => { window = null })
    await window.loadURL(`${ORIGIN}/player/index.html`)
  }
  window.webContents.send('undertow', { type: 'open', items })
  return window
}

export function registerPlayer () {
  session.fromPartition('player').protocol.handle(SCHEME, request => answer(request).catch(() => new Response(null, { status: 500 })))
}
