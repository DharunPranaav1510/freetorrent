// The player's sound: everything between the file and the speakers.
// With every effect off, the sound passes through untouched: only gains of
// exactly 1 are in its way. Effects are built when they are switched on, faded
// in over a few milliseconds so nothing clicks, and taken away again after.

export const SOUND = {
  volume: 1, // 0 to 2. Follows VLC's curve, see loudness().
  muted: false,
  eqOn: false,
  preamp: 0,
  bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  preset: 'flat',
  compressorOn: false,
  compressor: { threshold: -11, knee: 5, ratio: 4, attack: 25, release: 100, makeup: 7, rmsPeak: 0.2 },
  spatialOn: false,
  spatial: { size: 0.85, width: 1, wet: 0.4, dry: 0.5, damp: 0.5 },
  normalise: false,
  karaoke: false,
  headphone: false,
  stereo: 'stereo',
  balance: 0 // -1 is left only, 1 is right only.
}

/** What each control can be set to, for the sliders. The same as in VLC. */
export const LIMITS = {
  volume: [0, 2],
  preamp: [-20, 20],
  bands: [-20, 20],
  balance: [-1, 1],
  compressor: { threshold: [-30, 0], knee: [1, 10], ratio: [1, 20], attack: [1.5, 400], release: [2, 800], makeup: [0, 24], rmsPeak: [0, 1] },
  spatial: { size: [0, 1.1], width: [0, 1], wet: [0, 1], dry: [0, 1], damp: [0, 1] }
}

export const BANDS = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000]

// From VLC's modules/audio_filter/equalizer_presets.h. VLC's preamp of 12 dB
// changes nothing, so 12 is taken off here to make 0 mean "as it was".
const preset = (label, preamp, ...bands) => ({ label, preamp: preamp - 12, bands })
export const PRESETS = {
  flat: preset('Flat', 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
  classical: preset('Classical', 12, 0, 0, 0, 0, 0, 0, -7.2, -7.2, -7.2, -9.6),
  club: preset('Club', 6, 0, 0, 8, 5.6, 5.6, 5.6, 3.2, 0, 0, 0),
  dance: preset('Dance', 5, 9.6, 7.2, 2.4, 0, 0, -5.6, -7.2, -7.2, 0, 0),
  fullbass: preset('Full bass', 5, -8, 9.6, 9.6, 5.6, 1.6, -4, -8, -10.4, -11.2, -11.2),
  fullbasstreble: preset('Full bass and treble', 4, 7.2, 5.6, 0, -7.2, -4.8, 1.6, 8, 11.2, 12, 12),
  fulltreble: preset('Full treble', 3, -9.6, -9.6, -9.6, -4, 2.4, 11.2, 16, 16, 16, 16.8),
  headphones: preset('Headphones', 4, 4.8, 11.2, 5.6, -3.2, -2.4, 1.6, 4.8, 9.6, 12.8, 14.4),
  largehall: preset('Large hall', 5, 10.4, 10.4, 5.6, 5.6, 0, -4.8, -4.8, -4.8, 0, 0),
  live: preset('Live', 7, -4.8, 0, 4, 5.6, 5.6, 5.6, 4, 2.4, 2.4, 2.4),
  party: preset('Party', 6, 7.2, 7.2, 0, 0, 0, 0, 0, 0, 7.2, 7.2),
  pop: preset('Pop', 6, -1.6, 4.8, 7.2, 8, 5.6, 0, -2.4, -2.4, -1.6, -1.6),
  reggae: preset('Reggae', 8, 0, 0, 0, -5.6, 0, 6.4, 6.4, 0, 0, 0),
  rock: preset('Rock', 5, 8, 4.8, -5.6, -8, -3.2, 4, 8.8, 11.2, 11.2, 11.2),
  ska: preset('Ska', 6, -2.4, -4.8, -4, 0, 4, 5.6, 8.8, 9.6, 11.2, 9.6),
  soft: preset('Soft', 5, 4.8, 1.6, 0, -2.4, 0, 4, 8, 9.6, 11.2, 12),
  softrock: preset('Soft rock', 7, 4, 4, 2.4, 0, -4, -5.6, -3.2, 0, 2.4, 8.8),
  techno: preset('Techno', 5, 8, 5.6, 0, -5.6, -4.8, 0, 8, 9.6, 9.6, 8.8)
}

const FADE = 0.03
const gainOf = level => 10 ** (level / 20)

/** VLC's volume curve: small steps when quiet, and 200% is 18 dB up. */
export const loudness = volume => Math.max(0, Math.min(2, volume)) ** 3

// Equaliser ---------------------------------------------------------------

// How narrow each band is: about as wide as the gap to its neighbours.
const WIDTHS = [1.1, 1.3, 1.6, 1.6, 1.2, 1.1, 1.4, 4, 6, 4]

/** What one peaking filter does to `frequency`, in dB. The same sums as Web Audio's. */
function peak (frequency, centre, gain, q, rate) {
  const a = 10 ** (gain / 40)
  const w = 2 * Math.PI * centre / rate
  const alpha = Math.sin(w) / 2 / q
  const s = Math.sin(Math.PI * frequency / rate) ** 2
  const b1 = -2 * Math.cos(w)
  const power = x => ((2 + b1) / 2) ** 2 - s * (4 * (1 - x * x) * (1 - s) + 2 * b1)
  return 10 * Math.log10(power(alpha * a) / power(alpha / a))
}

const inReach = rate => BANDS.map(f => f < rate * 0.45)

/** Neighbouring bands overlap, so the filters are set a little differently
    from the sliders to make the sound itself land where the sliders are. */
export function bandGains (bands, rate = 48000) {
  const reach = inReach(rate)
  const wanted = bands.map((level, i) => reach[i] ? Math.max(-20, Math.min(20, level)) : 0)
  let gains = wanted
  for (let round = 0; round < 25; round++) {
    const off = BANDS.map((f, i) => reach[i] ? wanted[i] - total(f, gains, rate) : 0)
    if (Math.max(...off.map(Math.abs)) < 0.05) break
    gains = gains.map((gain, i) => Math.max(-40, Math.min(40, gain + off[i] * 0.7)))
  }
  return gains
}

const total = (frequency, gains, rate) => gains.reduce((sum, gain, i) => gain ? sum + peak(frequency, BANDS[i], gain, WIDTHS[i], rate) : sum, 0)

/** The real curve in dB at each of `frequencies`, for drawing. */
export function curve ({ bands, preamp = 0 }, frequencies, rate = 48000) {
  const gains = bandGains(bands, rate)
  return frequencies.map(f => preamp + total(f, gains, rate))
}

// Speakers ----------------------------------------------------------------

const LAYOUTS = {
  1: ['C'], 2: ['L', 'R'], 3: ['L', 'R', 'C'], 4: ['L', 'R', 'SL', 'SR'], 5: ['L', 'R', 'C', 'SL', 'SR'],
  6: ['L', 'R', 'C', 'LFE', 'SL', 'SR'], 7: ['L', 'R', 'C', 'LFE', 'BC', 'SL', 'SR'], 8: ['L', 'R', 'C', 'LFE', 'BL', 'BR', 'SL', 'SR']
}
const HALF = Math.SQRT1_2
// Where a speaker's sound goes when that speaker isn't there, best first.
const INSTEAD = {
  C: [{ L: HALF, R: HALF }],
  LFE: [{ L: 0.5, R: 0.5 }],
  SL: [{ BL: 1 }, { L: HALF }],
  SR: [{ BR: 1 }, { R: HALF }],
  BL: [{ SL: 1 }, { L: HALF }],
  BR: [{ SR: 1 }, { R: HALF }],
  BC: [{ BL: HALF, BR: HALF }, { SL: HALF, SR: HALF }, { L: 0.5, R: 0.5 }]
}

/** How much of each channel goes to each speaker, as rows[speaker][channel]. */
export function fold (from, to) {
  const target = LAYOUTS[to]
  const rows = target.map(() => LAYOUTS[from].map(() => 0))
  LAYOUTS[from].forEach((name, channel) => {
    const share = target.includes(name) ? { [name]: 1 } : INSTEAD[name].find(way => Object.keys(way).every(n => target.includes(n)))
    for (const [speaker, gain] of Object.entries(share)) rows[target.indexOf(speaker)][channel] = gain
  })
  // Folding adds channels up. 3 dB off leaves room, and speech stays clear. The limiter catches the rest.
  const full = rows.some(row => row.reduce((a, b) => a + b) > 1.01)
  return full ? rows.map(row => row.map(gain => gain * HALF)) : rows
}

/** The speaker layout to play `channels` through on a device with `most`. */
export function speakers (channels, most) {
  if (channels <= 2) return channels
  if (channels > 6 && most >= 8) return 8
  if (most >= 6) return 6
  return 2
}

const STEREO = { mono: [[0.5, 0.5], [0.5, 0.5]], left: [[1, 0], [1, 0]], right: [[0, 1], [0, 1]], reverse: [[0, 1], [1, 0]] }

// The graph ---------------------------------------------------------------

/** Glides to a value and lands on it exactly, so a gain of 1 is really 1. */
function glide (node, name, value, instant) {
  const param = node[name]
  if (instant) { param.value = value; return }
  const now = node.context.currentTime
  const from = param.value
  param.cancelScheduledValues(now)
  param.setValueAtTime(from, now)
  param.linearRampToValueAtTime(value, now + FADE)
}

/** One place in the line that an effect can take. Empty, it is a plain wire. */
class Stage {
  constructor (context) {
    this.context = context
    this.input = context.createGain()
    this.output = context.createGain()
    this.key = null
    this.wires = new Set()
    this.live = this.wire(null)
    this.settled = true
  }

  wire (part) {
    const wire = { part, fade: this.context.createGain() }
    if (part) {
      this.input.connect(part.input)
      part.output.connect(wire.fade)
    } else {
      this.input.connect(wire.fade)
    }
    wire.fade.connect(this.output)
    this.wires.add(wire)
    return wire
  }

  /** `key` says what should be here, null for nothing. `make` builds it, and
      `then` is called once it is heard. */
  use (key, make, instant, then) {
    if (key !== this.key) {
      this.key = key
      const wire = this.live = this.wire(key && make())
      if (instant) {
        this.dropOthers()
      } else {
        wire.fade.gain.value = 0
        this.settled = !wire.part?.warm
        if (this.settled) this.change()
        // Parts on the audio thread are silent until they have started.
        else wire.part.warm.then(() => { if (this.live === wire) { this.settled = true; this.change(); then?.() } })
      }
    }
    return this.live.part
  }

  change () {
    for (const wire of this.wires) glide(wire.fade, 'gain', wire === this.live ? 1 : 0)
    clearTimeout(this.dropping)
    this.dropping = setTimeout(() => this.dropOthers(), FADE * 1000 + 100)
  }

  dropOthers () {
    for (const wire of this.wires) {
      if (wire === this.live) continue
      const { part, fade } = wire
      this.input.disconnect(part ? part.input : fade)
      part?.output.disconnect()
      part?.end?.()
      fade.disconnect()
      this.wires.delete(wire)
    }
  }
}

/** One channel is made into two first, so the right side of a mono file isn't silence. */
function evenInput (context, channels) {
  const input = context.createGain()
  if (channels === 2) {
    input.channelCount = 2
    input.channelCountMode = 'explicit'
  }
  return input
}

/** Sends every channel to every speaker by the amounts in rows[speaker][channel]. */
function matrix (context, rows) {
  const channels = rows[0].length
  const input = evenInput(context, channels)
  const split = context.createChannelSplitter(channels)
  const output = context.createChannelMerger(rows.length)
  input.connect(split)
  rows.forEach((row, speaker) => row.forEach((amount, channel) => {
    if (!amount) return
    const gain = context.createGain()
    gain.gain.value = amount
    split.connect(gain, channel)
    gain.connect(output, 0, speaker)
  }))
  return { input, output }
}

function equaliser (context) {
  const preamp = context.createGain()
  const filters = BANDS.map((frequency, i) => {
    const filter = context.createBiquadFilter()
    filter.type = 'peaking'
    filter.frequency.value = Math.min(frequency, context.sampleRate / 2)
    filter.Q.value = WIDTHS[i]
    return filter
  })
  filters.reduce((from, to) => from.connect(to), preamp)
  return {
    input: preamp,
    output: filters[9],
    set ({ bands, preamp: level }, instant) {
      glide(preamp, 'gain', gainOf(level), instant)
      bandGains(bands, context.sampleRate).forEach((gain, i) => glide(filters[i], 'gain', gain, instant))
    }
  }
}

/** Takes out what both sides share, where voices are, and keeps the bass and the air. */
function karaoke (context) {
  const sides = matrix(context, [[0.5, -0.5], [-0.5, 0.5]])
  const middle = matrix(context, [[0.5, 0.5]])
  const input = context.createGain()
  const output = context.createGain()
  input.connect(sides.input)
  input.connect(middle.input)
  sides.output.connect(output)
  for (const [type, frequency] of [['lowpass', 130], ['highpass', 10000]]) {
    let last = middle.output
    for (const q of [-5.33, 2.32]) { // In dB. The two together make a flat, steep edge.
      const filter = context.createBiquadFilter()
      filter.type = type
      filter.frequency.value = frequency
      filter.Q.value = q
      last = last.connect(filter)
    }
    last.connect(output)
  }
  return { input, output }
}

/** Lets each ear hear some of the other side's bass, as with speakers. The middle is left alone. */
function crossfeed (context) {
  const input = context.createGain()
  const output = context.createGain()
  const middle = matrix(context, [[0.5, 0.5], [0.5, 0.5]])
  const sides = matrix(context, [[0.5, -0.5], [-0.5, 0.5]])
  const shelf = context.createBiquadFilter()
  shelf.type = 'lowshelf'
  shelf.frequency.value = 700
  shelf.gain.value = -8
  input.connect(middle.input)
  input.connect(sides.input)
  sides.output.connect(shelf).connect(output)
  middle.output.connect(output)
  return { input, output }
}

/** Puts each speaker of a surround sound around the listener's head. */
const ANGLES = { L: -30, R: 30, C: 0, SL: -110, SR: 110, BL: -145, BR: 145, BC: 180 }
function surroundEars (context, channels) {
  const input = context.createChannelSplitter(channels)
  const output = context.createGain()
  LAYOUTS[channels].forEach((name, channel) => {
    const level = context.createGain()
    level.gain.value = name === 'LFE' ? 0.35 : name.length > 1 ? 0.5 : HALF
    input.connect(level, channel)
    if (name === 'LFE') { level.connect(output); return }
    const angle = ANGLES[name] * Math.PI / 180
    level.connect(new PannerNode(context, { panningModel: 'HRTF', distanceModel: 'linear', rolloffFactor: 0, positionX: Math.sin(angle), positionZ: -Math.cos(angle) })).connect(output)
  })
  return { input, output }
}

/** Turns one side down and leaves the other as it is, for any number of channels. */
function balancer (context, channels) {
  const input = evenInput(context, channels)
  const split = context.createChannelSplitter(channels)
  const output = context.createChannelMerger(channels)
  input.connect(split)
  const sides = { L: [], R: [] }
  LAYOUTS[channels].forEach((name, channel) => {
    const gain = context.createGain()
    split.connect(gain, channel).connect(output, 0, channel)
    sides[name.at(-1)]?.push(gain)
  })
  return {
    input,
    output,
    set (balance, instant) {
      for (const gain of sides.L) glide(gain, 'gain', Math.min(1, 1 - balance), instant)
      for (const gain of sides.R) glide(gain, 'gain', Math.min(1, 1 + balance), instant)
    }
  }
}

function worklet (context, name, values = {}) {
  const node = new AudioWorkletNode(context, `undertow-${name}`, { processorOptions: values })
  const warm = new Promise(resolve => { node.port.onmessage = resolve })
  return { input: node, output: node, warm, set: values => node.port.postMessage(values), end: () => node.port.postMessage(null) }
}

/** The whole line of effects. Works in any audio context, also one that isn't live. */
export class Graph {
  constructor (context) {
    this.context = context
    this.channels = 2
    this.loaded = false
    this.stages = {}
    this.input = context.createGain()
    let last = this.input
    const stage = name => {
      this.stages[name] = new Stage(context)
      last.connect(this.stages[name].input)
      last = this.stages[name].output
    }
    for (const name of ['fold', 'level', 'compressor', 'equaliser', 'karaoke', 'crossfeed', 'room', 'stereo', 'balance']) stage(name)
    // Pictures of the music keep moving when the volume is down, so the volume comes after.
    this.analyser = context.createAnalyser()
    this.analyser.fftSize = 4096
    this.analyser.smoothingTimeConstant = 0
    last.connect(this.analyser)
    this.volume = context.createGain()
    last = last.connect(this.volume)
    stage('limiter')
    this.output = last
    this.ready = context.audioWorklet.addModule(new URL('sound-worklet.js', import.meta.url)).then(() => { this.loaded = true })
  }

  /** Makes the graph match the settings. `instant` skips the fades. */
  set (settings, instant = false) {
    this.settings = settings
    const { context, stages, channels, loaded } = this
    const { eqOn, compressorOn, spatialOn, normalise, headphone, stereo, balance, muted, volume } = settings
    const surround = channels > 2
    const ears = surround && headphone
    const twoOnly = settings.karaoke || headphone || stereo !== 'stereo'
    const out = surround ? speakers(channels, twoOnly ? 2 : context.destination.maxChannelCount) : 2
    this.speakers = out

    if (ears) stages.fold.use(`ears ${channels}`, () => surroundEars(context, channels), instant)
    else stages.fold.use(surround && out !== channels ? `${channels} to ${out}` : null, () => matrix(context, fold(channels, out)), instant)

    stages.level.use(loaded && normalise ? 'on' : null, () => worklet(context, 'leveller'), instant)
    stages.compressor.use(loaded && compressorOn ? 'on' : null, () => worklet(context, 'compressor', settings.compressor), instant)?.set(settings.compressor)
    const wasOn = stages.equaliser.key
    stages.equaliser.use(eqOn ? 'on' : null, () => equaliser(context), instant)?.set(settings, instant || !wasOn)
    stages.karaoke.use(settings.karaoke ? 'on' : null, () => karaoke(context), instant)
    stages.crossfeed.use(headphone && !ears ? 'on' : null, () => crossfeed(context), instant)
    stages.room.use(loaded && spatialOn ? 'on' : null, () => worklet(context, 'room', settings.spatial), instant)?.set(settings.spatial)
    stages.stereo.use(STEREO[stereo] ? stereo : null, () => matrix(context, STEREO[stereo]), instant)
    stages.balance.use(balance ? `${out}` : null, () => balancer(context, out), instant)?.set(balance, instant)

    // Only sound that can go over the top gets the limiter, and its 5 ms wait.
    const louder = volume > 1 || eqOn || compressorOn || spatialOn || normalise || settings.karaoke || ears || (surround && out !== channels)
    stages.limiter.use(loaded && louder ? 'on' : null, () => worklet(context, 'limiter'), instant, () => this.set(this.settings))
    // Louder than the file itself has to wait until the limiter is there.
    const guarded = stages.limiter.key && stages.limiter.settled
    glide(this.volume, 'gain', muted ? 0 : loudness(guarded ? volume : Math.min(1, volume)), instant)
  }
}

// Settings ----------------------------------------------------------------

/** Settings can come from a file, so anything odd in them falls back to what was there. */
function tidy (value, [low, high], before) {
  return Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : before
}

export function merge (before, change) {
  const next = { ...before }
  for (const name of Object.keys(SOUND)) {
    const value = change[name]
    if (value === undefined || value === null) continue
    if (name === 'bands') {
      if (Array.isArray(value)) next.bands = before.bands.map((old, i) => tidy(value[i], LIMITS.bands, old))
    } else if (name === 'compressor' || name === 'spatial') {
      next[name] = Object.fromEntries(Object.entries(before[name]).map(([key, old]) => [key, tidy(value[key], LIMITS[name][key], old)]))
    } else if (typeof value === 'number') {
      if (LIMITS[name]) next[name] = tidy(value, LIMITS[name], before[name])
    } else if (typeof value === typeof before[name]) {
      next[name] = value
    }
  }
  // Choosing a preset moves the sliders, and moving a slider leaves the preset.
  const chosen = change.preset && Object.hasOwn(PRESETS, change.preset) && PRESETS[change.preset]
  if (chosen) Object.assign(next, { preamp: change.preamp ?? chosen.preamp, bands: change.bands ? next.bands : [...chosen.bands] })
  else if (change.bands) next.preset = 'own'
  if (next.preset !== 'own' && !Object.hasOwn(PRESETS, next.preset)) next.preset = before.preset
  if (next.stereo !== 'stereo' && !Object.hasOwn(STEREO, next.stereo)) next.stereo = before.stereo
  return next
}

/** "MacBook Pro Speakers (Built-in)" -> "MacBook Pro Speakers" */
export function plainName (label) {
  return label.replace(/^(Default|Communications) - /, '').replace(/\s*\((Built-in|Virtual|Bluetooth|[0-9a-f]{4}:[0-9a-f]{4})\)/gi, '').trim()
}

const DEFAULT = { id: '', name: 'System default' }
const REST = 10000 // An open sound device keeps the Mac awake, so a long pause lets it go.

/** Events: 'outputs' when the list of devices, or the one in use, changes. */
export class Sound extends EventTarget {
  constructor (video) {
    super()
    this.video = video
    // No rate is asked for: the context then runs at the device's own rate, so
    // a high-rate file reaches a high-rate device as it is, and is only ever
    // converted once for any other.
    this.context = new AudioContext({ latencyHint: 'balanced' })
    this.graph = new Graph(this.context)
    this.context.createMediaElementSource(video).connect(this.graph.input)
    this.graph.output.connect(this.context.destination)
    this.settings = merge(SOUND, {})
    this.graph.set(this.settings, true)
    this.graph.ready.then(() => { this.countChannels(); this.refresh() }, error => console.error('Some sound effects can’t run.', error))

    this.found = []
    this.wanted = DEFAULT
    this.output = DEFAULT

    video.addEventListener('play', () => this.resume())
    for (const name of ['pause', 'ended', 'emptied']) video.addEventListener(name, () => this.restSoon())
    this.context.addEventListener('statechange', () => { if (this.context.state === 'interrupted' && !video.paused) this.resume() })
    if (video.paused) this.restSoon()
  }

  get analyser () { return this.graph.analyser }

  /** Seconds from the graph to the ear. Wireless headphones can take a fifth of a second. */
  get latency () { return this.context.baseLatency + (this.context.outputLatency || 0) }

  set (change) {
    this.settings = merge(this.settings, change)
    this.refresh()
  }

  refresh () {
    this.graph.set(this.settings)
    const { destination } = this.context
    const count = Math.max(2, Math.min(destination.maxChannelCount, this.graph.speakers))
    if (destination.channelCount !== count) destination.channelCount = count
  }

  /** The file says how many channels it has only once its sound arrives here. */
  countChannels () {
    const counter = new AudioWorkletNode(this.context, 'undertow-counter', { numberOfOutputs: 0 })
    counter.port.onmessage = ({ data }) => {
      this.graph.channels = data
      this.refresh()
    }
    this.graph.input.connect(counter)
  }

  /** Where one device both plays and records, macOS asks about the microphone
      first, and until the answer the sound can't start. So this looks after five
      seconds whether it runs, and tries again. It has to be stopped before each
      try: when tries pile up, none of them works, not even after the answer. */
  async resume () {
    clearTimeout(this.resting)
    clearTimeout(this.retry)
    const { context, video } = this
    const before = context.currentTime
    this.retry = setTimeout(async () => {
      if (video.paused || context.currentTime > before) return
      await Promise.race([context.suspend().catch(() => {}), new Promise(resolve => setTimeout(resolve, 1000))])
      if (!video.paused) this.resume().catch(() => {})
    }, 5000)
    await context.resume()
  }

  restSoon () {
    clearTimeout(this.resting)
    this.resting = setTimeout(() => { if (this.video.paused || this.video.ended) this.context.suspend() }, REST)
  }

  /** Looks only once someone asks. Looking starts a program of its own for
      cameras, and playing through the Mac's own choice never needs the list. */
  async outputs () {
    if (!this.looking) {
      this.looking = this.findOutputs()
      navigator.mediaDevices.addEventListener('devicechange', () => { this.looking = this.findOutputs() })
    }
    await this.looking
    return [DEFAULT, ...this.found]
  }

  /** Plays through this device, now and whenever it is there. Also takes a
      device's name, because ids are new each time the app starts. */
  async setOutput (id) {
    const device = (await this.outputs()).find(output => output.id === id || output.name === id)
    this.wanted = device || { id: null, name: id }
    if (device) await this.playThrough(device)
  }

  async playThrough (device) {
    if (device.id !== this.output.id) {
      await this.context.setSinkId(device.id)
      this.output = device
      this.dispatchEvent(new Event('outputs'))
    }
    this.refresh()
  }

  /** Looks again after something is plugged in or out. A chosen device that goes
      away is replaced by the system's own, and used again when it comes back. */
  async findOutputs () {
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => [])
    this.found = devices
      .filter(({ kind, deviceId, label }) => kind === 'audiooutput' && label && !['', 'default', 'communications'].includes(deviceId))
      .map(({ deviceId, label }) => ({ id: deviceId, name: plainName(label) }))
    const device = this.found.find(({ id }) => id === this.wanted.id) || this.found.find(({ name }) => name === this.wanted.name) || DEFAULT
    await this.playThrough(device).catch(() => this.playThrough(DEFAULT))
    this.dispatchEvent(new Event('outputs'))
  }
}
