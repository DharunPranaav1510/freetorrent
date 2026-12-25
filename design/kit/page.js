// The kit page. Each part is made by the app's own kit.js, and the code shown
// beside it is the code that made it.

import { alertBox, BADGE, button, h, icon, ICONS, logo, pop, toast } from '../../src/ui/kit.js'
import { startWave } from '../../src/ui/wave.js'
import { codeOf, PARTS } from './parts.js'
import { TOKENS } from './tokens.js'

const main = document.getElementById('main')
const links = document.getElementById('links')

function section (id, title, words, ...children) {
  main.append(h('section', { id }, h('h2', {}, title), h('p', {}, words), ...children))
  links.append(h('li', {}, h('a', { href: `#${id}` }, title)))
}

const copy = text => navigator.clipboard.writeText(text).then(() => toast('link', `Copied ${text}`), () => alertBox('Couldn’t copy that', 'Your browser didn’t allow it.'))

/** One part: what it looks like, when to use it, and the code for it. */
const showPart = ({ name, when, make }) => h('div', { class: 'part' },
  h('div', { class: 'live' }, make()),
  h('div', {}, h('strong', {}, name), h('span', { class: 'when' }, when)),
  h('pre', {}, codeOf(make)))

// ---------------------------------------------------------------------------

section('logo', 'Logo', 'A U that a wave cuts in two: the part above the water stands still, the part below is pulled along. That is an undertow.',
  h('div', { class: 'logos' },
    h('div', {}, h('img', { src: BADGE, alt: 'The app icon', width: 132, height: 132 })),
    h('div', {}, h('span', { class: 'brand big' }, logo(44), 'Undertow')),
    h('div', { class: 'dark' }, h('span', { class: 'brand big' }, logo(44), 'Undertow'))),
  h('ul', { class: 'rules' }, [
    'The icon stands for the app: in the Dock, in Finder and in alerts. Don’t put it in a top bar.',
    'The orange sign with the name stands at the start of a window’s top bar, once: h(\'h1\', { class: \'brand\' }, logo(), \'Undertow\').',
    'Always orange, or white on orange. Never outlined, tilted, stretched or with a shadow.',
    'Keep it at least 16 px high, with half its width free around it.',
    'To change it, edit LOGO in kit.js and run npx electron design/brand/make.js. That draws every icon file again.'
  ].map(text => h('li', {}, icon('tick'), h('span', {}, text)))))

section('identity', 'Identity', 'Bright, calm and compact. A carefully made Mac app for everyone, not a tool for developers.',
  h('div', { class: 'share', role: 'img', 'aria-label': 'Mostly white, a little grey, a small strip of orange, and a sliver of green, yellow and red' },
    h('div', { class: 'white' }, 'White does most of the work'),
    h('div', { class: 'grey' }),
    h('div', { class: 'orange' }),
    h('div', { class: 'rest' }, h('i'), h('i'), h('i'))),
  h('p', { class: 'key' }, 'Roughly how much of a window each colour covers. If everything is orange, nothing is.'),
  h('ul', { class: 'rules' }, [
    'Orange marks what you can do next, what is chosen, and what is moving.',
    'Colour sits in shapes. Words stay dark or grey.',
    'Lines before boxes. Only things that float have a shadow.',
    'Compact rows, one line of facts each. More appears when you open one.',
    'The wave of upright cells is Undertow’s own pattern: the piece map and the empty windows use it.'
  ].map(text => h('li', {}, icon('tick'), h('span', {}, text)))))

const LETTERS = [
  ['--size', name => `font-size: var(${name})`],
  ['--t-', name => `font: var(${name})`],
  ['--font', name => `font-family: var(${name})`],
  ['--tight', name => `letter-spacing: var(${name})`]
]
const SHOW = {
  type: name => h('span', { class: 'letters', style: LETTERS.find(([start]) => name.startsWith(start))[1](name) }, 'Aa 12'),
  space: name => h('span', { class: 'ruler', style: `width: var(${name})` }),
  corner: name => h('span', { class: 'corner', style: `border-radius: var(${name})` }),
  depth: name => h('span', { class: 'lift', style: `box-shadow: var(${name})` }),
  motion: name => h('span', { class: 'mover', style: `transition: transform var(${name})` })
}
const values = []
const tokenTable = ({ group, note, kind, tokens }, i, all) => [
  all.length > 1 ? h('h3', {}, group) : null,
  h('p', {}, note),
  h('table', { class: 'names' }, h('tbody', {}, tokens.map(([name, use]) => {
    const value = h('td')
    values.push([name, value])
    return h('tr', {},
      h('td', {}, kind ? SHOW[kind](name) : h('span', { class: 'chip', style: `background: var(${name})` })),
      h('td', {}, h('button', { type: 'button', class: 'link', title: 'Copy', onclick: () => copy(`var(${name})`) }, name)),
      value,
      h('td', {}, use))
  })))
]
const showValues = () => {
  const style = getComputedStyle(document.documentElement)
  for (const [name, cell] of values) cell.textContent = style.getPropertyValue(name)
}
const groups = kinds => TOKENS.filter(one => kinds.includes(one.kind)).flatMap(tokenTable)

section('colour', 'Colour', 'Use these names, never a colour of your own. Click one to copy it.', ...groups([undefined]))
section('lettering', 'Lettering', 'Numbers have a steady width, so they don’t jump about while they change.', ...groups(['type']))
section('shape', 'Space and shape', 'Everything sits on the same few steps.', ...groups(['space', 'corner', 'depth']))

section('icons', 'Icons', 'Thin lines with round ends, drawn on a 16 px square. 16 px, or 12 px beside words, and the line is always 1.5 px. Each means one thing. Click one to copy its code. New ones go in ICONS in kit.js.',
  h('div', { class: 'icons' }, Object.keys(ICONS).map(name => h('button', { type: 'button', onclick: event => { pop(event.currentTarget.firstChild); copy(`icon('${name}')`) } }, icon(name), name))))

for (const { id, title, words, parts } of PARTS) section(id, title, words, h('div', { class: 'parts' }, parts.map(showPart)))

section('movement', 'Movement', 'It answers something you did, or shows that something changed. Point at a line to see it.', ...groups(['motion']))

// The water reads its colours when it starts, so another theme needs a new one.
const pool = h('div', { class: 'pool' })
const pour = () => {
  const canvas = h('canvas', { tabIndex: 0, role: 'button', 'aria-label': 'Water to play with. Press Space to make a splash, or the arrow keys to splash along it.' })
  pool.replaceChildren(canvas)
  startWave(canvas)
}
section('water', 'Water', 'Undertow’s own shape, alive. It fills the empty window and nothing else, so it stays special. Point at it, click it, or pull it up and let go. From the keyboard, press Space or the arrow keys.',
  pool,
  h('pre', {}, "import { startWave } from './wave.js'\n\nstartWave(document.getElementById('wave'))"))

const choose = (list, chosen) => list.forEach(el => el.setAttribute('aria-pressed', el === chosen))
/** A row of small buttons, of which one is chosen. */
function choices (list, onchoose) {
  const buttons = list.map(([id, label], i) => button(label, {
    class: 'small',
    'aria-pressed': i === 0,
    onclick: event => {
      choose(buttons, event.currentTarget)
      onchoose(id)
    }
  }))
  return h('div', { class: 'scenes' }, buttons)
}
/** A window of the real app in a frame. `address` says which page to load. */
function screen (title, kind, smallest, address) {
  const stage = h('div', { class: `stage ${kind}` })
  return {
    load: () => stage.replaceChildren(h('iframe', { title, src: address() })),
    el: [
      h('div', { class: 'scenes' }, h('label', { class: 'switch-line' }, h('input', { type: 'checkbox', class: 'switch', role: 'switch', onchange: event => stage.classList.toggle(smallest, event.target.checked) }), 'Smallest window')),
      stage
    ]
  }
}

let scene = 'list'
const app = screen('Undertow with sample torrents', '', 'small', () => `app.html#${scene}${document.documentElement.classList.contains('dark') ? ',dark' : ''}`)
section('screens', 'Whole screens', 'The real window with sample torrents, so you can press everything. Check new work here in both sizes and both themes.',
  choices([['list', 'Every status'], ['open', 'Open torrent'], ['empty', 'Empty window'], ['drop', 'Dropping a file'], ['add', 'Add'], ['wrong', 'Wrong link'], ['confirm', 'Confirm'], ['full', 'Not enough space'], ['remove', 'Remove'], ['kept', 'Downloaded'], ['settings', 'Settings']], id => { scene = id; app.load() }),
  app.el)

let part = 'film'
let look = 'day'
const player = screen('Undertow’s player with a sample film', 'wide', 'tiny', () => `player.html#${part},${look}`)
section('player', 'Player', 'The real player with a drawn film, always in the dark theme. The controls take their colour from the picture, so watch them when the place changes. They hide after a moment: move the pointer over the film. DESIGN.md has the rules.',
  choices([['film', 'Film'], ['playlist', 'Playlist'], ['playback', 'Playing'], ['sound', 'Sound'], ['picture', 'Picture'], ['subtitles', 'Subtitles'], ['music', 'Music'], ['visuals', 'Visualisers'], ['empty', 'Empty window']], id => { part = id; player.load() }),
  h('p', { class: 'key' }, 'Check a new part on a white, a black and a busy film. Those are the hardest to read on.'),
  choices([['day', 'Places'], ['snow', 'White'], ['night', 'Black'], ['busy', 'Busy']], id => { look = id; player.load() }),
  player.el,
  h('h3', {}, 'Its own parts'),
  h('p', {}, 'Everything else in the player comes from kit.js.'),
  h('table', { class: 'say' },
    h('thead', {}, h('tr', {}, ['Part', 'Made with', 'Use'].map(text => h('th', { scope: 'col' }, text)))),
    h('tbody', {}, [
      ['Round button', "key('camera', 'Save a snapshot', run)", 'Any button on glass. From controls.js.'],
      ['Slider', "range({ label, min, max, step, show, input })", 'Volume, speed, picture and sound. From controls.js.'],
      ['Glass', 'class="glass"', 'Behind everything that floats over a film. One material, never a second.'],
      ['Message', "deck.say('Speed 1.5×', 'speed')", 'Says what a key or button just did. Saved files use toast().'],
      ['Picture’s colours', '--tint, --tint-ink, --tint-soft', 'What is chosen or moving. They glide, so never copy the value.']
    ].map(line => h('tr', {}, line.map((text, i) => h('td', {}, i === 1 ? h('code', {}, text) : text)))))))

section('words', 'Words', 'Plain words, as you would say them to a friend who has never used a torrent.',
  h('table', { class: 'say' },
    h('thead', {}, h('tr', {}, ['Say', 'Not', 'Because'].map(text => h('th', { scope: 'col' }, text)))),
    h('tbody', {}, [
      ['Couldn’t add that torrent', 'Error: invalid infohash', 'Say what didn’t happen, then what to do about it.'],
      ['Move files to Trash', 'Delete', 'A button says exactly what it does.'],
      ['Finding the file list', 'Fetching metadata', 'No words from the inside of the app.'],
      ['Downloading, 2 min left', 'Downloading… 2m', 'Whole words. No dots to show that something is busy.'],
      ['3.9 GB of 5.9 GB, 66%', '66.27%', 'Always rounded down, so nothing is finished early.'],
      ['Nothing downloading', 'No data', 'An empty place says what it is, and what to do next.'],
      ['Settings', 'SETTINGS or App Settings', 'Capital at the start only.']
    ].map(line => h('tr', {}, line.map(text => h('td', {}, text)))))))

section('checks', 'Before you call it done', 'For every new screen or part, whoever builds it.',
  h('ul', { class: 'rules' }, [
    'It is made from kit.js and the names in theme.css. No colours of its own.',
    'At most one orange button, and it is the next step.',
    'It works at 620 by 420 px, with a very long name, and with nothing in it.',
    'Every state is designed: empty, busy, wrong, finished, not possible.',
    'You can do it all from the keyboard and see where you are. Escape closes what is open.',
    'Icon buttons have a title and a label. Colour is never the only sign.',
    'It moves only when something changed, and not at all with Reduce Motion.',
    'It is right in the light and the dark theme. In the player, on a white, a black and a busy film.',
    'A new shared part is added to this kit, and npm test passes.'
  ].map(text => h('li', {}, icon('tick'), h('span', {}, text)))))

// ---------------------------------------------------------------------------

document.getElementById('dark').addEventListener('change', event => {
  document.documentElement.classList.toggle('dark', event.target.checked)
  showValues()
  pour()
  app.load()
})
const seen = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue
    for (const link of links.querySelectorAll('a')) link.toggleAttribute('aria-current', link.hash === `#${target.id}`)
  }
}, { rootMargin: '-20% 0px -75% 0px' })
document.querySelectorAll('section').forEach(el => seen.observe(el))
showValues()
pour()
app.load()
// Films are more work to draw, so the player waits until someone comes near.
new IntersectionObserver((entries, watch) => {
  if (!entries.some(entry => entry.isIntersecting)) return
  watch.disconnect()
  player.load()
}, { rootMargin: '400px' }).observe(player.el[1])
if (location.hash) document.querySelector(location.hash)?.scrollIntoView()
