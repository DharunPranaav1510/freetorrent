const pages = await (await fetch('http://127.0.0.1:9333/json/list')).json()
const page = pages.find(({ url, type }) => type === 'page' && url.includes('player/'))
if (!page) { console.log('no player', pages.map(p => p.url)); process.exit() }
const socket = new WebSocket(page.webSocketDebuggerUrl)
let next = 0
const waiting = new Map()
socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m) }
const send = (method, params) => new Promise(resolve => { const id = ++next; waiting.set(id, resolve); setTimeout(() => resolve({ late: true }), 9000); socket.send(JSON.stringify({ id, method, params })) })
await new Promise(resolve => { socket.onopen = resolve })
const proto = await send('Runtime.evaluate', { expression: 'AudioContext.prototype', objectGroup: 'x' })
if (proto.late) { console.log(process.argv[2], 'the page does not answer'); process.exit() }
const found = await send('Runtime.queryObjects', { prototypeObjectId: proto.result.result.objectId, objectGroup: 'x' })
const on = async (what, body) => {
  const answer = await send('Runtime.callFunctionOn', { objectId: found.result.objects.objectId, awaitPromise: true, returnByValue: true, functionDeclaration: `async function () {
    const c = this[0], v = document.querySelector('#video'), sleep = ms => new Promise(r => setTimeout(r, ms))
    const quick = p => Promise.race([p.then(() => 'ok', e => String(e)), sleep(1500).then(() => 'hangs')])
    let did = ''
    ${body}
    await sleep(2500)
    return JSON.stringify({ contexts: this.length, did, state: c.state, contextTime: c.currentTime, video: v.currentTime, paused: v.paused, latency: c.baseLatency, rate: c.sampleRate, channels: c.destination.channelCount })
  }` })
  console.log(process.argv[2], what, answer.result?.result?.value ?? JSON.stringify(answer).slice(0, 400))
}
await on('as it is', '')
if (process.argv[2].endsWith('after')) {
  await on('resume', 'did = await quick(c.resume())')
  await on('video pause and play', 'v.pause(); await sleep(200); did = await quick(v.play())')
  await on('suspend and resume', 'did = await quick(c.suspend()) + await quick(c.resume())')
  await on('no speaker and back', 'did = await quick(c.setSinkId({ type: "none" })); await sleep(300); did += await quick(c.setSinkId(""))')
}
process.exit()
