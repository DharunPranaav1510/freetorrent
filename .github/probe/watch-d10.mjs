// Only for now: rewrites d10 in this checkout so that it says where its time goes.
import fs from 'node:fs'
import { monitorEventLoopDelay } from 'node:perf_hooks'
const file = 'test/downloads.test.js'
let s = fs.readFileSync(file, 'utf8')
const swap = (from, to) => { if (!s.includes(from)) throw new Error('not found: ' + from); s = s.replace(from, to) }
s += `
import { monitorEventLoopDelay } from 'node:perf_hooks'
import osForProbe from 'node:os'
import inspectorForProbe from 'node:inspector/promises'
const loop = monitorEventLoopDelay({ resolution: 5 })
let at0, cpu0
const out = []
function mark (what) {
  const cpu = process.cpuUsage()
  const use = process.memoryUsage()
  if (at0) out.push(what + ': ' + (performance.now() - at0).toFixed(0) + ' ms, own processor ' + ((cpu.user - cpu0.user + cpu.system - cpu0.system) / 1000).toFixed(0) + ' (system ' + ((cpu.system - cpu0.system) / 1000).toFixed(0) + '), longest block ' + (loop.max / 1e6).toFixed(0) + ', memory ' + (use.rss / 1e6).toFixed(0) + ', load ' + osForProbe.loadavg()[0].toFixed(0) + ', free ' + (osForProbe.freemem() / 1e6).toFixed(0))
  loop.reset(); loop.enable(); at0 = performance.now(); cpu0 = cpu
}
`
const a = s.indexOf("test('d10.")
const b = s.indexOf("\ntest('d11.", a) < 0 ? s.length : s.indexOf('// --- Web servers', a)
let t = s.slice(a, b)
const put = (from, to) => { if (!t.includes(from)) throw new Error('not found: ' + from); t = t.replace(from, to) }
put("  const files = Array", "  const prof = new inspectorForProbe.Session(); prof.connect(); await prof.post('Profiler.enable'); await prof.post('Profiler.start')\n  mark('start')\n  const files = Array")
put("  const { engine, home, dir }", "  mark('make')\n  const { engine, home, dir }")
put("  const id = await add", "  mark('open')\n  const id = await add")
put("  const sender = await person", "  mark('add')\n  const sender = await person")
put("  await isFinished(engine, id)\n", `  const from = performance.now(); let seen = ''
  const watch = setInterval(() => { const t = engine.records[0].rt.run?.torrent; const w = t?.wires?.[0]; const now = [t?.bitfield ? Array.from({ length: 30 }, (_, i) => +t.bitfield.get(i)).reduce((x, y) => x + y, 0) : '-', 'peers', t?._peersLength, 'wires', t?.wires?.length, 'asked', w?.requests.length, 'choked', w?.peerChoking, 'met', sender.met, engine.records[0].rt.run?.phase].join(' '); if (now !== seen) { seen = now; out.push('   ' + (performance.now() - from).toFixed(0) + ': ' + now) } }, 20)
  await isFinished(engine, id, 60_000)
  clearInterval(watch); mark('download')
`)
put("  assert.ok(await again._trustedBits", "  mark('check, close, open again')\n  assert.ok(await again._trustedBits")
const end = t.lastIndexOf('})')
t = t.slice(0, end) + `  const { profile } = await prof.post('Profiler.stop')
  const spent = new Map(); profile.samples.forEach((id, i) => spent.set(id, (spent.get(id) || 0) + profile.timeDeltas[i]))
  const self = new Map(); for (const n of profile.nodes) { const f = n.callFrame; const name = (f.functionName || '?') + ' ' + f.url.split('/').slice(-2).join('/') + ':' + (f.lineNumber + 1); self.set(name, (self.get(name) || 0) + (spent.get(n.id) || 0)) }
  out.push(...[...self].sort((x, y) => y[1] - x[1]).slice(0, 14).map(([name, us]) => '   ' + (us / 1000).toFixed(0) + ' ms ' + name))
  await fs.appendFile(process.env.D10_OUT || '/tmp/d10.txt', out.join('\\n') + '\\n---\\n')
` + t.slice(end)
s = s.slice(0, a) + t + s.slice(b)
fs.writeFileSync(file, s)
