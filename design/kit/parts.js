// Every shared part, when to use it, and how to make it. The kit page and the
// design system page are both made from this list, so there is one place to add to.

import { alertBox, askDialog, button, h, icon, logo, notice, searchField, showMenu, tabs, toast } from '../../src/ui/kit.js'

/** The code of a part, as it should be written in the app. */
export function codeOf (make) {
  const lines = make.toString().replace(/^\(\) => /, '').split('\n')
  const inside = lines.slice(1).filter(line => line.trim()).map(line => line.match(/^ */)[0].length)
  const extra = inside.length ? Math.min(...inside) : 0
  const code = lines.map((line, i) => i ? line.slice(extra) : line).join('\n')
  return code.startsWith('[') ? code.slice(1, -1).replace(/^ {2}/gm, '').trim() : code
}

const part = (id, name, when, make) => ({ id, name, when, make })

export const PARTS = [
  {
    id: 'brand',
    title: 'Sign and name',
    words: 'At the start of the top bar, once in a window.',
    parts: [
      part('Brand', 'Sign and name', 'In the main window, and in the player while nothing is playing. A film is in charge once it plays.', () => h('h1', { class: 'brand' }, logo(), 'Undertow'))
    ]
  },
  {
    id: 'buttons',
    title: 'Buttons',
    words: 'One orange button at most in any window or dialog: the thing most people came to do.',
    parts: [
      part('MainButton', 'Main', 'The one next step. On the right in a dialog, on top in an alert.', () => button('Download', { class: 'main' })),
      part('Button', 'Ordinary', 'Everything else you can do.', () => button('Change')),
      part('PlainButton', 'Plain', 'In the top bar, beside a main button.', () => button('Settings', { class: 'plain' })),
      part('DeleteButton', 'Deletes something', 'Red words, never a red button. Always followed by a way out.', () => button('Move files to Trash', { class: 'danger' })),
      part('SmallButton', 'Small', 'In a bar with other small things.', () => button('Pause all', { class: 'small' })),
      part('DisabledButton', 'Not yet possible', 'When something is missing. If the reason isn’t obvious, say it nearby.', () => button('Continue', { class: 'main', disabled: true })),
      part('IconButton', 'Icon button', 'For actions people repeat. Always has a title and a label for VoiceOver.', () => [
        h('button', { type: 'button', class: 'tool', title: 'Play in Undertow', 'aria-label': 'Play in Undertow' }, icon('film')),
        h('button', { type: 'button', class: 'tool', title: 'Pause', 'aria-label': 'Pause' }, icon('pause')),
        h('button', { type: 'button', class: 'tool remove', title: 'Remove', 'aria-label': 'Remove' }, icon('remove'))
      ]),
      part('Link', 'Link', 'A small action inside a line of text or a list.', () => h('button', { type: 'button', class: 'link' }, 'Open'))
    ]
  },
  {
    id: 'fields',
    title: 'Fields and choices',
    words: 'Changes in Settings take effect straight away. There is no Save button.',
    parts: [
      part('Field', 'Field', 'The name sits above. The grey example shows the shape, not instructions.', () => h('label', { class: 'field' }, 'Magnet link', h('input', { type: 'text', placeholder: 'magnet:?' }))),
      part('WrongField', 'Wrong answer', 'A red edge, one shake, and words that say what to do.', () => h('label', { class: 'field' }, 'Magnet link', h('input', { type: 'text', class: 'wrong', value: 'ubuntu please' }), notice('That isn’t a magnet link. It should start with magnet:?'))),
      part('Warning', 'Low space and other warnings', 'You can still go on.', () => notice('There isn’t enough space in this folder. Free up 3.9 GB or choose another one.', 'warn')),
      part('SearchField', 'Search', 'Above a list. It shows what matches while you type, and Escape empties it.', () => searchField('Search torrents', words => console.log(words))),
      part('Choices', 'Row of choices', 'One of a few, such as the filters above the list or the pages of a panel. A pale pill slides to the chosen one.', () => tabs([['all', 'All', h('span', { class: 'count' }, '12')], ['downloading', 'Downloading', h('span', { class: 'count' }, '3')], ['finished', 'Finished', h('span', { class: 'count' }, '9')]], id => console.log(id), { 'aria-label': 'Show' }).el),
      part('TickBox', 'Tick box', 'Choosing things from a list.', () => [
        h('input', { type: 'checkbox', checked: true, 'aria-label': 'Ticked' }),
        h('input', { type: 'checkbox', indeterminate: true, 'aria-label': 'Some ticked' }),
        h('input', { type: 'checkbox', 'aria-label': 'Not ticked' })
      ]),
      part('SettingsGroup', 'Settings group', 'Switches for on and off, a number with its unit, a menu for a few choices.', () => h('div', { class: 'group' },
        h('label', { class: 'setting' }, h('span', {}, 'Keep the Mac awake', h('small', {}, 'Only while downloading')), h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: true })),
        h('label', { class: 'setting' }, h('span', {}, 'Upload limit'), h('input', { type: 'number', class: 'number', value: 500 }), h('span', { class: 'unit' }, 'KB/s')),
        h('label', { class: 'setting' }, h('span', {}, 'Sharing'), h('select', { class: 'select' }, h('option', {}, 'Until I stop it'), h('option', {}, 'Don’t share')))))
    ]
  },
  {
    id: 'floating',
    title: 'Dialogs and menus',
    words: 'A dialog asks. A menu offers. A small message tells, and leaves by itself.',
    parts: [
      part('Dialog', 'Dialog', 'Something to fill in or choose. Title top left, buttons in a pale footer, main button on the right. This one asks for one thing; for more, use showDialog.', () => button('Show a dialog', {
        onclick: () => askDialog({
          title: 'Add a torrent',
          label: 'Magnet link',
          placeholder: 'magnet:?',
          go: 'Continue',
          send: text => { if (!text.startsWith('magnet:')) throw new Error('That isn’t a magnet link. It should start with magnet:?') }
        })
      })),
      part('Alert', 'Alert', 'Something went wrong, or a question with two or three answers.', () => button('Show an alert', {
        onclick: () => alertBox('Couldn’t add that torrent', 'It’s already in your list.')
      })),
      part('Menu', 'Menu', 'The same actions as the buttons, for a right-click. Anything that deletes comes last, after a line.', () => button('Right-click me', {
        oncontextmenu: event => showMenu(event, 'Sample', [
          { icon: 'pause', label: 'Pause', run: () => {} },
          { icon: 'folder', label: 'Show in Finder', run: () => {} },
          null,
          { icon: 'remove', label: 'Remove', run: () => {} }
        ])
      })),
      part('Message', 'Small message', 'Good news that needs no answer. Never an error, because it goes away.', () => button('Show a message', {
        onclick: () => toast('tick', 'Finished: debian-13-netinst.iso', { label: 'Show', run: () => {} })
      })),
      part('Mark', 'Mark', 'A round mark says what something is doing. Colour and icon change together.', () => [
        h('span', { class: 'mark', style: 'background: var(--peach); color: var(--orange)' }, icon('down')),
        h('span', { class: 'mark', style: 'background: var(--good-tint); color: var(--good)' }, icon('tick')),
        h('span', { class: 'mark', style: 'background: var(--wait-tint); color: var(--wait)' }, icon('look')),
        h('span', { class: 'mark', style: 'background: var(--bad-tint); color: var(--bad)' }, icon('warn')),
        h('span', { class: 'mark' }, icon('pause'))
      ]),
      part('Speed', 'Speed', 'Orange down, grey up, dark numbers. Hidden at 1 KB/s or less. Its place stays the same width, so nothing beside it moves.', () => [
        h('span', { class: 'speed down' }, icon('down', 12), '18.4 MB/s'),
        h('span', { class: 'speed up' }, icon('up', 12), '1.2 MB/s')
      ])
    ]
  }
]
