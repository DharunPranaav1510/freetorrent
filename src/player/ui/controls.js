// What floats over the film: the title, the control bar, the messages and the
// right-click menu. It hides when nothing happens while a film plays.

import { button, dialogOpen, h, icon, play, pop, setText, showDialog, showMenu } from '/ui/kit.js'
import { LOOPS, SPEEDS, ask } from './deck.js'
import { clock, percent, readClock, times, titleOf, trackName } from './format-time.js'
import { playIcon } from './icons.js'
import { makeSeek } from './seek.js'

const IDLE = 2500

/** A slider. `show` turns the value into words, for the screen reader as well. */
export function range ({ label, min, max, step, show, input, change, class: name = '', middle }) {
  const el = h('input', { type: 'range', class: `range ${name}`, 'aria-label': label, min, max, step })
  const paint = () => {
    const part = n => (n - min) / (max - min) * 100
    const value = part(Number(el.value))
    const zero = middle === undefined ? 0 : part(middle)
    el.style.setProperty('--from', `${Math.min(value, zero)}%`)
    el.style.setProperty('--to', `${Math.max(value, zero)}%`)
    el.setAttribute('aria-valuetext', show(Number(el.value)))
  }
  el.addEventListener('input', () => { paint(); input?.(Number(el.value)) })
  el.addEventListener('change', () => change?.(Number(el.value)))
  // After a drag the arrow keys belong to the film again.
  el.addEventListener('pointerup', () => setTimeout(() => el.blur()))
  return { el, set: value => { el.value = value; paint() } }
}

/** A round button on glass. Says its name when the pointer rests on it. */
export function key (glyph, label, run, props = {}, pixels = 18) {
  return h('button', { type: 'button', title: label, 'aria-label': label, onclick: run, ...props, class: `key ${props.class ?? ''}` }, icon(glyph, pixels, 1.5))
}

function setGlyph (el, glyph, pixels = 18, weight = 1.5) {
  if (el.dataset.glyph === glyph) return
  const fresh = icon(glyph, pixels, weight)
  el.querySelector('svg').replaceWith(fresh)
  if (el.dataset.glyph) pop(fresh)
  el.dataset.glyph = glyph
}

const setLabel = (el, text) => { el.title = text; el.setAttribute('aria-label', text) }

/** Opens a menu above a button instead of at the pointer. */
function menuAbove (el, label, choices) {
  const box = el.getBoundingClientRect()
  showMenu({ clientX: box.left, clientY: box.top, preventDefault () {} }, label, choices)
  const menu = document.querySelector('.menu')
  menu.classList.add('from-below')
  menu.style.left = `${Math.min(innerWidth - menu.offsetWidth - 8, Math.max(8, box.left + box.width / 2 - menu.offsetWidth / 2))}px`
  menu.style.top = `${Math.max(8, document.querySelector('.dock').getBoundingClientRect().top - menu.offsetHeight - 8)}px`
}
const ticked = (on, label, run) => ({ icon: on ? 'tick' : 'blank', label, run })

export function buildControls (deck, drawer) {
  const $ = id => document.getElementById(id)
  const act = name => () => deck.act(name)

  // Top --------------------------------------------------------------------
  const title = h('h2', { class: 'cut' })
  const under = h('p', { class: 'cut' })
  const snapshot = key('camera', 'Save a snapshot', act('snapshot'), {}, 17)
  const recordTime = h('span', { class: 'record-time', hidden: true })
  const record = key('record', 'Record a part', act('record'), { class: 'record', 'aria-pressed': 'false' }, 17)
  record.append(recordTime)
  const pin = key('pin', 'Stay on top', act('onTop'), { 'aria-pressed': 'false' }, 17)
  const extras = h('div', { class: 'extras glass' }, snapshot, record, pin)
  $('top').append(h('div', { class: 'title glass' }, title, under), extras)

  // Dock -------------------------------------------------------------------
  const seek = makeSeek(deck)
  const now = h('button', { type: 'button', class: 'time', title: 'Go to a time', onclick: act('goto') })
  const rest = h('button', { type: 'button', class: 'time rest', title: 'Show the whole length or what is left', onclick: () => { deck.setPref('remaining', !deck.prefs.remaining); times_() } })
  const main = key('play', 'Play', act('play'), { class: 'main-key' })
  main.replaceChildren(playIcon())
  const previous = key('previous', 'Previous', act('previous'))
  const next = key('next', 'Next', act('next'))
  const skip = (name, glyph, label) => {
    const el = key(glyph, label, act(name), { class: 'skip' }, 22)
    el.append(h('span', { 'aria-hidden': 'true' }, '10'))
    return el
  }
  const mute = key('sound', 'Sound off', act('mute'))
  const volume = range({
    label: 'Volume', min: 0, max: 2, step: 0.01, class: 'volume', show: percent,
    input: level => deck.setVolume(level)
  })
  const speed = h('button', { type: 'button', class: 'key words', title: 'Speed', onclick: () => menuAbove(speed, 'Speed', [
    ...SPEEDS.map(rate => ticked(rate === deck.rate, times(rate), () => deck.setSpeed(rate))).reverse(),
    null, { icon: 'tune', label: 'Finer steps', run: () => drawer.open('playback') }
  ]) })
  const words = key('subtitles', 'Subtitles and sound tracks', () => {
    const { item } = deck
    menuAbove(words, 'Subtitles and sound tracks', [
      ...(item.audios.length > 1 ? [...item.audios.map((track, i) => ticked(track.index === deck.audio, trackName(track, i), () => deck.setAudio(track.index))), null] : []),
      ticked(deck.words === null, 'No subtitles', () => deck.setWords(null)),
      ...deck.wordChoices.map(({ name, choice }) => ticked(deck.isChosen(choice), name, () => deck.setWords(choice))),
      null,
      { icon: 'plus', label: 'Add a subtitle file', run: act('addSubtitles') },
      { icon: 'tune', label: 'Subtitle settings', run: () => drawer.open('subtitles') }
    ])
  }, { class: 'words-key' })
  const settings = key('tune', 'Sound, picture and more', () => drawer.toggle(deck.music ? 'sound' : drawer.last), { 'aria-expanded': 'false' })
  const list = key('list', 'Playlist', () => drawer.toggle('playlist'), { 'aria-expanded': 'false' })
  const full = key('full', 'Full screen', act('fullscreen'))
  const dock = h('div', { class: 'dock glass', role: 'group', 'aria-label': 'Controls' },
    h('div', { class: 'dock-time' }, now, seek.el, rest),
    h('div', { class: 'dock-keys' },
      h('div', { class: 'side' }, mute, volume.el),
      h('div', { class: 'middle' }, previous, skip('back10', 'back', '10 seconds back'), main, skip('forward10', 'forward', '10 seconds on'), next),
      h('div', { class: 'side right' }, speed, words, settings, list, full)))
  $('dock').append(dock)
  // A click must not leave the space bar tied to the button that was clicked.
  for (const place of [dock, extras]) place.addEventListener('mousedown', event => { if (event.target.closest('button')) event.preventDefault() })

  function times_ () {
    setText(now, clock(deck.at, deck.duration))
    setText(rest, deck.prefs.remaining ? `−${clock(deck.duration - deck.at, deck.duration)}` : clock(deck.duration))
    const chapter = deck.item?.chapters?.length > 1 ? deck.chapter?.title : ''
    const artist = deck.item?.tags?.artist
    setText(under, deck.music ? '' : chapter || artist || '')
    under.hidden = !under.textContent
    if (deck.recordFrom !== null) setText(recordTime, clock(Math.max(0, deck.at - deck.recordFrom)))
  }

  function state () {
    const { playing } = deck
    main.dataset.glyph = deck.finished ? 'retry' : playing ? 'pause' : 'play'
    setLabel(main, deck.finished ? 'Play again' : playing ? 'Pause' : 'Play')
    main.classList.toggle('waiting', deck.waiting && !!deck.item)
    document.body.classList.toggle('is-playing', playing)
    wake()
  }

  function looks () {
    const { volume: level, muted } = deck.sound.settings
    volume.set(level)
    volume.el.classList.toggle('muted', muted)
    volume.el.classList.toggle('loud', level > 1)
    setGlyph(mute, muted || level === 0 ? 'soundOff' : level < 0.5 ? 'soundLow' : 'sound')
    setLabel(mute, muted ? 'Sound on' : 'Sound off')
    setText(speed, times(deck.rate))
    speed.classList.toggle('on', deck.rate !== 1)
    words.classList.toggle('on', deck.words !== null)
    times_()
  }

  function item () {
    const { item } = deck
    document.body.classList.toggle('is-empty', !item)
    document.body.classList.toggle('is-music', deck.music)
    setText(title, item ? titleOf(item) : 'Undertow')
    title.title = item?.name ?? ''
    document.title = item ? titleOf(item) : 'Undertow'
    $('empty').hidden = !!item
    for (const el of [snapshot, record]) el.hidden = !item || (el === snapshot && deck.music)
    lists()
    looks()
  }
  function lists () {
    const many = deck.list.items.length > 1
    previous.disabled = !deck.item
    next.disabled = !many
  }
  deck.on('time', times_)
  deck.on('state', state)
  deck.on('settings tracks', looks)
  deck.on('settings', lists)
  deck.on('item', item)
  deck.on('list', lists)
  deck.on('record', () => {
    const on = deck.recordFrom !== null
    record.classList.toggle('going', on)
    record.setAttribute('aria-pressed', on)
    setLabel(record, on ? 'Stop recording' : 'Record a part')
    recordTime.hidden = !on
    times_()
  })
  const showWindow = () => {
    setGlyph(full, deck.fullscreen ? 'shrink' : 'full')
    setLabel(full, deck.fullscreen ? 'Leave full screen' : 'Full screen')
    pin.setAttribute('aria-pressed', deck.onTop)
    pin.classList.toggle('on', deck.onTop)
    document.body.classList.toggle('is-full', deck.fullscreen)
  }
  deck.on('window', showWindow)
  drawer.watch(tab => {
    list.setAttribute('aria-expanded', tab === 'playlist')
    list.classList.toggle('on', tab === 'playlist')
    settings.setAttribute('aria-expanded', !!tab && tab !== 'playlist')
    settings.classList.toggle('on', !!tab && tab !== 'playlist')
    wake()
  })

  // Messages ---------------------------------------------------------------
  const say = $('say')
  let saying = null
  deck.on('say', ({ text, icon: glyph, level }) => {
    clearTimeout(saying)
    const fresh = !say.firstElementChild
    const before = say.querySelector('.say-bar')
    const bar = level === undefined ? null : before ?? h('span', { class: 'say-bar' }, h('i'))
    if (bar) bar.firstElementChild.style.width = `${Math.min(1, level) * 100}%`
    if (bar && before) { // The same message with another number: its bar glides on.
      before.parentElement.getAnimations().forEach(old => old.cancel())
      setText(say.querySelector('.cut'), text)
      say.querySelector('svg').replaceWith(icon(glyph, 17, 1.6))
    } else say.replaceChildren(h('div', { class: 'glass' }, glyph ? icon(glyph, 17, 1.6) : null, h('span', { class: 'cut' }, text), bar))
    if (fresh) play(say.firstElementChild, { opacity: [0, 1], transform: ['translateY(-8px) scale(0.96)', 'none'] }, { duration: 200 })
    saying = setTimeout(async () => {
      const old = say.firstElementChild
      await play(old, { opacity: [1, 0] }, { duration: 200, fill: 'forwards' })
      old.remove()
    }, 1400)
  })
  deck.on('flash', () => play($('flash'), { opacity: [0.5, 0] }, { duration: 360, easing: 'ease-out' }))

  // Hiding -----------------------------------------------------------------
  let timer = null
  let over = false
  const busy = () => !deck.playing || deck.music || over || seek.busy || drawer.tab || dialogOpen() || document.querySelector('.menu') || dock.querySelector(':focus-visible') || extras.querySelector(':focus-visible')
  function wake () {
    quiet(false)
    clearTimeout(timer)
    timer = setTimeout(function rest () {
      if (busy()) { timer = setTimeout(rest, 700); return }
      quiet(true)
    }, IDLE)
    lift()
  }
  function quiet (on) {
    if (document.body.classList.contains('quiet') === on) return
    document.body.classList.toggle('quiet', on)
    lift()
    ask('buttons', !on).catch(() => {})
  }
  /** Subtitles step up while the bar is there. */
  function lift () { deck.subtitles.set({ lift: document.body.classList.contains('quiet') ? 0 : $('dock').offsetHeight }) }
  let where = ''
  document.addEventListener('pointermove', event => {
    // The browser sends a move when things shift under a pointer that stands still.
    const here = `${event.clientX} ${event.clientY}`
    if (here === where) return
    where = here
    over = !!event.target.closest?.('.dock, .extras, .drawer')
    wake()
  })
  document.documentElement.addEventListener('pointerleave', () => {
    over = false
    wake()
  })
  for (const name of ['pointerdown', 'focusin']) document.addEventListener(name, wake)
  document.addEventListener('keydown', event => { if (event.key === 'Tab') wake() })

  // The film itself: click, double click, wheel, right click ----------------
  const screen = $('screen')
  let click = null
  screen.addEventListener('click', event => {
    if (!deck.item || event.target.closest('button, a') || event.detail > 1) return
    if (skipClick) return
    click = setTimeout(() => {
      const pulse = $('pulse')
      pulse.replaceChildren(icon(deck.playing ? 'pause' : 'play', 34, 1.7))
      play(pulse, { opacity: [0, 1, 1, 0], transform: ['scale(0.7)', 'scale(1)', 'scale(1.04)', 'scale(1.25)'] }, { duration: 520, easing: 'ease-out' })
      deck.act('play')
    }, 230)
  })
  screen.addEventListener('dblclick', event => {
    clearTimeout(click)
    if (deck.item && !event.target.closest('button')) deck.act('fullscreen')
  })
  // While zoomed in, dragging moves the picture.
  screen.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !deck.item || deck.music) return
    const abort = new AbortController()
    let { screenX: x, screenY: y } = event
    let moving = false
    addEventListener('pointermove', event => {
      const by = [event.screenX - x, event.screenY - y]
      if (!moving && Math.hypot(...by) < 5) return
      moving = skipClick = true
      ;({ screenX: x, screenY: y } = event)
      deck.picture.panBy(...by)
    }, { signal: abort.signal })
    for (const name of ['pointerup', 'pointercancel']) addEventListener(name, () => abort.abort(), { signal: abort.signal })
  })
  // A click that only closes a menu does nothing else.
  let skipClick = false
  document.addEventListener('pointerdown', () => { skipClick = !!document.querySelector('.menu') }, true)

  let rolled = 0
  document.addEventListener('wheel', event => {
    if (!deck.item || event.ctrlKey || dialogOpen() || event.target.closest('.drawer, .menu')) return
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    rolled += event.deltaY * (event.deltaMode ? 30 : 1)
    const steps = Math.trunc(rolled / 12)
    if (!steps) return
    rolled -= steps * 12
    deck.setVolume(deck.sound.settings.volume - Math.max(-5, Math.min(5, steps)) * 0.01)
  }, { passive: true })

  screen.addEventListener('contextmenu', event => {
    const go = (glyph, label, name) => ({ icon: glyph, label, run: act(name) })
    const { item } = deck
    showMenu(event, 'Player', item ? [
      go(deck.playing ? 'pause' : 'play', deck.playing ? 'Pause' : 'Play', 'play'),
      go('stop', 'Stop', 'stop'),
      go('clock', 'Go to a time', 'goto'),
      go('bookmark', 'Add a bookmark', 'bookmark'),
      go('loop', `Repeat: ${LOOPS[deck.list.loop].toLowerCase()}`, 'loop'),
      null,
      ...(deck.music ? [go('note', 'Next visualiser', 'visual')] : [go('camera', 'Save a snapshot', 'snapshot'), go('turn', 'Turn the picture', 'rotate')]),
      go('record', deck.recordFrom === null ? 'Record a part' : 'Stop recording', 'record'),
      null,
      go('sound', 'Sound', 'effectsAudio'),
      go('picture', deck.music ? 'Visuals' : 'Picture', 'effectsVideo'),
      go('subtitles', 'Subtitles', 'effectsSubtitles'),
      go('info', 'About this file', 'info'),
      null,
      go('small', 'Small window on top', 'miniWindow'),
      go(deck.fullscreen ? 'shrink' : 'full', deck.fullscreen ? 'Leave full screen' : 'Full screen', 'fullscreen'),
      null,
      go('folder', 'Show in Finder', 'show'),
      go('plus', 'Open files', 'open'),
      go('keys', 'Keyboard', 'help')
    ] : [go('plus', 'Open files', 'open'), go('recent', 'Recent files', 'recent'), go('keys', 'Keyboard', 'help')])
  })

  item()
  state()
  showWindow()
}

export function askTime (deck) {
  return showDialog('goto', close => {
    const problem = h('p', { class: 'hint', role: 'status' }, 'Such as 1:30 or 1:02:03')
    const field = h('input', { type: 'text', value: clock(deck.at, deck.duration), autocomplete: 'off', spellcheck: false, 'aria-label': 'Time' })
    const send = event => {
      event.preventDefault()
      const at = readClock(field.value)
      if (at === null || at > deck.duration) {
        problem.textContent = at === null ? 'Write a time such as 1:30' : `This ends at ${clock(deck.duration)}`
        field.classList.add('wrong')
        return play(field, { transform: ['none', 'translateX(-5px)', 'translateX(5px)', 'none'] }, { duration: 220 })
      }
      close()
      deck.go(at)
    }
    queueMicrotask(() => field.select())
    return [h('form', { onsubmit: send },
      h('div', { class: 'dialog-body' }, h('h2', {}, 'Go to a time'), h('label', { class: 'field' }, field), problem),
      h('div', { class: 'dialog-foot' }, h('span', { class: 'push' }), button('Cancel', { onclick: () => close() }), h('button', { type: 'submit', class: 'button main' }, 'Go')))]
  })
}
