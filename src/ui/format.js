// Turns numbers and statuses into words. Pure functions: nothing here touches
// the page, so the tests can check every line.

const UNITS = ['bytes', 'KB', 'MB', 'GB', 'TB']

/** 4300000 becomes "4.3 MB". Decimal units, as Finder uses. */
export function size (bytes) {
  let n = Math.max(0, Number(bytes) || 0)
  let unit = 0
  while (n >= 999.5 && unit < UNITS.length - 1) {
    n /= 1000
    unit++
  }
  if (unit === 0) return Math.round(n) === 1 ? '1 byte' : `${Math.round(n)} bytes`
  return `${unit > 1 && n < 9.95 ? n.toFixed(1) : Math.round(n)} ${UNITS[unit]}`
}

/** Always rounded down, so it never says 100% early. */
export function percent (have, total) {
  if (!total) return '0%'
  return `${Math.min(100, Math.max(0, Math.floor(have / total * 100)))}%`
}

/** Empty for 1 KB/s or less, which isn't worth showing. */
export function speed (bytesPerSecond) {
  return bytesPerSecond > 1000 ? `${size(bytesPerSecond)}/s` : ''
}

export function timeLeft (seconds) {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return ''
  if (seconds < 59.5) return `${Math.max(1, Math.round(seconds))} sec left`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min left`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return minutes % 60 ? `${hours} hr ${minutes % 60} min left` : `${hours} hr left`
  const days = Math.round(hours / 24)
  return days > 99 ? 'more than 99 days left' : `${days} ${days === 1 ? 'day' : 'days'} left`
}

/** 1204 becomes "1,204". */
const inThousands = new Intl.NumberFormat('en-US') // Made once, because making it is slow.
export const count = n => inThousands.format(n)

const many = (n, word) => `${count(n)} ${word}${n === 1 ? '' : 's'}`
const people = swarm => [
  swarm?.seeders && many(swarm.seeders, 'seeder'),
  swarm?.leechers && many(swarm.leechers, 'leecher')
].filter(Boolean).join(' and ')

/** "3 of 120": connected to 3, out of the 120 the tracker knows. */
export function connected (n, all) {
  return all === null ? count(n) : `${count(n)} of ${count(all)}`
}

/** How much was sent back for each byte of the torrent. Rounded down. */
export function ratio (row) {
  return row.size ? (Math.floor(row.uploaded / row.size * 100) / 100).toFixed(2) : '0.00'
}

/** Why a finished torrent isn't being shared yet. */
const HELD = {
  setup: 'Set your home network in Settings to share it',
  network: 'Shares when you’re on your home network',
  power: 'Shares when your Mac is plugged in',
  both: 'Shares when you’re on your home network and plugged in'
}

/** The same for a download that is still going. */
export function sending (held) {
  if (!held) return ''
  return `Not sending to others ${held === 'setup' ? 'until you set your home network in Settings' : 'until you’re on your home network and plugged in'}.`
}

/** Who a download comes from. Follows the status when the window is wide enough. */
export function source (row) {
  const from = row.status === 'downloading' && people(row.swarm)
  return from ? `${timeLeft(row.left) && ','} from ${from}` : ''
}

/** The left half of a row's line of text. */
export function status (row, home) {
  switch (row.status) {
    case 'finding': return 'Finding the file list'
    case 'checking': return 'Checking the files'
    case 'queued': return 'Waiting for another download to finish'
    case 'looking': return 'Looking for peers'
    case 'downloading': {
      const left = timeLeft(row.left)
      return left ? `Downloading, ${left}` : 'Downloading'
    }
    case 'sharing': {
      // Seeders have it all already, so they take nothing from us.
      const to = row.swarm?.leechers
      const who = to ? `Sharing with ${many(to, 'leecher')}` : 'Ready to share'
      return `${who}, sent back ${size(row.uploaded)}${row.goal ? ` of ${size(row.goal)}` : ''}`
    }
    case 'paused': return row.finished ? 'Downloaded. Sharing is paused.' : 'Paused'
    case 'done': return row.held ? `Downloaded. ${HELD[row.held]}.` : 'Downloaded'
    case 'error': return row.error
    case 'kept': return `Saved in ${shortPath(row.dir, home)}`
    case 'part': return `Not finished. Saved in ${shortPath(row.dir, home)}.`
    case 'away': return `Can’t find ${shortPath(row.dir, home)}. If it’s on another disk, connect it.`
    default: return ''
  }
}

/** The right half of a row's line of text, without the speeds. */
export function progress (row) {
  if (!row.size) return ''
  if (row.have >= row.size) return size(row.size)
  return `${size(row.have)} of ${size(row.size)}, ${percent(row.have, row.size)}`
}

/** How full the bar is, from 0 to 1. While sharing it shows what was sent back. */
export function barLevel (row) {
  if (row.status === 'sharing') return row.goal ? Math.min(1, row.uploaded / row.goal) : 1
  return row.size ? Math.min(1, row.have / row.size) : 0
}

/** The filters above the list. Every torrent in it is in "All" and in one other. One
 *  that has finished stays under "Finished" while its sharing is paused.
 *  "Downloaded" is a list of its own: removed torrents whose files are still here. */
export const FILTERS = [
  { id: 'all', label: 'All', none: 'No torrents.', has: row => !row.kept },
  { id: 'downloading', label: 'Downloading', none: 'Nothing is downloading.', has: row => !row.kept && !row.finished && row.status !== 'paused' },
  { id: 'finished', label: 'Finished', none: 'Nothing has finished yet.', has: row => !row.kept && row.finished },
  { id: 'paused', label: 'Paused', none: 'Nothing is paused.', has: row => row.status === 'paused' && !row.finished },
  { id: 'kept', label: 'Downloaded', none: 'When you remove a torrent and keep its files, it moves here.', has: row => Boolean(row.kept) }
]

/** Whether every word typed in the search field is somewhere in the name. */
export function matches (name, search) {
  const plain = text => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  const inside = plain(name)
  return plain(search).split(/\s+/).every(word => inside.includes(word))
}

/** /Users/me/Downloads becomes ~/Downloads. */
export function shortPath (path, home) {
  return home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path
}
