// What every name in src/ui/theme.css is for. The kit page shows this list, and
// test/design.test.js checks that it matches theme.css, name for name.

export const TOKENS = [
  {
    group: 'Surfaces',
    note: 'White does most of the work. The names describe the light theme; in the dark one, --white is warm charcoal.',
    tokens: [
      ['--white', 'Windows, dialogs, menus, fields'],
      ['--mist', 'Row under the pointer, dialog footers, settings groups'],
      ['--peach', 'Pale orange: a downloading mark, the chosen filter, icon buttons and menu lines under the pointer'],
      ['--line', 'Thin separators, and a button while it is pressed'],
      ['--track', 'The empty part of a bar, a wave or the piece map'],
      ['--control-line', 'Edges of buttons and fields'],
      ['--control-strong', 'Edges of empty tick boxes'],
      ['--still', 'Bars that are paused or waiting'],
      ['--switch-off', 'A switch that is off'],
      ['--knob', 'The round part of a switch, in both themes'],
      ['--veil', 'Over the window while something is dragged in'],
      ['--scrim', 'Over the window behind a dialog']
    ]
  },
  {
    group: 'Orange',
    note: 'What you can do next, what is chosen, and what is moving. Nothing else.',
    tokens: [
      ['--orange', 'The main button, progress, ticks, switches. Shapes only, never small words'],
      ['--orange-hover', 'The main button under the pointer, and the keyboard focus ring'],
      ['--orange-ink', 'Small orange words, such as "Open"'],
      ['--orange-soft', 'Bars that are checking or looking for peers'],
      ['--on-orange', 'Words and icons on orange'],
      ['--glow', 'Around the field being typed in'],
      ['--glow-bad', 'Around that field after a mistake'],
      ['--shine', 'The light that runs along a moving bar']
    ]
  },
  {
    group: 'Words',
    note: 'Status and error text stays dark or grey. The shape beside it carries the colour.',
    tokens: [
      ['--ink', 'Main text'],
      ['--soft', 'Second-level text and resting icons']
    ]
  },
  {
    group: 'Meaning',
    note: 'Each is always next to words that say the same thing, so nobody has to tell the colours apart.',
    tokens: [
      ['--good', 'Finished, and the sharing bar'],
      ['--good-tint', 'Behind a green mark'],
      ['--wait', 'Looking for peers, low space'],
      ['--wait-tint', 'Behind a yellow mark'],
      ['--bad', 'Errors, in shapes'],
      ['--bad-tint', 'Behind a red mark, and a delete button under the pointer'],
      ['--bad-ink', 'Words on a button that deletes']
    ]
  },
  {
    group: 'Lettering',
    kind: 'type',
    note: 'The Mac’s own font. Four sizes; difference in weight does the rest. The --t names set size and line height together.',
    tokens: [
      ['--size-hero', 'Empty window and drop area. Bold, 26 px lines'],
      ['--size-title', 'Dialog titles. Bold, 20 px lines'],
      ['--size-app', 'The app’s name. Bold'],
      ['--size-body', 'Nearly everything: names (semibold), buttons (medium), files and settings (regular). 18 px lines'],
      ['--size-small', 'Status lines, sizes, notes, filters. 16 px lines'],
      ['--t-large', '--size-hero with its lines'],
      ['--t-title', '--size-title with its lines'],
      ['--t-body', '--size-body with its lines'],
      ['--t-small', '--size-small with its lines'],
      ['--font', 'The Mac’s own font, and what stands in for it elsewhere'],
      ['--tight', 'Letter spacing for titles only']
    ]
  },
  {
    group: 'Space',
    kind: 'space',
    note: 'Compact, but the same everywhere. Every gap is one of the six steps. Pick the name that says what you are spacing, if there is one.',
    tokens: [
      ['--s1', 'The smallest step'],
      ['--s2', 'Step two'],
      ['--s3', 'Step three'],
      ['--s4', 'Step four'],
      ['--s5', 'Step five'],
      ['--s6', 'The largest step'],
      ['--gap-icon', 'Between an icon and its word'],
      ['--gap', 'Between things that belong together, such as buttons'],
      ['--gap-part', 'Between the parts of a dialog'],
      ['--edge', 'From the side of a window to what is in it'],
      ['--edge-dialog', 'From the side of a dialog to what is in it'],
      ['--indent', 'One step further in: a torrent’s contents, then its files']
    ]
  },
  {
    group: 'Heights',
    kind: 'space',
    note: 'Things that sit on one line share a height.',
    tokens: [
      ['--h-small', 'Small buttons, icon buttons, filters, menu lines'],
      ['--h-control', 'Buttons and number fields'],
      ['--h-large', 'The buttons in an alert'],
      ['--h-field', 'Fields you type in'],
      ['--h-bar', 'The top bar']
    ]
  },
  {
    group: 'Corners',
    kind: 'corner',
    note: 'The bigger the thing, the rounder it is. Buttons are always pills.',
    tokens: [
      ['--r-small', 'Tick boxes, and focus rings around words'],
      ['--r-control', 'Fields and icon buttons'],
      ['--r-list', 'Rows, menus, settings groups'],
      ['--r-dialog', 'Dialogs, the drop area'],
      ['--pill', 'Buttons, filters, bars, small messages']
    ]
  },
  {
    group: 'Depth',
    kind: 'depth',
    note: 'Only things that float have a shadow.',
    tokens: [
      ['--float', 'Menus and small messages'],
      ['--dialog', 'Dialogs'],
      ['--lift', 'The main button under the pointer'],
      ['--knob-shadow', 'Under the round part of a switch']
    ]
  },
  {
    group: 'Movement',
    kind: 'motion',
    note: 'From kit.js, play() uses the same times and turns itself off with Reduce Motion.',
    tokens: [
      ['--quick', 'Colours, as an answer to the pointer'],
      ['--change', 'A status that changes colour'],
      ['--glide', 'Something changing place or size'],
      ['--spring', 'Something pressed, or an icon that swaps. Goes a little too far, then settles']
    ]
  }
]

/** Words and marks, with what they sit on and the least contrast they need. */
export const PAIRS = [
  ['--ink', ['--white', '--mist', '--peach'], 4.5],
  ['--soft', ['--white', '--mist'], 4.5],
  ['--orange-ink', ['--white', '--mist', '--peach'], 4.5],
  ['--bad-ink', ['--white', '--mist', '--bad-tint'], 4.5],
  ['--orange-hover', ['--white', '--mist'], 3], // The focus ring.
  ['--good', ['--white'], 3],
  ['--bad', ['--white', '--bad-tint'], 3]
]

/** Below the usual minimum in the light theme, on purpose. DESIGN.md says why. */
export const ALLOWED = [
  ['--on-orange', '--orange', 2.8],
  ['--orange', '--white', 2.8]
]
