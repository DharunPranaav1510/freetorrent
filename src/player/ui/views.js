// What fills the window: the film and how it moves, music, laid out like a record
// sleeve with its notes, and the empty window.

import { button, h, icon, play, setText } from '/ui/kit.js'
import { ask } from './deck.js'
import { clock, titleOf } from './format-time.js'

const still = matchMedia('(prefers-reduced-motion: reduce)')

/** The film fades in when it opens, and glides to its new size beside the panel. */
export function buildFilm (deck, drawer) {
  const { video } = deck
  const stage = video.parentElement
  let shown = null
  deck.on('item', () => {
    if (deck.item === shown) return
    shown = deck.item
    stage.classList.toggle('opening', !!shown && !deck.music) // Nothing to see until the first picture.
  })
  video.addEventListener('loadeddata', () => {
    if (!stage.classList.contains('opening')) return
    stage.classList.remove('opening')
    play(stage, { opacity: [0, 1], transform: ['scale(1.025)', 'none'] }, { duration: 480 })
  })
  // A small blink of the picture itself says what was saved.
  deck.on('flash', () => play(stage, { transform: ['none', 'scale(0.985)', 'none'] }, { duration: 320 }))

  let width = stage.clientWidth
  let asked = 0
  drawer.watch(() => { asked = performance.now() })
  // By now everything has been laid out for the new size. From here it only
  // looks as if the film is still on its way, which is easy to draw.
  new ResizeObserver(() => {
    const before = width
    width = stage.clientWidth
    if (deck.music || !deck.filmSize || performance.now() - asked > 200) return
    const [across, down] = deck.filmSize
    const shown = room => Math.min(room, stage.clientHeight * across / down)
    const from = `translateX(${(before - width) / 2}px) scale(${shown(before) / shown(width)})`
    play(stage, { transform: [from, 'none'] }, { duration: 340 }).then(() => deck.tint.set())
  }).observe(stage)
}

export function buildMusic (deck) {
  const $ = id => document.getElementById(id)
  const image = h('img', { alt: '' })
  const columns = h('div', { class: 'no-cover', 'aria-hidden': 'true' }, Array.from({ length: 7 }, () => h('i')))
  const cover = h('div', {}, columns, image)
  const lines = h('div', {}, $('song'), $('artist'), $('album'))
  let shown = null
  let place = -1
  image.addEventListener('error', () => { image.hidden = true; columns.hidden = false })
  $('sleeve').append(cover)
  document.querySelector('.notes').append(lines)

  /** A song without a cover gets columns of its own, made from its name. */
  function drawColumns (text) {
    let seed = 7
    for (const letter of text) seed = (seed * 31 + letter.codePointAt(0)) >>> 0
    for (const [i, bar] of [...columns.children].entries()) {
      seed = (seed * 1103515245 + 12345) >>> 0
      bar.style.height = `${24 + Math.round(26 * Math.sin((i + 0.5) / 7 * Math.PI)) + (seed >>> 16) % 34}%`
    }
  }

  deck.on('item', () => {
    const { item, music } = deck
    $('music').hidden = !music
    $('stage').classList.toggle('away', music)
    if (!music || item === shown) { if (!music) shown = null; return }
    const first = !shown
    shown = item
    // The next record comes from the right and pushes the last one out to the left.
    const now = deck.list.items.indexOf(item)
    const way = now < place ? -1 : 1
    place = now
    if (!first) {
      for (const old of [cover, lines]) {
        const ghost = old.cloneNode(true)
        for (const part of [ghost, ...ghost.querySelectorAll('[id]')]) part.removeAttribute('id')
        ghost.ariaHidden = 'true'
        ghost.classList.add('leaving')
        old.after(ghost)
        play(ghost, { opacity: [1, 0], transform: ['none', `translateX(${-way * (old === cover ? 72 : 28)}px) scale(${old === cover ? 0.9 : 1})`] }, { duration: old === cover ? 300 : 160, fill: 'forwards' }).then(() => ghost.remove())
      }
    }
    setText($('song'), titleOf(item))
    setText($('artist'), item.tags?.artist ?? '')
    setText($('album'), [item.tags?.album, item.tags?.year].filter(Boolean).join(', '))
    for (const id of ['song', 'artist', 'album']) {
      $(id).title = $(id).textContent
      $(id).hidden = !$(id).textContent
    }
    image.hidden = !item.cover
    columns.hidden = item.cover
    if (item.cover) image.src = `/media/${item.id}/cover`
    else drawColumns(item.name)
    play(cover, { opacity: [0, 1], transform: [first ? 'scale(0.92)' : `translateX(${way * 72}px) scale(0.9)`, 'none'] }, { duration: 460 })
    play(lines, { opacity: [0, 1], transform: [first ? 'translateY(10px)' : `translateX(${way * 28}px)`, 'none'] }, { duration: 420, delay: first ? 80 : 60, fill: 'backwards' })
  })
  deck.on('item settings', () => { $('music').dataset.visual = deck.prefs.visual ?? 'none' })
}

export function buildEmpty (deck) {
  const el = document.getElementById('empty')
  const canvas = h('canvas', { class: 'wave', 'aria-hidden': 'true' })
  const list = h('ul', { class: 'recent' })
  const last = h('div', { class: 'recent-files' }, h('h3', {}, 'Recent'), list)
  el.append(canvas, h('h2', {}, 'Nothing playing'), h('p', {}, 'Drop films or music here, or open them from your Mac.'),
    button('Open files', { class: 'main', onclick: () => deck.act('open') }), last)

  /** The piece map as a wave, as in the main window. `rise` goes from 0 to 1. */
  function draw (rise) {
    const pen = canvas.getContext('2d')
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (!width) return
    canvas.width = width * devicePixelRatio
    canvas.height = height * devicePixelRatio
    pen.scale(devicePixelRatio, devicePixelRatio)
    const style = getComputedStyle(canvas)
    for (let i = 0; i * 11 + 7 <= width; i++) {
      const here = 1 - (1 - Math.min(1, Math.max(0, rise * 1.8 - i * 11 / width * 0.8))) ** 3
      const tall = Math.max(7, here * height * (0.54 + 0.23 * Math.sin(i / 2.6 - 1) + 0.06 * Math.sin(i * 1.3)))
      for (const [colour, y, length] of [['--track', 0, height], ['--tint', height - tall, tall]]) {
        pen.fillStyle = style.getPropertyValue(colour)
        pen.beginPath()
        pen.roundRect(i * 11, y, 7, length, 3.5)
        pen.fill()
      }
    }
  }
  const raise = () => {
    if (still.matches) return draw(1)
    const start = performance.now()
    const frame = now => {
      const rise = Math.min(1, Math.max(0, now - start) / 900)
      draw(rise)
      if (rise < 1 && !el.hidden) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  }

  const update = () => {
    last.hidden = !deck.recent.length
    list.replaceChildren(...deck.recent.slice(0, 4).map(entry => h('li', {}, h('button', { type: 'button', onclick: () => ask('openRecent', entry.n).catch(err => deck.problem(err)) },
      icon('recent'), h('span', { class: 'cut' }, entry.name), entry.resume ? h('time', {}, clock(entry.resume)) : null))))
  }
  deck.on('recent settings', update)
  deck.on('item', () => { if (!deck.item) { update(); raise() } })
  update()
  raise()
}
