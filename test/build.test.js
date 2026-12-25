import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { appleSettings, atLeast, findIdentity } from '../scripts/checks.js'
import { notices, packagesIn } from '../scripts/notices.js'
import { BUNDLE_ID, chipsOf, copyright, LEAVE_OUT, plistProblems } from '../scripts/pack.js'
import { makeImage, signForEveryone, signHere } from '../scripts/sign.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const HASH = 'A'.repeat(40)
const OTHER = 'B'.repeat(40)

test('the Node.js version is compared number by number', () => {
  assert.equal(atLeast('v22.12.0', '22.12'), true)
  assert.equal(atLeast('v22.9.1', '22.12'), false)
  assert.equal(atLeast('v24.0.0', '22.12'), true)
  assert.equal(atLeast('v20.19.0', '22.12'), false)
})

test('signing for everyone needs both settings, or neither', () => {
  assert.equal(appleSettings({}), null)
  assert.throws(() => appleSettings({ UNDERTOW_SIGN_IDENTITY: 'Me' }), /UNDERTOW_NOTARY_PROFILE is missing/)
  assert.throws(() => appleSettings({ UNDERTOW_NOTARY_PROFILE: 'undertow' }), /UNDERTOW_SIGN_IDENTITY is missing/)
  assert.deepEqual(appleSettings({ UNDERTOW_SIGN_IDENTITY: ' Me ', UNDERTOW_NOTARY_PROFILE: 'undertow' }), { identity: 'Me', profile: 'undertow' })
})

test('only a Developer ID Application certificate is used, and only one', () => {
  const list = `  1) ${OTHER} "Apple Development: Some One (AAAAAAAAAA)"
  2) ${HASH} "Developer ID Application: Some One (TEAM123456)"
     2 valid identities found`
  assert.equal(findIdentity(list, 'Some One'), HASH)
  assert.equal(findIdentity(list, 'TEAM123456'), HASH)
  assert.equal(findIdentity(list, HASH.toLowerCase()), HASH)
  assert.throws(() => findIdentity(list, OTHER), /no working/)
  assert.throws(() => findIdentity(list + `\n  3) ${OTHER} "Developer ID Application: Some One (TEAM123456)"`, 'Some One'), /More than one/)
})

test('only what the app needs goes into it', () => {
  const left = file => LEAVE_OUT.some(rule => rule.test(file))
  for (const file of ['/src', '/src/main.js', '/src/ui/theme.css', '/src/player/index.html', '/package.json', '/node_modules', '/node_modules/ws/lib/websocket.js', '/node_modules/@a/b/index.js', '/node_modules/a/lib/test/used.js']) {
    assert.equal(left(file), false, file)
  }
  for (const file of ['/vendor', '/vendor/ffmpeg/darwin-arm64/ffmpeg', '/scripts/build.js', '/docs', '/build', '/README.md', '/test', '/.git', '/package-lock.json', '/srcs', '/node_modules/.package-lock.json', '/node_modules/a/.github/x.yml', '/node_modules/a/index.js.map', '/node_modules/a/index.d.ts', '/node_modules/@a/b/test/x.js', '/node_modules/a/node_modules/b/test', '/node_modules/a/prebuilds', '/node_modules/webtorrent/dist/sw.min.js']) {
    assert.equal(left(file), true, file)
  }
})

test('it is known which chips a program is for', () => {
  const fat = (...chips) => Buffer.concat([Buffer.from('cafebabe', 'hex'), Buffer.from([0, 0, 0, chips.length]), ...chips.map(chip => Buffer.concat([Buffer.from(chip, 'hex'), Buffer.alloc(16)]))])
  assert.deepEqual(chipsOf(Buffer.from('cffaedfe0c00000100000000', 'hex')), ['arm64'])
  assert.deepEqual(chipsOf(Buffer.from('cffaedfe0700000103000000', 'hex')), ['x64'])
  assert.deepEqual(chipsOf(fat('01000007', '0100000c')), ['arm64', 'x64'])
  assert.equal(chipsOf(Buffer.from('cafebabe00000041', 'hex')), null, 'a Java file')
  assert.equal(chipsOf(Buffer.from('#!/bin/sh\n')), null)
  assert.equal(chipsOf(Buffer.alloc(0)), null)
})

test('a wrong Info.plist is noticed', () => {
  const want = { version: '1.2.0', build: '40', notice: copyright('Someone', new Date(2026, 5)) }
  const info = {
    CFBundleIdentifier: BUNDLE_ID,
    CFBundleName: 'Undertow',
    CFBundleShortVersionString: '1.2.0',
    CFBundleVersion: '40',
    NSHumanReadableCopyright: 'Copyright © 2026 Someone',
    CFBundleIconName: 'Icon',
    LSMinimumSystemVersion: '13.0',
    LSFileQuarantineEnabled: true,
    CFBundleURLTypes: [{ CFBundleURLSchemes: ['magnet'] }],
    CFBundleDocumentTypes: [{ LSItemContentTypes: ['org.bittorrent.torrent'] }, { LSItemContentTypes: ['public.movie'] }],
    ElectronAsarIntegrity: { 'Resources/app.asar': { algorithm: 'SHA256', hash: 'a'.repeat(64) } }
  }
  assert.deepEqual(plistProblems(info, want), [])
  assert.deepEqual(plistProblems({ ...info, CFBundleVersion: '39' }, want), ['CFBundleVersion is 39, not 40'])
  assert.equal(plistProblems({}, want).length, 12)
  assert.match(plistProblems({ ...info, CFBundleShortVersionString: '1.2' }, { ...want, version: '1.2' }).join(), /three numbers/)
})

test('every shipped package gets its licence, and a missing one is reported', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-notices-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const add = async (folder, info, files = {}) => {
    await fs.mkdir(path.join(dir, folder), { recursive: true })
    await fs.writeFile(path.join(dir, folder, 'package.json'), JSON.stringify({ version: '1.0.0', ...info }))
    for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(dir, folder, name), text)
  }
  await add('node_modules/a', { name: 'a', license: 'ISC' }, { LICENSE: 'The words of a' })
  await add('node_modules/a/node_modules/@x/b', { name: '@x/b', license: 'MIT', author: 'Bea <bea@example.com>' })
  await add('node_modules/c', { name: 'c', license: 'Odd' })
  await add('node_modules/ours', { name: 'ours' })
  const files = ['/src/main.js', '/package.json', '/node_modules/a/package.json', '/node_modules/a/lib/package.json', '/node_modules/a/node_modules/@x/b/package.json', '/node_modules/c/package.json', '/node_modules/ours/package.json']
  assert.equal(packagesIn(files).length, 4)
  const { text, missing } = await notices(dir, files, ['ours'])
  assert.match(text, /a 1\.0\.0\nLicence: ISC\n=+\n\nThe words of a/)
  assert.match(text, /Copyright \(c\) Bea\n\nPermission is hereby granted/)
  assert.doesNotMatch(text, /ours/)
  assert.deepEqual(missing, ['c 1.0.0 (Odd)'])
})

/** Stand-ins for Apple's tools that only write down how they were called. */
async function pretendMac (t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'undertow-sign-'))
  const log = path.join(dir, 'log')
  const bin = path.join(dir, 'bin')
  await fs.mkdir(bin)
  const tool = async (file, extra = '') => fs.writeFile(file, `#!/bin/sh\necho "$(basename "$0") $*" >> "${log}"\n${extra}\n`, { mode: 0o755 })
  await tool(path.join(bin, 'codesign'))
  await tool(path.join(bin, 'xattr'))
  await tool(path.join(bin, 'spctl'))
  await tool(path.join(bin, 'ditto'), 'for last; do :; done; mkdir -p "$last"')
  await tool(path.join(bin, 'hdiutil'), 'if [ "$1" = create ]; then for last; do :; done; echo image > "$last"; fi')
  await tool(path.join(bin, 'security'), `echo '  1) ${HASH} "Developer ID Application: Some One (TEAM123456)"'`)
  await tool(path.join(bin, 'xcrun'), 'if [ "$2" = submit ]; then echo \'{"id":"1","status":"Accepted"}\'; fi')
  const bundle = path.join(dir, 'Undertow.app')
  const video = path.join(bundle, 'Contents', 'Resources', 'ffmpeg')
  await fs.mkdir(video, { recursive: true })
  await fs.mkdir(path.join(bundle, 'Contents', 'MacOS'))
  await fs.writeFile(path.join(bundle, 'Contents', 'MacOS', 'Undertow'), Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 1]))
  await tool(path.join(video, 'ffmpeg'))
  const before = process.env.PATH
  process.env.PATH = `${bin}:${before}`
  t.after(async () => {
    process.env.PATH = before
    await fs.rm(dir, { recursive: true, force: true })
  })
  return { dir, app: { bundle, tools: [path.join(video, 'ffmpeg')], version: '1.2.3' }, calls: async () => (await fs.readFile(log, 'utf8')).trim().split('\n').map(line => line.replaceAll(dir, '')) }
}

test('the usual build signs the video tools first and then the app, for this Mac', async t => {
  const { app, calls } = await pretendMac(t)
  signHere(app)
  assert.deepEqual(await calls(), [
    'xattr -cr /Undertow.app',
    'codesign --force --options runtime --sign - /Undertow.app/Contents/Resources/ffmpeg/ffmpeg',
    'codesign --verify --strict /Undertow.app/Contents/Resources/ffmpeg/ffmpeg',
    'ffmpeg -version',
    'codesign --force --deep --sign - /Undertow.app',
    'codesign --verify --deep --strict /Undertow.app'
  ])
})

test('with a Developer ID, the app and the disk image are signed, checked by Apple and checked again', async t => {
  const { dir, app, calls } = await pretendMac(t)
  const ready = { hash: HASH, profile: 'undertow' }
  await signForEveryone(app, ready, root)
  const image = await makeImage(app, dir, ready)
  const all = await calls()
  const at = (pattern, from = 0) => {
    const n = all.findIndex((line, i) => i >= from && pattern.test(line))
    assert.notEqual(n, -1, `${pattern}\n${all.join('\n')}`)
    return n
  }
  const tool = at(new RegExp(`^codesign --force --options runtime --timestamp --sign ${HASH} .*ffmpeg$`))
  const main = at(/^codesign --sign A{40} .*build\/entitlements\.plist \/Undertow\.app$/, tool)
  assert.equal(all.filter(line => /^codesign.*entitlements.*ffmpeg/.test(line)).length, 0)
  const sent = at(/^xcrun notarytool submit .*--keychain-profile undertow/, main)
  const stapled = at(/^xcrun stapler staple.* Undertow\.app|^xcrun stapler staple.*Undertow\.app/, sent)
  const checked = at(/^spctl --assess --type execute/, stapled)
  const made = at(/^hdiutil create .*Undertow-1\.2\.3\.dmg$/, checked)
  const signed = at(/^codesign --force --timestamp --sign A{40} .*\.dmg$/, made)
  const sentImage = at(/^xcrun notarytool submit .*\.dmg/, signed)
  at(/^hdiutil detach/, at(/^hdiutil verify/, at(/^xcrun stapler staple.*\.dmg/, sentImage)))
  assert.match(await fs.readFile(`${image}.sha256`, 'utf8'), /^[0-9a-f]{64} {2}Undertow-1\.2\.3\.dmg\n$/)
})
