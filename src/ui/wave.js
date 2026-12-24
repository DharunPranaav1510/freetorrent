// The water in an empty window. Every bar is a little column of water that pulls
// on the ones beside it. `Water` is only sums, so it can be tested without a
// page. `startWave` draws it and passes on what the pointer and keys do.
//
// Heights are parts of a grey track: 0 is its bottom and 1 its top. Places are
// counted in bars from the left, and time in seconds.

import { dialogOpen } from './kit.js'

const STEP = 1 / 120 // Always the same, so every screen shows the same water.
const SPEED = 31 // Bars a ripple passes in a second.
const PULL = 7 // Draws each bar back to its own height.
const DRAG = 0.85 // Wears waves out.
const SMOOTH = 1.8 // Wears small, jagged waves out faster.
const GRAVITY = 5.2
const HIGHEST = 1.27 // Drops turn back before this, so they stay in the picture.
const MOST_DROPS = 48
const POUR = 0.95 // How long the water takes to reach the right side.

const limit = (value, low, high) => Math.min(high, Math.max(low, value))
const bell = x => Math.exp(-x * x)
const towards = (rate, time) => 1 - Math.exp(-rate * time)

export class Water {
  constructor (count, random = Math.random) {
    this.random = random
    this.time = 0
    this.spare = 0 // Time that has passed but is less than one step.
    this.pace = 1 // Speed of the slow swell. 0 stands still.
    this.poured = Infinity // Seconds since the water started to come in.
    this.drops = []
    this.x = this.goal = count / 2 // Where the pointer pushes, and where it is.
    this.push = this.pushGoal = 0 // How much the pointer parts the water, 0 to 1.
    this.quiet = 0 // Seconds in which it doesn't, so a splash has room to play out.
    this.hold = null // How far held water is moved up or down.
    this.holdAt = 0 // The height it is held at.
    this.moving = false
    this.most = 0 // How lively the water is.
    this.resize(count)
  }

  resize (count) {
    const old = this
    const keep = list => Float64Array.from({ length: count }, (_, i) => list?.[i] || 0)
    this.count = count
    this.height = keep(old.height) // Above or below the swell.
    this.speed = keep(old.speed)
    this.shape = keep(old.shape) // Where the pointer wants the height to be.
    this.wet = Float64Array.from({ length: count }, (_, i) => old.wet?.[i] ?? this.level(i))
  }

  /** The water with nobody touching it: three slow waves of different lengths. */
  swell (i) {
    const t = this.time
    return 0.47 + 0.15 * Math.sin(i / 6.2 - 1.2 - t * 0.42) + 0.06 * Math.sin(i / 2.9 + 0.6 + t * 0.31) + 0.022 * Math.sin(i / 1.25 - t * 0.55)
  }

  /** How full a bar is, from 0 to 1. Near the ends it gives way instead of stopping dead. */
  level (i) {
    let full = this.swell(i) + this.height[i] + this.speed[i] * this.spare
    if (this.poured < POUR * 2) full *= this.pouring(i)
    if (full > 0.84) return 0.84 + 0.16 * Math.tanh((full - 0.84) / 0.16)
    return full < 0.14 ? 0.14 * Math.exp((full - 0.14) / 0.14) : full
  }

  /** Water comes in from the left, goes a little too high, and settles. */
  pouring (i) {
    const t = limit((this.poured - i / this.count * POUR * 0.62) / (POUR * 0.75), 0, 1) - 1
    return 1 + 2.6 * t ** 3 + 1.6 * t ** 2
  }

  pour () {
    this.poured = 0
    this.wet.fill(0)
    this.moving = true
  }

  /** Pushes the water at `x`: down in the middle and up on both sides, so none is made or lost. */
  strike (x, power, width = 2.6) {
    for (let i = 0; i < this.count; i++) {
      const d = ((i - x) / width) ** 2
      if (d < 12) this.speed[i] -= power * (1 - 2 * d) * Math.exp(-d)
    }
    this.moving = true
  }

  /** Throws a drop that turns back at the height `peak`. */
  drop (x, peak, sideways, size = 1, wait = 0) {
    if (this.drops.length >= MOST_DROPS) return
    x = limit(x, 0, this.count - 1)
    const y = this.level(Math.round(x))
    this.drops.push({ x, y, peak, up: null, sideways, size, wait })
    this.moving = true
  }

  /** A splash: a crown of drops goes both ways, then one bigger drop jumps from the middle. */
  splash (x, power = 1) {
    x = limit(x, 0, this.count - 1)
    this.strike(x, 15 * power, 3.6)
    const pairs = Math.round(1 + 2 * power)
    for (let i = 0; i < pairs; i++) {
      for (const side of [-1, 1]) {
        const out = (i + 0.3 + 0.7 * this.random()) / pairs
        this.drop(x + side * 3, 0.72 + (0.22 + 0.26 * this.random()) * power, side * out * 17 * (0.6 + 0.4 * power), 0.85 + 0.45 * this.random(), 0.02 + 0.05 * this.random())
      }
    }
    this.drop(x, 0.72 + 0.4 * power, (this.random() - 0.5) * 2, 1.6, 0.24)
    this.quiet = 0.8
  }

  /** One drop falls in from above. */
  drip (x, wait = 0) {
    if (this.drops.length >= MOST_DROPS) return
    this.drops.push({ x, y: HIGHEST, up: 0, sideways: 0, size: 1.3, wait })
    this.moving = true
  }

  /** The pointer is at `x`. `here` is false once it has left. */
  point (x, here = true) {
    if (here ? this.pushGoal === 1 && this.goal === x : this.pushGoal === 0) return
    if (here && this.push < 0.02) this.x = x
    if (here) this.goal = x
    this.pushGoal = here ? 1 : 0
    this.moving = true
  }

  /** Takes hold of the water and moves it to a height. */
  grab (x, height) {
    if (this.hold === null) this.hold = this.height[Math.round(limit(this.x, 0, this.count - 1))]
    this.goal = x
    this.holdAt = limit(height, -0.1, 1.08)
    this.moving = true
  }

  /** Pushes the water down before a splash. */
  press (x, depth) {
    this.grab(x, this.swell(x) - depth)
  }

  /** Lets go. Water that was pulled far throws some drops. */
  letGo (throwing) {
    if (this.hold === null) return
    const at = limit(Math.round(this.x), 0, this.count - 1)
    const far = Math.abs(this.height[at])
    this.hold = null
    this.push = 0
    this.quiet = 0.8
    if (throwing && far > 0.12) {
      this.strike(at, 4 * this.height[at], 4)
      const count = Math.min(7, Math.round(far * 14))
      for (let i = 0; i < count; i++) {
        const side = count > 1 ? i / (count - 1) * 2 - 1 : 0
        this.drop(at + side * 2, 0.85 + (0.15 + 0.8 * this.random()) * far, side * 13 * (0.6 + 0.6 * this.random()), 0.75 + 0.55 * this.random(), 0.06 * this.random())
      }
    }
    this.moving = true
  }

  /** The energy in the ripples. The slow swell isn't counted. */
  energy () {
    let sum = 0
    for (let i = 0; i < this.count; i++) {
      const here = this.height[i] - this.shape[i]
      const next = i + 1 < this.count ? this.height[i + 1] - this.shape[i + 1] : here
      sum += this.speed[i] ** 2 + PULL * here ** 2 + (SPEED * (next - here)) ** 2
    }
    return sum / 2
  }

  /** Lets time pass, in seconds. A long gap, such as after sleep, is skipped. */
  advance (seconds) {
    seconds = limit(seconds, 0, 0.1)
    this.time += seconds * this.pace
    if (this.moving) {
      let left = this.spare + seconds
      this.spare = 0 // A step must not depend on when the screen draws.
      // The small amount forgives rounding, so 60 and 120 frames agree.
      for (; left >= STEP - 1e-9 && this.moving; left -= STEP) this.step()
      this.spare = this.moving ? Math.max(0, left) : 0
    }
    const dry = towards(2.1, seconds)
    for (let i = 0; i < this.count; i++) {
      const level = this.level(i)
      this.wet[i] = Math.max(level, this.wet[i] + (level - this.wet[i]) * dry)
    }
  }

  step () {
    const { height, speed, shape, count } = this
    this.follow()
    // Beyond each end the water is taken to be level, so waves turn back there.
    let before = height[0] - shape[0]
    let slower = speed[0]
    // The very last of the ripples would take long to go, and nobody can see it.
    const drag = DRAG + 2.5 * Math.exp(-this.most / 0.05)
    let most = 0
    for (let i = 0; i < count; i++) {
      const here = height[i] - shape[i]
      const after = i + 1 < count ? height[i + 1] - shape[i + 1] : here
      const quicker = i + 1 < count ? speed[i + 1] : speed[i]
      const was = speed[i]
      const force = SPEED ** 2 * (before + after - 2 * here) - PULL * here + SMOOTH * (slower + quicker - 2 * was)
      // Big waves wear out faster, however often someone clicks.
      speed[i] = (was + force * STEP) / (1 + drag * (1 + 14 * here * here) * STEP)
      before = here
      slower = was
      most = Math.max(most, Math.abs(here) * 3, Math.abs(speed[i]))
    }
    this.most = most
    for (let i = 0; i < count; i++) height[i] += speed[i] * STEP
    this.fall()
    if (this.poured < POUR * 2) {
      const arrived = this.poured < POUR && this.poured + STEP >= POUR
      this.poured += STEP
      if (arrived) for (let i = 0; i < count; i++) speed[i] += 1.1 * bell((count - 1 - i) / 5) // It meets the right side.
    }
    const still = this.hold === null && Math.abs(this.goal - this.x) < 0.02 && Math.abs(this.pushGoal - this.push) < 0.004
    if (still && most < 0.006 && !this.drops.length && this.poured >= POUR * 2) {
      height.set(shape)
      speed.fill(0)
      this.moving = false
    }
  }

  /** Moves the pointer's push after the pointer, a little late, and shapes the water around it. */
  follow () {
    const { shape, count } = this
    const held = this.hold !== null
    this.x += (this.goal - this.x) * towards(held ? 26 : 12, STEP)
    this.quiet = Math.max(0, this.quiet - STEP)
    const goal = this.quiet ? 0 : this.pushGoal
    this.push += (goal - this.push) * towards(goal > this.push ? 5 : 3.5, STEP)
    if (held) this.hold += (this.holdAt - this.swell(this.goal) - this.hold) * towards(24, STEP)
    // A push that keeps up with its own wave would pile it up, so a fast one is lighter.
    const push = this.push / (1 + ((this.goal - this.x) / 2) ** 2)
    for (let i = 0; i < count; i++) {
      const d = Math.abs(i - this.x)
      if (held) shape[i] = this.hold * bell(d / 4.6)
      else shape[i] = d > 20 ? 0 : push * (0.17 * bell((d - 6.5) / 3.4) - 0.17 * bell(d / 3.3))
    }
  }

  fall () {
    const last = this.count - 1
    const landed = []
    for (const drop of this.drops) {
      if (drop.wait > 0) {
        drop.wait -= STEP
        // A drop that hasn't jumped yet rides on the water.
        if (drop.up === null) drop.y = this.level(Math.round(drop.x))
        continue
      }
      drop.up ??= Math.sqrt(2 * GRAVITY * Math.max(0.03, Math.min(drop.peak, HIGHEST) - drop.y))
      drop.up -= GRAVITY * STEP
      drop.x += drop.sideways * STEP
      drop.y += drop.up * STEP
      if (drop.x < 0 || drop.x > last) {
        drop.x = limit(drop.x, 0, last)
        drop.sideways *= -0.6
      }
      if (drop.up < 0 && drop.y <= this.level(Math.round(drop.x))) landed.push(drop)
    }
    if (!landed.length) return
    this.drops = this.drops.filter(drop => !landed.includes(drop))
    for (const drop of landed) this.strike(drop.x, -drop.up * drop.size * 0.95, 1.8)
  }
}

// ---------------------------------------------------------------------------
// Drawing

const GAP = 11 // From one bar to the next, in pixels.
const BAR = 7
const TRACK = 0.76 // How much of the picture the tracks take. Drops jump above them.
const TINTS = 24
const SWELL_FRAMES = 20 // A second, while nobody is playing.
const REST_AFTER = 20 // Seconds without the pointer or a key.
const CLICK = 4 // Pixels the pointer may move in a click. More than that pulls.

/** Starts the water in a canvas. It begins and stops by itself as the canvas shows and hides. */
export function startWave (canvas) {
  const pen = canvas.getContext('2d')
  const calmer = matchMedia('(prefers-reduced-motion: reduce)')
  let water = null
  let width = 0
  let height = 0
  let left = 0 // From the side of the picture to the first bar.
  let edge = 0 // The canvas has some room around the picture, for the focus ring.
  let colours = null
  let glow = [] // With less motion, bars change colour instead of moving.
  let glowAt = null
  let flash = 0
  let hinted = false
  let frame = 0
  let timer = 0
  let before = 0
  let touched = 0 // When someone last did something.
  let down = null // The pointer, while it is pressed.
  let spot = null // Where the keys splash.

  const place = event => (event.offsetX - edge - left - BAR / 2) / GAP
  const heightAt = event => (height + edge - event.offsetY) / (height * TRACK)
  const covered = () => !width || document.hidden || dialogOpen()

  function readColours () {
    const style = getComputedStyle(canvas)
    const parts = name => {
      pen.fillStyle = style.getPropertyValue(name).trim() // The canvas turns any colour into #rrggbb.
      return [1, 3, 5].map(at => parseInt(pen.fillStyle.slice(at, at + 2), 16))
    }
    const [deep, orange, pale] = ['--orange-hover', '--orange', '--peach'].map(parts)
    const mix = (a, b, much) => `rgb(${a.map((value, i) => Math.round(value + (b[i] - value) * much)).join(' ')})`
    colours = {
      track: style.getPropertyValue('--track').trim(),
      wet: mix(orange, pale, 0.72),
      // From deep orange, through the usual orange in the middle, to a pale crest.
      tints: Array.from({ length: TINTS + 1 }, (_, i) => {
        const much = i / TINTS * 2 - 1
        return much < 0 ? mix(orange, deep, -much) : mix(orange, pale, much * 0.52)
      })
    }
  }

  function draw () {
    const track = height * TRACK
    const still = calmer.matches
    pen.clearRect(0, 0, width, height)
    const bars = (style, tall) => {
      pen.fillStyle = style
      pen.beginPath()
      for (let i = 0; i < water.count; i++) {
        const length = Math.max(BAR, tall(i) * track)
        pen.roundRect(left + i * GAP, height - length, BAR, length, BAR / 2)
      }
      pen.fill()
    }
    bars(colours.track, () => 1)
    if (!still) bars(colours.wet, i => water.wet[i])
    const byTint = new Map()
    for (let i = 0; i < water.count; i++) {
      const much = still ? glow[i] || 0 : water.height[i] * 1.9 + water.speed[i] * 0.16
      const tint = Math.round((limit(much, -1, 1) + 1) / 2 * TINTS)
      if (!byTint.has(tint)) byTint.set(tint, [])
      byTint.get(tint).push(i)
    }
    for (const [tint, list] of byTint) {
      pen.fillStyle = colours.tints[tint]
      pen.beginPath()
      for (const i of list) {
        const length = Math.max(BAR, water.level(i) * track)
        pen.roundRect(left + i * GAP, height - length, BAR, length, BAR / 2)
      }
      pen.fill()
    }
    if (still) return
    pen.fillStyle = colours.tints[TINTS / 2]
    pen.beginPath()
    for (const drop of water.drops) {
      if (drop.wait > 0 || drop.up === null) continue
      // Fast drops are longer and thinner.
      const across = drop.sideways * GAP
      const upward = drop.up * track
      const stretch = 1 + Math.min(0.55, Math.hypot(across, upward) / 900)
      const size = drop.size * BAR / 2
      const x = left + BAR / 2 + (drop.x + drop.sideways * water.spare) * GAP
      const y = height - (drop.y + drop.up * water.spare) * track
      const turn = Math.atan2(-upward, across)
      pen.moveTo(x + Math.cos(turn) * size * stretch, y + Math.sin(turn) * size * stretch)
      pen.ellipse(x, y, size * stretch, size / Math.sqrt(stretch), turn, 0, Math.PI * 2)
    }
    pen.fill()
  }

  /** With less motion: colour gathers softly where the pointer is. Says if it is still changing. */
  function fade (seconds) {
    let changing = false
    flash *= Math.exp(-2.2 * seconds)
    for (let i = 0; i < water.count; i++) {
      const goal = glowAt === null ? 0 : bell((i - glowAt) / 6) * (0.65 + 0.35 * flash)
      const now = glow[i] || 0
      glow[i] = now + (goal - now) * towards(7, seconds)
      if (Math.abs(goal - glow[i]) > 0.01) changing = true
    }
    return changing || flash > 0.02
  }

  function tick (now) {
    frame = 0
    if (covered()) return
    const seconds = before ? Math.max(0, now - before) / 1000 : 0
    before = now
    if (calmer.matches) {
      const more = fade(Math.min(seconds, 0.1))
      draw()
      if (more) frame = requestAnimationFrame(tick)
      else before = 0
      return
    }
    if (down && !down.pulling) water.press(down.x, 0.1 + 0.16 * Math.min(1, (now - down.since) / 500))
    // Left alone, the swell slows down until it stands still and nothing is drawn.
    const resting = now - touched > REST_AFTER * 1000 || !document.hasFocus()
    water.pace = limit(water.pace + (resting ? -seconds / 3 : seconds / 0.6), 0, 1)
    water.advance(seconds)
    draw()
    if (water.moving || down) frame = requestAnimationFrame(tick)
    else if (water.pace > 0 || !resting) timer = setTimeout(() => { timer = 0; frame = requestAnimationFrame(tick) }, 1000 / SWELL_FRAMES)
    else before = 0
  }

  function stop () {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    frame = timer = before = 0
  }

  /** Draws from now on, if there is anything to see. */
  function wake () {
    if (covered() || frame) return
    clearTimeout(timer)
    timer = 0
    frame = requestAnimationFrame(tick)
  }

  function touch () {
    touched = performance.now()
    wake()
  }

  function splash (x, power) {
    if (calmer.matches) {
      glowAt = x
      flash = 1
    } else {
      water.splash(x, power)
    }
    touch()
  }

  new ResizeObserver(([entry]) => {
    const appeared = !width
    width = entry.contentRect.width
    height = entry.contentRect.height
    edge = entry.contentRect.left
    if (!width) return stop()
    canvas.width = entry.devicePixelContentBoxSize[0].inlineSize
    canvas.height = entry.devicePixelContentBoxSize[0].blockSize
    pen.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
    const count = Math.floor((width + GAP - BAR) / GAP)
    left = Math.floor((width - count * GAP + GAP - BAR) / 2)
    if (!water) water = new Water(count)
    else if (water.count !== count) water.resize(count)
    readColours()
    if (appeared) {
      touched = performance.now()
      if (!calmer.matches) {
        water.pour()
        // One drop falls in by itself, to show that this is water.
        if (!hinted) water.drip(Math.round(count * 0.66), 1.7)
        hinted = true
      }
    }
    draw()
    wake()
  }).observe(canvas, { box: 'device-pixel-content-box' })

  canvas.addEventListener('pointermove', event => {
    if (!water) return
    if (down && Math.hypot(event.offsetX - down.left, event.offsetY - down.top) > CLICK) down.pulling = true
    if (calmer.matches) glowAt = place(event)
    else if (down?.pulling) water.grab(place(event), heightAt(event))
    else if (!down) water.point(place(event))
    touch()
  })
  canvas.addEventListener('pointerleave', () => {
    if (down || !water) return
    water.point(0, false)
    glowAt = null
    touch()
  })
  canvas.addEventListener('pointerdown', event => {
    if (event.button || !water) return
    canvas.setPointerCapture(event.pointerId)
    down = { x: place(event), left: event.offsetX, top: event.offsetY, since: performance.now(), pulling: false }
    spot = null
    touch()
  })
  const release = event => {
    if (!down) return
    const { x, since, pulling } = down
    down = null
    water.letGo(pulling)
    if (event.type === 'pointerup' && !pulling) splash(x, 0.75 + 0.6 * Math.min(1, (performance.now() - since) / 500))
    const inside = event.offsetX >= 0 && event.offsetX <= canvas.clientWidth && event.offsetY >= 0 && event.offsetY <= canvas.clientHeight
    if (!inside) {
      water.point(0, false)
      glowAt = null
    }
    touch()
  }
  canvas.addEventListener('pointerup', release)
  canvas.addEventListener('lostpointercapture', release)

  // Keys, and the click that a screen reader sends.
  const keySplash = (move, power) => {
    spot = limit((spot ?? water.count / 2) + move * water.count / 12, 1, water.count - 2)
    splash(spot, power)
  }
  canvas.addEventListener('keydown', event => {
    if (event.metaKey || event.ctrlKey || event.altKey || !water) return
    const act = { ' ': [0, 1], Enter: [0, 1], ArrowLeft: [-1, 0.6], ArrowRight: [1, 0.6], ArrowUp: [0, 1.35], ArrowDown: [0, 0.4] }[event.key]
    if (!act) return
    event.preventDefault()
    keySplash(...act)
  })
  canvas.addEventListener('click', event => { if (!event.detail && !event.pointerType && water) keySplash(0, 1) })
  canvas.addEventListener('blur', () => {
    spot = glowAt = null
    wake()
  })

  // Things that may have covered the water, or shown it again.
  for (const name of ['visibilitychange', 'close']) {
    document.addEventListener(name, () => {
      if (covered()) return stop()
      before = 0
      touch()
    }, true)
  }
  window.addEventListener('focus', touch)
  window.addEventListener('pointermove', () => { if (water?.pace < 1) touch() }, { passive: true })
  calmer.addEventListener('change', () => {
    if (!water) return
    water = new Water(water.count)
    glow = []
    glowAt = null
    touch()
  })
}
