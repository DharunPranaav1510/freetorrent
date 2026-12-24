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

const peers = n => `${n} ${n === 1 ? 'peer' : 'peers'}`

/** The left half of a row's line of text. */
export function status (row) {
  switch (row.status) {
    case 'finding': return 'Finding the file list'
    case 'checking': return 'Checking the files'
    case 'queued': return 'Waiting for another download to finish'
    case 'looking': return 'Looking for peers'
    case 'downloading': {
      const left = timeLeft(row.left)
      return `Downloading from ${peers(row.peers)}${left && `, ${left}`}`
    }
    case 'sharing': {
      const who = row.peers ? `Sharing with ${peers(row.peers)}` : 'Ready to share'
      return `${who}, sent back ${size(row.uploaded)}${row.goal ? ` of ${size(row.goal)}` : ''}`
    }
    case 'paused': return 'Paused'
    case 'done': return 'Downloaded'
    case 'error': return row.error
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

/** /Users/me/Downloads becomes ~/Downloads. */
export function shortPath (path, home) {
  return home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path
}
