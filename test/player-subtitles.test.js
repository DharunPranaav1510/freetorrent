import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AssReader, isPlain, lettersIn, readHead, readLine, readWords, renameFont, resizer } from '../src/player/ui/ass.js'
import { PgsReader, unpack } from '../src/player/ui/pgs.js'

const FORMAT = 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding'
const EVENTS = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n'
const PLAIN = `[Script Info]\nPlayResX: 384\nPlayResY: 288\n\n[V4+ Styles]\n${FORMAT}\nStyle: Default,Arial,16,&Hffffff,&Hffffff,&H0,&H0,0,0,0,0,100,100,0,0,1,1,0,2,10,10,10,1\n\n${EVENTS}`
const STYLED = `[Script Info]\nPlayResX: 1280\nPlayResY: 720\n\n[V4+ Styles]\n${FORMAT}\nStyle: Talk,Gill,50,&H0,&H0,&H0,&H0,0,0,0,0,100,100,0,0,1,3,1,2,40,40,36,1\n\n${EVENTS}`
const line = (text, style = 'Talk', margin = 0) => `Dialogue: 0,0:00:01.50,1:02:03.25,${style},,0,0,${margin},,${text}`

test('a line keeps the commas in its words', () => {
  const found = readLine(line('One, two, three'))
  assert.equal(found.text, 'One, two, three')
  assert.equal(found.start, 1.5)
  assert.equal(found.end, 3723.25)
  assert.equal(readLine('Comment: 0,0:00:01.00,0:00:02.00,Talk,,0,0,0,,no'), null)
  assert.equal(readLine('Dialogue: 0,0:00:02.00,0:00:02.00,Talk,,0,0,0,,no time at all'), null)
})

test('a file can arrive in pieces of any size', () => {
  const whole = `${STYLED}${line('First')}\r\n${line('Second')}\n${line('Last, without an end')}`
  for (const size of [1, 7, 100, whole.length]) {
    const reader = new AssReader()
    const lines = []
    for (let at = 0; at < whole.length; at += size) lines.push(...reader.push(whole.slice(at, at + size)))
    lines.push(...reader.push('', true))
    assert.equal(reader.head, STYLED)
    assert.deepEqual(lines.map(({ text }) => text), ['First', 'Second', 'Last, without an end'])
  }
  const empty = new AssReader()
  assert.deepEqual(empty.push('', true), [])
  assert.equal(empty.head, '')
})

test('only files with a look of their own count as styled', () => {
  assert.equal(isPlain(PLAIN), true)
  assert.equal(isPlain(STYLED), false)
})

test('the old SSA way of counting edges is understood', () => {
  const old = align => readHead(`[V4 Styles]\nFormat: Name, Alignment\nStyle: A,${align}\n`).styles.get('A').align
  assert.deepEqual([1, 2, 3, 5, 6, 7, 9, 10, 11].map(old), [1, 2, 3, 7, 8, 9, 4, 5, 6])
})

test('words are split where their look changes', () => {
  const { align, rows } = readWords('{\\an8}Hi {\\i1\\c&H006BFF&}you{\\r}!\\N<img src=x onerror=alert(1)>\\h\\{ok\\}')
  assert.equal(align, 8)
  assert.deepEqual(rows[0].map(({ text, italic, colour }) => [text, italic, colour]), [['Hi ', undefined, undefined], ['you', true, '#ff6b00'], ['!', undefined, undefined]])
  assert.equal(rows[1].map(({ text }) => text).join(''), '<img src=x onerror=alert(1)>\u00a0{ok}')
})

test('drawings are left out and signs are recognised', () => {
  assert.deepEqual(readWords('{\\p1}m 0 0 l 10 10{\\p0}').rows, [])
  assert.equal(readWords('{\\pos(10,20)}Sign').placed, true)
  assert.equal(readWords('{\\t(0,100,\\c&HFF&)}Still').rows[0][0].colour, undefined)
})

test('resizing changes speech but not signs', () => {
  const resize = resizer(STYLED, { scale: 2, position: 0 })
  const copy = resize.head.split('\n').filter(row => row.startsWith('Style:'))[1].split(',')
  assert.equal(copy[2], '100')
  assert.equal(copy[16], '6')
  const sign = line('{\\pos(1,2)}Sign')
  assert.equal(resize.line(readLine(sign)), sign)
  const cells = resize.line(readLine(line('A, {\\fs30}b'))).split(',')
  assert.equal(`Style: ${cells[3]}`, copy[0])
  assert.equal(cells.slice(9).join(','), 'A, {\\fs60}b')
  assert.equal(resizer(STYLED, { scale: 1, position: 0 }).head, STYLED)
})

test('moving speech up leaves lines at the top where they are', () => {
  const resize = resizer(STYLED, { scale: 1, position: 50 })
  const margin = raw => Number(resize.line(readLine(raw)).split(',')[7])
  assert.equal(margin(line('Style decides')), 0)
  assert.ok(margin(line('Own height', 'Talk', 20)) > 300)
  assert.equal(margin(line('{\\an8}Top')), 36)
})

test('other alphabets ask for a font that has them', () => {
  assert.deepEqual([...lettersIn('Héllo, мир').keys()], [])
  assert.deepEqual([...lettersIn('தமிழ் हिन्दी').keys()], ['Tamil', 'Devanagari'])
  assert.deepEqual([...lettersIn('日本の').keys()], ['Hiragana'])
  assert.deepEqual([...lettersIn('中文').keys()], ['Han'])
})

test('a font gets a new name and keeps everything else', () => {
  const font = new Uint8Array(12 + 32 + 4 + 8)
  const write = new DataView(font.buffer)
  write.setUint32(0, 0x00010000)
  write.setUint16(4, 2)
  ;[0x676c7966, 7, 44, 4, 0x6e616d65, 7, 48, 8].forEach((value, i) => write.setUint32(12 + i * 4, value))
  font.set([1, 2, 3, 4], 44)
  const made = renameFont(font, 'Ab')
  const read = new DataView(made.buffer)
  assert.deepEqual([...made.subarray(read.getUint32(20), read.getUint32(20) + 4)], [1, 2, 3, 4])
  const at = read.getUint32(36)
  assert.deepEqual([...made.subarray(at + 30, at + 34)], [0, 65, 0, 98])
  assert.equal(made.length % 4, 0)
})

// --- PGS -------------------------------------------------------------------

const two = value => [value >> 8, value & 255]
const part = (time, type, bytes) => {
  const head = new DataView(new ArrayBuffer(13))
  head.setUint16(0, 0x5047)
  head.setUint32(2, time * 90000)
  head.setUint8(10, type)
  head.setUint16(11, bytes.length)
  return [...new Uint8Array(head.buffer), ...bytes]
}
const screen = (time, state, items, colours = 0) => part(time, 0x16, [...two(1920), ...two(1080), 0x10, 0, 0, state, 0, colours, items.length, ...items.flat()])
const item = (id, x, y, flags = 0, crop = []) => [...two(id), 0, flags, ...two(x), ...two(y), ...crop.flatMap(two)]
const palette = (...rows) => [0, 0, ...rows.flat()]
const picture = (id, width, height, data, flags = 0xc0) => [...two(id), 0, flags, 0, ...two(data.length + 4), ...two(width), ...two(height), ...data]
const WHITE = [1, 235, 128, 128, 255]
const end = time => part(time, 0x80, [])

test('every kind of colour run is unpacked', () => {
  const colours = Uint32Array.from({ length: 256 }, (_, i) => i)
  const data = [1, 0, 2, 0, 0x83, 5, 0, 0, /* next row */ 0, 0x40, 70, 0, 0, /* next */ 0, 0xc0, 70, 9, 0, 0]
  const out = new Uint32Array(unpack({ width: 70, height: 3, parts: [Uint8Array.from(data)] }, colours).buffer)
  assert.deepEqual([...out.slice(0, 7)], [1, 0, 0, 5, 5, 5, 0])
  assert.ok(out.slice(70, 140).every(value => value === 0))
  assert.ok(out.slice(140).every(value => value === 9))
})

test('a damaged picture never writes outside itself', () => {
  const colours = new Uint32Array(256).fill(7)
  const out = unpack({ width: 4, height: 2, parts: [Uint8Array.from([0, 0xff, 0xff, 1, 5, 0, 0, 5, 0])] }, colours)
  assert.equal(out.length, 32)
})

test('screens keep pictures from before, and the next screen ends the last', () => {
  const file = Uint8Array.from([
    ...screen(1, 0x80, [item(0, 100, 900), item(1, 5, 6, 0xc0, [1, 2, 3, 4])]), ...part(1, 0x14, palette(WHITE)),
    ...part(1, 0x15, picture(0, 2, 1, [1, 1, 0, 0].slice(0, 2), 0x80)), ...part(1, 0x15, [...two(0), 0, 0x40, 0, 0]),
    ...part(1, 0x15, picture(1, 8, 8, [0, 0])), ...end(1),
    ...screen(3, 0, []), ...end(3),
    ...screen(5, 0, [item(0, 200, 800)]), ...end(5),
    ...screen(7, 0x80, [item(0, 0, 0)]), ...end(7)
  ])
  for (const size of [1, 50, file.length]) {
    const reader = new PgsReader()
    for (let at = 0; at < file.length; at += size) reader.push(file.subarray(at, at + size))
    const { screens } = reader
    assert.deepEqual(screens.map(({ start, end, items }) => [start, end, items.length]), [[1, 3, 2], [3, 5, 0], [5, 7, 1], [7, Infinity, 0]])
    const [first, second] = screens[0].items
    assert.deepEqual([...unpack(first.picture, first.colours)], new Array(8).fill(255))
    assert.equal(first.forced, false)
    assert.equal(second.forced, true)
    assert.deepEqual(second.crop, { x: 1, y: 2, width: 3, height: 4 })
    assert.equal(screens[2].items[0].x, 200)
  }
})

test('new colours alone change the picture that is already there', () => {
  const reader = new PgsReader()
  reader.push(Uint8Array.from([
    ...screen(1, 0x80, [item(0, 0, 0)]), ...part(1, 0x14, palette(WHITE)), ...part(1, 0x15, picture(0, 1, 1, [1, 0, 0])), ...end(1),
    ...screen(2, 0, [item(0, 0, 0)]), ...part(2, 0x14, palette([1, 16, 128, 128, 128])), ...end(2)
  ]))
  const looks = reader.screens.map(({ items: [one] }) => [...unpack(one.picture, one.colours)])
  assert.deepEqual(looks, [[255, 255, 255, 255], [0, 0, 0, 128]])
})

test('noise between parts is skipped and a last screen without an end still shows', () => {
  const reader = new PgsReader()
  reader.push(Uint8Array.from([1, 2, 3, ...screen(1, 0x80, [item(0, 0, 0)]), ...part(1, 0x14, palette(WHITE)), ...part(1, 0x15, picture(0, 1, 1, [1, 0, 0]))]))
  assert.equal(reader.screens.length, 0)
  reader.finish()
  assert.equal(reader.screens.length, 1)
})
