// The two views without a film: music, laid out like a record sleeve with its
// notes, and the empty window.

import { button, h, icon, play, setText } from '/ui/kit.js'
import { ask } from './deck.js'
import { clock, titleOf } from './format-time.js'

const still = matchMedia('(prefers-reduced-motion: reduce)')

export function buildMusic (deck) {
  const $ = id => document.getElementById(id)
  const image = h('img', { alt: '' })
  const columns = h('div', { class: 'no-cover', 'aria-hidden': 'true' }, Array.from({ length: 7 }, () => h('i')))
  let shown = null
  image.addEventListener('error', () => { image.hidden = true; columns.hidden = false })
  $('sleeve').append(columns, image)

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
    setText($('song'), titleOf(item))
    setText($('artist'), item.tags?.artist ?? '')
    setText($('album'), [item.tags?.album, item.tags?.year].filter(Boolean).join(', '))
    for (const id of ['artist', 'album']) $(id).hidden = !$(id).textContent
    image.hidden = !item.cover
    columns.hidden = item.cover
    if (item.cover) image.src = `/media/${item.id}/cover`
    else drawColumns(item.name)
    play($('sleeve'), { opacity: [0, 1], transform: [first ? 'scale(0.94)' : 'translateX(24px) scale(0.97)', 'none'] }, { duration: 380 })
    play($('music').querySelector('.notes'), { opacity: [0, 1], transform: [first ? 'translateY(8px)' : 'translateX(16px)', 'none'] }, { duration: 380 })
  })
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
      icon('recent', 15, 1.4), h('span', { class: 'cut' }, entry.name), entry.resume ? h('time', {}, clock(entry.resume)) : null))))
  }
  deck.on('recent settings', update)
  deck.on('item', () => { if (!deck.item) { update(); raise() } })
  update()
  raise()
}
