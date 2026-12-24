import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PICTURE, cleanPicture, fit } from '../src/player/ui/picture.js'
import { ORANGE, blackBars, contrast, difference, hexToLab, hueGap, labToHex, pair, shades, strongest, toLch } from '../src/player/ui/colour.js'

const place = (width, height, natural, settings) => fit(width, height, natural, { ...PICTURE, ...settings })
const frame = (...args) => Object.values(place(...args).frame)

test('a film is as large as the window allows, in the middle', () => {
  assert.deepEqual(frame(1600, 900, 16 / 9), [0, 0, 1600, 900])
  assert.deepEqual(frame(1000, 1000, 2), [0, 250, 1000, 500])
  assert.deepEqual(frame(1000, 500, 1), [250, 0, 500, 500])
})

test('aspect changes the shape, crop cuts it', () => {
  assert.deepEqual(frame(1600, 900, 16 / 9, { aspect: '4:3' }), [200, 0, 1200, 900])
  assert.deepEqual(place(1600, 900, 16 / 9, { aspect: '4:3' }).cut, [0, 0, 0, 0])
  // 4:3 from the middle of 16:9 takes an eighth off each side.
  const sides = place(1600, 900, 16 / 9, { crop: '4:3' })
  assert.deepEqual(sides.frame, { x: 200, y: 0, width: 1200, height: 900 })
  sides.cut.forEach((share, i) => assert.ok(Math.abs(share - [0.125, 0, 0.125, 0][i]) < 1e-9))
  // Black bars inside a 16:9 film: cropping makes the film itself wider.
  const bars = place(2350, 1000, 16 / 9, { crop: '2.35:1' })
  assert.deepEqual(bars.frame, { x: 0, y: 0, width: 2350, height: 1000 })
  assert.ok(Math.abs(bars.cut[1] - (1 - (16 / 9) / 2.35) / 2) < 1e-9)
})

test('fill always reaches every edge', () => {
  for (const rotate of [0, 90, 180, 270]) {
    for (const key of ['aspect', 'crop']) {
      assert.deepEqual(frame(1234, 567, 1.85, { [key]: 'fill', rotate }), [0, 0, 1234, 567], `${key} ${rotate}`)
    }
  }
})

test('a turned film fits on its side', () => {
  const turned = place(1600, 900, 16 / 9, { rotate: 90 })
  assert.deepEqual([turned.width, turned.height], [900, 506])
  assert.deepEqual(turned.frame, { x: 547, y: 0, width: 506, height: 900 })
})

test('panning stops at the edges, zoomed in or out', () => {
  assert.deepEqual(frame(1000, 500, 2, { zoom: 2 }), [-500, -250, 2000, 1000])
  assert.deepEqual(frame(1000, 500, 2, { zoom: 2, panX: 1, panY: -1 }), [0, -500, 2000, 1000])
  assert.deepEqual(frame(1000, 500, 2, { zoom: 0.5, panX: 1, panY: -1 }), [500, 0, 500, 250])
  assert.deepEqual(frame(1000, 500, 2, { panX: 1 }), [0, 0, 1000, 500])
})

test('settings from a damaged file are ignored or kept in range', () => {
  assert.deepEqual(cleanPicture({ zoom: 99, hue: 'red', effect: 'explode', rotate: 45, flipX: 1, other: 3 }), { zoom: 4, flipX: true })
  assert.deepEqual(cleanPicture(null), {})
  assert.deepEqual(cleanPicture(PICTURE), PICTURE)
})

// ---------------------------------------------------------------------------

/** A 32 by 18 picture from a function that gives each pixel's colour. */
function picture (colour) {
  const pixels = new Uint8ClampedArray(32 * 18 * 4)
  for (let i = 0; i < 32 * 18; i++) pixels.set([...colour(i % 32, Math.floor(i / 32)), 255], i * 4)
  return pixels
}
const BLUE = [30, 80, 210]
const RED = [200, 40, 30]
const hue = hex => toLch(hexToLab(hex))[2]

test('colours survive the trip to OKLab and back', () => {
  for (const hex of ['#000000', '#ffffff', ORANGE, '#1447c8', '#1fa04a', '#808080']) assert.equal(labToHex(hexToLab(hex)), hex)
  assert.equal(contrast('#000000', '#ffffff'), 21)
})

test('a small vivid colour wins over a lot of grey and black', () => {
  const [first] = strongest(picture((x, y) => y < 4 ? [0, 0, 0] : x < 5 ? BLUE : [120, 118, 116]))
  assert.ok(hueGap(first[2], hue('#1e50d2')) < 8)
})

test('a picture without colour gives orange', () => {
  for (const flat of [[0, 0, 0], [128, 128, 128], [255, 255, 255], [60, 58, 57]]) assert.deepEqual(strongest(picture(() => flat)), [])
  assert.equal(shades(...pair([]))['--tint'], ORANGE)
})

test('two equal colours do not take turns', () => {
  const share = more => picture(x => x < 16 + more ? BLUE : RED)
  const first = strongest(share(0))
  assert.equal(first.length, 2)
  let stay = first.map(colour => colour[2])
  for (const more of [2, -2, 1, -1, 2, -2]) {
    const next = strongest(share(more), { stay }).map(colour => colour[2])
    assert.ok(hueGap(next[0], stay[0]) < 8)
    stay = next
  }
  assert.ok(hueGap(strongest(share(-14), { stay })[0][2], hue('#c8281e')) < 8, 'a clear winner still wins')
})

test('every tint can be read on dark glass, and words can be read on every tint', () => {
  const glass = '#463b34' // The lightest the glass gets, over a white film.
  for (let h = 0; h < 360; h += 5) {
    for (const light of [0.2, 0.5, 0.95]) {
      for (const strength of [0.04, 0.12, 0.3]) {
        const [first, second] = pair([[light, strength, h]])
        const css = shades(first, second)
        assert.ok(contrast(css['--tint'], glass) >= 3, `${css['--tint']} on glass`)
        assert.ok(contrast(css['--tint-2'], glass) >= 3, `${css['--tint-2']} on glass`)
        assert.ok(contrast(css['--tint'], css['--on-tint']) >= 4.5, `${css['--on-tint']} on ${css['--tint']}`)
        assert.ok(contrast(css['--tint-deep'], '#ffffff') >= 12)
        assert.ok(contrast(css['--tint-ink'], glass) >= 4.5, `${css['--tint-ink']} on glass`)
        const [, , shown] = toLch(first)
        assert.ok(shown < 172 || shown > 236, `${css['--tint']} is teal`)
        const orange = toLch(hexToLab(ORANGE))[2]
        if (hueGap(h, orange) > 45 && (h < 172 || h > 236)) assert.ok(hueGap(shown, h) < 3)
        else if (hueGap(h, orange) <= 45) assert.ok(hueGap(shown, orange) <= hueGap(h, orange) + 1, 'warm colours lean towards orange')
      }
    }
  }
  const home = shades(...pair([]))
  assert.ok(contrast(home['--tint'], home['--on-tint']) >= 4.5)
})

test('black bars are found, dark scenes are not mistaken for them', () => {
  assert.deepEqual(blackBars(picture((x, y) => y < 3 || y > 14 ? [16, 16, 16] : BLUE), 32, 18), [0, 3, 0, 3])
  assert.deepEqual(blackBars(picture(x => x < 4 || x > 27 ? [0, 0, 0] : BLUE), 32, 18), [4, 0, 4, 0])
  assert.deepEqual(blackBars(picture(() => [3, 3, 3]), 32, 18), [0, 0, 0, 0])
  assert.deepEqual(blackBars(picture((x, y) => y > 9 ? [0, 0, 0] : BLUE), 32, 18), [0, 0, 0, 0])
})

test('a cut to another scene stands out', () => {
  assert.equal(difference(picture(() => BLUE), picture(() => BLUE)), 0)
  assert.ok(difference(picture(() => BLUE), picture(() => RED)) > 0.12)
  assert.ok(difference(picture(x => [x * 8, 80, 90]), picture(x => [x * 8 + 6, 80, 90])) < 0.12)
})
