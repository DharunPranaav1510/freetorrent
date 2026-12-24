// Puts finished downloads into the OneDrive folder that Microsoft's own app
// keeps on the Mac. That app then does the uploading, with its own sign-in, so
// Undertow never sees a Microsoft password or account.

import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const OURS = 'Undertow' // The folder inside OneDrive.
const SPARE = 500_000_000 // Bytes to leave free on the disk.
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d|desktop\.ini|\.lock|.*_vti_.*|~\$.*)(\.[^.]*)?$/i

/** The OneDrive folders on this Mac: [{ path, name }]. One for each account. */
export async function oneDrives (home) {
  const base = path.join(home, 'Library', 'CloudStorage')
  const names = await fs.readdir(base).catch(err => {
    if (err.code === 'ENOENT') return []
    throw err
  })
  const found = []
  for (const name of names.filter(name => /^OneDrive(-|$)/.test(name) && !name.startsWith('OneDrive-Shared')).sort()) {
    // If macOS won't say, keep it: the copy then explains what is wrong.
    const isDir = await fs.stat(path.join(base, name)).then(stat => stat.isDirectory(), err => err.code !== 'ENOENT')
    if (isDir) found.push(name)
  }
  return found.map(name => ({ path: path.join(base, name), name: name.replace(/^OneDrive-?/, '') || 'OneDrive' }))
}

/** OneDrive refuses a few names that a Mac allows. */
export function cloudName (name) {
  const clean = name.replace(/["*:<>?/\\|]/g, '').replace(/[. ]+$/, '').trimStart()
  return !clean || RESERVED.test(clean) ? `_${clean}` : clean
}

const exists = file => fs.lstat(file).then(() => true, err => {
  if (err.code === 'ENOENT') return false
  throw err
})

/** "Name", or "Name 2" and so on if that is taken. Never replaces anything. */
async function freeName (dir, name) {
  const { name: stem, ext } = path.parse(name)
  for (let n = 1; ; n++) {
    const tried = n === 1 ? name : `${stem} ${n}${ext}`
    if (!await exists(path.join(dir, tried))) return tried
  }
}

/** Takes a free name with `make`. If something else took it a moment earlier,
 *  such as another copy or OneDrive itself, it tries the next one. */
async function claim (dir, name, make) {
  for (let tries = 1; ; tries++) {
    const target = path.join(dir, await freeName(dir, name))
    try {
      await make(target)
      return target
    } catch (err) {
      if (err.code !== 'EEXIST' || tries === 100) throw err
    }
  }
}

/** Opens a file to copy. A link could lead to something private that was never
 *  part of the download, and a pipe would keep us waiting for ever. */
async function openPlain (file) {
  const odd = () => Object.assign(new Error('Not an ordinary file'), { code: 'ODDFILE' })
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    .catch(err => { throw err.code === 'ELOOP' ? odd() : err })
  if ((await handle.stat()).isFile()) return handle
  await handle.close()
  throw odd()
}

/** Copies one file. On a Mac's own disk this takes no time and no extra space. */
async function copy (from, to, { signal, onbytes }) {
  const input = await openPlain(from)
  try {
    const { size } = await input.stat()
    try {
      await fs.copyFile(from, to, constants.COPYFILE_FICLONE_FORCE | constants.COPYFILE_EXCL)
      onbytes(size)
      return
    } catch (err) {
      if (err.code === 'EEXIST') throw err // Otherwise it can't be cloned, so copy it the slow way.
    }
    const { bavail, bsize } = await fs.statfs(path.dirname(to))
    if (bavail * bsize < size + SPARE) throw Object.assign(new Error('Not enough room'), { code: 'ENOSPC' })
    const count = new Transform({
      transform (chunk, encoding, done) {
        onbytes(chunk.length)
        done(null, chunk)
      }
    })
    // Opened first, and only if nothing is there, so what gets removed below is ours.
    const out = await fs.open(to, 'wx')
    try {
      await pipeline(input.createReadStream({ highWaterMark: 1 << 20, autoClose: false }), count, out.createWriteStream(), { signal })
    } catch (err) {
      await out.close().catch(() => {})
      await fs.rm(to, { force: true }).catch(() => {})
      throw err
    }
  } finally {
    await input.close().catch(() => {})
  }
}

/**
 * Copies a download into `drive`/Undertow. `files` is [{ from, to, size }], with
 * `to` relative. If anything goes wrong, only what this call made is removed.
 * Returns the path of the new file or folder.
 */
export async function putInOneDrive (drive, { name, folder, files }, { signal, onprogress = () => {} } = {}) {
  const base = path.join(drive, OURS)
  const total = files.reduce((sum, file) => sum + file.size, 0)
  let done = 0
  const made = [] // Newest last.
  const makeDir = async dir => {
    if (await exists(dir)) return
    await makeDir(path.dirname(dir))
    try {
      await fs.mkdir(dir)
      made.push([dir, true])
    } catch (err) {
      if (err.code !== 'EEXIST') throw err // Another copy just made it.
    }
  }
  try {
    await fs.access(drive)
    await makeDir(base)
    // Making the folder claims the name, so two copies at once never share one.
    let top = null
    if (folder) {
      top = await claim(base, cloudName(name), dir => fs.mkdir(dir))
      made.push([top, true])
    }
    for (const file of files) {
      signal?.throwIfAborted()
      const parts = file.to.split('/').map(cloudName)
      const dir = folder ? path.join(top, ...parts.slice(0, -1)) : base
      await makeDir(dir)
      const target = await claim(dir, folder ? parts.at(-1) : cloudName(name), to => copy(file.from, to, { signal, onbytes: n => { done += n; onprogress(done, total) } }))
      made.push([target, false])
      top ??= target
    }
    return top
  } catch (err) {
    for (const [item, isDir] of made.reverse()) {
      if (isDir) await fs.rmdir(item).catch(() => {})
      else await fs.rm(item, { force: true }).catch(() => {})
    }
    throw err
  }
}

/** Makes sure Microsoft's app is running, so the upload starts. Stays in the background. */
export function wakeOneDrive () {
  if (process.platform === 'darwin') execFile('/usr/bin/open', ['-g', '-j', '-a', 'OneDrive'], () => {})
}
