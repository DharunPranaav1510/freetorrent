// Runs the engine in a process of its own, so checking big files never freezes
// the window. Talks to main.js with plain messages.

import { Engine, TEXT, describe, plainCode, removeEmptyDirs } from './engine.js'

const port = process.parentPort
const COMMANDS = new Set([
  'preview', 'previewReady', 'cancelPreview', 'checkDir', 'confirm', 'pause', 'resume',
  'pauseAll', 'resumeAll', 'select', 'remove', 'putBack', 'checkKept', 'setSettings', 'locate', 'link', 'setPlace', 'logInfo', 'clearLog', 'uploadPlan', 'setCloud', 'close'
])
// The least time between two snapshots, in milliseconds.
const QUICK = 60 // Just after someone did something, so the window answers at once.
const CALM = 250 // Numbers that change faster than this can't be read anyway.
const UNSEEN = 2000 // Nobody can see the window. The Dock still shows how far it is.

let engine = null
let openId = null
let seen = true // Whether the window can be seen.
let asked = -Infinity // When someone last did something.
let timer = null
let due = Infinity // When the timer goes off.
let lastSent = 0
let pause = 0 // Longer when snapshots are a lot of work.
let sent = '' // The last snapshot as text, if no torrent was open.

// Peers can send anything. One bad message must not stop every download.
const complain = err => port.postMessage({ type: 'log', line: `Ignored an error: ${describe(err, true)}` })
process.on('uncaughtException', complain)
process.on('unhandledRejection', complain)
process.on('SIGINT', () => {}) // Ctrl+C reaches every process. main.js says when to stop.

function send () {
  clearTimeout(timer)
  timer = null
  due = Infinity
  lastSent = performance.now() // Unlike Date.now(), it never jumps.
  if (!engine) return
  const data = engine.snapshot(openId)
  // Most of the day nothing happens, and then nobody needs to hear about it. The
  // graph in an open torrent moves on every second, though.
  const text = openId ? '' : JSON.stringify(data)
  if (openId || text !== sent) port.postMessage({ type: 'snapshot', data })
  sent = text
  // An open torrent with thousands of files is slow to send, so do it less often.
  pause = Math.min(1000, 30 * (performance.now() - lastSent))
}

/** Groups changes, so the window doesn't hear from us more often than it needs. */
function soon () {
  const now = performance.now()
  const at = lastSent + Math.max(pause, now - asked < 1000 ? QUICK : seen ? CALM : UNSEEN)
  if (at >= due) return
  clearTimeout(timer)
  due = at
  timer = setTimeout(send, Math.max(0, at - now))
}

async function begin ({ home, defaultDir, about }) {
  const starting = new Engine({ home, defaultDir, about })
  starting.on('change', soon)
  starting.on('done', info => port.postMessage({ type: 'done', info }))
  starting.on('log', line => port.postMessage({ type: 'log', line }))
  await starting.init()
  engine = starting
  port.postMessage({ type: 'ready' })
  send()
  setInterval(soon, 1000)
}

async function run (command, args) {
  if (command === 'open') {
    openId = args[0]
    soon()
    return null
  }
  if (command === 'seen') {
    seen = args[0]
    sent = '' // What the window shows may be old by now.
    soon()
    return null
  }
  if (command === 'removeEmptyDirs') return removeEmptyDirs(args[0])
  if (!COMMANDS.has(command)) throw new Error('Unknown command')
  return engine[command](...args)
}

port.on('message', async ({ data }) => {
  if (data.type === 'begin') {
    try {
      await begin(data)
    } catch (err) {
      port.postMessage({ type: 'log', line: `The engine couldn’t start: ${describe(err, true)}` })
      process.exit(1)
    }
    return
  }
  asked = performance.now()
  soon()
  try {
    const value = await run(data.command, data.args)
    if (timer) send() // So the window already shows what was done when it hears that it's done.
    port.postMessage({ type: 'reply', n: data.n, ok: true, value })
  } catch (err) {
    const code = plainCode(err)
    if (code === 'other') port.postMessage({ type: 'log', line: `${data.command}: ${describe(err, true)}` })
    port.postMessage({ type: 'reply', n: data.n, ok: false, error: { message: TEXT[code], code, id: err.id } })
  }
})
