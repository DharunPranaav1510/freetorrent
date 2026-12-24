import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { cloudName, oneDrives, putInOneDrive } from '../src/onedrive.js'

let home, drive, from
before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-cloud-'))
  drive = path.join(home, 'Library', 'CloudStorage', 'OneDrive-Personal')
  from = path.join(home, 'Downloads')
  await fs.mkdir(drive, { recursive: true })
  await fs.mkdir(path.join(home, 'Library', 'CloudStorage', 'GoogleDrive-me'))
  await fs.mkdir(path.join(from, 'sub'), { recursive: true })
  await fs.writeFile(path.join(from, 'a.txt'), 'first')
  await fs.writeFile(path.join(from, 'sub', 'b.txt'), 'second!')
})
after(() => fs.rm(home, { recursive: true, force: true }))

const album = () => ({ name: 'Album', folder: true, files: [{ from: path.join(from, 'a.txt'), to: 'a.txt', size: 5 }, { from: path.join(from, 'sub', 'b.txt'), to: 'sub/b.txt', size: 7 }] })
const tree = async () => (await fs.readdir(drive, { recursive: true })).sort()

test('22. OneDrive folders are found, and only those', async () => {
  assert.deepEqual(await oneDrives(home), [{ path: drive, name: 'Personal' }])
  assert.deepEqual(await oneDrives(path.join(home, 'nobody')), [])
})

test('22. a download is copied, twice without replacing anything', async () => {
  const seen = []
  const first = await putInOneDrive(drive, album(), { onprogress: (done, total) => seen.push([done, total]) })
  assert.equal(first, path.join(drive, 'Undertow', 'Album'))
  assert.equal(await fs.readFile(path.join(first, 'sub', 'b.txt'), 'utf8'), 'second!')
  assert.deepEqual(seen.at(-1), [12, 12])
  assert.equal(await putInOneDrive(drive, album()), path.join(drive, 'Undertow', 'Album 2'))
  const one = { name: 'a.txt', folder: false, files: [album().files[0]] }
  assert.equal(await putInOneDrive(drive, one), path.join(drive, 'Undertow', 'a.txt'))
  assert.equal(await putInOneDrive(drive, one), path.join(drive, 'Undertow', 'a 2.txt'))
  assert.equal(await fs.readFile(path.join(from, 'a.txt'), 'utf8'), 'first', 'the download stays')
})

test('22. a failed or cancelled copy leaves nothing of its own', async () => {
  const before = await tree()
  const broken = album()
  broken.files.push({ from: path.join(from, 'missing'), to: 'c.txt', size: 1 })
  await assert.rejects(putInOneDrive(drive, broken), { code: 'ENOENT' })
  assert.deepEqual(await tree(), before)
  const stop = new AbortController()
  await assert.rejects(putInOneDrive(drive, album(), { signal: stop.signal, onprogress: () => stop.abort() }), { name: 'AbortError' })
  assert.deepEqual(await tree(), before)
  await assert.rejects(putInOneDrive(path.join(home, 'gone'), album()), { code: 'ENOENT' })
  assert.ok(!(await fs.readdir(home)).includes('gone'))
})

test('22. two copies at once never share a name', async () => {
  const both = await Promise.all([putInOneDrive(drive, album()), putInOneDrive(drive, album()), putInOneDrive(drive, album())])
  assert.equal(new Set(both).size, 3)
  for (const dir of both) assert.deepEqual((await fs.readdir(dir, { recursive: true })).sort(), ['a.txt', 'sub', 'sub/b.txt'])
  const one = { name: 'one.txt', folder: false, files: [album().files[0]] }
  assert.equal(new Set(await Promise.all([putInOneDrive(drive, one), putInOneDrive(drive, one)])).size, 2)
})

test('22. only ordinary files are copied', async () => {
  const before = await tree()
  await fs.writeFile(path.join(home, 'private.txt'), 'secret')
  await fs.symlink(path.join(home, 'private.txt'), path.join(from, 'link.txt'))
  execFileSync('mkfifo', [path.join(from, 'pipe.txt')])
  await fs.mkdir(path.join(from, 'folder.txt'))
  for (const odd of ['link.txt', 'pipe.txt', 'folder.txt']) {
    const plan = album()
    plan.files.push({ from: path.join(from, odd), to: odd, size: 1 })
    await assert.rejects(putInOneDrive(drive, plan), { code: 'ODDFILE' }, odd)
  }
  assert.deepEqual(await tree(), before)
})

test('22. a file called OneDrive is not a OneDrive folder', async () => {
  const other = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-cloud-'))
  await fs.mkdir(path.join(other, 'Library', 'CloudStorage', 'OneDrive-Work'), { recursive: true })
  await fs.writeFile(path.join(other, 'Library', 'CloudStorage', 'OneDrive-Old'), '')
  assert.deepEqual((await oneDrives(other)).map(({ name }) => name), ['Work'])
  await fs.rm(other, { recursive: true })
})

test('22. names OneDrive refuses are changed', () => {
  assert.equal(cloudName('Notes. '), 'Notes')
  assert.equal(cloudName('CON'), '_CON')
  assert.equal(cloudName('desktop.ini'), '_desktop.ini')
  assert.equal(cloudName('~$draft.docx'), '_~$draft.docx')
  assert.equal(cloudName('...'), '_')
  assert.equal(cloudName('Ubuntu 24.04.iso'), 'Ubuntu 24.04.iso')
})
