import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { decodeText, describe, firstFilm, fontsIn, isMedia, mimeOf, readList, subLanguage, writeList } from '../src/player/describe.js'
import { attachment, audioArgs, clipArgs, cover, findTools, keyBefore, probe, run, runningCount, SHIFT, stopAll, stopStreams, stream, subsArgs, subsFromText, supArgs, thumbArgs, videoArgs, videoStream } from '../src/player/ffmpeg.js'

let dir
const at = name => path.join(dir, name)
const make = (...args) => run('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args], { anyway: true })
const PICTURE = ['-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=25:d=24']
const BEEPS = ['-f', 'lavfi', '-i', 'aevalsrc=\'if(lt(mod(t,1),0.05),0.5*sin(2*PI*1000*t),0)\':s=48000:d=24'] // One on each second.

const look = async name => {
  const info = await probe(at(name))
  return { info, item: describe(info, at(name)) }
}
const times = async bytes => {
  await fs.writeFile(at('out.mp4'), bytes)
  const text = await run('ffprobe', ['-v', 'error', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', at('out.mp4')])
  return String(text).trim().split('\n').map(parseFloat).sort((a, b) => a - b)
}
const near = (found, wanted, room = 0.05) => assert.ok(Math.abs(found - wanted) <= room, `${found} should be about ${wanted}`)

/** A Blu-ray subtitle: a white box from second `from` to `to`. FFmpeg can't draw one itself. */
function boxSubs (from, to) {
  const u16 = n => [n >> 8, n & 255]
  const part = (time, type, body) => {
    const head = Buffer.alloc(13)
    head.write('PG')
    head.writeUInt32BE(time * 90000, 2)
    head[10] = type
    head.writeUInt16BE(body.length, 11)
    return Buffer.concat([head, Buffer.from(body)])
  }
  const lines = Array.from({ length: 40 }, () => [0, 0xc0, 200, 1, 0, 0]).flat()
  const size = [...u16(320), ...u16(240), 0x10]
  const place = [1, 0, ...u16(60), ...u16(180), ...u16(200), ...u16(40)]
  const on = time => [
    part(time, 0x16, [...size, 0, 1, 0x80, 0, 0, 1, 0, 0, 0, 0, ...u16(60), ...u16(180)]),
    part(time, 0x17, place),
    part(time, 0x14, [0, 0, 1, 235, 128, 128, 255]),
    part(time, 0x15, [0, 0, 0, 0xc0, 0, ...u16(lines.length + 4), ...u16(200), ...u16(40), ...lines]),
    part(time, 0x80, [])
  ]
  const off = time => [part(time, 0x16, [...size, 0, 2, 0, 0, 0, 0]), part(time, 0x17, place), part(time, 0x80, [])]
  return Buffer.concat([...off(0), ...on(from), ...off(to)])
}

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-player-'))
  await fs.writeFile(at('words.srt'), '1\n00:00:02,000 --> 00:00:05,000\nHello\n\n2\n00:00:12,000 --> 00:00:14,000\nÜber <i>this</i>\n')
  await fs.writeFile(at('chapters.txt'), ';FFMETADATA1\ntitle=A film\n[CHAPTER]\nTIMEBASE=1/1\nSTART=0\nEND=10\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1\nSTART=10\nEND=24\n')
  await fs.writeFile(at('box.sup'), boxSubs(6, 9))
  await fs.writeFile(at('letters.ttf'), 'not really a font')
  await make(...PICTURE, '-frames:v', '1', at('front.png'))
  await make(...PICTURE, ...BEEPS, '-i', at('words.srt'), '-i', at('chapters.txt'), '-map', '0', '-map', '1', '-map', '2', '-map_metadata', '3', '-map_chapters', '3',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'pcm_s24le', '-c:s', 'srt', '-metadata:s:a:0', 'language=tam', '-metadata:s:s:0', 'language=eng', '-disposition:s:0', 'forced',
    '-attach', at('letters.ttf'), '-metadata:s:t', 'mimetype=font/ttf', '-metadata:s:t', 'filename=letters.ttf', at('film.mkv'))
  // A recording from television: starts at 500 seconds, and whole pictures are 10 s apart.
  await make('-i', at('film.mkv'), '-map', '0:0', '-map', '0:1', '-c:v', 'copy', '-c:a', 'mp2', '-output_ts_offset', '500', at('tv.ts'))
  await make('-f', 'lavfi', '-i', 'color=navy:s=320x240:r=25:d=12', '-i', at('box.sup'), '-map', '0', '-map', '1', '-map', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-c:s:0', 'copy', '-c:s:1', 'dvdsub', at('pictures.mkv'))
  await make(...PICTURE, '-i', at('film.mkv'), '-map', '0', '-map', '1:1', '-c:v', 'mpeg4', '-c:a', 'mp3', '-t', '8', at('old.avi'))
  await make('-i', at('film.mkv'), '-i', at('front.png'), '-map', '0:1', '-map', '1', '-c:a', 'flac', '-c:v', 'copy', '-disposition:v', 'attached_pic', '-metadata', 'artist=Someone', '-metadata', 'date=1999-02-03', '-metadata', 'title=A song', at('song.flac'))
})
after(async () => {
  stopAll()
  await fs.rm(dir, { recursive: true, force: true })
})

test('a film is described with everything in it', async () => {
  const { info, item } = await look('film.mkv')
  assert.equal(item.kind, 'video')
  assert.equal(item.name, 'film')
  assert.match(item.videos[0].mime, /^video\/mp4; codecs="avc1\.[0-9a-f]{6}"$/)
  assert.deepEqual([item.videos[0].width, item.videos[0].height, item.videos[0].fps, item.videos[0].bits], [320, 240, 25, 8])
  assert.deepEqual([item.audios[0].index, item.audios[0].codec, item.audios[0].language, item.audios[0].bits], [1, 'pcm_s24le', 'tam', 24])
  assert.deepEqual(item.subs.map(({ index, kind, language, forced }) => [index, kind, language, forced]), [[2, 'text', 'eng', true]])
  assert.deepEqual(item.chapters.map(({ title }) => title), ['One', 'Chapter 2'])
  assert.equal(item.tags.title, 'A film')
  assert.equal(item.fonts, true)
  assert.equal(String(await attachment(at('film.mkv'), fontsIn(info)[0].index)), 'not really a font')
})

test('music with a cover is music, and its cover comes out as it was', async () => {
  const { item } = await look('song.flac')
  assert.equal(item.kind, 'audio')
  assert.deepEqual([item.cover, item.videos.length, item.tags.artist, item.tags.year], [true, 0, 'Someone', '1999'])
  assert.deepEqual(await cover(at('song.flac'), 1), await fs.readFile(at('front.png')))
})

test('a list of other files that calls itself a film is refused', async () => {
  await fs.writeFile(at('list.mkv'), 'ffconcat version 1.0\nfile film.mkv\n')
  const { info, item } = await look('list.mkv')
  assert.equal(info.format.format_name, 'concat')
  assert.equal(item, null)
})

test('a file can’t flood the window with chapters', async () => {
  const { info } = await look('film.mkv')
  assert.equal(describe({ ...info, chapters: Array(50_000).fill(info.chapters[0]) }, 'a.mkv').chapters.length, 1000)
})

test('text and pictures are not films', async () => {
  assert.equal(describe(await probe(at('words.srt')), at('words.srt')), null)
  assert.equal(describe(await probe(at('front.png')), at('front.png')), null)
  await assert.rejects(probe(at('nothing.mkv')))
})

test('browsers get the exact name of each kind of picture, or none', () => {
  const name = (stream, container) => mimeOf({ width: 1920, height: 1080, avg_frame_rate: '24/1', ...stream }, container)?.match(/"(.*)"/)[1] ?? null
  assert.equal(name({ codec_name: 'h264', profile: 'High', level: 40 }), 'avc1.640028')
  assert.equal(name({ codec_name: 'h264', profile: 'Constrained Baseline', level: 31 }), 'avc1.42e01f')
  assert.equal(name({ codec_name: 'h264', profile: 'High', level: 40, has_b_frames: 2 }, 'avi'), null, 'AVI has no show times')
  assert.equal(name({ codec_name: 'hevc', profile: 'Main 10', level: 153, pix_fmt: 'yuv420p10le' }), 'hvc1.2.4.L153.B0')
  assert.equal(name({ codec_name: 'hevc', profile: 'Rext', level: 153 }), null)
  assert.equal(name({ codec_name: 'vp9', level: -99, pix_fmt: 'yuv420p10le' }), 'vp09.02.40.10')
  assert.equal(name({ codec_name: 'av1', profile: 'Main', level: 8, pix_fmt: 'yuv420p' }), 'av01.0.08M.08')
  assert.equal(name({ codec_name: 'vp8' }), null)
  assert.equal(name({ codec_name: 'mpeg2video' }), null)
})

test('sound starts exactly where it was asked to, without gaps, also with another pitch', async () => {
  for (const file of ['film.mkv', 'tv.ts']) {
    const { item } = await look(file)
    for (const [from, pitch, room] of [[0, 0, 0.02], [7.4, 0, 0.02], [7.4, 5, 0.06], [7.4, -12, 0.06], [-2.5, 0, 0.02]]) {
      const bytes = await run('ffmpeg', audioArgs(at(file), item.audios[0], { at: from, pitch, begin: item.start }))
      near((await times(bytes))[0] - SHIFT - item.start, from, 0.002)
      const raw = await run('ffmpeg', ['-v', 'error', '-i', at('out.mp4'), '-f', 's16le', '-ac', '1', '-ar', '48000', '-'])
      const beeps = []
      for (let n = 0, last = -48000; n < raw.length / 2; n++) {
        if (Math.abs(raw.readInt16LE(n * 2)) < 1500) continue
        if (n - last > 24000) beeps.push(from + n / 48000)
        last = n
      }
      assert.equal(beeps.length, 24 - Math.max(0, Math.ceil(from)), `${file} from ${from}`)
      const late = file === 'tv.ts' ? 0.011 : 0 // Its picture and sound begin a moment apart.
      for (const beep of beeps) near(beep - late, Math.round(beep), room)
    }
  }
})

test('HDR without a word about its colours can still be re-encoded', async () => {
  const { item } = await look('film.mkv')
  for (const hlg of [false, true]) {
    await fs.writeFile(at('out.mp4'), await run('ffmpeg', videoArgs(at('film.mkv'), { ...item.videos[0], hdr: hlg ? 'HLG' : 'HDR10', hlg }, { at: 23, copy: false, chip: false })))
    assert.match(String(await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=color_space,color_transfer', '-of', 'csv=p=0', at('out.mp4')])), /bt709,bt709/)
  }
})

test('colours that only Dolby Vision understands are noticed', async () => {
  const { info } = await look('film.mkv')
  const dolby = id => describe({ ...info, streams: info.streams.map(stream => ({ ...stream, side_data_list: [{ side_data_type: 'DOVI configuration record', dv_bl_signal_compatibility_id: id }] })) }, 'a.mkv').videos[0]
  assert.deepEqual([dolby(0).dolbyOnly, dolby(1).dolbyOnly, dolby(1).hdr], [true, false, 'Dolby Vision'])
})

test('24-bit sound arrives unchanged', async () => {
  const { item } = await look('film.mkv')
  await fs.writeFile(at('out.mp4'), await run('ffmpeg', audioArgs(at('film.mkv'), item.audios[0])))
  const sum = async file => createHash('md5').update(await run('ffmpeg', ['-v', 'error', '-i', at(file), '-map', '0:a', '-f', 's24le', '-'])).digest('hex')
  assert.equal(await sum('out.mp4'), await sum('film.mkv'))
})

test('odd speaker layouts and rates still make FLAC', async () => {
  for (const [rate, layout, wanted] of [[8000, 'mono', '8000,1'], [48000, '3.1', '48000,6'], [48000, '7.1(wide)', '48000,8'], [352800, 'stereo', '176400,2']]) {
    await make('-f', 'lavfi', '-i', `sine=r=${rate}:d=1`, '-af', `aformat=channel_layouts=${layout}`, at('odd.wav'))
    const { item } = await look('odd.wav')
    await fs.writeFile(at('out.mp4'), await run('ffmpeg', audioArgs(at('odd.wav'), item.audios[0], { at: 0.5 })))
    const sound = await run('ffmpeg', ['-v', 'error', '-i', at('out.mp4'), '-f', 's16le', '-ac', '1', '-ar', '8000', '-'])
    near(sound.length / 16000, 0.5)
    assert.ok(Math.abs(sound.readInt16LE(4)) + Math.abs(sound.readInt16LE(6)) > 100, 'it starts with sound, not with silence')
    assert.equal(String(await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=sample_rate,channels', '-of', 'csv=p=0', at('out.mp4')])).trim(), wanted)
  }
})

test('the picture starts at or just before the time asked for', async () => {
  for (const file of ['film.mkv', 'tv.ts', 'old.avi']) {
    const { info, item } = await look(file)
    const video = item.videos[0]
    const wanted = file === 'old.avi' ? 5 : 17.4
    const key = await keyBefore(at(file), video, { at: wanted, begin: item.start, format: info.format.format_name })
    assert.equal(key !== null, file === 'tv.ts')
    const start = async choice => (await times(await run('ffmpeg', videoArgs(at(file), video, { at: wanted, key, begin: item.start, chip: false, ...choice }))))[0] - SHIFT - item.start
    if (video.mime) near(await start({ copy: true }), 10)
    near(await start({ copy: false }), wanted)
    near(await start({ deinterlace: true }), wanted)
  }
})

test('picture subtitles are painted in at the right time, and can be moved', async () => {
  const { item } = await look('pictures.mkv')
  assert.deepEqual(item.subs.map(({ kind }) => kind), ['pgs', 'burn'])
  const shown = async choice => {
    const stamps = await times(await run('ffmpeg', videoArgs(at('pictures.mkv'), item.videos[0], { chip: false, begin: item.start, ...choice })))
    const light = await run('ffmpeg', ['-v', 'error', '-i', at('out.mp4'), '-vf', 'crop=100:20:110:190,scale=1:1,format=gray', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'])
    return stamps[light.findIndex(value => value > 150)] - SHIFT - item.start
  }
  near(await shown({ burn: 1 }), 6, 0.3)
  near(await shown({ burn: 1, at: 3.3, burnDelay: 2 }), 8, 0.3)
  near(await shown({ burn: 1, at: 3.3, burnDelay: -1.5 }), 4.5, 0.4)
  assert.equal((await run('ffmpeg', supArgs(at('pictures.mkv'), item.subs[0]))).toString('latin1', 0, 2), 'PG')
})

test('subtitles in the file keep their times', async () => {
  const { item } = await look('film.mkv')
  const text = String(await run('ffmpeg', subsArgs(at('film.mkv'), item.subs[0])))
  assert.match(text, /Dialogue: 0,0:00:02\.0\d,0:00:05\.0\d,Default,,0,0,0,,Hello/)
  assert.match(text, /0:00:12\.0\d.*Über \{\\i1\}this/)
})

test('subtitle files are read in any alphabet and any common format', async () => {
  const text = '1\n00:00:05,000 --> 00:00:07,000\nCafé\n'
  assert.equal(decodeText(Buffer.from(text)), text)
  assert.equal(decodeText(Buffer.from(text, 'latin1')), text)
  assert.equal(decodeText(Buffer.from(text, 'utf16le')), text)
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])), text)
  assert.equal(decodeText(Buffer.from([0xcf, 0xf0, 0xe8]), 'windows-1251'), 'При')
  assert.equal(decodeText(Buffer.from([0xe9]), 'nonsense'), 'é')
  assert.match(await subsFromText(text, 'a.srt'), /0:00:05\.00,0:00:07\.00.*Café/)
  assert.match(await subsFromText('WEBVTT\n\n00:05.000 --> 00:07.000\nhi\n', 'a.vtt'), /0:00:05\.00,0:00:07\.00.*hi/)
  assert.match(await subsFromText('{125}{175}hi|there\n', 'a.sub', { fps: 25 }), /0:00:05\.00,0:00:07\.00.*hi\\Nthere/)
  assert.equal(await subsFromText('[Script Info]\nx', 'a.ass'), '[Script Info]\nx')
  await assert.rejects(subsFromText('nothing here', 'a.srt'))
  assert.deepEqual(['Film.en.srt', 'Film.pt-BR.forced.srt', 'Film.srt', 'Film.1080p.srt'].map(name => subLanguage(name, 'Film')), ['en', 'pt-br', '', ''])
})

test('small pictures come from anywhere in a film', async () => {
  for (const file of ['film.mkv', 'old.avi', 'tv.ts']) {
    const { item } = await look(file)
    for (const time of [0, 6]) {
      const bytes = await run('ffmpeg', thumbArgs(at(file), item.videos[0], { at: time, width: 120 }))
      assert.equal(bytes.readUInt16BE(0), 0xffd8, `${file} at ${time}`)
    }
  }
})

test('a part can be kept without changing it', async () => {
  const { item } = await look('film.mkv')
  await fs.writeFile(at('part.mkv'), '') // Its name is taken first.
  await run('ffmpeg', clipArgs(at('film.mkv'), item, { from: 10, to: 15, out: at('part.mkv') }))
  const part = (await look('part.mkv')).item
  near(part.duration, 5, 0.3)
  assert.deepEqual([part.videos[0].codec, part.audios[0].codec], ['h264', 'pcm_s24le'])
})

test('the processor takes over when the chip can’t make the picture', { skip: process.platform === 'darwin' && 'a Mac has the chip' }, async () => {
  const { item } = await look('film.mkv')
  const { body, encoder } = await videoStream(at('film.mkv'), item.videos[0], { at: 0, copy: false, chip: true, begin: item.start })
  assert.equal(encoder, 'libx264')
  assert.ok((await body.getReader().read()).value.length > 0)
  stopStreams()
})

test('FFmpeg stops when it is no longer needed', async () => {
  const { item } = await look('film.mkv')
  const slow = { at: 0, copy: false, chip: false, begin: item.start }
  const gone = async () => { for (let n = 0; n < 40 && runningCount(); n++) await new Promise(resolve => setTimeout(resolve, 25)); return runningCount() }
  const { body: cancelled, encoder } = await videoStream(at('film.mkv'), item.videos[0], { ...slow, chip: false })
  assert.equal(encoder, 'libx264')
  assert.equal(runningCount(), 1)
  await cancelled.cancel()
  assert.equal(await gone(), 0)
  const stops = Array.from({ length: 12 }, () => new AbortController())
  const all = stops.map(({ signal }) => videoStream(at('film.mkv'), item.videos[0], slow, signal).then(({ body }) => body.getReader().read(), () => {}))
  for (const stop of stops) setTimeout(() => stop.abort(), Math.random() * 200)
  await Promise.allSettled(all)
  assert.equal(await gone(), 0)
  await stream(videoArgs(at('film.mkv'), item.videos[0], slow))
  const kept = run('ffmpeg', ['-v', 'error', '-re', '-i', at('film.mkv'), '-t', '1', '-c', 'copy', '-f', 'null', '-'])
  stopStreams()
  await kept
  assert.equal(await gone(), 0)
  await stream(videoArgs(at('film.mkv'), item.videos[0], slow))
  stopAll()
  assert.equal(await gone(), 0)
  await assert.rejects(stream(videoArgs(at('nothing.mkv'), item.videos[0], slow)), /No such file/)
})

test('the tools are looked for in the app first, and may be missing', async () => {
  for (const place of ['app/ffmpeg', `repo/vendor/ffmpeg/${process.platform}-${process.arch}`, 'bin']) {
    await fs.mkdir(at(place), { recursive: true })
    for (const name of ['ffmpeg', 'ffprobe']) await fs.writeFile(path.join(at(place), name), '', { mode: 0o755 })
  }
  const find = () => findTools({ resources: at('app'), root: at('repo'), PATH: at('bin') })?.ffmpeg
  for (const place of ['app/ffmpeg', `repo/vendor/ffmpeg/${process.platform}-${process.arch}`, 'bin']) {
    assert.equal(find(), path.join(at(place), 'ffmpeg'))
    await fs.rm(at(place), { recursive: true })
  }
  assert.equal(find(), undefined)
})

test('playlists give the files on this computer', () => {
  assert.deepEqual(readList('#EXTM3U\n#EXTINF:3,A\nA song.mp3\r\n/b/c.flac\nhttp://x.org/d.mp3\nfile:///e/f%20g.ogg\n\n', '/music/list.m3u'), ['/music/A song.mp3', '/b/c.flac', '/e/f g.ogg'])
  assert.deepEqual(readList('[playlist]\nFile1=a.mp3\nTitle1=x\nFile2=https://x.org/b\n', '/m/l.pls'), ['/m/a.mp3'])
  assert.deepEqual(readList('<track><location>file:///a/b%20&amp;%20c.mp3</location></track><track><location>d%20e.mp3</location></track>', '/m/l.xspf'), ['/a/b & c.mp3', '/m/d e.mp3'])
  const list = [{ path: '/m/#1.mp3', title: 'One\nline', duration: 61.7 }, { path: '/other/2.mp3', title: 'Two', duration: 5 }]
  assert.deepEqual(readList(writeList(list, '/m/x.m3u8'), '/m/x.m3u8'), ['/m/#1.mp3', '/other/2.mp3'])
  assert.deepEqual(['a.MKV', 'a.flac', 'a.m3u8', 'a.txt', 'a', '._a.mkv'].map(isMedia), [true, true, true, false, false, false])
})

test('Play begins with the film, not with its sample or extras', () => {
  const file = (to, size) => ({ to, size })
  assert.equal(firstFilm([file('Extras/a.mkv', 50), file('Film.mkv', 900), file('Sample.mkv', 20)]), 1)
  assert.equal(firstFilm([file('E01.mkv', 400), file('E02.mkv', 900)]), 0, 'a shorter first episode still comes first')
  assert.equal(firstFilm([file('01 Intro.flac', 5), file('02.flac', 900)]), 0, 'songs keep their order')
  assert.equal(firstFilm([file('Theme.mp3', 5), file('Film.mkv', 900)]), 1)
})
