// Shows the UI kit in your browser. Run it with: npm run kit
// It only answers this computer, and only hands out the files the kit needs.

import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const FOLDERS = ['design/kit', 'src/ui', 'src/player/ui'].map(folder => path.join(root, folder) + path.sep)
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' }

const server = http.createServer(async (request, response) => {
  // In the app the player finds the shared parts at /ui/, so here as well.
  const file = path.join(root, decodeURIComponent(new URL(request.url, 'http://kit').pathname).replace(/^\/ui\//, '/src/ui/'))
  const type = TYPES[path.extname(file)]
  try {
    if (!type || !FOLDERS.some(folder => file.startsWith(folder))) throw new Error('Not part of the kit')
    const body = await fs.readFile(file)
    response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(body)
  } catch {
    response.writeHead(404).end('Not found')
  }
})

server.listen(Number(process.env.PORT) || 0, '127.0.0.1', () => {
  const address = `http://127.0.0.1:${server.address().port}/design/kit/index.html`
  console.log(`The kit is at ${address}\nPress Control-C to stop it.`)
  if (process.platform === 'darwin' && !process.env.PORT) execFile('open', [address])
})
