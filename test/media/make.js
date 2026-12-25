// Makes one short film or song of every common kind, with Undertow's own FFmpeg.
// play.js calls it. Every film shows FFmpeg's moving test picture, and every
// sound is one steady tone, so it is easy to tell whether the right thing comes out.

import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { findTools } from '../../src/player/ffmpeg.js'

const run = promisify(execFile)

const picture = (size = '1280x720', fps = 25, seconds = 10) => ['-f', 'lavfi', '-i', `testsrc2=s=${size}:r=${fps}:d=${seconds}`]
const tone = (hertz = 440, seconds = 10, rate = 48000) => ['-f', 'lavfi', '-i', `sine=f=${hertz}:r=${rate}:d=${seconds}`]
const H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p']
const HEVC = ['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-tag:v', 'hvc1']
const AV1 = ['-c:v', 'libsvtav1', '-preset', '11']

/** Ordinary colours moved to where HDR keeps them, with white at 203 nits. */
const toHdr = curve => ['-vf', `setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt2020:t=${curve}:m=bt2020nc:r=tv:npl=203,format=yuv420p10le`, '-color_primaries', 'bt2020', '-color_trc', curve, '-colorspace', 'bt2020nc']

/** Layouts from one speaker to 24, the same tone in each. */
const speakers = (layout, count) => ['-af', `aformat=channel_layouts=mono,pan=${layout}|${Array.from({ length: count }, (_, n) => `c${n}=c0`).join('|')}`]

// name: [FFmpeg's arguments, what is special about it]. `after` needs another
// one first, `late` is when its picture is there, `keep` is how much is left of
// it, `seconds` is its length where that has to be found out. `copied` means it
// has to be shown as it is, and 'maybe' only if this computer can, as with HEVC.
// `heavy` ones may play too slowly on a computer without a video chip.
export const KINDS = {
  // Films as they are found everywhere.
  'mp4 h264 aac.mp4': [[...picture(), ...tone(), ...H264, '-c:a', 'aac'], { copied: true }],
  'mkv h264 5.1 eac3.mkv': [[...picture('1920x1080', '24000/1001'), ...tone(), ...speakers('5.1', 6), ...H264, '-c:a', 'eac3'], { copied: true }],
  'mkv hevc.mkv': [[...picture('1920x1080', 24), ...tone(), ...HEVC, '-pix_fmt', 'yuv420p', '-c:a', 'ac3'], { copied: 'maybe' }],
  'mp4 hevc 10 bit.mp4': [[...picture('1920x1080', 24), ...tone(), ...HEVC, '-pix_fmt', 'yuv420p10le', '-c:a', 'aac'], { copied: 'maybe' }],
  'mkv h264 10 bit flac.mkv': [[...picture(), ...tone(), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p10le', '-c:a', 'flac'], {}],
  'mkv h264 4-4-4 10 bit.mkv': [[...picture(), ...tone(), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv444p10le', '-c:a', 'aac'], {}],
  'webm vp9 opus.webm': [[...picture(), ...tone(), '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '2M', '-c:a', 'libopus'], { copied: true }],
  'webm vp8 vorbis.webm': [[...picture('640x360'), ...tone(), '-c:v', 'libvpx', '-deadline', 'realtime', '-b:v', '1M', '-c:a', 'libvorbis'], {}],
  'mkv av1.mkv': [[...picture(), ...tone(), ...AV1, '-pix_fmt', 'yuv420p', '-c:a', 'libopus'], { copied: true }],
  'avi xvid mp3.avi': [[...picture('720x404'), ...tone(), '-c:v', 'mpeg4', '-vtag', 'XVID', '-q:v', '4', '-bf', '2', '-c:a', 'libmp3lame'], {}],
  'wmv.wmv': [[...picture('640x360'), ...tone(), '-c:v', 'wmv2', '-q:v', '4', '-c:a', 'wmav2'], {}],
  'flv.flv': [[...picture('480x270'), ...tone(440, 10, 44100), '-c:v', 'flv1', '-q:v', '4', '-c:a', 'libmp3lame'], {}],
  'dvd wide.vob': [[...picture('720x576'), ...tone(), '-vf', 'setsar=64/45', '-c:v', 'mpeg2video', '-q:v', '3', '-c:a', 'ac3'], {}],
  'tv.ts': [[...picture(), ...tone(), ...H264, '-c:a', 'mp2'], { copied: true }],
  'bluray.m2ts': [[...picture('1920x1080', 24), ...tone(), ...H264, '-c:a', 'dca', '-strict', '-2', '-mpegts_m2ts_mode', '1', '-f', 'mpegts'], { copied: true }],
  'camera prores.mov': [[...picture('1920x1080', 24), ...tone(), '-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', '-c:a', 'pcm_s24le'], {}],
  'old phone.3gp': [[...picture('352x288'), ...tone(), '-c:v', 'h263', '-c:a', 'aac'], {}],

  // HDR. Undertow shows it on an ordinary screen as well.
  'hdr10 hevc.mkv': [[...picture('1920x1080', 24), ...tone(), ...toHdr('smpte2084'), ...HEVC, '-c:a', 'eac3'], { copied: 'maybe', hdr: true }],
  'hlg hevc.mp4': [[...picture('1920x1080', 24), ...tone(), ...toHdr('arib-std-b67'), ...HEVC, '-c:a', 'aac'], { copied: 'maybe', hdr: true }],
  'hdr10 av1.mkv': [[...picture('1920x1080', 24), ...tone(), ...toHdr('smpte2084'), ...AV1, '-c:a', 'libopus'], { copied: true, hdr: true }],
  'hdr10 prores.mov': [[...picture('1920x1080', 24), ...tone(), ...toHdr('smpte2084'), '-c:v', 'prores_ks', '-profile:v', '3', '-c:a', 'pcm_s16le'], { hdr: true }],

  // Sizes and shapes.
  '4k hevc.mkv': [[...picture('3840x2160', 24, 6), ...tone(440, 6), ...HEVC, '-pix_fmt', 'yuv420p', '-c:a', 'aac'], { copied: 'maybe' }],
  '4k 60 h264.mp4': [[...picture('3840x2160', 60, 5), ...tone(440, 5), ...H264, '-b:v', '60M', '-c:a', 'aac'], { copied: true, heavy: true }],
  'upright.mp4': [[...picture('1080x1920', 30), ...tone(), ...H264, '-c:a', 'aac'], { copied: true }],
  'turned.mp4': [['-display_rotation', '90', '-i', 'mp4 h264 aac.mp4', '-c', 'copy'], { copied: true, after: 'mp4 h264 aac.mp4' }],
  'odd size.mkv': [[...picture('641x359'), ...tone(), '-c:v', 'ffv1', '-pix_fmt', 'yuv444p', '-c:a', 'flac'], {}],
  'tiny.mp4': [[...picture('16x16'), ...tone(), ...H264, '-c:a', 'aac'], { copied: true }],
  'screen recording rgb.mov': [[...picture('1280x720', 30), ...tone(), '-c:v', 'qtrle', '-pix_fmt', 'rgb24', '-c:a', 'aac'], {}],
  '120 pictures a second.mp4': [[...picture('1280x720', 120), ...tone(), ...H264, '-c:a', 'aac'], { copied: true }],

  // Colours that the file doesn't name.
  'unnamed colours.mkv': [[...picture('720x576'), ...tone(), '-vf', 'format=gbrp,scale=out_color_matrix=bt601:out_range=tv,format=yuv420p,setparams=color_primaries=unknown:color_trc=unknown:colorspace=unknown', ...H264, '-c:a', 'aac'], { copied: true }],

  // Beginnings and endings.
  'trimmed on a phone.mp4': [['-ss', '1.3', '-i', 'mp4 h264 aac.mp4', '-c', 'copy'], { copied: true, after: 'mp4 h264 aac.mp4' }],
  'picture comes late.mkv': [['-itsoffset', '1.5', '-i', 'mp4 h264 aac.mp4', '-i', 'mp4 h264 aac.mp4', '-map', '0:v', '-map', '1:a', '-c', 'copy'], { copied: true, late: 1.8, after: 'mp4 h264 aac.mp4' }],
  'one picture.mp4': [[...picture('640x360', 25, 0.04), ...tone(440, 0.04), ...H264, '-c:a', 'aac'], { short: true }],
  'half a second.mkv': [[...picture('640x360', 25, 0.5), ...tone(440, 0.5), ...H264, '-c:a', 'ac3'], { short: true }],
  'raw from a camera.h264': [[...picture('640x360', 25, 90), ...H264], { copied: true, seconds: 90, tones: [] }],
  'broken off.mkv': [['-i', 'mp4 h264 aac.mp4', '-c', 'copy', '-f', 'matroska', '-live', '1'], { copied: true, after: 'mp4 h264 aac.mp4' }],
  'cut off.mkv': [['-i', 'mp4 h264 aac.mp4', '-c', 'copy'], { copied: true, after: 'mp4 h264 aac.mp4', keep: 0.6 }],
  'ten hours.mkv': [[...picture('320x180', 1, 36000), ...tone(440, 36000, 8000), ...H264, '-g', '20', '-c:a', 'ac3', '-ar', '32000', '-b:a', '32k'], { copied: true }],

  // Several tracks.
  'five sounds.mkv': [[...picture(), ...[300, 600, 1200, 2400, 900].flatMap(hertz => tone(hertz)), '-map', '0', '-map', '1', '-map', '2', '-map', '3', '-map', '4', '-map', '5', ...H264, '-c:a:0', 'ac3', '-c:a:1', 'aac', '-c:a:2', 'libopus', '-c:a:3', 'flac', '-c:a:4', 'libmp3lame'], { copied: true, tones: [300, 600, 1200, 2400, 900] }],
  'no sound.mp4': [[...picture(), ...H264], { copied: true, tones: [] }],

  // Music.
  'song.mp3': [[...tone(), '-c:a', 'libmp3lame', '-q:a', '4'], {}],
  'song.m4a': [[...tone(), '-c:a', 'aac'], {}],
  'song apple lossless.m4a': [[...tone(), '-c:a', 'alac'], {}],
  'song.flac': [[...tone(440, 10, 96000), '-c:a', 'flac', '-sample_fmt', 's32'], {}],
  'song.ogg': [[...tone(), '-c:a', 'libvorbis'], {}],
  'song.opus': [[...tone(), '-c:a', 'libopus'], {}],
  'song.wma': [[...tone(), '-c:a', 'wmav2'], {}],
  'song.wv': [[...tone(), '-c:a', 'wavpack'], {}],
  'song.aiff': [[...tone(), '-c:a', 'pcm_s24be'], {}],
  'song 8 kHz 8 bit.wav': [[...tone(440, 10, 8000), '-c:a', 'pcm_u8'], {}],
  'song 768 kHz 64 bit.wav': [[...tone(440, 6, 768000), '-c:a', 'pcm_f64le'], {}],
  'song 7.1.4.wav': [[...tone(), ...speakers('7.1.4', 12), '-c:a', 'pcm_s24le'], {}],
  // Starts with little to write down, so guessing by that makes it far too long.
  'song without a length.aac': [['-f', 'lavfi', '-i', 'aevalsrc=if(lt(t\\,20)\\,0.3*sin(440*2*PI*t)\\,random(0)-0.5):s=48000:d=90', '-c:a', 'aac'], { seconds: 90 }]
}

/** Makes them all in `folder`, a few at a time. Those that are there already stay. */
export async function makeAll (folder, names = Object.keys(KINDS)) {
  const { ffmpeg } = findTools()
  await fs.mkdir(folder, { recursive: true })
  const made = {}
  const make = name => made[name] ??= (async () => {
    const [args, { after, keep }] = KINDS[name]
    const file = path.join(folder, name)
    if (after) await make(after)
    if (await fs.access(file).then(() => true, () => false)) return
    const part = path.join(folder, `.making ${name}`)
    await run(ffmpeg, ['-v', 'error', '-nostdin', '-y', ...args, part], { cwd: folder, timeout: 600_000 })
    if (keep) await fs.truncate(part, Math.round((await fs.stat(part)).size * keep))
    await fs.rename(part, file)
  })()
  const left = [...names]
  await Promise.all([0, 1, 2].map(async () => { while (left.length) await make(left.shift()) }))
}

if (process.argv[1] === import.meta.filename) await makeAll(path.resolve(process.argv[2] ?? 'test-media'))
