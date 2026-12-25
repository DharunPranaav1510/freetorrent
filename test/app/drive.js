// Opens the real app and uses it as a person would: real clicks and keys, on
// what can be seen. A click on something hidden, dimmed or covered fails.

import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { Server as Tracker } from 'bittorrent-tracker'
import createTorrent from 'create-torrent'
import WebTorrent from 'webtorrent'

export const LOCAL = { dht: false, lsd: false, natUpnp: false, natPmp: false, utp: false, tracker: { wrtc: false } }
const MAC = process.platform === 'darwin'
const PICTURES = process.env.PICTURES // A folder for pictures of what was seen.

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
export const sha = data => createHash('sha256').update(data).digest('hex')
export const exists = file => fs.lstat(file).then(() => true, () => false)

export async function until (check, what, ms = 15_000) {
  const end = Date.now() + ms
  let last
  for (;;) {
    try {
      const value = await check()
      if (value) return value
      last = null
    } catch (err) { last = err }
    if (Date.now() > end) throw new Error(`Waited too long for: ${what}${last ? ` (${last.message})` : ''}`)
    await sleep(40)
  }
}

const has = program => spawnSync('which', [program]).status === 0

/** Why the app can’t be opened here. False if it can. */
export const problem = process.getuid?.() === 0
  ? 'Electron doesn’t start for root'
  : !MAC && !has('Xvfb') ? 'there is no screen here, and no Xvfb to make one' : false

/** Linux computers in the cloud have no screen, so this makes one, with a window manager. */
async function screen () {
  if (MAC) return { env: {}, stop () {} }
  const xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1440x900x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] })
  const number = await new Promise((resolve, reject) => {
    xvfb.once('error', reject)
    xvfb.stdio[3].once('data', data => resolve(String(data).trim()))
  })
  const env = { DISPLAY: `:${number}` }
  const manager = has('openbox') && spawn('openbox', { env: { ...process.env, ...env }, stdio: 'ignore' })
  return { env, managed: Boolean(manager), stop () { if (manager) manager.kill(); xvfb.kill() } }
}

// ---------------------------------------------------------------------------
// One window

// Runs in the page. Finds what a person would look at: the topmost dialog, or the menu.
const FIND = `(selector, words) => {
  const shown = el => el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true }) && el.getClientRects().length > 0
  const place = document.querySelector('.menu') ?? [...document.querySelectorAll('dialog[open]')].at(-1) ?? document
  const all = [place, ...place.querySelectorAll(selector)].filter(el => el.matches?.(selector) && shown(el))
  if (words == null) return all
  const said = el => [el.innerText, el.title, el.ariaLabel].map(text => (text ?? '').replace(/\\s+/g, ' ').trim())
  const same = all.filter(el => said(el).includes(words))
  return same.length ? same : all.filter(el => said(el)[0].startsWith(words))
}`

const NAMED = { ' ': 32, Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, F10: 121 }
const MODS = { Alt: 1, Ctrl: 2, Meta: 4, Shift: 8 }

export class Page {
  constructor (url, app) {
    this.app = app
    this.calls = new Map()
    this.next = 1
    this.socket = new WebSocket(url)
    this.socket.onmessage = ({ data }) => {
      const { id, result, error, method, params } = JSON.parse(data)
      if (method === 'Runtime.exceptionThrown') app.errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
      const call = this.calls.get(id)
      this.calls.delete(id)
      if (error) call?.reject(new Error(error.message))
      else call?.resolve(result)
    }
    this.socket.onclose = () => { for (const { reject } of this.calls.values()) reject(new Error('The window closed')) }
    this.ready = new Promise((resolve, reject) => { this.socket.onopen = resolve; this.socket.onerror = () => reject(new Error('Couldn’t reach the window')) })
      .then(() => this.send('Runtime.enable'))
  }

  send (method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.next++
      this.calls.set(id, { resolve, reject })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  /** Runs a function in the page and returns what it returns. */
  async run (fn, ...args) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      expression: `(() => { const find = ${FIND}; return (${fn})(...${JSON.stringify(args)}) })()`, awaitPromise: true, returnByValue: true, userGesture: true
    })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }

  /** The words on what matches, as they are seen. */
  words (selector) { return this.run(`selector => find(selector).map(el => el.innerText.replace(/\\s+/g, ' ').trim())`, selector) }
  async sees (selector, words) { return (await this.run('(selector, words) => find(selector, words).length', selector, words)) > 0 }
  async wait (selector, words, ms) { await until(() => this.sees(selector, words), `“${words ?? selector}”`, ms) }
  async gone (selector, words, ms) {
    await until(async () => !await this.sees(selector, words), `“${words ?? selector}” to go`, ms)
    // Until the next frame, keys still go to the button that was pressed in it.
    await until(() => this.run('() => document.activeElement?.checkVisibility() ?? true'), 'the keys to go to the window again')
    await sleep(60)
  }

  /** The middle of it, once it has stopped moving and nothing is in front of it. */
  async spot (selector, words, ms = 6000) {
    let before
    return until(async () => {
      const found = await this.run(`(selector, words) => {
        const all = find(selector, words)
        const el = all.at(-1)
        if (!el) throw new Error('it isn’t there')
        if (el.disabled || el.ariaDisabled === 'true') throw new Error('it is dimmed')
        // Nobody hits a dialog that is still sliding in: it would move between press and release.
        for (let part = el; part; part = part.parentElement) if (part.getAnimations().some(one => one.playState === 'running' && one.effect.getComputedTiming().endTime !== Infinity)) throw new Error('it is still moving')
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        const box = el.getBoundingClientRect()
        const x = box.x + box.width / 2
        const y = box.y + box.height / 2
        const top = document.elementFromPoint(x, y)
        if (!top || !(el.contains(top) || top.contains(el) || el.closest('label')?.contains(top))) throw new Error('something is in front of it: ' + (top?.outerHTML.slice(0, 80) ?? 'the edge of the window'))
        return { x, y, box: [box.x, box.y, box.width, box.height] }
      }`, selector, words)
      const still = before && found.x === before.x && found.y === before.y
      before = found
      return still && found
    }, `a click on “${words ?? selector}”`, ms)
  }

  async mouse (type, x, y, options = {}) { await this.send('Input.dispatchMouseEvent', { type, x, y, ...options }) }

  async clickAt (x, y, { button = 'left', count = 1 } = {}) {
    await this.mouse('mouseMoved', x, y)
    for (let clickCount = 1; clickCount <= count; clickCount++) {
      await this.mouse('mousePressed', x, y, { button, clickCount })
      await this.mouse('mouseReleased', x, y, { button, clickCount })
    }
  }

  async click (selector, words, options) {
    const { x, y } = await this.spot(selector, words, options?.ms)
    await this.clickAt(x, y, options)
  }

  press (words, options) { return this.click('button', words, options) }

  /** Presses keys, such as "a", "Shift+F10" or "Meta+ArrowLeft". */
  async key (...keys) {
    for (const all of keys) {
      const parts = all === '+' ? ['+'] : all.split(/\+(?=.)/)
      let key = parts.pop()
      if (key === 'Space') key = ' '
      const modifiers = parts.reduce((sum, name) => sum | MODS[name], 0)
      const plain = key.length === 1 && !(modifiers & ~MODS.Shift)
      const windowsVirtualKeyCode = NAMED[key] ?? key.toUpperCase().charCodeAt(0)
      const event = { key: modifiers & MODS.Shift && key.length === 1 ? key.toUpperCase() : key, modifiers, windowsVirtualKeyCode, code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key === ' ' ? 'Space' : key }
      const text = plain ? event.key : key === 'Enter' ? '\r' : undefined
      await this.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...event, text })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
    }
  }

  async type (text) { for (const key of text) await this.key(key === ' ' ? 'Space' : key) }

  /** Empties a field and types in it. */
  async fill (selector, text, words) {
    await this.click(selector, words)
    await this.run('() => document.activeElement.select()')
    await this.key('Backspace')
    await this.type(text)
  }

  /** ⌘V, with this on the clipboard. */
  async paste (text) {
    await this.app.main(({ text }) => electron.clipboard.writeText(text), { text })
    const event = { key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: MAC ? MODS.Meta : MODS.Ctrl }
    await this.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event, commands: ['paste'] })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
  }

  /** Drags files over the middle of the window and lets go. */
  async drop (...files) {
    const [x, y] = await this.run('() => [innerWidth / 2, innerHeight / 2]')
    for (const type of ['dragEnter', 'dragOver', 'drop']) await this.send('Input.dispatchDragEvent', { type, x, y, data: { items: [], files, dragOperationsMask: 1 } })
  }

  async picture (name) {
    if (!PICTURES) return
    await fs.mkdir(PICTURES, { recursive: true })
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    await fs.writeFile(path.join(PICTURES, `${name}.png`), Buffer.from(data, 'base64'))
  }

  /** Buttons and fields that a screen reader couldn't name. */
  async unnamed () {
    const NEEDS = new Set(['button', 'checkbox', 'slider', 'combobox', 'textbox', 'searchbox', 'spinbutton', 'tab', 'option', 'link', 'switch', 'menuitem', 'dialog', 'img'])
    const { nodes } = await this.send('Accessibility.getFullAXTree')
    const bad = nodes.filter(node => !node.ignored && NEEDS.has(node.role?.value) && !node.name?.value)
    return Promise.all(bad.map(async node => {
      const { node: el } = await this.send('DOM.describeNode', { backendNodeId: node.backendDOMNodeId })
      return `${node.role.value}: ${el.nodeName} ${el.attributes?.join(' ')}`
    }))
  }
}

// ---------------------------------------------------------------------------
// The app

class App {
  constructor (home, screen) {
    Object.assign(this, { home, screen, errors: [], log: '', calls: new Map(), next: 1 })
    this.downloads = path.join(home, 'Downloads')
  }

  /** Opens the app. `args` is what a link or a film would add. */
  async start (args = []) {
    // The player finds FFmpeg next to the app, or among the computer's programs.
    const env = { ...process.env, ...this.screen.env, HOME: this.home, UNDERTOW_STAGE: this.home }
    delete env.ELECTRON_RUN_AS_NODE
    this.child = spawn(createRequire(import.meta.url)('electron'), [
      '--remote-debugging-port=0', '--disable-backgrounding-occluded-windows', path.join(import.meta.dirname, 'stage.js'), ...args
    ], { env, cwd: this.home, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
    this.ended = new Promise(resolve => this.child.once('exit', (code, signal) => resolve(code ?? signal)))
    const port = new Promise((resolve, reject) => {
      const start = this.log.length
      const listen = data => {
        this.log += data
        const found = this.log.slice(start).match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/)
        if (found) resolve(found[1])
      }
      this.child.stdout.on('data', listen)
      this.child.stderr.on('data', listen)
      this.ended.then(() => reject(new Error(`Undertow didn’t open:\n${this.log.slice(-2000)}`)))
    })
    this.child.on('message', ({ id, value, error }) => {
      const call = this.calls.get(id)
      this.calls.delete(id)
      if (error) call?.reject(new Error(error))
      else call?.resolve(value)
    })
    this.port = await port
    return this
  }

  /** Runs a function in the app's main process, with `electron` and `stage` at hand. */
  main (fn, ...args) {
    return new Promise((resolve, reject) => {
      const id = this.next++
      this.calls.set(id, { resolve, reject })
      this.child.send({ id, code: String(fn), args }, err => { if (err) reject(err) })
    })
  }

  set (changes) { return this.main(changes => { Object.assign(stage, changes) }, changes) }
  take () { return this.main(() => stage.take()) }

  /** The window whose address has this in it. */
  async window (part) {
    const { webSocketDebuggerUrl } = await until(async () => {
      const all = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json()
      return all.find(one => one.type === 'page' && one.url.includes(part))
    }, `the window ${part}`)
    const page = new Page(webSocketDebuggerUrl, this)
    await page.ready
    return page
  }

  async list () {
    this.page = await this.window('/ui/index.html')
    if (MAC) await this.main(() => electron.app.focus({ steal: true })) // As after a double-click.
    await until(() => this.page.run('() => Boolean(document.querySelector("#empty").checkVisibility() || document.querySelector(".row") || document.querySelector("dialog[open]"))'), 'the list')
    return this.page
  }

  async player () { return this.window('undertow-player:') }

  /** Presses an item in the menu bar. */
  menu (...labels) {
    return this.main(labels => {
      let item = { submenu: electron.Menu.getApplicationMenu() }
      for (const label of labels) {
        const found = item.submenu.items.find(one => one.label === label)
        if (!found) throw new Error(`“${label}” isn’t in the menu. These are: ${item.submenu.items.map(one => one.label).join(', ')}`)
        item = found
      }
      if (!item.enabled) throw new Error(`“${labels.join(', ')}” is dimmed`)
      item.click(undefined, electron.BrowserWindow.getFocusedWindow() ?? undefined, undefined)
    }, labels)
  }

  /** As from a browser, or a double-click in Finder. */
  link (url) { return this.main(url => { electron.app.emit('open-url', { preventDefault () {} }, url) }, url) }
  file (...files) { return this.main(files => { for (const file of files) electron.app.emit('open-file', { preventDefault () {} }, file) }, files) }

  /** The list as it is seen. A new line has no words before the next picture is
   *  drawn, because lines out of sight aren't laid out. A hidden window draws none. */
  async rows () {
    await this.page.run('() => Promise.race([new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))), new Promise(done => setTimeout(done, 300))])')
    return this.page.run(`() => [...document.querySelectorAll('#list .row:not(.leaving)')].filter(el => el.checkVisibility()).map(el => ({
      id: el.dataset.id, name: el.querySelector('.name').innerText, status: el.dataset.status, text: el.innerText.replace(/\\s+/g, ' ').trim(),
      tools: [...el.querySelectorAll('.tool')].filter(tool => tool.checkVisibility()).map(tool => tool.title)
    }))`)
  }

  async row (name) { return (await this.rows()).find(row => row.name === name) }
  async is (name, status, ms) { return until(async () => { const row = await this.row(name); return row && status.split(' ').includes(row.status) && row }, `${name} to be ${status}`, ms) }

  /** Presses one of the small buttons on a torrent's line. */
  async tool (name, title) {
    const { id } = await this.row(name) ?? assert.fail(`${name} isn’t in the list`)
    await this.page.click(`.row[data-id="${id}"] .tool`, title)
  }

  /** Presses Download. The window grows when the file list comes, which would move
   *  the button away from a click at that moment. */
  async download () {
    await until(() => this.page.run('() => Boolean(document.querySelector("dialog[open] .files")?.checkVisibility())'), 'the file list')
    await this.page.press('Download')
  }

  /** Adds a torrent through its link and the confirm window. */
  async add (torrent, { wait = true } = {}) {
    await this.link(torrent.magnet)
    await this.page.wait('dialog h2', torrent.name)
    if (torrent.client.destroyed) await this.page.press('Download') // Nobody can send the file list.
    else await this.download()
    await until(() => this.row(torrent.name), `${torrent.name} in the list`).catch(async err => {
      await this.page.picture(`failed-${torrent.name}`)
      const dimmed = await this.page.run('() => [...document.querySelectorAll("button:disabled")].map(el => el.innerText || el.title)')
      throw new Error(`${err.message}. The window says: ${(await this.page.words('dialog, body')).join(' | ').slice(0, 600)}. Dimmed: ${dimmed}. ${this.log.split('\n').filter(line => !/dbus|ERROR:/.test(line)).slice(-8).join(' / ')}`)
    })
    if (wait) await this.is(torrent.name, 'done sharing', 30_000)
  }

  async saved () { return JSON.parse(await fs.readFile(path.join(this.home, 'Data', 'state.json'), 'utf8')) }

  /** ⌘Q. The app saves first, then ends by itself. */
  async quit () {
    await this.main(() => { setTimeout(() => electron.app.quit()) })
    return Promise.race([this.ended, sleep(10_000).then(() => { throw new Error('Undertow didn’t quit') })])
  }

  async close () {
    this.child.kill('SIGKILL')
    await this.ended
    this.screen.stop()
    await fs.rm(this.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }

  /** Nothing went wrong behind the scenes. */
  quiet () {
    assert.deepEqual(this.errors, [])
    assert.deepEqual(this.log.match(/Unexpected error.*(\n +at .*)*/g), null)
  }
}

/** Opens Undertow with an empty home folder. `log` answers the first question. */
export async function open ({ log = false, args, before } = {}) {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-app-')))
  await before?.(home)
  const app = new App(home, await screen())
  await app.start(args)
  if (log === null) return app
  await app.list()
  await app.page.press(log ? 'Keep a log' : 'Don’t keep a log')
  await app.page.gone('dialog[open]')
  return app
}

// ---------------------------------------------------------------------------
// Someone to download from, on this computer only

export async function makeWorld () {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-world-'))
  const tracker = new Tracker({ udp: false, ws: false, stats: false, interval: 60_000 })
  tracker.on('error', () => {})
  tracker.on('warning', () => {})
  await new Promise(resolve => tracker.listen(0, '127.0.0.1', resolve))
  const announce = `http://127.0.0.1:${tracker.http.address().port}/announce`
  const clients = []

  function person (options) {
    const client = new WebTorrent({ ...LOCAL, ...options })
    client.on('error', () => {})
    clients.push(client)
    return client
  }

  return {
    root,
    /** Makes a torrent of `files`, or of one file if that is a Buffer, and sends it.
     *  `speed` is in bytes a second. With `speed: 0` nobody has it. */
    async torrent (name, files, { speed = -1 } = {}) {
      const dir = await fs.mkdtemp(path.join(root, 'sender-'))
      const all = Buffer.isBuffer(files) ? { [name]: files } : Object.fromEntries(Object.entries(files).map(([file, data]) => [`${name}/${file}`, data]))
      for (const [file, data] of Object.entries(all)) {
        await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true })
        await fs.writeFile(path.join(dir, file), data)
      }
      const bytes = new Uint8Array(await promisify(createTorrent)(path.join(dir, name), { name, pieceLength: 16384, announceList: [[announce]] }))
      const file = path.join(root, `${name}.torrent`)
      await fs.writeFile(file, bytes)
      const seed = person({ uploadLimit: speed || -1 }).add(bytes, { path: dir })
      await Promise.all(['done', 'trackerAnnounce'].map(event => new Promise(resolve => seed.once(event, resolve))))
      const { infoHash: id } = seed
      const torrent = { name, id, bytes, file, files: all, client: seed.client, magnet: `magnet:?xt=urn:btih:${id}&dn=${encodeURIComponent(name)}&tr=${encodeURIComponent(announce)}` }
      torrent.leave = () => new Promise(resolve => torrent.client.destroy(resolve))
      if (!speed) await torrent.leave()
      return torrent
    },
    /** Someone who wants the same torrent. */
    async taker (torrent, options) {
      return person(options).add(torrent.bytes, { path: await fs.mkdtemp(path.join(root, 'taker-')) })
    },
    async close () {
      await Promise.all(clients.map(client => client.destroyed ? null : new Promise(resolve => client.destroy(resolve))))
      await new Promise(resolve => tracker.close(resolve))
      await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  }
}
