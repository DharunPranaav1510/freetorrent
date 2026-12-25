// The player, used as a person would: from the list and from Finder, with every
// key, every control on its side pages, its menus and its playlist.

import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { run } from '../../src/player/ffmpeg.js'
import { makeWorld, open, problem, sleep, until } from './drive.js'

const skip = problem
let world, app, page, player, films
const at = name => path.join(films, name)

const PICTURE = seconds => ['-f', 'lavfi', '-i', `testsrc2=s=640x360:r=25:d=${seconds}`]
const SOUND = (seconds, tone) => ['-f', 'lavfi', '-i', `sine=f=${tone}:r=48000:d=${seconds}`]
const H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25']
const make = (...args) => run('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args], { anyway: true })
const words = (...lines) => lines.map(([from, to, text], i) => `${i + 1}\n00:00:${from},000 --> 00:00:${to},000\n${text}\n`).join('\n')

before(async () => {
  if (skip) return
  app = await open()
  page = app.page
  films = path.join(app.home, 'Movies')
  await fs.writeFile(at('Harbour film.srt'), words(['01', '05', 'First words'], ['06', '12', 'Second <i>words</i>'], ['15', '25', 'Third words']))
  await fs.writeFile(at('Other words.srt'), words(['01', '58', 'Words from elsewhere']))
  await fs.writeFile(at('chapters.txt'), `;FFMETADATA1\ntitle=Three chapters\n${['Beginning', 'Middle', 'End'].map((title, i) => `[CHAPTER]\nTIMEBASE=1/1\nSTART=${i * 20}\nEND=${i * 20 + 20}\ntitle=${title}\n`).join('')}`)
  await Promise.all([
    make(...PICTURE(100), ...SOUND(100, 440), ...H264, '-c:a', 'aac', '-shortest', at('Harbour film.mp4')),
    make(...PICTURE(60), ...SOUND(60, 440), ...SOUND(60, 880), '-i', at('Harbour film.srt'), '-i', at('Other words.srt'), '-i', at('chapters.txt'), '-map', '0', '-map', '1', '-map', '2', '-map', '3', '-map', '4', '-map_metadata', '5', '-map_chapters', '5',
      ...H264, '-c:a', 'aac', '-c:s', 'srt', '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=tam', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:1', 'language=tam', at('Two languages.mkv')),
    make(...SOUND(40, 330), '-metadata', 'title=Sea song', '-metadata', 'artist=The Tides', at('Sea song.mp3')),
    make(...SOUND(30, 220), at('Low tide.flac')),
    ...[2, 10].map(n => make(...PICTURE(5), ...SOUND(5, 440), ...H264, '-c:a', 'aac', at(`Part ${n}.mp4`)))
  ])
  await fs.writeFile(at('Damaged.mp4'), Buffer.alloc(50_000, 'not a film '))
  world = await makeWorld()
})
after(async () => { await app?.close(); await world?.close() })

/** What the film is doing. The time is the one that is shown. */
const film = () => player.run(`() => {
  const video = document.querySelector('#video')
  const [now] = document.querySelector('.dock-time .time').innerText.split(':').reverse().reduce(([sum, by], part) => [sum + part * by, by * 60], [0, 1])
  return { at: now, exact: video.currentTime, paused: video.paused, rate: video.playbackRate, size: [video.videoWidth, video.videoHeight], title: document.title }
}`)
const said = text => player.wait('#say', text, 4000)
const memory = async () => JSON.parse(await fs.readFile(path.join(app.home, 'Data', 'player.json'), 'utf8'))
const plays = async title => {
  await until(async () => (await film()).title === title && !(await film()).paused, `“${title}” to play`)
  const start = (await film()).exact
  await until(async () => (await film()).exact > start + 0.3, 'the film to go on')
}
const goTo = async time => {
  await player.key('Meta+j')
  await until(() => player.run('() => document.activeElement.matches("dialog input")'), 'the field for the time')
  await player.type(time)
  await player.key('Enter')
  await player.gone('dialog[open]')
}
const openFiles = async (...names) => {
  await app.file(...names.map(at))
  player = await app.player()
}

test('app 50. a downloaded film plays in the window, with the subtitles beside it', { skip }, async () => {
  const read = async name => [name, await fs.readFile(at(name))]
  const torrent = await world.torrent('Harbour', Object.fromEntries([await read('Harbour film.mp4'), await read('Harbour film.srt')]))
  await app.add(torrent)
  await app.tool('Harbour', 'Play in Undertow')
  player = await app.player()
  await plays('Harbour film')
  assert.deepEqual((await film()).size, [640, 360])
  await player.wait('.stage', 'First words')
  const colours = await player.run(`() => {
    const pen = Object.assign(document.createElement('canvas'), { width: 64, height: 36 }).getContext('2d')
    pen.drawImage(document.querySelector('#video'), 0, 0, 64, 36)
    const { data } = pen.getImageData(0, 0, 64, 36)
    return new Set(Array.from({ length: 64 * 36 }, (all, i) => data.slice(i * 4, i * 4 + 3).join())).size
  }`)
  assert.ok(colours > 50, `a real picture, with ${colours} colours`)
  await player.picture('player')
  await app.main(() => { electron.BrowserWindow.getFocusedWindow()?.close() })
  await until(async () => (await app.main(() => electron.BrowserWindow.getAllWindows().length)) === 1, 'the player to close')
})

test('app 51. every key in its list does what the list says', { skip }, async () => {
  await openFiles('Two languages.mkv')
  await plays('Three chapters')
  await player.key('?')
  await player.wait('dialog h2', 'Keyboard')
  const listed = (await player.words('dialog dt')).join(' ').split(' ')
  await player.press('Done')
  await player.gone('dialog[open]')

  const used = new Set()
  /** Presses the keys as the list writes them, such as "⇧S". */
  const press = async (...signs) => {
    for (const sign of signs) {
      used.add(sign)
      const name = { Space: 'Space', '←': 'ArrowLeft', '→': 'ArrowRight', '↑': 'ArrowUp', '↓': 'ArrowDown', '−': '-' }
      const plain = sign.replace(/^[⌥⇧⌘]+(?=.)/, '')
      const mods = [...sign.slice(0, sign.length - plain.length)].map(mod => ({ '⌥': 'Alt+', '⇧': 'Shift+', '⌘': 'Meta+' })[mod]).join('')
      await player.key(mods + (name[plain] ?? (/^[A-Z]$/.test(plain) ? plain.toLowerCase() : plain)))
    }
  }
  const does = async (sign, text) => { await press(sign); await said(text) }

  await press('Space')
  await until(async () => (await film()).paused, 'a pause')
  await goTo('0:20')
  await does('T', '0:20 of 1:00')
  for (const [sign, time] of [['→', '0:30'], ['←', '0:20'], ['⇧→', '0:23'], ['⇧←', '0:20'], ['⇧⌘→', '0:59'], ['⇧⌘←', '0:00'], ['⌥⇧⌘→', '0:59'], ['⌥⇧⌘←', '0:00']]) await does(sign, `${time} of 1:00`)
  await does('⇧N', 'Middle')
  await does('⇧P', 'Beginning')
  await goTo('0:10')
  await sleep(500)
  const { exact } = await film()
  await does('E', 'One frame on')
  await until(async () => { const step = (await film()).exact - exact; return step > 0.02 && step < 0.06 }, 'one frame')
  await does('⇧E', 'One frame back')
  for (const [sign, speed] of [['+', 1.25], ['−', 1], [']', 1.05], ['[', 1], ['+', 1.25], ['=', 1]]) {
    await does(sign, `Speed ${speed}×`)
    assert.equal((await film()).rate, speed)
  }
  for (const [sign, text] of [
    ['L', 'Repeat all'], ['L', 'Repeat this one'], ['L', 'Repeat off'], ['R', 'Shuffle on'], ['R', 'Shuffle off'], ['⇧B', 'Bookmark at 0:'],
    ['↑', 'Volume 105%'], ['↓', 'Volume 100%'], ['M', 'Sound off'], ['M', 'Sound on'], ['B', 'Tamil'], ['B', 'English'], ['K', 'Sound delay +50 ms'], ['J', 'Sound delay 0 ms'],
    ['V', 'Tamil'], ['⇧V', 'Subtitles off'], ['V', 'English'], ['H', 'Subtitle delay +50 ms'], ['G', 'Subtitle delay 0 ms'], ['.', 'Subtitle size 110%'], [',', 'Subtitle size 100%'],
    ['A', 'Shape 16:9'], ['C', 'Crop 16:9'], ['Z', 'Zoom 110%'], ['⇧Z', 'Zoom 100%'], ['O', 'Turned 90°'], ['D', 'Deinterlace on'], ['D', 'Deinterlace off'], ['⇧C', 'Wave'],
    ['U', 'Stays on top'], ['U', 'No longer on top']
  ]) await does(sign, text)
  await press('⇧A')
  await goTo('0:00')
  for (const [sign, line] of [['⇧H', 'First words'], ['⇧H', 'Second words'], ['⇧H', 'Third words'], ['⇧G', 'Second words'], ['⇧G', 'First words']]) {
    await press(sign)
    await player.wait('.stage', line)
  }

  await press('⇧L')
  await said('Repeat from 0:01')
  await goTo('0:03')
  await does('⇧L', 'Repeating 0:01 to 0:03')
  await press('Space')
  await until(async () => (await film()).at === 1, 'it to repeat')
  await does('⇧L', 'Repeating stopped')
  await press('⇧R')
  await said('Recording')
  await sleep(1200)
  await press('⇧R', '⇧S')
  await until(async () => (await fs.readdir(path.join(app.home, 'Movies', 'Undertow')).catch(() => [])).length && (await fs.readdir(path.join(app.home, 'Pictures', 'Undertow')).catch(() => [])).length, 'the files')
  const picture = await fs.readFile(path.join(app.home, 'Pictures', 'Undertow', (await fs.readdir(path.join(app.home, 'Pictures', 'Undertow')))[0]))
  assert.equal(picture.toString('latin1', 1, 4), 'PNG')
  await player.wait('.toast', 'Saved Two languages')
  for (const [sign, tab] of [['Q', 'Playlist'], ['X', 'Sound'], ['Y', 'Picture'], ['I', 'About']]) {
    await press(sign)
    await player.wait('[role=tab][aria-selected=true]', tab)
    await press(sign)
    await player.gone('[role=tab][aria-selected=true]', tab)
  }
  const wide = () => app.main(() => electron.BrowserWindow.getFocusedWindow().getContentBounds().width)
  const before = await wide()
  await press('W')
  await until(async () => (await wide()) === 480, 'the small window')
  await press('W')
  await until(async () => (await wide()) === before, 'the old size')
  await press('F')
  await until(() => app.main(() => electron.BrowserWindow.getFocusedWindow().isFullScreen()), 'full screen')
  await until(async () => /Leave full screen/.test((await player.run('() => [...document.querySelectorAll(".dock button")].map(el => el.title).join()'))), 'its button')
  await player.key('Escape')
  await until(async () => !await app.main(() => electron.BrowserWindow.getFocusedWindow().isFullScreen()), 'the window')
  await press('S')
  await said('Stopped')
  await press('N', 'P', '⌘J')
  await player.wait('dialog h2', 'Go to a time')
  await player.press('Cancel')
  used.add('?')
  assert.deepEqual(listed.filter(sign => !used.has(sign)), [], 'keys that weren’t tried')
})

/** Everything on the open side page that holds a value. */
const controls = () => player.run(`() => [...document.querySelectorAll('.pages > :not([hidden]) :is(input:not([type=text]), select, [aria-pressed])')].map((el, n) => {
  document.querySelector('[data-n="' + n + '"]')?.removeAttribute('data-n') // Left from another page.
  el.dataset.n = n
  return {
    n, kind: el.localName === 'select' ? 'select' : el.type, shown: el.checkVisibility() && !el.disabled, choices: el.options?.length,
    label: el.ariaLabel || el.title || el.labels?.[0]?.innerText || document.getElementById(el.getAttribute('aria-labelledby'))?.innerText || el.innerText,
    value: el.type === 'checkbox' ? el.checked : el.type === 'button' ? el.getAttribute('aria-pressed') === 'true' : el.value, end: el.max
  }
})`)
const openTab = async name => {
  if (!await player.sees('[role=tab]')) await player.key('q')
  await player.click('[role=tab]', name)
  await player.wait('[role=tab][aria-selected=true]', name)
}

test('app 52. every control on the side pages works, is remembered, and goes back with Reset', { skip }, async () => {
  await player.key('Space')
  for (const tab of ['Playback', 'Sound', 'Picture', 'Subtitles']) {
    await openTab(tab)
    await sleep(300)
    const start = await controls()
    // Four parts only show what is in them once they are switched on.
    for (const { n } of start.filter(({ label }) => /^(Equaliser|Compressor|Room|Colours)$/.test(label))) {
      await player.click(`[data-n="${n}"]`)
      await sleep(400)
    }
    const all = (await controls()).filter(({ shown, kind, choices, label }) => shown && (kind !== 'select' || choices > 1) && !/^(Equaliser|Compressor|Room|Colours)$/.test(label))
    for (const { n, kind, value, end, label } of all) {
      const el = `[data-n="${n}"]`
      await sleep(60) // One choice can show others, or make a list anew.
      await controls()
      if (kind === 'range') {
        await player.run('el => document.querySelector(el).focus()', el)
        await player.key(value === end ? 'ArrowLeft' : 'ArrowRight')
      } else if (kind === 'select' || kind === 'color') {
        await player.run('el => { const it = document.querySelector(el); if (it.options) it.selectedIndex = it.selectedIndex ? 0 : it.options.length - 1; else it.value = "#336699"; for (const type of ["input", "change"]) it.dispatchEvent(new Event(type, { bubbles: true })) }', el)
      } else await player.click(el)
      if (kind === 'button' && label !== 'Off') await until(async () => (await controls())[n].value, `“${label}” to be chosen`, 3000)
    }
    await sleep(700)
    await player.picture(`player-${tab.toLowerCase()}`)
    const now = await controls()
    assert.deepEqual(all.filter(({ n, kind, value }) => kind !== 'button' && now[n].value === value).map(({ label }) => label), [], `${tab}: these jumped back`)
    assert.deepEqual(await player.unnamed(), [])
    assert.equal(await player.run('() => { const el = document.querySelector(".pages > :not([hidden])"); return el.scrollWidth > el.clientWidth }'), false, `${tab} is too wide`)
    while (await player.sees('.pages .reset')) {
      const left = (await player.words('.pages .reset')).length
      await player.run('() => find(".pages .reset")[0].scrollIntoView({ block: "center" })')
      await player.click('.pages .reset')
      await until(async () => (await player.words('.pages .reset')).length < left, 'Reset to go')
    }
  }
  await until(async () => (await memory()).prefs.sound.compressorOn, 'it to be saved')
  const { prefs } = await memory()
  assert.deepEqual([prefs.sound.eqOn, prefs.sound.spatialOn, prefs.sound.karaoke, prefs.sound.volume, prefs.sound.compressor.ratio, prefs.picture.adjustOn, prefs.picture.contrast, prefs.picture.effect, prefs.subtitles.scale, prefs.resume, prefs.closeAtEnd], [true, true, true, 1, 4, true, 1, 'none', 1, false, true])
})
