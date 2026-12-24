// Gives the player the colours of what is playing: its accents through CSS
// variables, and a soft glow behind the picture. It looks at a tiny copy of the
// picture about three times a second and glides to what it finds.

import { blackBars, difference, labToHex, pair, shades, showable, strongest, toLab } from './colour.js'

const WIDTH = 32
const HEIGHT = 18
const TICK = 50
const LOOK = 320 // Between two looks at a film that is playing.
const GLIDE = 420 // After three of these a colour has as good as arrived: about 1.2 seconds.
const RIM = 8 // Extra pixels around the glow while it is blurred, so its edge doesn't go dark.
const CUT = 140 // The same after a cut to another scene.
const STILL = 2200 // How long to keep going after the last change.
const EMBERS = [[0.46, 0.14, 45], [0.4, 0.13, 32], [0.44, 0.12, 55], [0.36, 0.1, 38]] // Without a cover.
const VARIABLES = Object.keys(shades(...pair([])))

function canvas (width, height, options) {
  const el = document.createElement('canvas')
  el.width = width
  el.height = height
  return el.getContext('2d', options)
}

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Sends 'change' with { colours: [first, second] } as the colours move. */
export class Tint extends EventTarget {
  #video
  #root
  #glow
  // Shrinking happens on the graphics chip, so only these few pixels are read
  // back, not a whole film picture.
  #small = canvas(WIDTH, HEIGHT, { willReadFrequently: false })
  #turned = canvas(WIDTH, HEIGHT)
  #around = canvas(96 + 2 * RIM, 54 + 2 * RIM)
  #soft = canvas(96, 54)
  #before = canvas(96, 54)
  #faded = 0 // Milliseconds since the glow began to turn from `before` into `soft`.
  #fadePace = GLIDE
  #covered = false
  #settings = { glow: true, tint: true }
  #source = null // 'video', 'image' or null
  #asked = 0
  #hues = []
  #mesh = []
  #pixels = null
  #now = pair([])
  #to = pair([])
  #pace = GLIDE
  #paceUntil = 0
  #looked = 0
  #wants = false
  #until = 0
  #last = 0
  #timer = 0
  #drift = 0

  constructor (video, root, glow) {
    super()
    this.#video = video
    this.#root = root
    glow.width = 96
    glow.height = 54
    Object.assign(glow.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none' })
    this.#glow = glow.getContext('2d')
    for (const name of ['loadeddata', 'seeked', 'pause', 'playing']) video.addEventListener(name, () => this.#look())
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.#look() })
    this.#write()
  }

  get settings () { return this.#settings }

  /** { glow, tint }: either can be switched off. Without tint the player is
   *  Undertow's orange. Call it with nothing when the picture was moved. */
  set ({ glow = this.#settings.glow, tint = this.#settings.tint } = {}) {
    if (glow !== this.#settings.glow) this.#turn(GLIDE)
    this.#settings = { glow, tint }
    this.#look()
  }

  /** Follow the film. */
  useVideo () {
    this.#asked++
    this.#source = 'video'
    this.#look()
  }

  /** Follow a still picture, such as an album cover. Without one the colours are orange. */
  async useImage (url) {
    const asked = ++this.#asked
    this.#source = 'image'
    let colours = []
    if (url) {
      const image = new Image()
      image.src = url
      try {
        await image.decode()
        const small = canvas(48, 48, { willReadFrequently: true })
        small.imageSmoothingQuality = 'high'
        small.drawImage(image, 0, 0, 48, 48)
        colours = strongest(small.getImageData(0, 0, 48, 48).data, { most: 4 })
      } catch {} // A broken cover is the same as no cover.
      if (asked !== this.#asked) return
    }
    this.#hues = []
    this.#choose(colours)
    // Darker than the controls' colours, so white words can be read on it.
    const mesh = colours.length ? colours.map(([light, strength, hue]) => [Math.min(0.5, Math.max(0.34, light * 0.72)), Math.min(0.14, strength), hue]) : EMBERS
    this.#mesh = Array.from({ length: 4 }, (_, i) => {
      const [light, strength, hue] = mesh[i % mesh.length]
      return labToHex(toLab(showable([light, strength, hue + (i >= mesh.length ? 14 : 0)])))
    })
    this.#turn(GLIDE)
    this.#wake()
  }

  /** Nothing is playing: back to orange, and the glow fades away. */
  stop () {
    this.#asked++
    this.#source = null
    this.#turn(GLIDE)
    this.#look()
  }

  /** Something may look different now. Looks again for a moment, also while paused. */
  #look () {
    this.#wants = true
    this.#wake()
  }

  #wake () {
    this.#until = performance.now() + STILL
    if (!this.#timer) {
      this.#last = performance.now()
      this.#timer = setTimeout(() => this.#tick(), 0)
    }
  }

  #tick () {
    this.#timer = 0
    if (document.hidden) return
    const now = performance.now()
    const passed = Math.min(200, now - this.#last)
    this.#last = now
    const playing = this.#source && !this.#video.paused && !this.#video.ended

    if (this.#wants || (this.#source === 'video' && now - this.#looked >= LOOK)) {
      this.#looked = now
      this.#wants = false
      if (this.#source === 'video') this.#sample(now)
      if (!this.#source || !this.#settings.tint) this.#choose([])
    }
    this.#move(1 - Math.exp(-passed / (now < this.#paceUntil ? CUT : GLIDE)))
    this.#paint(passed, playing)

    const { glow, tint } = this.#settings
    const busy = playing && (this.#source === 'video' ? glow || tint : glow && !calm())
    if (busy || now < this.#until) this.#timer = setTimeout(() => this.#tick(), TICK)
    else { // As good as there: go the last bit at once.
      this.#move(1)
      this.#paint(Infinity, false)
    }
  }

  #sample (now) {
    const video = this.#video
    if (video.readyState < 2) return // 'loadeddata' or 'seeked' will ask again.
    const small = this.#small
    // The same filters as the film, except blur, which would be far too much on so small a copy.
    small.filter = video.style.filter.replace(/url\([^)]*\)|blur\([^)]*\)/g, '').trim() || 'none'
    small.clearRect(0, 0, WIDTH, HEIGHT)
    small.drawImage(video, 0, 0, WIDTH, HEIGHT)
    const { data } = small.getImageData(0, 0, WIDTH, HEIGHT)
    if (!data[3]) { this.#wants = true; return } // Nothing drawn yet.
    if (this.#pixels && difference(this.#pixels, data) > 0.12) this.#paceUntil = now + 500
    this.#pixels = data
    if (this.#settings.tint) this.#choose(strongest(data, { stay: this.#hues }))
    if (this.#settings.glow) this.#spread(blackBars(data, WIDTH, HEIGHT))
  }

  /** Carries the picture on past its own edges, like a reflection, and blurs it.
   *  So the glow beside each edge has the colours of that edge. */
  #spread ([left, top, right, bottom]) {
    const stage = this.#glow.canvas.getBoundingClientRect()
    const film = this.#video.getBoundingClientRect() // After crop, zoom and turning.
    this.#covered = film.left <= stage.left && film.top <= stage.top && film.right >= stage.right && film.bottom >= stage.bottom
    if (this.#covered || !stage.width || !film.width) return

    // Turned and flipped the way the film is.
    const turned = this.#turned
    const way = new DOMMatrix(this.#video.style.transform)
    const [a, b, c, d] = [way.a, way.b, way.c, way.d].map(Math.round)
    turned.setTransform(new DOMMatrix([WIDTH / 2, 0, 0, HEIGHT / 2, WIDTH / 2, HEIGHT / 2]).multiply(new DOMMatrix([a, b, c, d, 0, 0])))
    turned.drawImage(this.#small.canvas, left, top, WIDTH - left - right, HEIGHT - top - bottom, -1, -1, 2, 2)

    const around = this.#around
    const { width, height } = around.canvas
    const spots = (from, size, full) => {
      const before = Math.max(size, from) + 1
      const after = Math.max(size, full - from - size) + 1
      return [[from, -before], [from, size], [from + size + after, -after]] // A size below zero is flipped.
    }
    const columns = spots((film.left - stage.left) / stage.width * 96 + RIM, film.width / stage.width * 96, width)
    const rows = spots((film.top - stage.top) / stage.height * 54 + RIM, film.height / stage.height * 54, height)
    for (const [x, w] of columns) {
      for (const [y, h] of rows) {
        around.setTransform(w, 0, 0, h, x, y)
        around.drawImage(turned.canvas, 0, 0, 1, 1)
      }
    }
    this.#turn(performance.now() < this.#paceUntil ? CUT : GLIDE)
    this.#soft.filter = `blur(${RIM * 0.75}px) saturate(1.3) brightness(0.55)`
    this.#soft.drawImage(around.canvas, -RIM, -RIM)
  }

  #choose (colours) {
    this.#hues = colours.map(colour => colour[2])
    this.#to = pair(this.#settings.tint ? colours : [])
  }

  #move (share) {
    let far = 0
    const mix = (from, to) => from.map((value, i) => { far = Math.max(far, Math.abs(to[i] - value)); return value + (to[i] - value) * share })
    const next = this.#now.map((lab, i) => mix(lab, this.#to[i]))
    if (!far) return
    this.#now = far < 0.002 || calm() ? this.#to : next
    this.#write()
  }

  #write () {
    const values = shades(...this.#now)
    if (VARIABLES.every(name => this.#root.style.getPropertyValue(name) === values[name])) return
    for (const name of VARIABLES) this.#root.style.setProperty(name, values[name])
    this.dispatchEvent(new CustomEvent('change', { detail: { colours: [values['--tint'], values['--tint-2']] } }))
  }

  /** The glow starts turning from what it is now into something else. */
  #turn (pace) {
    this.#before.globalCompositeOperation = 'copy'
    this.#before.drawImage(this.#glow.canvas, 0, 0)
    this.#faded = 0
    this.#fadePace = pace
  }

  #paint (passed, playing) {
    const on = this.#source && this.#settings.glow
    if (on && this.#source === 'video' && this.#covered) return
    this.#faded += passed
    const share = 1 - Math.exp(-this.#faded / this.#fadePace)
    if (on && this.#source === 'image') {
      if (playing && !calm()) this.#drift += passed / 1000
      this.#blobs(this.#soft)
    }
    const glow = this.#glow
    glow.globalAlpha = 1
    glow.clearRect(0, 0, 96, 54)
    glow.globalAlpha = on ? 1 : 1 - share
    glow.drawImage(this.#before.canvas, 0, 0)
    glow.globalAlpha = on ? share : 0
    glow.drawImage(this.#soft.canvas, 0, 0)
  }

  /** An album cover's colours, drifting slowly around each other. */
  #blobs (context) {
    const { width, height } = context.canvas
    const t = this.#drift / 9
    context.filter = 'none'
    context.fillStyle = shades(...this.#to)['--tint-deep']
    context.fillRect(0, 0, width, height)
    this.#mesh.forEach((colour, i) => {
      const x = width * (0.5 + 0.42 * Math.cos(t * (0.7 + i * 0.13) + i * 1.9))
      const y = height * (0.5 + 0.46 * Math.sin(t * (0.9 - i * 0.11) + i * 2.6))
      const light = context.createRadialGradient(x, y, 0, x, y, width * 0.52)
      light.addColorStop(0, colour)
      light.addColorStop(0.45, `${colour}80`)
      light.addColorStop(1, `${colour}00`)
      context.fillStyle = light
      context.fillRect(0, 0, width, height)
    })
  }
}
