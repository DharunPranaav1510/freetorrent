/* global MediaSource */

// Feeds the <video> element. The picture and the sound arrive as two separate
// streams from FFmpeg and go into the two halves of one MediaSource, so sound
// can be changed without touching the picture. All times are seconds from the
// start of the file.

const SHIFT = 10 // Keep the same as SHIFT in ffmpeg.js.
const AHEAD = 30 // Seconds to have ready.
const EARLY = 0.2 // Ask for this much more before the wanted moment, so it is never missing by a hair.
const PATIENCE = 400 // While dragging, let a seek work this long before giving it up for a newer one.
const TICK = 250
// Chromium holds 150 MB of picture and 12 MB of sound, and drops what was
// already played by itself. Staying below that leaves room to jump back.
const ROOM = { video: 90e6, audio: 7e6 }
const SOUND = 'audio/mp4; codecs="flac"'
const ENCODED = 'video/mp4; codecs="avc1.640033"'

/** Chromium throws away every picture before its zero, and with it all that are
 *  built on it. Trimmed films have some there, and so do films that were stamped
 *  a hair too early. So the element's own clock runs SHIFT seconds ahead, as
 *  FFmpeg's does, and nobody else notices: everyone gets and sets the film's time. */
export function shiftClock (video) {
  const its = name => Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, name)
  const [clock, length] = [its('currentTime'), its('duration')]
  Object.defineProperties(video, {
    currentTime: { get: () => clock.get.call(video) - SHIFT, set: at => clock.set.call(video, at + SHIFT) },
    duration: { get: () => length.get.call(video) - SHIFT }
  })
  const next = video.requestVideoFrameCallback
  video.requestVideoFrameCallback = fn => next.call(video, (now, frame) => fn(now, { ...frame, mediaTime: frame.mediaTime - SHIFT }))
}

/** Whether this start of an MP4 stream has reached its first pictures or sound. */
export function hasMedia (bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = 0; at + 8 <= bytes.length;) {
    if (view.getUint32(at + 4) === 0x6d6f6f66) return true // 'moof'
    const size = view.getUint32(at)
    if (size < 8) return false
    at += size
  }
  return false
}

/** The parts two lists of [from, to] have in common. */
export function overlap (a, b) {
  const both = []
  for (const [from, to] of a) {
    for (const [start, end] of b) {
      if (Math.max(from, start) < Math.min(to, end)) both.push([Math.max(from, start), Math.min(to, end)])
    }
  }
  return both
}

/** Whether playing can go on from `at`. Chromium forgives a small gap at the very start. */
export function covers (ranges, at) {
  return ranges.some(([from, to]) => (from <= at || (at < 0.5 && from - at < 0.1)) && at < to - 0.1)
}

/** One stream, going into one SourceBuffer. */
class Feed {
  #buffer
  #now
  #speed
  #run = 0 // Every start gets a number; older ones stop as soon as they notice.
  #stop = null
  #limit = 0
  #bytes = 0
  #type
  #wake = () => {}

  constructor (kind, type, source, { now, speed, onData, onDone }) {
    this.kind = kind
    this.#type = type
    this.#buffer = source.addSourceBuffer(type)
    this.#now = now
    this.#speed = speed
    this.onData = onData
    this.onDone = onDone
    this.done = false
    this.total = 0
    this.first = null // Where what it holds now begins. Null until there is something new.
    this.swapped = false
    this.gone = false // The file isn't there any more.
    this.fromStart = false
    this.encoder = null
  }

  get ranges () {
    if (this.first === null) return [] // Whatever is there still is about to go.
    const { buffered } = this.#buffer
    return Array.from({ length: buffered.length }, (_, i) => [buffered.start(i) - SHIFT, buffered.end(i) - SHIFT])
  }

  /** The same, but a stream that is complete holds nothing up after its end. */
  get reach () {
    const ranges = this.ranges
    if (this.done && ranges.length) ranges.at(-1)[1] = Infinity
    return ranges
  }

  get end () { return this.ranges.at(-1)?.[1] ?? 0 }

  /** `keep` leaves the old stream playing until the new one has something. */
  async start ({ url, offset, type, fromStart, keep = false }) {
    const run = ++this.#run
    const stale = () => run !== this.#run
    this.stop(false)
    this.#stop = new AbortController()
    this.done = false
    this.#bytes = 0
    this.#limit = ROOM[this.kind]
    this.fromStart = fromStart
    if (!keep) this.first = null
    try {
      const asked = fetch(url, { signal: this.#stop.signal })
      asked.catch(() => {})
      if (!keep) await this.#clear(offset, type, stale)
      const answer = await asked
      if (stale()) return
      this.encoder = answer.headers.get('X-Encoder')
      this.gone = answer.status === 404
      if (answer.ok) {
        const reader = answer.body.getReader()
        let head = new Uint8Array(0)
        for (;;) {
          let { done, value } = await reader.read()
          if (stale()) return
          if (done) break
          this.total += value.length
          this.#bytes += value.length
          if (keep) {
            head = value = new Uint8Array(await new Blob([head, value]).arrayBuffer())
            if (stale()) return
            if (!hasMedia(head)) continue
            keep = false
            this.first = null
            await this.#clear(offset, type, stale)
            this.swapped = true
          }
          await this.#append(value, stale)
          if (stale()) return
          if (this.first === null && this.#buffer.buffered.length) this.first = this.#buffer.buffered.start(0) - SHIFT
          this.onData()
          while (!stale() && !this.#hasRoom()) await this.#rest()
          if (stale()) return
        }
      }
      if (keep) {
        this.first = null
        await this.#clear(offset, type, stale)
      }
    } catch (err) {
      // A picture that can't be decoded also ends up here, but the <video>
      // element reports that itself.
      if (stale() || err.name === 'InvalidStateError') return
    }
    if (stale()) return
    this.done = true
    this.onDone()
  }

  stop (forGood = true) {
    if (forGood) this.#run++
    this.#stop?.abort()
    this.#wake()
  }

  /** Called every tick, to see if there is room again. */
  wake () { this.#wake() }

  #rest () { return new Promise(resolve => { this.#wake = resolve }) }

  #hasRoom () {
    const ranges = this.ranges
    if (!ranges.length) return true
    const end = ranges.at(-1)[1]
    const ahead = end - this.#now()
    if (ahead < 1) return true
    // Films differ hugely in size per second, so also count in bytes.
    const seconds = this.#limit * Math.max(0.1, end - ranges.at(-1)[0]) / Math.max(1, this.#bytes)
    return ahead < Math.min(AHEAD * Math.max(1, this.#speed()), seconds)
  }

  async #idle () {
    while (this.#buffer.updating) await new Promise(resolve => this.#buffer.addEventListener('updateend', resolve, { once: true }))
  }

  /** Throws away everything, and any half-read piece, before a new stream. */
  async #clear (offset, type, stale) {
    this.#reset()
    await this.#idle()
    if (stale()) return
    this.#buffer.remove(0, Infinity) // Also reopens a MediaSource that had ended, which the next steps need.
    await this.#idle()
    if (stale()) return
    this.#reset()
    if (type !== this.#type) this.#buffer.changeType(type)
    this.#type = type
    this.#buffer.timestampOffset = offset
  }

  #reset () {
    try { this.#buffer.abort() } catch {} // Not allowed while removing or after the end; both are waited out above.
  }

  async #append (bytes, stale) {
    for (;;) {
      await this.#idle()
      if (stale()) return
      try {
        this.#buffer.appendBuffer(bytes)
        return await this.#idle()
      } catch (err) {
        if (err.name !== 'QuotaExceededError') throw err
        // Chromium has already dropped all it can, so wait until more is played.
        this.#limit *= 0.8
        await this.#rest()
      }
    }
  }
}

export class Source extends EventTarget {
  #video
  #item = null
  #media = null
  #feeds = {}
  #tracks = { video: null, audio: null } // What was chosen.
  #spans = {} // Where a track begins and ends, if that is not with the film.
  #worked = new Set() // Tracks that have given something.
  #turn = 0
  #ready = null
  #duration = 0
  #said = 0 // The duration last told.
  #exact = false // Whether that was seen, by having everything up to the end.
  #target = 0
  #placed = 0
  #moving = false
  #over = false // Nothing is open, because there was nothing more to play.
  #startedAt = 0
  #later = null
  #refreshes = {}
  #timer = null
  #delay = 0
  #pitch = 0
  #deinterlace = false
  #burn = null
  #burnDelay = 0
  #encode = false // The browser failed on the original, so re-encode this file.
  #encoding = false
  #retried = -Infinity
  #playing = false // As it was before an error, which pauses without saying so.
  #still = { at: 0, ticks: 0 } // How long it has been standing still for no reason.
  #frame = 0
  #step = null

  constructor (video) {
    super()
    this.#video = video
    shiftClock(video)
    const on = (name, fn) => video.addEventListener(name, () => { if (this.#item) fn() })
    on('canplay', () => this.#arrived())
    on('seeked', () => this.#arrived())
    on('seeking', () => {
      // Someone else moved it, such as play() after the end.
      if (Math.abs(video.currentTime - this.#placed) > 0.05) this.seek(video.currentTime)
    })
    on('waiting', () => { this.#emit('waiting'); this.#watch() })
    on('playing', () => this.#emit('playing'))
    on('play', () => { this.#playing = true })
    on('pause', () => { this.#playing = false })
    on('ended', () => this.#emit('ended'))
    on('error', () => this.#broken())
    const shown = (now, { mediaTime }) => {
      this.#frame = mediaTime
      this.#step?.shown(mediaTime)
      video.requestVideoFrameCallback(shown)
    }
    video.requestVideoFrameCallback(shown)
  }

  /** Resolves with true when it can play, or false if it can't or something else was opened. */
  load (item, { at = 0, audio, video } = {}) {
    this.#forget()
    this.#item = item
    this.#tracks = {
      video: item.kind === 'audio' ? null : pick(item.videos, video),
      audio: pick(item.audios, audio)
    }
    this.#spans = {}
    this.#duration = item.duration || 0
    this.#said = this.#duration
    this.#exact = false
    this.#encode = false
    this.#retried = -Infinity
    this.#worked.clear()
    this.#target = this.#clamp(at)
    this.#timer = setInterval(() => this.#tick(), TICK)
    return new Promise(resolve => {
      this.#ready = resolve
      this.#open()
    })
  }

  unload () {
    this.#forget()
    this.#item = null
    this.#playing = false
    this.#tellEncoding(false)
    this.#video.removeAttribute('src')
    this.#video.load()
  }

  seek (to) {
    if (!this.#item || !Number.isFinite(to)) return
    this.#target = this.#clamp(to)
    if (!this.#moving) {
      this.#moving = true
      this.#emit('seeking')
    }
    this.#go()
  }

  setAudio (index) { this.#choose('audio', index) }
  setVideo (index) { this.#choose('video', index) }

  setAudioDelay (seconds) {
    if (seconds === this.#delay) return
    this.#delay = seconds
    delete this.#spans.audio
    this.#refresh('audio')
  }

  setPitch (semitones) {
    if (semitones === this.#pitch) return
    this.#pitch = semitones
    this.#refresh('audio')
  }

  setDeinterlace (on) {
    if (on === this.#deinterlace) return
    this.#deinterlace = on
    this.#refresh('video')
  }

  setBurn (index, delay = 0) {
    if (index === this.#burn && (index === null || delay === this.#burnDelay)) return
    this.#burn = index
    this.#burnDelay = delay
    this.#refresh('video')
  }

  get at () { return this.#moving || !this.#media ? this.#target : this.#video.currentTime }
  get seeking () { return this.#moving }

  /** Files can be wrong about their length, so this can change ('change' tells). */
  get duration () {
    return Math.max(this.#duration, ...Object.values(this.#feeds).map(feed => feed.end))
  }

  setLength (seconds) {
    if (this.#exact) return
    this.#duration = seconds
    this.#tellLength()
  }

  get buffered () {
    return this.#ranges.map(([from, to]) => [from, Math.min(to, this.duration)])
  }

  stats () {
    const { video, audio } = this.#feeds
    const quality = this.#video.getVideoPlaybackQuality()
    const range = this.buffered.find(([from, to]) => from <= this.at + 0.1 && this.at < to)
    return {
      videoCodec: this.#track?.codec ?? null,
      copied: Boolean(video) && !this.#encoding,
      encoder: this.#encoding ? video?.encoder ?? 'h264' : null,
      dropped: quality.droppedVideoFrames,
      decoded: quality.totalVideoFrames,
      bufferedAhead: range ? range[1] - this.at : 0,
      bytes: (video?.total ?? 0) + (audio?.total ?? 0)
    }
  }

  /** Pauses and shows exactly one picture later (+1) or earlier (-1).
   *  Resolves with the time of the picture that is shown. */
  step (direction, fps = 25) {
    if (!this.#feeds.video) return Promise.resolve(this.at)
    if (this.#step) return this.#step.promise // A held key repeats faster than pictures can be found.
    this.#video.pause()
    const gap = 1 / (fps || 25) / (this.#deinterlace ? 2 : 1) // Deinterlacing makes two pictures out of one.
    const from = this.#moving || Math.abs(this.#video.currentTime - this.#frame) > 1 ? this.at : this.#frame
    let aim = from + (direction > 0 ? 1.5 : -0.5) * gap
    const { promise, resolve } = Promise.withResolvers()
    const finish = () => {
      clearTimeout(giveUp)
      this.#step = null
      resolve(this.#frame)
    }
    // At the very end there may be no other picture to wait for.
    const giveUp = setTimeout(finish, aim >= this.duration ? 300 : 3000)
    const shown = time => {
      const moved = direction > 0 ? time > from + 0.001 : time < from - 0.001
      const edge = direction > 0 ? aim >= this.duration : aim <= 0
      if (moved || edge) return finish()
      aim += direction * gap // Some films hold a picture for longer than one frame.
      this.seek(aim)
    }
    this.#step = { promise, shown }
    this.seek(aim)
    return promise
  }

  get #track () { return this.#item?.videos.find(({ index }) => index === this.#tracks.video) }

  get #copies () {
    const mime = this.#track?.mime
    return Boolean(mime) && !this.#encode && !this.#deinterlace && this.#burn === null && MediaSource.isTypeSupported(mime)
  }

  get #ranges () {
    const lists = Object.values(this.#feeds).map(feed => feed.reach)
    return lists.length ? lists.reduce(overlap) : []
  }

  #clamp (to) { return Math.max(0, this.#duration ? Math.min(to, this.#duration) : to) }

  #emit (name, detail) { this.dispatchEvent(new CustomEvent(name, { detail })) }

  #tellEncoding (on) {
    if (on === this.#encoding) return
    this.#encoding = on
    this.#emit('encoding', on)
  }

  /** Stops everything that belongs to the current file. */
  #forget () {
    this.#turn++
    this.#close()
    clearInterval(this.#timer)
    for (const timer of Object.values(this.#refreshes)) clearTimeout(timer)
    this.#refreshes = {}
    this.#moving = false
    this.#ready?.(false)
    this.#ready = null
  }

  #close () {
    this.#over = false
    for (const feed of Object.values(this.#feeds)) feed.stop()
    this.#feeds = {}
    this.#media = null
    clearTimeout(this.#later)
    this.#later = null
  }

  /** The tracks that have something at this moment. A MediaSource stops when
   *  one of its halves runs dry, so a track that ends early or starts late
   *  has to be left out there. */
  #lineup (at) {
    const chosen = ['video', 'audio'].filter(kind => this.#tracks[kind] !== null)
    const here = chosen.filter(kind => {
      const { from = 0, to = Infinity } = this.#spans[kind] ?? {}
      return at >= from - 0.1 && at < to - 0.1
    })
    return here.length ? here : chosen
  }

  /** Starts over with a new MediaSource, at the wanted moment. */
  async #open (playing = !this.#video.paused) {
    const turn = ++this.#turn
    this.#close()
    const video = this.#video
    const { playbackRate } = video
    if (!this.#lineup(0).length) return this.#giveUp()
    const media = new MediaSource()
    const url = URL.createObjectURL(media)
    const opened = new Promise(resolve => media.addEventListener('sourceopen', resolve, { once: true }))
    video.src = url // This also pauses and goes back to normal speed.
    video.playbackRate = playbackRate
    this.#playing = playing
    if (playing) video.play().catch(() => {})
    await opened
    URL.revokeObjectURL(url)
    if (turn !== this.#turn) return
    media.duration = 1e6 // Nobody can go past this, and what a file says of its length can be wrong.
    this.#media = media
    for (const kind of this.#lineup(this.#target)) {
      this.#feeds[kind] = new Feed(kind, kind === 'audio' ? SOUND : this.#videoType, media, {
        now: () => this.at,
        speed: () => video.playbackRate,
        onData: () => this.#watch(),
        onDone: () => this.#watch()
      })
    }
    this.#restart()
  }

  get #videoType () { return this.#copies ? this.#track.mime : ENCODED }

  /** Where a stream comes from, starting a little before `at`. */
  #request (kind, at) {
    const delay = kind === 'audio' ? this.#delay : 0
    // The last moments of a file often have no picture, so never start there.
    const latest = this.#duration ? Math.max(0, this.#duration - 0.5) : Infinity
    // Below zero only for sound that comes later: that begins with silence.
    const from = Math.max(Math.min(at, latest) - EARLY, 0) - delay
    const ask = new URLSearchParams({ at: from.toFixed(3), track: this.#tracks[kind] })
    if (kind === 'audio') {
      if (this.#pitch) ask.set('pitch', this.#pitch)
    } else {
      ask.set('copy', this.#copies ? 1 : 0)
      if (this.#deinterlace) ask.set('deinterlace', 1)
      if (this.#burn !== null) {
        ask.set('burn', this.#burn)
        ask.set('burnDelay', this.#burnDelay)
      }
    }
    return {
      url: `/media/${this.#item.id}/${kind}?${ask}`,
      offset: delay - (this.#item.start || 0),
      type: kind === 'audio' ? SOUND : this.#videoType,
      fromStart: from <= 0
    }
  }

  /** Both streams again, from the wanted moment. */
  #restart () {
    clearTimeout(this.#later)
    this.#later = null
    this.#startedAt = performance.now()
    for (const feed of Object.values(this.#feeds)) feed.start(this.#request(feed.kind, this.#target))
    if (this.#feeds.video) this.#tellEncoding(!this.#copies)
    this.#place(this.#target)
  }

  #place (at) {
    this.#placed = at
    this.#video.currentTime = at
  }

  /** Brings the picture to the wanted moment, the quickest way there is. */
  #go () {
    if (this.#over) return this.#open()
    if (!this.#media) return // Still opening, which ends at the wanted moment by itself.
    if (this.#lineup(this.#target).join() !== Object.keys(this.#feeds).join()) return this.#open()
    clearTimeout(this.#later)
    this.#later = null
    if (covers(this.#ranges, this.#target)) return this.#place(this.#target)
    const left = this.#startedAt + PATIENCE - performance.now()
    if (this.#video.seeking && left > 0) this.#later = setTimeout(() => this.#restart(), left)
    else this.#restart()
  }

  #arrived () {
    const video = this.#video
    if (!this.#media || video.error || video.seeking || video.readyState < 2) return
    if (Math.abs(this.#target - this.#placed) > 0.001 && this.#moving) return this.#go()
    if (this.#moving) {
      this.#moving = false
      this.#emit('seeked')
    }
    if (this.#ready && video.readyState > 2) {
      this.#ready(true)
      this.#ready = null
      this.#emit('ready')
      if (this.#track?.dolbyOnly) this.#emit('problem', { message: 'This film’s colours are made for Dolby Vision only, so they look wrong here.', fatal: false })
    }
  }

  #choose (kind, index) {
    if (!this.#item || index === this.#tracks[kind]) return
    this.#tracks[kind] = index
    delete this.#spans[kind]
    this.#refresh(kind)
  }

  /** Swaps one stream for a new one, leaving the other alone. */
  #refresh (kind) {
    if (!this.#item || !this.#media) return
    clearTimeout(this.#refreshes[kind])
    // Sliders send many changes; wait for the last.
    this.#refreshes[kind] = setTimeout(() => {
      if (!this.#media) return
      this.#target = this.at
      const feed = this.#feeds[kind]
      if (this.#lineup(this.#target).join() !== Object.keys(this.#feeds).join()) return this.#open()
      if (!feed) return
      if (this.#moving) return this.#restart()
      feed.start({ ...this.#request(kind, this.#target), keep: true })
      if (kind === 'video') this.#tellEncoding(!this.#copies)
    }, 100)
  }

  #tick () {
    this.#watch()
    this.#tellLength()
    const video = this.#video
    if (!this.#media || video.error) return
    // It has all it needs and should move, but doesn't: give it a push, and
    // if that doesn't help treat it as a picture that can't be decoded.
    const at = video.currentTime
    const idle = at === this.#still.at && video.readyState < 3 && (video.seeking || !video.paused) && covers(this.#ranges, at)
    this.#still = { at, ticks: idle ? this.#still.ticks + 1 : 0 }
    if (this.#still.ticks === 12) this.#jump(at + 0.01)
    if (this.#still.ticks === 32) this.#broken()
  }

  /** Runs every tick and whenever something arrives, and gets past anything
   *  that would leave the film standing still. */
  #watch () {
    const video = this.#video
    const feeds = Object.values(this.#feeds)
    if (!feeds.length || video.error) return
    for (const feed of feeds) feed.wake()
    if (feeds.some(feed => feed.first === null && !feed.done)) return // Too early to tell anything.
    const empty = feeds.filter(feed => feed.first === null)
    if (empty.length) return this.#missing(empty)
    for (const feed of feeds) this.#learn(feed)
    if (feeds.every(feed => feed.done)) this.#finish()
    if (this.#later || video.ended) return
    const at = video.currentTime
    // One that begins now has to be let in. One that has ended only holds up the
    // others while there is more of them to come.
    const now = this.#lineup(at).length
    if (now > feeds.length || (now < feeds.length && feeds.some(feed => !feed.done))) return this.#reopen()
    const { video: picture } = this.#feeds
    if (picture?.swapped && covers(picture.ranges, at)) {
      // Otherwise the old picture stays until the next whole one comes by.
      picture.swapped = false
      this.#place(at)
    }
    if (video.seeking && Math.abs(at - this.#placed) > 0.05) return // Someone else moved it, which 'seeking' is about to tell.
    const ranges = this.#ranges
    if (covers(ranges, at) || (!video.seeking && video.readyState > (video.paused ? 1 : 2))) return
    const next = ranges.find(([from]) => from > at)
    if (next) this.#jump(next[0] + 0.001) // A hole in the file.
  }

  #learn (feed) {
    this.#worked.add(feed.kind)
    const span = this.#spans[feed.kind] ??= {}
    if (feed.fromStart && feed.first > 0.5) span.from = feed.first
    if (feed.done && this.duration - feed.end > 1) span.to = feed.end
  }

  #tellLength () {
    if (Math.abs(this.duration - this.#said) < 0.5) return
    this.#said = this.duration
    this.#emit('change')
  }

  /** Everything up to the end is here, so now the real length is known. */
  #finish () {
    if (this.#media.readyState !== 'open') return
    this.#media.endOfStream()
    this.#duration = Math.max(...Object.values(this.#feeds).map(feed => feed.end))
    this.#exact = true
    for (const span of Object.values(this.#spans)) {
      if (this.#duration - span.to < 1) delete span.to
    }
    this.#tellLength()
  }

  /** Streams that ended without giving anything. */
  #missing (empty) {
    if (empty.some(feed => feed.gone)) return this.#giveUp('This file isn’t there any more. It may have been moved or deleted, or its disk was taken out.')
    const all = empty.length === Object.keys(this.#feeds).length
    if (empty.every(({ kind }) => this.#worked.has(kind))) {
      if (all) return this.#pastEnd()
      for (const { kind } of empty) this.#spans[kind] = { ...this.#spans[kind], to: this.#target }
    } else if (this.#feeds.video?.first === null && this.#copies) {
      this.#encode = true
    } else if (all) {
      return this.#giveUp()
    } else {
      for (const { kind } of empty) this.#tracks[kind] = null
      const message = empty[0].kind === 'video' ? 'The picture in this file can’t be shown, so you only get the sound.' : 'The sound in this file can’t be played, so you only get the picture.'
      this.#emit('problem', { message, fatal: false })
    }
    this.#reopen()
  }

  /** A file that was cut off has nothing here, though it says it does. */
  #pastEnd () {
    this.#close()
    this.#over = true
    this.#video.pause()
    this.#moving = false
    this.#emit('seeked')
    this.#emit('ended')
  }

  #jump (to) {
    this.#target = to
    this.#place(to)
  }

  #reopen (playing) {
    this.#target = this.at
    this.#open(playing)
  }

  /** The browser failed on the picture or the sound. */
  #broken () {
    const once = performance.now() - this.#retried > 30_000
    // After playing well for a while it may just be a hiccup, so first try the same again.
    const well = this.#video.getVideoPlaybackQuality().totalVideoFrames > 50
    if (this.#feeds.video && this.#copies && !(once && well)) this.#encode = true
    else if (once) this.#retried = performance.now()
    else return this.#giveUp()
    this.#reopen(this.#playing)
  }

  #giveUp (message = 'This file can’t be played. It may be damaged, or of a kind Undertow doesn’t know.') {
    this.#emit('problem', { message, fatal: true })
    this.#video.pause()
    this.#forget()
    this.#item = null
  }
}

function pick (list, choice) {
  if (choice === null || !list?.length) return null
  return (list.find(({ index }) => index === choice) ?? list.find(track => track.default) ?? list[0]).index
}
