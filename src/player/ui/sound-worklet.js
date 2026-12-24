// The parts of the sound that Web Audio has no node for, run on the audio
// thread: loudness levelling, a compressor that works like VLC's, a room, and
// a limiter. Each takes any number of channels and treats them alike.

/* global AudioWorkletProcessor, registerProcessor, sampleRate */

const decibels = gain => 20 * Math.log10(gain)
const gainOf = level => 10 ** (level / 20)
/** How much of the old value is left after one sample, for a change taking `seconds`. */
const keep = seconds => Math.exp(-1 / (seconds * sampleRate))

class Part extends AudioWorkletProcessor {
  constructor ({ processorOptions }) {
    super()
    this.alive = true
    this.set(processorOptions)
    this.port.onmessage = ({ data }) => { if (data) this.set(data); else this.alive = false }
  }

  set (values) { this.values = values }

  process ([input], [output]) {
    if (input.length) this.run(input, output, input[0].length)
    // Said once it has filled up, so the page can fade it in without a gap.
    if (!this.warm && (this.blocks = (this.blocks || 0) + 1) * 128 > sampleRate * 0.01) this.port.postMessage(this.warm = true)
    return this.alive
  }
}

/** Turns quiet parts up and loud parts down, slowly enough not to be noticed. */
class Leveller extends Part {
  constructor (options) {
    super(options)
    this.power = 0
    this.gain = 1
    this.rumble = []
    this.cut = keep(1 / (2 * Math.PI * 100)) // Deep bass counts for less, as it does to the ear.
  }

  run (input, output, length) {
    let sum = 0
    input.forEach((samples, c) => {
      let low = this.rumble[c] || 0
      for (let i = 0; i < length; i++) {
        low = samples[i] + (low - samples[i]) * this.cut
        sum += (samples[i] - low) ** 2
      }
      this.rumble[c] = low
    })
    // Two channels count as one listener hears them. More add up the same way.
    const now = sum / length / Math.min(2, input.length)
    const time = length / sampleRate
    this.power += (now - this.power) * (1 - Math.exp(-time / (now > this.power ? 0.4 : 2)))
    const level = 10 * Math.log10(this.power + 1e-12)
    const before = this.gain
    // Silence and room noise keep the gain they had, so hiss is never pulled up.
    if (level > -55) {
      const wanted = Math.max(-18, Math.min(12, -18 - level))
      const step = wanted - decibels(this.gain)
      this.gain *= gainOf(Math.max(-20 * time, Math.min(6 * time, step)))
    }
    input.forEach((samples, c) => {
      for (let i = 0; i < length; i++) output[c][i] = samples[i] * (before + (this.gain - before) * (i + 1) / length)
    })
  }
}

/** The same sums as VLC's compressor, which is Steve Harris's SC4. */
class Compressor extends Part {
  constructor (options) {
    super(options)
    this.power = 0
    this.peak = 0
    this.gain = 1
    this.makeup = gainOf(this.values.makeup)
  }

  run (input, output, length) {
    const { threshold, knee, ratio, attack, release, makeup, rmsPeak } = this.values
    const up = keep(attack / 1000)
    const down = keep(release / 1000)
    const average = keep(0.01)
    const slope = (ratio - 1) / ratio
    const wantedMakeup = gainOf(makeup)
    const smooth = keep(0.02)
    for (let i = 0; i < length; i++) {
      let loudest = 0
      for (const samples of input) loudest = Math.max(loudest, Math.abs(samples[i]))
      this.power = loudest * loudest + (this.power - loudest * loudest) * average
      this.peak = loudest + (this.peak - loudest) * (loudest > this.peak ? up : down)
      const level = decibels(Math.sqrt(this.power) * (1 - rmsPeak) + this.peak * rmsPeak + 1e-9)
      const over = level - threshold
      let wanted = 1
      if (over >= knee) wanted = gainOf(-over * slope)
      else if (over > -knee) wanted = gainOf(-slope * (over + knee) ** 2 / (4 * knee))
      this.gain = wanted + (this.gain - wanted) * (wanted < this.gain ? up : down)
      this.makeup = wantedMakeup + (this.makeup - wantedMakeup) * smooth
      for (let c = 0; c < input.length; c++) output[c][i] = input[c][i] * this.gain * this.makeup
    }
  }
}

/** A small room: Freeverb (Jezar at Dreampoint, public domain), as in VLC. */
const COMBS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
const ALLPASSES = [556, 441, 341, 225]
const SPREAD = 23

class Room extends Part {
  constructor (options) {
    super(options)
    const line = length => ({ at: 0, low: 0, samples: new Float32Array(Math.round(length * sampleRate / 44100)) })
    this.sides = [0, SPREAD].map(extra => ({ combs: COMBS.map(n => line(n + extra)), allpasses: ALLPASSES.map(n => line(n + extra)) }))
    this.now = { ...this.values }
    this.open = 0 // Sound is let in gently, or its sudden start would echo as a click.
  }

  run (input, output, length) {
    const smooth = keep(0.02)
    const { now, values, sides } = this
    const right = input.length > 1 ? 1 : 0
    for (let i = 0; i < length; i++) {
      this.open = 1 + (this.open - 1) * smooth
      for (const name in now) now[name] = values[name] + (now[name] - values[name]) * smooth
      const feedback = Math.min(0.98, 0.7 + now.size * 0.28)
      const damp = now.damp * 0.4
      // The tiny offset keeps the fading tail out of numbers so small that they are slow to work with.
      const heard = (input[0][i] + input[right][i]) * 0.015 * this.open + 1e-18
      let left = 0
      let other = 0
      for (let side = 0; side < 2; side++) {
        let sum = 0
        for (const comb of sides[side].combs) {
          const old = comb.samples[comb.at]
          comb.low = old + (comb.low - old) * damp
          comb.samples[comb.at] = heard + comb.low * feedback
          if (++comb.at === comb.samples.length) comb.at = 0
          sum += old
        }
        for (const allpass of sides[side].allpasses) {
          const old = allpass.samples[allpass.at]
          allpass.samples[allpass.at] = sum + old * 0.5
          if (++allpass.at === allpass.samples.length) allpass.at = 0
          sum = old - sum
        }
        if (side) other = sum; else left = sum
      }
      const near = now.wet * 3 * (now.width + 1) / 2
      const far = now.wet * 3 * (1 - now.width) / 2
      const dry = now.dry * 2
      for (let c = 2; c < input.length; c++) output[c][i] = input[c][i] * dry
      output[0][i] = input[0][i] * dry + left * near + other * far
      if (right) output[1][i] = input[1][i] * dry + other * near + left * far
    }
  }
}

/** Looks 5 ms ahead and turns down in time, so nothing ever goes over the top. */
const CEILING = 0.97

class Limiter extends Part {
  constructor (options) {
    super(options)
    this.ahead = Math.round(sampleRate * 0.005)
    this.waiting = []
    this.at = 0
    this.needs = new Float32Array(this.ahead).fill(1) // The gain each waiting sample needs.
    this.gains = new Float32Array(this.ahead).fill(1)
    this.sum = this.ahead
    this.held = 1
    this.lowest = 1
    this.release = keep(0.15)
  }

  run (input, output, length) {
    const { ahead, needs, gains } = this
    while (this.waiting.length < input.length) this.waiting.push(new Float32Array(ahead))
    for (let i = 0; i < length; i++) {
      let loudest = 0
      for (const samples of input) loudest = Math.max(loudest, Math.abs(samples[i]))
      const need = loudest > CEILING ? CEILING / loudest : 1
      // The sample about to leave still counts, so its own need is never missed.
      this.held = Math.min(this.lowest, need, 1 + (this.held - 1) * this.release)
      const leaving = needs[this.at]
      needs[this.at] = need
      if (need <= this.lowest) this.lowest = need
      else if (leaving === this.lowest) this.lowest = needs.reduce((a, b) => Math.min(a, b))
      if (this.held > 0.99999) this.held = 1
      // An average over the wait turns every step down into a slope that ends in time.
      this.sum += this.held - gains[this.at]
      gains[this.at] = this.held
      const gain = Math.min(1, this.sum / ahead)
      for (let c = 0; c < input.length; c++) {
        const line = this.waiting[c]
        output[c][i] = line[this.at] * gain
        line[this.at] = input[c][i]
      }
      if (++this.at === ahead) {
        this.at = 0
        this.sum = gains.reduce((a, b) => a + b) // Adding and taking away for hours would drift.
      }
    }
  }
}

/** Tells the page how many channels the sound has. Silence says nothing about that. */
class Counter extends AudioWorkletProcessor {
  process ([input]) {
    if (input.length && input.length !== this.last && input.some(samples => samples.some(sample => sample !== 0))) {
      this.last = input.length
      this.port.postMessage(input.length)
    }
    return true
  }
}

registerProcessor('undertow-counter', Counter)
registerProcessor('undertow-leveller', Leveller)
registerProcessor('undertow-compressor', Compressor)
registerProcessor('undertow-room', Room)
registerProcessor('undertow-limiter', Limiter)
