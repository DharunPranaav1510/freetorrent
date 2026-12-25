// Kinds of films and sound that went wrong in the player once, and shouldn't again.

import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe } from '../src/player/describe.js'
import { audioArgs, measure, probe, run, SHIFT, stopAll, thumbArgs, videoArgs, videoStream } from '../src/player/ffmpeg.js'

let dir
const at = name => path.join(dir, name)
const make = (...args) => run('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args], { anyway: true })
const look = async name => describe(await probe(at(name)), at(name))
const GREEN = [0, 190, 0]
const plain = (size, rest = '') => ['-f', 'lavfi', '-i', `color=0x00BE00:s=${size}:r=25:d=2${rest}`]
const UNSAID = 'setparams=color_primaries=unknown:color_trc=unknown:colorspace=unknown'

/** The colour in the middle, as FFmpeg sees it: that goes by what the file says of itself. */
async function colourOf (file) {
  const [r, g, b] = await run('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', 'crop=2:2,format=rgb24', '-f', 'rawvideo', '-'])
  return [r, g, b]
}
const alike = (found, wanted, what) => assert.ok(found.every((value, n) => Math.abs(value - wanted[n]) <= 6), `${what} is ${found}, but should be about ${wanted}`)

/** What the window gets of a film: a file with one picture stream. */
async function passed (name, choice) {
  const item = await look(name)
  await fs.writeFile(at('out.mp4'), await run('ffmpeg', videoArgs(at(name), item.videos[0], { chip: false, begin: item.start, ...choice })))
  const { streams: [stream] } = await probe(at('out.mp4'))
  return { item, stream, colour: await colourOf(at('out.mp4')) }
}

before(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-media-')) })
after(async () => {
  stopAll()
  await fs.rm(dir, { recursive: true, force: true })
})

test('small films that don’t say which colours they have keep the older ones, and large films the newer', async () => {
  for (const [size, matrix, space, primaries] of [['720x576', 'bt601', 'smpte170m', 'bt470bg'], ['640x360', 'bt601', 'smpte170m', 'bt709'], ['1280x720', 'bt709', 'bt709', 'bt709']]) {
    await make(...plain(size), '-vf', `scale=out_color_matrix=${matrix}:out_range=tv,format=yuv420p,${UNSAID}`, '-c:v', 'libx264', '-preset', 'ultrafast', at('unsaid.mkv'))
    for (const copy of [true, false]) {
      const { stream, colour } = await passed('unsaid.mkv', { copy })
      // Chromium only believes a film that names all three.
      assert.deepEqual([stream.color_space, stream.color_primaries, stream.color_transfer], [space, primaries, 'bt709'], `${size}, ${copy ? 'copied' : 're-encoded'}`)
      alike(colour, GREEN, `${size}, ${copy ? 'copied' : 're-encoded'}, green`)
    }
  }
})

test('films made of red, green and blue, or of rare colour kinds, keep their colours', async () => {
  await make(...plain('1280x720'), '-vf', 'format=rgb24', '-c:v', 'qtrle', at('screen.mov'))
  await make(...plain('320x240'), '-vf', 'format=gbrp', '-c:v', 'ffv1', at('small.mkv'))
  await make(...plain('640x480'), '-vf', 'format=gbrp,zscale=min=gbr:m=ycgco:r=tv,format=yuv444p', '-c:v', 'ffv1', '-colorspace', 'ycgco', at('rare.mkv'))
  for (const name of ['screen.mov', 'small.mkv', 'rare.mkv']) alike((await passed(name, { copy: false })).colour, GREEN, name)
})

test('every name for colours that FFprobe gives is one that FFmpeg takes', async () => {
  const film = { codec_type: 'video', codec_name: 'h264', index: 0, width: 640, height: 360, pix_fmt: 'yuv420p' }
  const kinds = [
    ...['gbr', 'bt709', 'fcc', 'bt470bg', 'smpte170m', 'smpte240m', 'ycgco', 'bt2020nc', 'bt2020c', 'smpte2085', 'chroma-derived-nc', 'ictcp', 'ipt-c2'].map(color_space => ({ color_space })),
    ...['bt470m', 'film', 'bt2020', 'smpte428', 'smpte432', 'ebu3213', 'vgamut'].map(color_primaries => ({ color_primaries })),
    ...['gamma22', 'gamma28', 'linear', 'log100', 'iec61966-2-1', 'bt2020-10', 'smpte428', 'vlog'].map(color_transfer => ({ color_transfer }))
  ]
  await make(...plain('640x360'), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-frames:v', '1', at('one.mkv'))
  for (const said of kinds) {
    const { videos: [video] } = describe({ streams: [{ ...film, ...said }] }, 'a.mkv')
    for (const copy of [true, false]) await run('ffmpeg', videoArgs(at('one.mkv'), video, { copy, chip: false })).catch(err => assert.fail(`${JSON.stringify(said)}, ${copy ? 'copied' : 're-encoded'}: ${err.message}`))
  }
})

test('a full-range film isn’t washed out', async () => {
  await make(...plain('1280x720'), '-vf', 'scale=out_color_matrix=bt709:out_range=pc,format=yuvj420p', '-c:v', 'libx264', '-preset', 'ultrafast', at('full.mkv'))
  for (const copy of [true, false]) alike((await passed('full.mkv', { copy })).colour, GREEN, copy ? 'copied' : 're-encoded')
})

test('small pictures have the colours of the film', async () => {
  for (const [size, matrix] of [['720x576', 'bt601'], ['1280x720', 'bt709']]) {
    await make(...plain(size), '-vf', `scale=out_color_matrix=${matrix}:out_range=tv,format=yuv420p,${UNSAID}`, '-c:v', 'libx264', '-preset', 'ultrafast', at('unsaid.mkv'))
    const item = await look('unsaid.mkv')
    await fs.writeFile(at('small.jpg'), await run('ffmpeg', thumbArgs(at('unsaid.mkv'), item.videos[0], { at: 1 })))
    // Everything that shows a JPEG takes it for this kind, whatever it says.
    const [r, g, b] = await run('ffmpeg', ['-v', 'error', '-i', at('small.jpg'), '-vf', 'setparams=colorspace=smpte170m:range=pc,crop=2:2,format=rgb24', '-f', 'rawvideo', '-'])
    alike([r, g, b], GREEN, size)
  }
})

test('a film cut without re-encoding keeps the pictures its beginning is built on', async () => {
  // Whole pictures are 4 seconds apart, so the cut at 1.5 needs the one at 0, which an edit list hides.
  await make('-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=25:d=8', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '100', at('whole.mp4'))
  await make('-ss', '1.5', '-i', at('whole.mp4'), '-c', 'copy', at('cut.mp4'))
  const item = await look('cut.mp4')
  const bytes = await run('ffmpeg', videoArgs(at('cut.mp4'), item.videos[0], { begin: item.start }))
  await fs.writeFile(at('out.mp4'), bytes)
  const first = String(await run('ffprobe', ['-v', 'error', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', at('out.mp4')])).split('\n')[0]
  assert.match(first, /,K/)
  assert.ok(parseFloat(first) - SHIFT - item.start < -1.4, 'the window needs the whole picture from before the start')
})

test('sound that nobody can read is still listed next to a picture, so the window can say so', () => {
  const film = { codec_type: 'video', codec_name: 'h264', width: 640, height: 360, index: 0 }
  const unread = { codec_type: 'audio', codec_name: 'ac4', channels: 0, index: 1 }
  const read = { codec_type: 'audio', codec_name: 'aac', channels: 2, index: 2 }
  assert.deepEqual(describe({ streams: [film, unread] }, 'a.ts').audios.map(({ codec }) => codec), ['ac4'])
  assert.deepEqual(describe({ streams: [film, unread, read] }, 'a.ts').audios.map(({ codec }) => codec), ['aac'])
  assert.equal(describe({ streams: [unread] }, 'a.ts'), null)
})

test('the length of a recording that doesn’t say it is found by reading it', async () => {
  // Written as it was recorded, so nothing at the start knows how it ended.
  await make('-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=25:d=9', '-c:v', 'libx264', '-preset', 'ultrafast', '-f', 'matroska', '-live', '1', at('broken-off.mkv'))
  await make('-i', at('broken-off.mkv'), '-c', 'copy', at('raw.h264'))
  for (const name of ['broken-off.mkv', 'raw.h264']) {
    const item = await look(name)
    assert.equal(item.duration, 0, name)
    const found = await measure(at(name), item.videos[0], item.start)
    assert.ok(Math.abs(found - 9) < 0.05, `${name} is ${found} seconds long`)
  }
})

test('a raw film can be jumped in, though it has no times', async () => {
  for (const [name, ...kind] of [['raw.h264', 'libx264'], ['raw.hevc', 'libx265', '-x265-params', 'log-level=none'], ['raw.m2v', 'mpeg2video']]) {
    await make('-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=25:d=12', '-c:v', ...kind, '-pix_fmt', 'yuv420p', '-g', '50', at(name))
    const info = await probe(at(name))
    const { start: begin, videos: [video] } = describe(info, at(name))
    for (const copy of [true, false]) {
      const { body } = await videoStream(at(name), video, { at: 9.1, copy, chip: false, begin, format: info.format.format_name })
      await fs.writeFile(at('out.mp4'), Buffer.from(await new Response(body).arrayBuffer()))
      const times = String(await run('ffprobe', ['-v', 'error', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', at('out.mp4')])).trim().split('\n').map(line => parseFloat(line) - SHIFT)
      const [first, last] = [Math.min(...times), Math.max(...times)]
      assert.ok(copy ? first > 7.5 && first < 9.1 : Math.abs(first - 9.1) < 0.05, `${name}, ${copy ? 'copied' : 're-encoded'}, starts at ${first}`)
      assert.ok(Math.abs(last - 11.96) < 0.2, `${name}, ${copy ? 'copied' : 're-encoded'}, ends at ${last}`)
    }
  }
})

test('raw TrueHD sound can be jumped in, though FFmpeg then counts from zero again', async () => {
  await make('-f', 'lavfi', '-i', 'sine=r=48000:d=12', '-c:a', 'truehd', '-strict', '-2', at('raw.thd'))
  const { audios: [audio] } = await look('raw.thd')
  await fs.writeFile(at('out.mp4'), await run('ffmpeg', audioArgs(at('raw.thd'), audio, { at: 9, format: 'truehd' })))
  const times = String(await run('ffprobe', ['-v', 'error', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', at('out.mp4')])).trim().split('\n').map(line => parseFloat(line) - SHIFT)
  assert.ok(Math.abs(times[0] - 9) < 0.01 && Math.abs(times.at(-1) - 12) < 0.15, `goes from ${times[0]} to ${times.at(-1)}`)
})

test('films with 9 bits for each colour are re-encoded, because Chromium shows them dark and green', () => {
  const film = { codec_type: 'video', codec_name: 'h264', profile: 'High 10', level: 40, width: 640, height: 360, index: 0 }
  assert.equal(describe({ streams: [{ ...film, pix_fmt: 'yuv420p9le' }] }, 'a.mkv').videos[0].mime, null)
  assert.match(describe({ streams: [{ ...film, pix_fmt: 'yuv420p10le' }] }, 'a.mkv').videos[0].mime, /avc1/)
})
