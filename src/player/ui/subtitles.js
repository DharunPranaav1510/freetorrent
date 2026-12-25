// Shows subtitles over the video, always upright and inside the part of the
// picture that can be seen. There are three ways to draw them:
//   Words     plain lines, as page text, so the Mac's own fonts cover every language
//   Styled    lines with a designed look, drawn by libass (JASSUB)
//   Pictures  Blu-ray subtitles, which are images

import { AssReader, isPlain, lettersIn, readHead, readWords, renameFont, resizer } from './ass.js'
import { PgsReader, unpack } from './pgs.js'

export const SUBTITLE = {
  delay: 0, // Seconds. More is later.
  speed: 1,
  scale: 1,
  position: 0, // 0 is the bottom, 100 the top.
  font: '',
  colour: '#ffffff',
  outline: 2,
  outlineColour: '#000000',
  background: 0,
  bold: false,
  keepStyle: true, // Use the look that is in the file.
  charset: 'auto'
}

const JASSUB = '/vendor/jassub/dist'
const SPARE_FONT = 'liberation sans' // The name inside JASSUB's own font file.
const SYSTEM_FONTS = '-apple-system, "SF Pro Text", system-ui, sans-serif'
const GAP = 10 // Kept between the lines and the controls.

function box (parent, style, tag = 'div') {
  const el = document.createElement(tag)
  Object.assign(el.style, style)
  parent.append(el)
  return el
}

/** Something that moves up smoothly when the controls appear below it. */
function lifted (el) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  el.style.transition = calm ? 'none' : 'transform 260ms cubic-bezier(0.2, 0.8, 0.2, 1)'
  return pixels => { el.style.transform = pixels > 0 ? `translateY(${-Math.ceil(pixels)}px)` : 'none' }
}

/** Where the picture is on the stage after zooming, turning and cutting.
 *  `seen` is the part inside the window. `fit` is an upright frame with the film's
 *  own shape, for subtitles that were placed on the film: exactly over it when
 *  that fits in the window, and otherwise inside the part that is seen. */
function measure (video, stage) {
  const { left, top, width: drawn } = stage.getBoundingClientRect()
  const { clientWidth: width, clientHeight: height } = stage
  const grown = drawn / width || 1 // Other than 1 while the stage glides beside the panel.
  const all = { x: 0, y: 0, width, height }
  if (!video.videoWidth || !width || !height) return { width, height, seen: all, fit: all }
  const css = getComputedStyle(video)
  const outer = video.getBoundingClientRect()
  const natural = video.videoWidth / video.videoHeight
  let [w, h] = [video.offsetWidth, video.offsetHeight]
  if (css.objectFit === 'contain') [w, h] = [Math.min(w, h * natural), Math.min(h, w / natural)]
  const turn = new DOMMatrix(css.transform)
  let middleX = (outer.left + outer.width / 2 - left) / grown
  let middleY = (outer.top + outer.height / 2 - top) / grown
  if (css.webkitBoxReflect !== 'none') { // The mirror effect: the other half is a reflection.
    middleX += turn.a * w / 2
    middleY += turn.b * w / 2
    w *= 2
  }
  const wide = Math.abs(turn.a) * w + Math.abs(turn.c) * h
  const tall = Math.abs(turn.b) * w + Math.abs(turn.d) * h
  const x = Math.max(0, middleX - wide / 2)
  const y = Math.max(0, middleY - tall / 2)
  const seen = { x, y, width: Math.min(width, middleX + wide / 2) - x, height: Math.min(height, middleY + tall / 2) - y }
  if (!(seen.width > 0 && seen.height > 0)) return { width, height, seen: all, fit: all }

  const shape = css.objectViewBox === 'none' ? w / h : natural
  if (Math.abs(turn.b) > Math.abs(turn.a)) { // On its side nothing can match the film, so use all the room there is.
    const across = Math.min(width, height * shape)
    return { width, height, seen, fit: { x: (width - across) / 2, y: height - across / shape, width: across, height: across / shape } }
  }
  const over = Math.max(seen.width, seen.height * shape)
  const inside = Math.min(seen.width, seen.height * shape)
  const fits = over <= width + 2 && over / shape <= height + 2
  const fit = fits ? { width: over, height: over / shape } : { width: inside, height: inside / shape }
  fit.x = seen.x + (seen.width - fit.width) / 2
  fit.y = seen.y + (seen.height - fit.height) * (fits ? 0.5 : 1)
  // Cut off-centre by the window, the whole film can still be moved back inside.
  fit.x = Math.max(0, Math.min(fit.x, width - fit.width))
  fit.y = Math.max(0, Math.min(fit.y, height - fit.height))
  return { width, height, seen, fit }
}

/** A list of things with a start and an end, and which of them are showing. */
class Timeline {
  list = []
  #now = []
  #from = 0
  #until = 0
  #size = 0

  /** Gives back the very same array for as long as nothing changes. */
  at (time) {
    if (time >= this.#from && time < this.#until && this.#size === this.list.length) return this.#now
    this.#now = []
    this.#from = -Infinity
    this.#until = Infinity
    this.#size = this.list.length
    for (const line of this.list) {
      if (line.end <= time) this.#from = Math.max(this.#from, line.end)
      else if (line.start > time) this.#until = Math.min(this.#until, line.start)
      else {
        this.#now.push(line)
        this.#from = Math.max(this.#from, line.start)
        this.#until = Math.min(this.#until, line.end)
      }
    }
    return this.#now
  }
}

class Words {
  #look
  #styles
  #place
  #lift = 0
  #shown = []
  #bottom = 0

  constructor (layer, { head, settings, language }) {
    this.#look = settings
    this.#styles = readHead(head).styles
    this.root = box(layer, { position: 'absolute', inset: 0, lineHeight: 1.3, fontWeight: 600, overflowWrap: 'anywhere' })
    this.root.lang = language
    this.riser = box(this.root, { position: 'absolute', inset: 0 })
    this.rise = lifted(this.riser)
    const column = { position: 'absolute', left: '5%', right: '5%', display: 'flex', gap: '0.1em' }
    this.columns = [
      box(this.riser, { ...column, flexDirection: 'column-reverse' }), // A second line goes above the first.
      box(this.root, { ...column, flexDirection: 'column', top: '50%', transform: 'translateY(-50%)' }),
      box(this.root, { ...column, flexDirection: 'column' })
    ]
  }

  set (settings) {
    this.#look = settings
    this.place(this.#place)
    this.#draw()
  }

  lift (pixels) {
    this.#lift = pixels
    this.rise(pixels ? pixels + GAP - this.#bottom : 0)
  }

  place (place) {
    this.#place = place
    const { width, height, seen } = place
    const base = Math.min(height, width * 0.5625)
    const size = Math.max(13, base * 0.052) * this.#look.scale
    const edge = base * 0.045
    // A black bar under the film is a good place to read, but the lines
    // shouldn't end up far below the picture when that bar is very tall.
    const bar = height - seen.y - seen.height
    const low = Math.max(edge, bar - size * 2.6 - edge / 2)
    const up = this.#look.position / 100
    this.#bottom = low + up * (height - low - edge)
    this.root.style.fontSize = `${size}px`
    this.columns[0].style.bottom = `${this.#bottom}px`
    this.columns[0].style.transform = `translateY(${up * 100}%)`
    this.columns[2].style.top = `${edge}px`
    this.lift(this.#lift)
  }

  show (time, lines) {
    if (lines === this.#shown) return
    this.#shown = lines
    this.#draw()
  }

  #draw () {
    const { font, colour, outline, outlineColour, background, bold, keepStyle } = this.#look
    Object.assign(this.root.style, {
      color: colour,
      fontFamily: font ? `${JSON.stringify(font)}, ${SYSTEM_FONTS}` : SYSTEM_FONTS,
      // Drawn behind the letters, so only its outer half can be seen.
      webkitTextStroke: outline ? `${outline * 0.045}em ${outlineColour}` : '0',
      paintOrder: 'stroke fill',
      strokeLinejoin: 'round',
      textShadow: background ? 'none' : '0 0.04em 0.14em rgba(0, 0, 0, 0.6)'
    })
    const seen = new Set() // Designed files often stack the same words to make a glow.
    const columns = [[], [], []]
    for (const line of this.#shown) {
      const { align, placed, rows } = readWords(line.text, this.#styles.get(line.style)?.align)
      const words = rows.map(row => row.map(piece => piece.text).join('')).join('\n')
      if (!words || line.effect === 'fx' || seen.has(words)) continue
      seen.add(words)
      const el = document.createElement('div')
      Object.assign(el.style, { alignSelf: ['flex-end', 'flex-start', 'center'][align % 3], textAlign: ['right', 'left', 'center'][align % 3], textWrap: 'balance', whiteSpace: 'pre-wrap' })
      for (const row of rows) {
        const one = box(el, {})
        one.dir = 'auto'
        const strip = box(one, background ? { background: `rgba(0, 0, 0, ${background})`, padding: '0.03em 0.4em', borderRadius: '0.18em', boxDecorationBreak: 'clone' } : {}, 'span')
        for (const piece of row) {
          box(strip, {
            fontStyle: piece.italic ? 'italic' : '',
            fontWeight: bold || piece.bold ? 800 : '',
            textDecoration: [piece.underline && 'underline', piece.strike && 'line-through'].filter(Boolean).join(' '),
            color: (keepStyle && piece.colour) || ''
          }, 'span').textContent = piece.text
        }
      }
      // Signs that belong somewhere in the picture stay out of the way of speech.
      columns[placed ? 2 : Math.floor((align - 1) / 3)].push(el)
    }
    this.columns.forEach((column, i) => column.replaceChildren(...columns[i]))
  }

  destroy () { this.root.remove() }
}

/** A font from this Mac as bytes, or null when it isn't here or can't be read. */
async function macFont (families) {
  if ((await navigator.permissions.query({ name: 'local-fonts' })).state !== 'granted') return null
  const fonts = await window.queryLocalFonts()
  for (const family of families) {
    const faces = fonts.filter(font => font.family === family)
    const face = faces.find(({ style }) => /^(regular|w3|book|normal)$/i.test(style)) ?? faces[0]
    if (face) return new Uint8Array(await (await face.blob()).arrayBuffer())
  }
  return null
}

const bytes = async (url, signal) => {
  const answer = await fetch(url, { signal })
  if (!answer.ok) throw new Error(`${url}: ${answer.status}`)
  return new Uint8Array(await answer.arrayBuffer())
}

class Styled {
  #engine = null
  #open = false
  #stop = new AbortController()
  #head
  #lines
  #styles
  #height
  #resize
  #sent = 0
  #letters = new Set()
  #place = null
  #lift = 0
  #shown = []
  #drawn = null

  constructor (layer, { head, lines, settings, fonts }) {
    this.#head = head
    this.#lines = lines
    ;({ styles: this.#styles, height: this.#height } = readHead(head))
    this.#resize = resizer(head, settings)
    this.riser = box(layer, { position: 'absolute', inset: 0 })
    this.rise = lifted(this.riser)
    this.canvas = box(this.riser, { position: 'absolute', display: 'block' }, 'canvas')
    this.ready = this.#start(fonts)
  }

  async #start (fonts) {
    const { signal } = this.#stop
    const own = fonts ? await fetch(fonts, { signal }).then(answer => answer.ok ? answer.json() : [], () => []) : []
    const found = []
    const queue = own.values()
    const fetchFonts = async () => {
      // One broken font shouldn't cost the whole subtitle.
      for (const n of queue) found.push(await bytes(`${fonts}/${n}`, signal).catch(() => null))
    }
    const [{ default: Engine }, spare] = await Promise.all([
      import(`${JASSUB}/jassub.js`),
      bytes(`${JASSUB}/default.woff2`, signal),
      // A film can carry fifty fonts, and each takes FFmpeg to get out.
      ...[1, 2, 3, 4].map(fetchFonts)
    ])
    if (signal.aborted) return
    this.#engine = new Engine({ canvas: this.canvas, subContent: this.#head, fonts: [...found.filter(Boolean), spare], defaultFont: SPARE_FONT, queryFonts: 'local' })
    // A worker that can't load says so only here; `ready` would wait forever.
    const failed = new Promise((resolve, reject) => { this.#engine._worker.onerror = event => reject(new Error(event.message || 'The subtitle engine did not start.')) })
    await Promise.race([this.#engine.ready, failed])
    if (signal.aborted) return
    this.#open = true
    this.#fill()
  }

  /** Starts over with every line there is. */
  #fill () {
    this.#sent = this.#lines.length
    this.#engine.renderer.setTrack([this.#resize.head.trimEnd(), ...this.#lines.map(this.#resize.line), ''].join('\n'))
    this.#findLetters(this.#lines)
    this.#redraw()
  }

  /** Hands over the lines that arrived since the last time. */
  add () {
    if (!this.#open || this.#sent === this.#lines.length) return
    const fresh = this.#lines.slice(this.#sent)
    this.#sent = this.#lines.length
    this.#engine.renderer.processData(`${fresh.map(this.#resize.line).join('\n')}\n`)
    this.#findLetters(fresh)
    this.#redraw()
  }

  /** Adds a font from this Mac for every kind of letters the spare one lacks. */
  async #findLetters (lines) {
    for (const [script, families] of lettersIn(lines.map(line => line.text).join('\n'))) {
      if (this.#letters.has(script)) continue
      this.#letters.add(script)
      try {
        const font = await macFont(families)
        if (!font || !this.#open) continue
        await this.#engine.renderer.addFonts([renameFont(font, SPARE_FONT)])
        this.#redraw()
      } catch (err) { console.warn(`No font for ${script}:`, err) }
    }
  }

  set (settings) {
    this.#resize = resizer(this.#head, settings)
    if (this.#open) this.#fill()
    this.lift(this.#lift)
  }

  place (place) {
    this.#place = place
    const { x, y, width, height } = place.fit
    Object.assign(this.canvas.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` })
    this.lift(this.#lift)
    this.#redraw()
  }

  lift (pixels) {
    this.#lift = pixels
    const { height, fit } = this.#place
    // Only speech at the bottom makes room. Signs stay on the thing they label.
    const lows = this.#shown.filter(line => !/\\(?:pos|move|an[4-9]|p[1-9])/.test(line.text)).map(line => this.#styles.get(line.style)).filter(style => style && (style.align <= 3))
    const margin = Math.min(...lows.map(style => Number(style.marginv) || 0)) / this.#height * fit.height
    this.rise(pixels && lows.length ? pixels + GAP - (height - fit.y - fit.height) - margin : 0)
  }

  show (time, lines) {
    if (lines !== this.#shown) {
      this.#shown = lines
      this.lift(this.#lift)
    }
    if (!this.#open || time === this.#drawn?.time || (!lines.length && this.#drawn?.empty)) return
    this.#drawn = { time, empty: !lines.length }
    const { width, height } = this.#place.fit
    this.#engine.manualRender({ mediaTime: time, width, height })
  }

  #redraw () {
    const time = this.#drawn?.time
    this.#drawn = null
    if (time === undefined || !this.#open) return
    const { width, height } = this.#place.fit
    this.#drawn = { time, empty: !this.#shown.length }
    this.#engine.manualRender({ mediaTime: time, width, height }, true)
  }

  destroy () {
    this.#open = false
    this.#stop.abort()
    this.riser.remove()
    this.#engine?.destroy().catch(() => {}) // It may still have been starting up.
  }
}

class Pictures {
  #look
  #film
  #place = null
  #lift = 0
  #bottom = null
  #shown = []
  #images = []

  constructor (layer, { settings, film }) {
    this.#look = settings
    this.#film = film
    this.canvas = box(layer, { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' }, 'canvas')
    this.brush = this.canvas.getContext('2d')
    this.rise = lifted(this.canvas)
  }

  set (settings) {
    this.#look = settings
    this.#draw()
  }

  place (place) {
    this.#place = place
    this.#draw()
  }

  lift (pixels) {
    this.#lift = pixels
    this.rise(pixels && this.#bottom !== null ? pixels + GAP - this.#bottom : 0)
  }

  show (time, screens) {
    if (screens === this.#shown) return
    this.#shown = screens
    this.#images = screens.flatMap(screen => screen.items.map(({ picture, colours, x, y, crop }) => {
      const image = new OffscreenCanvas(picture.width || 1, picture.height || 1)
      if (picture.width && picture.height) image.getContext('2d').putImageData(new ImageData(unpack(picture, colours), picture.width, picture.height), 0, 0)
      return { screen, image, x, y, crop: crop ?? { x: 0, y: 0, width: picture.width, height: picture.height } }
    }))
    this.#draw()
  }

  #draw () {
    const { width, height, fit } = this.#place
    const sharp = window.devicePixelRatio
    const [w, h] = [Math.round(width * sharp), Math.round(height * sharp)]
    if (this.canvas.width !== w || this.canvas.height !== h) Object.assign(this.canvas, { width: w, height: h })
    this.brush.setTransform(sharp, 0, 0, sharp, 0, 0)
    this.brush.clearRect(0, 0, width, height)
    this.brush.imageSmoothingQuality = 'high'
    const rects = this.#images.map(({ screen, x, y, crop }) => {
      // A film is often stored without its black bars while the subtitles were
      // made for the whole screen, so the two share a middle, not a corner.
      // On DVDs the dots of the picture aren't square, and neither are these.
      const film = this.#film
      const stretch = film && screen.width === film.width && screen.height === film.height ? film.aspect * screen.height / screen.width : 1
      const ky = Math.max(fit.width / (screen.width * stretch), fit.height / screen.height)
      const kx = ky * stretch
      return {
        x: fit.x + fit.width / 2 + (x - screen.width / 2) * kx,
        y: fit.y + fit.height / 2 + (y - screen.height / 2) * ky,
        width: crop.width * kx,
        height: crop.height * ky,
        low: y + crop.height / 2 > screen.height / 2
      }
    })
    this.#bottom = null
    for (const low of [true, false]) {
      const group = rects.filter(rect => rect.low === low)
      if (!group.length) continue
      const left = Math.min(...group.map(rect => rect.x))
      const right = Math.max(...group.map(rect => rect.x + rect.width))
      const top = Math.min(...group.map(rect => rect.y))
      const end = Math.max(...group.map(rect => rect.y + rect.height))
      // Grows from its middle and its own edge of the screen, but never wider than the window.
      const grow = Math.min(this.#look.scale, width / (right - left), height / (end - top))
      const tall = (end - top) * grow
      const wide = (right - left) * grow
      const edge = height * 0.02
      const wanted = low ? end - tall - this.#look.position / 100 * Math.max(0, end - tall - edge) : top
      const y = Math.max(0, Math.min(wanted, height - tall - Math.min(edge, height - tall)))
      const x = Math.max(0, Math.min((left + right) / 2 - wide / 2, width - wide))
      if (low) this.#bottom = height - y - tall
      for (const rect of group) Object.assign(rect, { x: x + (rect.x - left) * grow, y: y + (rect.y - top) * grow, width: rect.width * grow, height: rect.height * grow })
    }
    this.#images.forEach(({ image, crop }, i) => {
      const rect = rects[i]
      this.brush.drawImage(image, crop.x, crop.y, crop.width, crop.height, rect.x, rect.y, rect.width, rect.height)
    })
    this.lift(this.#lift)
  }

  destroy () {
    this.canvas.remove()
    this.canvas.width = 0 // Gives its memory back at once.
  }
}

/** The page's name for a track's language, so Chinese and Japanese, which share
 *  letters, are each drawn in their own way. */
function languageOf (track) {
  try {
    const [language] = Intl.getCanonicalLocales(track?.language || '')
    return language === 'zh' && /trad|hant|繁/i.test(track.title || track.name || '') ? 'zh-Hant' : language ?? ''
  } catch { return '' }
}

export class Subtitles {
  #video
  #stage
  #layer
  #settings = { ...SUBTITLE }
  #lift = 0
  #turn = null
  #loaded = null
  #text = null
  #times = new Timeline()
  #artist = null
  #watch
  #moves
  #frame = 0
  #paint = 0

  constructor (video, stage) {
    this.#video = video
    this.#stage = stage
    this.#layer = box(stage, { position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none', userSelect: 'none', visibility: 'visible' }) // Songs hide the stage, but can have lyrics.
    video.after(this.#layer) // Over the picture, under everything the shell puts after it.
    this.#watch = new ResizeObserver(this.resize)
    this.#moves = new MutationObserver(this.resize)
    this.#watch.observe(stage)
    this.#watch.observe(video)
    this.#moves.observe(video, { attributeFilter: ['style'] }) // Zooming and turning.
    window.addEventListener('resize', this.resize) // Also when moved to a sharper screen.
    for (const name of ['loadedmetadata', 'resize']) video.addEventListener(name, this.resize)
    for (const name of ['seeking', 'seeked', 'pause', 'timeupdate', 'emptied']) video.addEventListener(name, this.#show)
    video.addEventListener('playing', this.#run)
    this.#onFrame()
  }

  get settings () { return { ...this.#settings } }

  /** Shows a track: null for none, { track } for one in the film, { file } for one
   *  beside it. Resolves once it can be seen; the rest may still be arriving.
   *  When another choice is made meanwhile, this one just stops. */
  async load (item, choice) {
    this.#turn?.abort()
    const turn = this.#turn = new AbortController()
    this.#artist?.destroy()
    this.#artist = this.#text = null
    this.#times = new Timeline()
    this.#loaded = choice ? { item, choice } : null
    if (!choice) return
    const track = choice.track === undefined ? item.subFiles.find(file => file.n === choice.file) : item.subs.find(sub => sub.index === choice.track)
    if (track?.kind === 'burn') return // Already part of the picture.
    const url = choice.track === undefined
      ? `/media/${item.id}/file-subs/${choice.file}?charset=${encodeURIComponent(this.#settings.charset)}`
      : `/media/${item.id}/${track?.kind === 'pgs' ? 'sup' : 'subs'}/${choice.track}`
    try {
      const answer = await fetch(url, { signal: turn.signal })
      if (!answer.ok) throw new Error(String(answer.status))
      if (track?.kind === 'pgs') this.#readPictures(answer.body, turn.signal, item)
      else await this.#readText(answer.body, turn.signal, item, track)
    } catch (err) {
      if (turn.signal.aborted) return
      console.warn('Subtitles:', err)
      throw new Error('These subtitles couldn’t be read.', { cause: err })
    }
  }

  /** Changes settings. `lift` keeps the lines that many pixels clear of the
   *  stage's bottom edge while the controls are showing; it isn't a setting. */
  async set ({ lift = this.#lift, ...changes }) {
    if (lift !== this.#lift) {
      this.#lift = lift
      this.#artist?.lift(lift)
    }
    const old = this.#settings
    this.#settings = { ...old, ...changes }
    const changed = name => old[name] !== this.#settings[name]
    if (changed('charset') && this.#loaded?.choice.file !== undefined) return this.load(this.#loaded.item, this.#loaded.choice)
    if (changed('keepStyle') && this.#text) this.#dress()
    else if (Object.keys(SUBTITLE).some(name => name !== 'delay' && name !== 'speed' && changed(name))) this.#artist?.set(this.#settings)
    this.#show()
  }

  resize = () => {
    this.#artist?.place(measure(this.#video, this.#stage))
    this.#show()
  }

  /** The film time of the line after or before `at`, or null when there is none.
   *  The caller knows best where that is, because a jump takes a moment to arrive,
   *  and moves there, because only the source can seek. */
  next (step, at) {
    const { delay, speed } = this.#settings
    const now = this.#now(at)
    const starts = this.#times.list.filter(line => !line.items || line.items.length).map(line => line.start)
    // From inside a line, "previous" means the line before it. A little is
    // allowed on either side because seeking can land just beside the start.
    const showing = Math.max(...starts.filter(start => start <= now + 0.05))
    const inside = this.#times.at(now).some(line => !line.items || line.items.length)
    const found = step > 0
      ? Math.min(...starts.filter(start => start > now + 0.05))
      : inside ? Math.max(...starts.filter(start => start < showing - 0.05)) : showing
    return Number.isFinite(found) ? Math.max(0, found / speed + delay + 0.01) : null
  }

  destroy () {
    this.#turn?.abort()
    this.#artist?.destroy()
    this.#artist = this.#text = null
    this.#times = new Timeline()
    this.#watch.disconnect()
    this.#moves.disconnect()
    window.removeEventListener('resize', this.resize)
    for (const name of ['loadedmetadata', 'resize']) this.#video.removeEventListener(name, this.resize)
    for (const name of ['seeking', 'seeked', 'pause', 'timeupdate', 'emptied']) this.#video.removeEventListener(name, this.#show)
    this.#video.removeEventListener('playing', this.#run)
    this.#video.cancelVideoFrameCallback(this.#frame)
    cancelAnimationFrame(this.#paint)
    this.#layer.remove()
  }

  #now (at = this.#video.currentTime) { return (at - this.#settings.delay) * this.#settings.speed }

  #show = (event, at) => {
    const now = this.#now(at)
    this.#artist?.show(now, this.#times.at(now))
  }

  // The exact time of the picture on screen, so moving signs stay on their object.
  // A paused film can stand on a line that begins a little after its picture did.
  #onFrame = (now, frame) => {
    if (frame) this.#show(null, this.#video.paused ? this.#video.currentTime : frame.mediaTime)
    this.#frame = this.#video.requestVideoFrameCallback(this.#onFrame)
  }

  // Music has no pictures to follow, but can have lyrics.
  #run = () => {
    cancelAnimationFrame(this.#paint)
    if (this.#video.paused || this.#video.videoWidth) return
    this.#show()
    this.#paint = requestAnimationFrame(this.#run)
  }

  #put (artist) {
    this.#artist?.destroy()
    this.#artist = artist
    artist.place(measure(this.#video, this.#stage))
    artist.lift(this.#lift)
    this.#show()
  }

  /** Picks who draws the text that was read, and hands it over. */
  #dress (simple = false) {
    const { head, item, track } = this.#text
    const work = { head, lines: this.#times.list, settings: this.#settings, language: languageOf(track), fonts: item.fonts ? `/media/${item.id}/fonts` : null }
    if (simple || isPlain(head) || !this.#settings.keepStyle) return this.#put(new Words(this.#layer, work))
    const styled = new Styled(this.#layer, work)
    this.#put(styled)
    return styled.ready.then(() => this.#show(), err => {
      if (this.#artist !== styled) return
      console.warn('Styled subtitles:', err)
      this.#dress(true)
    })
  }

  async #readText (body, signal, item, track) {
    const reader = new AssReader()
    const pieces = body.pipeThrough(new TextDecoderStream()).getReader()
    const take = async () => {
      const { done, value = '' } = await pieces.read()
      signal.throwIfAborted()
      for (const line of reader.push(value, done)) this.#times.list.push(line)
      return done
    }
    let done = false
    while (reader.head === null) done = await take()
    this.#text = { head: reader.head, item, track }
    const ready = this.#dress()
    if (!done) this.#rest(async () => { while (!await take()) this.#more(); this.#more() }, signal)
    await ready
  }

  #readPictures (body, signal, item) {
    const reader = new PgsReader()
    this.#times.list = reader.screens
    this.#put(new Pictures(this.#layer, { settings: this.#settings, film: item.videos[0] }))
    this.#rest(async () => {
      for await (const chunk of body) {
        signal.throwIfAborted()
        reader.push(chunk)
        this.#show()
      }
      reader.finish()
      this.#show()
    }, signal)
  }

  #more () {
    this.#artist?.add?.()
    this.#show()
  }

  /** Reads on in the background. What has arrived stays if the rest never does. */
  #rest (work, signal) {
    work().catch(err => { if (!signal.aborted) console.warn('Subtitles stopped early:', err) })
  }
}
