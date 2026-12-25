// The player itself, without its looks: what is open, how it plays, and every
// action that a button, a key or the menu can ask for.

import { alertBox } from '/ui/kit.js'
import { clock, delay, firstTracks, percent, times, titleOf, trackName } from './format-time.js'
import { Picture, PICTURE } from './picture.js'
import { Playlist } from './playlist.js'
import { Sound } from './sound.js'
import { Source } from './source.js'
import { Subtitles } from './subtitles.js'
import { Tint } from './tint.js'
import { Visuals, VISUALS } from './visuals.js'

export const ASPECTS = ['default', '16:9', '4:3', '1:1', '16:10', '2.21:1', '2.35:1', '2.39:1', '5:4']
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3, 4]
export const LOOPS = { none: 'Off', all: 'All', one: 'This one' }
const PREFS = { sound: {}, picture: {}, subtitles: {}, loop: 'none', shuffle: false, visual: 'columns', remaining: true, colours: true, glow: true, resume: true, closeAtEnd: false, output: '', soundLanguage: '', wordLanguage: '', inTime: true, presets: {} }

// How a picture is turned or cut belongs to one film, so it isn't kept for the next.
const KEPT = ['adjustOn', 'brightness', 'contrast', 'saturation', 'hue', 'gamma', 'sharpen', 'blur', 'grain', 'effect']
const FRAMING = Object.fromEntries(Object.entries(PICTURE).filter(([key]) => !KEPT.includes(key)))

const clamp = (n, low, high) => Math.min(high, Math.max(low, n))
const round = n => Math.round(n * 1000) / 1000
const after = (list, value) => list[(list.indexOf(value) + 1) % list.length]

export async function ask (command, ...args) {
  const answer = await window.undertow.call(command, ...args)
  if (!answer?.ok) throw new Error(answer?.message || 'Undertow couldn’t do that.')
  return answer.value
}

export class Deck extends EventTarget {
  constructor ({ video, stage, glow, canvas }) {
    super()
    this.video = video
    this.glowCanvas = glow
    this.prefs = { ...PREFS }
    this.list = new Playlist()
    this.source = new Source(video)
    this.sound = new Sound(video)
    this.picture = new Picture(video, stage)
    this.subtitles = new Subtitles(video, stage)
    this.tint = new Tint(video, document.documentElement, glow)
    this.visuals = new Visuals(canvas, this.sound.analyser)
    this.audio = null // Stream numbers of what is chosen.
    this.film = null
    this.words = null // null, { track } or { file }
    this.audioDelay = 0
    this.pitch = 0
    this.deinterlace = false
    this.rate = 1
    this.a = null
    this.b = null
    this.ahead = 0 // How much earlier the sound is sent, for headphones that are late.
    this.recordFrom = null
    this.recent = []
    this.fullscreen = false
    this.toFull = null // What full screen is changing to, while it does.
    this.onTop = false
    this.small = null // The size to go back to from the small window.
    this.target = null // Where a jump is going, until it gets there.
    this.waiting = false
    this.finished = false
    this.#watch()
  }

  get item () { return this.list.item }
  get playing () { return !!this.item && !this.video.paused && !this.finished }
  get duration () { return this.item ? this.source.duration || this.item.duration || 0 : 0 }
  get at () { return this.item ? clamp(this.target ?? this.source.at ?? 0, 0, this.duration || Infinity) : 0 }
  get music () { return this.item?.kind === 'audio' }
  get track () { return this.item?.videos.find(({ index }) => index === this.film) ?? null }
  get chapter () { return this.item?.chapters?.findLast(chapter => chapter.start <= this.at + 0.05) ?? null }

  emit (type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })) }
  on (types, fn) { for (const type of types.split(' ')) this.addEventListener(type, event => fn(event.detail)) }

  /** A short message over the film. `level` draws a small bar, from 0 to 1. */
  say (text, icon, level) { this.emit('say', { text, icon, level }) }
  problem (err) { return alertBox('Couldn’t do that', err.message) }

  #watch () {
    const { video, source } = this
    const state = () => this.emit('state')
    video.addEventListener('play', () => { this.finished = false; this.#repeat(); state(); this.report() })
    video.addEventListener('pause', () => { state(); this.report(); this.keepPlace() })
    video.addEventListener('timeupdate', () => { this.#repeat(); this.emit('time') })
    source.addEventListener('seeking', () => { this.waiting = true; state() })
    source.addEventListener('waiting', () => { this.waiting = true; state() })
    for (const name of ['seeked', 'playing', 'ready']) {
      source.addEventListener(name, () => {
        this.waiting = false
        if (name !== 'playing') this.target = null
        state()
        this.emit('time')
      })
    }
    source.addEventListener('change', () => this.emit('tracks'))
    source.addEventListener('ended', () => this.#ended())
    source.addEventListener('problem', ({ detail }) => {
      if (!detail.fatal) return this.say(detail.message, 'warn')
      this.waiting = false
      state()
      alertBox('Couldn’t play that', detail.message)
    })
    // Colours glide, so this comes many times a second for a while.
    this.tint.addEventListener('change', ({ detail }) => {
      this.visuals.setColours(detail.colours)
      this.emit('colours')
    })
    setInterval(() => { if (this.playing) this.keepPlace() }, 10000)
    setInterval(() => { if (this.playing) this.#sync() }, 2000)
    this.sound.addEventListener('outputs', () => this.emit('outputs'))
    addEventListener('pagehide', () => this.keepPlace())
  }

  /** Takes in what was saved last time. */
  start (prefs = {}, recent = []) {
    Object.assign(this.prefs, prefs)
    this.recent = recent ?? []
    this.list.loop = this.prefs.loop
    this.list.setShuffle(this.prefs.shuffle)
    this.sound.set(this.prefs.sound)
    if (this.prefs.output) this.sound.setOutput(this.prefs.output).catch(() => {})
    this.picture.set(this.prefs.picture)
    this.subtitles.set({ ...this.prefs.subtitles, delay: 0 })
    if (!VISUALS.some(({ id }) => id === this.prefs.visual)) this.prefs.visual = this.prefs.visual && VISUALS[0].id
    this.emit('settings')
  }

  setPref (name, value) {
    this.prefs[name] = value
    if (name === 'colours' || name === 'glow') this.#colour()
    if (name === 'visual') this.#visual()
    if (name === 'inTime') this.#sync()
    this.save()
  }

  save () {
    this.emit('settings')
    clearTimeout(this.saving)
    this.saving = setTimeout(() => {
      const picture = Object.fromEntries(KEPT.map(key => [key, this.picture.settings[key]]))
      ask('savePrefs', { ...this.prefs, picture, sound: this.sound.settings, subtitles: this.subtitles.settings }).catch(() => {})
    }, 400)
  }

  setSound (part) { this.sound.set(part); this.save() }
  setPicture (part) { this.picture.set(part); this.save() }
  setSubtitles (part) {
    this.subtitles.set(part)?.catch(err => this.say(err.message, 'warn'))
    if ('delay' in part) this.#burn()
    this.save()
  }

  // Opening ---------------------------------------------------------------

  async replace (items, { start = 0, play = true } = {}) {
    this.keepPlace()
    this.#endRecording()
    this.list.replace(items)
    if (this.list.shuffle) this.list.mix(items[start]?.id)
    this.emit('list')
    if (items.length) await this.open(items[start].id, { play })
    ask('recent').then(recent => { this.recent = recent; this.emit('recent') }, () => {})
  }

  add (items) {
    const first = !this.item
    this.list.add(items)
    this.emit('list')
    if (first && items.length) return this.open(items[0].id)
    this.say(items.length === 1 ? `Added ${titleOf(items[0])}` : `Added ${items.length.toLocaleString('en-US')} files`, 'plus')
  }

  async open (id, { at, play = true } = {}) {
    if (this.item && this.item.id !== id) this.keepPlace()
    this.#endRecording()
    this.list.current = id
    const { item } = this
    const resume = this.prefs.resume && at === undefined && item.resume > 0 ? item.resume : 0
    Object.assign(this, { a: null, b: null, recordFrom: null, target: null, audioDelay: 0, waiting: true, finished: false })
    const first = firstTracks(item, { sound: this.prefs.soundLanguage, words: this.prefs.wordLanguage })
    this.audio = first.audio
    this.film = item.videos[0]?.index ?? null
    this.words = first.words
    this.picture.set(FRAMING)
    this.subtitles.set({ delay: 0 })
    this.#sync()
    this.emit('item')
    this.emit('state')
    this.sound.resume()
    const loading = this.source.load(item, { at: at ?? resume, audio: this.audio, video: this.film ?? undefined })
    this.setSpeed(this.rate, true)
    this.picture.layout()
    this.#loadWords()
    this.#colour()
    this.#visual()
    try {
      // Without a true there was a problem, which has been told, or another file came.
      if (!await loading || this.item !== item) return
      this.setSpeed(this.rate, true)
      if (play) await this.play()
      this.picture.layout()
      if (resume) this.emit('resumed', resume)
    } catch (err) {
      if (this.item === item && err.name !== 'AbortError') alertBox('Couldn’t play that', err.message)
    }
    this.waiting = false
    this.emit('state')
    this.report()
  }

  #colour () {
    this.tint.set({ tint: this.prefs.colours, glow: this.prefs.glow })
    if (!this.item) this.tint.stop()
    else if (!this.music) this.tint.useVideo()
    else this.tint.useImage(this.item.cover ? `/media/${this.item.id}/cover` : null)
  }

  #visual () {
    const id = this.music ? this.prefs.visual : null
    this.visuals.set(id)
    if (id) this.visuals.start()
    else this.visuals.stop()
  }

  #ended () {
    if (this.b !== null) {
      this.go(this.a)
      return this.play()
    }
    this.finished = true
    this.target = null
    this.keepPlace()
    this.#endRecording()
    const next = this.list.after()
    if (next === this.item?.id) {
      this.go(0)
      return this.play()
    }
    if (next) return this.open(next, { at: undefined })
    this.emit('state')
    this.report()
    if (this.prefs.closeAtEnd) ask('close').catch(() => {})
  }

  remove (id) {
    const wasPlaying = this.playing
    const next = this.list.remove(id)
    this.emit('list')
    if (next) this.open(next, { play: wasPlaying })
    else if (!this.item) this.#close()
  }

  clear () {
    this.keepPlace()
    this.#endRecording()
    this.list.replace([])
    this.emit('list')
    this.#close()
  }

  #close () {
    this.source.unload()
    this.tint.stop()
    this.visuals.stop()
    Object.assign(this, { target: null, waiting: false, finished: false })
    this.subtitles.load(null, null)?.catch(() => {})
    this.emit('item')
    this.emit('state')
    this.report()
  }

  /** Tells the app what is on, for the menu bar, and to keep the Mac awake. */
  report () {
    const { item } = this
    this.emit('report')
    ask('playing', item ? { id: item.id, title: titleOf(item), artist: item.tags?.artist ?? '', playing: this.playing, at: this.at, duration: this.duration } : { title: '', artist: '', playing: false, at: 0, duration: 0 }).catch(() => {})
  }

  keepPlace () {
    if (this.item && this.duration) ask('savePosition', this.item.id, this.finished ? this.duration : this.at, this.duration).catch(() => {})
  }

  // Time ------------------------------------------------------------------

  go (seconds) {
    if (!this.item) return
    const to = clamp(seconds, 0, Math.max(0, this.duration - 0.1))
    this.finished = false
    this.target = to
    this.source.seek(to)
    this.emit('time')
  }

  /** Starting can be called off by another file or a pause, which is no problem. */
  play () { return this.video.play().catch(err => { if (err.name !== 'AbortError') throw err }) }

  jump (seconds) {
    if (!this.item) return
    this.go(this.at + seconds)
    this.say(`${clock(this.at, this.duration)} of ${clock(this.duration)}`, seconds < 0 ? 'back' : 'forward', this.at / this.duration)
  }

  /** 'timeupdate' only comes four times a second, so the last stretch is timed. */
  #repeat () {
    clearTimeout(this.repeating)
    if (this.b === null || this.target !== null) return
    const left = (this.b - this.at) / this.rate
    if (left < 0.005) this.go(this.a)
    else if (left < 0.6 && this.playing) this.repeating = setTimeout(() => this.#repeat(), left * 1000)
  }

  async frame (step) {
    if (!this.item || this.music) return
    await this.source.step(step, this.track?.fps)
    this.emit('time')
    this.say(step > 0 ? 'One frame on' : 'One frame back', step > 0 ? 'frame' : 'frameBack')
  }

  setSpeed (rate, quiet = false) {
    this.rate = Math.round(clamp(rate, 0.25, 4) * 100) / 100
    this.video.defaultPlaybackRate = this.rate
    this.video.playbackRate = this.rate
    this.video.preservesPitch = true
    this.emit('settings')
    if (!quiet) this.say(`Speed ${times(this.rate)}`, 'speed')
  }

  toChapter (step) {
    const chapters = this.item?.chapters ?? []
    if (!chapters.length) return this.say('No chapters in this file', 'list')
    const now = chapters.indexOf(this.chapter)
    // Going back from well inside a chapter goes to its start first, like a CD player.
    const to = step < 0 && this.at - chapters[now]?.start > 3 ? now : clamp(now + step, 0, chapters.length - 1)
    this.go(chapters[to].start)
    this.say(chapters[to].title || `Chapter ${to + 1}`, 'list')
  }

  addBookmark () {
    if (!this.item) return
    const at = round(this.at)
    this.setBookmarks([...this.item.bookmarks ?? [], { at, name: '' }].sort((a, b) => a.at - b.at))
    this.say(`Bookmark at ${clock(at, this.duration)}`, 'bookmark')
  }

  setBookmarks (list) {
    this.item.bookmarks = list
    this.emit('marks')
    ask('saveBookmarks', this.item.id, list).catch(err => this.problem(err))
  }

  /** Set A, then B, then clear. With `mark` it sets that one. */
  loopPart (mark) {
    if (!this.item) return
    if (mark === 'clear' || (!mark && this.b !== null)) {
      this.a = this.b = null
      this.say('Repeating stopped', 'loop')
    } else if (mark === 'a' || (!mark && this.a === null)) {
      this.a = this.at
      if (this.b !== null && this.b <= this.a) this.b = null
      this.say(`Repeat from ${clock(this.a, this.duration)}. Now choose the end`, 'loop')
    } else {
      const ends = [this.a ?? 0, this.at].sort((x, y) => x - y)
      if (ends[1] - ends[0] < 0.2) return this.say('The end has to be later than the start', 'loop')
      ;[this.a, this.b] = ends
      this.say(`Repeating ${clock(this.a, this.duration)} to ${clock(this.b, this.duration)}`, 'loop')
    }
    this.#repeat()
    this.emit('marks')
  }

  // Tracks ----------------------------------------------------------------

  setAudio (index) {
    this.audio = index
    this.source.setAudio(index)
    this.emit('tracks')
    this.say(index === null ? 'Sound track off' : trackName(this.item.audios.find(track => track.index === index), this.item.audios.findIndex(track => track.index === index)), 'sound')
  }

  setFilm (index) {
    this.film = index
    this.source.setVideo(index)
    this.emit('tracks')
  }

  /** Every subtitle there is to choose: { name, choice } */
  get wordChoices () {
    if (!this.item) return []
    return [
      ...this.item.subs.map((sub, i) => ({ name: trackName(sub, i), choice: { track: sub.index } })),
      ...(this.item.subFiles ?? []).map(file => ({ name: file.name, choice: { file: file.n } }))
    ]
  }

  isChosen (choice) { return choice?.track === this.words?.track && choice?.file === this.words?.file }

  setWords (choice) {
    this.words = choice
    this.#loadWords()
    this.emit('tracks')
    this.say(choice ? this.wordChoices.find(option => this.isChosen(option.choice))?.name ?? 'Subtitles on' : 'Subtitles off', 'subtitles')
  }

  /** Kept by name, because ids are new each time the app starts. */
  async setOutput (id) {
    try {
      await this.sound.setOutput(id)
      this.setPref('output', this.sound.wanted.id ? this.sound.wanted.name : '')
    } catch (err) {
      this.problem(err)
    }
  }

  /** Wireless headphones are late by up to a third of a second, which nothing
   *  else makes up for. Smaller waits aren't noticed and stay as they are, so
   *  the sound isn't started again for them. */
  #late () {
    const late = this.prefs.inTime && this.item && !this.music ? this.sound.latency * this.rate : 0
    if (Math.abs(late - this.ahead) > 0.04) this.ahead = late < 0.08 ? 0 : Math.min(1, Math.round(late * 100) / 100)
    return this.ahead
  }

  #sync () { this.source.setAudioDelay(round(this.audioDelay - this.#late())) }

  /** Some picture subtitles can only be drawn into the film by FFmpeg. */
  get burnt () { return this.item?.subs.find(sub => sub.index === this.words?.track && sub.kind === 'burn') ?? null }

  #loadWords () {
    this.#burn()
    const loading = this.subtitles.load(this.item, this.burnt ? null : this.words)
    loading?.catch(err => this.say(err.message || 'These subtitles can’t be read', 'warn'))
  }

  #burn () { this.source.setBurn(this.burnt?.index ?? null, this.subtitles.settings.delay) }

  /** Comes a little later for recordings that don't say how long they are. */
  setLength (id, duration) {
    const item = this.list.get(id)
    if (!item) return
    item.duration = duration
    if (item === this.item) this.source.setLength(duration)
    this.emit('list')
  }

  addSubFiles (id, subFiles) {
    const item = this.list.get(id)
    if (!item) return
    const fresh = subFiles.filter(file => !item.subFiles?.some(old => old.n === file.n))
    item.subFiles = subFiles
    if (item === this.item && fresh.length) this.setWords({ file: fresh.at(-1).n })
    this.emit('tracks')
  }

  setAudioDelay (seconds, quiet = false) {
    this.audioDelay = round(clamp(seconds, -10, 10))
    this.#sync()
    this.emit('settings')
    if (!quiet) this.say(`Sound delay ${delay(this.audioDelay)}`, 'sound')
  }

  setSubtitleDelay (seconds) {
    this.setSubtitles({ delay: round(clamp(seconds, -60, 60)) })
    this.say(`Subtitle delay ${delay(this.subtitles.settings.delay)}`, 'subtitles')
  }

  setPitch (steps) {
    this.pitch = steps
    this.source.setPitch(steps)
    this.emit('settings')
  }

  setDeinterlace (on) {
    this.deinterlace = on
    this.source.setDeinterlace(on)
    this.emit('settings')
  }

  setVolume (volume) {
    const level = Math.round(clamp(volume, 0, 2) * 100) / 100
    this.setSound({ volume: level, muted: false })
    this.say(`Volume ${percent(level)}`, level === 0 ? 'soundOff' : level < 0.5 ? 'soundLow' : 'sound', level / 2)
  }

  // Window ----------------------------------------------------------------

  get filmSize () {
    const film = this.track
    if (!film) return null
    const { rotate } = this.picture.settings
    const size = [film.height * (film.aspect || film.width / film.height), film.height]
    return (rotate + (film.rotation || 0)) % 180 ? size.reverse() : size
  }

  resize (scale) {
    const size = this.filmSize
    if (!size) return
    const fit = Math.min(screen.availWidth / size[0], screen.availHeight / size[1])
    const by = scale === 'fit' ? fit : Math.min(scale, fit)
    ask('setSize', Math.round(size[0] * by), Math.round(size[1] * by)).catch(err => this.problem(err))
  }

  /** The Mac takes most of a second to get there and only then says so. A second
   *  press in that time means the way back, not the same again. */
  #toggleFull () {
    clearTimeout(this.turning)
    this.toFull = !(this.toFull ?? this.fullscreen)
    this.turning = setTimeout(() => { this.toFull = null }, 1500)
    return ask('fullscreen', this.toFull)
  }

  async smallWindow () {
    const [width, height] = this.small ?? (this.small = [innerWidth, innerHeight], this.filmSize ? [480, Math.max(270, Math.round(480 * this.filmSize[1] / this.filmSize[0]))] : [480, 320])
    const leaving = width === this.small[0] && height === this.small[1] && innerWidth !== width
    if (!leaving) this.emit('panel', null)
    if (this.fullscreen) await ask('fullscreen', false)
    await ask('onTop', !leaving)
    await ask('setSize', width, height)
    if (leaving) this.small = null
  }

  async snapshot () {
    if (!this.item || this.music) return this.say('There is no picture to save', 'camera')
    const { id } = this.item
    const at = this.at
    this.emit('flash')
    const name = await ask('snapshot', id, at, await this.picture.snapshot())
    this.emit('saved', { icon: 'camera', text: `Saved ${name}`, show: 'showSnapshot' })
  }

  /** What was recorded so far is kept when the file ends or another one comes. */
  #endRecording () { if (this.recordFrom !== null) this.act('record') }

  async record () {
    if (!this.item) return
    if (this.recordFrom === null) {
      this.recordFrom = this.at
      this.emit('record')
      return this.say('Recording. Press again to stop', 'record')
    }
    const { recordFrom: from, at: to } = this
    this.recordFrom = null
    this.emit('record')
    if (to - from < 0.5) return this.say('Too short to save', 'record')
    this.say('Saving that part', 'record')
    const name = await ask('record', this.item.id, from, to, { audio: this.audio })
    this.emit('saved', { icon: 'record', text: `Saved ${name}`, show: 'showRecording' })
  }

  // Actions ---------------------------------------------------------------

  /** Does one action by its name. Names are shared by buttons, keys and the menu. */
  async act (name, value) {
    try {
      await this.#acts[name]?.(value)
    } catch (err) {
      this.problem(err)
    }
  }

  can (name) { return name in this.#acts }

  #cyclePicture (key, label, icon) {
    const value = after(ASPECTS, this.picture.settings[key])
    this.setPicture({ [key]: value })
    this.say(`${label} ${value === 'default' ? 'back to normal' : value}`, icon)
  }

  #zoom (by) {
    const zoom = Math.round(clamp(this.picture.settings.zoom + by, 0.25, 4) * 100) / 100
    this.setPicture({ zoom, ...(zoom <= 1 ? { panX: 0, panY: 0 } : {}) })
    this.say(`Zoom ${percent(zoom)}`, 'picture')
  }

  #size (by) {
    const scale = Math.round(clamp(this.subtitles.settings.scale + by, 0.4, 3) * 10) / 10
    this.setSubtitles({ scale })
    this.say(`Subtitle size ${percent(scale)}`, 'subtitles')
  }

  #acts = {
    play: () => {
      if (!this.item) return this.list.items.length ? this.open(this.list.order[0]) : ask('chooseMedia', false)
      this.sound.resume()
      if (this.finished) this.go(0)
      return this.video.paused || this.finished ? this.play() : this.video.pause()
    },
    stop: () => {
      if (!this.item) return
      this.video.pause()
      this.go(0)
      this.say('Stopped', 'stop')
    },
    next: () => {
      const id = this.list.peek(1)
      return id ? this.open(id) : this.say('That was the last one', 'next')
    },
    previous: () => {
      const id = this.list.peek(-1)
      if (this.at > 3 || !id) return this.go(0)
      return this.open(id)
    },
    back3: () => this.jump(-3),
    forward3: () => this.jump(3),
    back10: () => this.jump(-10),
    forward10: () => this.jump(10),
    back60: () => this.jump(-60),
    forward60: () => this.jump(60),
    back300: () => this.jump(-300),
    forward300: () => this.jump(300),
    frame: () => this.frame(1),
    frameBack: () => this.frame(-1),
    goto: at => at === undefined ? this.item && this.emit('ask', 'goto') : this.go(at),
    time: () => this.item && this.say(`${clock(this.at, this.duration)} of ${clock(this.duration)}`, 'clock', this.at / this.duration),
    faster: () => this.setSpeed(SPEEDS.find(rate => rate > this.rate) ?? 4),
    slower: () => this.setSpeed(SPEEDS.findLast(rate => rate < this.rate) ?? 0.25),
    fasterFine: () => this.setSpeed(this.rate + 0.05),
    slowerFine: () => this.setSpeed(this.rate - 0.05),
    normalSpeed: () => this.setSpeed(1),
    volumeUp: () => this.setVolume(this.sound.settings.volume + 0.05),
    volumeDown: () => this.setVolume(this.sound.settings.volume - 0.05),
    mute: () => {
      const muted = !this.sound.settings.muted
      this.setSound({ muted })
      this.say(muted ? 'Sound off' : 'Sound on', muted ? 'soundOff' : 'sound')
    },
    audioTrack: () => {
      const tracks = this.item?.audios ?? []
      if (tracks.length < 2) return this.say(tracks.length ? 'There is only one sound track' : 'No sound in this file', 'sound')
      this.setAudio(after(tracks.map(track => track.index), this.audio))
    },
    nextOutput: async () => {
      const outputs = await this.sound.outputs()
      const to = after(outputs, outputs.find(({ id }) => id === this.sound.output.id))
      await this.setOutput(to.id)
      this.say(outputs.length > 1 ? to.name : 'No other speakers', 'sound')
    },
    subtitleTrack: () => {
      const choices = this.wordChoices
      if (!choices.length) return this.say('No subtitles in this file', 'subtitles')
      const at = choices.findIndex(option => this.isChosen(option.choice))
      this.setWords(choices[at + 1]?.choice ?? null)
    },
    subtitleTracksOff: () => this.item && this.setWords(null),
    audioDelayUp: () => this.setAudioDelay(this.audioDelay + 0.05),
    audioDelayDown: () => this.setAudioDelay(this.audioDelay - 0.05),
    subtitleDelayUp: () => this.setSubtitleDelay(this.subtitles.settings.delay + 0.05),
    subtitleDelayDown: () => this.setSubtitleDelay(this.subtitles.settings.delay - 0.05),
    subtitleBigger: () => this.#size(0.1),
    subtitleSmaller: () => this.#size(-0.1),
    nextLine: () => this.#line(1),
    previousLine: () => this.#line(-1),
    lineNow: () => this.#lineNow(),
    addSubtitles: () => this.item ? ask('chooseSubs', this.item.id) : this.say('Open a film first', 'subtitles'),
    fullscreen: () => this.#toggleFull(),
    onTop: async () => {
      const on = !this.onTop
      await ask('onTop', on)
      this.say(on ? 'Stays on top' : 'No longer on top', 'pin')
    },
    miniWindow: () => this.smallWindow(),
    halfSize: () => this.resize(0.5),
    normalSize: () => this.resize(1),
    doubleSize: () => this.resize(2),
    fitScreen: () => this.resize('fit'),
    aspect: () => this.#cyclePicture('aspect', 'Shape', 'picture'),
    crop: () => this.#cyclePicture('crop', 'Crop', 'picture'),
    zoomIn: () => this.#zoom(0.1),
    zoomOut: () => this.#zoom(-0.1),
    rotate: () => {
      const rotate = (this.picture.settings.rotate + 90) % 360
      this.setPicture({ rotate })
      this.say(rotate ? `Turned ${rotate}°` : 'Not turned', 'turn')
    },
    deinterlace: () => {
      this.setDeinterlace(!this.deinterlace)
      this.say(`Deinterlace ${this.deinterlace ? 'on' : 'off'}`, 'picture')
    },
    snapshot: () => this.snapshot(),
    record: () => this.record(),
    loopAB: mark => this.loopPart(mark),
    loop: value => {
      this.list.loop = value ?? after(Object.keys(LOOPS), this.list.loop)
      this.setPref('loop', this.list.loop)
      this.say({ none: 'Repeat off', all: 'Repeat all', one: 'Repeat this one' }[this.list.loop], 'loop')
    },
    shuffle: () => {
      this.list.setShuffle(!this.list.shuffle)
      this.setPref('shuffle', this.list.shuffle)
      this.say(this.list.shuffle ? 'Shuffle on' : 'Shuffle off', 'shuffle')
    },
    nextChapter: () => this.toChapter(1),
    previousChapter: () => this.toChapter(-1),
    bookmark: () => this.addBookmark(),
    effectsAudio: () => this.emit('panel', 'sound'),
    effectsVideo: () => this.emit('panel', 'picture'),
    effectsSync: () => this.emit('panel', 'playback'),
    effectsSubtitles: () => this.emit('panel', 'subtitles'),
    info: () => this.emit('panel', 'info'),
    playlist: () => this.emit('panel', 'playlist'),
    visual: () => {
      const id = after([...VISUALS.map(visual => visual.id), null], this.prefs.visual)
      this.setPref('visual', id)
      this.say(id ? VISUALS.find(visual => visual.id === id).label : 'No visualiser', 'note')
    },
    open: () => ask('chooseMedia', false),
    enqueue: () => ask('chooseMedia', true),
    recent: () => this.emit('ask', 'recent'),
    show: () => this.item && ask('show', this.item.id),
    help: () => this.emit('ask', 'help'),
    quitAtEnd: () => {
      this.setPref('closeAtEnd', !this.prefs.closeAtEnd)
      this.say(this.prefs.closeAtEnd ? 'The window closes at the end' : 'The window stays open at the end', 'clock')
    }
  }

  /** Moves all subtitles so that the next line, or the one just missed, starts now. */
  #lineNow () {
    const [next, last] = [1, -1].map(step => this.subtitles.next(step, this.at)).map(at => at ?? Infinity)
    const near = Math.abs(next - this.at) < Math.abs(last - this.at) ? next : last
    if (!Number.isFinite(near)) return this.say('No subtitles to line up', 'subtitles')
    this.setSubtitleDelay(this.subtitles.settings.delay + this.at - near)
  }

  async #line (step) {
    const at = await this.subtitles.next(step, this.at)
    if (!Number.isFinite(at)) return this.say(step > 0 ? 'No later subtitles' : 'No earlier subtitles', 'subtitles')
    this.go(at)
  }
}
