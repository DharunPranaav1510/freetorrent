// Colour sums for the player, with nothing from the page in them. Colours are
// handled in OKLab, [lightness, a, b], where equal steps look equally big and
// halfway between two colours looks like halfway. OKLCH is the same thing
// written as [lightness, strength, hue].

/** Undertow's own orange in the dark, for pictures that have no colour of their own. */
export const ORANGE = '#ff7a1a'

const toLinear = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
const toScreen = v => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055
const LINEAR = Float32Array.from({ length: 256 }, (_, v) => toLinear(v / 255))

export function rgbToLab (red, green, blue) {
  const r = LINEAR[red]
  const g = LINEAR[green]
  const b = LINEAR[blue]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ]
}

/** Red, green and blue from 0 to 1, or outside that when no screen can show it. */
function labToScreen ([light, a, b]) {
  const l = (light + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (light - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (light - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ].map(toScreen)
}

export const toLch = ([light, a, b]) => [light, Math.hypot(a, b), (Math.atan2(b, a) * 180 / Math.PI + 360) % 360]
export const toLab = ([light, strength, hue]) => [light, strength * Math.cos(hue * Math.PI / 180), strength * Math.sin(hue * Math.PI / 180)]

export const hexToLab = hex => rgbToLab(...[1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)))
export const labToRgb = lab => labToScreen(lab).map(v => Math.round(Math.min(1, Math.max(0, v)) * 255))
export const labToHex = lab => `#${labToRgb(lab).map(v => v.toString(16).padStart(2, '0')).join('')}`

/** Keeps lightness and hue, and takes strength away until a screen can show it. */
export function showable ([light, strength, hue]) {
  const fits = c => labToScreen(toLab([light, c, hue])).every(v => v > -0.002 && v < 1.002)
  if (fits(strength)) return [light, strength, hue]
  let low = 0
  let high = strength
  for (let i = 0; i < 12; i++) {
    const middle = (low + high) / 2
    if (fits(middle)) low = middle
    else high = middle
  }
  return [light, low, hue]
}

/** WCAG contrast between two '#rrggbb' colours, 1 to 21. */
export function contrast (one, two) {
  const [low, high] = [one, two].map(hex => {
    const [r, g, b] = [1, 3, 5].map(at => LINEAR[parseInt(hex.slice(at, at + 2), 16)])
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }).sort((a, b) => a - b)
  return (high + 0.05) / (low + 0.05)
}

/** How far apart two hues are, 0 to 180. */
export const hueGap = (one, two) => Math.abs((one - two + 540) % 360 - 180)

// ---------------------------------------------------------------------------
// Reading a picture

/** Black bars that are part of the picture, as [left, top, right, bottom] in pixels. */
export function blackBars (pixels, width, height) {
  const dark = (x, y) => { const at = (y * width + x) * 4; return Math.max(pixels[at], pixels[at + 1], pixels[at + 2]) < 26 }
  const row = y => { for (let x = 0; x < width; x++) if (!dark(x, y)) return false; return true }
  const column = x => { for (let y = 0; y < height; y++) if (!dark(x, y)) return false; return true }
  // Bars come in pairs, and never cover more than a third on one side. More
  // than that is a dark scene.
  const pair = (test, size) => {
    const most = Math.floor(size / 3)
    let bar = 0
    while (bar < most && test(bar) && test(size - 1 - bar)) bar++
    return bar === most ? 0 : bar
  }
  const x = pair(column, width)
  const y = pair(row, height)
  return [x, y, x, y]
}

const BINS = 72
const STEP = 360 / BINS
const REACH = 5 // Colours up to 25 degrees apart count as the same one.

/** The strongest colours in a picture as OKLCH, the most striking first, at
 *  least 50 degrees apart. Greys, blacks and whites don't count, so the list is
 *  empty for a picture without colour. `stay` holds the hues chosen last time:
 *  they are kept unless another one is clearly stronger, so two equal colours
 *  don't take turns. */
export function strongest (pixels, { stay = [], most = 2 } = {}) {
  const bins = Array.from({ length: BINS }, () => [0, 0, 0, 0]) // weight, then weighted L, a, b
  const count = pixels.length / 4
  for (let at = 0; at < pixels.length; at += 4) {
    const lab = rgbToLab(pixels[at], pixels[at + 1], pixels[at + 2])
    const [light, strength, hue] = toLch(lab)
    if (light < 0.18 || strength < 0.035) continue
    // Vivid counts for more than large, and very dark for less.
    const weight = (strength - 0.03) ** 1.3 * Math.min(1, light / 0.5)
    const bin = bins[Math.floor(hue / STEP) % BINS]
    bin[0] += weight
    for (let i = 0; i < 3; i++) bin[i + 1] += weight * lab[i]
  }
  const nearby = middle => {
    const sum = [0, 0, 0, 0]
    for (let i = -REACH; i <= REACH; i++) {
      const bin = bins[(middle + i + BINS) % BINS]
      const share = 1 - Math.abs(i) / (REACH + 1)
      for (let j = 0; j < 4; j++) sum[j] += bin[j] * share
    }
    return sum
  }
  const peaks = bins.map((_, i) => nearby(i))
  const colour = sum => toLch([sum[1] / sum[0], sum[2] / sum[0], sum[3] / sum[0]])
  // Enough colour to be worth it. Once there is a colour it may fade a little
  // further before it is given up.
  const least = count * (stay.length ? 0.0007 : 0.0011)
  const found = []
  while (found.length < most) {
    let best = null
    let bestScore = found.length ? found[0].score * 0.12 : least
    for (const sum of peaks) {
      if (!sum[0]) continue
      const lch = colour(sum)
      if (found.some(other => hueGap(other.lch[2], lch[2]) < 50)) continue
      const kept = stay.length > found.length && hueGap(stay[found.length], lch[2]) < 20
      const score = sum[0] * (kept ? 1.4 : 1)
      if (score > bestScore) { best = { lch, score }; bestScore = score }
    }
    if (!best) break
    found.push(best)
  }
  return found.map(({ lch }) => lch)
}

/** How different two small pictures are, 0 to 1. A cut to another scene is over 0.12. */
export function difference (one, two) {
  let sum = 0
  for (let at = 0; at < one.length; at += 4) {
    sum += Math.abs(one[at] - two[at]) + Math.abs(one[at + 1] - two[at + 1]) + Math.abs(one[at + 2] - two[at + 2])
  }
  return sum / (one.length * 0.75 * 255)
}

// ---------------------------------------------------------------------------
// Colours for the controls

const clamp = (value, low, high) => Math.min(high, Math.max(low, value))

const CALM = [172, 236] // Teal and cyan. Undertow leaves those out, so water turns blue or green.

/** A colour from the picture, made light enough for dark glass and strong enough
 *  to be a colour. Skin, sand and wood would be a dull brown, so warm
 *  colours lean towards Undertow's orange, faint ones the most. */
export function forControls ([light, strength, hue]) {
  const [, full, orange] = toLch(hexToLab(ORANGE))
  const near = clamp(1.4 - hueGap(hue, orange) / 30, 0, 1)
  const warm = near * clamp((0.17 - strength) / 0.06, 0, 1)
  hue += ((orange - hue + 540) % 360 - 180) * near * (warm * 0.3 + 0.5)
  if (hue > CALM[0] && hue < CALM[1]) hue = hue < 200 ? CALM[0] - 12 : CALM[1] + 6
  return showable([clamp(light, 0.72, 0.8), Math.max(clamp(strength * 1.15, 0.12, 0.2), full * warm), hue])
}

/** The two colours for the controls, in OKLab. With one colour in the picture
 *  the second is its neighbour. */
export function pair (colours) {
  if (!colours.length) return [hexToLab(ORANGE), hexToLab('#ffb057')]
  const [first, second = [first[0] + 0.06, first[1], (first[2] + 35) % 360]] = colours
  return [forControls(first), forControls(second)].map(toLab)
}

/** Everything the stylesheet needs, from the two colours in OKLab. */
export function shades (first, second) {
  const [light, strength, hue] = toLch(first)
  const make = (l, c) => labToHex(toLab(showable([l, Math.min(strength, c), hue])))
  return {
    '--tint': labToHex(first),
    '--tint-2': labToHex(second),
    '--tint-ink': make(Math.max(light, 0.8), 0.15), // For words: lighter, so small letters can be read on glass.
    '--tint-deep': make(0.2, 0.035),
    '--tint-soft': `rgb(${labToRgb(first).join(' ')} / 0.2)`,
    '--on-tint': make(0.19, 0.03) // A tint is always light, so words on it are always dark.
  }
}
