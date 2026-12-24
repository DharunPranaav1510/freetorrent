// Everything that runs FFmpeg: reading what is in a file, and turning it into
// something the window can play. Imports nothing from Electron, so tests can
// run it in plain Node.

import { spawn } from 'node:child_process'

/** Times are moved this far forward on the way out, because a film's first
 *  picture can be stamped just before zero, which MP4 can't write down. The
 *  window moves them back with `timestampOffset`. */
export const SHIFT = 10

let tools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' }
export const useTools = found => { tools = found }

const QUIET = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe']

/** Runs a tool to the end and resolves with what it wrote. */
export function run (tool, args, { signal, limit = 200_000_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(tools[tool], args, { signal, stdio: ['ignore', 'pipe', 'pipe'] })
    const out = []
    let size = 0
    let words = ''
    child.stdout.on('data', data => { size += data.length; if (size > limit) child.kill('SIGKILL'); else out.push(data) })
    child.stderr.on('data', data => { words = (words + data).slice(-4000) })
    child.once('error', reject)
    child.once('close', code => code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(words.trim() || `${tool} stopped (${code})`)))
  })
}

export async function probe (file) {
  return JSON.parse(await run('ffprobe', ['-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe', '-of', 'json', '-show_format', '-show_streams', '-show_chapters', '-i', `file:${file}`]))
}

const PACKED = ['-copyts', '-avoid_negative_ts', 'disabled', '-use_editlist', '0', '-output_ts_offset', String(SHIFT), '-f', 'mp4', '-movflags', '+frag_keyframe+empty_moov+default_base_moof+frag_discont', 'pipe:1']

export function videoArgs (file, { at = 0, track = 0, copy = true, hevc = false } = {}) {
  const codec = copy ? ['-c:v', 'copy', ...(hevc ? ['-tag:v', 'hvc1'] : [])] : ['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-pix_fmt', 'yuv420p']
  return [...QUIET, '-ss', String(at), '-i', `file:${file}`, '-map', `0:${track}`, ...codec, ...PACKED]
}

export function audioArgs (file, { at = 0, track = 0 } = {}) {
  return [...QUIET, '-ss', String(at), '-i', `file:${file}`, '-map', `0:${track}`, '-c:a', 'flac', '-strict', '-2', '-frag_duration', '500000', ...PACKED]
}

/** Starts FFmpeg and hands over what it writes, only as fast as it is read. */
export function stream (args, signal) {
  const child = spawn(tools.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  const stop = () => child.kill('SIGKILL')
  signal?.addEventListener('abort', stop, { once: true })
  child.stderr.on('data', data => console.log(`FFmpeg: ${String(data).trim().slice(0, 500)}`))
  child.once('error', err => child.stdout.destroy(err))
  child.stdout.on('error', () => {})
  const chunks = child.stdout[Symbol.asyncIterator]()
  return new ReadableStream({
    async pull (controller) {
      const { done, value } = await chunks.next()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel: stop
  }, { highWaterMark: 2 })
}
