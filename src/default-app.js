// Which app opens a film or a song on a double-click in Finder, and how to make
// that Undertow. Electron can't ask, so a small script asks the Mac itself.

import { execFile } from 'node:child_process'

export const FORMATS = [
  { id: 'mkv', label: 'MKV films' },
  { id: 'mp4', label: 'MP4 films' },
  { id: 'mov', label: 'MOV films' },
  { id: 'avi', label: 'AVI films' },
  { id: 'webm', label: 'WebM films' },
  { id: 'mp3', label: 'MP3 music' },
  { id: 'm4a', label: 'M4A music' },
  { id: 'flac', label: 'FLAC music' },
  { id: 'wav', label: 'WAV music' }
]

const SCRIPT = `
ObjC.import('AppKit')
// macOS 15 and older can't import this part by name, so it is loaded by hand.
$.NSBundle.bundleWithPath('/System/Library/Frameworks/UniformTypeIdentifiers.framework').load
const UTType = $.NSClassFromString('UTType')
function run ([bundle, wanted, ...formats]) {
  const mac = $.NSWorkspace.sharedWorkspace
  const idOf = path => { const found = $.NSBundle.bundleWithPath(path); return found.isNil() ? '' : found.bundleIdentifier.js }
  const ours = idOf(bundle)
  const look = format => {
    const url = mac.URLForApplicationToOpenContentType(UTType.typeWithFilenameExtension(format))
    if (url.isNil()) return { app: '', ours: false }
    const path = url.path.js
    return { app: path.split('/').pop().replace(/\\.app$/, ''), ours: idOf(path) === ours }
  }
  if (wanted) {
    // The Mac asks the person first and doesn't tell us about a "no", so this
    // looks again until the answer is yes or a minute has gone by.
    mac.setDefaultApplicationAtURLToOpenContentTypeCompletionHandler($.NSURL.fileURLWithPath(bundle), UTType.typeWithFilenameExtension(wanted), $())
    for (let i = 0; i < 120 && !look(wanted).ours; i++) $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.5))
  }
  return JSON.stringify(formats.map(look))
}`

const runScript = args => new Promise((resolve, reject) => {
  execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT, ...args], { timeout: 70_000 }, (err, out) => err ? reject(err) : resolve(out))
})

/** What opens each format now: [{ id, label, app, ours }]. With `wanted`, asks
 *  the Mac to open that one with the app at `bundle` first. */
export async function defaultApps (bundle, wanted = '', run = runScript) {
  const found = JSON.parse(await run([bundle, wanted, ...FORMATS.map(({ id }) => id)]))
  return FORMATS.map((format, i) => ({ ...format, app: String(found[i].app), ours: found[i].ours === true }))
}
