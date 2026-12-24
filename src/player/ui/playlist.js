// What plays, and in which order. Pure list logic: nothing here touches the
// page, so the tests can check it.

export class Playlist {
  constructor (random = Math.random) {
    this.random = random
    this.items = []
    this.current = null // The id of the item that is open.
    this.loop = 'none' // 'none', 'all' or 'one'
    this.shuffle = false
    this.mixed = [] // Ids in shuffled order.
  }

  get item () { return this.get(this.current) }
  get duration () { return this.items.reduce((sum, item) => sum + (item.duration || 0), 0) }
  get (id) { return this.items.find(item => item.id === id) ?? null }

  /** The ids in the order they will play. */
  get order () { return this.shuffle ? this.mixed : this.items.map(item => item.id) }

  replace (items) {
    this.items = []
    this.mixed = []
    this.current = null
    this.add(items)
  }

  /** Adds to the end. While shuffling, new items land anywhere after the current one. */
  add (items) {
    const fresh = items.filter(item => !this.get(item.id))
    this.items.push(...fresh)
    for (const { id } of fresh) {
      const from = this.mixed.indexOf(this.current) + 1
      this.mixed.splice(from + Math.floor(this.random() * (this.mixed.length - from + 1)), 0, id)
    }
  }

  /** Takes an item out. Returns the id to play instead, if it was the open one. */
  remove (id) {
    if (!this.get(id)) return null
    const after = id === this.current ? this.peek(1) ?? this.peek(-1) : null
    this.items = this.items.filter(item => item.id !== id)
    this.mixed = this.mixed.filter(other => other !== id)
    if (id !== this.current) return null
    this.current = null
    return after === id ? null : after
  }

  /** Moves an item so that it ends up at `index`. */
  move (id, index) {
    const item = this.get(id)
    if (!item) return
    const rest = this.items.filter(other => other !== item)
    rest.splice(Math.max(0, Math.min(rest.length, index)), 0, item)
    this.items = rest
  }

  sort (compare) { this.items = this.items.toSorted(compare) }

  /** Shuffling starts from what is open, so nothing is skipped. */
  setShuffle (on) {
    this.shuffle = on
    if (on) this.mix(this.current)
  }

  mix (first) {
    const ids = this.items.map(item => item.id).filter(id => id !== first)
    for (let i = ids.length - 1; i > 0; i--) {
      const other = Math.floor(this.random() * (i + 1))
      ;[ids[i], ids[other]] = [ids[other], ids[i]]
    }
    this.mixed = this.get(first) ? [first, ...ids] : ids
  }

  /** The id one step on (1) or back (-1), or null at the end of the list. */
  peek (step) {
    const { order } = this
    if (!order.length) return null
    const at = order.indexOf(this.current)
    if (at < 0) return order[step > 0 ? 0 : order.length - 1]
    const next = at + step
    if (next >= 0 && next < order.length) return order[next]
    return this.loop === 'all' ? order[(next + order.length) % order.length] : null
  }

  /** What to play when the open item ends by itself. */
  after () {
    if (this.loop === 'one') return this.current
    const wraps = this.loop === 'all' && this.shuffle && this.order.at(-1) === this.current
    if (wraps && this.items.length > 2) {
      // A new round gets a new order, but never the same item twice in a row.
      const last = this.current
      this.mix(null)
      if (this.mixed[0] === last) this.mixed.push(this.mixed.shift())
      return this.mixed[0]
    }
    return this.peek(1)
  }
}
