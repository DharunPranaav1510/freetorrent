// Writes down the licence of every package that ends up inside the app.

import fs from 'node:fs/promises'
import path from 'node:path'

const PACKAGE = /^\/((?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+)\/package\.json$/
const LICENCE = /^(licen[cs]e|copying|notice|copyright)/i
const LINE = '='.repeat(78)

/** Used for the few packages that name a licence but forget to include its words. */
const TEXTS = {
  'Apache-2.0': (await fs.readFile(path.join(import.meta.dirname, 'licences', 'Apache-2.0.txt'), 'utf8')).trim(),
  MIT: `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`,
  'BSD-2-Clause': `Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`
}

const names = who => [who].flat().map(one => typeof one === 'string' ? one.replace(/ *[<(].*$/, '') : one?.name).filter(Boolean).join(', ')

/** The folders of all packages in a list of the app's files. */
export function packagesIn (files) {
  return files.map(file => file.replaceAll('\\', '/').match(PACKAGE)?.[1]).filter(Boolean).sort()
}

/** Returns { text, missing }. `ours` holds the names of the small stand-ins in stubs/. */
export async function notices (root, files, ours = []) {
  const parts = []
  const missing = []
  const seen = new Set()
  for (const folder of packagesIn(files)) {
    const dir = path.join(root, folder)
    const info = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8'))
    const id = `${info.name} ${info.version}`
    if (!info.name || !info.version || ours.includes(info.name) || seen.has(id)) continue
    seen.add(id)
    const licence = typeof info.license === 'string' ? info.license : info.license?.type || info.licenses?.map(({ type }) => type).join(' or ')
    const words = []
    for (const name of (await fs.readdir(dir)).filter(name => LICENCE.test(name)).sort()) {
      const file = path.join(dir, name)
      if ((await fs.stat(file)).isFile()) words.push((await fs.readFile(file, 'utf8')).trim())
    }
    if (!words.length && TEXTS[licence]) words.push(`Copyright (c) ${names(info.author) || `the authors of ${info.name}`}\n\n${TEXTS[licence]}`)
    if (!words.length) missing.push(`${id} (${licence || 'no licence named'})`)
    const source = typeof info.repository === 'string' ? info.repository : info.repository?.url || info.homepage
    parts.push([LINE, id, `Licence: ${licence || 'see below'}`, source && `Source: ${source}`, LINE, '', words.join('\n\n')].filter(line => line !== undefined).join('\n'))
  }
  return {
    missing,
    text: `Undertow is made with the work of many other people. These are their licences.
Electron and Chromium, which show the window, have theirs in the files next to this one.

${parts.join('\n\n')}
`
  }
}
