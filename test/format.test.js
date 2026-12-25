import { test } from 'node:test'
import assert from 'node:assert/strict'
import { barLevel, connected, count, FILTERS, matches, percent, progress, ratio, shortPath, size, source, speed, status, timeLeft } from '../src/ui/format.js'

test('20. sizes use decimal units', () => {
  assert.equal(size(0), '0 bytes')
  assert.equal(size(1), '1 byte')
  assert.equal(size(999), '999 bytes')
  assert.equal(size(1000), '1 KB')
  assert.equal(size(995_000), '995 KB')
  assert.equal(size(999_999), '1.0 MB')
  assert.equal(size(4_300_000), '4.3 MB')
  assert.equal(size(43_000_000), '43 MB')
  assert.equal(size(60e9), '60 GB')
  assert.equal(size(2.5e12), '2.5 TB')
  assert.equal(size(NaN), '0 bytes')
})

test('20. percentages never say 100% early', () => {
  assert.equal(percent(4.3, 9), '47%')
  assert.equal(percent(999_999, 1_000_000), '99%')
  assert.equal(percent(5, 5), '100%')
  assert.equal(percent(0, 0), '0%')
})

test('20. slow speeds are hidden', () => {
  assert.equal(speed(1000), '')
  assert.equal(speed(1600), '2 KB/s')
  assert.equal(speed(995_000), '995 KB/s')
})

test('20. times read naturally', () => {
  assert.equal(timeLeft(0.2), '1 sec left')
  assert.equal(timeLeft(40), '40 sec left')
  assert.equal(timeLeft(59.8), '1 min left')
  assert.equal(timeLeft(720), '12 min left')
  assert.equal(timeLeft(3600), '1 hr left')
  assert.equal(timeLeft(3900), '1 hr 5 min left')
  assert.equal(timeLeft(86_400), '1 day left')
  assert.equal(timeLeft(1e9), 'more than 99 days left')
  assert.equal(timeLeft(Infinity), '')
  assert.equal(timeLeft(null), '')
})

test('20. every status has its own words', () => {
  const row = { swarm: { seeders: 2, leechers: 1 }, left: 720, uploaded: 340e6, goal: 821e6, error: 'Oh no.' }
  const say = (name, extra) => status({ ...row, status: name, ...extra })
  const whole = extra => say('downloading', extra) + source({ ...row, status: 'downloading', ...extra })
  assert.equal(say('downloading'), 'Downloading, 12 min left')
  assert.equal(whole(), 'Downloading, 12 min left, from 2 seeders and 1 leecher')
  assert.equal(whole({ swarm: { seeders: 1, leechers: 0 }, left: null }), 'Downloading from 1 seeder')
  assert.equal(whole({ swarm: null }), 'Downloading, 12 min left')
  assert.equal(source({ ...row, status: 'sharing' }), '')
  assert.equal(say('sharing'), 'Sharing with 1 leecher, sent back 340 MB of 821 MB')
  assert.equal(say('sharing', { swarm: null, goal: null }), 'Ready to share, sent back 340 MB')
  assert.equal(say('error'), 'Oh no.')
  assert.equal(say('done', { held: 'power' }), 'Downloaded. Shares when your Mac is plugged in.')
  const all = ['finding', 'checking', 'queued', 'looking', 'downloading', 'sharing', 'paused', 'done', 'error', 'kept', 'part', 'away'].map(name => say(name, { dir: '/Users/me/Downloads' }))
  assert.equal(new Set(all.filter(Boolean)).size, 12)
  assert.equal(status({ status: 'kept', dir: '/Users/me/Downloads' }, '/Users/me'), 'Saved in ~/Downloads')
})

test('20. filters and search', () => {
  const inside = row => FILTERS.filter(filter => filter.has(row)).map(filter => filter.id)
  assert.deepEqual(inside({ status: 'queued', finished: false }), ['all', 'downloading'])
  assert.deepEqual(inside({ status: 'error', finished: false }), ['all', 'downloading'])
  assert.deepEqual(inside({ status: 'sharing', finished: true }), ['all', 'finished'])
  assert.deepEqual(inside({ status: 'paused', finished: true }), ['all', 'finished'], 'only its sharing is paused')
  assert.deepEqual(inside({ status: 'kept', finished: true, kept: true }), ['kept'])
  assert.deepEqual(inside({ status: 'part', finished: false, kept: true }), ['kept'])
  assert.ok(matches('Ubuntu-24.04-desktop.iso', 'desk ubuntu'))
  assert.ok(matches('Caf\u00e9 music', 'cafe'))
  assert.ok(matches('Anything', '  '))
  assert.ok(!matches('Fedora', 'ubuntu'))
})

test('20. seeders and ratios', () => {
  assert.equal(connected(3, 120), '3 of 120')
  assert.equal(connected(3, null), '3')
  assert.equal(connected(12, 1204), '12 of 1,204')
  assert.equal(count(999), '999')
  assert.equal(ratio({ uploaded: 5, size: 10 }), '0.50')
  assert.equal(ratio({ uploaded: 999, size: 1000 }), '0.99')
  assert.equal(ratio({ uploaded: 0, size: 0 }), '0.00')
})

test('20. progress, bars and folders', () => {
  assert.equal(progress({ size: 9e6, have: 4.3e6 }), '4.3 MB of 9.0 MB, 47%')
  assert.equal(progress({ size: 9e6, have: 9e6 }), '9.0 MB')
  assert.equal(progress({ size: 0, have: 0 }), '')
  assert.equal(barLevel({ status: 'downloading', size: 10, have: 4 }), 0.4)
  assert.equal(barLevel({ status: 'sharing', uploaded: 5, goal: 10, size: 10, have: 10 }), 0.5)
  assert.equal(barLevel({ status: 'sharing', uploaded: 5, goal: null }), 1)
  assert.equal(shortPath('/Users/me/Downloads', '/Users/me'), '~/Downloads')
  assert.equal(shortPath('/Users/meg/Downloads', '/Users/me'), '/Users/meg/Downloads')
})
