const pages = await (await fetch('http://127.0.0.1:9333/json/list')).json()
const page = pages.find(({ url, type }) => type === 'page' && url.includes('player/'))
if (!page) { console.log('no player', pages.map(p => p.url)); process.exit() }
const socket = new WebSocket(page.webSocketDebuggerUrl)
const wait = setTimeout(() => { console.log('page does not answer'); process.exit() }, 8000)
socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { awaitPromise: true, returnByValue: true, expression: `(async () => {
  const v = document.querySelector('#video')
  const at = v.currentTime; await new Promise(r => setTimeout(r, 2000))
  const c = new AudioContext()
  const o = c.createOscillator(); const g = c.createGain(); g.gain.value = 0; o.connect(g).connect(c.destination); o.start()
  await new Promise(r => setTimeout(r, 2000))
  return JSON.stringify({ at, later: v.currentTime, paused: v.paused, ready: v.readyState, error: v.error?.message, fresh: c.state, freshTime: c.currentTime, freshSink: c.sinkId })
})()` } }))
socket.onmessage = ({ data }) => { console.log(process.argv[2], JSON.parse(data).result?.result?.value ?? data); clearTimeout(wait); socket.close() }
