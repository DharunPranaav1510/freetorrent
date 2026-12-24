import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { playerMenu } from '../src/player/menu.js'

const flat = items => items.flatMap(item => item.submenu ? flat(item.submenu) : item.id ? [item] : [])
const items = flat(playerMenu(() => {}))

test('every menu item asks for something the player can do', () => {
  const deck = fs.readFileSync(new URL('../src/player/ui/deck.js', import.meta.url), 'utf8')
  const acts = deck.slice(deck.indexOf('#acts = {'))
  playerMenu(name => assert.match(acts, new RegExp(`^    ${name}: `, 'm'))).flatMap(menu => flat([menu])).forEach(item => item.click())
})

test('no shortcut is used twice, here or by the main window', () => {
  const taken = ['CmdOrCtrl+N', 'CmdOrCtrl+O', 'CmdOrCtrl+F', 'CmdOrCtrl+,', 'CmdOrCtrl+W', 'CmdOrCtrl+Q', 'CmdOrCtrl+H', 'CmdOrCtrl+M']
  const keys = [...taken, ...items.map(item => item.accelerator).filter(Boolean)]
  assert.equal(new Set(keys).size, keys.length)
})

test('⌘+ and ⌘− change the speed, as in VLC and like + and −', () => {
  const by = key => items.find(item => item.accelerator === key).id
  assert.equal(by('CmdOrCtrl+Plus'), 'player-faster')
  assert.equal(by('CmdOrCtrl+-'), 'player-slower')
})

test('Open Media works without a player, and the rest waits for one', () => {
  assert.deepEqual(items.filter(item => item.enabled).map(item => item.id), ['player-open'])
})
