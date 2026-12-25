// Temporary: finds out what makes macOS ask for the microphone.
const { app, BrowserWindow, session } = require('electron')
const fs = require('node:fs')
const [what] = process.argv.slice(-1)
app.setPath('userData', '/tmp/probe-' + what)
app.whenReady().then(async () => {
  const ok = what !== 'refused'
  session.defaultSession.setPermissionCheckHandler((c, p, o, d) => ok && (p !== 'media' || d.mediaType === 'audio'))
  session.defaultSession.setPermissionRequestHandler((c, p, a) => a(false))
  fs.writeFileSync('/tmp/p.html', '<p>x')
  const w = new BrowserWindow({ webPreferences: { autoplayPolicy: 'no-user-gesture-required' } })
  await w.loadFile('/tmp/p.html')
  const code = what === 'sound'
    ? 'const c = new AudioContext(); const o = c.createOscillator(); o.connect(c.destination); o.start(); await new Promise(r => setTimeout(r, 4000)); return c.state + c.currentTime'
    : 'return JSON.stringify((await navigator.mediaDevices.enumerateDevices()).map(d => d.kind + " " + d.label))'
  const timer = setTimeout(() => { fs.appendFileSync('/tmp/probe.txt', what + ' no answer\n') }, 9000)
  fs.appendFileSync('/tmp/probe.txt', what + ' ' + await w.webContents.executeJavaScript(`(async () => { ${code} })()`) + '\n')
  clearTimeout(timer)
})
