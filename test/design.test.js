// Keeps the app to its design: DESIGN.md explains it, "npm run kit" shows it.

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { LOGO } from '../src/ui/kit.js'
import { ALLOWED, PAIRS, TOKENS } from '../design/kit/tokens.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const files = fs.readdirSync(path.join(root, 'src'), { recursive: true }).map(file => path.join('src', file))
const styles = files.filter(file => file.endsWith('.css'))
const scripts = files.filter(file => /\.(js|cjs|html)$/.test(file))
const plain = css => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\("data:[^"]*"\)/g, 'url()')

/** The names set in one block of theme.css. */
function names (selector) {
  const [, block] = plain(read('src/ui/theme.css')).match(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')} \\{([^}]*)\\}`))
  return new Map([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]))
}
const light = names(':root')
const dark = names('.dark')
const COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\(|\bokl(?:ch|ab)\(/i

function rgb (hex) {
  assert.match(hex, /^#[0-9a-f]{6}$/i)
  return [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
}
function contrast (one, two) {
  const [low, high] = [one, two].map(hex => {
    const [r, g, b] = rgb(hex).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }).sort((a, b) => a - b)
  return (high + 0.05) / (low + 0.05)
}

test('every name in theme.css is explained in design/kit/tokens.js, and the other way round', () => {
  assert.deepEqual(TOKENS.flatMap(({ tokens }) => tokens.map(([name]) => name)).sort(), [...light.keys()].sort())
})

test('the dark theme sets every colour and shadow', () => {
  const needed = [...light].filter(([, value]) => COLOUR.test(value)).map(([name]) => name)
  assert.deepEqual([...dark.keys()].sort(), needed.sort())
})

test('colours are only written down where they get a name', () => {
  for (const file of styles) {
    for (const [line] of plain(read(file)).matchAll(/[\w-]+\s*:[^;{}]+(?=[;}])/g)) {
      assert.ok(line.startsWith('--') || !COLOUR.test(line), `${file} has a colour without a name: ${line}`)
    }
  }
})

test('sizes, gaps and corners come from the scale, or say why not', () => {
  for (const file of styles) {
    const lines = read(file).split('\n')
    // In theme.css everything before this line is where the names are set.
    const start = Math.max(0, lines.findIndex(line => line.startsWith('* {')))
    lines.forEach((line, i) => {
      if (i < start || line.includes('/*') || lines[i - 1]?.includes('*/')) return
      for (const [, name, value] of plain(line).matchAll(/(?<![\w-])((?:margin|padding)(?:-[a-z-]+)?|(?:row-|column-)?gap|font-size|border-radius)\s*:\s*([^;}]+)/g)) {
        const steps = /size|radius/.test(name) ? [] : [0, 1, 2, 4, 8, 12, 16, 20, 24]
        for (const [, n] of value.matchAll(/(?<![\w.-])-?(\d*\.?\d+)px/g)) {
          assert.ok(steps.includes(Number(n)), `${file}:${i + 1} has ${name}: ${value}. Use a name from theme.css, or write beside it why it differs`)
        }
      }
    })
  }
})

test('icons are 16 px, or 12 px beside words, with the same line', () => {
  const others = ['22', '34'] // A number is written in the first, the second fills the middle of the film.
  for (const file of scripts) {
    for (const [, pixels] of read(file).matchAll(/\bicon\((?:[^(),]|\([^()]*\))+, (\w+)/g)) {
      assert.ok(['12', '16', '20', '24', 'pixels', ...others].includes(pixels), `${file} draws an icon at ${pixels} px`)
    }
  }
})

test('a window may change a shared name, but not what kind of thing it is', () => {
  const kind = value => {
    const [, other] = value.match(/^var\((--[\w-]+)\)$/) ?? []
    if (light.has(other)) return kind(light.get(other))
    const paint = COLOUR.test(value) || /color-mix|tint/.test(value)
    return paint && /\d(?:px)? /.test(value.replace(/\w+\(.*\)/g, '')) ? 'shadow' : paint ? 'colour' : 'size'
  }
  for (const file of styles.filter(file => !file.endsWith('theme.css'))) {
    for (const [, name, value] of plain(read(file)).matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
      if (light.has(name)) assert.equal(kind(value), kind(light.get(name)), `${file} gives ${name} another meaning`)
    }
  }
})

test('words follow DESIGN.md: curly quotes, no shouting, and alerts say what didn’t work', () => {
  for (const file of scripts.filter(file => /ui/.test(file))) {
    const text = read(file).replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')
    for (const [, words] of text.matchAll(/'((?:[^'\\\n]|\\.)* (?:[^'\\\n]|\\.)*)'/g)) {
      assert.ok(!/\\'|[a-z]!$/i.test(words), `${file} says ${words}`)
    }
    for (const [, title] of text.matchAll(/alertBox\('([^']+)'/g)) assert.match(title, /^Couldn’t /, `${file} has the alert “${title}”`)
  }
})

test('there is no teal or cyan', () => {
  for (const file of [...styles, ...scripts]) {
    for (const [hex] of read(file).matchAll(/(?:#|%23)[0-9a-f]{6}\b/gi)) {
      const [r, g, b] = rgb(hex.replace('%23', '#'))
      const most = Math.max(r, g, b)
      const spread = most - Math.min(r, g, b)
      if (spread < 0.15 || most === r) continue
      const hue = 60 * (most === g ? (b - r) / spread + 2 : (r - g) / spread + 4)
      assert.ok(hue < 162 || hue > 200, `${file} uses ${hex}`)
    }
  }
})

test('every name that is used has been set', () => {
  const all = [...styles, ...scripts].map(file => [file, plain(read(file))])
  const known = new Set(all.flatMap(([, text]) => [
    ...[...text.matchAll(/(--[\w-]+)\s*:/g)].map(found => found[1]),
    ...[...text.matchAll(/setProperty\(\s*['"`](--[\w-]+)/g)].map(found => found[1])
  ]))
  for (const [file, text] of all) {
    for (const [, name] of text.matchAll(/var\((--[\w-]+)/g)) assert.ok(known.has(name), `${file} uses ${name}, which isn’t set anywhere`)
  }
})

test('words and marks stand out enough, in both themes', () => {
  for (const [theme, set] of [['light', light], ['dark', dark]]) {
    for (const [mark, grounds, least] of PAIRS) {
      for (const ground of grounds) {
        const found = contrast(set.get(mark), set.get(ground))
        assert.ok(found >= least, `${mark} on ${ground} is ${found.toFixed(2)} to 1 in the ${theme} theme, and needs ${least}`)
      }
    }
  }
  for (const [mark, ground, least] of ALLOWED) {
    assert.ok(contrast(light.get(mark), light.get(ground)) >= least)
    assert.ok(contrast(dark.get(mark), dark.get(ground)) >= 4.5)
  }
})

test('DESIGN.md mentions everything kit.js offers', () => {
  const guide = read('DESIGN.md')
  for (const [, name] of read('src/ui/kit.js').matchAll(/^export (?:const|let|function) (\w+)/gm)) {
    assert.ok(guide.includes(`\`${name}`), `DESIGN.md doesn’t mention ${name}`)
  }
})

test('the icon files are drawn from the logo in kit.js', () => {
  const icon = read('assets/icon.svg')
  assert.equal(read('src/ui/icon.svg'), icon)
  assert.ok(LOGO.every(part => icon.includes(part)), 'Run: npx electron design/brand/make.js')
})

test('assets/Assets.car was made from the layers in design/brand/Undertow.icon', () => {
  const layers = createHash('sha256')
  for (const file of ['icon.json', 'Assets/sea.svg', 'Assets/u-low.svg', 'Assets/u-top.svg']) layers.update(read(`design/brand/Undertow.icon/${file}`))
  assert.equal(layers.digest('hex').slice(0, 16), '00679f9b1670bad7', 'The layers changed. Run the Icon workflow on GitHub, put its Assets.car in assets/, and write the new number here.')
})
