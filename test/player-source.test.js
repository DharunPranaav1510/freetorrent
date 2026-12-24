import test from 'node:test'
import assert from 'node:assert/strict'
import { covers, hasMedia, overlap } from '../src/player/ui/source.js'

const box = (name, length) => {
  const bytes = Buffer.alloc(8 + length)
  bytes.writeUInt32BE(bytes.length)
  bytes.write(name, 4)
  return bytes
}

test('knows when a stream gets to its first pictures', () => {
  const head = Buffer.concat([box('ftyp', 20), box('moov', 700)])
  assert.equal(hasMedia(new Uint8Array(0)), false)
  assert.equal(hasMedia(head), false)
  assert.equal(hasMedia(Buffer.concat([head, box('moof', 100).subarray(0, 6)])), false)
  assert.equal(hasMedia(Buffer.concat([head, box('moof', 100).subarray(0, 8)])), true)
  assert.equal(hasMedia(Buffer.alloc(64)), false, 'nonsense must not keep it busy forever')
})

test('finds the parts that have both picture and sound', () => {
  assert.deepEqual(overlap([[0, 10], [20, 30]], [[5, 25]]), [[5, 10], [20, 25]])
  assert.deepEqual(overlap([[0, 10]], [[0, Infinity]]), [[0, 10]])
  assert.deepEqual(overlap([[0, 5]], [[5, 9]]), [])
  assert.deepEqual(overlap([], [[0, 9]]), [])
})

test('only plays from a moment that is there, with a little after it', () => {
  assert.equal(covers([[10, 20]], 10), true)
  assert.equal(covers([[10, 20]], 9.95), false)
  assert.equal(covers([[10, 20]], 19.95), false)
  assert.equal(covers([[10, Infinity]], 500), true)
  assert.equal(covers([[0.04, 20]], 0), true, 'the first picture may come a hair late')
  assert.equal(covers([[0.4, 20]], 0), false)
})
