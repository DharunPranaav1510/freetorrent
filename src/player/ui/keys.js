// Single-key shortcuts, close to VLC's. The help sheet is made from the same
// table, so it can't drift from what the keys really do.

import { button, closeMenu, dialogOpen, h, showDialog } from '/ui/kit.js'

const LEFT = '←'
const RIGHT = '→'

/** Each line: what the help sheet shows, what it does, and the keys with their action. */
const SHEET = [
  ['Playing', [
    ['Space', 'Play or pause', { ' ': 'play', 'Meta+p': 'play' }],
    ['S', 'Stop', { s: 'stop' }],
    ['P  N', 'Previous, next', { p: 'previous', n: 'next', 'Meta+ArrowLeft': 'previous', 'Meta+ArrowRight': 'next' }],
    [`${LEFT}  ${RIGHT}`, '10 seconds', { ArrowLeft: 'back10', ArrowRight: 'forward10', 'Alt+ArrowLeft': 'back10', 'Alt+ArrowRight': 'forward10', 'Alt+Meta+ArrowLeft': 'back10', 'Alt+Meta+ArrowRight': 'forward10' }],
    [`⇧${LEFT}  ⇧${RIGHT}`, '3 seconds', { 'Shift+ArrowLeft': 'back3', 'Shift+ArrowRight': 'forward3', 'Ctrl+Meta+ArrowLeft': 'back3', 'Ctrl+Meta+ArrowRight': 'forward3' }],
    [`⇧⌘${LEFT}  ⇧⌘${RIGHT}`, '1 minute', { 'Shift+Meta+ArrowLeft': 'back60', 'Shift+Meta+ArrowRight': 'forward60', 'Ctrl+ArrowLeft': 'back60', 'Ctrl+ArrowRight': 'forward60' }],
    [`⌥⇧⌘${LEFT}  ⌥⇧⌘${RIGHT}`, '5 minutes', { 'Alt+Shift+Meta+ArrowLeft': 'back300', 'Alt+Shift+Meta+ArrowRight': 'forward300', 'Ctrl+Alt+ArrowLeft': 'back300', 'Ctrl+Alt+ArrowRight': 'forward300' }],
    ['⇧E  E', 'One frame back, one on', { e: 'frame', 'Shift+e': 'frameBack' }],
    ['−  +', 'Slower, faster. With ⌘ too', { '-': 'slower', '+': 'faster', 'Meta+-': 'slower', 'Meta++': 'faster', 'Meta+=': 'faster' }],
    ['[  ]', 'Slower, faster in small steps', { '[': 'slowerFine', ']': 'fasterFine' }],
    ['=', 'Normal speed', { '=': 'normalSpeed' }],
    ['⇧P  ⇧N', 'Previous, next chapter', { 'Shift+p': 'previousChapter', 'Shift+n': 'nextChapter' }],
    ['L  R', 'Repeat, shuffle', { l: 'loop', r: 'shuffle' }],
    ['⇧L', 'Repeat a part: start, end, off', { 'Shift+l': 'loopAB' }],
    ['⇧B', 'Add a bookmark', { 'Shift+b': 'bookmark' }],
    ['T', 'Show the time', { t: 'time' }],
    ['⌘J', 'Go to a time', { 'Meta+j': 'goto' }]
  ]],
  ['Sound', [
    ['↑  ↓', 'Volume. The scroll wheel works too', { ArrowUp: 'volumeUp', ArrowDown: 'volumeDown', 'Meta+ArrowUp': 'volumeUp', 'Meta+ArrowDown': 'volumeDown' }],
    ['M', 'Sound off or on', { m: 'mute', 'Alt+Meta+ArrowDown': 'mute' }],
    ['B', 'Next sound track', { b: 'audioTrack' }],
    ['⇧A', 'Next speakers', { 'Shift+a': 'nextOutput' }],
    ['J  K', 'Sound earlier, later', { j: 'audioDelayDown', k: 'audioDelayUp' }]
  ]],
  ['Subtitles', [
    ['V', 'Next subtitles', { v: 'subtitleTrack' }],
    ['⇧V', 'Subtitles off', { 'Shift+v': 'subtitleTracksOff' }],
    ['G  H', 'Subtitles earlier, later', { g: 'subtitleDelayDown', h: 'subtitleDelayUp' }],
    ['⇧G  ⇧H', 'Previous, next line', { 'Shift+g': 'previousLine', 'Shift+h': 'nextLine' }],
    [',  .', 'Smaller, bigger', { ',': 'subtitleSmaller', '.': 'subtitleBigger' }]
  ]],
  ['Picture', [
    ['A', 'Shape', { a: 'aspect' }],
    ['C', 'Crop', { c: 'crop' }],
    ['Z  ⇧Z', 'Zoom in, out', { z: 'zoomIn', 'Shift+z': 'zoomOut' }],
    ['O', 'Turn', { o: 'rotate' }],
    ['D', 'Deinterlace', { d: 'deinterlace' }],
    ['⇧S', 'Save a snapshot', { 'Shift+s': 'snapshot' }],
    ['⇧R', 'Record a part: start, stop', { 'Shift+r': 'record' }],
    ['⇧C', 'Next visualiser', { 'Shift+c': 'visual' }]
  ]],
  ['Window', [
    ['F', 'Full screen', { f: 'fullscreen', 'Meta+f': 'fullscreen', F11: 'fullscreen' }],
    ['W', 'Small window on top', { w: 'miniWindow' }],
    ['U', 'Stay on top', { u: 'onTop' }],
    ['Q', 'Playlist', { q: 'playlist' }],
    ['X', 'Sound settings', { x: 'effectsAudio' }],
    ['Y', 'Picture settings', { y: 'effectsVideo' }],
    ['I', 'About this file', { i: 'info' }],
    ['?', 'This list', { '?': 'help' }]
  ]]
]

const KEYS = Object.assign({}, ...SHEET.flatMap(([, lines]) => lines.map(([, , keys]) => keys)))

function nameOf (event) {
  const single = event.key.length === 1
  // A capital letter says Shift by itself, and "+" or "?" may need it to be typed at all.
  const mods = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && (!single || /[a-z]/i.test(event.key)) && 'Shift', event.metaKey && 'Meta'].filter(Boolean)
  return [...mods, single ? event.key.toLowerCase() : event.key].join('+')
}

const MOVES = /^(Arrow|Page|Home$|End$)/

export function listenToKeys (deck, { escape }) {
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || dialogOpen()) return
    const { target, key } = event
    if (target.matches('input:not([type="range"], [type="checkbox"], [type="color"]), textarea, select') || target.closest('.menu')) return
    if (target.matches('[type="range"]') && MOVES.test(key) && !event.metaKey && !event.ctrlKey) return
    if (target.matches('[role="tab"]') && MOVES.test(key)) return
    if ((key === ' ' || key === 'Enter') && target.matches('button, [type="checkbox"], [type="color"], [role="option"]')) return
    if (key === 'Escape') return escape()
    const action = KEYS[nameOf(event)]
    if (!action) return
    event.preventDefault()
    if (event.repeat && !/^(back|forward|frame|volume|zoom|slower|faster|audioDelay|subtitleDelay)/.test(action)) return
    deck.act(action)
  })
}

export function showKeys () {
  closeMenu()
  showDialog('keys-sheet', close => [
    h('div', { class: 'dialog-body' }, h('h2', {}, 'Keyboard'),
      h('div', { class: 'keys' }, SHEET.map(([title, lines]) => h('section', {}, h('h3', {}, title),
        h('dl', {}, lines.map(([keys, does]) => h('div', {}, h('dt', {}, keys.split('  ').map(key => h('kbd', {}, key))), h('dd', {}, does)))))))),
    h('div', { class: 'dialog-foot' }, h('span', { class: 'push' }), button('Done', { class: 'main', autofocus: true, onclick: () => close() }))
  ])
}
