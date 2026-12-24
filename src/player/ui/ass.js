// Reading and rewriting ASS, the text format every subtitle reaches the window
// in. Nothing here touches the page, so tests can run it in plain Node.

const EVENT = ['layer', 'start', 'end', 'style', 'name', 'marginL', 'marginR', 'marginV', 'effect', 'text']
const BIG = '\u2060big' // Added to the name of a style's resized copy. Nobody types this character.

const seconds = clock => {
  const [h, m, s] = clock.trim().split(':').map(Number)
  return h * 3600 + m * 60 + s || 0
}

/** Turns one "Dialogue:" line into its parts, or null when it is something else. */
export function readLine (raw) {
  if (!raw.startsWith('Dialogue:')) return null
  const cells = raw.slice(9).split(',')
  if (cells.length < EVENT.length) return null
  // Only the words may have commas in them, so the rest belongs together.
  cells.push(cells.splice(EVENT.length - 1).join(','))
  const line = Object.fromEntries(EVENT.map((name, i) => [name, name === 'text' ? cells[i] : cells[i].trim()]))
  line.start = seconds(line.start)
  line.end = seconds(line.end)
  line.raw = raw
  return line.end > line.start ? line : null
}

/** Reads a file piece by piece while it is still arriving. `head` is everything
 *  before the first line of speech, and is null until that line is reached. */
export class AssReader {
  head = null
  #rest = ''

  push (text, last = false) {
    this.#rest += text
    if (this.head === null) {
      const first = this.#rest.search(/^Dialogue:/m)
      if (first < 0 && !last) return []
      this.head = first < 0 ? this.#rest : this.#rest.slice(0, first)
      this.#rest = first < 0 ? '' : this.#rest.slice(first)
    }
    const lines = this.#rest.split(/\r?\n/)
    this.#rest = last ? '' : lines.pop()
    return lines.map(readLine).filter(Boolean)
  }
}

/** The styles and drawing size a file sets up before its lines. */
export function readHead (head) {
  const styles = new Map()
  const old = /^\[V4 Styles\]/im.test(head)
  let names = []
  for (const row of head.split(/\r?\n/)) {
    if (row.startsWith('Format:') && !styles.size) names = row.slice(7).split(',').map(name => name.trim().toLowerCase())
    if (!row.startsWith('Style:')) continue
    const cells = row.slice(6).split(',').map(cell => cell.trim())
    const style = Object.fromEntries(names.map((name, i) => [name, cells[i]]))
    let align = Number(style.alignment) || 2
    // The older SSA counts differently: 5 to 7 is the top, 9 to 11 the middle.
    if (old && align > 4) align += align > 8 ? -5 : 2
    styles.set(style.name, { ...style, row, names, align })
  }
  return { styles, height: Number(/^PlayResY:\s*(\d+)/m.exec(head)?.[1]) || 288 }
}

/** SRT, VTT and the text in MP4s have no real look: FFmpeg writes them all with
 *  one style on a small drawing size of its own. Anything else was styled by a
 *  person and should look the way they made it. */
export function isPlain (head) {
  const { size } = readHead(head).styles
  return !size || (size === 1 && /^PlayResX:\s*384\s*$/m.test(head) && /^PlayResY:\s*288\s*$/m.test(head))
}

const colour = value => {
  const digits = /[0-9a-f]+/i.exec(value.replace(/^&?H/i, ''))?.[0].padStart(6, '0').slice(-6)
  return digits ? `#${digits.slice(4)}${digits.slice(2, 4)}${digits.slice(0, 2)}`.toLowerCase() : null
}

/** Splits a line's words into rows of pieces that look the same.
 *  → { align, placed, rows: [[{ text, bold, italic, underline, strike, colour }]] } */
export function readWords (text, align = 2, style = {}) {
  let look = { ...style }
  let drawing = false
  let placed = false
  const rows = [[]]
  const add = words => {
    if (words && !drawing) rows.at(-1).push({ ...look, text: words })
  }
  for (const [piece] of text.matchAll(/\\[{}]|\{[^}]*\}|\\[Nnh]|[^\\{]+|[\\{]/g)) {
    if (piece === '\\N') rows.push([])
    else if (piece === '\\n') add(' ')
    else if (piece === '\\h') add('\u00a0')
    else if (piece === '\\{' || piece === '\\}') add(piece[1])
    else if (piece[0] !== '{' || piece === '{') add(piece)
    else {
      // Changes over time can't be shown here, so only the starting look counts.
      const still = piece.slice(1, -1).replace(/\\t\((?:[^()]|\([^()]*\))*\)/g, '')
      for (const [, name, value] of still.matchAll(/\\([1-4]?[a-z]+)([^\\]*)/gi)) {
        if (name === 'i') look.italic = value.trim() === '1'
        else if (name === 'b') look.bold = value.trim() === '1' || Number(value) >= 600
        else if (name === 'u') look.underline = value.trim() === '1'
        else if (name === 's') look.strike = value.trim() === '1'
        else if (name === 'c' || name === '1c') look.colour = colour(value) ?? style.colour
        else if (name === 'an') align = Math.min(9, Math.max(1, Number(value) || align))
        else if (name === 'p') drawing = Number(value) > 0
        else if (name === 'pos' || name === 'move') placed = true
        else if (name[0] === 'r') look = { ...style }
      }
    }
  }
  return { align, placed, rows: rows.map(row => row.filter(piece => piece.text)).filter(row => row.some(piece => piece.text.trim())) }
}

const isPlaced = text => /\\(?:pos|move|i?clip|org|p[1-9])/.test(text)

/** Makes the speech in a styled file bigger or smaller and moves it up, without
 *  touching signs that were drawn to sit on top of something in the picture.
 *  Each style gets a resized copy, and only ordinary lines use the copies. */
export function resizer (head, { scale, position }) {
  if (scale === 1 && !position) return { head, line: line => line.raw }
  const { styles, height } = readHead(head)
  const up = Math.round(position / 100 * height * 0.86)
  const raise = (margin, align) => align <= 3 ? Number(margin) + up : margin
  const grown = value => Math.round(value * scale * 100) / 100
  const copies = [...styles.values()].map(style => `Style: ${style.names.map(name => {
    if (name === 'name') return style.name + BIG
    if (name === 'fontsize' || name === 'outline' || name === 'shadow') return grown(style[name])
    return name === 'marginv' ? raise(style[name], style.align) : style[name]
  }).join(',')}`)
  const last = [...styles.values()].at(-1)?.row
  return {
    head: last ? head.replace(last, () => [last, ...copies].join('\n')) : head,
    line (line) {
      const style = styles.get(line.style)
      if (!style || isPlaced(line.text)) return line.raw
      const cells = line.raw.split(',')
      cells[3] = line.style + BIG
      const align = Number(/\\an([1-9])/.exec(line.text)?.[1]) || style.align
      // A line may ask for its own height, and one moved to another edge
      // must not take the raised height of its style with it.
      const margin = Number(line.marginV) || Number(style.marginv) || 0
      if (Number(line.marginV) || align !== style.align) cells[7] = Math.max(1, raise(margin, align))
      const text = line.text.replace(/\\(fs|bord|shad)(\d+(?:\.\d+)?)/g, (all, name, size) => `\\${name}${grown(size)}`)
      return [...cells.slice(0, EVENT.length - 1), text].join(',')
    }
  }
}

const LETTERS = {
  Tamil: ['Tamil Sangam MN', 'Tamil MN', 'Noto Sans Tamil'],
  Devanagari: ['Kohinoor Devanagari', 'Devanagari Sangam MN', 'Noto Sans Devanagari'],
  Bengali: ['Kohinoor Bangla', 'Bangla Sangam MN', 'Noto Sans Bengali'],
  Telugu: ['Kohinoor Telugu', 'Telugu Sangam MN', 'Noto Sans Telugu'],
  Kannada: ['Kannada Sangam MN', 'Noto Sans Kannada'],
  Malayalam: ['Malayalam Sangam MN', 'Noto Sans Malayalam'],
  Gujarati: ['Kohinoor Gujarati', 'Gujarati Sangam MN', 'Noto Sans Gujarati'],
  Gurmukhi: ['Gurmukhi Sangam MN', 'Gurmukhi MN', 'Noto Sans Gurmukhi'],
  Sinhala: ['Sinhala Sangam MN', 'Noto Sans Sinhala'],
  Arabic: ['Geeza Pro', 'Arial', 'Noto Sans Arabic', 'DejaVu Sans'],
  Hebrew: ['Arial Hebrew', 'Arial', 'Noto Sans Hebrew', 'DejaVu Sans'],
  Thai: ['Thonburi', 'Noto Sans Thai', 'Loma'],
  Hangul: ['Apple SD Gothic Neo', 'AppleGothic', 'Noto Sans CJK KR', 'Unifont'],
  Hiragana: ['Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Noto Sans CJK JP', 'IPAGothic'],
  // Not PingFang: newer Macs store its letters in a way only Apple can draw.
  Han: ['Hiragino Sans GB', 'Heiti SC', 'STHeiti', 'Noto Sans CJK SC', 'WenQuanYi Zen Hei']
}
const FINDERS = Object.entries(LETTERS).map(([script, fonts]) => [script, new RegExp(`\\p{Script=${script}}`, 'u'), [...fonts, 'Arial Unicode MS']])

/** The kinds of letters in some text that the built-in font does not have,
 *  each with the Mac fonts that do, best first. */
export function lettersIn (text) {
  const found = new Map(FINDERS.filter(([, finder]) => finder.test(text)).map(([script, , fonts]) => [script, fonts]))
  // Japanese has Chinese characters too, and its own font draws them its own way.
  if (found.has('Hiragana')) found.delete('Han')
  return found
}

/** A copy of a font under another name. The subtitle engine looks for missing
 *  letters only in fonts with its default font's name, so extra fonts take that
 *  name. For a file with several fonts in it, the first is used. */
export function renameFont (bytes, family) {
  const from = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const base = from.getUint32(0) === 0x74746366 /* ttcf */ ? from.getUint32(12) : 0
  const count = from.getUint16(base + 4)
  const words = Uint8Array.from([...family].flatMap(letter => [0, letter.charCodeAt(0)]))
  const names = new Uint8Array(6 + 12 * 2 + words.length)
  const name = new DataView(names.buffer)
  name.setUint16(2, 2)
  name.setUint16(4, 30)
  for (const [i, id] of [1, 4].entries()) [3, 1, 0x409, id, words.length, 0].forEach((value, at) => name.setUint16(6 + i * 12 + at * 2, value))
  names.set(words, 30)

  const tables = Array.from({ length: count }, (_, i) => {
    const row = base + 12 + i * 16
    const start = from.getUint32(row + 8)
    const isName = from.getUint32(row) === 0x6e616d65
    return { tag: from.getUint32(row), sum: from.getUint32(row + 4), data: isName ? names : bytes.subarray(start, start + from.getUint32(row + 12)) }
  })
  let at = 12 + count * 16
  const out = new Uint8Array(tables.reduce((size, { data }) => size + (data.length + 3 & ~3), at))
  const to = new DataView(out.buffer)
  out.set(bytes.subarray(base, base + 12))
  tables.forEach(({ tag, sum, data }, i) => {
    [tag, sum, at, data.length].forEach((value, cell) => to.setUint32(12 + i * 16 + cell * 4, value))
    out.set(data, at)
    at += data.length + 3 & ~3
  })
  return out
}
