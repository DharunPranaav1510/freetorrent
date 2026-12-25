// Starts the player's window and connects its parts to the app: files that are
// dropped or opened, the menu, the media keys and the things it remembers.

import './icons.js'
import { alertBox, icon, logo, showMenu, toast } from '/ui/kit.js'
import { askTime, buildControls } from './controls.js'
import { Deck, ask } from './deck.js'
import { clock, titleOf } from './format-time.js'
import { listenToKeys, showKeys } from './keys.js'
import { buildDrawer } from './panels.js'
import { recentChoices } from './playlist-view.js'
import { buildEmpty, buildFilm, buildMusic } from './views.js'

const $ = id => document.getElementById(id)
$('brand').prepend(logo())

const deck = new Deck({ video: $('video'), stage: $('stage'), glow: $('glow'), canvas: $('visual') })
buildMusic(deck)
buildEmpty(deck)
const drawer = buildDrawer(deck)
buildControls(deck, drawer)
listenToKeys(deck, {
  escape () {
    if (drawer.tab) drawer.close()
    else if (deck.toFull ?? deck.fullscreen) deck.act('fullscreen')
  }
})
new ResizeObserver(() => {
  deck.picture.layout()
  deck.subtitles.resize()
}).observe($('stage'))
buildFilm(deck, drawer)

deck.on('panel', id => id ? drawer.toggle(id) : drawer.close())
deck.on('ask', what => {
  if (what === 'goto') askTime(deck)
  if (what === 'help') showKeys()
  if (what === 'recent') {
    if (deck.recent.length) showMenu({ clientX: innerWidth / 2 - 100, clientY: 70, preventDefault () {} }, 'Recent files', recentChoices(deck))
    else deck.say('No recent files yet', 'recent')
  }
})
deck.on('resumed', at => toast('recent', `Carried on at ${clock(at, deck.duration)}`, { label: 'Start over', run: () => deck.go(0) }))
deck.on('saved', ({ icon: glyph, text, show }) => toast(glyph, text, { label: 'Show', run: () => ask(show).catch(err => deck.problem(err)) }))

// Media keys and the system's own "now playing" --------------------------------

const { mediaSession } = navigator
let cover = ''
for (const [name, run] of Object.entries({
  play: () => { if (!deck.playing) deck.act('play') },
  pause: () => { if (deck.playing) deck.act('play') },
  stop: () => deck.act('stop'),
  previoustrack: () => deck.act('previous'),
  nexttrack: () => deck.act('next'),
  seekbackward: ({ seekOffset }) => deck.jump(-(seekOffset || 10)),
  seekforward: ({ seekOffset }) => deck.jump(seekOffset || 10),
  seekto: ({ seekTime }) => deck.go(seekTime)
})) mediaSession.setActionHandler(name, run)
deck.on('item', async () => {
  const { item } = deck
  URL.revokeObjectURL(cover)
  cover = ''
  if (!item) { mediaSession.metadata = null; return }
  const words = { title: titleOf(item), artist: item.tags?.artist ?? '', album: item.tags?.album ?? '' }
  mediaSession.metadata = new MediaMetadata(words)
  if (!item.cover) return
  const picture = await fetch(`/media/${item.id}/cover`).then(answer => answer.ok ? answer.blob() : null, () => null)
  if (!picture || deck.item !== item) return
  cover = URL.createObjectURL(picture)
  mediaSession.metadata = new MediaMetadata({ ...words, artwork: [{ src: cover, type: picture.type }] })
})
deck.on('report', () => {
  mediaSession.playbackState = !deck.item ? 'none' : deck.playing ? 'playing' : 'paused'
  if (deck.duration) mediaSession.setPositionState({ duration: deck.duration, position: Math.min(deck.at, deck.duration), playbackRate: deck.rate })
})

// Dropped files ----------------------------------------------------------------

const drop = $('drop')
drop.querySelector('.mark').append(icon('down', 26, 2))
const isFiles = event => event.dataTransfer?.types.includes('Files')
document.addEventListener('dragenter', event => {
  if (!isFiles(event)) return
  event.preventDefault()
  drop.querySelector('b').textContent = deck.item ? 'Drop to play, or on the panel to add' : 'Drop to play'
  drop.hidden = false
})
document.addEventListener('dragover', event => {
  event.preventDefault()
  event.dataTransfer.dropEffect = 'copy'
})
document.addEventListener('dragleave', event => { if (!event.relatedTarget) drop.hidden = true })
document.addEventListener('drop', async event => {
  event.preventDefault()
  drop.hidden = true
  const add = drawer.tab === 'playlist' && event.clientX > innerWidth - $('drawer').offsetWidth - 12
  // A FileList can’t be passed on, a plain list can. The app sorts films from
  // subtitles, and answers with a message of its own.
  const answer = await window.undertow.drop([...event.dataTransfer.files], add)
  if (!answer?.ok) alertBox('That couldn’t be opened', answer?.message || 'It isn’t a film or music.')
})

// Messages from the app --------------------------------------------------------

const early = []
let started = false
function take (message) {
  if (!started) return early.push(message)
  switch (message.type) {
    case 'open': return deck.replace(message.items, message)
    case 'enqueue': return deck.add(message.items)
    case 'command': return deck.act(message.name, message.value)
    case 'subs': return deck.addSubFiles(message.id, message.subFiles)
    case 'length': return deck.setLength(message.id, message.duration)
    case 'problem': return alertBox('Not everything could be opened', message.message)
    case 'window':
      deck.fullscreen = message.fullscreen
      deck.onTop = message.onTop
      return deck.emit('window')
  }
}
window.undertow.listen(take)
ask('hello').then(({ items, start, prefs, recent }) => {
  deck.start(prefs, recent)
  started = true
  if (items?.length && !early.some(message => message.type === 'open')) deck.replace(items, { start })
  early.forEach(take)
}, err => alertBox('Undertow couldn’t start the player', err.message))
