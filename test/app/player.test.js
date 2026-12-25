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
  await app.main(() => { stage.player().close() })
  await until(() => app.main(() => !stage.player()), 'the player to close')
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
  await sleep(1500) // A step taken while the film still arrives there can skip one.
  const { exact } = await film()
  await does('E', 'One frame on')
  await sleep(500)
  const step = (await film()).exact - exact
  assert.ok(step > 0.02 && step < 0.07, `one frame is 0.04 seconds, and it moved ${step}`)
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
    await sleep(400)
    assert.ok(await player.sees('.stage', line), `“${line}” stays`)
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
  const wide = () => app.main(() => stage.player().getContentBounds().width)
  const before = await wide()
  await press('W')
  await until(async () => (await wide()) === 480, 'the small window')
  await press('W')
  await until(async () => (await wide()) === before, 'the old size')
  await press('F')
  await until(() => app.main(() => stage.player().isFullScreen()), 'full screen')
  await until(async () => /Leave full screen/.test((await player.run('() => [...document.querySelectorAll(".dock button")].map(el => el.title).join()'))), 'its button')
  await player.key('Escape')
  await until(async () => !await app.main(() => stage.player().isFullScreen()), 'the window')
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
/** Clicks one of them. The list of subtitles is made anew when another is chosen,
 *  and then has no numbers until they are given again. */
const clickOn = n => until(async () => {
  await controls()
  await player.click(`[data-n="${n}"]`, undefined, { ms: 1000 })
  return true
}, `a click on control ${n}`, 6000)
const openTab = async name => {
  // While the panel slides away, it can still be seen.
  if (!await player.run('() => document.body.classList.contains("has-drawer")')) await player.key('q')
  await player.click('[role=tab]', name)
  await player.wait('[role=tab][aria-selected=true]', name)
}

test('app 52. every control on the side pages works, is saved, and can be put back', { skip }, async () => {
  await player.key('Space')
  for (const tab of ['Playback', 'Sound', 'Picture', 'Subtitles']) {
    await openTab(tab)
    await sleep(300)
    const start = await controls()
    // Four parts only show what is in them once they are switched on.
    for (const { n } of start.filter(({ label }) => /^(Equaliser|Compressor|Room|Colours)$/.test(label))) {
      await clickOn(n)
      await sleep(400)
    }
    const all = (await controls()).filter(({ shown, kind, choices, label }) => shown && (kind !== 'select' || choices > 1) && !/^(Equaliser|Compressor|Room|Colours)$/.test(label))
    for (const { n, kind, value, end, label } of all) {
      const el = `[data-n="${n}"]`
      await sleep(60) // One choice can show others, or make a list anew.
      await controls()
      if (kind === 'range') {
        // Zooming in shows the ones for moving the picture, which can take a moment.
        await until(() => player.run('el => { const it = document.querySelector(el); it.focus(); return document.activeElement === it }', el), `“${label}” to take the keys`, 3000)
        await player.key(value === end ? 'ArrowLeft' : 'ArrowRight')
      } else if (kind === 'select' || kind === 'color') {
        await player.run('el => { const it = document.querySelector(el); if (it.options) it.selectedIndex = it.selectedIndex ? 0 : it.options.length - 1; else it.value = "#336699"; for (const type of ["input", "change"]) it.dispatchEvent(new Event(type, { bubbles: true })) }', el)
      } else await clickOn(n)
      if (kind === 'button' && label !== 'Off') await until(async () => (await controls())[n].value, `“${label}” to be chosen`, 3000)
    }
    await sleep(700)
    if (tab === 'Sound') await until(async () => { const { sound } = (await memory()).prefs; return sound.karaoke && sound.compressor.ratio === 4.5 && sound.bands[0] === 8.2 }, 'it to be saved')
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
    // Reset leaves switches and choices of their own alone, so those go back one by one.
    for (const { n, kind, value } of start) {
      const now = (await controls())[n]
      if (now.value === value || (kind === 'button' && !value)) continue
      if (kind === 'select') await player.run('(n, value) => { const el = document.querySelector(`[data-n="${n}"]`); el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })) }', n, value)
      else await clickOn(n)
      await sleep(400)
    }
    if (tab === 'Sound') await until(async () => (await memory()).prefs.sound.karaoke === false, 'it to be saved')
    assert.deepEqual((await controls()).map(({ label, value }) => [label, value]), start.map(({ label, value }) => [label, value]), `${tab}, all put back`)
  }
})

test('app 53. several files from Finder make one playlist, which can be searched, put in order, saved and emptied', { skip }, async () => {
  await player.key('Escape')
  await openFiles('Part 10.mp4', 'Part 2.mp4', 'Sea song.mp3')
  await plays('Part 10')
  await player.key('Space')
  await openTab('Playlist')
  const names = () => player.words('.queue-row:not(.leaving) .queue-words > span')
  const order = (...wanted) => until(async () => (await names()).join() === wanted.join(), `the order ${wanted.join(', ')}`)
  await order('Part 10', 'Part 2', 'Sea song')
  await player.wait('.total', '3 files, 50 sec')

  await player.click('.queue-row', 'Part 10', { button: 'right' })
  await player.press('Sort by name')
  await order('Part 2', 'Part 10', 'Sea song')
  await player.run('() => find(".queue-main", "Sea song")[0].focus()')
  await player.key('Alt+ArrowUp')
  await order('Part 2', 'Sea song', 'Part 10')
  const [from, to] = [await player.spot('.queue-row', 'Part 2'), await player.spot('.queue-row', 'Part 10')]
  await player.mouse('mousePressed', from.x, from.y, { button: 'left', buttons: 1, clickCount: 1 })
  for (let step = 1; step <= 8; step++) await player.mouse('mouseMoved', from.x, from.y + (to.y - from.y) * step / 8, { button: 'left', buttons: 1 })
  await player.mouse('mouseReleased', to.x, to.y, { button: 'left', clickCount: 1 })
  await order('Sea song', 'Part 10', 'Part 2')
  await player.picture('playlist')

  await player.fill('input[aria-label="Search the playlist"]', 'part')
  await order('Part 10', 'Part 2')
  await player.key('Escape')
  await order('Sea song', 'Part 10', 'Part 2')
  await app.set({ choose: [at('Low tide.flac')] })
  await player.press('Add')
  await order('Sea song', 'Part 10', 'Part 2', 'Low tide')
  await player.drop(at('Harbour film.mp4'))
  await plays('Harbour film')
  await order('Harbour film')

  await openFiles('Part 2.mp4', 'Part 10.mp4')
  await order('Part 2', 'Part 10')
  const list = path.join(films, 'My list.m3u8')
  await app.set({ choose: [list] })
  await player.press('Save as a playlist')
  await player.wait('.toast', 'Playlist saved')
  assert.match(await fs.readFile(list, 'utf8'), /^#EXTM3U\n[^]*Part 2\.mp4\n[^]*Part 10\.mp4/)
  await player.click('.queue-row .remove', 'Remove Part 2')
  await order('Part 10')
  await player.press('Empty the playlist')
  await player.wait('#empty h2', 'Nothing playing')
  await player.click('#empty .recent button', 'Part 2')
  await plays('Part 2')
  await openFiles('My list.m3u8')
  await order('Part 2', 'Part 10')
  await until(async () => (await film()).title === 'Part 10', 'the next one to start by itself', 12_000)
})

test('app 54. music shows its name, its singer and the visualiser', { skip }, async () => {
  await openFiles('Sea song.mp3')
  await plays('Sea song')
  assert.equal(await player.words('.song').then(([name]) => name), 'Sea song')
  await player.wait('.artist', 'The Tides')
  const drawn = () => player.run(`() => {
    const canvas = document.querySelector('#visual')
    const pen = Object.assign(document.createElement('canvas'), { width: 80, height: 60 }).getContext('2d')
    pen.drawImage(canvas, 0, 0, 80, 60)
    return pen.getImageData(0, 0, 80, 60).data.filter((value, i) => i % 4 === 3 && value > 20).length
  }`)
  for (const [i, name] of ['Columns', 'Wave', 'Halo', 'Drift', 'Meters'].entries()) {
    await openTab('Picture')
    await player.press(name)
    await player.wait('button[aria-pressed=true]', name)
    await until(async () => (await drawn()) > 20, `${name} to move`)
    if (!i) await player.picture('music')
  }
  await player.press('Columns')
  await player.key('Shift+s')
  await said('There is no picture to save')
})

test('app 55. a film goes on where it was stopped, with its bookmarks', { skip }, async () => {
  await openFiles('Harbour film.mp4')
  await plays('Harbour film')
  await goTo('0:50')
  await player.key('Shift+b')
  await said('Bookmark at 0:5')
  await openTab('Playback')
  await player.fill('.stops .name', 'The boat')
  await player.key('Enter')
  await until(async () => Object.values((await memory()).bookmarks).flat().some(({ at, name }) => name === 'The boat' && Math.round(at) === 50), 'the bookmark')
  await app.main(() => { stage.player().close() })
  await until(() => app.main(() => !stage.player()), 'the player to close')
  assert.equal(await app.quit(), 0)

  await app.start([at('Harbour film.mp4')])
  await app.list()
  player = await app.player()
  await player.wait('.toast', 'Carried on at 0:5')
  await plays('Harbour film')
  assert.ok((await film()).at >= 50)
  await openTab('Playback')
  assert.equal(await player.run('() => find(".stops .name")[0].value'), 'The boat')
  await player.click('.toast button', 'Start over')
  await until(async () => (await film()).at < 5, 'the beginning')
  await player.click('.stops .stop', 'Go to 0:50')
  await until(async () => (await film()).at >= 50, 'the bookmark')
})

test('app 56. the menu bar and the right-click menu work the player', { skip }, async () => {
  await player.key('Escape')
  for (const [labels, text] of [[['Playback', 'Jump', 'Back 10 Seconds'], '0:4'], [['Playback', 'Faster'], 'Speed 1.25×'], [['Playback', 'Normal Speed'], 'Speed 1×'], [['Sound', 'Sound On or Off'], 'Sound off'], [['Sound', 'Sound On or Off'], 'Sound on'], [['Picture', 'Turn'], 'Turned 90°'], [['Subtitles', 'Subtitles Off'], 'Subtitles off']]) {
    await app.menu(...labels)
    await said(text)
  }
  await app.menu('Picture', 'Stay on Top')
  await until(() => app.main(() => stage.player().isAlwaysOnTop()), 'the window to stay on top')
  await app.menu('Picture', 'Stay on Top')

  await player.click('#screen', undefined, { button: 'right' })
  const items = await player.words('.menu button')
  assert.equal(items.length, 17, items.join(', '))
  await player.picture('player-menu')
  await player.press('About this file')
  await player.wait('.facts', '')
  assert.match((await player.words('.pages')).join(' '), /Harbour film\.mp4.*1 min 40 sec.*H\.264.*640 × 360.*25 a second.*AAC/)
  await player.key('Escape')
  await player.click('#screen', undefined, { button: 'right' })
  await app.take()
  await player.press('Show in Finder')
  await until(async () => (await app.main(() => stage.did.length)), 'Finder')
  assert.deepEqual(await app.take(), [['show', at('Harbour film.mp4')]])

  await app.main(() => { stage.list().focus() })
  await until(() => app.main(() => !electron.Menu.getApplicationMenu().getMenuItemById('player-play').enabled), 'the player’s menu items to dim')
  await assert.rejects(app.menu('Playback', 'Play or Pause'), /dimmed/)
})

test('app 57. what can’t be played is said in plain words', { skip }, async () => {
  await app.take()
  await app.file(at('Damaged.mp4'))
  await until(async () => (await app.main(() => stage.did.length)), 'the message')
  assert.deepEqual(await app.take(), [['error', 'That can’t be played', '“Damaged.mp4” couldn’t be opened. It may be damaged, or it isn’t a film or music.']])
  await openFiles('Damaged.mp4', 'Part 2.mp4')
  await player.wait('dialog h2', 'Couldn’t open everything')
  await player.press('OK')
  await plays('Part 2')
})

test('app 58. subtitles dropped on a film are switched on', { skip }, async () => {
  await openFiles('Harbour film.mp4')
  await plays('Harbour film')
  await player.drop(at('Other words.srt'))
  await said('Other words.srt')
  await player.wait('.stage', 'Words from elsewhere')
  await player.click('.dock button', 'Subtitles and sound tracks')
  assert.deepEqual((await player.words('.menu button')).slice(0, 4), ['No subtitles', 'Harbour film.srt', 'Other words.srt', 'Add a subtitle file'])
  await player.press('No subtitles')
  await until(async () => (await player.words('.stage')).join('') === '', 'the words to go')
  app.quiet()
})
