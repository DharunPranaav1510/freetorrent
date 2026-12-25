// Turns times and media facts into words, and back.

const two = n => String(n).padStart(2, '0')

/** 3723 becomes "1:02:03". `like` keeps the hours when the whole film has them. */
export function clock (seconds, like = seconds) {
  const all = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  const hours = Math.floor(all / 3600)
  const minutes = Math.floor(all / 60) % 60
  if (hours || like >= 3600) return `${hours}:${two(minutes)}:${two(all % 60)}`
  return `${minutes}:${two(all % 60)}`
}

/** The same in full words, for screen readers. */
export function spoken (seconds) {
  const all = Math.max(0, Math.floor(seconds || 0))
  const parts = [[Math.floor(all / 3600), 'hour'], [Math.floor(all / 60) % 60, 'minute'], [all % 60, 'second']]
  return parts.filter(([n], i) => n || (i === 2 && all < 60)).map(([n, word]) => `${n} ${word}${n === 1 ? '' : 's'}`).join(' ')
}

/** "3 hr 20 min", "4 min 5 sec" */
export function length (seconds) {
  const all = Math.round(seconds || 0)
  const hours = Math.floor(all / 3600)
  const minutes = Math.floor(all / 60) % 60
  if (hours) return `${hours.toLocaleString('en-US')} hr${minutes ? ` ${minutes} min` : ''}`
  return minutes ? `${minutes} min${all % 60 ? ` ${all % 60} sec` : ''}` : `${all} sec`
}

/** Reads "90", "1:30", "1:02:03.5" or "1h 2m 3s". Null when it makes no sense. */
export function readClock (text) {
  const plain = text.trim().toLowerCase().replace(',', '.')
  if (/^\d+(\.\d+)?$/.test(plain)) return Number(plain)
  if (/^\d+(:\d{1,2}){1,2}(\.\d+)?$/.test(plain)) return plain.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)
  const words = plain.match(/^(?:(\d+)\s*h\w*)?\s*(?:(\d+)\s*m\w*)?\s*(?:(\d+)\s*s\w*)?$/)
  if (!plain || !words) return null
  return Number(words[1] || 0) * 3600 + Number(words[2] || 0) * 60 + Number(words[3] || 0)
}

const signed = (n, digits) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(digits)}`
export const delay = seconds => Math.abs(seconds) < 0.0005 ? '0 ms' : `${signed(seconds * 1000, 0)} ms`
export const decibels = n => `${signed(n, 1)} dB`
export const times = n => `${Number(n.toFixed(2))}×`
export const percent = n => `${Math.round(n * 100)}%`

const languages = new Intl.DisplayNames(['en'], { type: 'language' })
export function language (code) {
  if (!code || code === 'und') return ''
  try {
    return languages.of(code)
  } catch {
    return code
  }
}

/** "eng", "en" and "en-US" are all "en". */
function root (code) {
  try {
    return new Intl.Locale(code).language ?? ''
  } catch {
    return ''
  }
}
const same = (a, b) => root(a) !== '' && root(a) === root(b)

/** Which sound and subtitles to start with, as stream numbers. A preferred
 *  language comes before what the file wants. `words` can also be 'off'. */
export function firstTracks ({ audios, subs, subFiles = [] }, { sound = '', words = '' } = {}) {
  const track = audios.find(track => same(track.language, sound)) ?? audios.find(track => track.default) ?? audios[0]
  const audio = track?.index ?? null
  // Forced ones only translate the odd sign or phrase, for those who follow the sound.
  const forced = subs.find(sub => sub.forced && (!root(sub.language) || same(sub.language, track?.language)))
  const whole = sub => !sub.forced
  const pick = sub => sub ? { track: sub.index } : null
  if (words === 'off') return { audio, words: pick(forced) }
  const file = subFiles.find(file => same(file.language, words))
  if (file) return { audio, words: { file: file.n } }
  const wanted = same(track?.language, words) && forced ? forced : subs.find(sub => whole(sub) && same(sub.language, words))
  if (wanted) return { audio, words: pick(wanted) }
  if (subFiles.length) return { audio, words: { file: subFiles[0].n } }
  return { audio, words: pick(subs.find(sub => whole(sub) && sub.default) ?? forced) }
}

const SPEAKERS = { 1: 'Mono', 2: 'Stereo', 6: '5.1', 8: '7.1' }
export const speakers = n => SPEAKERS[n] ?? `${n} channels`

/** "English, Director’s cut" */
export function trackName (track, position) {
  const parts = [language(track.language), track.title].filter(Boolean)
  if (parts.length === 2 && parts[1].toLowerCase().includes(parts[0].toLowerCase())) parts.shift()
  return parts.join(', ') || `Track ${position + 1}`
}

/** What to call something: its tags if it has a title, else the file's name without the ending. */
export const titleOf = item => item?.tags?.title || (item?.name ?? '').replace(/\.[a-z0-9]{2,5}$/i, '')
