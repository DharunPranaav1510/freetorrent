// The kit page. Each part is made by the app's own kit.js, and the code shown
// beside it is the code that made it.

import { alertBox, button, h, icon, ICONS, pop, toast } from '../../src/ui/kit.js'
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
    'The wave of upright cells is Undertow’s own shape: the icon, the piece map and the empty window all use it.'
  ].map(text => h('li', {}, icon('tick', 14, 2), h('span', {}, text)))))

const SHOW = {
  type: name => h('span', { class: 'letters', style: `font-size: var(${name})` }, 'Aa 12'),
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

section('icons', 'Icons', 'Thin lines with round ends, drawn on a 16 px square. 15 px in buttons, 16 px in marks. Click one to copy its code. New ones go in ICONS in kit.js.',
  h('div', { class: 'icons' }, Object.keys(ICONS).map(name => h('button', { type: 'button', onclick: event => { pop(event.currentTarget.firstChild); copy(`icon('${name}')`) } }, icon(name, 20, 1.5), name))))

for (const { id, title, words, parts } of PARTS) section(id, title, words, h('div', { class: 'parts' }, parts.map(showPart)))



section('movement', 'Movement', 'It answers something you did, or shows that something changed. Point at a line to see it.', ...groups(['motion']))

const SCENES = [['list', 'Every status'], ['open', 'Open torrent'], ['empty', 'Empty window'], ['drop', 'Dropping a file'], ['add', 'Add'], ['wrong', 'Wrong link'], ['confirm', 'Confirm'], ['full', 'Not enough space'], ['remove', 'Remove'], ['kept', 'Downloaded'], ['settings', 'Settings']]
let scene = 'list'
const frame = h('iframe', { title: 'Undertow with sample torrents' })
const stage = h('div', { class: 'stage' }, frame)
const reload = () => {
  const next = h('iframe', { title: frame.title, src: `app.html#${scene}${document.documentElement.classList.contains('dark') ? ',dark' : ''}` })
  stage.replaceChildren(next)
}
const choose = (list, chosen) => list.forEach(el => el.setAttribute('aria-pressed', el === chosen))
const sceneButtons = SCENES.map(([id, label]) => button(label, {
  class: 'small',
  'aria-pressed': id === scene,
  onclick: event => {
    scene = id
    choose(sceneButtons, event.currentTarget)
    reload()
  }
}))
section('screens', 'Whole screens', 'The real window with sample torrents, so you can press everything. Check new work here in both sizes and both themes.',
  h('div', { class: 'scenes' }, sceneButtons),
  h('div', { class: 'scenes' }, h('label', { class: 'dark-switch', style: 'margin: 0; padding: 0; gap: 10px' }, h('input', { type: 'checkbox', class: 'switch', role: 'switch', onchange: event => stage.classList.toggle('small', event.target.checked) }), 'Smallest window')),
  stage)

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
    'It is right in the light and the dark theme.',
    'A new shared part is added to this kit, and npm test passes.'
  ].map(text => h('li', {}, icon('tick', 14, 2), h('span', {}, text)))))

// ---------------------------------------------------------------------------

document.getElementById('dark').addEventListener('change', event => {
  document.documentElement.classList.toggle('dark', event.target.checked)
  showValues()
  reload()
})
const seen = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue
    for (const link of links.querySelectorAll('a')) link.toggleAttribute('aria-current', link.hash === `#${target.id}`)
  }
}, { rootMargin: '-20% 0px -75% 0px' })
document.querySelectorAll('section').forEach(el => seen.observe(el))
showValues()
reload()
if (location.hash) document.querySelector(location.hash)?.scrollIntoView()
