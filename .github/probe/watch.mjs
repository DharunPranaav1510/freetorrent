// Temporary: says every second how the sound is doing while macOS asks about the microphone.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
const wait = Number(process.argv[2])
const film = `${os.homedir()}/films/film.mp4`
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const script = (...lines) => { try { return execFileSync('osascript', lines.flatMap(line => ['-e', line]), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 }).trim() } catch (err) { return `- ${String(err.stderr).trim().slice(-90)}` } }
const text = () => script('tell application "System Events" to get value of every static text of window 1 of process "UserNotificationCenter"')
execFileSync('open', ['-a', '/Applications/Undertow.app', film, '--args', '--remote-debugging-port=9333'])
const began = Date.now()
const time = () => ((Date.now() - began) / 1000).toFixed(1).padStart(5)
let page
while (!page) { await sleep(300); page = await fetch('http://127.0.0.1:9333/json/list').then(answer => answer.json()).then(all => all.find(({ url, type }) => type === 'page' && url.includes('player')), () => null) }
const socket = new WebSocket(page.webSocketDebuggerUrl)
let next = 0
const waiting = new Map()
socket.onmessage = ({ data }) => { const message = JSON.parse(data); waiting.get(message.id)?.(message) }
const send = (method, params) => new Promise(resolve => { const id = ++next; waiting.set(id, resolve); setTimeout(() => resolve({ late: true }), 4000); socket.send(JSON.stringify({ id, method, params })) })
await new Promise(resolve => { socket.onopen = resolve })
let answered = 0
let asked = 0
let good = 0
while (Date.now() - began < (wait + 45) * 1000 && good < 3) {
  const proto = await send('Runtime.evaluate', { expression: 'AudioContext.prototype', objectGroup: 'x' })
  const found = !proto.result?.result?.objectId ? { late: true } : await send('Runtime.queryObjects', { prototypeObjectId: proto.result.result.objectId, objectGroup: 'x' })
  const now = !found.result?.objects ? { late: true } : await send('Runtime.callFunctionOn', { objectId: found.result.objects.objectId, returnByValue: true, functionDeclaration: `function () {
    const c = this[0], v = document.querySelector('#video')
    if (c && !c.told) { c.told = []; c.addEventListener('statechange', () => c.told.push(c.state)); const real = c.resume; c.resume = function () { c.tries = (c.tries ?? 0) + 1; return real.call(c) } }
    return c && { state: c.state, clock: c.currentTime, video: v.currentTime, paused: v.paused, ready: v.readyState, tries: c.tries, told: c.told.splice(0).join() }
  }` })
  const is = now.result?.result?.value
  console.log(time(), JSON.stringify(is ?? now).slice(0, 300))
  good = is?.video > 1 ? good + 1 : 0
  if (!answered) {
    const words = text()
    if (/microphone/.test(words)) {
      if (!asked) { asked = Date.now(); console.log(time(), 'macOS asks:', words) }
      if (Date.now() - asked > wait * 1000) { console.log(time(), 'answered:', script('tell application "System Events" to click (first button of window 1 of process "UserNotificationCenter" whose name starts with "Don")')); answered = Date.now() }
    } else if (/local network/.test(words)) console.log(time(), script('tell application "System Events" to click button "Allow" of window 1 of process "UserNotificationCenter"'))
  }
  await sleep(1000)
}
console.log(good ? 'IT PLAYS' : 'IT IS STUCK')
script('tell application id "in.dharun.undertow" to quit')
process.exit(0)
