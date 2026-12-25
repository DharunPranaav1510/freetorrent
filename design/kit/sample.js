// The real window, with sample torrents instead of an engine. It loads the app's
// own index.html, app.css and app.js, so the kit can never show an older design.
// The part after # picks what to show, for example app.html#open or app.html#add,dark

const GB = 1e9
const MB = 1e6
const [scene = 'list', theme = ''] = location.hash.slice(1).split(',')
if (theme === 'dark') document.documentElement.classList.add('dark')

const swarm = (seeders, leechers) => ({ seeders, leechers, allSeeders: seeders * 11, allLeechers: leechers * 6 })
const map = part => Array.from({ length: 96 }, (_, i) => i > 84 ? 'x' : i < part * 84 - 3 ? '9' : i < part * 84 + 4 ? String((i * 7) % 9) : i % 13 ? '0' : '9').join('')

function row (id, name, status, size, part, more = {}) {
  const finished = part === 1
  return { id, name, status, size, have: Math.round(size * part), map: finished ? '9'.repeat(96) : map(part), finished, uploaded: 0, goal: size, down: 0, up: 0, left: null, held: null, plays: false, cloud: false, swarm: null, error: null, ...more }
}

const LIST = [
  row('a', 'ubuntu-26.04-desktop-arm64.iso', 'downloading', 5.9 * GB, 0.64, { down: 18.4 * MB, up: 1.2 * MB, left: 116, swarm: swarm(42, 7) }),
  row('b', 'OpenStreetMap India extract', 'looking', 1.4 * GB, 0.08),
  row('c', 'debian-13-netinst.iso', 'sharing', 737 * MB, 1, { up: 2.6 * MB, uploaded: 412 * MB, swarm: swarm(0, 5) }),
  row('j', 'The Long Way Home, 2026', 'done', 2.1 * GB, 1, { uploaded: 2.1 * GB, plays: true }),
  row('d', 'Blender open movies', 'paused', 12.3 * GB, 0.31),
  row('e', 'magnet link, 3f2a91c0', 'finding', 0, 0, { map: '0'.repeat(96) }),
  row('f', 'fedora-workstation-live.iso', 'queued', 2.6 * GB, 0),
  row('g', 'City trees open data', 'checking', 312 * MB, 0.52),
  row('h', 'NASA Mars mosaics', 'error', 8.8 * GB, 0.77, { error: 'The disk “Photos” isn’t connected. Connect it, then try again.' }),
  row('i', 'Project Gutenberg, May 2026', 'done', 940 * MB, 1, { uploaded: 940 * MB, cloud: true })
]
const kept = (id, name, status, size, part, more = {}) => row(id, name, status, size, part, { kept: true, dir: '/Users/you/Downloads', ...more })
const KEPT = [
  kept('k', 'Big Buck Bunny', 'kept', 276 * MB, 1, { plays: true, cloud: true }),
  kept('l', 'Sintel, all languages', 'part', 1.1 * GB, 0.42),
  kept('m', 'linuxmint-23-cinnamon.iso', 'away', 2.9 * GB, 1, { dir: '/Volumes/Photos/Downloads' })
]
const FILES = [
  { index: 0, path: 'ubuntu-26.04-desktop-arm64.iso', size: 5.8 * GB, have: 3.72 * GB, selected: true, done: false },
  { index: 1, path: 'SHA256SUMS', size: 1200, have: 1200, selected: true, done: true },
  { index: 2, path: 'release-notes.pdf', size: 4.1 * MB, have: 4.1 * MB, selected: true, done: true },
  { index: 3, path: 'extras/wallpapers.zip', size: 96 * MB, have: 0, selected: false, done: false }
]
const settings = { dir: '/Users/you/Downloads', downLimit: 0, upLimit: 500, maxActive: 4, ratio: 1, router: true, awake: true, careful: true, home: true, log: false }
const state = { list: scene === 'empty' ? [] : LIST, kept: scene === 'empty' ? [] : KEPT, down: 0, up: 0, settings, atHome: true, online: true, open: null }
const sum = way => state.list.reduce((total, one) => total + one[way], 0)

let send = () => {}
let free = 214 * GB
let exists = false
const snapshot = () => {
  state.down = sum('down')
  state.up = sum('up')
  send({ type: 'snapshot', data: structuredClone(state) })
}
const PREVIEW = { key: 'k', name: 'Ubuntu 26.04 for Apple Silicon', files: FILES.map(({ index, path, size }) => ({ index, path, size })) }

const COMMANDS = {
  hello: () => ({ home: '/Users/you' }),
  open: id => {
    state.open = id && { id, dir: '/Users/you/Downloads', files: id === 'e' ? null : FILES }
    setTimeout(snapshot)
  },
  select: (id, chosen) => {
    FILES.forEach(file => { file.selected = chosen.includes(file.index) })
    snapshot()
  },
  pause: id => change(id, one => ({ status: one.finished ? 'done' : 'paused', down: 0, up: 0 })),
  resume: id => change(id, one => ({ status: one.finished ? 'sharing' : 'looking', error: null })),
  pauseAll: () => state.list.forEach(one => { if (!one.finished) COMMANDS.pause(one.id) }),
  resumeAll: () => state.list.forEach(one => { if (one.status === 'paused') COMMANDS.resume(one.id) }),
  remove: (id, trash) => {
    const one = state.list.find(one => one.id === id)
    state.list = state.list.filter(one => one.id !== id)
    state.kept = state.kept.filter(one => one.id !== id)
    const stays = Boolean(one?.have) && !trash
    if (stays) state.kept.unshift(kept(id, one.name, one.finished ? 'kept' : 'part', one.size, one.have / one.size, { cloud: one.cloud }))
    snapshot()
    return stays
  },
  putBack: id => {
    const one = state.kept.find(one => one.id === id)
    state.kept = state.kept.filter(one => one.id !== id)
    state.list.unshift(row(id, one.name, one.finished ? 'done' : 'looking', one.size, one.have / one.size, { cloud: one.cloud }))
    snapshot()
  },
  preview: text => {
    if (!/^magnet:/i.test(text)) throw new Error('That isn’t a magnet link. It should start with “magnet:?”.')
    return PREVIEW
  },
  checkDir: () => ({ free, exists }),
  setSettings: changes => {
    Object.assign(settings, changes)
    snapshot()
    return settings
  },
  opensMagnets: () => false,
  logInfo: () => ({ lines: 0, bytes: 0 })
}
function change (id, how) {
  const one = state.list.find(one => one.id === id)
  Object.assign(one, how(one))
  snapshot()
}

window.undertow = {
  call: async (command, ...args) => {
    try {
      return { ok: true, value: await COMMANDS[command]?.(...args) }
    } catch (err) {
      return { ok: false, message: err.message }
    }
  },
  listen: fn => { send = fn }
}

const base = new URL('../../src/ui/', import.meta.url)
const page = new DOMParser().parseFromString(await (await fetch(new URL('index.html', base))).text(), 'text/html')
await Promise.all([...page.querySelectorAll('link[rel="stylesheet"]')].map(link => new Promise((resolve, reject) => {
  const own = document.createElement('link')
  Object.assign(own, { rel: 'stylesheet', href: new URL(link.getAttribute('href'), base).href, onload: resolve, onerror: reject })
  document.head.append(own)
})))
document.body.append(...page.body.children)
await import(new URL('app.js', base).href)
snapshot()

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const press = words => [...document.querySelectorAll('dialog button')].find(el => el.textContent === words)?.click()
const addLink = async text => {
  document.getElementById('add').click()
  await wait(50)
  const input = document.querySelector('dialog input')
  input.value = text
  input.dispatchEvent(new Event('input'))
  press('Continue')
}
const SCENES = {
  open: () => document.querySelector('.row .name').click(),
  drop: () => { document.getElementById('drop').hidden = false },
  add: () => document.getElementById('add').click(),
  wrong: () => addLink('ubuntu please'),
  confirm: () => addLink('magnet:?xt=sample'),
  full: () => {
    free = 2 * GB
    exists = true
    return addLink('magnet:?xt=sample')
  },
  remove: () => document.querySelector('.tool.remove').click(),
  kept: () => [...document.querySelectorAll('.tab')].find(el => el.textContent.startsWith('Downloaded')).click(),
  settings: () => document.getElementById('settings').click()
}
await SCENES[scene]?.()

// Speeds move a little, so the graph and the bars look alive.
if (scene !== 'empty') {
  setInterval(() => {
    for (const one of state.list) {
      if (one.status !== 'downloading') continue
      one.down = 18.4 * MB * (0.86 + Math.random() * 0.28)
      one.have = Math.min(one.size * 0.98, one.have + one.down)
      one.left = (one.size - one.have) / one.down
    }
    snapshot()
  }, 1000)
}
