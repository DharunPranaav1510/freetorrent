// Undertow's own reader for PGS, the picture subtitles on Blu-ray discs. A file
// is a row of small parts: how the screen is put together, its colours, its
// pictures, and an end mark. Pictures stay packed until they are shown, because
// a whole film unpacked would fill the memory.

const COLOURS = 0x14
const PICTURE = 0x15
const SCREEN = 0x16
const END = 0x80
const HEADER = 13
const BIGGEST = 4096 // Wider or taller than any real disc: a damaged file.

const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

/** Turns a part's list of colours into RGBA, ready to copy into an image. */
function readColours (bytes, old, sharp) {
  const colours = old?.slice() ?? new Uint32Array(256)
  const rgba = new Uint8ClampedArray(colours.buffer)
  // HD discs and older ones mix their colours differently.
  const [rv, gu, gv, bu] = sharp ? [1.793, 0.213, 0.533, 2.112] : [1.596, 0.392, 0.813, 2.017]
  for (let i = 2; i + 5 <= bytes.length; i += 5) {
    const [n, y, cr, cb, a] = bytes.subarray(i, i + 5)
    const light = (y - 16) * 1.164
    rgba.set([light + rv * (cr - 128), light - gu * (cb - 128) - gv * (cr - 128), light + bu * (cb - 128), a], n * 4)
  }
  return colours
}

/** Unpacks one picture: runs of the same colour, row by row. */
export function unpack ({ width, height, parts }, colours) {
  const out = new Uint32Array(width * height)
  const data = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let at = 0
  for (const part of parts) {
    data.set(part, at)
    at += part.length
  }
  let x = 0
  let row = 0
  for (at = 0; at < data.length && row < height;) {
    let colour = data[at++]
    let run = 1
    if (colour === 0) {
      const mark = data[at++]
      if (!mark) {
        x = 0
        row++
        continue
      }
      run = mark & 0x3f
      if (mark & 0x40) run = run << 8 | data[at++]
      if (mark & 0x80) colour = data[at++]
    }
    const start = row * width + Math.min(x, width)
    x += run
    out.fill(colours[colour], start, row * width + Math.min(x, width))
  }
  return new Uint8ClampedArray(out.buffer)
}

/** Reads the stream as it arrives. `screens` lists what is shown when, in order:
 *  { start, end, width, height, items: [{ picture, colours, x, y, crop, forced }] }.
 *  A screen with no items clears the last one; `end` is Infinity until the next comes. */
export class PgsReader {
  screens = []
  #rest = new Uint8Array(0)
  #pictures = new Map()
  #colours = new Map()
  #screen = null

  push (chunk) {
    const data = new Uint8Array(this.#rest.length + chunk.length)
    data.set(this.#rest)
    data.set(chunk, this.#rest.length)
    const read = view(data)
    let at = 0
    while (at + HEADER <= data.length) {
      if (read.getUint16(at) !== 0x5047 /* PG */) {
        at++ // Damaged: look for the next part.
        continue
      }
      const size = read.getUint16(at + 11)
      if (at + HEADER + size > data.length) break
      // Copied, so that a screen kept for later doesn't hold on to the whole chunk.
      this.#part(data[at + 10], read.getUint32(at + 2) / 90000, data.slice(at + HEADER, at + HEADER + size))
      at += HEADER + size
    }
    this.#rest = data.slice(at)
  }

  /** The stream is over: show a last screen that had no end mark. */
  finish () { this.#show() }

  #part (type, time, bytes) {
    if (type === SCREEN && bytes.length >= 11) this.#open(time, bytes)
    else if (type === COLOURS && bytes.length >= 2) this.#colours.set(bytes[0], readColours(bytes, this.#colours.get(bytes[0]), (this.#screen?.height ?? 1080) > 576))
    else if (type === PICTURE && bytes.length >= 4) this.#keep(bytes)
    else if (type === END) this.#show()
  }

  #open (time, bytes) {
    this.#show()
    const read = view(bytes)
    if (bytes[7]) { // A new scene, or a place to start reading: all of it is sent again.
      this.#pictures.clear()
      this.#colours.clear()
    }
    const items = []
    for (let at = 11; items.length < bytes[10] && at + 8 <= bytes.length;) {
      const flags = bytes[at + 3]
      const item = { id: read.getUint16(at), forced: Boolean(flags & 0x40), x: read.getUint16(at + 4), y: read.getUint16(at + 6), crop: null }
      at += 8
      if (flags & 0x80 && at + 8 <= bytes.length) {
        item.crop = { x: read.getUint16(at), y: read.getUint16(at + 2), width: read.getUint16(at + 4), height: read.getUint16(at + 6) }
        at += 8
      }
      items.push(item)
    }
    this.#screen = { start: time, end: Infinity, width: read.getUint16(0) || 1920, height: read.getUint16(2) || 1080, colours: bytes[9], items }
  }

  #keep (bytes) {
    const read = view(bytes)
    const id = read.getUint16(0)
    if (bytes[3] & 0x80 && bytes.length >= 11) {
      const [width, height] = [read.getUint16(7), read.getUint16(9)]
      if (width > BIGGEST || height > BIGGEST) this.#pictures.delete(id)
      else this.#pictures.set(id, { width, height, parts: [bytes.subarray(11)] })
    } else this.#pictures.get(id)?.parts.push(bytes.subarray(4))
  }

  #show () {
    const screen = this.#screen
    if (!screen) return
    this.#screen = null
    const colours = this.#colours.get(screen.colours)
    const items = screen.items.map(({ id, ...item }) => ({ ...item, picture: this.#pictures.get(id), colours })).filter(item => item.picture && item.colours)
    const last = this.screens.at(-1)
    if (last) last.end = Math.max(last.start, screen.start)
    // Clearing what is already clear says nothing new.
    if (items.length || last?.items.length) this.screens.push({ ...screen, items })
  }
}
