// The seek bar. A thin line with a gap between chapters that opens into the
// piece map's rounded columns under the pointer, and swells like a wave there.
// While the film is loading, the swell runs along the bar by itself.

import { h, setText } from '/ui/kit.js'
import { clock, spoken } from './format-time.js'

const STEP = 8 // One column and the space after it.
const LOW = 5 // The bar at rest.
const BASE = 9 // Room under the bar, for the marks of a repeated part.
const STEPS = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -60, PageUp: 60 }

const still = matchMedia('(prefers-reduced-motion: reduce)')
const chapterName = (item, seconds) => {
  const at = item.chapters.findLastIndex(chapter => chapter.start <= seconds)
  return item.chapters[at]?.title || (at < 0 ? '' : `Chapter ${at + 1}`)
}

export function makeSeek (deck) {
  const canvas = h('canvas', { 'aria-hidden': 'true' })
  const image = h('img', { alt: '', hidden: true })
  const time = h('b')
  const chapter = h('span', { class: 'cut' })
  const preview = h('div', { class: 'preview', hidden: true }, image, h('div', { class: 'preview-words' }, time, chapter))
  const el = h('div', { class: 'seek', tabIndex: 0, role: 'slider', 'aria-label': 'Position', 'aria-valuemin': 0 }, canvas, preview)
  const pen = canvas.getContext('2d')
  const view = { width: 0, height: 0, open: 0, centre: 0, pointer: null, drag: null, loading: 0 }
  const thumbs = new Map()
  let queued = false
  let fetching = false
  let wanted = null
  let lastJump = 0

  const x = seconds => deck.duration ? Math.min(1, seconds / deck.duration) * view.width : 0
  const seconds = px => Math.min(1, Math.max(0, px / view.width)) * deck.duration
  const redraw = () => {
    if (queued) return
    queued = true
    requestAnimationFrame(draw)
  }

  /** The stretches between chapter starts, in pixels. */
  function parts () {
    const starts = (deck.item?.chapters ?? []).map(c => x(c.start)).filter(px => px > 6 && px < view.width - 6)
    const edges = [0, ...starts, view.width]
    return edges.slice(1).map((end, i) => [edges[i], end - (end === view.width ? 0 : 3)]).filter(([from, to]) => to > from)
  }

  function draw (now) {
    queued = false
    const { width, height } = view
    if (!width) return
    const loading = deck.waiting && !!deck.item
    if (!loading) view.loading = 0
    else if (!view.loading) view.loading = now + 350
    const running = loading && now > view.loading && !still.matches
    const pointer = view.drag ?? view.pointer
    const goal = pointer !== null ? 1 : running ? 0.7 : 0
    const last = view.open
    view.open = still.matches ? goal : view.open + (goal - view.open) * 0.22
    if (Math.abs(goal - view.open) < 0.01) view.open = goal
    if (running && pointer === null) view.centre = ((now - view.loading) / 1400 % 1.2 - 0.1) * width
    else if (pointer !== null) view.centre = last < 0.05 || still.matches ? pointer : view.centre + (pointer - view.centre) * 0.4

    const style = getComputedStyle(el)
    const colour = name => style.getPropertyValue(name)
    const { open, centre } = view
    const bottom = height - BASE
    const tall = px => LOW + open * (4 + 13 * Math.exp(-(((px - centre) / 44) ** 2)))
    const shape = new Path2D()
    for (const [from, to] of parts()) {
      const columns = Math.max(1, Math.round((to - from) / STEP))
      const step = (to - from + 2 * open) / columns
      for (let i = 0; i < columns; i++) {
        const left = from + i * step
        const wide = step - 2 * open + (open === 0 && i < columns - 1 ? 0.4 : 0)
        const high = tall(left + wide / 2)
        const round = Math.min(wide / 2, 2.5)
        const start = i === 0 ? round : round * open
        const end = i === columns - 1 ? round : round * open
        shape.roundRect(left, bottom - high, wide, high, [start, end, end, start])
      }
    }
    const fill = (from, to, style, alpha = 1) => {
      if (to <= from) return
      pen.save()
      pen.beginPath()
      pen.rect(from, 0, to - from, height)
      pen.clip()
      pen.globalAlpha = alpha
      pen.fillStyle = style
      pen.fill(shape)
      pen.restore()
    }

    const dpr = devicePixelRatio
    pen.setTransform(dpr, 0, 0, dpr, 0, 0)
    pen.clearRect(0, 0, width, height)
    const at = view.drag ?? x(deck.at)
    const ink = colour('--ink')
    fill(0, width, ink, 0.2)
    for (const [from, to] of deck.item ? deck.source.buffered : []) fill(x(from), x(to), ink, 0.2)
    if (pointer !== null) fill(Math.min(at, pointer), Math.max(at, pointer), ink, 0.24)
    fill(0, at, colour('--tint'))

    // Bookmarks sit on top of the bar, a repeated part is underlined.
    pen.fillStyle = ink
    for (const mark of deck.item?.bookmarks ?? []) {
      const px = x(mark.at)
      pen.beginPath()
      pen.arc(Math.min(width - 3, Math.max(3, px)), bottom - tall(px) - 6, 2.5, 0, 7)
      pen.fill()
    }
    if (deck.a !== null) {
      const from = x(deck.a)
      const to = deck.b === null ? from + 2 : x(deck.b)
      pen.fillStyle = colour('--tint-2')
      pen.beginPath()
      pen.roundRect(from, bottom + 4, Math.max(2, to - from), 2, 1)
      pen.roundRect(from, bottom + 1, 2, 5, 1)
      if (deck.b !== null) pen.roundRect(to - 2, bottom + 1, 2, 5, 1)
      pen.fill()
    }
    if (deck.item) {
      const high = tall(at) + 6
      pen.fillStyle = ink
      pen.beginPath()
      pen.roundRect(Math.min(width - 3, Math.max(0, at - 1.5)), bottom - high + 3, 3, high, 1.5)
      pen.fill()
    }
    if (view.open !== goal || running || loading || (pointer !== null && Math.abs(view.centre - pointer) > 0.5)) redraw()
  }

  // The small picture ------------------------------------------------------

  async function fetchThumb () {
    if (fetching || !wanted) return
    fetching = true
    const { id, at } = wanted
    wanted = null
    const key = `${id} ${at}`
    try {
      const answer = await fetch(`/media/${id}/thumb?at=${at}&w=352`)
      if (answer.ok) thumbs.set(key, URL.createObjectURL(await answer.blob()))
    } catch {}
    fetching = false
    if (view.thumb === key) showThumb(key)
    fetchThumb()
  }

  function showThumb (key) {
    const url = thumbs.get(key)
    if (url) image.src = url
    if (url) image.hidden = false
    keepInside()
  }

  function showPreview () {
    const pointer = view.drag ?? view.pointer
    preview.hidden = pointer === null || !deck.duration
    if (preview.hidden) return
    const at = seconds(pointer)
    setText(time, clock(at, deck.duration))
    setText(chapter, chapterName(deck.item, at))
    chapter.hidden = !chapter.textContent
    if (deck.music || !deck.item.videos.length) image.hidden = true
    else {
      const step = Math.max(1, Math.round(deck.duration / 200))
      const near = Math.round(at / step) * step
      const key = `${deck.item.id} ${near}`
      if (view.thumb !== key) {
        view.thumb = key
        if (thumbs.has(key)) showThumb(key)
        else {
          wanted = { id: deck.item.id, at: near }
          fetchThumb()
        }
      }
    }
    keepInside()
  }

  /** The preview follows the pointer, but stays in the window. It gets wider when its picture comes. */
  function keepInside () {
    const pointer = view.drag ?? view.pointer
    if (pointer === null || preview.hidden) return
    const half = preview.offsetWidth / 2
    const { left } = el.getBoundingClientRect()
    preview.style.left = `${Math.min(Math.max(pointer, half + 8 - left), innerWidth - half - 8 - left)}px`
  }

  // Pointer and keys -------------------------------------------------------

  const place = event => Math.min(view.width, Math.max(0, event.clientX - el.getBoundingClientRect().left))
  const ready = px => deck.source.buffered.some(([from, to]) => seconds(px) >= from && seconds(px) < to - 0.2)
  el.addEventListener('pointermove', event => {
    view.pointer = place(event)
    if (view.drag !== null) {
      view.drag = view.pointer
      // Follow the pointer live where the film is already loaded.
      if (event.timeStamp - lastJump > 90 && ready(view.drag)) {
        lastJump = event.timeStamp
        deck.go(seconds(view.drag))
      }
    }
    showPreview()
    redraw()
  })
  el.addEventListener('pointerleave', () => {
    if (view.drag !== null) return
    view.pointer = null
    showPreview()
    redraw()
  })
  el.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !deck.item) return
    event.preventDefault()
    el.setPointerCapture(event.pointerId)
    view.drag = view.pointer = place(event)
    redraw()
  })
  const drop = event => {
    if (view.drag === null) return
    const to = seconds(view.drag)
    view.drag = null
    if (event.type === 'pointerup') deck.go(to)
    if (!el.matches(':hover')) view.pointer = null
    showPreview()
    redraw()
  }
  el.addEventListener('pointerup', drop)
  el.addEventListener('pointercancel', drop)
  el.addEventListener('keydown', event => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || !deck.item) return
    if (event.key === 'Home') deck.go(0)
    else if (event.key === 'End') deck.go(deck.duration)
    else if (STEPS[event.key]) deck.go(deck.at + STEPS[event.key])
    else return
    event.preventDefault()
    event.stopPropagation()
  })

  new ResizeObserver(() => {
    view.width = el.clientWidth
    view.height = canvas.clientHeight
    canvas.width = Math.round(view.width * devicePixelRatio)
    canvas.height = Math.round(view.height * devicePixelRatio)
    draw(performance.now())
  }).observe(el)
  deck.on('time state marks colours item', redraw)
  deck.on('time item', () => {
    el.setAttribute('aria-valuemax', Math.round(deck.duration))
    el.setAttribute('aria-valuenow', Math.round(deck.at))
    el.setAttribute('aria-valuetext', `${spoken(deck.at)} of ${spoken(deck.duration)}`)
  })
  deck.on('item', () => {
    for (const url of thumbs.values()) URL.revokeObjectURL(url)
    thumbs.clear()
    view.thumb = null
    image.hidden = true
    showPreview()
  })
  return { el, get busy () { return view.drag !== null } }
}
