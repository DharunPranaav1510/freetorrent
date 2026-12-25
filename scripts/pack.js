// Puts Undertow together: the app's own files, Electron, the licences and, if
// they are there, the video tools. Signing comes afterwards, in sign.js.

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { listPackage } from '@electron/asar'
import { flipFuses, FuseV1Options, FuseVersion, getCurrentFuseWire } from '@electron/fuses'
import { packager } from '@electron/packager'
import plist from 'plist'
import { Stop } from './checks.js'
import { notices } from './notices.js'

export const BUNDLE_ID = 'in.dharun.undertow'

/** Paths start at the project folder, such as "/src/main.js". */
export const LEAVE_OUT = [
  /^\/(?!(src|node_modules)(\/|$)|package\.json$)/,
  /^\/node_modules\/(.*\/)?\.[^/]+/, // Settings for other people's tools.
  /^\/node_modules\/(.*\/)?prebuilds(\/|$)/, // Compiled helpers. Undertow uses none.
  /^\/node_modules\/((.*\/)?node_modules\/)?(@[^/]+\/)?[^/]+\/(tests?|__tests__|examples?|benchmarks?|coverage)(\/|$)/,
  /\.(node|md|markdown|map|[cm]?ts|tsbuildinfo|c|cc|cpp|h|gyp|iml)$/i,
  /^\/node_modules\/webtorrent\/dist(\/|$)/, // Only for web pages.
  /^\/node_modules\/xml2js\/lib\/xml2js\.bc\.js$/ // Only for old browsers.
]

export const FUSES = {
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true
}

/** The build number is how many saved changes the project has, so it only goes up. */
export function buildNumber (root, version) {
  try {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    if (git('rev-parse', '--is-shallow-repository') === 'false') return git('rev-list', '--count', 'HEAD')
  } catch {} // Downloaded without git.
  return version
}

export function copyright (author, now = new Date()) {
  return `Copyright © ${now.getFullYear()} ${author}`
}

/** What must be true of the finished app's Info.plist. Returns what is wrong. */
export function plistProblems (info, { version, build, notice }) {
  const wrong = []
  const same = (key, value) => { if (info[key] !== value) wrong.push(`${key} is ${info[key]}, not ${value}`) }
  same('CFBundleIdentifier', BUNDLE_ID)
  same('CFBundleName', 'Undertow')
  same('CFBundleShortVersionString', version)
  same('CFBundleVersion', build)
  same('NSHumanReadableCopyright', notice)
  same('CFBundleIconName', 'Icon')
  same('LSMinimumSystemVersion', '13.0')
  same('LSFileQuarantineEnabled', true)
  if (!/^\d+\.\d+\.\d+$/.test(version)) wrong.push(`version ${version} must be three numbers, such as 1.2.0`)
  if (!/^\d+(\.\d+){0,2}$/.test(build)) wrong.push(`build number ${build} must be numbers and dots`)
  if (!info.CFBundleURLTypes?.some(type => type.CFBundleURLSchemes?.includes('magnet'))) wrong.push('magnet links are not in it')
  if (!info.CFBundleDocumentTypes?.some(type => type.LSItemContentTypes?.includes('org.bittorrent.torrent'))) wrong.push('torrent files are not in it')
  if (!info.CFBundleDocumentTypes?.some(type => type.LSItemContentTypes?.includes('public.movie'))) wrong.push('films are not in it')
  if (!/^[0-9a-f]{64}$/.test(info.ElectronAsarIntegrity?.['Resources/app.asar']?.hash)) wrong.push('the check on app.asar is not in it')
  return wrong
}

/** The packager writes a digest of app.asar into Electron, but only on a Mac. */
async function checkDigest (bundle, chips) {
  const file = await fs.readFile(path.join(bundle, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Electron Framework'))
  const mark = 'AGbevlPCksUGKNL8TSn7wGmJEuJsXb2A'
  const found = []
  for (let at = file.indexOf(mark); at !== -1; at = file.indexOf(mark, at + 1)) found.push(file[at + mark.length] === 1)
  // An app for both kinds of Mac has two copies of Electron in one file.
  if (found.length < chips || !found.every(Boolean)) throw new Error('The check on app.asar wasn’t written into Electron.')
}

const CHIPS = { 0x0100000c: 'arm64', 0x01000007: 'x64' }

/** Which chips a Mac program is for, from its first bytes. Null for other files. */
export function chipsOf (head) {
  if (head.length < 8) return null
  const magic = head.readUInt32BE(0)
  if (magic === 0xcffaedfe) return [CHIPS[head.readUInt32LE(4)]]
  // Java files begin the same way, but with a far higher number after it.
  const count = head.readUInt32BE(4)
  if (magic !== 0xcafebabe || !count || count > 8) return null
  return Array.from({ length: count }, (_, i) => CHIPS[head.readUInt32BE(8 + i * 20)]).sort()
}

/** One program for the wrong chip, deep inside, would only fail on someone else's Mac. */
async function checkChips (bundle, chips) {
  const wanted = [...chips].sort().join()
  const all = await fs.readdir(bundle, { recursive: true, withFileTypes: true })
  let programs = 0
  for (const entry of all) {
    if (!entry.isFile()) continue
    const file = path.join(entry.parentPath, entry.name)
    const handle = await fs.open(file)
    const head = Buffer.alloc(200)
    const { bytesRead } = await handle.read(head, 0, head.length, 0).finally(() => handle.close())
    const found = chipsOf(head.subarray(0, bytesRead))
    if (!found) continue
    programs++
    if (found.join() !== wanted) throw new Error(`${path.relative(bundle, file)} is for ${found.join(' and ')}, not ${chips.join(' and ')}.`)
  }
  if (!programs) throw new Error('There are no programs in the app.')
}

// ---------------------------------------------------------------------------
// ffmpeg, for the media player

const TOOLS = ['ffmpeg', 'ffprobe']
// Formats the Mac may not know by itself. Without a name here, Finder wouldn't
// offer Undertow for them.
const MEDIA = [
  ['org.matroska.mkv', 'Matroska film', 'public.movie', ['mkv', 'mk3d']],
  ['org.matroska.mka', 'Matroska audio', 'public.audio', ['mka']],
  ['org.webmproject.webm', 'WebM film', 'public.movie', ['webm']],
  ['org.xiph.flac', 'FLAC audio', 'public.audio', ['flac']],
  ['in.dharun.undertow.film', 'Film', 'public.movie', ['divx', 'wmv', 'asf', 'vob', 'flv', 'f4v', 'ogv', 'ogm', 'rm', 'rmvb', 'mxf', 'nut', 'wtv', 'y4m', 'h264', 'h265', 'hevc', 'ivf',
    '264', '265', '266', '3gp2', '3gpp', 'amv', 'avc', 'bik', 'dvr-ms', 'evo', 'gxf', 'm2p', 'mp2v', 'mp4v', 'mpeg1', 'mpeg2', 'mpv', 'nsv', 'nuv', 'obu', 'ogx', 'roq', 'tod', 'tp', 'trp', 'vc1', 'vro', 'vvc', 'wm']],
  ['in.dharun.undertow.audio', 'Audio', 'public.audio', ['ogg', 'oga', 'opus', 'spx', 'w64', 'wma', 'ape', 'wv', 'tta', 'tak', 'mpc', 'dts', 'dtshd', 'thd', 'dsf', 'dff', 'ra',
    '3ga', 'a52', 'aa3', 'adts', 'aob', 'awb', 'bwf', 'f4a', 'f4b', 'm4r', 'mlp', 'mp1', 'mpa', 'mpga', 'oma', 'rf64', 'shn', 'voc', 'vqf', 'weba']],
  ['in.dharun.undertow.playlist', 'Playlist', 'public.data', ['xspf']]
]

async function videoTools (root, chip) {
  const script = path.join(root, 'scripts', 'get-ffmpeg.js')
  const dir = path.join(root, 'vendor', 'ffmpeg', `darwin-${chip}`)
  const files = async () => {
    const names = await fs.readdir(dir).catch(() => [])
    const licences = names.filter(name => /licen[cs]e|copying|\.txt$/i.test(name))
    return TOOLS.every(tool => names.includes(tool)) && licences.length ? [...TOOLS, ...licences] : null
  }
  // It checks the version itself, and does nothing when that is right.
  try {
    execFileSync(process.execPath, [script, chip], { cwd: root, stdio: 'inherit' })
  } catch {
    throw new Stop('The video tools (ffmpeg) couldn’t be downloaded. Check your internet connection and try again.')
  }
  const names = await files()
  if (!names) throw new Stop(`ffmpeg, ffprobe or their licence is still missing from ${path.relative(root, dir)}. Delete that folder and try again.`)
  return { dir, names }
}

/** Puts ffmpeg into the app. For two kinds of Mac, both copies go into one file,
 *  and macOS picks the right one. */
async function addVideoTools (tools, to) {
  await fs.mkdir(to)
  for (const name of tools[0].names) {
    const from = tools.map(({ dir }) => path.join(dir, name))
    const file = path.join(to, name)
    const program = TOOLS.includes(name)
    if (program && from.length > 1) execFileSync('lipo', ['-create', ...from, '-output', file])
    else await fs.copyFile(from[0], file)
    await fs.chmod(file, program ? 0o755 : 0o644)
  }
}

// ---------------------------------------------------------------------------

/** Makes the unsigned app, for the chip `arch`: arm64, x64, or universal for both.
 *  Returns the folder and the app's Resources folder. */
export async function pack (root, { platform = 'darwin', arch = 'arm64', out = path.join(root, 'dist') } = {}) {
  const about = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
  const build = buildNumber(root, about.version)
  const notice = copyright(about.author)
  const mac = platform === 'darwin'
  const chips = arch === 'universal' ? ['arm64', 'x64'] : [arch]
  const tools = []
  if (mac && existsSync(path.join(root, 'scripts', 'get-ffmpeg.js'))) for (const chip of chips) tools.push(await videoTools(root, chip))

  console.log('Putting Undertow together…')
  const [folder] = await packager({
    dir: root,
    out,
    overwrite: true,
    quiet: true,
    name: 'Undertow',
    platform,
    arch,
    icon: path.join(root, 'assets', 'icon.icns'),
    appBundleId: BUNDLE_ID,
    appCategoryType: 'public.app-category.utilities',
    appVersion: about.version,
    buildVersion: build,
    appCopyright: notice,
    asar: true,
    derefSymlinks: true,
    ignore: LEAVE_OUT,
    protocols: [{ name: 'Magnet link', schemes: ['magnet'] }],
    extendHelperInfo: { LSFileQuarantineEnabled: true }, // The engine runs in a helper.
    extraResource: path.join(root, 'assets', 'Assets.car'), // The icon in layers, for macOS 26 and newer.
    extendInfo: {
      CFBundleIconName: 'Icon',
      LSMinimumSystemVersion: '13.0',
      // macOS checks downloaded files before opening them.
      LSFileQuarantineEnabled: true,
      // macOS asks this by itself when what plays the sound also records, such as
      // some headsets. The film waits for the answer, and plays after either.
      NSMicrophoneUsageDescription: 'Your speakers or headphones also have a microphone, so macOS asks this. Undertow never records. You can choose “Don’t Allow”, and films still play.',
      NSFileProviderDomainUsageDescription: 'Undertow copies a finished download into your OneDrive when you ask it to.',
      NSLocalNetworkUsageDescription: 'Undertow looks for people on your network who have the same torrent, and asks your router to let others connect to you.',
      CFBundleDocumentTypes: [{
        CFBundleTypeName: 'Torrent file',
        CFBundleTypeRole: 'Viewer',
        // "Alternate" means Undertow is offered, but doesn't take over from another app.
        LSHandlerRank: 'Alternate',
        LSItemContentTypes: ['org.bittorrent.torrent']
      }, {
        CFBundleTypeName: 'Film or music',
        CFBundleTypeRole: 'Viewer',
        LSHandlerRank: 'Alternate',
        LSItemContentTypes: ['public.audiovisual-content', 'public.movie', 'public.audio', 'public.m3u-playlist', 'public.pls-playlist', ...MEDIA.map(([id]) => id)]
      }],
      UTImportedTypeDeclarations: [...MEDIA.map(([id, name, kind, extensions]) => ({
        UTTypeIdentifier: id,
        UTTypeDescription: name,
        UTTypeConformsTo: [kind],
        UTTypeTagSpecification: { 'public.filename-extension': extensions }
      })), {
        UTTypeIdentifier: 'org.bittorrent.torrent',
        UTTypeDescription: 'Torrent file',
        UTTypeConformsTo: ['public.data'],
        UTTypeTagSpecification: {
          'public.filename-extension': ['torrent'],
          'public.mime-type': ['application/x-bittorrent']
        }
      }]
    }
  })

  const bundle = mac ? path.join(folder, 'Undertow.app') : folder
  const resources = mac ? path.join(bundle, 'Contents', 'Resources') : path.join(folder, 'resources')

  if (tools.length) await addVideoTools(tools, path.join(resources, 'ffmpeg'))

  const ours = Object.entries(about.dependencies).filter(([, from]) => from.startsWith('file:')).map(([name]) => name)
  const { text, missing } = await notices(root, listPackage(path.join(resources, 'app.asar')), ours)
  if (missing.length) throw new Stop(`These packages come without a licence text, so the app can’t be given to others: ${missing.join(', ')}`)
  const licences = path.join(resources, 'licences')
  await fs.mkdir(licences)
  await fs.writeFile(path.join(licences, 'THIRD-PARTY.txt'), text)
  await fs.rename(path.join(folder, 'LICENSE'), path.join(licences, 'Electron.txt'))
  await fs.rename(path.join(folder, 'LICENSES.chromium.html'), path.join(licences, 'Chromium.html'))

  const program = mac ? bundle : path.join(folder, 'Undertow')
  await flipFuses(program, { version: FuseVersion.V1, ...FUSES })
  const wire = await getCurrentFuseWire(program)
  for (const [fuse, on] of Object.entries(FUSES)) {
    if (wire[fuse] !== (on ? 49 : 48)) throw new Error(`The safety switch ${FuseV1Options[fuse]} didn’t take.`)
  }

  if (mac) {
    const info = plist.parse(await fs.readFile(path.join(bundle, 'Contents', 'Info.plist'), 'utf8'))
    const wrong = plistProblems(info, { version: about.version, build, notice })
    if (wrong.length) throw new Error(`Info.plist isn’t right: ${wrong.join('; ')}`)
    await checkChips(bundle, chips)
    if (process.platform === 'darwin') await checkDigest(bundle, chips.length)
  }
  return { bundle, resources, version: about.version, build, tools: tools.length ? TOOLS.map(name => path.join(resources, 'ffmpeg', name)) : [] }
}
