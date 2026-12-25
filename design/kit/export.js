// Writes the design system as plain files, for the Design System page on claude.ai.
// Run it with: node design/kit/export.js <folder>
// Everything comes from the app's own styles and scripts, and parts.js, so nothing is
// written down twice.

import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LOGO } from '../../src/ui/kit.js'
import { codeOf, PARTS } from './parts.js'
import { TOKENS } from './tokens.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const out = process.argv[2]
if (!out) throw new Error('Say which folder to write to: node design/kit/export.js <folder>')
const read = file => fs.readFile(path.join(root, file), 'utf8')
const write = async (file, text) => {
  await fs.mkdir(path.dirname(path.join(out, file)), { recursive: true })
  await fs.writeFile(path.join(out, file), text)
}

const [theme, app, kit, badge, guide, wave, player, icons] = await Promise.all(['src/ui/theme.css', 'src/ui/app.css', 'src/ui/kit.js', 'src/ui/icon.svg', 'DESIGN.md', 'src/ui/wave.js', 'src/player/ui/player.css', 'src/player/ui/icons.js'].map(read))
const block = selector => theme.match(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')} \\{([\\s\\S]*?)\\n\\}\\n`))[0]
const values = text => new Map([...text.replace(/\/\*.*?\*\//g, '').matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]))
const light = values(block(':root'))
const dark = values(block('.dark'))

// ---------------------------------------------------------------------------
// Names and values

const from = (...groups) => TOKENS.filter(({ group }) => groups.includes(group)).flatMap(({ tokens }) => tokens).map(([name, usage]) => [name.slice(2), usage])
/** A name that only points to another one, such as --gap to --s2, gets that one's value. */
const solid = (map, name) => {
  const value = map.get(name) ?? light.get(name)
  const [, other] = value.match(/^var\(--([\w-]+)\)$/) ?? []
  return other ? solid(map, other) : value
}
const both = ([name, usage]) => ({ name, value: { light: solid(light, name), dark: solid(dark, name) }, usage })
const one = ([name, usage]) => ({ name, value: solid(light, name), usage })
const style = (name, weight, lineHeight, letterSpacing, sample) => ({ name: `text-${name}`, fontSize: solid(light, `size-${name}`), lineHeight, fontWeight: weight, letterSpacing, sample, usage: from('Lettering').find(([key]) => key === `size-${name}`)[1] })
const tokens = {
  name: 'Undertow',
  version: 1,
  color: { themes: [{ id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }], tokens: from('Surfaces', 'Orange', 'Words', 'Meaning').map(both) },
  type: {
    fonts: [],
    families: { system: '-apple-system, "SF Pro Text", system-ui, "Inter", sans-serif' },
    groups: [{
      name: 'Undertow',
      family: 'system',
      styles: [
        style('hero', 700, '26px', '-0.02em', 'Nothing downloading'),
        style('title', 700, '20px', '-0.02em', 'Add a torrent'),
        style('app', 700, '20px', '-0.02em', 'Undertow'),
        style('body', 400, '18px', '-0.005em', 'debian-13-netinst.iso'),
        style('small', 400, '16px', '-0.005em', 'Downloading, 2 min left, from 42 seeders')
      ]
    }]
  },
  spacing: { tokens: from('Space', 'Heights').map(one) },
  radius: { tokens: from('Corners').map(one) },
  shadow: { tokens: from('Depth').map(both) }
}
await write('tokens.json', JSON.stringify(tokens, null, 1))

// What the page declares from tokens.json is left out here, so there is one source.
const declared = new Set([tokens.color, tokens.spacing, tokens.radius, tokens.shadow].flatMap(family => family.tokens.map(token => token.name)))
const rest = map => [...map].filter(([name]) => !declared.has(name)).map(([name, value]) => `  --${name}: ${value};`).join('\n')
const css = theme
  .replace(block(':root'), () => `\n:root {\n${rest(light)}\n}\n`)
  .replace(block('.dark'), () => '\n[data-theme="dark"] { color-scheme: dark; }\n')
  .replaceAll('.dark ', '[data-theme="dark"] ')
await write('components/bundle.css', `${css}\n${app}`)

// ---------------------------------------------------------------------------
// Parts

const offered = [...kit.matchAll(/^export (?:const|let|function) (\w+)/gm)].map(([, name]) => name)
const picture = `data:image/svg+xml;base64,${Buffer.from(badge).toString('base64')}`

// Dialogs and menus can't float in a small preview, so there they stand still.
const STILL = {
  Dialog: `h('dialog', { open: true, style: 'position: static; margin: 0' },
  h('div', { class: 'dialog-body' }, h('h2', {}, 'Add a torrent'), h('label', { class: 'field' }, 'Magnet link', h('input', { type: 'text', placeholder: 'magnet:?' }))),
  h('div', { class: 'dialog-foot' }, h('span', { class: 'push' }), button('Cancel'), button('Continue', { class: 'main' })))`,
  Alert: `h('dialog', { open: true, class: 'alert', style: 'position: static; margin: 0' },
  h('div', { class: 'dialog-body' }, h('img', { class: 'badge', src: BADGE, alt: '' }), h('h2', {}, 'Remove from the list?'), h('p', { class: 'sub' }, 'debian-13-netinst.iso'),
    h('div', { class: 'stack' }, button('Keep files', { class: 'main' }), button('Move files to Trash', { class: 'danger' }), button('Cancel'))))`,
  Menu: `h('div', { class: 'menu', style: 'position: static' }, h('button', { type: 'button' }, icon('pause'), 'Pause'), h('button', { type: 'button', class: 'is-hover' }, icon('folder'), 'Show in Finder'), h('button', { type: 'button' }, icon('link'), 'Copy magnet link'), h('hr'), h('button', { type: 'button' }, icon('remove'), 'Remove'))`,
  Message: `h('div', { class: 'toast' }, h('span', { class: 'mark' }, icon('tick', 12)), h('span', { class: 'cut' }, 'Finished: debian-13-netinst.iso'), h('button', { type: 'button', class: 'link' }, 'Show'))`
}
const HEIGHTS = { Choices: 60, SearchField: 60, Dialog: 210, Alert: 290, Menu: 150, SettingsGroup: 170, WrongField: 110, Field: 90, Message: 70, Warning: 70 }

const row = (state, glyph, name, width, words, amount, speeds = '') => `h('li', { class: 'row', 'data-status': '${state}', style: 'list-style: none' },
  h('span', { class: 'mark' }, icon('${glyph}')),
  h('div', {},
    h('div', { class: 'head' }, h('button', { type: 'button', class: 'name' }, icon('arrow', 12), h('span', { class: 'cut' }, '${name}')),
      h('div', { class: 'tools' }, ${['pause', 'folder', 'remove'].map(name => `h('button', { type: 'button', class: 'tool', 'aria-label': '${name}' }, icon('${state === 'paused' && name === 'pause' ? 'play' : name}'))`).join(', ')})),
    h('div', { class: 'bar' }, h('i', { style: '--level: ${width / 100}' })),
    h('div', { class: 'foot' }, h('span', { class: 'cut' }, '${words}'), h('span', { class: 'numbers' }, h('span', {}, '${amount}')${speeds}))))`
const speed = (way, amount) => `, h('span', { class: 'speed ${way}' }, icon('${way}', 12), '${amount}')`
const TORRENTS = {
  id: 'TorrentRow',
  group: 'Torrents',
  height: 300,
  when: 'One torrent in the list. The mark, the bar and the words change together with its status, set by `data-status` on the row. A finished one has no bar. The app makes it in `makeRow` in `src/ui/app.js`; its styles are in `src/ui/app.css`.',
  code: `[
${[
  row('downloading', 'down', 'ubuntu-26.04-desktop-arm64.iso', 64, 'Downloading, 2 min left, from 42 seeders', '3.8 GB of 5.9 GB, 64%', speed('down', '18 MB/s')),
  row('sharing', 'up', 'debian-13-netinst.iso', 56, 'Sharing with 5 leechers, sent back 412 MB of 737 MB', '737 MB', speed('up', '2.6 MB/s')),
  row('paused', 'pause', 'Blender open movies', 31, 'Paused', '3.8 GB of 12 GB, 31%'),
  row('error', 'warn', 'NASA Mars mosaics', 77, 'The disk “Photos” isn’t connected. Connect it, then try again.', '6.8 GB of 8.8 GB, 77%')
].join(',\n')}
]`
}

const WATER = {
  id: 'Water',
  group: 'Water',
  height: 250,
  when: 'Undertow’s own shape, alive. It fills the empty window and nothing else. Point at it, click it, or pull it up and let go. From the keyboard, press Space or the arrow keys. The app makes it with `startWave(canvas)` from `src/ui/wave.js`.',
  code: `h('canvas', { id: 'water', tabIndex: 0, role: 'button', 'aria-label': 'Water to play with', style: 'width: 100%; height: 220px; padding: 8px; touch-action: none' })`,
  after: "window.Undertow.startWave(document.getElementById('water'))"
}

// The player has a stylesheet of its own that sets names again, so only its own preview loads it.
const drawn = icons.match(/Object\.assign\(ICONS, (\{[\s\S]*?\n\})\)/)[1]
const round = (glyph, more = '', pixels = 18) => `h('button', { type: 'button', class: 'key ${more}', 'aria-label': '${glyph}' }, glass('${glyph}', ${pixels}))`
const slide = (kind, to) => `h('input', { type: 'range', class: 'range ${kind}', 'aria-label': '${kind || 'time'}', value: ${to}, style: '--to: ${to}%${kind ? '' : '; flex: 1'}' })`
const PLAYER = {
  id: 'PlayerControls',
  group: 'Player',
  height: 150,
  when: 'What floats over a film: one glass bar, round buttons, one filled button. Always in the dark theme. `--tint` and its family follow the picture, here a green one. The buttons are made by `key` and the sliders by `range` in `src/player/ui/controls.js`. In the app the time line is `makeSeek`, with a gap between chapters.',
  before: `<style>
.theatre { ${[...dark].map(([name, value]) => `--${name}: ${value};`).join(' ')} }
${player}
body { height: auto; overflow: visible; }
.sample { --tint: #8fbf6a; --tint-ink: #b5dc97; --tint-deep: #0c1a0a; --tint-soft: rgb(143 191 106 / 0.2); --on-tint: #0d1a08; position: static; height: auto; padding: 24px; border-radius: 10px; background: linear-gradient(#a9c987, #3f6e33); }
</style>`,
  code: `h('div', { class: 'theatre sample', style: 'width: 100%; color: var(--ink)' }, h('div', { class: 'dock glass', style: 'margin: auto' },
  h('div', { class: 'dock-time' }, h('span', { class: 'time' }, '0:25:12'), ${slide('', 28)}, h('span', { class: 'time rest' }, '−1:04:47')),
  h('div', { class: 'dock-keys' },
    h('div', { class: 'side' }, ${round('sound')}, ${slide('volume', 50)}),
    h('div', { class: 'middle' }, ${round('previous')}, ${round('pause', 'main-key', 20)}, ${round('next')}),
    h('div', { class: 'side right' }, ${round('subtitles', 'on')}, ${round('tune')}, ${round('list')}, ${round('full')}))))`,
  setup: `const drawn = ${drawn}
const glass = (name, pixels) => { ICONS[name] ??= drawn[name]; return icon(name, pixels, 1.5) }`
}

const all = [TORRENTS, WATER, PLAYER, ...PARTS.flatMap(({ title, parts }) => parts.map(({ id, when, make }) => ({
  id,
  group: title,
  when,
  height: HEIGHTS[id] || 64,
  shown: codeOf(make),
  code: STILL[id] || make.toString().replace(/^\(\) => /, '')
})))]
for (const { id, group, when, height, shown, code, before = '', setup = '', after = '' } of all) {
  await write(`components/${id}/preview.html`, `<!-- @dsCard group="${group}" height=${height} -->${before && `\n${before}`}
<div id="here" style="display: flex; flex-wrap: wrap; align-items: center; gap: var(--gap); max-width: ${id === 'TorrentRow' || id === 'Water' || id === 'PlayerControls' ? 760 : 460}px; padding: 14px"></div>
<script>
{
const { ${offered.join(', ')} } = window.Undertow${setup && `\n${setup}`}
document.getElementById('here').append(...[${code}].flat())
for (const el of document.getElementById('here').children) if (el.matches('.field, .group, .row, .notice')) el.style.cssText += 'flex: 1 1 100%; margin: 0; min-width: 0'${after && `\n${after}`}
}
</script>
`)
  await write(`components/${id}/README.md`, `${when}\n${shown ? `\n\`\`\`js\n${shown}\n\`\`\`\n` : ''}`)
}
await write('components/bundle.js', `/* @ds-bundle: ${JSON.stringify({ format: 4, namespace: 'Undertow', components: all.map(({ id }) => ({ name: id })) })} */
window.Undertow = (() => {
${kit.replace(/^export const BADGE = .*$/m, `const BADGE = '${picture}'`).replace(/^export /gm, '')}
const startWave = (() => {
${wave.replace(/^import .*\n/gm, '').replace(/^export /gm, '')}
return startWave
})()
return { ${offered.join(', ')}, startWave }
})()
`)

// ---------------------------------------------------------------------------
// The guide and the cover

await write('README.md', guide.replace(/^# .*\n+/, ''))

const high = 288
const size = 240 / 616 // The U is 616 high in kit.js.
const place = `translate(${(192 - 512 * size).toFixed(2)} ${(high / 2 - 498 * size).toFixed(2)}) scale(${size.toFixed(4)})`
const [, sea] = badge.match(/ d="([^"]+)" fill="url\(#water\)"/)
await write('components/Cover/preview.html', `<!-- @dsCard height=${high} -->
<style>
  body { margin: 0; }
  .cover { position: relative; width: 960px; height: ${high}px; background: var(--white); overflow: hidden; }
  .cover svg { position: absolute; left: 480px; top: 0; }
  .cover .field-block { fill: var(--orange); } .cover .cell { fill: var(--knob); } .cover .deep { fill: var(--orange-hover); }
  .cover .pale { fill: var(--peach); } .cover .ink { fill: var(--ink); } .cover .good { fill: var(--good); }
  .cover h1 { position: absolute; left: 32px; bottom: 58px; font-size: 88px; line-height: 0.95; font-weight: 700; letter-spacing: -0.045em; color: var(--ink); }
  .cover p { position: absolute; left: 36px; bottom: 28px; font-size: 14px; color: var(--soft); }
</style>
<div class="cover">
  <!-- blocks: --orange 384 wide, --peach, --ink and --good down the right edge
       arrangement: one slab of water with three small satellites, bleeding off the edges
       pattern: one oversized letter, the U of the logo, and the wave that cuts it, across the slab
       scales: the slab is 48 x --gap wide, the U stands 3 x --gap from its top and bottom -->
  <svg width="480" height="${high}" viewBox="0 0 480 ${high}" aria-hidden="true">
    <rect class="field-block" width="384" height="${high}"/>
    <path class="deep" transform="${place}" d="${sea}"/>
    <path class="cell" transform="${place}" d="${LOGO.join('')}"/>
    <rect class="pale" x="384" width="96" height="144"/>
    <rect class="ink" x="384" y="144" width="96" height="96"/>
    <rect class="good" x="384" y="240" width="96" height="48"/>
  </svg>
  <h1>Undertow</h1>
  <p>Bright, calm and compact.</p>
</div>
`)
console.log(`Wrote ${all.length} parts to ${out}`)
