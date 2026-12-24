// Pictures of the music, drawn from what is heard. Each one reads the same few
// numbers, works in a small strip as well as a whole window, and leaves its
// background clear so it can lie on anything dark.

export const VISUALS = [
  { id: 'columns', label: 'Columns' },
  { id: 'wave', label: 'Wave' },
  { id: 'halo', label: 'Halo' },
  { id: 'drift', label: 'Drift' },
  { id: 'meters', label: 'Meters' }
]

const LOW = 45 // The hertz at the first and last column.
const HIGH = 15000
const TURN = 2 * Math.PI

const clamp = (n, low = 0, high = 1) => Math.max(low, Math.min(high, n))
const decibels = gain => 20 * Math.log10(gain + 1e-9)
/** How far to move this time, for a change that takes about `seconds`. */
const ease = (dt, seconds) => 1 - Math.exp(-dt / seconds)

/** Any CSS colour as [red, green, blue]. */
const dot = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })
function rgb (colour) {
  dot.fillStyle = '#ff7a1a'
  dot.fillStyle = colour
  dot.fillRect(0, 0, 1, 1)
  return [...dot.getImageData(0, 0, 1, 1).data.slice(0, 3)]
}

/** Reads the analyser once per frame and smooths it, quick to rise and slow to fall. */
class Ear {
  constructor (analyser) {
    this.analyser = analyser
    const context = analyser.context
    // The analyser hears both sides as one. The meters want them apart.
    const split = context.createChannelSplitter(2)
    const pair = context.createGain()
    pair.channelCount = 2
    pair.channelCountMode = 'explicit'
    analyser.connect(pair).connect(split)
    this.sides = [0, 1].map(side => {
      const one = new AnalyserNode(context, { fftSize: 2048 })
      split.connect(one, side)
      return one
    })
    this.spectrum = new Float32Array(analyser.frequencyBinCount)
    this.shape = new Float32Array(analyser.fftSize)
    this.short = new Float32Array(2048)
    this.bands = new Float32Array(0)
    this.peaks = new Float32Array(0)
    this.falls = new Float32Array(0)
    this.levels = [0, 0]
    this.top = -30
    this.level = this.bass = this.middle = this.treble = 0
  }

  listen (dt, count, calm) {
    const { analyser, spectrum, shape } = this
    if (this.bands.length !== count) for (const name of ['bands', 'peaks', 'falls']) this[name] = new Float32Array(count)
    // Asleep, the analyser keeps repeating the last thing it heard.
    const awake = analyser.context.state === 'running'
    if (awake) {
      analyser.getFloatFrequencyData(spectrum)
      analyser.getFloatTimeDomainData(shape)
    } else {
      spectrum.fill(-200)
      shape.fill(0)
    }
    this.sides.forEach((side, i) => {
      side.getFloatTimeDomainData(this.short)
      const power = awake ? this.short.reduce((sum, v) => sum + v * v, 0) / this.short.length : 0
      this.levels[i] = Math.sqrt(power)
    })

    const rise = ease(dt, calm ? 1.2 : 0.025)
    const fall = ease(dt, calm ? 1.6 : 0.22)
    const perBin = analyser.context.sampleRate / analyser.fftSize
    const wide = (HIGH / LOW) ** (1 / count)
    let loudest = -90
    for (let i = 0; i < count; i++) {
      const from = LOW * wide ** i
      const level = this.between(from / perBin, from * wide / perBin) + 3.2 * Math.log2(from / 1000) // Music gets softer going up. This evens it out.
      loudest = Math.max(loudest, level)
      const wanted = clamp((level - this.top + 46) / 46) ** 1.35
      this.bands[i] += (wanted - this.bands[i]) * (wanted > this.bands[i] ? rise : fall)
      if (this.bands[i] >= this.peaks[i]) {
        this.peaks[i] = this.bands[i]
        this.falls[i] = 0
      } else {
        this.falls[i] += dt
        if (this.falls[i] > 0.45) this.peaks[i] = Math.max(this.bands[i], this.peaks[i] - (this.falls[i] - 0.45) * 1.1 * dt)
      }
    }
    // Quiet music fills the picture too, but it takes a while to get there.
    if (loudest > -75) this.top += (clamp(loudest, -62, -14) - this.top) * ease(dt, loudest > this.top ? 0.15 : 6)
    const mean = (from, to) => this.bands.subarray(count * from, count * to).reduce((a, b) => a + b, 0) / Math.max(1, Math.floor(count * to) - Math.floor(count * from))
    this.bass = mean(0, 0.25)
    this.middle = mean(0.25, 0.65)
    this.treble = mean(0.65, 1)
    this.level = mean(0, 1)
    this.quiet = this.level < 0.002 && Math.max(...this.levels) < 1e-4
  }

  /** The strongest part of the spectrum between two places, also when both are inside one bin. */
  between (from, to) {
    const at = place => {
      const i = Math.floor(place)
      const part = place - i
      const smooth = part * part * (3 - 2 * part)
      return this.spectrum[i] * (1 - smooth) + this.spectrum[Math.min(i + 1, this.spectrum.length - 1)] * smooth
    }
    let best = Math.max(at(Math.min(from, this.spectrum.length - 1)), at(Math.min((from + to) / 2, this.spectrum.length - 1)))
    for (let i = Math.ceil(from); i < Math.min(to, this.spectrum.length); i++) best = Math.max(best, this.spectrum[i])
    return best
  }
}

/** Rounded columns that fill from the bottom, like the piece map in the main window. */
function columns ({ pen, width, height, ear, paint }) {
  const { count, step, bar } = columnSizes(width)
  const left = (width - count * step + step - bar) / 2
  const fill = pen.createLinearGradient(0, height, 0, 0)
  fill.addColorStop(0, paint(0, 0.95))
  fill.addColorStop(0.55, paint(0.45, 1))
  fill.addColorStop(1, paint(1, 1))

  const each = draw => {
    pen.beginPath()
    for (let i = 0; i < count; i++) draw(left + i * step, i)
    pen.fill()
  }
  pen.fillStyle = fill
  each((x, i) => {
    const tall = Math.max(bar, ear.bands[i] * height)
    pen.roundRect(x, height - tall, bar, tall, bar / 2)
  })
  // The highest point stays for a moment before it falls.
  pen.fillStyle = paint(1, 0.4)
  each((x, i) => {
    const y = height - Math.max(bar, ear.peaks[i] * height)
    if (ear.peaks[i] - ear.bands[i] > (bar + 3) / height) pen.roundRect(x, y, bar, Math.min(3, bar), Math.min(1.5, bar / 2))
  })
}
function columnSizes (width) {
  const step = clamp(width / 64, 7, 18)
  const count = Math.max(8, Math.floor(width / step))
  return { count, step, bar: step * 0.62 }
}

/** The shape of the sound itself, held still by starting where it crosses the middle. */
const SHAPES = 5
function wave ({ pen, width, height, ear, paint, dt, calm, state, time }) {
  const points = clamp(Math.round(width / 3), 60, 480)
  state.past ??= []
  state.gain ??= 1
  state.shape = state.shape?.length === points ? state.shape : new Float32Array(points)

  const { shape } = ear
  let start = 0
  if (!calm) {
    // The steepest crossing, so the same part of the sound is caught each time.
    let steepest = 0
    for (let i = 32; i < shape.length / 2; i++) {
      if (shape[i - 1] < 0 && shape[i] >= 0) {
        const slope = shape[i + 24] - shape[i - 24]
        if (slope > steepest) { steepest = slope; start = i }
      }
    }
  }
  const loudest = shape.reduce((most, v) => Math.max(most, Math.abs(v)), 0)
  state.gain += (clamp(2.4 / Math.max(loudest, 0.05), 1, 16) - state.gain) * ease(dt, loudest * state.gain > 1.6 ? 0.05 : 0.8)
  const span = shape.length / 2
  const near = Math.ceil(span / points * 1.5) // Each point is an average, so hiss doesn't make the line ragged.
  const follow = ease(dt, 0.02)
  for (let i = 0; i < points; i++) {
    const along = i / (points - 1)
    const at = start + along * (span - 2)
    const from = Math.max(0, Math.floor(at) - near)
    const to = Math.min(shape.length, Math.floor(at) + near + 1)
    let heard = 0
    for (let n = from; n < to; n++) heard += shape[n] / (to - from)
    const wanted = calm ? Math.sin(along * TURN * 2 + time) * ear.level : Math.tanh(heard * state.gain)
    state.shape[i] += (wanted - state.shape[i]) * (calm ? ease(dt, 1) : follow)
  }
  state.since = (state.since ?? 0) + dt
  if (state.since > 0.045) {
    state.since = 0
    state.past.unshift(state.shape.slice())
    state.past.length = Math.min(state.past.length, SHAPES)
  }

  const middle = height / 2
  const reach = height * 0.44
  const line = (values, swell) => {
    pen.beginPath()
    let beforeX = 0
    let beforeY = middle
    pen.moveTo(0, middle)
    for (let i = 1; i < values.length; i++) {
      const along = i / (values.length - 1)
      const x = along * width
      const y = middle - values[i] * reach * swell * Math.sin(along * Math.PI) ** 0.7
      pen.quadraticCurveTo(beforeX, beforeY, (beforeX + x) / 2, (beforeY + y) / 2)
      beforeX = x
      beforeY = y
    }
    pen.lineTo(width, middle)
    pen.stroke()
  }
  const across = strength => {
    const colour = pen.createLinearGradient(0, 0, width, 0)
    colour.addColorStop(0, paint(0, 0))
    colour.addColorStop(0.12, paint(0, strength))
    colour.addColorStop(0.55, paint(0.7, strength))
    colour.addColorStop(0.88, paint(1, strength))
    colour.addColorStop(1, paint(1, 0))
    return colour
  }
  pen.lineJoin = pen.lineCap = 'round'
  const thick = clamp(height / 110, 1.8, 4)
  for (let i = state.past.length - 1; i > 0; i--) {
    if (state.past[i].length !== points) continue
    pen.strokeStyle = across(0.26 * (1 - i / SHAPES))
    pen.lineWidth = thick * 0.7
    line(state.past[i], 1 - i * 0.07)
  }
  for (const [wide, strength] of [[9, 0.07], [4.5, 0.14], [1, 1]]) {
    pen.strokeStyle = across(strength)
    pen.lineWidth = thick * wide
    line(state.shape, 1)
  }
}

/** Rays around a circle that stays clear, for a record cover to sit in. */
const RAYS = 72 // On each side. Both sides are the same, with the bass at the bottom.
function halo ({ pen, width, height, ear, paint, dt, calm, state }) {
  const small = Math.min(width, height)
  const inner = small * 0.28 // The stylesheet lays the cover in here.
  const room = Math.max(8, small / 2 - inner - 6)
  state.turn = (state.turn ?? 0) + (calm ? 0 : dt * 0.05)
  state.push = (state.push ?? 0) + (ear.bass - (state.push ?? 0)) * ease(dt, calm ? 1 : 0.07)
  const start = inner + 5 + state.push * room * 0.12

  pen.save()
  pen.translate(width / 2, height / 2)
  const glow = pen.createRadialGradient(0, 0, inner, 0, 0, inner + room)
  glow.addColorStop(0, paint(0.3, 0.1 + state.push * 0.34))
  glow.addColorStop(0.45, paint(0.1, 0.03 + state.push * 0.1))
  glow.addColorStop(1, paint(0, 0))
  pen.fillStyle = glow
  pen.beginPath()
  pen.arc(0, 0, inner + room, 0, TURN)
  pen.arc(0, 0, inner, 0, TURN, true)
  pen.fill()

  const thick = clamp(start * Math.PI / RAYS * 0.56, 1.2, 8)
  pen.lineCap = 'round'
  pen.lineWidth = thick
  const colour = pen.createRadialGradient(0, 0, start, 0, 0, start + room * 0.85)
  colour.addColorStop(0, paint(0, 0.95))
  colour.addColorStop(1, paint(1, 1))
  pen.strokeStyle = colour
  pen.beginPath()
  const rays = ear.bands.length
  for (let i = 0; i < rays; i++) {
    const level = (ear.bands[i] + ear.bands[Math.max(0, i - 1)] * 0.5 + ear.bands[Math.min(rays - 1, i + 1)] * 0.5) / 2
    const long = Math.max(0.5, level * (room * 0.84 - thick))
    for (const side of [-1, 1]) {
      const angle = Math.PI / 2 + side * (i + 0.5) / rays * Math.PI
      const x = Math.cos(angle)
      const y = Math.sin(angle)
      pen.moveTo(x * start, y * start)
      pen.lineTo(x * (start + long), y * (start + long))
    }
  }
  pen.stroke()

  // The highest points, as loose dots on a slow turn around the circle.
  pen.fillStyle = paint(1, 0.7)
  pen.beginPath()
  for (let i = 0; i < rays; i += 2) {
    if (ear.peaks[i] < 0.12) continue
    const away = start + ear.peaks[i] * room * 0.84 + thick + 3 + Math.sin(state.turn * 9 + i) * 1.5
    for (const side of [-1, 1]) {
      const angle = Math.PI / 2 + side * (i + 0.5) / rays * Math.PI
      const x = Math.cos(angle) * away
      const y = Math.sin(angle) * away
      pen.moveTo(x + thick * 0.35, y)
      pen.arc(x, y, thick * 0.35, 0, TURN)
    }
  }
  pen.fill()
  pen.restore()
}

/** Slow water: ribbons moved by the bass, the voices and the treble, with sparks over it. */
const RIBBONS = [
  { part: 'bass', waves: 0.8, speed: 0.22, y: 0.66, tall: 0.5, mix: 0, strength: 0.42 },
  { part: 'bass', waves: 1.3, speed: -0.3, y: 0.7, tall: 0.42, mix: 0.35, strength: 0.34 },
  { part: 'middle', waves: 1.8, speed: 0.42, y: 0.74, tall: 0.4, mix: 0.7, strength: 0.32 },
  { part: 'treble', waves: 2.7, speed: -0.6, y: 0.8, tall: 0.34, mix: 1, strength: 0.34 }
]
function drift ({ pen, width, height, ear, paint, dt, calm, state }) {
  state.time = (state.time ?? 0) + dt * (calm ? 0.12 : 0.5 + ear.level * 1.6)
  state.swell ??= { bass: 0, middle: 0, treble: 0 }
  for (const part in state.swell) state.swell[part] += (ear[part] - state.swell[part]) * ease(dt, calm ? 2 : 0.12)

  pen.save()
  pen.globalCompositeOperation = 'lighter'
  const steps = clamp(Math.round(width / 9), 40, 200)
  for (const { part, waves, speed, y, tall, mix, strength } of RIBBONS) {
    const time = state.time * speed
    const size = height * tall * (0.13 + state.swell[part] * 0.95)
    const base = height * (y + 0.08 - state.swell[part] * 0.2)
    const top = along => base -
      size * 0.5 * Math.sin(along * TURN * waves + time * 3) * Math.cos(along * TURN * 0.37 * waves - time * 1.9) -
      size * 0.3 * Math.sin(along * TURN * waves * 2.1 - time * 4.3 + mix * 5)
    const colour = pen.createLinearGradient(0, base - size, 0, height)
    colour.addColorStop(0, paint(mix, strength))
    colour.addColorStop(1, paint(mix, 0))
    pen.fillStyle = colour
    pen.beginPath()
    pen.moveTo(0, height)
    for (let i = 0; i <= steps; i++) pen.lineTo(i / steps * width, top(i / steps))
    pen.lineTo(width, height)
    pen.fill()
    pen.strokeStyle = paint(mix, 0.35 + state.swell[part] * 0.6)
    pen.lineWidth = 1.4
    pen.beginPath()
    for (let i = 0; i <= steps; i++) pen.lineTo(i / steps * width, top(i / steps))
    pen.stroke()
  }

  const many = clamp(Math.round(width * height / 2600), 24, 130)
  state.sparks ??= []
  while (state.sparks.length < many) state.sparks.push({ x: Math.random(), y: Math.random(), size: 0.5 + Math.random() ** 3 * 2.2, speed: 0.4 + Math.random(), phase: Math.random() * TURN })
  state.sparks.length = many
  const lift = calm ? 0.004 : 0.02 + state.swell.bass * 0.16
  for (const spark of state.sparks) {
    spark.y -= dt * lift * spark.speed
    spark.x += dt * 0.012 * Math.sin(state.time * 0.8 + spark.phase)
    if (spark.y < -0.02) { spark.y = 1; spark.x = Math.random() }
    const twinkle = 0.5 + 0.5 * Math.sin(state.time * 2.4 * spark.speed + spark.phase)
    const seen = clamp(spark.y * 5) * clamp((1 - spark.y) * 4) * (0.2 + state.swell.treble * 1.6 + state.swell.middle * 0.6) * (0.4 + twinkle * 0.6)
    if (seen < 0.02) continue
    pen.fillStyle = paint(spark.phase / TURN, clamp(seen))
    pen.beginPath()
    pen.arc(spark.x * width, spark.y * height, spark.size * (1 + state.swell.bass * 0.5), 0, TURN)
    pen.fill()
  }

  // The water has no edges: it thins out to both sides.
  pen.globalCompositeOperation = 'destination-out'
  const edges = pen.createLinearGradient(0, 0, width, 0)
  for (const [at, gone] of [[0, 1], [0.12, 0], [0.88, 0], [1, 1]]) edges.addColorStop(at, `rgb(0 0 0 / ${gone})`)
  pen.fillStyle = edges
  pen.fillRect(0, 0, width, height)
  pen.restore()
}

/** Two needles, as on an old amplifier. 0 VU is 14 dB under the loudest a file can hold. */
const MARKS = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3]
const HALF_SWING = 0.84 // How far a needle leans to each side, in radians.
const place = vu => (10 ** (clamp(vu, -60, 4) / 20) / 10 ** (3 / 20)) * 2 - 1 // -1 to 1. Even in voltage, like the real ones.
function meters ({ pen, width, height, ear, paint, dt, calm, state }) {
  state.needles ??= [{ at: 0, speed: 0, lit: 0 }, { at: 0, speed: 0, lit: 0 }]
  const gap = clamp(width * 0.03, 8, 32)
  const side = width > height * 1.3
  const w = Math.min(side ? (width - gap) / 2 : width, (side ? height : (height - gap) / 2) * 1.7, 460)
  const h = w / 1.7
  const across = side ? w * 2 + gap : w
  const down = side ? h : h * 2 + gap
  state.needles.forEach((needle, i) => {
    const vu = decibels(ear.levels[i]) + 14 + 3 // A steady tone is 3 dB under its own peak.
    const wanted = Math.max(0, (place(vu) + 1) / 2)
    if (calm) {
      needle.at += (wanted - needle.at) * ease(dt, 1.5)
    } else {
      // A real needle has weight: it needs 0.3 s to get there, and goes just past.
      for (let n = 0; n < 4; n++) {
        needle.speed += ((wanted - needle.at) * 190 - needle.speed * 22) * dt / 4
        needle.at += needle.speed * dt / 4
      }
    }
    needle.lit = Math.max(vu > 3 ? 1 : 0, needle.lit - dt * 1.4)
    pen.save()
    pen.translate((width - across) / 2 + (side ? i * (w + gap) : 0), (height - down) / 2 + (side ? 0 : i * (h + gap)))
    dial(pen, w, h, needle, i ? 'R' : 'L', paint)
    pen.restore()
  })
}

function dial (pen, w, h, needle, name, paint) {
  const unit = w / 220
  pen.beginPath()
  pen.roundRect(0.5, 0.5, w - 1, h - 1, 12 * unit)
  pen.save()
  pen.clip()
  const face = pen.createRadialGradient(w / 2, h * 1.05, 0, w / 2, h * 1.05, w * 0.75)
  face.addColorStop(0, paint(0.2, 0.3))
  face.addColorStop(1, paint(0, 0.07))
  pen.fillStyle = face
  pen.fillRect(0, 0, w, h)

  const x = w / 2
  const y = h * 1.12
  const long = h * 0.84
  const angle = part => -Math.PI / 2 + part * HALF_SWING
  const on = (part, away) => [x + Math.cos(angle(part)) * away, y + Math.sin(angle(part)) * away]
  pen.lineCap = 'butt'
  pen.lineWidth = 1.4 * unit
  pen.strokeStyle = 'rgba(255, 255, 255, 0.5)'
  pen.beginPath()
  pen.arc(x, y, long, angle(place(-20)), angle(place(0)))
  pen.stroke()
  pen.strokeStyle = paint(0, 1)
  pen.lineWidth = 4 * unit
  pen.beginPath()
  pen.arc(x, y, long + 1.3 * unit, angle(place(0)), angle(place(3)))
  pen.stroke()

  pen.textAlign = 'center'
  pen.textBaseline = 'middle'
  pen.font = `600 ${Math.max(7, 8.5 * unit)}px -apple-system, system-ui, sans-serif`
  for (const mark of MARKS) {
    const part = place(mark)
    const named = [-20, -10, -5, -3, 0, 3].includes(mark)
    pen.strokeStyle = pen.fillStyle = mark >= 0 ? paint(0.4, 1) : 'rgba(255, 255, 255, 0.72)'
    pen.lineWidth = (named ? 1.5 : 1) * unit
    pen.beginPath()
    pen.moveTo(...on(part, long))
    pen.lineTo(...on(part, long + (named ? 8 : 5) * unit))
    pen.stroke()
    if (named) pen.fillText(String(Math.abs(mark)), ...on(part, long + 15 * unit))
  }

  pen.fillStyle = 'rgba(255, 255, 255, 0.5)'
  pen.fillText(name, 14 * unit, h - 13 * unit)
  pen.fillStyle = 'rgba(255, 255, 255, 0.14)'
  pen.beginPath()
  pen.arc(w - 14 * unit, h - 13 * unit, 3.2 * unit, 0, TURN)
  pen.fill()
  if (needle.lit > 0) {
    pen.fillStyle = paint(1, needle.lit)
    pen.fill()
  }

  const part = clamp(needle.at * 2 - 1, -1.06, 1.12)
  pen.lineCap = 'round'
  pen.strokeStyle = 'rgba(0, 0, 0, 0.3)'
  pen.lineWidth = 2.4 * unit
  pen.beginPath()
  pen.moveTo(x + 2 * unit, y + 2 * unit)
  pen.lineTo(on(part, long + 5 * unit)[0] + 2 * unit, on(part, long + 5 * unit)[1] + 2 * unit)
  pen.stroke()
  pen.strokeStyle = '#ffffff'
  pen.lineWidth = 1.6 * unit
  pen.beginPath()
  pen.moveTo(x, y)
  pen.lineTo(...on(part, long + 5 * unit))
  pen.stroke()
  pen.restore()
}

const DRAW = { columns, wave, halo, drift, meters }

export class Visuals {
  constructor (canvas, analyser) {
    this.canvas = canvas
    this.pen = canvas.getContext('2d')
    this.ear = new Ear(analyser)
    this.id = null
    this.on = false
    this.state = {}
    this.colours = this.wanted = [rgb('#ff7a1a'), rgb('#ffb057')]
    this.still = matchMedia('(prefers-reduced-motion: reduce)')
    this.sized = new ResizeObserver(([{ contentRect }]) => this.resize(contentRect))
    this.sized.observe(canvas)
    this.paint = this.paint.bind(this)
  }

  /** Shows one of VISUALS, or nothing for null. */
  set (id) {
    if (id === this.id) return
    this.id = Object.hasOwn(DRAW, id ?? '') ? id : null
    this.state = {}
    if (!this.id) this.clear()
    this.wake()
  }

  /** The new colours come in slowly. One is enough. */
  setColours (colours) {
    if (!colours?.length) return
    const [first, second = first] = colours
    this.wanted = [rgb(first), rgb(second)]
    this.wake()
  }

  start () {
    this.on = true
    this.wake()
  }

  stop () {
    this.on = false
    cancelAnimationFrame(this.next)
    this.next = null
    this.clear()
  }

  resize ({ width, height }) {
    const scale = this.scale = devicePixelRatio
    this.width = width
    this.height = height
    this.canvas.width = Math.round(width * scale)
    this.canvas.height = Math.round(height * scale)
    // A canvas is empty after it changes size, so it is filled again in the same
    // picture. Otherwise it would flicker while the panel slides.
    cancelAnimationFrame(this.next)
    this.last = null
    this.idle = 0
    this.frame(performance.now())
  }

  clear () { this.pen.clearRect(0, 0, this.canvas.width, this.canvas.height) }

  /** Draws only while there is something to draw on. A hidden canvas has no size. */
  wake () {
    this.idle = 0
    if (this.next || !this.on || !this.id || !this.width || !this.height) return
    this.last = null
    this.next = requestAnimationFrame(now => this.frame(now))
  }

  frame (now) {
    this.next = null
    if (!this.on || !this.id || !this.width || !this.height) return
    // The window can move to a sharper screen without changing its size.
    if (devicePixelRatio !== this.scale) return this.resize(this)
    this.next = requestAnimationFrame(now => this.frame(now))
    const calm = this.still.matches
    // Ten pictures a second are plenty for something that hardly moves.
    if (calm && this.last && now - this.last < 95) return
    const dt = clamp((now - (this.last ?? now - 16)) / 1000, 0.001, 0.1)
    this.last = now

    const { ear, width, height, id, state, paint, pen } = this
    ear.listen(dt, id === 'halo' ? RAYS : columnSizes(width).count, calm)
    const near = ease(dt, 0.5)
    this.colours = this.colours.map((colour, i) => colour.map((part, n) => part + (this.wanted[i][n] - part) * near))
    // Once everything has come to rest, the same picture isn't drawn again and again.
    this.idle = ear.quiet ? this.idle + dt : 0
    if (this.idle > 3 && (id !== 'drift' || calm)) return

    pen.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0)
    pen.clearRect(0, 0, width, height)
    DRAW[id]({ pen, width, height, ear, paint, dt, calm, state, time: now / 4000 })
  }

  /** A colour from the first (0) to the second (1), as CSS. */
  paint (mix, strength) {
    const [first, second] = this.colours
    return `rgb(${first.map((part, i) => Math.round(part + (second[i] - part) * mix)).join(' ')} / ${strength.toFixed(3)})`
  }
}
