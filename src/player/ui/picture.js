// How the film is drawn: colours, effects, shape, crop, zoom and turning.
// The film stays an ordinary <video>, so the Mac's graphics chip draws it. With
// nothing changed it has no filter at all, which HDR and the battery both need.

export const PICTURE = {
  adjustOn: false,
  brightness: 1,
  contrast: 1,
  saturation: 1,
  hue: 0,
  gamma: 1,
  sharpen: 0,
  blur: 0,
  grain: 0,
  effect: 'none',
  aspect: 'default',
  crop: 'default',
  zoom: 1,
  panX: 0,
  panY: 0,
  rotate: 0,
  flipX: false,
  flipY: false,
  mirror: false
}

/** The lowest and highest each number can be. Pan goes from one edge to the other. */
export const RANGES = {
  brightness: [0, 2],
  contrast: [0, 2],
  saturation: [0, 3],
  hue: [-180, 180],
  gamma: [0.1, 5],
  sharpen: [0, 2],
  blur: [0, 20],
  grain: [0, 1],
  zoom: [0.25, 4],
  panX: [-1, 1],
  panY: [-1, 1]
}

export const EFFECTS = ['none', 'sepia', 'negative', 'grey', 'posterise', 'gradient', 'threshold']

/** Shapes for both aspect and crop, besides 'default' and 'fill'. */
export const RATIOS = { '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1, '16:10': 1.6, '2.21:1': 2.21, '2.35:1': 2.35, '2.39:1': 2.39, '5:4': 1.25 }

const SHAPES = ['default', 'fill', ...Object.keys(RATIOS)]
const CHOICES = { effect: EFFECTS, aspect: SHAPES, crop: SHAPES, rotate: [0, 90, 180, 270] }
const GEOMETRY = ['aspect', 'crop', 'zoom', 'panX', 'panY', 'rotate', 'flipX', 'flipY', 'mirror']
const MOVE = 250

/** Keeps only settings that make sense, because they also come from a saved file. */
export function cleanPicture (partial) {
  const clean = {}
  for (const key of Object.keys(PICTURE)) {
    const value = partial?.[key]
    if (value === undefined) continue
    if (RANGES[key]) {
      if (Number.isFinite(value)) clean[key] = Math.min(RANGES[key][1], Math.max(RANGES[key][0], value))
    } else if (CHOICES[key]) {
      if (CHOICES[key].includes(value)) clean[key] = value
    } else clean[key] = Boolean(value)
  }
  return clean
}

/** Works out where the picture goes. `natural` is the film's own shape, width
 *  over height. Aspect and crop follow the film, also when it is turned, but
 *  'fill' follows the window.
 *  Returns the part of the film that shows (`cut`, as shares taken off the left,
 *  top, right and bottom), its size before turning (`width`, `height`), and
 *  `frame`: where it lands in the stage after turning, which can be larger than
 *  the stage. */
export function fit (stageWidth, stageHeight, natural, settings) {
  const turned = settings.rotate % 180 !== 0
  const stage = turned ? stageHeight / stageWidth : stageWidth / stageHeight
  const shape = name => name === 'fill' ? stage : RATIOS[name]
  const aspect = shape(settings.aspect) ?? natural
  const wanted = shape(settings.crop) ?? aspect
  const x = wanted < aspect ? (1 - wanted / aspect) / 2 : 0
  const y = wanted > aspect ? (1 - aspect / wanted) / 2 : 0

  const across = turned ? stageHeight : stageWidth
  const down = turned ? stageWidth : stageHeight
  const width = Math.max(1, Math.round(Math.min(across, down * wanted) * settings.zoom))
  const height = Math.max(1, Math.round(Math.min(down, across / wanted) * settings.zoom))
  const [w, h] = turned ? [height, width] : [width, height]
  // A pan of 1 puts the picture's edge on the window's edge, so the picture
  // can't get lost outside the window.
  const place = (room, size, pan) => Math.round((room - size) / 2 + pan * Math.abs(room - size) / 2)
  return { aspect, cut: [x, y, x, y], width, height, frame: { x: place(stageWidth, w, settings.panX), y: place(stageHeight, h, settings.panY), width: w, height: h } }
}

// ---------------------------------------------------------------------------
// Filters

const NS = 'http://www.w3.org/2000/svg'
function svg (tag, attributes = {}, ...children) {
  const el = document.createElementNS(NS, tag)
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value)
  el.append(...children)
  return el
}

/** The same change to red, green and blue. */
const channels = attributes => svg('feComponentTransfer', {}, ...['R', 'G', 'B'].map(name => svg(`feFunc${name}`, attributes)))
const mix = attributes => svg('feComposite', { operator: 'arithmetic', ...attributes })

/** Blurring mixes the picture's rim with the nothing around it. Making it solid
 *  again keeps the rim as bright as the rest. */
const soften = pixels => [
  svg('feGaussianBlur', { stdDeviation: pixels }),
  svg('feComponentTransfer', { result: 'soft' }, svg('feFuncA', { type: 'linear', slope: 0, intercept: 1 }))
]
const film = () => svg('feOffset', { result: 'film' }) // Gives what came before a name.

/** Lights up the edges: how much each spot differs from the one beside it and the one below. */
function edges (step) {
  const differ = (dx, dy, result) => [
    svg('feOffset', { in: 'film', dx, dy }),
    svg('feBlend', { in2: 'film' }), // Where the moved picture ends, the film itself, so no line along the rim.
    svg('feBlend', { mode: 'difference', in2: 'film', result })
  ]
  return [film(), ...differ(step, 0, 'beside'), ...differ(0, step, 'below'), mix({ in: 'beside', in2: 'below', k2: 1.6, k3: 1.6 })]
}

/** The steps CSS has no word for. `scale` is how many pixels one 720th of the picture's height is. */
function steps (s, scale) {
  const list = []
  if (s.adjustOn && s.gamma !== 1) list.push(channels({ type: 'gamma', exponent: 1 / s.gamma }))
  if (s.blur) list.push(...soften(s.blur * scale))
  // Adds back what a small blur takes away.
  if (s.sharpen) list.push(film(), ...soften(1.2 * scale), mix({ in: 'film', k2: 1 + s.sharpen, k3: -s.sharpen, in2: 'soft' }))
  if (s.effect === 'posterise') list.push(channels({ type: 'discrete', tableValues: '0 0.2 0.4 0.6 0.8 1' }))
  if (s.effect === 'gradient') list.push(...edges(Math.max(1, 1.5 * scale)))
  if (s.effect === 'threshold') {
    list.push(svg('feColorMatrix', { type: 'saturate', values: 0 }))
    list.push(channels({ type: 'discrete', tableValues: '0 1' }))
  }
  return list
}

function words (s) {
  const list = []
  if (s.adjustOn) {
    if (s.brightness !== 1) list.push(`brightness(${s.brightness})`)
    if (s.contrast !== 1) list.push(`contrast(${s.contrast})`)
    if (s.saturation !== 1) list.push(`saturate(${s.saturation})`)
    if (s.hue) list.push(`hue-rotate(${s.hue}deg)`)
  }
  if (s.effect === 'sepia') list.push('sepia(1)')
  if (s.effect === 'grey') list.push('grayscale(1)')
  if (s.effect === 'negative') list.push('invert(1)')
  return list
}

/** Fills an SVG filter with the steps and returns the whole CSS filter, or 'none'. */
function build (filter, settings, scale) {
  filter.replaceChildren(...steps(settings, scale))
  return [...words(settings), ...(filter.childElementCount ? [`url(#${filter.id})`] : [])].join(' ') || 'none'
}
const filter = id => svg('filter', { id, x: 0, y: 0, width: 1, height: 1, 'color-interpolation-filters': 'sRGB' })

let tile = null
/** A square of random light and dark specks. */
function specks () {
  if (tile) return tile
  tile = document.createElement('canvas')
  tile.width = tile.height = 256
  const context = tile.getContext('2d')
  const image = context.createImageData(256, 256)
  for (let at = 0; at < image.data.length; at += 4) {
    const speck = Math.random() + Math.random() - 1 // Mostly faint, sometimes strong.
    image.data.fill(speck > 0 ? 255 : 0, at, at + 3)
    image.data[at + 3] = Math.abs(speck) * 150
  }
  context.putImageData(image, 0, 0)
  return tile
}

// ---------------------------------------------------------------------------

const ease = t => 1 - (1 - t) ** 3

/** Sends 'change' when `box` changes. */
export class Picture extends EventTarget {
  #video
  #stage
  #filter = filter('picture-filter')
  #grain = null
  #now = null // What is on the screen: numbers only, so that any two can be mixed.
  #to = null
  #frame = 0
  #size = ''

  /** The part of the stage that the picture covers. */
  box = { x: 0, y: 0, width: 0, height: 0 }
  settings = { ...PICTURE }

  constructor (video, stage) {
    super()
    this.#video = video
    this.#stage = stage
    const holder = svg('svg', { width: 0, height: 0, 'aria-hidden': 'true' }, this.#filter)
    holder.style.position = 'absolute'
    stage.append(holder)
    Object.assign(video.style, { position: 'absolute', left: '0', top: '0', maxWidth: 'none', maxHeight: 'none', objectFit: 'fill', transformOrigin: '0 0' })
    video.addEventListener('loadedmetadata', () => this.layout())
    video.addEventListener('resize', () => this.layout())
    for (const name of ['play', 'pause']) video.addEventListener(name, () => this.#stir())
    this.layout()
  }

  set (partial) {
    const before = this.settings
    this.settings = { ...before, ...cleanPicture(partial) }
    if (GEOMETRY.some(key => before[key] !== this.settings[key])) this.layout()
    this.#colour()
  }

  /** Moves the picture by this many pixels at once, for dragging. */
  panBy (x, y) {
    const { frame } = this.#fit()
    const share = (move, room) => room ? move * 2 / Math.abs(room) : 0
    const { panX, panY } = this.settings
    this.settings = { ...this.settings, ...cleanPicture({ panX: panX + share(x, this.#stage.clientWidth - frame.width), panY: panY + share(y, this.#stage.clientHeight - frame.height) }) }
    this.#size = '' // Follow the pointer, don't glide after it.
    this.layout()
  }

  /** Places the picture again. Glides there after a new setting, but keeps up
   *  at once with a new window size or another film. */
  layout () {
    const { clientWidth: width, clientHeight: height } = this.#stage
    if (!width || !height) return
    const { settings: s } = this
    const size = [width, height, this.#video.videoWidth, this.#video.videoHeight].join()
    const jump = size !== this.#size || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches
    this.#size = size

    const { cut, frame, ...film } = this.#fit()
    const from = this.#now
    // Turn the short way round.
    const angle = from ? from.angle + ((s.rotate - from.angle) % 360 + 540) % 360 - 180 : s.rotate
    const to = {
      x: frame.x + frame.width / 2,
      y: frame.y + frame.height / 2,
      width: film.width,
      height: film.height,
      angle,
      flipX: s.flipX ? -1 : 1,
      flipY: s.flipY ? -1 : 1,
      left: cut[0],
      top: cut[1],
      right: cut[2],
      bottom: cut[3]
    }
    if (jump) {
      cancelAnimationFrame(this.#frame)
      this.#frame = 0
      this.#to = to
      this.#draw(to)
    } else if (!this.#to || Object.keys(to).some(key => Math.abs(to[key] - this.#to[key]) > 1e-6)) {
      this.#to = to
      this.#glide()
    } else if (!this.#frame) this.#draw(to)

    const x = Math.max(0, frame.x)
    const y = Math.max(0, frame.y)
    const box = { x, y, width: Math.min(width, frame.x + frame.width) - x, height: Math.min(height, frame.y + frame.height) - y }
    if (Object.keys(box).some(key => box[key] !== this.box[key])) {
      this.box = box
      this.dispatchEvent(new CustomEvent('change', { detail: box }))
    }
    this.#place()
    if (jump) this.#colour() // Blur grows with the picture.
  }

  /** The picture as a PNG, as large as the film itself, with everything but zoom. */
  async snapshot () {
    const video = this.#video
    const { videoWidth, videoHeight } = video
    if (video.readyState < 2 || !videoWidth) throw new Error('There’s no picture to save yet.')
    const s = this.settings

    // First the colours, at the film's own size.
    const film = document.createElement('canvas')
    film.width = videoWidth
    film.height = videoHeight
    const paint = film.getContext('2d')
    const still = filter('picture-still')
    this.#filter.after(still)
    paint.filter = build(still, s, videoHeight / 720)
    paint.drawImage(video, 0, 0, videoWidth, videoHeight)
    still.remove()

    // Then the shape. A new aspect only ever makes the picture larger, so no detail is lost.
    const { aspect, cut: [x, y] } = this.#fit()
    const natural = videoWidth / videoHeight
    const width = Math.round((aspect > natural ? videoHeight * aspect : videoWidth) * (1 - 2 * x))
    const height = Math.round((aspect > natural ? videoHeight : videoWidth / aspect) * (1 - 2 * y))
    const turned = s.rotate % 180 !== 0
    const canvas = document.createElement('canvas')
    canvas.width = turned ? height : width
    canvas.height = turned ? width : height
    const context = canvas.getContext('2d')
    context.imageSmoothingQuality = 'high'
    context.translate(canvas.width / 2, canvas.height / 2)
    context.scale(s.flipX ? -1 : 1, s.flipY ? -1 : 1)
    context.rotate(s.rotate * Math.PI / 180)
    const part = s.mirror ? 0.5 : 1
    const draw = () => context.drawImage(film, x * videoWidth, y * videoHeight, (1 - 2 * x) * videoWidth * part, (1 - 2 * y) * videoHeight, -width / 2, -height / 2, width * part, height)
    draw()
    if (s.mirror) {
      context.scale(-1, 1)
      draw()
    }
    if (s.grain) {
      context.resetTransform()
      const size = height / this.#to.height // As coarse as it looks on the screen.
      context.scale(size, size)
      context.globalAlpha = s.grain
      context.fillStyle = context.createPattern(specks(), 'repeat')
      context.fillRect(0, 0, canvas.width, canvas.height)
    }
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('The picture is too large to save.')
    return new Uint8Array(await blob.arrayBuffer())
  }

  #fit () {
    const { clientWidth: width, clientHeight: height } = this.#stage
    const { videoWidth, videoHeight } = this.#video
    return fit(width, height, videoWidth / videoHeight || width / height, this.settings)
  }

  #glide () {
    cancelAnimationFrame(this.#frame)
    const from = this.#now
    const to = this.#to
    const start = performance.now()
    const step = time => {
      const t = Math.min(1, Math.max(0, (time - start) / MOVE))
      if (t === 1) {
        this.#frame = 0
        this.#draw(to)
        this.#colour()
        return
      }
      this.#frame = requestAnimationFrame(step)
      this.#draw(Object.fromEntries(Object.keys(to).map(key => [key, from[key] + (to[key] - from[key]) * ease(t)])))
    }
    this.#frame = requestAnimationFrame(step)
  }

  #draw (now) {
    this.#now = now
    const { mirror } = this.settings
    const right = mirror ? 0.5 : now.right
    const { style } = this.#video
    style.width = `${mirror ? now.width / 2 : now.width}px`
    style.height = `${now.height}px`
    const cut = now.left || now.top || right || now.bottom
    style.objectViewBox = cut ? `inset(${[now.top, right, now.bottom, now.left].map(share => `${share * 100}%`).join(' ')})` : ''
    // The left half, with its own reflection as the right half.
    style.webkitBoxReflect = mirror ? 'right' : ''
    const turn = now.angle % 360 ? `rotate(${now.angle}deg) ` : ''
    const flip = now.flipX !== 1 || now.flipY !== 1 ? `scale(${now.flipX}, ${now.flipY}) ` : ''
    style.transform = turn || flip
      ? `translate(${now.x}px, ${now.y}px) ${flip}${turn}translate(${-now.width / 2}px, ${-now.height / 2}px)`
      : `translate(${now.x - now.width / 2}px, ${now.y - now.height / 2}px)`
  }

  #colour () {
    if (!this.#to) return
    const { settings: s } = this
    const height = this.#to.height / (1 - this.#to.top - this.#to.bottom)
    const value = build(this.#filter, s, height / 720)
    this.#video.style.filter = value === 'none' ? '' : value

    if (!s.grain) {
      this.#grain?.remove()
      this.#grain = null
      return
    }
    if (!this.#grain) {
      const layer = document.createElement('div')
      Object.assign(layer.style, { position: 'absolute', inset: '-256px', backgroundImage: `url(${specks().toDataURL()})` })
      this.#grain = document.createElement('div')
      Object.assign(this.#grain.style, { position: 'absolute', overflow: 'hidden', pointerEvents: 'none' })
      this.#grain.append(layer)
      this.#video.after(this.#grain)
      // Places in no order, 14 a second, so the specks flicker and don't crawl.
      const places = [[0, 0], [-97, 61], [120, -143], [43, 180], [-171, -88], [201, 97], [-33, -201], [150, 29]]
      layer.animate(places.map(([x, y]) => ({ transform: `translate(${x}px, ${y}px)`, easing: 'step-end' })), { duration: 560, iterations: Infinity })
      this.#stir()
    }
    this.#grain.style.opacity = s.grain
    this.#place()
  }

  #place () {
    if (!this.#grain) return
    const { x, y, width, height } = this.box
    Object.assign(this.#grain.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` })
  }

  /** Grain only moves while the film does. */
  #stir () {
    const [moving] = this.#grain?.firstChild.getAnimations() ?? []
    if (this.#video.paused || matchMedia('(prefers-reduced-motion: reduce)').matches) moving?.pause()
    else moving?.play()
  }
}
