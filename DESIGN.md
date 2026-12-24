# Undertow's design

White, with vibrant orange. Bright, calm and compact: a carefully made Mac app rather than a tool for developers. The starting point was the bright orange on clean white of [KG Foods](https://www.kgfoods.co.in): its white top bar, solid orange pill button, thin-line icons and fine grey separators.

Every value below is set once, at the top of `src/ui/theme.css`, and used by name everywhere else. Change it there and the whole app follows.

## Three rules

1. **White does most of the work.** Orange marks what you can do next, what is chosen, and what is moving. If everything is orange, nothing is.
2. **Colour sits in shapes, words stay dark.** Bars, round marks and buttons carry the colour. Status and error text stays dark or grey, so it is always easy to read.
3. **Lines before boxes.** Things are separated by thin grey lines and space. Only things that float (dialogs, menus) have a shadow.

## Colours

| Name | Value | Used for |
|---|---|---|
| `--white` | `#FFFFFF` | Window, dialogs |
| `--mist` | `#F8F8F8` | Row under the pointer, dialog footers, settings groups |
| `--peach` | `#FFF1E6` | Round mark while downloading, icon buttons under the pointer, drop area |
| `--orange` | `#FF6B00` | Main button, progress, ticks, switches, open row's arrow |
| `--orange-hover` | `#E85D00` | Main button under the pointer, keyboard focus ring |
| `--orange-ink` | `#B84A00` | Small orange words such as "Open" |
| `--ink` | `#202124` | Main text |
| `--soft` | `#6B7280` | Second-level text, resting icons |
| `--line` | `#EAEAEA` | Separators |
| `--control-strong` | `#8B919C` | Edges of empty tick boxes, switches that are off |
| `--still` | `#B9BDC5` | Bars that are paused or waiting |
| `--orange-pale` | `#FFB680` | Bars while checking or looking for peers |
| `--good` | `#16A36A` | Finished, and the sharing bar |
| `--wait` | `#E99A22` | Looking for peers, low space warning |
| `--bad` | `#DC4545` | Errors |

`--orange-ink`, `--bad-ink` and the pale tints are additions to the chosen palette. `#FF6B00` as small text on white has a contrast of about 2.9 to 1, and 4.5 to 1 is the usual minimum, so small orange words use the darker shade. White on the orange button has the same 2.9 to 1. It is kept because it is the look that was asked for, with heavier lettering to help.

There is no teal or cyan anywhere.

## Lettering

The Mac's own font, SF Pro. Numbers have a steady width, so they don't jump about.

| Use | Size and weight |
|---|---|
| `--t-large`: empty window, drop area | 20 px bold |
| `--t-title`: app name, every dialog title | 15 px bold |
| `--t-body`: buttons, files, settings. Torrent names are semibold | 13 px |
| `--t-small`: status line, sizes, notes, filters | 12 px |

There are no other sizes. Big numbers have a comma: 1,204.

## Space

Gaps and margins come from one short list: 4, 8, 12, 16, 20 and 24 px, named `--s1` to `--s6`. What is in the window starts 16 px (`--edge`) from its sides, so the filters, the round marks and the bars line up. Dialogs have 20 px inside. A nudge of a pixel or two to line up a drawing is fine, with a note saying why.

## Shapes

Buttons are pills. Fields and icon buttons have 8 px corners, rows and menus 10 px, dialogs 16 px. Things you press are 26 px high in the filters, rows and menus, 28 px elsewhere, and 32 px for the magnet link field and the buttons in an alert. The top bar is 52 px high.

Icons are drawn at 16 px, or 12 px next to words, always with a 1.5 px line. Each icon means one thing: the cross removes, and stopping a copy is a square in a circle.

A button that can't be used yet is grey with grey words, whatever its colour is otherwise. Focus is a 2 px orange ring set 2 px away from the button.

## Parts

- **Row.** A round mark shows the status, then the name, the bar, and one line of text. In a narrow window the line leaves out who a download comes from, because the open row says it too. Finished torrents drop the bar, so they take less room.
- **Download bar.** Orange. Pale orange while checking or looking for peers, grey while paused or waiting, red after an error.
- **Upload bar.** Green. While sharing, the bar shows how much has been sent back out of the amount set in Settings.
- **Piece map.** In the open row, under the bar. 96 cells that fill from the bottom as their pieces arrive. Parts you skipped are a thin grey line.
- **Open row.** The arrow sits before the name and turns down. Everything inside the torrent is one step (24 px) further in, and the files are one more step in, under "All files".
- **Facts.** In the open row, under the piece map: seeders, leechers, uploaded and ratio. "3 of 120" means connected to 3 out of the 120 the tracker knows. The tracker's number is left out when it doesn't give one.
- **Speed graph.** In the open row: the last minute, down in orange, up in green once it is big enough to see. It is hidden when nothing has moved.
- **Filters.** Under the top bar: All, Downloading, Finished and Paused, each with its count. A pale orange pill slides to the chosen one. On the right are search (⌘F) and "Pause all", which turns into "Resume all" when nothing is running.
- **Small messages.** A white pill at the bottom of the window, for a finished download or a copied link. It goes away by itself, and waits while the pointer or the keyboard is on its button. The news comes first ("Finished: name"), so a long name can't push it out.
- **Cloud.** On finished torrents only. An arrow into a cloud, a square in a circle while copying, then a green cloud with a tick once the copy is made.
- **Speeds.** An orange arrow for down, a grey one for up, with the number in dark text. Each has a fixed place, so nothing beside it moves when the number changes.
- **Sheets** (add, confirm, settings). Title at the top left, buttons in a pale footer, main button on the right, Cancel to its left. All are 480 px wide.
- **Alerts** (remove, errors). Narrow and centred with the app icon and stacked buttons, like the Mac's own. Cancel is always the last one.
- **Right-click menu.** The same actions as the row's buttons, plus "Copy magnet link". The chosen line is pale orange with dark orange words. There is only ever one, whether you use the pointer or the keys. From the keyboard it opens with Shift F10 or Control Return.
- **Menu bar, Dock and notifications.** Drawn by macOS, so they keep the Mac's own look.
- **Icon.** Five white columns forming a down arrow on orange, with faint cells above, like the piece map. The artwork is `assets/icon.svg`; `src/ui/icon.svg` is a copy for the dialogs.

## Movement

Movement answers something you did, or shows that something changed. It is short, and never in the way of the next click.

| What | How |
|---|---|
| Buttons | Shrink a little when pressed and spring back. The plus and the cross turn under the pointer |
| Pause and play | The new icon pops in |
| Opening a torrent | The arrow turns and the contents unfold in 220 ms. Closing folds them away |
| New torrent, removed torrent | Slides in, folds away |
| Status changes | The round mark changes colour and its icon pops |
| Progress bar | Slides as data arrives, with a soft light running along it while downloading |
| Looking for peers | The magnifying glass drifts |
| Dialogs, menus, small messages | Rise into place |
| Wrong link | The field shakes once |
| Empty window | The wave fills from left to right, once |

The two curves are `--spring` and `--glide` in `theme.css`; `play()` in `kit.js` runs the rest. With "Reduce motion" on in macOS, nothing moves.

## For everyone

- Everything works from the keyboard. Closing a dialog or a menu puts you back where you were.
- Words have a contrast of at least 4.5 to 1. The one exception is white on the orange button, explained above.
- Colour is never the only sign: each status has its own icon and its own words.
- The page only changes what is different from the last update, so a long list stays light to draw. Keep it that way when adding to a row.

## Dark mode

Undertow is always light for now. If a dark theme is added later, it keeps the orange and uses warm charcoal, not blue-black: window `#1D1B1A`, raised `#272523`, lines `#35322F`, text `#F3F0ED`, soft text `#A8A29C`, orange `#FF7A1A`, pale orange `#40291A`.
