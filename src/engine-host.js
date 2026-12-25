// Runs the engine in a process of its own, so checking big files never freezes
// the window. Talks to main.js with plain messages.

import { Engine, TEXT, describe, plainCode, removeEmptyDirs } from './engine.js'

const port = process.parentPort
const COMMANDS = new Set([
  'preview', 'previewReady', 'cancelPreview', 'checkDir', 'confirm', 'pause', 'resume',
  'pauseAll', 'resumeAll', 'select', 'remove', 'putBack', 'checkKept', 'setSettings', 'locate', 'link', 'setPlace', 'logInfo', 'clearLog', 'uploadPlan', 'setCloud', 'close'
])

let engine = null
let openId = null
let timer = null
let lastSent = 0
let pause = 60 // Milliseconds between snapshots.

// Peers can send anything. One bad message must not stop every download.
const complain = err => port.postMessage({ type: 'log', line: `Ignored an error: ${describe(err, true)}` })
process.on('uncaughtException', complain)
process.on('unhandledRejection', complain)
process.on('SIGINT', () => {}) // Ctrl+C reaches every process. main.js says when to stop.

function send () {
  clearTimeout(timer)
  timer = null
  lastSent = performance.now() // Unlike Date.now(), it never jumps.
  if (engine) port.postMessage({ type: 'snapshot', data: engine.snapshot(openId) })
  // An open torrent with thousands of files is slow to send, so do it less often.
  pause = Math.min(1000, Math.max(60, 30 * (performance.now() - lastSent)))
}

/** Groups changes, so the window doesn't hear from us more often than it needs. */
function soon () {
  timer ??= setTimeout(send, Math.max(0, pause - (performance.now() - lastSent)))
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
  try {
    port.postMessage({ type: 'reply', n: data.n, ok: true, value: await run(data.command, data.args) })
  } catch (err) {
    const code = plainCode(err)
    if (code === 'other') port.postMessage({ type: 'log', line: `${data.command}: ${describe(err, true)}` })
    port.postMessage({ type: 'reply', n: data.n, ok: false, error: { message: TEXT[code], code, id: err.id } })
  }
})
