// Everything in the window. Names from torrents only ever reach the page as
// text, never as HTML.

import { barLevel, connected, FILTERS, matches, percent, progress, ratio, sending, shortPath, size, speed, status } from './format.js'

const $ = id => document.getElementById(id)
const MAX_TORRENT_FILE = 50 * 1000 * 1000

let home = ''
let state = null // The last snapshot.
let openId = null
let filter = FILTERS[0]
let search = ''
const rows = new Map()
const history = new Map() // The last minute of speeds, for each torrent.
const MINUTE = 60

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
  cloud: 'M4.7 11.6a2.7 2.7 0 0 1-.4-5.4 3.8 3.8 0 0 1 7.3.6 2.5 2.5 0 0 1 .1 4.8M8 13.3V8.2M6.2 9.9 8 8.1l1.8 1.8',
  clouded: 'M4.7 12h6.7a2.6 2.6 0 0 0 .2-5.2 3.8 3.8 0 0 0-7.3-.6A2.9 2.9 0 0 0 4.7 12M6.2 8.9l1.3 1.3 2.4-2.6',
  link: 'M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2.1-2.1a2.6 2.6 0 0 0-3.7-3.7l-.9.9M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.4 8.9a2.6 2.6 0 0 0 3.7 3.7l.9-.9',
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

/** Plays a short animation, unless the Mac is set to reduce motion. Resolves when it ends. */
function play (el, frames, options) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve()
  return el.animate(frames, { duration: 200, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', ...options }).finished.catch(() => {})
}
const pop = el => play(el, { transform: ['scale(0.4)', 'scale(1.18)', 'scale(1)'], opacity: [0, 1, 1] }, { duration: 260 })

/** Slides something open, or closed when `reverse` is set. */
function unfold (el, reverse = false) {
  const { marginTop, marginBottom, paddingTop, paddingBottom } = getComputedStyle(el)
  el.classList.add('folding')
  const closed = { height: '0px', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 }
  const open = { height: `${el.offsetHeight}px`, marginTop, marginBottom, paddingTop, paddingBottom, opacity: 1 }
  return play(el, reverse ? [open, closed] : [closed, open], { duration: 220 }).then(() => el.classList.remove('folding'))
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

/** The last minute of speeds: down as an orange area, up as a green line. */
function drawGraph (canvas, past) {
  const { pen, width, height, colour } = canvasPen(canvas)
  if (!width) return
  const top = Math.max(20_000, ...past.down, ...past.up) * 1.1
  const step = width / (MINUTE - 1)
  const trace = list => {
    pen.beginPath()
    list.forEach((value, i) => pen.lineTo(width - (list.length - 1 - i) * step, height - 1 - value / top * (height - 3)))
  }
  pen.lineWidth = 1.5
  pen.lineJoin = 'round'
  trace(past.down)
  pen.strokeStyle = colour('--orange')
  pen.stroke()
  pen.lineTo(width, height)
  pen.lineTo(width - (past.down.length - 1) * step, height)
  pen.globalAlpha = 0.6
  pen.fillStyle = colour('--peach')
  pen.globalCompositeOperation = 'destination-over'
  pen.fill()
  pen.globalCompositeOperation = 'source-over'
  pen.globalAlpha = 1
  if (Math.max(...past.up) > top / 20) {
    trace(past.up)
    pen.strokeStyle = colour('--good')
    pen.stroke()
  }
}

/** The decoration in an empty window: the piece map as a wave. `rise` goes from 0 to 1. */
function drawWave (canvas, rise = 1) {
  const { pen, width, height, colour } = canvasPen(canvas)
  if (!width) return
  const [empty, full] = ['--track', '--orange'].map(colour)
  const step = 11
  const bar = 7
  for (let i = 0; i * step + bar <= width; i++) {
    const here = 1 - (1 - Math.min(1, Math.max(0, rise * 1.8 - i * step / width * 0.8))) ** 3
    const tall = Math.max(bar, here * height * (0.54 + 0.23 * Math.sin(i / 2.6 - 1) + 0.06 * Math.sin(i * 1.3)))
    for (const [style, y, length] of [[empty, 0, height], [full, height - tall, tall]]) {
      pen.fillStyle = style
      pen.beginPath()
      pen.roundRect(i * step, y, bar, length, bar / 2)
      pen.fill()
    }
  }
}

/** The wave fills from left to right when the empty window appears. */
function raiseWave (canvas) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return drawWave(canvas)
  const start = performance.now()
  const frame = now => {
    const rise = Math.min(1, Math.max(0, now - start) / 900)
    drawWave(canvas, rise)
    if (rise < 1 && !$('empty').hidden) requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}

/** A small message at the bottom of the window that goes away by itself. */
function toast (glyph, text, action) {
  const el = h('div', { class: 'toast' }, h('span', { class: 'mark' }, icon(glyph, 13, 2)), h('span', { class: 'cut' }, text))
  const leave = () => {
    clearTimeout(timer)
    play(el, { opacity: [1, 0], transform: ['none', 'translateY(6px)'] }, { duration: 140, fill: 'forwards' }).then(() => el.remove())
  }
  let timer = setTimeout(leave, action ? 6000 : 2500)
  if (action) {
    el.append(h('button', { type: 'button', class: 'link', onclick: () => { leave(); action.run() } }, action.label))
    el.addEventListener('pointerenter', () => clearTimeout(timer))
    el.addEventListener('pointerleave', () => { timer = setTimeout(leave, 2000) })
  }
  $('toasts').append(el)
  if ($('toasts').children.length > 3) $('toasts').firstElementChild.remove()
  play(el, { opacity: [0, 1], transform: ['translateY(14px) scale(0.96)', 'none'] }, { duration: 260 })
}

// ---------------------------------------------------------------------------
// Rows

const MARKS = { downloading: 'down', sharing: 'up', done: 'tick', paused: 'pause', queued: 'clock', looking: 'look', finding: 'look', checking: 'check', error: 'warn' }

/** What the first button of a row does right now. */
function mainAction (row) {
  if (row.status === 'error') return { icon: 'retry', label: 'Try again', command: 'resume' }
  if (row.status === 'paused') return { icon: 'play', label: 'Resume', command: 'resume' }
  if (row.status === 'done' && row.held) return { icon: 'pause', label: 'Pause sharing', command: 'pause' }
  if (row.status === 'done') return { icon: 'play', label: 'Share again', command: 'resume' }
  return { icon: 'pause', label: 'Pause', command: 'pause' }
}

const act = (command, ...args) => ask(command, ...args).catch(err => alertBox('That didn’t work', err.message))
const copyLink = id => ask('copyLink', id).then(() => toast('link', 'Magnet link copied'), err => alertBox('That didn’t work', err.message))

const copying = new Map() // Copies to OneDrive under way: from 0 to 1.

async function toOneDrive (row, account) {
  if (copying.has(row.id)) return act('cancelUpload', row.id)
  try {
    const { choose, done } = await ask('upload', row.id, account)
    if (choose) {
      const picked = await chooseDrive(choose)
      if (picked) return toOneDrive(row, picked)
    }
    if (done) toast('cloud', 'Copied. OneDrive uploads it from here', { label: 'Show', run: () => act('showUpload', row.id) })
  } catch (err) {
    alertBox('Couldn’t copy to OneDrive', err.message)
  }
}

function makeRow (id) {
  const view = { id, row: null, details: null }
  const mark = h('span', { class: 'mark', 'aria-hidden': 'true' })
  const label = h('span', { class: 'cut' })
  const name = h('button', { type: 'button', class: 'name', onclick: () => toggle(id) }, icon('arrow', 12, 1.9), label)
  const tool = (glyph, onclick, kind = '') => h('button', { type: 'button', class: `tool ${kind}`, onclick }, ...(glyph ? [icon(glyph)] : []))
  const main = tool(null, () => act(mainAction(view.row).command, id))
  const cloud = tool('cloud', () => toOneDrive(view.row))
  const show = tool('folder', () => act('show', id))
  const remove = tool('remove', () => removeDialog(view.row), 'remove')
  const fill = h('i')
  const bar = h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 }, fill)
  const words = h('span', { class: 'cut' })
  const amount = h('span')
  const down = speedLabel('down', 11)
  const up = speedLabel('up', 11)
  const el = h('li', { class: 'row', 'data-id': id, oncontextmenu: event => rowMenu(event, view.row) },
    mark,
    h('div', {},
      h('div', { class: 'head' }, name, h('div', { class: 'tools' }, main, cloud, show, remove)),
      bar,
      h('div', { class: 'foot' }, words, h('span', { class: 'numbers' }, amount, down, up))
    )
  )

  view.el = el
  view.focus = () => name.focus()
  view.update = row => {
    const before = view.row
    view.row = row
    if (before?.status !== row.status) {
      el.dataset.status = row.status
      mark.replaceChildren(icon(MARKS[row.status], 16, 1.9))
      if (before && MARKS[before.status] !== MARKS[row.status]) pop(mark.firstChild)
      bar.hidden = row.status === 'done'
    }
    if (before?.status !== row.status || before.name !== row.name || before.held !== row.held) {
      const action = mainAction(row)
      setText(label, row.name)
      label.title = row.name
      if (!before || mainAction(before).icon !== action.icon) {
        main.replaceChildren(icon(action.icon))
        if (before) pop(main.firstChild)
      }
      for (const [tip, target] of [[action.label, main], ['Show in Finder', show], ['Remove', remove]]) {
        target.title = tip
        target.setAttribute('aria-label', `${tip}: ${row.name}`)
      }
      bar.setAttribute('aria-label', `${row.status === 'sharing' ? 'Sent back' : 'Progress'}: ${row.name}`)
    }
    const part = copying.get(id)
    const cloudTip = part !== undefined ? 'Stop copying to OneDrive' : row.cloud ? 'Copied to OneDrive. Copy again' : 'Upload to OneDrive'
    cloud.hidden = !row.finished || row.status === 'error'
    if (cloud.title !== cloudTip) {
      cloud.replaceChildren(icon(part !== undefined ? 'remove' : row.cloud ? 'clouded' : 'cloud'))
      if (cloud.title) pop(cloud.firstChild)
      cloud.title = cloudTip
      cloud.setAttribute('aria-label', `${cloudTip}: ${row.name}`)
      cloud.classList.toggle('good', part === undefined && row.cloud)
    }
    const level = barLevel(row)
    // Sliding only makes sense while the bar is measuring the same thing.
    if (before?.status !== row.status) {
      fill.style.transition = 'none'
      requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.transition = '' }))
    }
    fill.style.width = `${level * 100}%`
    bar.setAttribute('aria-valuenow', Math.floor(level * 100))
    setText(words, part === undefined ? status(row) : `Copying to OneDrive, ${percent(part, 1)}`)
    setText(amount, progress(row))
    down.show(row.down)
    up.show(row.up)

    const isOpen = row.id === openId
    el.classList.toggle('open', isOpen)
    name.setAttribute('aria-expanded', isOpen)
    if (isOpen && state.open?.id === id) {
      if (!view.details) {
        el.querySelector('.details')?.remove() // Still closing.
        view.details = makeDetails(id)
        el.append(view.details.el)
        view.details.update(row, state.open)
        unfold(view.details.el)
      } else {
        view.details.update(row, state.open)
      }
    } else if (!isOpen && view.details) {
      const closing = view.details.el
      view.details = null
      closing.inert = true
      unfold(closing, true).then(() => closing.remove())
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
  let full = false
  const all = h('input', {
    type: 'checkbox',
    onclick: event => { if (full) event.preventDefault() },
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
    full = keepOne && count === items.length
    all.setAttribute('aria-disabled', full)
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
  const graph = h('canvas', { class: 'graph', 'aria-hidden': 'true' })
  const peak = h('span')
  const speeds = h('div', { class: 'speed-box' }, h('p', {}, h('span', {}, 'Speed, last minute'), peak), graph)
  const place = h('div')
  const saved = h('p', { class: 'saved' })
  const el = h('div', { class: 'details' }, canvas, facts, speeds, place, saved)
  let files = null
  let saving = 0
  let drawn = ''
  let plotted = null

  async function choose (selected) {
    saving++
    await act('select', id, selected)
    saving--
  }
  return {
    el,
    redraw: () => {
      drawn = ''
      plotted = null
    },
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
      setText(saved, open.files ? [`Saved in ${shortPath(open.dir, home)}.`, row.finished ? '' : sending(row.held)].filter(Boolean).join(' ') : 'The files will show here once the list arrives.')
      const past = history.get(id)
      const best = past ? Math.max(...past.down, ...past.up) : 0
      speeds.hidden = best <= 1000
      if (!speeds.hidden && plotted !== past.at) {
        plotted = past.at
        setText(peak, `Fastest ${speed(best)}`)
        drawGraph(graph, past)
      }
      if (drawn !== row.map) {
        drawn = row.map
        drawMap(canvas, row.map)
      }
    }
  }
}

const down = speedLabel('down', 12)
const up = speedLabel('up', 12)

/** Remembers the speeds once a second, and says so when a download finishes. */
function takeNote (before, now) {
  const time = Date.now()
  for (const row of now.list) {
    const past = history.get(row.id) || { at: 0, down: [], up: [] }
    if (time - past.at >= 900) {
      past.at = time
      for (const way of ['down', 'up']) {
        past[way].push(row[way])
        if (past[way].length > MINUTE) past[way].shift()
      }
      history.set(row.id, past)
    }
    if (row.finished && before?.list.some(old => old.id === row.id && !old.finished)) {
      toast('tick', `${row.name} has finished`, { label: 'Show', run: () => act('show', row.id) })
    }
  }
  for (const id of history.keys()) if (!now.list.some(row => row.id === id)) history.delete(id)
}

const tabs = FILTERS.map(({ id, label }) => {
  const count = h('span', { class: 'count' })
  const el = h('button', { type: 'button', class: 'tab', onclick: () => { filter = FILTERS.find(f => f.id === id); render() } }, label, count)
  return { id, el, count }
})

function renderFilters () {
  $('filters').hidden = state.list.length === 0
  if (!state.list.length) return
  tabs.forEach(({ id, el, count }, i) => {
    setText(count, String(state.list.filter(FILTERS[i].has).length))
    el.setAttribute('aria-pressed', id === filter.id)
  })
  const { el } = tabs.find(tab => tab.id === filter.id)
  $('slider').style.width = `${el.offsetWidth}px`
  $('slider').style.transform = `translateX(${el.offsetLeft}px)`

  const running = state.list.some(row => !['paused', 'done', 'error'].includes(row.status))
  $('all').hidden = !running && !state.list.some(row => row.status === 'paused')
  const words = running ? 'Pause all' : 'Resume all'
  if ($('all').textContent !== words) {
    const first = !$('all').textContent
    $('all').replaceChildren(icon(running ? 'pause' : 'play', 12, 1.9), words)
    if (!first) pop($('all').firstChild)
  }
}

/** Makes sure a torrent can be seen, whatever is chosen above the list. */
function reveal (id) {
  const row = state.list.find(row => row.id === id)
  if (row && !(filter.has(row) && matches(row.name, search))) {
    filter = FILTERS[0]
    $('find').value = search = ''
    render()
  }
  rows.get(id)?.el.scrollIntoView({ block: 'nearest' })
}

let started = false

function render () {
  if (!state) return
  down.show(state.down)
  up.show(state.up)
  const list = $('list')
  const shown = state.list.filter(row => filter.has(row) && matches(row.name, search))
  const wasEmpty = $('empty').hidden
  list.hidden = shown.length === 0
  $('empty').hidden = state.list.length > 0
  $('none').hidden = shown.length > 0 || state.list.length === 0
  if (!$('none').hidden) setText($('none'), search.trim() ? `Nothing matches “${search.trim()}”.` : filter.none)
  if (wasEmpty && !$('empty').hidden) raiseWave($('wave'))
  renderFilters()

  const alive = new Set(state.list.map(row => row.id))
  const visible = new Set(shown.map(row => row.id))
  for (const [id, view] of rows) {
    if (visible.has(id)) continue
    if (view.el.contains(document.activeElement)) {
      const at = [...list.children].indexOf(view.el)
      const next = [...list.children].slice(at + 1).concat([...list.children].slice(0, at).reverse()).find(el => visible.has(el.dataset.id))
      if (next) rows.get(next.dataset.id).focus()
    }
    rows.delete(id)
    if (alive.has(id)) {
      view.el.remove()
      continue
    }
    if (openId === id) openId = null
    view.el.inert = true
    view.el.classList.add('leaving')
    unfold(view.el, true).then(() => view.el.remove())
  }
  let next = list.firstElementChild
  for (const row of shown) {
    while (next?.classList.contains('leaving')) next = next.nextElementSibling
    let view = rows.get(row.id)
    const fresh = !view
    if (fresh) rows.set(row.id, view = makeRow(row.id))
    if (next === view.el) next = next.nextElementSibling
    else list.insertBefore(view.el, next)
    view.update(row)
    if (fresh && started) play(view.el, { opacity: [0, 1], transform: ['translateY(-6px)', 'none'] }, { duration: 220 })
  }
  started = true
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
    item('link', 'Copy magnet link', () => copyLink(row.id)),
    ...(row.finished ? [item('cloud', copying.has(row.id) ? 'Stop copying to OneDrive' : 'Upload to OneDrive', () => toOneDrive(row))] : []),
    item('remove', 'Remove', () => removeDialog(row))
  ]
  const menu = h('div', { class: 'menu', role: 'menu', 'aria-label': row.name }, items.slice(0, -1), h('hr'), items.at(-1))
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
    else if (e.key === 'ArrowUp') items[at <= 0 ? items.length - 1 : at - 1].focus()
    else if (e.key === 'Escape' || e.key === 'Tab') closeMenu()
    else return
    e.preventDefault()
  })
  document.addEventListener('pointerdown', e => { if (!menu.contains(e.target)) closeMenu() }, { signal, capture: true })
  window.addEventListener('blur', () => closeMenu(), { signal })
  window.addEventListener('resize', () => closeMenu(), { signal })
  $('list').addEventListener('scroll', () => closeMenu(), { signal })
  play(menu, { opacity: [0, 1], transform: ['scale(0.94)', 'none'] }, { duration: 130 })
  menu.tabIndex = -1
  menu.focus({ focusVisible: false })
}

// ---------------------------------------------------------------------------
// Dialogs

const dialogOpen = () => document.querySelector('dialog[open]') !== null

/** Shows a dialog. The promise ends when it closes, with what was chosen. */
function showDialog (className, build) {
  closeMenu()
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
  play(el, { opacity: [0, 1], transform: ['translateY(10px) scale(0.965)', 'none'] }, { duration: 240 })
  play(el, { opacity: [0, 1] }, { duration: 200, pseudoElement: '::backdrop' })
  return done.promise
}

function alertBox (title, text) {
  return showDialog('alert', close => [h('div', { class: 'dialog-body' },
    h('img', { class: 'badge', src: 'icon.svg', alt: '' }),
    h('h2', {}, title),
    h('p', { class: 'sub' }, text),
    h('div', { class: 'stack' }, button('OK', { class: 'main', autofocus: true, onclick: () => close() })))])
}

/** Only asked when there is more than one OneDrive on this Mac. */
function chooseDrive (names) {
  return showDialog('alert', close => [h('div', { class: 'dialog-body' },
    h('img', { class: 'badge', src: 'icon.svg', alt: '' }),
    h('h2', {}, 'Which OneDrive?'),
    h('div', { class: 'stack' }, names.map(name => button(name, { onclick: () => close(name) })), button('Cancel', { class: 'plain', onclick: () => close() })))])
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
let closeAdd = null // Closes the "Add a torrent" dialog while it is open.

function addDialog () {
  return showDialog('', close => {
    closeAdd = close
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
        play(input, { transform: ['none', 'translateX(-5px)', 'translateX(4px)', 'translateX(-2px)', 'none'] }, { duration: 260 })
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
  if (!added) return ask('cancelPreview', key).catch(() => {})
  justAdded = added.id
  if (rows.has(justAdded) || state.list.some(row => row.id === justAdded)) reveal(justAdded)
}

let settingsChanged = () => {} // Keeps the open Settings dialog up to date.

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

    const homeNote = h('small')
    const setHome = button('Use this Wi-Fi', {
      onclick: async () => {
        try {
          await ask('setHome')
          problem.replaceChildren()
        } catch (err) {
          problem.replaceChildren(notice(err.message))
        }
      }
    })
    const homeRow = h('div', { class: 'setting' }, h('div', {}, 'Home Wi-Fi', homeNote), setHome)
    const logNote = h('small')
    const logButtons = h('div', { class: 'buttons' },
      button('See', { 'aria-label': 'See the log', onclick: () => logAction('showLog') }),
      button('Export', { 'aria-label': 'Export the log', onclick: () => logAction('exportLog') }),
      button('Delete', { class: 'danger', 'aria-label': 'Delete the log', onclick: () => logAction('clearLog') }))
    const lookAtLog = async () => {
      const { lines, bytes } = await ask('logInfo').catch(() => ({ lines: 0 }))
      logButtons.hidden = !lines
      setText(logNote, lines ? `${lines} ${lines === 1 ? 'line' : 'lines'}, ${size(bytes)}, on this Mac only` : 'Empty')
    }
    const logAction = async command => {
      try {
        await ask(command)
        problem.replaceChildren()
      } catch (err) {
        problem.replaceChildren(notice(err.message))
      }
      lookAtLog()
    }
    lookAtLog()

    settingsChanged = () => {
      const { settings, atHome, online } = state
      homeRow.hidden = !settings.careful
      setHome.hidden = atHome
      setHome.disabled = !online
      setText(homeNote, !online
        ? 'Not connected to a network right now'
        : atHome ? 'You’re on it now' : settings.home ? 'You’re on a different network' : 'Not set, so nothing is sent yet')
    }
    settingsChanged()

    return [
      h('div', { class: 'dialog-body' },
        h('h2', {}, 'Settings'),
        h('div', { class: 'group' },
          h('div', { class: 'setting' }, h('div', {}, 'Download folder', folder), change),
          line('Download limit', number('downLimit', 10_000_000), { note: '0 means no limit', unit: 'KB/s' }),
          line('Upload limit', number('upLimit', 10_000_000), { note: '0 means no limit', unit: 'KB/s' }),
          line('Downloads at once', number('maxActive', 20, 1), { unit: '' })),
        h('div', { class: 'group' },
          line('Only send to others at home', toggle('careful'), { note: 'On home Wi-Fi and plugged in, while Undertow is open' }),
          homeRow,
          line('Sharing', sharing),
          line('Ask the router to open ports', toggle('router'), { note: 'Takes effect after reopening Undertow' })),
        h('div', { class: 'group' },
          line('Keep the Mac awake while downloading', toggle('awake')),
          h('div', { class: 'setting' }, h('div', {}, 'Magnet links', magnetNote), magnets)),
        h('div', { class: 'group' },
          line('Keep an anonymous log', toggle('log'), { note: 'Speeds, times and seeders. Never names, links or addresses' }),
          h('div', { class: 'setting' }, h('div', {}, 'Download log', logNote), logButtons)),
        problem),
      h('div', { class: 'dialog-foot' }, h('span', { class: 'push' }), button('Done', { class: 'main', autofocus: true, onclick: () => close() }))
    ]
  })
}

// ---------------------------------------------------------------------------
// Adding, one at a time

const queue = []
let working = false
let justAdded = null // Shown even if a filter would hide it.

function add (...items) {
  queue.push(...items)
  closeAdd?.() // What just arrived is what they were about to add.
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
    if (item.command === 'consent') return await consentDialog()
    let preview
    if (item.command === 'add') {
      const answer = await addDialog()
      closeAdd = null
      if (answer?.error) throw answer.error
      preview = answer?.preview
    } else {
      if (item.error) throw new Error(item.error)
      preview = await ask('preview', item.bytes || item.text)
    }
    if (preview) await confirmDialog(preview)
  } catch (err) {
    if (err.id && state.list.some(row => row.id === err.id)) {
      reveal(err.id)
      toggle(err.id, true)
    }
    await alertBox('Couldn’t add that torrent', err.message)
  }
}

/** Asks once whether to keep the log. Closing the question means no. */
async function consentDialog () {
  if (state.settings.log !== null) return
  const yes = await showDialog('consent', close => [
    h('div', { class: 'dialog-body' },
      h('h2', {}, 'Keep an anonymous log of your downloads?'),
      h('p', { class: 'sub' }, 'It shows how downloads perform, so Undertow can be made better.'),
      h('dl', { class: 'terms' },
        h('dt', {}, 'It keeps'),
        h('dd', {}, 'Speeds, times, rounded sizes, number of files, seeders and leechers, errors, and the versions of Undertow and macOS.'),
        h('dt', {}, 'It never keeps'),
        h('dd', {}, 'Names of files or torrents, links, trackers, folders, or anyone’s address.'),
        h('dt', {}, 'Where it goes'),
        h('dd', {}, 'It stays on this Mac. Nothing is sent anywhere.')),
      h('p', { class: 'sub' }, 'You can change this, or see and delete the log, in Settings.')),
    h('div', { class: 'dialog-foot' }, h('span', { class: 'push' }),
      button('Don’t keep a log', { onclick: () => close(false) }),
      button('Keep a log', { onclick: () => close(true) }))
  ])
  await ask('setSettings', { log: yes === true })
}

/** Asking for a dialog that is already waiting or open does nothing. */
function command (name) {
  if (name === 'find') return dialogOpen() ? undefined : $('find').select()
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
  if (dialogOpen()) return
  // The search field keeps ordinary words, but a link pasted there is to be added.
  if (event.target === $('find') && !/^\s*magnet:/i.test(event.clipboardData.getData('text/plain'))) return
  event.preventDefault()
  takeData(event.clipboardData)
})

const drop = $('drop')
const endDrag = () => { drop.hidden = true }
document.addEventListener('dragenter', event => {
  event.preventDefault()
  drop.hidden = false
})
document.addEventListener('dragover', event => {
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
})
document.addEventListener('dragleave', event => { if (!event.relatedTarget) endDrag() })
document.addEventListener('drop', event => {
  event.preventDefault()
  endDrag()
  takeData(event.dataTransfer)
})

// ---------------------------------------------------------------------------
// Starting

// Up and Down move between torrents. Delete asks before removing one.
$('list').addEventListener('keydown', event => {
  const el = event.target.closest('.row')
  if (!el || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const next = event.key === 'ArrowDown' ? el.nextElementSibling : el.previousElementSibling
    rows.get(next?.dataset.id)?.focus()
  } else if ((event.key === 'Backspace' || event.key === 'Delete') && event.target.matches('.name')) {
    removeDialog(rows.get(el.dataset.id).row)
  } else {
    return
  }
  event.preventDefault()
})

// Tick boxes answer a click with a small bounce.
document.addEventListener('change', event => {
  if (event.target.matches('input[type="checkbox"]:not(.switch)')) play(event.target, { transform: ['scale(0.8)', 'scale(1.12)', 'none'] }, { duration: 180 })
})

$('find').addEventListener('input', event => {
  search = event.target.value
  render()
})
$('find').addEventListener('keydown', event => {
  if (event.key !== 'Escape') return
  event.target.value = search = ''
  event.target.blur()
  render()
})
$('tabs').append(...tabs.map(tab => tab.el))
$('search').prepend(icon('look', 14))
$('all').addEventListener('click', () => act($('all').textContent === 'Pause all' ? 'pauseAll' : 'resumeAll'))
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
    takeNote(state, message.data)
    state = message.data
    render()
    // A restarted engine doesn't know which torrent is open.
    if (openId && state.open?.id !== openId) ask('open', openId).catch(() => {})
    if (justAdded && rows.has(justAdded)) justAdded = null
    else if (justAdded && state.list.some(row => row.id === justAdded)) reveal(justAdded)
    settingsChanged()
    if (first && state.settings.log === null) add({ command: 'consent' }) // After anything already waiting.
    if (first) workThrough()
  } else if (message.type === 'upload') {
    if (message.ended) copying.delete(message.id)
    else copying.set(message.id, message.total ? message.done / message.total : 0)
    render()
  } else if (message.type === 'add') {
    add(...message.items)
  } else if (message.type === 'command') {
    command(message.name)
  } else if (message.type === 'stopped') {
    for (const row of state?.list || []) Object.assign(row, { status: 'error', error: 'Stopped. Quit Undertow and open it again.', down: 0, up: 0, swarm: null })
    if (state) state.down = state.up = 0
    render()
    alertBox('Downloads have stopped', 'Undertow couldn’t start them again. Quit it and open it again.')
  }
})

const hello = await ask('hello')
home = hello.home
ask('cancelPreview').catch(() => {}) // Left over if the page was reloaded.
render()
