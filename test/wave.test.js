import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Water } from '../src/ui/wave.js'

const water = (count = 80) => {
  let last = 7
  return new Water(count, () => (last = last * 16807 % 2147483647) / 2147483647) // The same "chance" every time.
}
const run = (water, seconds, rate = 60, each = () => {}) => {
  for (let i = 0; i < Math.round(seconds * rate); i++) {
    water.advance(1 / rate)
    each(water, i)
  }
}
const sound = water => {
  for (let i = 0; i < water.count; i++) {
    const level = water.level(i)
    assert.ok(level >= 0 && level <= 1, `bar ${i} is at ${level}`)
    assert.ok(water.wet[i] >= level - 1e-9 && water.wet[i] <= 1)
  }
  for (const drop of water.drops) assert.ok(drop.y < 1.28 && drop.x >= 0 && drop.x <= water.count - 1, `a drop is at ${drop.x}, ${drop.y}`)
}

test('30a. wild play never breaks the water or lets drops pile up', () => {
  const pool = water()
  const chance = pool.random
  pool.pour()
  run(pool, 60, 50, (pool, i) => {
    sound(pool)
    assert.ok(pool.drops.length <= 48)
    const x = chance() * 100 - 10
    if (i % 5 === 0) pool.splash(x, 1.35)
    if (i % 7 === 0) pool.grab(x, chance() * 4 - 2)
    if (i % 11 === 0) pool.letGo(true)
    if (i % 13 === 0) pool.point(x, chance() > 0.3)
  })
})

test('30b. the water settles, and then does no more sums', () => {
  const pool = water()
  pool.splash(30)
  pool.point(30)
  run(pool, 2)
  pool.point(0, false)
  run(pool, 8)
  assert.equal(pool.moving, false)
  assert.equal(pool.energy(), 0)
  assert.equal(pool.drops.length, 0)
})

test('30c. ripples only ever lose energy when nobody touches them', () => {
  const pool = water()
  pool.strike(25, 15, 3.6)
  let before = pool.energy()
  const first = before
  run(pool, 6, 60, pool => {
    assert.ok(pool.energy() <= before * 1.02, 'no energy from nowhere') // The sums sway a little around the true value.
    before = pool.energy()
  })
  assert.ok(before < first / 50)
})

test('30d. a ripple reaches both ends and comes back', () => {
  const pool = water()
  pool.strike(40, 15, 3.6)
  const most = (from, to) => Math.max(...pool.height.slice(from, to).map(Math.abs))
  run(pool, 0.5)
  assert.ok(most(0, 5) < 0.01 && most(75, 80) < 0.01, 'not there yet')
  run(pool, 0.9)
  assert.ok(most(0, 5) > 0.05 && most(75, 80) > 0.05, 'at both ends')
  const middle = most(36, 44)
  run(pool, 1.2)
  assert.ok(most(36, 44) > middle * 1.5, 'back in the middle')
})

test('30e. slow and fast screens show the same water', () => {
  const [slow, usual, fast] = [30, 60, 144].map(rate => {
    const pool = water()
    pool.point(20)
    run(pool, 0.5, rate)
    pool.splash(50)
    run(pool, 1, rate)
    return pool
  })
  for (let i = 0; i < 80; i++) {
    assert.ok(Math.abs(slow.level(i) - usual.level(i)) < 0.01)
    assert.ok(Math.abs(fast.level(i) - usual.level(i)) < 0.01)
  }
  const pool = water()
  pool.splash(40)
  pool.advance(3600) // After a sleep.
  sound(pool)
})

test('30f. the pointer parts the water, and held water follows it', () => {
  const pool = water()
  pool.point(40)
  run(pool, 6)
  assert.ok(pool.height[40] < -0.1 && pool.height[33] > 0.1 && pool.height[47] > 0.1)
  pool.grab(40, 0.95)
  run(pool, 4)
  assert.ok(Math.abs(pool.swell(40) + pool.height[40] - 0.95) < 0.08)
  pool.letGo(true)
  assert.ok(pool.drops.length > 2)
})

test('30g. a splash falls back in, and the window can change size meanwhile', () => {
  const pool = water()
  pool.splash(70)
  assert.ok(pool.drops.length > 4)
  run(pool, 0.3)
  pool.resize(48)
  run(pool, 0.1, 60, sound)
  pool.resize(100)
  run(pool, 3, 60, sound)
  assert.equal(pool.drops.length, 0)
})
