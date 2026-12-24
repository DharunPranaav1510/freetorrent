// Makes dist/Undertow-darwin-arm64/Undertow.app. Run it with: npm run build

import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { packager } from '@electron/packager'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

const LEAVE_OUT = [
  /^\/(test|scripts|stubs|assets|design|dist|vendor)(\/|$)/,
  /^\/\.(?!$)/, // .git, .gitignore, .npmrc
  /^\/package-lock\.json$/,
  /\/prebuilds(\/|$)/,
  /\.node$/,
  /\.(md|markdown)$/i
]

// FFmpeg reads the films and music for the player.
const FFMPEG = path.join(root, 'vendor', 'ffmpeg', 'darwin-arm64')
execFileSync(process.execPath, [path.join(root, 'scripts', 'get-ffmpeg.js')], { stdio: 'inherit' })

const [folder] = await packager({
  dir: root,
  out: path.join(root, 'dist'),
  overwrite: true,
  name: 'Undertow',
  platform: 'darwin',
  arch: 'arm64',
  icon: path.join(root, 'assets', 'icon.icns'),
  appBundleId: 'in.dharun.undertow',
  appCategoryType: 'public.app-category.utilities',
  asar: true,
  derefSymlinks: true,
  ignore: LEAVE_OUT,
  protocols: [{ name: 'Magnet link', schemes: ['magnet'] }],
  extendHelperInfo: { LSFileQuarantineEnabled: true }, // The engine runs in a helper.
  extendInfo: {
    LSMinimumSystemVersion: '13.0',
    // macOS checks downloaded files before opening them.
    LSFileQuarantineEnabled: true,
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
      LSItemContentTypes: ['public.movie', 'public.audio', 'org.matroska.mkv', 'org.webmproject.webm', 'org.xiph.flac']
    }],
    UTImportedTypeDeclarations: [...[
      ['org.matroska.mkv', 'Matroska film', 'public.movie', 'mkv'],
      ['org.webmproject.webm', 'WebM film', 'public.movie', 'webm'],
      ['org.xiph.flac', 'FLAC audio', 'public.audio', 'flac']
    ].map(([id, name, kind, extension]) => ({
      UTTypeIdentifier: id,
      UTTypeDescription: name,
      UTTypeConformsTo: [kind],
      UTTypeTagSpecification: { 'public.filename-extension': [extension] }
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

const bundle = path.join(folder, 'Undertow.app')
await fs.access(bundle)
await fs.cp(FFMPEG, path.join(bundle, 'Contents', 'Resources', 'ffmpeg'), { recursive: true })

if (process.platform === 'darwin') {
  // Finder and iCloud can add notes to files that make signing fail.
  execFileSync('xattr', ['-cr', bundle], { stdio: 'inherit' })
  for (const tool of ['ffmpeg', 'ffprobe']) {
    execFileSync('codesign', ['--force', '--sign', '-', path.join(bundle, 'Contents', 'Resources', 'ffmpeg', tool)], { stdio: 'inherit' })
  }
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' })
  console.log('Signed for this Mac.')
} else {
  console.log('Not signed: signing only works on a Mac. This copy won’t open on Apple Silicon until it is signed.')
}
console.log(`Made ${path.relative(root, bundle)}`)
