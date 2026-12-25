// What WebTorrent leaves out or gives up on, added to each torrent the engine
// starts. test/downloads.test.js shows what goes wrong without each of these.

/** Seconds between looks for people. After the last one it stays at five minutes. */
export const LOOKS = [5, 10, 20, 40, 80, 160, 300]
const WAITING = 32e6 // Bytes that may wait for the disk before asking for more.
const BLOCK = 16384 // What one request asks for.
const LONG_LIST = 1e6
const LONGEST_LIST = 50e6 // The same as for a .torrent file.
const ZEROS = Buffer.alloc(BLOCK)

/** WebTorrent begins every connection with encryption, and people whose app
 *  doesn't have it hang up. So a try that ends before they have said who they
 *  are is followed by one of the other kind. */
export function alsoPlain (torrent) {
  const add = torrent._addPeer
  const plain = new Map() // For each address, whether the next try goes without.
  torrent._addPeer = function (...args) {
    const peer = add.apply(this, args)
    if (peer?.type !== 'tcpOutgoing') return peer
    if (plain.get(peer.addr)) peer.secure = 0
    peer.once('disconnect', () => { if (!peer._handshakeDone) plain.set(peer.addr, peer.secure > 0) })
    return peer
  }
}

/** WebTorrent tries everyone four times within half a minute and then never
 *  again, and asks a tracker that didn't answer again after half an hour. This
 *  keeps looking for as long as nothing arrives, so a download goes on by itself
 *  when the internet is back. `people` are addresses, the best ones last.
 *  Returns a function that looks at once, for when the network is a new one. */
export function keepLooking (torrent, { people, needed = () => true, looks = LOOKS }) {
  const answered = new Set() // Trackers that said themselves when to ask them again.
  let tries = 0
  let arrived = false // Whether any part of a file did since the last look.
  let timer
  const start = torrent._startDiscovery
  torrent._startDiscovery = function () {
    start.call(this)
    this.discovery?.tracker?.on('update', ({ announce }) => answered.add(announce))
  }
  torrent.on('wire', wire => wire.on('download', () => { arrived = true }))
  const look = () => {
    const { discovery } = torrent
    if (torrent.destroyed || !discovery) return // Still checking what is there.
    for (const address of [...people].reverse()) torrent.addPeer(address)
    if (discovery.dht) discovery._dhtAnnounce()
    for (const tracker of discovery.tracker?._trackers ?? []) {
      if (!answered.has(tracker.announceUrl)) tracker.announce(discovery.tracker._defaultAnnounceOpts())
    }
  }
  const next = () => {
    timer = setTimeout(() => {
      if (arrived || !needed()) {
        tries = 0
      } else {
        tries++
        look()
      }
      arrived = false
      next()
    }, looks[Math.min(tries, looks.length - 1)] * 1000)
    timer.unref()
  }
  next()
  torrent.once('close', () => clearTimeout(timer))
  return () => {
    clearTimeout(timer)
    if (torrent.destroyed) return
    answered.clear()
    tries = 0
    look()
    next()
  }
}

/** What has arrived but isn't written yet is in memory. On a disk slower than
 *  the internet that would grow for ever, so this asks for no more until the
 *  disk has caught up. It also asks new people for the first missing piece.
 *  WebTorrent takes the last one, and a USB stick then first fills the whole
 *  file with zeros, which can take minutes. */
export function waitForDisk (torrent, limit = WAITING) {
  let waiting = 0
  let held = false
  const update = torrent._updateWire
  torrent._updateWire = function (wire) {
    wire.downloaded ||= 1
    if (waiting < limit) return update.call(this, wire)
    held = true
    return false
  }
  torrent.once('metadata', () => { // From now on it has a store.
    const { store } = torrent
    const { put } = store
    store.put = function (index, data, cb) {
      waiting += data.length
      put.call(this, index, data, err => {
        waiting -= data.length
        cb(err)
        if (!held || waiting > limit / 2) return
        held = false
        torrent._update()
      })
    }
  })
}

/** Newer torrents have padding between their files, which is only zeros and can
 *  be many times the size of the files. This fills it in instead of asking people for it. */
export function fillPadding (torrent, files, pieceLength) {
  const pads = files.filter(file => file.pad && file.length)
  if (!pads.length) return
  const filled = new Set()
  const request = torrent._request
  torrent._request = function (wire, index, hotswap) {
    const piece = this.pieces[index]
    // One that was filled before and is new again was wrong. Then ask for all of it.
    if (piece && !piece._buffer && !piece._flushed && !filled.has(index)) {
      filled.add(index)
      fill(piece, index * pieceLength)
    }
    return request.call(this, wire, index, hotswap)
  }

  const fill = (piece, start) => {
    const end = start + piece.length
    const blank = new Set()
    for (let i = firstAfter(pads, start); i < pads.length && pads[i].offset < end; i++) {
      const from = Math.max(0, pads[i].offset - start)
      const to = Math.min(piece.length, pads[i].offset + pads[i].length - start)
      for (let block = Math.ceil(from / BLOCK); block < piece._chunks; block++) {
        if (block * BLOCK + piece.chunkLength(block) > to) break
        blank.add(block)
      }
    }
    if (!blank.size || blank.size === piece._chunks) return
    piece.init()
    for (const block of blank) piece.set(block, ZEROS.subarray(0, piece.chunkLength(block)), null)
    // It hands these out first, from the end, and here there is nothing after them.
    for (let block = piece._chunks - 1; block >= 0; block--) if (!blank.has(block)) piece._cancellations.push(block)
    piece._reservations = piece._chunks
  }
}

/** The first of these files, which are in order, that ends after this place. */
function firstAfter (files, place) {
  let low = 0
  let high = files.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (files[middle].offset + files[middle].length <= place) low = middle + 1
    else high = middle
  }
  return low
}

/** WebTorrent takes file lists of up to 10 MB from people, and always all of it
 *  from everybody. This takes longer ones too, from two people at first and
 *  from one more every ten seconds. */
export function longLists (torrent) {
  const queue = []
  let asked = 0
  const next = () => queue.shift()?.()
  const timer = setInterval(next, 10_000)
  timer.unref()
  torrent.once('close', () => clearInterval(timer))
  torrent.on('wire', wire => {
    const list = wire.ut_metadata
    const usual = list.onExtendedHandshake
    list.onExtendedHandshake = function (handshake) {
      const size = handshake?.metadata_size
      if (!handshake?.m?.ut_metadata || !(size > LONG_LIST && size <= LONGEST_LIST)) return usual.call(this, handshake)
      const ask = () => {
        if (wire.destroyed) return next()
        asked++
        wire.once('close', next)
        this._metadataSize = size
        this._numPieces = Math.ceil(size / BLOCK)
        this._remainingRejects = this._numPieces * 2
        this._bitfield = new this._bitfield.constructor(this._numPieces)
        this._requestPieces()
      }
      if (asked < 2) ask()
      else queue.push(ask)
    }
  })
}
