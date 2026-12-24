// The panel on the right: playlist, playback, sound, picture, subtitles and
// facts about the file. Every control reads its value from the deck, so keys,
// menu and panel always agree.

import { button, h, icon, play, setText, showDialog, unfold } from '/ui/kit.js'
import { key, range } from './controls.js'
import { ASPECTS, LOOPS, SPEEDS } from './deck.js'
import { clock, decibels, delay, language, length, percent, speakers, times, trackName } from './format-time.js'
import { PICTURE, RANGES } from './picture.js'
import { buildPlaylist } from './playlist-view.js'
import { BANDS, LIMITS, PRESETS, SOUND } from './sound.js'
import { SUBTITLE } from './subtitles.js'
import { VISUALS } from './visuals.js'

const TABS = [
  ['playlist', 'list', 'Playlist'], ['playback', 'speed', 'Playback'], ['sound', 'sound', 'Sound'],
  ['picture', 'picture', 'Picture'], ['subtitles', 'subtitles', 'Subtitles'], ['info', 'info', 'About']
]
const FONTS = ['Helvetica Neue', 'Avenir Next', 'Arial', 'Arial Rounded MT Bold', 'Verdana', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New']
const CHARSETS = {
  auto: 'Work it out', 'utf-8': 'Unicode (UTF-8)', 'windows-1252': 'Western European', 'windows-1250': 'Central European', 'windows-1251': 'Cyrillic',
  'windows-1253': 'Greek', 'windows-1254': 'Turkish', 'windows-1255': 'Hebrew', 'windows-1256': 'Arabic', 'windows-1257': 'Baltic', 'windows-1258': 'Vietnamese',
  'windows-874': 'Thai', shift_jis: 'Japanese', gb18030: 'Chinese, simplified', big5: 'Chinese, traditional', 'euc-kr': 'Korean'
}
const LANGUAGES = Object.fromEntries(['en', 'ar', 'bn', 'zh', 'cs', 'da', 'nl', 'fi', 'fr', 'de', 'el', 'gu', 'he', 'hi', 'hu', 'id', 'it', 'ja', 'kn', 'ko', 'ml', 'mr', 'no', 'fa', 'pl', 'pt', 'pa', 'ro', 'ru', 'es', 'sv', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'vi'].map(code => [code, language(code)]))
const EFFECTS = { none: 'None', sepia: 'Sepia', negative: 'Negative', grey: 'Grey', posterise: 'Poster', gradient: 'Edges', threshold: 'Ink' }
const COLOURS = { White: '#ffffff', Cream: '#fff0c9', Yellow: '#ffd83d', Orange: '#ff9a4d', Green: '#8ee6a0', Black: '#000000' }
const STEREO = { stereo: 'Stereo', mono: 'Mono', left: 'Left only', right: 'Right only', reverse: 'Swapped' }

let count = 0
/** Everything on a page of the panel that has to follow the deck. */
class Page {
  constructor () { this.live = [] }
  update () { for (const refresh of this.live) refresh() }
  follow (refresh) { this.live.push(refresh); return refresh }

  /** A heading with its lines. With `on` it gets a switch that folds them away. */
  section (title, { on, reset, when } = {}, ...lines) {
    const body = h('div', { class: 'lines' }, lines.flat())
    const back = reset && h('button', { type: 'button', class: 'link reset', onclick: reset.run }, 'Reset')
    const id = `section-${++count}`
    const toggle = on && h('input', { type: 'checkbox', class: 'switch', role: 'switch', 'aria-labelledby': id, onchange: () => on.set(toggle.checked) })
    const el = h('section', { class: 'part' }, h('header', {}, h('h3', { id }, title), back, toggle), body)
    this.follow(() => {
      if (when) el.hidden = !when()
      if (back) back.hidden = !reset.when()
      if (!toggle) return
      const open = on.get()
      const first = body.dataset.open === undefined
      toggle.checked = open
      if (body.dataset.open === String(open)) return
      body.dataset.open = open
      if (first) { body.hidden = !open; return }
      if (open) { body.hidden = false; unfold(body) } else unfold(body, true).then(() => { body.hidden = body.dataset.open === 'false' })
    })
    return el
  }

  slider (label, { get, set, late, min, max, step, show, middle, reset, when }) {
    const value = h('output', { class: 'value' })
    const words = n => { setText(value, show(n)); return show(n) }
    // Some changes make FFmpeg start again, so those wait until the slider rests.
    let rest = null
    const send = n => {
      if (!late) return set(n)
      clearTimeout(rest)
      rest = setTimeout(() => { rest = null; set(n) }, 250)
    }
    const slider = range({ label, min, max, step, show, middle, input: n => { words(n); send(n) } })
    const el = h('div', { class: 'line slide' }, h('span', { class: 'cut' }, label), slider.el, value)
    if (reset !== undefined) {
      slider.el.title = 'Double-click to reset'
      slider.el.addEventListener('dblclick', () => { slider.set(reset); words(reset); send(reset) })
    }
    this.follow(() => {
      if (when) el.hidden = !when()
      if (rest) return
      slider.set(get())
      words(get())
    })
    return el
  }

  toggle (label, get, set, small) {
    const input = h('input', { type: 'checkbox', class: 'switch', role: 'switch', onchange: () => set(input.checked) })
    this.follow(() => { input.checked = get() })
    return h('label', { class: 'line' }, h('span', {}, label, small ? h('small', {}, small) : null), input)
  }

  /** `options` gives { value: words }, and may change. */
  select (label, options, get, set, when) {
    const input = h('select', { class: 'select', 'aria-label': label, onchange: () => { set(input.value); input.blur() } })
    const el = h('div', { class: 'line' }, h('span', {}, label), input)
    let before = ''
    this.follow(() => {
      if (when) el.hidden = !when()
      const list = Object.entries(typeof options === 'function' ? options() : options)
      if (before !== JSON.stringify(list)) {
        before = JSON.stringify(list)
        input.replaceChildren(...list.map(([value, words]) => h('option', { value }, words)))
      }
      input.value = String(get())
    })
    return el
  }

  /** A few choices next to each other. */
  choice (label, options, get, set, props = {}) {
    const buttons = (Array.isArray(options) ? options : Object.entries(options)).map(([value, words]) => {
      const el = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => set(value) }, words)
      el.value = value
      return el
    })
    this.follow(() => { for (const el of buttons) el.setAttribute('aria-pressed', el.value === String(get())) })
    return h('div', { role: 'group', 'aria-label': label, ...props, class: `choice ${props.class ?? ''}` }, buttons)
  }

  colour (label, get, set) {
    const swatches = Object.entries(COLOURS).map(([name, value]) => {
      const el = h('button', { type: 'button', class: 'swatch', title: name, 'aria-label': name, onclick: () => set(value) })
      el.style.background = value
      el.value = value
      return el
    })
    const own = h('input', { type: 'color', title: 'Another colour', 'aria-label': `${label}, another colour`, oninput: () => set(own.value) })
    this.follow(() => {
      own.value = get()
      for (const el of swatches) el.setAttribute('aria-pressed', el.value === get())
    })
    return h('div', { class: 'line' }, h('span', {}, label), h('div', { class: 'swatches', role: 'group', 'aria-label': label }, swatches, own))
  }
}

const near = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const changed = (settings, defaults, keys) => () => keys.some(name => !near(settings()[name], defaults[name]))
const pick = (defaults, keys) => structuredClone(Object.fromEntries(keys.map(name => [name, defaults[name]])))
const small = (text, run, props = {}) => button(text, { ...props, class: `small ${props.class ?? ''}`, onclick: run })

/** Asks for a few words. Resolves with null when there are none. */
function askName (title, label) {
  return showDialog('goto', close => {
    const field = h('input', { type: 'text', autocomplete: 'off', spellcheck: false, maxLength: 60, 'aria-label': label })
    const send = event => {
      event.preventDefault()
      close(field.value.trim() || null)
    }
    return [h('form', { onsubmit: send },
      h('div', { class: 'dialog-body' }, h('h2', {}, title), h('label', { class: 'field' }, field)),
      h('div', { class: 'dialog-foot' }, h('span', { class: 'push' }), button('Cancel', { onclick: () => close() }), h('button', { type: 'submit', class: 'button main' }, 'Save')))]
  })
}

// Playback --------------------------------------------------------------------

function playbackPage (deck) {
  const page = new Page()
  const jump = (text, name, label) => small(text, () => deck.act(name), { 'aria-label': label, title: label })
  const part = h('span')
  const clear = small('Clear', () => deck.act('loopAB', 'clear'), { class: 'plain' })
  page.follow(() => {
    const [from, to] = [deck.a, deck.b].map(at => clock(at, deck.duration))
    setText(part, deck.a === null ? 'Repeat a part' : deck.b === null ? `From ${from}` : `${from} to ${to}`)
    clear.hidden = deck.a === null && deck.b === null
  })

  const chapters = h('ol', { class: 'stops' })
  const bookmarks = h('ul', { class: 'stops' })
  let shown = ''
  page.follow(() => {
    const list = deck.item?.chapters ?? []
    const now = `${deck.item?.id} ${list.indexOf(deck.chapter)}`
    if (now === shown) return
    shown = now
    chapters.replaceChildren(...list.map((chapter, i) => h('li', {}, h('button', { type: 'button', class: 'stop', 'aria-current': chapter === deck.chapter, onclick: () => deck.go(chapter.start) },
      h('time', {}, clock(chapter.start, deck.duration)), h('span', { class: 'cut' }, chapter.title || `Chapter ${i + 1}`)))))
  })
  let marks = null
  page.follow(() => {
    const list = deck.item?.bookmarks ?? []
    if (marks === list) return
    marks = list
    bookmarks.replaceChildren(...list.map((mark, i) => h('li', {},
      h('button', { type: 'button', class: 'stop', onclick: () => deck.go(mark.at), 'aria-label': `Go to ${clock(mark.at)}` }, h('time', {}, clock(mark.at, deck.duration))),
      h('input', { type: 'text', class: 'name', value: mark.name, placeholder: `Bookmark ${i + 1}`, 'aria-label': 'Name of this bookmark', maxLength: 200, onchange: event => { mark.name = event.target.value.trim(); deck.setBookmarks(list) }, onkeydown: event => { if (event.key === 'Enter') event.target.blur() } }),
      h('button', { type: 'button', class: 'tool remove', title: 'Remove', 'aria-label': 'Remove this bookmark', onclick: () => deck.setBookmarks(list.filter(other => other !== mark)) }, icon('remove', 13)))))
  })

  page.el = h('div', { class: 'page' },
    page.section('Speed', { reset: { when: () => deck.rate !== 1, run: () => deck.setSpeed(1, true) } },
      // Each step to the side doubles or halves, so normal speed sits in the middle.
      page.slider('Speed', { min: -2, max: 2, step: 0.01, middle: 0, reset: 0, show: n => times(Math.round(2 ** n * 20) / 20), get: () => Math.log2(deck.rate), set: n => deck.setSpeed(Math.round(2 ** n * 20) / 20, true) }),
      page.choice('Speeds', SPEEDS.filter(rate => rate >= 0.5 && rate <= 2 && rate !== 1.75).map(rate => [rate, `${rate}`]), () => deck.rate, value => deck.setSpeed(Number(value), true))),
    page.section('Jump', {},
      h('div', { class: 'jumps' }, jump('−5 min', 'back300', '5 minutes back'), jump('−1 min', 'back60', '1 minute back'), jump('−3 s', 'back3', '3 seconds back'),
        jump('+3 s', 'forward3', '3 seconds on'), jump('+1 min', 'forward60', '1 minute on'), jump('+5 min', 'forward300', '5 minutes on')),
      h('div', { class: 'jumps' }, small('Frame back', () => deck.act('frameBack')), small('Frame on', () => deck.act('frame')), small('Go to a time', () => deck.act('goto')))),
    page.section('Repeat', {},
      page.choice('Repeat', LOOPS, () => deck.list.loop, value => deck.act('loop', value)),
      page.toggle('Shuffle', () => deck.list.shuffle, () => deck.act('shuffle')),
      h('div', { class: 'line ab' }, part, clear, small('Start here', () => deck.act('loopAB', 'a')), small('End here', () => deck.act('loopAB', 'b')))),
    page.section('Chapters', { when: () => deck.item?.chapters?.length > 0 }, chapters),
    page.section('Bookmarks', {}, bookmarks, small('Add one here', () => deck.act('bookmark'))),
    page.section('Timing', { reset: { when: () => deck.audioDelay !== 0 || deck.subtitles.settings.delay !== 0, run: () => { deck.setAudioDelay(0, true); deck.setSubtitles({ delay: 0 }) } } },
      audioDelay(page, deck, 'Sound'), subtitleDelay(page, deck, 'Subtitles'),
      page.toggle('Wait for wireless headphones', () => deck.prefs.inTime, on => deck.setPref('inTime', on), 'Their sound comes late, so it is sent sooner')),
    page.section('At the start and end', {},
      page.toggle('Carry on where you stopped', () => deck.prefs.resume, on => deck.setPref('resume', on)),
      page.toggle('Close the window at the end', () => deck.prefs.closeAtEnd, on => deck.setPref('closeAtEnd', on))))
  return page
}

const audioDelay = (page, deck, label) => page.slider(label, { min: -3, max: 3, step: 0.01, middle: 0, reset: 0, late: true, show: delay, get: () => deck.audioDelay, set: n => deck.setAudioDelay(n, true) })
const subtitleDelay = (page, deck, label) => page.slider(label, { min: -10, max: 10, step: 0.05, middle: 0, reset: 0, late: true, show: delay, get: () => deck.subtitles.settings.delay, set: n => deck.setSubtitles({ delay: n }) })

// Sound -----------------------------------------------------------------------

function soundPage (deck) {
  const page = new Page()
  const now = () => deck.sound.settings
  const COMPRESSOR = {
    threshold: ['Starts at', 0.5, n => decibels(n)], ratio: ['How strongly', 0.5, n => `${Number(n.toFixed(1))} to 1`], knee: ['Softness', 0.5, n => decibels(n)],
    rmsPeak: ['Follows', 0.05, n => n < 0.05 ? 'Average' : n > 0.95 ? 'Peaks' : percent(n)], attack: ['Reacts in', 0.5, n => `${Math.round(n)} ms`], release: ['Lets go in', 1, n => `${Math.round(n)} ms`], makeup: ['Louder after', 0.5, n => decibels(n)]
  }
  const SPATIAL = { size: 'Room size', width: 'Width', wet: 'Echo', dry: 'Direct sound', damp: 'Softer walls' }
  const parts = (name, list) => Object.entries(list).map(([id, [label, step, show]]) => {
    const [min, max] = LIMITS[name][id]
    return page.slider(label, { min, max, step, show, reset: SOUND[name][id], get: () => now()[name][id], set: n => deck.setSound({ [name]: { ...now()[name], [id]: n } }) })
  })

  const bar = (label, get, set) => {
    const slider = range({ label, min: -20, max: 20, step: 0.2, middle: 0, class: 'upright', show: decibels, input: set })
    slider.el.addEventListener('dblclick', () => { slider.set(0); set(0) })
    page.follow(() => { slider.set(get()); slider.el.title = decibels(get()) })
    return slider.el
  }
  const own = part => deck.setSound({ ...part, preset: 'own' })
  const hertz = n => n >= 1000 ? `${n / 1000}k` : `${n}`
  const equaliser = h('div', { class: 'equaliser', role: 'group', 'aria-label': 'Equaliser' },
    h('div', { class: 'band preamp' }, bar('Preamp', () => now().preamp, preamp => own({ preamp })), h('span', {}, 'Pre')),
    BANDS.map((band, i) => h('div', { class: 'band' }, bar(`${hertz(band)} hertz`, () => now().bands[i], n => own({ bands: now().bands.with(i, n) })), h('span', {}, hertz(band)))))

  // The person's own presets are told apart by what they hold, not by a name in the settings.
  const mine = () => Object.entries(deck.prefs.presets).find(([, set]) => near(set, { preamp: now().preamp, bands: now().bands }))?.[0]
  const chosen = () => PRESETS[now().preset] ? now().preset : mine() === undefined ? 'own' : `mine ${mine()}`
  const presets = () => ({
    ...(chosen() === 'own' ? { own: 'Not saved' } : {}),
    ...Object.fromEntries(Object.keys(deck.prefs.presets).map(name => [`mine ${name}`, name])),
    ...Object.fromEntries(Object.entries(PRESETS).map(([id, { label }]) => [id, label]))
  })
  const usePreset = id => {
    if (PRESETS[id]) deck.setSound({ preset: id, preamp: PRESETS[id].preamp, bands: [...PRESETS[id].bands] })
    else if (id !== 'own') own(structuredClone(deck.prefs.presets[id.slice(5)]))
  }
  const keep = small('Save as a preset', async () => {
    const name = await askName('Save this preset', 'Name')
    if (name) deck.setPref('presets', { ...deck.prefs.presets, [name]: { preamp: now().preamp, bands: [...now().bands] } })
  })
  const forget = small('Remove this preset', () => {
    const { [mine()]: gone, ...rest } = deck.prefs.presets
    deck.setPref('presets', rest)
  })
  page.follow(() => {
    keep.hidden = chosen() !== 'own'
    forget.hidden = !chosen().startsWith('mine ')
  })

  let outputs = [{ id: '', name: 'The Mac’s choice' }]
  page.shown = async () => {
    const found = await deck.sound.outputs().catch(() => [])
    outputs = [{ id: '', name: 'The Mac’s choice' }, ...found.filter(({ id }) => id && id !== 'default')]
    page.update()
  }
  deck.on('outputs', () => page.shown())

  page.el = h('div', { class: 'page' },
    page.section('Sound', { reset: { when: () => now().volume !== 1 || now().balance !== 0 || now().stereo !== 'stereo' || deck.pitch !== 0 || deck.audioDelay !== 0, run: () => { deck.setSound(pick(SOUND, ['volume', 'balance', 'stereo'])); deck.setPitch(0); deck.setAudioDelay(0, true) } } },
      page.slider('Volume', { min: 0, max: 2, step: 0.01, reset: 1, show: percent, get: () => now().volume, set: n => deck.setSound({ volume: n, muted: false }) }),
      page.slider('Balance', { min: -1, max: 1, step: 0.02, middle: 0, reset: 0, show: n => Math.abs(n) < 0.01 ? 'Middle' : `${percent(Math.abs(n))} ${n < 0 ? 'L' : 'R'}`, get: () => now().balance, set: n => deck.setSound({ balance: n }) }),
      page.slider('Pitch', { min: -12, max: 12, step: 1, middle: 0, reset: 0, late: true, show: n => n ? `${n > 0 ? '+' : '−'}${Math.abs(n)}` : 'Normal', get: () => deck.pitch, set: n => deck.setPitch(n) }),
      audioDelay(page, deck, 'Delay'),
      page.select('Track', () => ({ ...Object.fromEntries((deck.item?.audios ?? []).map((track, i) => [track.index, trackName(track, i)])), none: 'Off' }), () => deck.audio ?? 'none', value => deck.setAudio(value === 'none' ? null : Number(value)), () => deck.item?.audios.length > 0),
      page.select('Start with', { '': 'The file’s choice', ...LANGUAGES }, () => deck.prefs.soundLanguage, language => deck.setPref('soundLanguage', language)),
      page.select('Play through', () => Object.fromEntries(outputs.map(({ id, name }) => [id, name])), () => deck.sound.output.id, id => deck.setOutput(id)),
      page.select('Speakers', STEREO, () => now().stereo, stereo => deck.setSound({ stereo }))),
    page.section('Equaliser', { on: { get: () => now().eqOn, set: eqOn => deck.setSound({ eqOn }) }, reset: { when: () => now().preset !== 'flat', run: () => deck.setSound(pick(SOUND, ['preamp', 'bands', 'preset'])) } },
      page.select('Preset', presets, chosen, usePreset),
      equaliser, keep, forget),
    page.section('Quick fixes', {},
      page.toggle('Even loudness', () => now().normalise, normalise => deck.setSound({ normalise }), 'Quiet films louder, loud ones softer'),
      page.toggle('Headphones', () => now().headphone, headphone => deck.setSound({ headphone }), 'As if the speakers stood in front of you'),
      page.toggle('Karaoke', () => now().karaoke, karaoke => deck.setSound({ karaoke }), 'Takes most of the voice out')),
    page.section('Compressor', { on: { get: () => now().compressorOn, set: compressorOn => deck.setSound({ compressorOn }) }, reset: { when: changed(now, SOUND, ['compressor']), run: () => deck.setSound(pick(SOUND, ['compressor'])) } }, parts('compressor', COMPRESSOR)),
    page.section('Room', { on: { get: () => now().spatialOn, set: spatialOn => deck.setSound({ spatialOn }) }, reset: { when: changed(now, SOUND, ['spatial']), run: () => deck.setSound(pick(SOUND, ['spatial'])) } },
      parts('spatial', Object.fromEntries(Object.entries(SPATIAL).map(([id, label]) => [id, [label, 0.01, percent]])))))
  return page
}

// Picture ---------------------------------------------------------------------

function picturePage (deck) {
  const page = new Page()
  const now = () => deck.picture.settings
  const film = () => !deck.music
  const slide = (label, name, show, step = 0.01, more = {}) => {
    const [min, max] = RANGES[name]
    return page.slider(label, { min, max, step, show, reset: PICTURE[name], get: () => now()[name], set: n => deck.setPicture({ [name]: n }), ...more })
  }
  const flip = (glyph, label, name) => {
    const el = key(glyph, label, () => deck.setPicture({ [name]: !now()[name] }), { class: 'chip' }, 16)
    page.follow(() => el.setAttribute('aria-pressed', now()[name]))
    return el
  }
  const colours = ['brightness', 'contrast', 'saturation', 'hue', 'gamma']
  const effects = ['effect', 'sharpen', 'blur', 'grain']
  const framing = ['aspect', 'crop', 'zoom', 'panX', 'panY', 'rotate', 'flipX', 'flipY', 'mirror']
  const shapes = first => ({ ...Object.fromEntries(ASPECTS.map(name => [name, name === 'default' ? first : name])), fill: 'Fill the window' })
  const reset = keys => ({ when: changed(now, PICTURE, keys), run: () => deck.setPicture(pick(PICTURE, keys)) })

  page.el = h('div', { class: 'page' },
    page.section('Visualiser', { when: () => deck.music },
      page.choice('Visualiser', { ...Object.fromEntries(VISUALS.map(({ id, label }) => [id, label])), null: 'Off' }, () => deck.prefs.visual, id => deck.setPref('visual', id === 'null' ? null : id), { class: 'loose' })),
    page.section('Shape', { when: film, reset: reset(framing) },
      page.select('Shape', shapes('As filmed'), () => now().aspect, aspect => deck.setPicture({ aspect })),
      page.select('Crop to', shapes('Nothing'), () => now().crop, crop => deck.setPicture({ crop })),
      slide('Zoom', 'zoom', percent, 0.01, { middle: 1 }),
      slide('Left, right', 'panX', n => percent(n), 0.01, { middle: 0, when: () => now().zoom > 1 || now().crop !== 'default' || now().aspect === 'fill' }),
      slide('Up, down', 'panY', n => percent(n), 0.01, { middle: 0, when: () => now().zoom > 1 || now().crop !== 'default' || now().aspect === 'fill' }),
      h('div', { class: 'line' }, page.choice('Turn', { 0: '0°', 90: '90°', 180: '180°', 270: '270°' }, () => now().rotate, value => deck.setPicture({ rotate: Number(value) })),
        flip('flipX', 'Flip left and right', 'flipX'), flip('flipY', 'Flip upside down', 'flipY')),
      page.toggle('Mirror', () => now().mirror, mirror => deck.setPicture({ mirror }), 'The left half, reflected on the right')),
    page.section('Colours', { when: film, on: { get: () => now().adjustOn, set: adjustOn => deck.setPicture({ adjustOn }) }, reset: reset(colours) },
      slide('Brightness', 'brightness', percent, 0.01, { middle: 1 }), slide('Contrast', 'contrast', percent, 0.01, { middle: 1 }), slide('Saturation', 'saturation', percent, 0.01, { middle: 1 }),
      slide('Hue', 'hue', n => `${n}°`, 1, { middle: 0 }), slide('Gamma', 'gamma', n => n.toFixed(2), 0.01, { middle: 1 })),
    page.section('Effects', { when: film, reset: reset(effects) },
      page.choice('Effect', EFFECTS, () => now().effect, effect => deck.setPicture({ effect }), { class: 'loose' }),
      slide('Sharpen', 'sharpen', percent), slide('Blur', 'blur', n => `${n} px`, 0.5), slide('Film grain', 'grain', percent)),
    page.section('Film', { when: film },
      page.select('Track', () => Object.fromEntries((deck.item?.videos ?? []).map((track, i) => [track.index, trackName(track, i)])), () => deck.film, value => deck.setFilm(Number(value)), () => deck.item?.videos.length > 1),
      page.toggle('Deinterlace', () => deck.deinterlace, on => deck.setDeinterlace(on), 'For old TV recordings with comb lines')),
    page.section('Size of the window', { when: film },
      h('div', { class: 'jumps' }, small('Half', () => deck.act('halfSize')), small('Normal', () => deck.act('normalSize')), small('Double', () => deck.act('doubleSize')), small('Fit the screen', () => deck.act('fitScreen')))),
    page.section('Window', {},
      page.toggle('Stay on top', () => deck.onTop, () => deck.act('onTop')),
      page.toggle('Controls take the picture’s colours', () => deck.prefs.colours, on => deck.setPref('colours', on)),
      page.toggle('Glow around the picture', () => deck.prefs.glow, on => deck.setPref('glow', on))))
  return page
}

// Subtitles -------------------------------------------------------------------

function subtitlesPage (deck) {
  const page = new Page()
  const now = () => deck.subtitles.settings
  const look = ['scale', 'position', 'font', 'colour', 'outline', 'outlineColour', 'background', 'bold', 'keepStyle']
  const set = name => value => deck.setSubtitles({ [name]: value })
  const slide = (label, name, more) => page.slider(label, { reset: SUBTITLE[name], get: () => now()[name], set: set(name), ...more })
  const list = h('ul', { class: 'stops', 'aria-label': 'Subtitles' })
  let before = ''
  page.follow(() => {
    const choices = [{ name: 'Off', choice: null }, ...deck.wordChoices]
    const state = JSON.stringify([choices, deck.words])
    if (state === before) return
    before = state
    list.replaceChildren(...choices.map(({ name, choice }) => {
      const on = choice ? deck.isChosen(choice) : deck.words === null
      return h('li', {}, h('button', { type: 'button', class: 'stop', 'aria-pressed': on, onclick: () => deck.setWords(choice) }, on ? icon('tick', 13, 2) : icon('blank', 13), h('span', { class: 'cut' }, name)))
    }))
  })

  page.el = h('div', { class: 'page' },
    page.section('Show', {}, list, small('Add a file', () => deck.act('addSubtitles')),
      page.select('Start with', { '': 'The file’s choice', off: 'No subtitles', ...LANGUAGES }, () => deck.prefs.wordLanguage, language => deck.setPref('wordLanguage', language)),
      page.select('Alphabet', CHARSETS, () => now().charset, set('charset'), () => deck.words?.file !== undefined)),
    page.section('Timing', { reset: { when: changed(now, SUBTITLE, ['delay', 'speed']), run: () => deck.setSubtitles(pick(SUBTITLE, ['delay', 'speed'])) } },
      subtitleDelay(page, deck, 'Delay'),
      slide('Speed', 'speed', { min: 0.8, max: 1.25, step: 0.001, middle: 1, show: n => `${n.toFixed(3)}×` }),
      h('div', { class: 'jumps' }, small('Previous line', () => deck.act('previousLine')), small('Next line', () => deck.act('nextLine')), small('Line up now', () => deck.act('lineNow'), { title: 'Press when you hear the words of the nearest line' }))),
    page.section('Look', { reset: { when: changed(now, SUBTITLE, look), run: () => deck.setSubtitles(pick(SUBTITLE, look)) } },
      slide('Size', 'scale', { min: 0.4, max: 3, step: 0.05, middle: 1, show: percent }),
      slide('Height', 'position', { min: 0, max: 100, step: 1, show: n => n === 0 ? 'Bottom' : n === 100 ? 'Top' : `${n}%` }),
      page.toggle('Use the file’s own style', () => now().keepStyle, set('keepStyle'), 'Switch off to use the choices below'),
      page.select('Font', { '': 'The Mac’s own', ...Object.fromEntries(FONTS.map(name => [name, name])) }, () => now().font, set('font')),
      page.toggle('Bold', () => now().bold, set('bold')),
      page.colour('Colour', () => now().colour, set('colour')),
      slide('Outline', 'outline', { min: 0, max: 6, step: 0.5, show: n => n ? `${n} px` : 'None' }),
      page.colour('Outline colour', () => now().outlineColour, set('outlineColour')),
      slide('Dark box', 'background', { min: 0, max: 1, step: 0.05, show: n => n ? percent(n) : 'None' })))
  return page
}

// About -----------------------------------------------------------------------

function infoPage (deck) {
  const page = new Page()
  const facts = rows => h('dl', { class: 'facts' }, rows.filter(([, value]) => value).map(([name, value]) => h('div', {}, h('dt', {}, name), h('dd', {}, value))))
  const part = (title, rows) => h('section', { class: 'part' }, h('header', {}, h('h3', {}, title)), facts(rows))
  const rate = bits => bits ? bits >= 1e6 ? `${(bits / 1e6).toFixed(1)} Mbit/s` : `${Math.round(bits / 1000)} kbit/s` : ''
  const bytes = n => n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1000)} KB`
  const name = codec => ({ h264: 'H.264', hevc: 'H.265 (HEVC)', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', mpeg4: 'MPEG-4', mpeg2video: 'MPEG-2', ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', truehd: 'Dolby TrueHD', dts: 'DTS', aac: 'AAC', mp3: 'MP3', flac: 'FLAC', alac: 'Apple Lossless', opus: 'Opus', vorbis: 'Vorbis', subrip: 'SubRip', ass: 'ASS', mov_text: 'MP4 text', hdmv_pgs_subtitle: 'Blu-ray pictures', dvd_subtitle: 'DVD pictures' })[codec] ?? codec
  const rest = h('div')
  const live = h('div', { class: 'live' })
  let shown = null
  page.follow(() => {
    const { item } = deck
    if (item === shown) return
    shown = item
    if (!item) return rest.replaceChildren(h('p', { class: 'nothing' }, 'Open something to see what is in it.'))
    const { tags } = item
    rest.replaceChildren(
      part('File', [['Name', item.file], ['Folder', item.folder], ['Size', item.size && bytes(item.size)], ['Length', length(item.duration)], ['Kind', item.container], ['Data rate', rate(item.bitrate)]]),
      ...(tags && Object.values(tags).some(Boolean) ? [part('Tags', [['Title', tags.title], ['Artist', tags.artist], ['Album', tags.album], ['Year', tags.year], ['Genre', tags.genre], ['Track', tags.track]])] : []),
      ...item.videos.map(track => part('Picture', [['Kind', name(track.codec)], ['Size', `${track.width} × ${track.height}`], ['Frames', track.fps && `${Number(track.fps.toFixed(3))} a second`], ['Colour', [track.bits && `${track.bits} bit`, track.hdr && 'HDR'].filter(Boolean).join(', ')], ['Scan', track.interlaced && 'Interlaced'], ['Data rate', rate(track.bitrate)], ['Language', language(track.language)], ['Title', track.title]])),
      ...item.audios.map((track, i) => part(item.audios.length > 1 ? `Sound ${i + 1}` : 'Sound', [['Kind', name(track.codec)], ['Speakers', speakers(track.channels)], ['Quality', [track.rate && `${track.rate / 1000} kHz`, track.bits && `${track.bits} bit`].filter(Boolean).join(', ')], ['Data rate', rate(track.bitrate)], ['Language', language(track.language)], ['Title', track.title]])),
      ...(item.subs.length ? [part('Subtitles', item.subs.map((track, i) => [name(track.codec), trackName(track, i)]))] : []))
  })
  const stats = () => {
    if (!deck.item) return live.replaceChildren()
    const now = deck.source.stats()
    const film = !deck.music
    const values = [
      film && ['Picture', now.copied ? 'Played as it is' : `Converted${now.encoder ? ` with ${now.encoder}` : ''}`],
      film && ['Frames shown', `${now.decoded ?? 0}`], film && ['Frames missed', `${now.dropped ?? 0}`],
      ['Loaded ahead', `${Math.max(0, now.bufferedAhead ?? 0).toFixed(1)} sec`], ['Read so far', bytes(now.bytes ?? 0)]
    ].filter(Boolean)
    const old = live.querySelectorAll('dd')
    if (old.length === values.length) return values.forEach(([, value], i) => setText(old[i], value))
    live.replaceChildren(part('Right now', values))
  }
  page.el = h('div', { class: 'page' }, live, rest)
  page.follow(stats)
  page.each = stats // Every second while it is open.
  return page
}

// The panel -------------------------------------------------------------------

export function buildDrawer (deck) {
  const el = document.getElementById('drawer')
  const pages = {
    playlist: buildPlaylist(deck), playback: playbackPage(deck), sound: soundPage(deck),
    picture: picturePage(deck), subtitles: subtitlesPage(deck), info: infoPage(deck)
  }
  const watchers = []
  const slider = h('i', { class: 'tab-slider' })
  const tabs = TABS.map(([id, glyph, label]) => h('button', { type: 'button', role: 'tab', id: `tab-${id}`, title: label, 'aria-label': label, 'aria-controls': `page-${id}`, onclick: () => drawer.open(id) }, icon(glyph, 16, 1.5), h('span', {}, label)))
  const strip = h('div', { class: 'tab-strip', role: 'tablist', 'aria-label': 'Panels' }, slider, tabs)
  const body = h('div', { class: 'pages' }, Object.entries(pages).map(([id, page]) => {
    Object.assign(page.el, { id: `page-${id}`, role: 'tabpanel', hidden: true })
    page.el.setAttribute('aria-labelledby', `tab-${id}`)
    return page.el
  }))
  el.append(h('div', { class: 'drawer-head' }, strip, h('button', { type: 'button', class: 'tool remove', title: 'Close', 'aria-label': 'Close the panel', onclick: () => drawer.close() }, icon('remove', 15))), body)
  el.addEventListener('mousedown', event => { if (event.target.closest('button')) event.preventDefault() })
  strip.addEventListener('keydown', event => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!by) return
    event.preventDefault()
    const at = TABS.findIndex(([id]) => id === drawer.tab)
    drawer.open(TABS[(at + by + TABS.length) % TABS.length][0])
    tabs[(at + by + TABS.length) % TABS.length].focus()
  })

  function place () {
    const on = tabs.find(tab => tab.getAttribute('aria-selected') === 'true')
    if (!on) return
    slider.style.width = `${on.offsetWidth}px`
    slider.style.transform = `translateX(${on.offsetLeft}px)`
  }

  let queued = false
  const update = () => {
    if (!drawer.tab || queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      if (drawer.tab) pages[drawer.tab].update()
    })
  }
  deck.on('item list tracks settings marks time window state recent', update)
  setInterval(() => pages[drawer.tab]?.each?.(), 1000)

  const drawer = {
    tab: null,
    last: 'playback', // What the settings button opens.
    watch: fn => watchers.push(fn),
    toggle (id) { if (drawer.tab === id) drawer.close(); else drawer.open(id) },
    open (id) {
      const before = drawer.tab
      if (before === id) return
      drawer.tab = id
      if (id !== 'playlist') drawer.last = id
      document.body.classList.add('has-drawer')
      el.inert = false
      for (const [i, [name]] of TABS.entries()) {
        tabs[i].setAttribute('aria-selected', name === id)
        tabs[i].tabIndex = name === id ? 0 : -1
        pages[name].el.hidden = name !== id
      }
      const page = pages[id]
      page.update()
      page.shown?.()
      place()
      if (before) {
        const right = TABS.findIndex(([name]) => name === id) > TABS.findIndex(([name]) => name === before)
        play(page.el, { opacity: [0, 1], transform: [`translateX(${right ? 18 : -18}px)`, 'none'] }, { duration: 220 })
      }
      for (const fn of watchers) fn(id)
    },
    close () {
      if (!drawer.tab) return
      drawer.tab = null
      document.body.classList.remove('has-drawer')
      if (el.contains(document.activeElement)) document.activeElement.blur()
      el.inert = true
      for (const fn of watchers) fn(null)
    }
  }
  new ResizeObserver(place).observe(strip)
  return drawer
}
