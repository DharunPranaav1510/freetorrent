// Everything that runs FFmpeg: reading what is in a file, and turning it into
// something the window can play. Imports nothing from Electron, so tests can
// run it in plain Node.

import { spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import path from 'node:path'

/** Times are moved this far forward on the way out, because a film's first
 *  picture can be stamped just before zero, which MP4 can't write down. The
 *  window moves them back with `timestampOffset`. */
export const SHIFT = 10

const MAC = process.platform === 'darwin'
const MISSING = 'Undertow’s media tools are missing, so films and music can’t be played. Install Undertow again.'
const LOCAL = ['-protocol_whitelist', 'file,pipe,crypto'] // Never the internet.
const QUIET = ['-hide_banner', '-loglevel', 'error', '-nostdin']

const usable = file => {
  try { accessSync(file, constants.X_OK); return true } catch { return false }
}

/** Finds FFmpeg: inside the app, then where scripts/get-ffmpeg.js puts it, then
 *  wherever this computer keeps its commands. Null if there is none. */
export function findTools ({ resources = process.resourcesPath, root = path.join(import.meta.dirname, '..', '..'), PATH = process.env.PATH } = {}) {
  const places = [
    resources && path.join(resources, 'ffmpeg'),
    path.join(root, 'vendor', 'ffmpeg', `${process.platform}-${process.arch}`),
    ...(PATH || '').split(path.delimiter)
  ]
  const dir = places.find(place => place && usable(path.join(place, 'ffmpeg')) && usable(path.join(place, 'ffprobe')))
  return dir ? { ffmpeg: path.join(dir, 'ffmpeg'), ffprobe: path.join(dir, 'ffprobe') } : null
}

let tools
export const useTools = found => { tools = found }
function tool (name) {
  tools ??= findTools()
  if (!tools) throw new Error(MISSING)
  return tools[name]
}

const running = new Set()
const streams = new Set()

function start (name, args, stdin = 'ignore') {
  const child = spawn(tool(name), args, { stdio: [stdin, 'pipe', 'pipe'], windowsHide: true })
  running.add(child)
  const gone = () => { running.delete(child); streams.delete(child) }
  child.once('exit', gone)
  child.once('error', gone)
  return child
}

/** Stops every FFmpeg at once: when the window closes or the app quits. */
export function stopAll () {
  for (const child of running) child.kill('SIGKILL')
}
/** Stops only what is being played, not a file that is being looked at or kept. */
export function stopStreams () {
  for (const child of streams) child.kill('SIGKILL')
}
export const runningCount = () => running.size
process.once('exit', stopAll)

/** Runs a tool to the end and resolves with what it wrote. `anyway` is for
 *  FFmpeg calls that do their job but still end with a complaint. */
export function run (name, args, { signal, limit = 200_000_000, input, timeout = 0, anyway = false } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const child = start(name, args, input === undefined ? 'ignore' : 'pipe')
    const out = []
    let size = 0
    let words = ''
    let problem = null
    const stop = why => { problem ??= why; child.kill('SIGKILL') }
    const abort = () => stop(signal.reason)
    signal?.addEventListener('abort', abort, { once: true })
    const timer = timeout && setTimeout(() => stop(new Error(`${name} took too long`)), timeout)
    child.stdout.on('data', data => {
      size += data.length
      if (size > limit) stop(new Error('Too much to read'))
      else out.push(data)
    })
    child.stderr.on('data', data => { words = (words + data).slice(-4000) })
    if (input !== undefined) {
      child.stdin.on('error', () => {}) // It may stop before it has read everything.
      child.stdin.end(input)
    }
    const end = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
    child.once('error', err => { end(); reject(err) })
    child.once('close', code => {
      end()
      if (problem) reject(problem)
      else if (code === 0 || (anyway && size)) resolve(Buffer.concat(out))
      else reject(new Error(words.trim() || `${name} stopped (${code})`))
    })
  })
}

export async function probe (file, { signal } = {}) {
  return JSON.parse(await run('ffprobe', ['-hide_banner', '-loglevel', 'error', ...LOCAL, '-of', 'json', '-show_format', '-show_streams', '-show_chapters', '-i', `file:${file}`], { signal, timeout: 30_000 }))
}

/** How long a file is that doesn't say so itself, such as a recording that was
 *  broken off. That takes reading all of it, a few seconds for the largest.
 *  Zero if there is no telling. */
export async function measure (file, { index, fps = 0 }, begin, { signal } = {}) {
  const lines = String(await run('ffprobe', ['-hide_banner', '-loglevel', 'error', ...LOCAL, '-select_streams', String(index), '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', '-i', `file:${file}`], { signal, timeout: 120_000, anyway: true })).trim().split('\n')
  const last = lines.reduce((latest, line) => Math.max(latest, parseFloat(line) || 0), 0)
  const one = fps ? 1 / fps : 0
  return last ? last - begin + one : lines.length * one // Raw pictures have no times, so they are counted.
}

// ---------------------------------------------------------------------------
// Playing

const packed = (later = 0) => ['-map_metadata', '-1', '-map_chapters', '-1', '-copyts', '-avoid_negative_ts', 'disabled', '-use_editlist', '0', '-output_ts_offset', String(SHIFT + later), '-f', 'mp4', '-movflags', '+frag_keyframe+empty_moov+default_base_moof+frag_discont', 'pipe:1']

const from = (file, at) => [...(at > 0 ? ['-ss', at.toFixed(6)] : []), ...LOCAL, '-i', `file:${file}`]

/** Enough for the eye, and never more than a Mac's chip can write in real time. */
function bitrate ({ width, height, fps }) {
  const speed = Math.min(width * height, 3840 * 2160) * Math.min(Math.max(fps || 25, 24), 60)
  return Math.round(Math.min(80e6, Math.max(3e6, speed * 0.16)))
}

/** The size to re-encode to: even numbers, and at most 4K. */
function outSize ({ width, height, rotation }) {
  if (rotation % 180) [width, height] = [height, width]
  const less = Math.min(1, 3840 / Math.max(width, height), 2160 / Math.min(width, height))
  return [width, height].map(side => Math.max(2, Math.round(side * less / 2) * 2))
}

const ORDINARY = /^(bt709|bt470bg|smpte170m|smpte240m|fcc|bt2020nc)$/ // All that FFmpeg's own scaler can read.

/** Steps that say which colours the picture has, and turn those that Chromium
 *  or FFmpeg's scaler can't work with into HD's. */
function colourSteps (colours) {
  if (!colours) return []
  const { matrix, primaries, transfer } = colours
  const curve = { gamma22: 'bt470m', gamma28: 'bt470bg' }[transfer] ?? transfer // This filter has names of its own.
  const say = space => `setparams=color_primaries=${primaries}:color_trc=${curve}:colorspace=${space}`
  if (ORDINARY.test(matrix)) return [say(matrix)]
  if (matrix === 'gbr') return ['scale=out_color_matrix=bt709:out_range=tv', 'format=yuv444p', say('bt709')]
  if (matrix === 'ycgco' || matrix === 'bt2020c') return [say(matrix), 'zscale=m=bt709:r=tv', say('bt709')]
  return [say('bt709')] // Nothing here can read these. Odd colours are better than no picture.
}

/** The steps from HDR to ordinary colours. Not every HDR film says which
 *  colours it has, and zscale won't guess. */
const toOrdinary = ({ hlg }) => `setparams=color_primaries=bt2020:color_trc=${hlg ? 'arib-std-b67' : 'smpte2084'}:colorspace=bt2020nc,zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv`

/** For a picture that is passed on as it is: writes its colours next to it. */
const colourTags = ({ colours }) => colours ? ['-color_primaries', colours.primaries, '-color_trc', colours.transfer, '-colorspace', colours.matrix === 'gbr' ? 'rgb' : colours.matrix, '-color_range', colours.range] : []

/**
 * FFmpeg's instructions for the picture. `video` is the item's description of
 * the track. `burn` paints a picture subtitle track into it, `burnDelay`
 * seconds later. `hdr` keeps HDR when re-encoding, as HEVC; without it HDR is
 * turned into ordinary colours. `chip` uses the Mac's own video hardware.
 * `key` is where the last whole picture before `at` is, for files that can't
 * find it themselves (see `keyBefore`), and `bytes` its place in the file if
 * there is no other way to it. `begin` is the file's own first time.
 */
export function videoArgs (file, video, { at = 0, copy = true, deinterlace = false, burn = null, burnDelay = 0, hdr = false, chip = MAC, key = null, bytes = null, begin = 0 } = {}) {
  const source = bytes !== null ? ['-skip_initial_bytes', String(bytes), ...from(file, 0)] : key === null ? from(file, at) : ['-noaccurate_seek', ...from(file, key)]
  const later = bytes === null ? 0 : key // What is skipped isn't counted.
  if (copy && !deinterlace && burn === null) {
    return [...QUIET, '-fflags', '+genpts', ...source, '-map', `0:${video.index}`, '-c:v', 'copy', ...colourTags(video), ...(video.hevc ? ['-tag:v', 'hvc1'] : []), ...packed(later)]
  }
  const deep = Boolean(video.hdr && hdr && chip)
  const [width, height] = outSize(video)
  const [wide, tall] = video.rotation % 180 ? [video.height, video.width] : [video.width, video.height]
  const steps = key === null ? [] : [`trim=start=${(at + begin - later).toFixed(6)}`]
  if (deinterlace) steps.push('bwdif=mode=send_field:deint=all')
  if (!video.hdr) steps.push(...colourSteps(video.colours))
  if (width !== wide || height !== tall) steps.push(`scale=${width}:${height}`)
  if (video.hdr && !deep) steps.push(toOrdinary(video))
  const last = `format=${deep ? 'p010le' : 'yuv420p'}`
  const paint = burn === null
    ? ['-map', `0:${video.index}`, '-vf', [...steps, last].join(',')]
    : ['-filter_complex', `[0:${video.index}]${[...steps, 'null'].join(',')}[v];[0:${burn}]scale=${width}:${height}:flags=bilinear,setpts=PTS+(${burnDelay})/TB[s];[v][s]overlay=eof_action=pass:format=auto,${last}[out]`, '-map', '[out]']
  const rate = String(bitrate(video))
  const codec = deep
    ? ['-c:v', 'hevc_videotoolbox', '-profile:v', 'main10', '-tag:v', 'hvc1', '-allow_sw', '1', '-b:v', rate, '-color_primaries', 'bt2020', '-color_trc', video.hlg ? 'arib-std-b67' : 'smpte2084', '-colorspace', 'bt2020nc']
    : chip
      ? ['-c:v', 'h264_videotoolbox', '-profile:v', 'high', '-allow_sw', '1', '-b:v', rate]
      : ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-profile:v', 'high']
  // Falls back to the processor by itself if the chip can't read this one.
  const decode = chip && ['h264', 'hevc', 'vp9', 'av1', 'prores'].includes(video.codec) ? ['-hwaccel', 'videotoolbox'] : []
  return [...QUIET, ...decode, ...source, ...paint, ...codec, '-bf', '0', '-g', '48', '-fps_mode', 'vfr', '-enc_time_base', '1:90000', '-frag_duration', '250000', ...packed(later)]
}

/** Chromium takes FLAC up to 192,000 Hz. Higher ones are halved until they fit. */
function playRate (rate) {
  while (rate > 192000) rate /= 2
  return Number.isInteger(rate) && rate >= 4000 ? rate : 48000
}

const LAYOUTS = new Set(['mono', 'stereo', '3.0', 'quad', 'quad(side)', '5.0', '5.0(side)', '5.1', '5.1(side)', '6.1', '7.1'])

/** The nearest set of speakers that FLAC knows, without losing any of them. */
function speakers ({ layout, channels }) {
  if (LAYOUTS.has(layout)) return layout
  if (channels <= 2) return channels === 1 ? 'mono' : 'stereo'
  if (!layout && channels === 4) return 'quad'
  return channels <= 6 ? '5.1' : '7.1'
}

/** FFmpeg's instructions for the sound: lossless, without gaps, and starting
 *  exactly at `at`, which may be a little below zero for sound that is played
 *  late. `begin` is the file's own first time (item.start), and `format`
 *  FFmpeg's name for the kind of file. */
export function audioArgs (file, audio, { at = 0, pitch = 0, begin = 0, format = '' } = {}) {
  const rate = playRate(audio.rate)
  const lost = at > 0 && /^(mlp|truehd)$/.test(format) // After a jump in one of these, FFmpeg counts from zero again.
  // Silence fills any gap, so that the film never waits for sound that isn't
  // there. The rate changes in a step of its own, because FFmpeg would count
  // `first_pts` at the old rate.
  const steps = [...(lost ? [`asetpts=PTS+${at.toFixed(6)}/TB`] : []), ...(rate === audio.rate ? [] : [`aresample=${rate}`]), `aresample=async=1:first_pts=${Math.round((at + begin) * rate)}`]
  if (pitch) {
    const higher = 2 ** (pitch / 12)
    // Sped up or slowed down to change the pitch, then stretched back. These
    // steps lose track of time, so it is counted again from the first sample.
    steps.push('asetpts=N/SR/TB', `asetrate=${Math.round(rate * higher)}`, `aresample=${rate}`, `atempo=${(rate / Math.round(rate * higher)).toFixed(8)}`, `asetpts=N/SR/TB+(${(at + begin).toFixed(6)})/TB`)
  }
  const deep = audio.bits > 16
  steps.push(`aformat=sample_fmts=${deep ? 's32' : 's16'}:channel_layouts=${speakers(audio)}`)
  return [...QUIET, ...(lost ? ['-noaccurate_seek'] : []), ...from(file, at), '-map', `0:${audio.index}`, '-af', steps.join(','), '-c:a', 'flac', '-compression_level', '1', ...(deep ? ['-bits_per_raw_sample', '24'] : []), '-strict', '-2', '-frag_duration', '500000', ...packed()]
}

/** Starts FFmpeg and hands over what it writes, only as fast as it is read.
 *  Resolves once there is something to hand over. */
export async function stream (args, signal) {
  signal?.throwIfAborted()
  const child = start('ffmpeg', args)
  streams.add(child)
  const stop = () => child.kill('SIGKILL')
  signal?.addEventListener('abort', stop, { once: true })
  let words = ''
  child.stderr.on('data', data => { words = (words + data).slice(-4000) })
  const ended = new Promise(resolve => {
    child.once('error', err => { words ||= err.message; child.stdout.destroy(); resolve(1) })
    child.once('close', code => { signal?.removeEventListener('abort', stop); resolve(code) })
  })
  const chunks = child.stdout[Symbol.asyncIterator]()
  const next = () => chunks.next().catch(() => ({ done: true }))
  const first = await next()
  if (first.done) {
    const code = await ended
    signal?.throwIfAborted()
    if (code) throw new Error(words.trim() || `FFmpeg stopped (${code})`)
  }
  let waiting = first
  return new ReadableStream({
    async pull (controller) {
      const { done, value } = waiting || await next()
      waiting = null
      if (!done) return controller.enqueue(value)
      const code = await ended
      if (words) console.log(`FFmpeg: ${words.trim().slice(-500)}`)
      if (code) controller.error(new Error('FFmpeg stopped'))
      else controller.close()
    },
    cancel: stop
  }, { highWaterMark: 1 })
}

// These have no list of where the whole pictures are. Asked for a time, FFmpeg
// would start at the next one, which can be ten seconds too late.
const LOOSE = /\b(mpegts|mpeg)\b/
// And these are nothing but pictures, without a time, so FFmpeg can't jump at all.
const RAW = /^(h264|hevc|m4v|mpegvideo|obu|vvc)$/

/** The time of the last whole picture before `at`, or null if FFmpeg finds it
 *  by itself. `format` is FFmpeg's name for the kind of file. */
export async function keyBefore (file, video, { at, begin, format }, signal) {
  if (!at || !LOOSE.test(format)) return null
  for (const back of [12, 60]) {
    const early = Math.max(0, at - back)
    const lines = String(await run('ffprobe', ['-hide_banner', '-loglevel', 'error', ...LOCAL, '-select_streams', String(video.index), '-read_intervals', `${(early + begin).toFixed(3)}%${(at + begin).toFixed(3)}`, '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', '-i', `file:${file}`], { signal, timeout: 15_000 })).split('\n')
    const keys = lines.filter(line => /,K/.test(line)).map(line => parseFloat(line) - begin).filter(time => time <= at)
    if (keys.length) return Math.max(0, Math.max(...keys) - 0.001)
    if (!early) return 0
  }
  return null
}

/** The last whole picture before `at` in a raw film: its time, by counting all
 *  that come before it, and its place in the file. */
async function wholeBefore (file, { index, fps }, at, signal) {
  const one = 1 / (fps || 25)
  const lines = String(await run('ffprobe', ['-hide_banner', '-loglevel', 'error', ...LOCAL, '-select_streams', String(index), '-read_intervals', `%+#${Math.floor(at / one) + 1}`, '-show_entries', 'packet=pos,flags', '-of', 'csv=p=0', '-i', `file:${file}`], { signal, timeout: 60_000 })).split('\n')
  const last = lines.findLastIndex(line => /,K/.test(line))
  return last > 0 ? { key: last * one, bytes: parseInt(lines[last]) } : { key: 0, bytes: 0 }
}

/** The picture, by the Mac's chip if it can and by the processor if it can't.
 *  Resolves with the stream and the name of what made it ("copy" if nothing did). */
export async function videoStream (file, video, { format = '', ...choice }, signal) {
  if (choice.at && RAW.test(format)) Object.assign(choice, await wholeBefore(file, video, choice.at, signal))
  else choice.key = await keyBefore(file, video, { at: choice.at, begin: choice.begin, format }, signal).catch(() => null)
  const go = async more => {
    const args = videoArgs(file, video, { ...choice, ...more })
    return { body: await stream(args, signal), encoder: args[args.indexOf('-c:v') + 1] }
  }
  try {
    return await go()
  } catch (err) {
    const copied = choice.copy && !choice.deinterlace && (choice.burn ?? null) === null
    if (signal?.aborted || copied || !(choice.chip ?? MAC) || choice.hdr) throw err
    return go({ chip: false })
  }
}

// ---------------------------------------------------------------------------
// Subtitles, fonts and pictures

/** A text track as ASS, with its times counted from zero. */
export const subsArgs = (file, sub) => [...QUIET, ...(sub.codec === 'dvb_teletext' ? ['-txt_format', 'ass'] : []), ...from(file, 0), '-map', `0:${sub.index}`, '-c:s', sub.codec === 'ass' ? 'copy' : 'ass', '-f', 'ass', 'pipe:1']

/** A picture track of a Blu-ray, as it is. */
export const supArgs = (file, sub) => [...QUIET, ...from(file, 0), '-map', `0:${sub.index}`, '-c:s', 'copy', '-f', 'sup', 'pipe:1']

const SUB_FORMATS = { '.srt': 'srt', '.vtt': 'webvtt', '.smi': 'sami', '.sami': 'sami' }

/** Turns the text of a subtitle file into ASS. `fps` is for old formats that count pictures. */
export async function subsFromText (text, name, { fps, signal } = {}) {
  if (/^\s*\[script info\]/i.test(text)) return text
  const kind = path.extname(name).toLowerCase()
  const tries = [SUB_FORMATS[kind] && ['-f', SUB_FORMATS[kind]], fps && /^\s*\{\d+\}\{\d*\}/.test(text) && ['-f', 'microdvd', '-subfps', String(fps)], []].filter(Boolean)
  let problem
  for (const format of tries) {
    try {
      const made = String(await run('ffmpeg', [...QUIET, ...format, ...LOCAL, '-i', 'pipe:0', '-map', '0:s:0', '-copyts', '-c:s', 'ass', '-f', 'ass', 'pipe:1'], { input: text, signal, timeout: 30_000 }))
      if (made.includes('\nDialogue:')) return made
      problem = new Error('No subtitles in there')
    } catch (err) {
      problem = err
    }
  }
  throw problem
}

/** Something attached to the file, such as a font. FFmpeg then complains that there is nothing else to do. */
export const attachment = (file, index, signal) => run('ffmpeg', [...QUIET, '-y', `-dump_attachment:${index}`, 'pipe:1', ...from(file, 0)], { signal, limit: 60_000_000, anyway: true })

export const cover = (file, index, signal) => run('ffmpeg', [...QUIET, ...from(file, 0), '-map', `0:${index}`, '-frames:v', '1', '-c', 'copy', '-f', 'image2pipe', 'pipe:1'], { signal, limit: 60_000_000 })

/** One small picture from around `at`: the nearest one before it that is quick to read. */
export function thumbArgs (file, video, { at = 0, width = 200 } = {}) {
  const shape = Math.max(2, Math.round(width / video.aspect / 2) * 2)
  // A JPEG always has the older colours, over the full range.
  const colours = video.hdr ? [toOrdinary(video)] : colourSteps(video.colours)
  const steps = [`scale=${width}:${shape}:flags=bilinear`, ...colours, 'scale=out_color_matrix=bt601:out_range=full', 'setsar=1', 'format=yuv420p']
  return [...QUIET, '-skip_frame', 'nokey', '-noaccurate_seek', ...from(file, at), '-map', `0:${video.index}`, '-frames:v', '1', '-vf', steps.join(','), '-fps_mode', 'passthrough', '-strict', '-2', '-q:v', '5', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1']
}

// ---------------------------------------------------------------------------
// Keeping a part of it

/** Copies a part of the file as it is into an MKV. `out` may be there already, empty. */
export function clipArgs (file, item, { from: begin, to, audio, out }) {
  const sound = item.audios.some(({ index }) => index === audio) ? [audio] : audio === null ? [] : item.audios.map(({ index }) => index)
  const maps = [...item.videos.slice(0, 1).map(({ index }) => index), ...sound].flatMap(index => ['-map', `0:${index}`])
  return [...QUIET, '-y', ...from(file, begin), '-t', (to - begin).toFixed(3), ...maps, '-map_chapters', '-1', '-c', 'copy', '-avoid_negative_ts', 'make_zero', '-f', 'matroska', `file:${out}`]
}
