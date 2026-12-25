import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { defaultApps, FORMATS } from '../../src/default-app.js'
const bundle = '/Applications/Undertow.app'
console.time('took'); console.log(await defaultApps(bundle).catch(err => String(err.stack).slice(-1500))); console.timeEnd('took')
const script = fs.readFileSync(new URL('../../src/default-app.js', import.meta.url), 'utf8').split('const SCRIPT = `')[1].split('\n}`')[0].replaceAll('\\\\', '\\') + '\n}'
for (const { id } of FORMATS) {
  try { console.log(id, execFileSync('osascript', ['-l', 'JavaScript', '-e', script, bundle, '', id], { encoding: 'utf8', stdio: 'pipe' }).trim()) } catch (err) { console.log(id, err.stderr) }
}
