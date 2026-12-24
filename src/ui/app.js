// Everything in the window. Names from torrents only ever reach the page as
// text, never as HTML.

import { barLevel, connected, progress, ratio, shortPath, size, speed, status } from './format.js'

const $ = id => document.getElementById(id)
const MAX_TORRENT_FILE = 50 * 1000 * 1000

let home = ''
let state = null // The last snapshot.
let openId = null
const rows = new Map()

/** Asks the app to do something. Throws an error with readable words. */
async function ask (command, ...args) {
  const reply = await window.undertow.call(command, ...args)
  if (reply.ok) return reply.value
  throw Object.assign(new Error(reply.message), { code: reply.code, id: reply.id })
}

// ---------------------------------------------------------------------------
// Building the page

function h (tag, props = {}, ...children) {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value)
    else if (key === 'class') el.className = value
    else if (key in el) el[key] = value
    else el.setAttribute(key, value)
  }
  el.append(...children.flat().filter(child => child !== null && child !== undefined))
  return el
}

const ICONS = {
  down: 'M8 3v9.5M4 8.7l4 4 4-4',
  up: 'M8 13V3.5M4 7.3l4-4 4 4',
  tick: 'm3.5 8.5 3 3 6-7',
  pause: 'M5.7 4v8M10.3 4v8',
  play: 'M5.2 3.6v8.8L12.3 8z',
  clock: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11M8 5v3.2l2 1.3',
  look: 'M7.2 3a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4M10.4 10.4l2.8 2.8',
  check: 'M13.5 8a5.5 5.5 0 1 1-3.6-5.2M5.8 8.2l1.7 1.7 3-3.6',
  warn: 'M8 4v5M8 11.9v.1',
  retry: 'M13 8a5 5 0 1 1-1.6-3.7M13 2.2v2.6h-2.6',
  folder: 'M2 4.4c0-.6.4-1 1-1h3l1.5 1.6H13c.6 0 1 .4 1 1v5.6c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z',
  remove: 'm4.2 4.2 7.6 7.6M11.8 4.2l-7.6 7.6',
  arrow: 'M6 3.8 10.2 8 6 12.2',
  plus: 'M8 3.5v9M3.5 8h9',
  alert: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2M8 5v3.4M8 10.9v.1'
}

function icon (name, pixels = 15, weight = 1.6) {
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  const line = document.createElementNS(NS, 'path')
  const attributes = { viewBox: '0 0 16 16', width: pixels, height: pixels, fill: 'none', stroke: 'currentColor', 'stroke-width': weight, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }
  for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, value)
  line.setAttribute('d', ICONS[name])
  svg.append(line)
  return svg
}

const setText = (el, text) => { if (el.textContent !== text) el.textContent = text }
const button = (text, props = {}) => h('button', { type: 'button', ...props, class: `button ${props.class || ''}` }, text)

function speedLabel (direction, pixels) {
  const text = h('span')
  const el = h('span', { class: `speed ${direction}`, hidden: true }, icon(direction, pixels, 2.2), text)
  el.show = bytes => {
    const words = speed(bytes)
    el.hidden = !words
    setText(text, words)
    el.setAttribute('aria-label', `${direction === 'down' ? 'Downloading' : 'Uploading'} at ${words}`)
  }
  return el
}

function canvasPen (canvas) {
  const { clientWidth: width, clientHeight: height } = canvas
  const scale = window.devicePixelRatio || 1
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const pen = canvas.getContext('2d')
  pen.scale(scale, scale)
  const style = getComputedStyle(canvas)
  return { pen, width, height, colour: name => style.getPropertyValue(name) }
}

/** The piece map: 96 cells that fill from the bottom as their pieces arrive. */
function drawMap (canvas, map) {
  const { pen, width, height, colour } = canvasPen(canvas)
  if (!width) return
  const gap = 2
  const cell = (width - gap * (map.length - 1)) / map.length
  const [empty, begun, full, skipped] = ['--track', '--peach', '--orange', '--soft'].map(colour)
  for (let i = 0; i < map.length; i++) {
    const x = i * (cell + gap)
    if (map[i] === 'x') {
      pen.fillStyle = skipped
      pen.globalAlpha = 0.5
      pen.fillRect(x, height - 1.5, cell, 1.5)
      pen.globalAlpha = 1
      continue
    }
    pen.save()
    pen.beginPath()
    pen.roundRect(x, 0, cell, height, 2)
    pen.clip()
    pen.fillStyle = map[i] === '0' ? empty : begun
    pen.fillRect(x, 0, cell, height)
    const filled = height * Number(map[i]) / 9
    pen.fillStyle = full
    pen.fillRect(x, height - filled, cell, filled)
    pen.restore()
  }
}

/** The decoration in an empty window: the piece map as a wave. */
function drawWave (canvas) {
  const { pen, width, height, colour } = canvasPen(canvas)
  if (!width) return
  const [empty, full] = ['--track', '--orange'].map(colour)
  const step = 11
  const bar = 7
  for (let i = 0; i * step + bar <= width; i++) {
    const tall = height * (0.54 + 0.23 * Math.sin(i / 2.6 - 1) + 0.06 * Math.sin(i * 1.3))
    for (const [style, y, length] of [[empty, 0, height], [full, height - tall, tall]]) {
      pen.fillStyle = style
      pen.beginPath()
      pen.roundRect(i * step, y, bar, length, bar / 2)
      pen.fill()
    }
  }
}

// ---------------------------------------------------------------------------
// Rows

const MARKS = { downloading: 'down', sharing: 'up', done: 'tick', paused: 'pause', queued: 'clock', looking: 'look', finding: 'look', checking: 'check', error: 'warn' }

/** What the first button of a row does right now. */
function mainAction (row) {
  if (row.status === 'error') return { icon: 'retry', label: 'Try again', command: 'resume' }
  if (row.status === 'paused') return { icon: 'play', label: 'Resume', command: 'resume' }
  if (row.status === 'done') return { icon: 'play', label: 'Share again', command: 'resume' }
  return { icon: 'pause', label: 'Pause', command: 'pause' }
}

const act = (command, ...args) => ask(command, ...args).catch(err => alertBox('That didn’t work', err.message))

function makeRow (id) {
  const view = { id, row: null, details: null }
  const mark = h('span', { class: 'mark', 'aria-hidden': 'true' })
  const label = h('span', { class: 'cut' })
  const name = h('button', { type: 'button', class: 'name', onclick: () => toggle(id) }, icon('arrow', 12, 1.9), label)
  const tool = (glyph, onclick) => h('button', { type: 'button', class: 'tool', onclick }, ...(glyph ? [icon(glyph)] : []))
  const main = tool(null, () => act(mainAction(view.row).command, id))
  const show = tool('folder', () => act('show', id))
  const remove = tool('remove', () => removeDialog(view.row))
  const fill = h('i')
  const bar = h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 }, fill)
  const words = h('span', { class: 'cut' })
  const amount = h('span')
  const down = speedLabel('down', 11)
  const up = speedLabel('up', 11)
  const el = h('li', { class: 'row', oncontextmenu: event => rowMenu(event, view.row) },
    mark,
    h('div', {},
      h('div', { class: 'head' }, name, h('div', { class: 'tools' }, main, show, remove)),
      bar,
      h('div', { class: 'foot' }, words, h('span', { class: 'numbers' }, amount, down, up))
    )
  )

  view.el = el
  view.update = row => {
    const before = view.row
    view.row = row
    if (before?.status !== row.status) {
      el.dataset.status = row.status
      mark.replaceChildren(icon(MARKS[row.status], 16, 1.9))
      bar.hidden = row.status === 'done'
    }
    if (before?.status !== row.status || before.name !== row.name) {
      const action = mainAction(row)
      setText(label, row.name)
      label.title = row.name
      main.replaceChildren(icon(action.icon))
      for (const [tip, target] of [[action.label, main], ['Show in Finder', show], ['Remove', remove]]) {
        target.title = tip
        target.setAttribute('aria-label', `${tip}: ${row.name}`)
      }
      bar.setAttribute('aria-label', `${row.status === 'sharing' ? 'Sent back' : 'Progress'}: ${row.name}`)
    }
    const level = barLevel(row)
    // Sliding only makes sense while the bar is measuring the same thing.
    if (before?.status !== row.status) {
      fill.style.transition = 'none'
      requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.transition = '' }))
    }
    fill.style.width = `${level * 100}%`
    bar.setAttribute('aria-valuenow', Math.floor(level * 100))
    setText(words, status(row))
    setText(amount, progress(row))
    down.show(row.down)
    up.show(row.up)

    const isOpen = row.id === openId
    el.classList.toggle('open', isOpen)
    name.setAttribute('aria-expanded', isOpen)
    if (isOpen && state.open?.id === id) {
      if (!view.details) {
        view.details = makeDetails(id)
        el.append(view.details.el)
      }
      view.details.update(row, state.open)
    } else if (!isOpen && view.details) {
      view.details.el.remove()
      view.details = null
    }
  }
  return view
}

function toggle (id, force) {
  openId = openId === id && !force ? null : id
  ask('open', openId).catch(() => {})
  render()
}

/** A list of files with tick boxes. Used in the open row and when confirming.
 *  `keepOne` stops the last tick from being taken away. */
function fileList (files, { keepOne = false, onchange, onopen } = {}) {
  const items = files.map(file => {
    const box = h('input', { type: 'checkbox', checked: file.selected ?? true, onchange: changed })
    const amount = h('span', { class: 'size' })
    const open = onopen && h('button', { type: 'button', class: 'link', 'aria-label': `Open ${file.path}`, onclick: () => onopen(file.index) }, 'Open')
    const el = h('li', { class: 'file' }, h('label', {}, box, h('span', { class: 'cut', title: file.path }, file.path)), amount, open)
    return { file, box, amount, open, el }
  })
  const all = h('input', {
    type: 'checkbox',
    onchange: () => {
      items.forEach(item => { item.box.checked = all.checked })
      changed()
    }
  })
  const chosen = () => items.filter(item => item.box.checked).map(item => item.file.index)

  function refresh () {
    const count = chosen().length
    all.checked = count === items.length
    all.indeterminate = count > 0 && count < items.length
    all.disabled = keepOne && count === items.length
    for (const item of items) {
      item.el.classList.toggle('off', !item.box.checked)
      item.box.disabled = keepOne && count === 1 && item.box.checked
    }
  }
  function changed () {
    refresh()
    onchange?.(chosen())
  }
  function update (list, ticks = true) {
    list.forEach((file, i) => {
      const item = items[i]
      if (ticks) item.box.checked = file.selected
      const part = item.box.checked && !file.done && file.have !== undefined
      setText(item.amount, part ? `${size(file.have)} of ${size(file.size)}` : size(file.size))
      if (item.open) item.open.style.visibility = file.done ? 'visible' : 'hidden'
    })
    refresh()
  }

  const el = h('ul', { class: 'files' },
    items.length > 1 ? h('li', { class: 'file all' }, h('label', {}, all, h('span', { class: 'cut' }, `All ${items.length} files`))) : null,
    items.map(item => item.el))
  update(files.map(file => ({ selected: true, ...file })))
  return { el, update, chosen, count: items.length }
}

function makeDetails (id) {
  const canvas = h('canvas', { class: 'map', 'aria-hidden': 'true' })
  const fact = (name, title) => {
    const value = h('dd')
    const el = h('div', { title }, h('dt', {}, name), value)
    return { el, show: text => { el.hidden = text === null; setText(value, text ?? '') } }
  }
  const seeders = fact('Seeders', 'People who have the whole torrent. The first number is how many you are connected to, the second is how many the tracker knows.')
  const leechers = fact('Leechers', 'People who are still downloading it. The first number is how many you are connected to, the second is how many the tracker knows, which can include you.')
  const uploaded = fact('Uploaded', 'How much you have sent to other people.')
  const shared = fact('Ratio', 'Uploaded divided by the size of the torrent. At 1.00 you have given back as much as you took.')
  const facts = h('dl', { class: 'facts' }, seeders.el, leechers.el, uploaded.el, shared.el)
  const place = h('div')
  const saved = h('p', { class: 'saved' })
  const el = h('div', { class: 'details' }, canvas, facts, place, saved)
  let files = null
  let saving = 0
  let drawn = ''

  async function choose (selected) {
    saving++
    await act('select', id, selected)
    saving--
  }
  return {
    el,
    redraw: () => { drawn = '' },
    update (row, open) {
      if (open.files && files?.count !== open.files.length) {
        files = fileList(open.files, { keepOne: true, onchange: choose, onopen: index => act('openFile', id, index) })
        place.replaceChildren(files.el)
      }
      // While a change is being saved, an older snapshot must not undo a tick.
      files?.update(open.files, saving === 0)
      const who = row.swarm
      seeders.show(who && connected(who.seeders, who.allSeeders))
      leechers.show(who && connected(who.leechers, who.allLeechers))
      uploaded.show(size(row.uploaded))
      shared.show(ratio(row))
      setText(saved, open.files ? `Saved in ${shortPath(open.dir, home)}` : 'The files will show here once the list arrives.')
      if (drawn !== row.map) {
        drawn = row.map
        drawMap(canvas, row.map)
      }
    }
  }
}

const down = speedLabel('down', 12)
const up = speedLabel('up', 12)

function render () {
  if (!state) return
  down.show(state.down)
  up.show(state.up)
  const list = $('list')
  const wasEmpty = $('empty').hidden
  list.hidden = state.list.length === 0
  $('empty').hidden = state.list.length > 0
  if (wasEmpty && !$('empty').hidden) drawWave($('wave'))

  const alive = new Set(state.list.map(row => row.id))
  for (const [id, view] of rows) {
    if (alive.has(id)) continue
    view.el.remove()
    rows.delete(id)
    if (openId === id) openId = null
  }
  state.list.forEach((row, i) => {
    let view = rows.get(row.id)
    if (!view) rows.set(row.id, view = makeRow(row.id))
    if (list.children[i] !== view.el) list.insertBefore(view.el, list.children[i] || null)
    view.update(row)
  })
}

// ---------------------------------------------------------------------------
// Right-click menu

let closeMenu = () => {}

function rowMenu (event, row) {
  event.preventDefault()
  closeMenu()
  const from = document.activeElement
  const item = (glyph, label, run) => h('button', { type: 'button', role: 'menuitem', tabIndex: -1, onclick: () => { closeMenu(); run() } }, icon(glyph), label)
  const action = mainAction(row)
  const items = [
    item(action.icon, action.label, () => act(action.command, row.id)),
    item('folder', 'Show in Finder', () => act('show', row.id)),
    item('remove', 'Remove', () => removeDialog(row))
  ]
  const menu = h('div', { class: 'menu', role: 'menu', 'aria-label': row.name }, items[0], items[1], h('hr'), items[2])
  document.body.append(menu)
  menu.style.left = `${Math.min(event.clientX, innerWidth - menu.offsetWidth - 8)}px`
  menu.style.top = `${Math.min(event.clientY, innerHeight - menu.offsetHeight - 8)}px`

  const controller = new AbortController()
  const { signal } = controller
  closeMenu = () => {
    controller.abort()
    menu.remove()
    closeMenu = () => {}
    from?.focus?.()
  }
  menu.addEventListener('keydown', e => {
    const at = items.indexOf(document.activeElement)
    if (e.key === 'ArrowDown') items[(at + 1) % items.length].focus()
    else if (e.key === 'ArrowUp') items[(at - 1 + items.length) % items.length].focus()
    else if (e.key === 'Escape' || e.key === 'Tab') closeMenu()
    else return
    e.preventDefault()
  })
  document.addEventListener('pointerdown', e => { if (!menu.contains(e.target)) closeMenu() }, { signal, capture: true })
  window.addEventListener('blur', () => closeMenu(), { signal })
  window.addEventListener('resize', () => closeMenu(), { signal })
  $('list').addEventListener('scroll', () => closeMenu(), { signal })
  menu.tabIndex = -1
  menu.focus({ focusVisible: false })
}

// ---------------------------------------------------------------------------
// Dialogs

const dialogOpen = () => document.querySelector('dialog[open]') !== null

/** Shows a dialog. The promise ends when it closes, with what was chosen. */
function showDialog (className, build) {
  const el = h('dialog', { class: className })
  const done = Promise.withResolvers()
  let answer = null
  const close = value => {
    answer = value ?? null
    el.close()
  }
  el.append(...build(close, el))
  const title = el.querySelector('h2')
  title.id = `title-${Math.random().toString(36).slice(2)}`
  el.setAttribute('aria-labelledby', title.id)
  el.addEventListener('close', () => {
    el.remove()
    done.resolve(answer)
  })
  document.body.append(el)
  el.showModal()
  return done.promise
}

function alertBox (title, text) {
  return showDialog('alert', close => [h('div', { class: 'dialog-body' },
    h('img', { class: 'badge', src: 'icon.svg', alt: '' }),
    h('h2', {}, title),
    h('p', { class: 'sub' }, text),
    h('div', { class: 'stack' }, button('OK', { class: 'main', autofocus: true, onclick: () => close() })))])
}

async function removeDialog (row) {
  const choice = await showDialog('alert', close => [h('div', { class: 'dialog-body' },
    h('img', { class: 'badge', src: 'icon.svg', alt: '' }),
    h('h2', {}, 'Remove from the list?'),
    h('p', { class: 'sub' }, row.name),
    h('div', { class: 'stack' },
      button('Keep files', { class: 'main', autofocus: true, onclick: () => close('keep') }),
      button('Move files to Trash', { class: 'danger', onclick: () => close('trash') }),
      button('Cancel', { onclick: () => close() })))])
  if (choice) act('remove', row.id, choice === 'trash')
}

const notice = (text, kind = '') => h('p', { class: `notice ${kind}`, role: 'alert' }, icon('alert', 16), h('span', {}, text))

/** The "Add a torrent" dialog. Its answer is a preview, ready to confirm. */
function addDialog () {
  return showDialog('', close => {
    const problem = h('div')
    const input = h('input', { type: 'text', placeholder: 'magnet:?', autocomplete: 'off', spellcheck: false, autofocus: true })
    const go = button('Continue', { class: 'main', type: 'submit', disabled: true })
    input.addEventListener('input', () => {
      go.disabled = !input.value.trim()
      input.classList.remove('wrong')
      problem.replaceChildren()
    })
    const submit = async event => {
      event.preventDefault()
      if (go.disabled) return
      go.disabled = true
      try {
        close({ preview: await ask('preview', input.value) })
      } catch (err) {
        if (err.code === 'duplicate') return close({ error: err })
        go.disabled = false
        input.classList.add('wrong')
        problem.replaceChildren(notice(err.message))
        input.focus()
      }
    }
    const pick = async () => { if (await ask('chooseTorrent').catch(() => false)) close() }
    const form = h('form', { onsubmit: submit },
      h('div', { class: 'dialog-body' },
        h('h2', {}, 'Add a torrent'),
        h('label', { class: 'field' }, 'Magnet link', input),
        problem),
      h('div', { class: 'dialog-foot' },
        button('Open a .torrent file', { class: 'push', onclick: pick }),
        button('Cancel', { onclick: () => close() }),
        go))
    return [form]
  })
}

/** Shows what is in a torrent and asks before anything downloads. */
async function confirmDialog (preview) {
  const { key } = preview
  let dir = state.settings.dir
  let space = null
  let files = null
  let list = null
  let closed = false

  const added = await showDialog('', close => {
    const title = h('h2')
    const line = h('p', { class: 'sub' })
    const place = h('div')
    const folder = h('span', { class: 'cut' })
    const extra = h('div')
    const problem = h('div')
    const reuse = h('input', { type: 'checkbox' })
    const go = button('Download', { class: 'main', type: 'submit', autofocus: true })
    const reuseRow = h('label', { class: 'reuse' }, reuse, h('span', {}, 'Something with this name is already there. Continue that download instead of making a new folder. Files that don’t match will be replaced.'))

    const refresh = () => {
      const free = space ? `${size(space.free)} free` : ''
      setText(folder, shortPath(dir, home))
      folder.title = dir
      if (!files) {
        setText(line, 'Finding the file list. You can start now and it will carry on by itself.')
        return
      }
      const ticked = new Set(list.chosen())
      const need = files.reduce((sum, file) => sum + (ticked.has(file.index) ? file.size : 0), 0)
      setText(line, [ticked.size ? `${size(need)} to download` : 'Nothing to download', free].filter(Boolean).join(', '))
      go.disabled = ticked.size === 0
      const parts = []
      if (space?.exists) parts.push(reuseRow)
      if (space && need > space.free) parts.push(notice(`There isn’t enough space in this folder. Free up ${size(need - space.free)} or choose another one.`, 'warn'))
      extra.replaceChildren(...parts)
    }
    const look = async () => {
      const asked = dir
      try {
        const found = await ask('checkDir', asked, key)
        if (asked !== dir) return
        space = found
        problem.replaceChildren()
      } catch (err) {
        if (asked !== dir) return
        space = null
        problem.replaceChildren(notice(err.message))
      }
      refresh()
    }
    const showFiles = info => {
      files = info.files
      setText(title, info.name)
      if (files) {
        list = fileList(files, { onchange: refresh })
        place.replaceChildren(list.el)
      }
      refresh()
      look()
    }
    const change = async () => {
      const picked = await ask('chooseDir', dir).catch(() => null)
      if (!picked) return
      dir = picked
      reuse.checked = false
      look()
    }
    const submit = async event => {
      event.preventDefault()
      if (go.disabled) return
      go.disabled = true
      try {
        const selected = list && list.chosen().length < files.length ? list.chosen() : null
        close(await ask('confirm', { key, dir, selected, reuse: Boolean(space?.exists && reuse.checked) }))
      } catch (err) {
        go.disabled = false
        problem.replaceChildren(notice(err.message))
      }
    }

    showFiles(preview)
    if (!files) {
      ask('previewReady', key).then(info => { if (!closed) showFiles(info) }, err => {
        if (!closed && err.code !== 'expired') problem.replaceChildren(notice(err.message))
      })
    }
    return [h('form', { onsubmit: submit },
      h('div', { class: 'dialog-body' }, title, line, place,
        h('div', { class: 'save-to' }, h('span', {}, 'Save to'), folder, button('Change', { onclick: change })),
        extra, problem),
      h('div', { class: 'dialog-foot' }, h('span', { class: 'push' }), button('Cancel', { onclick: () => close() }), go))]
  })
  closed = true
  if (!added) ask('cancelPreview', key).catch(() => {})
}

function settingsDialog () {
  const now = state.settings
  return showDialog('settings', close => {
    const problem = h('div')
    const apply = async changes => {
      try {
        const saved = await ask('setSettings', changes)
        problem.replaceChildren()
        return saved
      } catch (err) {
        problem.replaceChildren(notice(err.message))
        return state.settings
      }
    }
    const line = (label, control, { note, unit } = {}) => {
      const small = note === undefined ? null : h('small', {}, note)
      return h('label', { class: 'setting' }, h('span', {}, label, small), control, unit === undefined ? null : h('span', { class: 'unit' }, unit))
    }
    const number = (key, max, min = 0) => h('input', {
      class: 'number',
      type: 'number',
      min,
      max,
      step: 1,
      value: now[key],
      onchange: async event => {
        const input = event.target
        input.value = (await apply({ [key]: input.value }))[key]
      }
    })
    const toggle = key => h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: now[key], onchange: event => apply({ [key]: event.target.checked }) })

    const folder = h('small', { class: 'cut' }, shortPath(now.dir, home))
    const change = button('Change', {
      'aria-label': 'Change the download folder',
      onclick: async () => {
        const picked = await ask('chooseDir', state.settings.dir).catch(() => null)
        if (picked) setText(folder, shortPath((await apply({ dir: picked })).dir, home))
      }
    })
    const choices = [[0, 'Don’t share'], [1, 'Until I’ve sent back as much as I got'], [2, 'Until I’ve sent back twice as much'], [-1, 'Until I stop it']]
    const sharing = h('select', { class: 'select', onchange: event => apply({ ratio: Number(event.target.value) }) },
      choices.map(([value, label]) => h('option', { value, selected: value === now.ratio }, label)))

    const magnetNote = h('small')
    const magnets = button('Open them with Undertow', { onclick: async () => { await ask('openMagnets').catch(() => {}); lookAtMagnets() } })
    const lookAtMagnets = async () => {
      const ours = await ask('opensMagnets').catch(() => false)
      magnets.hidden = ours
      setText(magnetNote, ours ? 'They open with Undertow' : 'They open with another app')
    }
    lookAtMagnets()

    return [
      h('div', { class: 'dialog-body' },
        h('h2', {}, 'Settings'),
        h('div', { class: 'group' },
          h('div', { class: 'setting' }, h('div', {}, 'Download folder', folder), change),
          line('Download limit', number('downLimit', 10_000_000), { note: '0 means no limit', unit: 'KB/s' }),
          line('Upload limit', number('upLimit', 10_000_000), { note: '0 means no limit', unit: 'KB/s' }),
          line('Downloads at once', number('maxActive', 20, 1), { unit: '' })),
        h('div', { class: 'group' },
          line('Sharing', sharing),
          line('Ask the router to open ports', toggle('router'), { note: 'Takes effect after reopening Undertow' })),
        h('div', { class: 'group' },
          line('Keep the Mac awake while downloading', toggle('awake')),
          h('div', { class: 'setting' }, h('div', {}, 'Magnet links', magnetNote), magnets)),
        problem),
      h('div', { class: 'dialog-foot' }, h('span', { class: 'push' }), button('Done', { class: 'main', autofocus: true, onclick: () => close() }))
    ]
  })
}

// ---------------------------------------------------------------------------
// Adding, one at a time

const queue = []
let working = false

function add (...items) {
  queue.push(...items)
  workThrough()
}

async function workThrough () {
  if (working || dialogOpen() || !state) return
  working = true
  try {
    while (queue.length) await handle(queue.shift())
  } finally {
    working = false
  }
}

async function handle (item) {
  try {
    if (item.command === 'settings') return await settingsDialog()
    let preview
    if (item.command === 'add') {
      const answer = await addDialog()
      if (answer?.error) throw answer.error
      preview = answer?.preview
    } else {
      if (item.error) throw new Error(item.error)
      preview = await ask('preview', item.bytes || item.text)
    }
    if (preview) await confirmDialog(preview)
  } catch (err) {
    if (err.id && rows.has(err.id)) {
      toggle(err.id, true)
      rows.get(err.id).el.scrollIntoView({ block: 'nearest' })
    }
    await alertBox('Couldn’t add that torrent', err.message)
  }
}

/** Asking for a dialog that is already waiting or open does nothing. */
function command (name) {
  if (dialogOpen() || queue.some(item => item.command === name)) return
  add({ command: name })
}

async function readFiles (files) {
  return Promise.all([...files].map(async file => {
    if (file.size >= MAX_TORRENT_FILE) return { error: 'That file is too big to be a torrent.' }
    try {
      return { bytes: new Uint8Array(await file.arrayBuffer()) }
    } catch {
      return { error: 'That file couldn’t be opened.' }
    }
  }))
}

async function takeData (data) {
  const files = data.files.length ? readFiles(data.files) : []
  const text = (data.getData('text/uri-list') || data.getData('text/plain')).trim()
  const items = await files
  if (items.length) return add(...items)
  // Several links can arrive together, one on each line.
  const links = text.split(/[\r\n]+/).map(line => line.trim()).filter(line => /^magnet:/i.test(line))
  if (links.length) add(...links.map(link => ({ text: link })))
  else if (text) add({ text })
}

document.addEventListener('paste', event => {
  if (event.target.closest?.('input') || dialogOpen()) return
  event.preventDefault()
  takeData(event.clipboardData)
})

let dragDepth = 0
const drop = $('drop')
const endDrag = () => {
  dragDepth = 0
  drop.hidden = true
}
document.addEventListener('dragenter', event => {
  event.preventDefault()
  dragDepth++
  drop.hidden = false
})
document.addEventListener('dragover', event => {
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
})
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) endDrag() })
document.addEventListener('drop', event => {
  event.preventDefault()
  endDrag()
  takeData(event.dataTransfer)
})

// ---------------------------------------------------------------------------
// Starting

$('speeds').append(down, up)
$('add').prepend(icon('plus', 13, 2.2))
drop.querySelector('.mark').append(icon('down', 26, 2))
$('add').addEventListener('click', () => command('add'))
$('settings').addEventListener('click', () => command('settings'))
document.addEventListener('close', () => setTimeout(workThrough), true)
window.addEventListener('resize', () => {
  rows.get(openId)?.details?.redraw()
  render()
})

window.undertow.listen(message => {
  if (message.type === 'snapshot') {
    const first = !state
    state = message.data
    render()
    if (first) workThrough()
  } else if (message.type === 'add') {
    add(...message.items)
  } else if (message.type === 'command') {
    command(message.name)
  } else if (message.type === 'stopped') {
    alertBox('Downloads have stopped', 'Undertow couldn’t start them again. Quit it and open it again.')
  }
})

const hello = await ask('hello')
home = hello.home
ask('cancelPreview').catch(() => {}) // Left over if the page was reloaded.
render()
