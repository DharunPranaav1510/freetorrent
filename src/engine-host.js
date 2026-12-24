// Runs the engine in a process of its own, so checking big files never freezes
// the window. Talks to main.js with plain messages.

import { Engine, removeEmptyDirs } from './engine.js'

const port = process.parentPort
const COMMANDS = new Set([
  'preview', 'previewReady', 'cancelPreview', 'checkDir', 'confirm', 'pause', 'resume',
  'pauseAll', 'resumeAll', 'select', 'remove', 'setSettings', 'locate', 'link', 'setPlace', 'logInfo', 'clearLog', 'uploadPlan', 'setCloud', 'close'
])

let engine = null
let openId = null
let timer = null
let lastSent = 0

// Peers can send anything. One bad message must not stop every download.
const complain = err => port.postMessage({ type: 'log', line: `Ignored an error: ${err?.stack || err}` })
process.on('uncaughtException', complain)
process.on('unhandledRejection', complain)
process.on('SIGINT', () => {}) // Ctrl+C reaches every process. main.js says when to stop.

function send () {
  clearTimeout(timer)
  timer = null
  lastSent = Date.now()
  if (engine) port.postMessage({ type: 'snapshot', data: engine.snapshot(openId) })
}

/** Groups changes, so the window hears from us at most every 60 ms. */
function soon () {
  timer ??= setTimeout(send, Math.max(0, 60 - (Date.now() - lastSent)))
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
      complain(err)
      process.exit(1)
    }
    return
  }
  try {
    port.postMessage({ type: 'reply', n: data.n, ok: true, value: await run(data.command, data.args) })
  } catch (err) {
    port.postMessage({ type: 'reply', n: data.n, ok: false, error: { message: err.message, code: err.code, id: err.id } })
  }
})
