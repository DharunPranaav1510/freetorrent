// Turns what FFprobe says about a file into the short description the window
// works with. Pure logic, no files and no FFmpeg.

import path from 'node:path'

const VIDEO = ['mkv', 'mk3d', 'mp4', 'm4v', 'mov', 'qt', 'webm', 'avi', 'divx', 'wmv', 'asf', 'mpg', 'mpeg', 'mpe', 'm1v', 'm2v', 'vob', 'ts', 'm2ts', 'mts', 'm2t', 'flv', 'f4v', 'ogv', 'ogm', '3gp', '3g2', 'rm', 'rmvb', 'mxf', 'dv', 'nut', 'wtv', 'y4m', 'h264', 'h265', 'hevc', 'ivf',
  '264', '265', '266', '3gp2', '3gpp', 'amv', 'avc', 'bik', 'dvr-ms', 'evo', 'gxf', 'm2p', 'mp2v', 'mp4v', 'mpeg1', 'mpeg2', 'mpv', 'nsv', 'nuv', 'obu', 'ogx', 'roq', 'tod', 'tp', 'trp', 'vc1', 'vro', 'vvc', 'wm']
const AUDIO = ['mp3', 'm4a', 'm4b', 'aac', 'flac', 'alac', 'ogg', 'oga', 'opus', 'spx', 'wav', 'wave', 'w64', 'aif', 'aiff', 'aifc', 'caf', 'wma', 'ape', 'wv', 'tta', 'tak', 'mpc', 'ac3', 'eac3', 'ec3', 'dts', 'dtshd', 'thd', 'mka', 'mp2', 'amr', 'au', 'dsf', 'dff', 'ra',
  '3ga', 'a52', 'aa3', 'adts', 'aob', 'awb', 'bwf', 'f4a', 'f4b', 'm4r', 'mlp', 'mp1', 'mpa', 'mpga', 'oma', 'rf64', 'shn', 'voc', 'vqf', 'weba']
const LISTS = ['m3u', 'm3u8', 'pls', 'xspf']
const SUBTITLES = ['srt', 'ass', 'ssa', 'vtt', 'sub', 'smi', 'sami', 'txt']

export const MEDIA_EXTENSIONS = [...VIDEO, ...AUDIO, ...LISTS]
// A file made to do harm can claim to have any number of these.
const MOST_TRACKS = 200
const MOST_CHAPTERS = 1000

export const VIDEO_EXTENSIONS = VIDEO
export const SUBTITLE_EXTENSIONS = SUBTITLES

const extension = name => path.extname(name).slice(1).toLowerCase()
export const isMedia = name => MEDIA_EXTENSIONS.includes(extension(name)) && !path.basename(name).startsWith('._')

/** Which of these files to begin with. A sample or an extra can come first by
 *  name, so films much smaller than the biggest are passed over. Songs aren't. */
export function firstFilm (files) {
  const isFilm = ({ to }) => VIDEO.includes(extension(to))
  const biggest = Math.max(...files.filter(isFilm).map(({ size }) => size))
  return Math.max(0, files.findIndex(file => isFilm(file) && file.size >= biggest / 4))
}
export const isList = name => LISTS.includes(extension(name))
export const isSubtitle = name => SUBTITLES.includes(extension(name)) && !path.basename(name).startsWith('._')

// FFprobe calls pictures and plain text "video" too. The last few are lists of
// other files, which something called "Film.mkv" has no business being.
const NOT_MEDIA = /^(tty|image2|\w+_pipe|gif|apng|ico|srt|ass|webvtt|ffmetadata|lrc|concat|dash|imf|sdp)$/

const TEXT_SUBS = new Set(['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text', 'microdvd', 'mpl2', 'jacosub', 'sami', 'realtext', 'subviewer', 'subviewer1', 'vplayer', 'pjs', 'stl', 'ttml', 'hdmv_text_subtitle', 'dvb_teletext'])
const PICTURE_SUBS = new Set(['dvd_subtitle', 'dvb_subtitle', 'xsub'])
// These keep every sample exactly, so their depth is worth keeping as well.
const LOSSLESS = /^(pcm_|flac$|alac$|ape$|wavpack$|tta$|tak$|truehd$|mlp$|dts$|dst|dsd_)/
const isLossless = stream => LOSSLESS.test(stream.codec_name) && !(stream.codec_name === 'dts' && /^flt/.test(stream.sample_fmt)) // Only DTS-HD MA is.

const number = value => Number.isFinite(Number(value)) ? Number(value) : 0
const two = value => value.toString(16).padStart(2, '0')
const ratio = text => {
  const [a, b] = String(text ?? '').split(/[:/]/).map(Number)
  return a > 0 && b > 0 ? a / b : 0
}

/** How many bits each colour has, from a name like "yuv420p10le". */
function depth (stream) {
  return Number(/p(?:0)?(9|10|12|14|16)(?:le|be)?$/.exec(stream.pix_fmt || '')?.[1]) || number(stream.bits_per_raw_sample) || 8
}

const subsampling = stream => /4[24][04]/.exec(stream.pix_fmt || '')?.[0] || '420'

/** The smallest level that fits, for files that don't say: [level, pixels per second]. */
function guessLevel (stream, levels) {
  const speed = stream.width * stream.height * (ratio(stream.avg_frame_rate) || 30)
  return (levels.find(([, most]) => speed <= most) || levels.at(-1))[0]
}
const VP9_LEVELS = [[10, 829440], [11, 2764800], [20, 4608000], [21, 9216000], [30, 20736000], [31, 36864000], [40, 83558400], [41, 160432128], [50, 311951360], [51, 588251136], [52, 1176502272], [60, 1176502272], [61, 2353004544], [62, 4706009088]]
const AV1_LEVELS = [[0, 4423680], [1, 8363520], [4, 19975680], [5, 31950720], [8, 70778880], [9, 141557760], [12, 267386880], [13, 534773760], [14, 1069547520], [16, 1069547520], [17, 2139095040], [18, 4278190080]]

/** The name browsers use for this kind of picture, or null when it isn't certain
 *  that it can be passed on as it is. */
export function mimeOf (stream, container = '') {
  // AVI only says when each picture is decoded, not when it is shown.
  if (/\bavi\b/.test(container) && stream.has_b_frames) return null
  const bits = depth(stream)
  if (bits === 9) return null // Chromium takes 9 bits for 10, which makes the picture dark and green.
  const level = number(stream.level)
  const profile = stream.profile || ''
  let codec = null
  if (stream.codec_name === 'h264') {
    const flags = { Baseline: '4200', 'Constrained Baseline': '42e0', Main: '4d40', Extended: '5800', High: '6400', 'High 10': '6e00', 'High 4:2:2': '7a00', 'High 4:4:4 Predictive': 'f400' }[profile]
    if (flags && level > 0) codec = `avc1.${flags}${two(level)}`
  } else if (stream.codec_name === 'hevc') {
    const kind = { Main: '1.6', 'Main 10': '2.4' }[profile]
    if (kind && level > 0) codec = `hvc1.${kind}.L${level}.B0`
  } else if (stream.codec_name === 'vp9') {
    const chroma = subsampling(stream) !== '420'
    codec = `vp09.${String((bits > 8 ? 2 : 0) + (chroma ? 1 : 0)).padStart(2, '0')}.${level > 0 ? level : guessLevel(stream, VP9_LEVELS)}.${String(bits).padStart(2, '0')}`
  } else if (stream.codec_name === 'av1') {
    const kind = { Main: 0, High: 1, Professional: 2 }[profile] ?? 0
    codec = `av01.${kind}.${String(level >= 0 ? level : guessLevel(stream, AV1_LEVELS)).padStart(2, '0')}M.${String(bits).padStart(2, '0')}`
  }
  return codec && `video/mp4; codecs="${codec}"`
}

const said = value => value && !/^(unknown|unspecified|reserved|vlog|vgamut)$/.test(value) ? value : null // Cameras' own kinds mean nothing to Chromium.

/** Which colours the numbers in a picture stand for, by FFmpeg's names. Small
 *  films have older colours than large ones, and many say only half of it or
 *  nothing. Chromium then takes them for HD, so the gaps are filled here, by the
 *  same rules as mpv. Null for a Dolby Vision film that doesn't say. */
function coloursOf (stream) {
  const [matrix, primaries, transfer] = [stream.color_space, stream.color_primaries, stream.color_transfer].map(said)
  if (hdrOf(stream) === 'Dolby Vision' && !(matrix && primaries && transfer)) return null
  const { width, height } = stream
  const large = width >= 1280 || height > 576
  const rgb = matrix === 'gbr' || /^(gbr|pal8|mono|[0ax]?2?(rgb|bgr))/.test(stream.pix_fmt || '')
  const wide = /^(smpte2084|arib-std-b67)$/.test(transfer)
  const kind = rgb ? 'gbr' : matrix ?? (wide ? 'bt2020nc' : large ? 'bt709' : 'smpte170m')
  const nearest = /^bt2020/.test(kind) ? 'bt2020' : large || /^(bt709|gbr)$/.test(kind) ? 'bt709' : { 576: 'bt470bg', 480: 'smpte170m', 486: 'smpte170m' }[height] ?? 'bt709'
  return { matrix: kind, primaries: primaries ?? nearest, transfer: transfer ?? 'bt709', range: stream.color_range === 'pc' ? 'pc' : 'tv' }
}

function hdrOf (stream) {
  if (stream.side_data_list?.some(data => /DOVI/.test(data.side_data_type))) return 'Dolby Vision'
  return { smpte2084: 'HDR10', 'arib-std-b67': 'HLG' }[stream.color_transfer] || false
}

const tagOf = (tags, ...names) => {
  for (const name of names) {
    const key = Object.keys(tags || {}).find(key => key.toLowerCase() === name)
    if (key && String(tags[key]).trim()) return String(tags[key]).trim().slice(0, 500)
  }
  return ''
}
const language = stream => tagOf(stream.tags, 'language').replace(/^und$/, '')
const title = stream => tagOf(stream.tags, 'title')
const rateOf = (stream, duration) => number(stream.bit_rate) || number(tagOf(stream.tags, 'bps', 'bps-eng')) || Math.round(number(tagOf(stream.tags, 'number_of_bytes', 'number_of_bytes-eng')) * 8 / duration) || 0

function videoOf (stream, container, duration) {
  const turned = stream.side_data_list?.find(data => 'rotation' in data)?.rotation ?? tagOf(stream.tags, 'rotate')
  const rotation = ((Math.round(number(turned) / 90) * 90) % 360 + 360) % 360
  const shape = stream.width / stream.height * (ratio(stream.sample_aspect_ratio) || 1)
  return {
    index: stream.index,
    codec: stream.codec_name || '',
    mime: mimeOf(stream, container),
    width: stream.width,
    height: stream.height,
    fps: Math.round((ratio(stream.avg_frame_rate) || ratio(stream.r_frame_rate)) * 1000) / 1000,
    aspect: rotation % 180 ? 1 / shape : shape,
    rotation,
    hdr: hdrOf(stream),
    hlg: stream.color_transfer === 'arib-std-b67',
    colours: coloursOf(stream),
    dolbyOnly: Boolean(stream.side_data_list?.some(data => /DOVI/.test(data.side_data_type) && data.dv_bl_signal_compatibility_id === 0)), // Has no ordinary colours in it.
    interlaced: ['tt', 'bb', 'tb', 'bt'].includes(stream.field_order),
    bits: depth(stream),
    bitrate: rateOf(stream, duration),
    hevc: stream.codec_name === 'hevc',
    language: language(stream),
    title: title(stream)
  }
}

function audioOf (stream, duration) {
  const raw = number(stream.bits_per_raw_sample) || number(stream.bits_per_sample) || { u8: 8, s16: 16, s32: 32, flt: 32, dbl: 64 }[String(stream.sample_fmt).replace(/p$/, '')] || 0
  return {
    index: stream.index,
    codec: stream.codec_name || '',
    language: language(stream),
    title: title(stream),
    channels: number(stream.channels),
    layout: stream.channel_layout || '',
    rate: number(stream.sample_rate),
    bits: isLossless(stream) ? raw : 0,
    bitrate: rateOf(stream, duration),
    default: stream.disposition?.default === 1
  }
}

const subKind = codec => codec === 'hdmv_pgs_subtitle' ? 'pgs' : TEXT_SUBS.has(codec) ? 'text' : PICTURE_SUBS.has(codec) ? 'burn' : null

/**
 * Describes one file. `info` is FFprobe's answer. The parts that come from
 * elsewhere (id, subFiles, resume, bookmarks) are added by whoever asks.
 * Returns null if there is nothing to watch or hear in it.
 */
export function describe (info, file) {
  const { format = {}, streams = [], chapters = [] } = info
  const container = format.format_name || ''
  if (container.split(',').some(name => NOT_MEDIA.test(name))) return null
  const duration = Math.max(0, number(format.duration) || Math.max(0, ...streams.map(stream => number(stream.duration))))
  const cover = streams.find(stream => stream.codec_type === 'video' && stream.disposition?.attached_pic)
  const videos = streams.filter(stream => stream.codec_type === 'video' && stream !== cover && !stream.disposition?.attached_pic && !stream.disposition?.still_image && stream.width > 0 && stream.height > 0 && stream.codec_name).slice(0, MOST_TRACKS)
  const sounds = streams.filter(stream => stream.codec_type === 'audio' && stream.codec_name)
  const known = sounds.filter(stream => number(stream.channels) > 0)
  // FFprobe can't tell how many channels some sound has. Next to a picture it is
  // kept, so that a film which stays silent doesn't do so without a word.
  const audios = (known.length || !videos.length ? known : sounds).slice(0, MOST_TRACKS)
  if (!videos.length && !audios.length) return null
  const start = container === 'm4v' ? 0 : number(format.start_time) // Raw MPEG-4 has no clock, and FFprobe makes one up.
  const tags = { ...streams.find(stream => stream.codec_type === 'audio')?.tags, ...format.tags } // Ogg keeps them on the sound itself.
  return {
    name: path.basename(file, path.extname(file)) || path.basename(file),
    file: path.basename(file),
    folder: path.basename(path.dirname(file)),
    duration,
    start,
    kind: videos.length ? 'video' : 'audio',
    size: number(format.size),
    bitrate: number(format.bit_rate),
    container: format.format_long_name || container,
    videos: videos.map(stream => videoOf(stream, container, duration)),
    audios: audios.map(stream => audioOf(stream, duration)),
    subs: streams.filter(stream => stream.codec_type === 'subtitle' && subKind(stream.codec_name)).slice(0, MOST_TRACKS).map(stream => ({
      index: stream.index,
      codec: stream.codec_name,
      language: language(stream),
      title: title(stream),
      kind: subKind(stream.codec_name),
      default: stream.disposition?.default === 1,
      forced: stream.disposition?.forced === 1
    })),
    chapters: chapters.slice(0, MOST_CHAPTERS).map((chapter, n) => ({
      start: Math.max(0, number(chapter.start_time) - start),
      end: Math.min(duration || Infinity, Math.max(0, number(chapter.end_time) - start)),
      title: tagOf(chapter.tags, 'title') || `Chapter ${n + 1}`
    })),
    tags: {
      title: tagOf(tags, 'title'),
      artist: tagOf(tags, 'artist', 'album_artist', 'author'),
      album: tagOf(tags, 'album'),
      year: /\d{4}/.exec(tagOf(tags, 'date', 'year', 'originaldate', 'tyer'))?.[0] || '',
      genre: tagOf(tags, 'genre'),
      track: tagOf(tags, 'track', 'tracknumber')
    },
    cover: Boolean(cover),
    fonts: fontsIn(info).length > 0
  }
}

/** Which of the file's attachments are fonts: [{ index, type }]. */
export function fontsIn ({ streams = [] }) {
  return streams.filter(stream => stream.codec_type === 'attachment' && (/font|truetype|opentype/i.test(tagOf(stream.tags, 'mimetype')) || /\.(ttf|otf|ttc|woff2?)$/i.test(tagOf(stream.tags, 'filename')))).map(stream => ({
    index: stream.index,
    type: /\.woff2$/i.test(tagOf(stream.tags, 'filename')) ? 'font/woff2' : 'font/sfnt'
  }))
}

/** Which stream holds the cover picture, or -1. */
export const coverIn = ({ streams = [] }) => streams.find(stream => stream.codec_type === 'video' && stream.disposition?.attached_pic)?.index ?? -1

// ---------------------------------------------------------------------------
// Subtitles that lie next to a film

const LANGUAGE = /(?:^|[._\s([-])([a-z]{2,3}(?:-[a-z]{2,4})?)(?:[._\s)\]-]+(?:forced|sdh|cc|hi))*$/i

/** "Film.en.srt" -> "en". Only what looks like a language, and may be empty. */
export function subLanguage (name, film = '') {
  let stem = path.basename(name, path.extname(name))
  if (film && stem.toLowerCase().startsWith(film.toLowerCase())) stem = stem.slice(film.length)
  const found = LANGUAGE.exec(stem)?.[1].toLowerCase()
  if (!found) return ''
  try { return new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(found) ? found : '' } catch { return '' }
}

const LABELS = new Set(['utf-8', 'utf-16le', 'utf-16be', 'windows-1250', 'windows-1251', 'windows-1252', 'windows-1253', 'windows-1254', 'windows-1255', 'windows-1256', 'windows-1257', 'windows-1258', 'windows-874', 'iso-8859-2', 'iso-8859-3', 'iso-8859-4', 'iso-8859-5', 'iso-8859-6', 'iso-8859-7', 'iso-8859-8', 'iso-8859-10', 'iso-8859-13', 'iso-8859-14', 'iso-8859-15', 'iso-8859-16', 'koi8-r', 'koi8-u', 'macintosh', 'x-mac-cyrillic', 'big5', 'gbk', 'gb18030', 'shift_jis', 'euc-jp', 'iso-2022-jp', 'euc-kr'])

/** Reads the letters of a subtitle file, whichever way they were saved. */
export function decodeText (bytes, charset = 'auto') {
  let label = 'windows-1252'
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) label = 'utf-8'
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) label = 'utf-16le'
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) label = 'utf-16be'
  else if (charset !== 'auto') {
    try { label = new TextDecoder(charset).encoding } catch {}
    if (!LABELS.has(label)) label = 'windows-1252'
  } else {
    // In UTF-16 every other byte of plain letters is a zero.
    const zeros = [0, 0]
    const some = bytes.subarray(0, 4000)
    some.forEach((byte, n) => { if (byte === 0) zeros[n % 2]++ })
    if (zeros[1] > some.length / 5) label = 'utf-16le'
    else if (zeros[0] > some.length / 5) label = 'utf-16be'
    else {
      try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch {}
    }
  }
  return new TextDecoder(label).decode(bytes)
}

// ---------------------------------------------------------------------------
// Playlists

const fromUrl = text => {
  try { return decodeURIComponent(new URL(text).pathname) } catch { return null }
}
const unescape = text => text.replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, '\'').replace(/&#(x?)([0-9a-f]+);/gi, (all, hex, code) => String.fromCodePoint(Math.min(0x10ffff, parseInt(code, hex ? 16 : 10)))).replace(/&amp;/g, '&')

/** The files a playlist names, as full paths. Anything on the internet is left out. */
export function readList (text, file) {
  const dir = path.dirname(file)
  const kind = extension(file)
  let lines
  if (kind === 'pls') lines = [...text.matchAll(/^\s*File\d+\s*=\s*(.+?)\s*$/gim)].map(found => found[1])
  else if (kind === 'xspf') lines = [...text.matchAll(/<location>\s*(.*?)\s*<\/location>/gis)].map(found => unescape(found[1]))
  else lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'))
  return lines.map(line => {
    if (/^file:/i.test(line)) return fromUrl(line)
    if (/^[a-z][a-z\d+.-]*:\/\//i.test(line) || line.includes('\0')) return null
    if (kind === 'xspf') line = (() => { try { return decodeURIComponent(line) } catch { return line } })()
    return path.resolve(dir, line)
  }).filter(Boolean)
}

/** An .m3u8 playlist of [{ path, title, duration }], for files near `file` with short names. */
export function writeList (entries, file) {
  const dir = path.dirname(file)
  return ['#EXTM3U', ...entries.flatMap(entry => {
    const near = path.relative(dir, entry.path)
    return [`#EXTINF:${Math.round(entry.duration)},${entry.title.replace(/[\r\n]+/g, ' ')}`, near.startsWith('..') ? entry.path : near.startsWith('#') ? `./${near}` : near]
  })].join('\n') + '\n'
}
