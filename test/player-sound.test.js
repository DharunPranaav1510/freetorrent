import test from 'node:test'
import assert from 'node:assert/strict'
import { BANDS, bandGains, curve, fold, loudness, merge, plainName, PRESETS, SOUND, speakers } from '../src/player/ui/sound.js'

test('has VLC’s 18 presets, each with ten bands, and flat changes nothing', () => {
  assert.equal(Object.keys(PRESETS).length, 18)
  for (const { bands, label } of Object.values(PRESETS)) {
    assert.equal(bands.length, 10)
    assert.ok(label)
  }
  assert.equal(PRESETS.flat.preamp, 0)
  assert.deepEqual(curve(PRESETS.flat, [50, 1000, 15000]), [0, 0, 0])
})

test('the sound lands where the sliders are, for every preset', () => {
  for (const rate of [44100, 48000, 96000]) {
    for (const { bands, preamp } of Object.values(PRESETS)) {
      curve({ bands, preamp }, BANDS, rate).forEach((level, i) => assert.ok(Math.abs(level - preamp - bands[i]) < 0.06, `${rate} ${BANDS[i]}: ${level}`))
    }
  }
})

test('one band leaves far away bands alone', () => {
  const [low, middle, high] = curve({ bands: [0, 0, 0, 0, 20, 0, 0, 0, 0, 0] }, [60, 1000, 12000])
  assert.ok(Math.abs(low) < 0.3 && Math.abs(high) < 0.3)
  assert.ok(Math.abs(middle - 20) < 0.1)
})

test('bands above what a device can play are left out', () => {
  assert.deepEqual(bandGains(Array(10).fill(6), 16000).slice(7), [0, 0, 0])
})

test('the volume is untouched at 100% and silent at 0', () => {
  assert.equal(loudness(1), 1)
  assert.equal(loudness(0), 0)
  assert.equal(loudness(2), 8)
  assert.equal(loudness(9), 8)
})

test('surround folds down with the centre on both sides', () => {
  const [left, right] = fold(6, 2)
  assert.deepEqual([left[2], left[3]], [right[2], right[3]])
  assert.ok(left[2] > 0 && left[3] > 0 && left[4] > 0)
  assert.equal(left[5], 0)
  assert.equal(right[4], 0)
  for (let from = 3; from <= 8; from++) {
    for (const to of [2, 6, 8]) {
      const rows = fold(from, to)
      for (let channel = 0; channel < from; channel++) assert.ok(rows.some(row => row[channel] > 0), `${from} to ${to} loses channel ${channel}`)
    }
  }
  assert.deepEqual(fold(6, 8)[0], [1, 0, 0, 0, 0, 0])
})

test('uses the speakers that are there', () => {
  assert.deepEqual([speakers(6, 2), speakers(6, 6), speakers(8, 6), speakers(8, 8), speakers(5, 8), speakers(2, 8), speakers(6, 4)], [2, 6, 6, 8, 6, 2, 2])
})

test('choosing a preset moves the sliders, and moving one leaves the preset', () => {
  const rock = merge(SOUND, { preset: 'rock' })
  assert.deepEqual(rock.bands, PRESETS.rock.bands)
  assert.equal(rock.preamp, -7)
  assert.equal(merge(rock, { bands: [1, ...rock.bands.slice(1)] }).preset, 'own')
  assert.equal(merge(rock, { preamp: 3 }).preset, 'rock')
  assert.deepEqual(merge(SOUND, rock), rock)
})

test('odd settings from a file do no harm', () => {
  const odd = merge(SOUND, { volume: NaN, preset: 'constructor', stereo: 'toString', bands: ['x', 90], balance: -7, compressor: { ratio: null, knee: 99 }, muted: 'yes', extra: 1 })
  assert.deepEqual(odd, { ...SOUND, bands: [0, 20, 0, 0, 0, 0, 0, 0, 0, 0], preset: 'own', balance: -1, compressor: { ...SOUND.compressor, knee: 10 } })
})

test('device names are plain', () => {
  assert.equal(plainName('MacBook Pro Speakers (Built-in)'), 'MacBook Pro Speakers')
  assert.equal(plainName('USB DAC (05ac:1114)'), 'USB DAC')
  assert.equal(plainName('Default - Living Room (TV)'), 'Living Room (TV)')
})
