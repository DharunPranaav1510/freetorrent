// The real player, with drawn pictures instead of a film and made-up sound, so it
// needs no files. Like sample.js, it loads the app's own page, styles and scripts.
// The part after # picks what to show, for example player.html#film or player.html#sound,snow

import { Source } from '../../src/player/ui/source.js'

const [scene = 'film', look = 'day'] = location.hash.slice(1).split(',')
const LENGTH = 5400
const MUSIC = ['music', 'visuals'].includes(scene)

// Pictures -----------------------------------------------------------------

const wash = (top, bottom, hills, sun) => ({ top, bottom, hills, sun })
const PLACES = {
  dusk: wash('#3a2352', '#f0834a', ['#7c3548', '#4c2338', '#241322'], '#ffd9a0'),
  forest: wash('#a9c987', '#e9efc4', ['#6f9a4c', '#3f6e33', '#1c3d20'], '#fffbe0'),
  coast: wash('#2f62b8', '#b4cdf2', ['#5779b8', '#2d4a86', '#142850'], '#ffffff'),
  heather: wash('#8a4fb0', '#f3b9d3', ['#a2508f', '#6a2f70', '#301640'], '#fff0f5'),
  snow: wash('#ffffff', '#ffffff', ['#fbfbfb', '#f4f4f4', '#ededed'], '#ffffff'),
  night: wash('#000000', '#020202', ['#050505', '#030303', '#000000'], '#0c0c0c')
}
/** "day" goes from place to place, so the controls can be seen changing colour. */
const DAY = ['dusk', 'forest', 'coast', 'heather']
const CUT = 8

const picture = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 })
const pen = picture.getContext('2d')

function draw (at) {
  const { top, bottom, hills, sun } = PLACES[look] ?? PLACES[DAY[Math.floor(at / CUT) % DAY.length]]
  const sky = pen.createLinearGradient(0, 0, 0, 520)
  sky.addColorStop(0, top)
  sky.addColorStop(1, bottom)
  pen.fillStyle = sky
  pen.fillRect(0, 0, 1280, 720)
  pen.fillStyle = sun
  pen.beginPath()
  pen.arc(860 + at % CUT * 6, 250, 62, 0, 7)
  pen.fill()
  hills.forEach((colour, near) => {
    pen.fillStyle = colour
    pen.beginPath()
    pen.moveTo(0, 720)
    for (let x = 0; x <= 1280; x += 16) {
      const far = x + at * (near + 1) * 7
      pen.lineTo(x, 390 + near * 95 - Math.sin(far / (210 - near * 30)) * 46 - Math.sin(far / 83 + near) * 17)
    }
    pen.lineTo(1280, 720)
    pen.fill()
  })
  if (look !== 'busy') return
  // Many small bright pieces: the hardest thing to read words on.
  for (let i = 0; i < 920; i++) {
    pen.fillStyle = `hsl(${(i * 47) % 150 + (i % 2 ? 0 : 205)} 90% ${30 + i % 5 * 14}%)`
    pen.fillRect(i % 40 * 32, Math.floor(i / 40) * 32, 30, 30)
  }
}

// A film without a file ------------------------------------------------------

let at = 1504 // Where it is, in seconds.
const video = () => document.getElementById('video')

Object.defineProperties(Source.prototype, {
  at: { get: () => at },
  duration: { get: () => MUSIC ? 247 : LENGTH },
  buffered: { get: () => [[0, MUSIC ? 247 : 2900]] }
})
Object.assign(Source.prototype, {
  async load (item, { at: from }) {
    if (from) at = from
    draw(at)
    const el = video()
    el.muted = true // A browser only starts silent things by itself.
    el.srcObject = picture.captureStream(30)
    return true
  },
  unload () { video().srcObject = null },
  seek (to) {
    at = to
    draw(at)
    this.dispatchEvent(new CustomEvent('seeking'))
    setTimeout(() => this.dispatchEvent(new CustomEvent('seeked')), 60)
  },
  async step (way) { this.seek(at + way / 25) },
  setAudio () {}, setVideo () {}, setAudioDelay () {}, setPitch () {}, setDeinterlace () {}, setBurn () {},
  stats: () => ({ videoCodec: 'h264', copied: true, encoder: null, dropped: 0, decoded: 41230, bufferedAhead: 40, bytes: 1.4e9 })
})

// Something for the visualisers to show: chords that swell and fade.
const beat = () => Math.exp(-(performance.now() / 1000 % 0.6) * 4)
Object.defineProperty(BaseAudioContext.prototype, 'state', { get: () => 'running' })
AnalyserNode.prototype.getFloatFrequencyData = function (list) {
  const now = performance.now() / 1000
  for (let i = 0; i < list.length; i++) {
    const pitch = Math.log2(i + 1)
    list[i] = -34 - pitch * 5.2 + 13 * Math.sin(pitch * 3.1 + now * 1.3) + 7 * Math.sin(pitch * 7.7 - now * 2.1) + (pitch < 4 ? beat() * 14 : 0)
  }
}
AnalyserNode.prototype.getFloatTimeDomainData = function (list) {
  const now = performance.now() / 1000
  for (let i = 0; i < list.length; i++) list[i] = (0.18 + beat() * 0.3) * (Math.sin(i / 38 + now * 9) + 0.4 * Math.sin(i / 11 - now * 5))
}

// Subtitles, one line every four seconds.
const LINES = ['We should be there before dark.', 'You said that yesterday.', 'And the light was better yesterday.', 'Then let’s not miss it today.']
const stamp = seconds => `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}.00`
const WORDS = `[Script Info]
ScriptType: v4.00+
PlayResX: 384
PlayResY: 288

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,16,&Hffffff,&Hffffff,&H0,&H0,0,0,0,0,100,100,0,0,1,1,0,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${Array.from({ length: LENGTH / 4 }, (_, i) => `Dialogue: 0,${stamp(i * 4)},${stamp(i * 4 + 4)},Default,,0,0,0,,${LINES[i % LINES.length]}`).join('\n')}
`
const { fetch } = window
window.fetch = async (address, options) => {
  const wanted = new URL(address, location.href)
  if (!wanted.pathname.startsWith('/media/')) return fetch.call(window, address, options)
  if (wanted.pathname.includes('/subs/')) return new Response(WORDS)
  if (!wanted.pathname.endsWith('/thumb')) return new Response(null, { status: 404 })
  draw(Number(wanted.searchParams.get('at')))
  const small = Object.assign(document.createElement('canvas'), { width: 352, height: 198 })
  small.getContext('2d').drawImage(picture, 0, 0, 352, 198)
  draw(at)
  return new Response(await new Promise(resolve => small.toBlob(resolve)))
}

// What is in the playlist ----------------------------------------------------

const film = (id, name, more = {}) => ({
  id, name, kind: 'video', size: 2.1e9, duration: LENGTH, cover: false, resume: 0, bookmarks: [], tags: {}, fonts: false, subFiles: [],
  videos: [{ index: 0, codec: 'h264', mime: 'video/mp4', width: 1280, height: 720, fps: 25, aspect: 16 / 9, rotation: 0, hdr: false, bits: 8, bitrate: 3e6, language: '', title: '' }],
  audios: [
    { index: 1, codec: 'aac', language: 'eng', title: '', channels: 6, layout: '5.1', rate: 48000, bits: 0, bitrate: 4e5 },
    { index: 2, codec: 'aac', language: 'hin', title: '', channels: 2, layout: 'stereo', rate: 48000, bits: 0, bitrate: 1.6e5 }
  ],
  subs: [{ index: 3, kind: 'text', codec: 'subrip', language: 'eng', title: '', default: true, forced: false }],
  chapters: [], ...more
})
const song = (id, title, artist, length) => ({
  ...film(id, `${title}.flac`), kind: 'audio', size: 3.1e7, duration: length, videos: [], subs: [], tags: { title, artist, album: 'Low Water', year: '2026' },
  audios: [{ index: 0, codec: 'flac', language: '', title: '', channels: 2, layout: 'stereo', rate: 44100, bits: 16, bitrate: 9e5 }]
})
const FILMS = [
  film('one', 'The Long Way Home.mkv', {
    chapters: [[0, 'Setting off'], [1100, 'The old road'], [2300, 'Rain'], [3700, 'Over the pass'], [4700, 'Home']].map(([start, title], i, all) => ({ start, end: all[i + 1]?.[0] ?? LENGTH, title })),
    bookmarks: [{ at: 2650, name: '' }]
  }),
  film('two', 'Making The Long Way Home.mp4', { duration: 1260 }),
  film('three', 'A film with a very long name that has to be cut somewhere.2026.1080p.mkv', { resume: 900 })
]
const SONGS = [song('tide', 'Slack Tide', 'The Weirs', 247), song('ford', 'Ford', 'The Weirs', 198), song('spring', 'Spring Line', 'The Weirs', 312)]
const RECENT = [{ n: 0, name: 'The Long Way Home.mkv', resume: 1510 }, { n: 1, name: 'Slack Tide.flac', resume: 0 }]

const items = scene === 'empty' ? [] : MUSIC ? SONGS : FILMS
if (MUSIC) at = 82
const ANSWERS = {
  hello: () => ({ items, start: 0, prefs: { resume: false, wordLanguage: '' }, recent: RECENT }),
  recent: () => RECENT,
  // Nothing to choose from here, so "Open files" starts the sample.
  chooseMedia: () => { location.hash = 'film'; location.reload() }
}
window.undertow = {
  call: async (command, ...args) => ({ ok: true, value: await ANSWERS[command]?.(...args) }),
  listen: () => {},
  drop: async () => ({ ok: false, message: 'The kit only plays its own sample.' })
}

// The window -----------------------------------------------------------------

const base = new URL('../../src/player/ui/', import.meta.url)
const page = new DOMParser().parseFromString(await (await fetch(new URL('index.html', base))).text(), 'text/html')
await Promise.all([...page.querySelectorAll('link[rel="stylesheet"]')].map(link => new Promise((resolve, reject) => {
  const own = document.createElement('link')
  Object.assign(own, { rel: 'stylesheet', href: new URL(link.getAttribute('href'), base).href, onload: resolve, onerror: reject })
  document.head.append(own)
})))
document.body.append(...page.body.children)
await import(new URL('player.js', base).href)

let last = performance.now()
setInterval(() => {
  const now = performance.now()
  if (!video().paused && items.length) at = (at + (now - last) / 1000) % (MUSIC ? 247 : LENGTH)
  last = now
  if (!MUSIC && items.length) draw(at)
}, 33)

const press = label => document.querySelector(`[aria-label="${label}"]`).click()
const tab = id => {
  press('Playlist')
  document.getElementById(`tab-${id}`).click()
}
const SCENES = {
  playlist: () => press('Playlist'),
  playback: () => tab('playback'),
  sound: () => tab('sound'),
  picture: () => tab('picture'),
  subtitles: () => tab('subtitles'),
  visuals: () => tab('picture')
}
setTimeout(() => SCENES[scene]?.(), 300)
