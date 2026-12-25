# Undertow's design

White, with vibrant orange. Bright, calm and compact: a carefully made Mac app rather than a tool for developers. The starting point was the bright orange on clean white of [KG Foods](https://www.kgfoods.co.in): its white top bar, solid orange pill button, thin-line icons and fine grey separators.

This page is the reason behind the look. The look itself lives in four places:

| Where | What |
|---|---|
| `src/ui/theme.css` | Every colour, size, corner, shadow and speed, set once by name, and the shared parts made from them |
| `src/ui/kit.js` | The functions that make those parts |
| `design/kit/` | The UI kit: the logo, every name and part, when to use it, its code, the water, the whole app with sample torrents and the player with a sample film. Open it with `npm run kit` |
| `test/design.test.js` | Fails if something strays: a colour without a name, a size, gap or corner off the scale without a reason beside it, an odd icon size, an alert that doesn't start with "Couldn't", teal, words that are hard to read, a gap in the dark theme |

**Something new?** Look in the kit first. If a part is there, use it. If not, build it from the names in `theme.css`. If a second screen needs it too, move it to `kit.js` and `theme.css`, and add it to `design/kit/parts.js` (or `tokens.js` for a new name).

## What Undertow is like

- **Bright.** Mostly white, with one strong orange.
- **Calm.** It says what is happening, once, and doesn't ask for attention.
- **Compact.** Much on one screen, and still easy to read.
- **Friendly.** Plain words. Nobody needs to know how torrents work.
- **Careful.** Nothing is deleted, sent or replaced without asking.

### The logo

A **U that stands half under water**, cut in two by the wave that runs through it.

- **The icon** is the U in white on orange, with the wave going on to both sides and deeper orange below it. It stands for the app: in the Dock, in Finder and in alerts. Its shape is Apple's for Mac icons. In the smallest sizes the U is a little larger, so it stays readable. On a Mac set to dark icons, the orange above the water turns to charcoal, while the U stays white and the water orange.
- **The sign with the name** is the U in orange beside "Undertow", at the start of a window's top bar, once. The player shows it only while nothing is playing.
- Always orange, or white on orange. Don't outline, tilt or stretch it, and don't add a shadow. At least 16 px high, with half its width free around it.
- `LOGO` in `kit.js` is the original. After a change, `npx electron design/brand/make.js` draws every icon file again. `assets/icon.icns` goes into the app. `design/brand/Undertow.icon` has the same picture in layers, which macOS 26 and newer need: without them they put a grey frame around the small sizes. Only Apple's tools can turn the layers into `assets/Assets.car`, so the "Icon" workflow on GitHub does that. `design/brand/sign.svg` and `sign-white.svg` are for anything outside the app, such as a web page.

The **wave of upright cells** is Undertow's own pattern: the piece map and the empty windows use it. Use it for Undertow itself, not as decoration on other things.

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
| `--control-strong` | `#888E99` | Edges of empty tick boxes, switches that are off |
| `--still` | `#B9BDC5` | Bars that are paused or waiting |
| `--orange-soft` | `#FFB680` | Bars while checking or looking for peers |
| `--good` | `#16A36A` | Finished, and the sharing bar |
| `--wait` | `#E99A22` | Looking for peers, low space warning |
| `--bad` | `#DC4545` | Errors |

`--orange-ink`, `--bad-ink` and the pale tints are additions to the chosen palette. `#FF6B00` as small text on white has a contrast of about 2.9 to 1, and 4.5 to 1 is the usual minimum, so small orange words use the darker shade. White on the orange button has the same 2.9 to 1. It is kept because it is the look that was asked for, with heavier lettering to help.

There is no teal or cyan anywhere. The full list of names, with what each is for, is in the kit.

Green, yellow and red always come with an icon and words that say the same thing. Yellow on its pale tint has a contrast of about 2.1 to 1, so it must never be the only sign.

## Lettering

The Mac's own font, SF Pro. Numbers have a steady width, so they don't jump about.

| Name | Size and weight | Use |
|---|---|---|
| `--t-large` | 20 px bold | Empty window, drop area |
| `--t-title` | 15 px bold | App name, every dialog title |
| `--t-body` | 13 px, semibold for torrent names | Names, buttons, files, settings |
| `--t-small` | 12 px | Status line, sizes, notes, filters |

These set the size and the line height together, for `font`. For the size alone there are `--size-hero`, `--size-title`, `--size-body` and `--size-small`. There are no other sizes. Big numbers have a comma: 1,204.

## Space

Gaps and margins come from one short list: 4, 8, 12, 16, 20 and 24 px, named `--s1` to `--s6`. Some have a name for their job too:

| Name | Value | Between |
|---|---|---|
| `--gap-icon` | 4 px | An icon and its word |
| `--gap` | 8 px | Things that belong together |
| `--gap-part` | 16 px | Parts of a dialog |
| `--edge`, `--edge-dialog` | 16 px, 20 px | The side of a window or dialog, and what is in it |
| `--indent` | 24 px | One step further in |

What is in the window starts 16 px from its sides, so the filters, the round marks and the bars line up. A nudge of a pixel or two to line up a drawing is fine, with a note saying why.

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
- **Speed graph.** In the open row: the last minute, down in orange, up in green once it is big enough to see. It has its place from the start of a download, so the files below it don't move under the pointer. It is hidden when nothing has moved.
- **Filters.** Under the top bar: All, Downloading, Finished, Paused and Downloaded, each with its count. A pale orange pill slides to the chosen one. On the right are search (⌘F) and "Pause all", which turns into "Resume all" when nothing is running. When there is no room for its words, only its icon is left.
- **Downloaded.** The last filter is a page of its own: torrents that were removed with their files kept. They are not counted in "All". A row has the same buttons, but its first one is a curved arrow that puts the torrent back in the list. The line of text says where the files are. Open, it shows only the files, without tick boxes.
- **Empty window.** The bars are water. They swell slowly, part around the pointer, splash when clicked, and can be pulled up and let go. Ripples run to both ends and come back. Crests are paler and troughs deeper, always mixed from the theme's oranges. Nothing is ever drawn over the words. From the keyboard, Space splashes and the arrow keys splash along it.
- **Small messages.** A white pill at the bottom of the window, for a finished download or a copied link. It goes away by itself, and waits while the pointer or the keyboard is on its button. The news comes first ("Finished: name"), so a long name can't push it out.
- **Cloud.** On finished torrents only. An arrow into a cloud, a square in a circle while copying, then a green cloud with a tick once the copy is made.
- **Speeds.** An orange arrow for down, a grey one for up, with the number in dark text. Each has a fixed place, so nothing beside it moves when the number changes.
- **Sheets** (add, confirm, settings). Title at the top left, buttons in a pale footer, main button on the right, Cancel to its left. All are 480 px wide, but for the player's list of keys, which has columns. A long list of files scrolls by itself, so what is under it stays in sight.
- **Drop area.** A dashed orange line around the window, pale orange inside, one round mark and a few words. The same in both windows.
- **Alerts** (remove, errors). Narrow and centred with the app icon and stacked buttons, like the Mac's own. Cancel is always the last one.
- **Right-click menu.** The same actions as the row's buttons, plus "Copy magnet link". The chosen line is pale orange with dark orange words. There is only ever one, whether you use the pointer or the keys. From the keyboard it opens with Shift F10 or Control Return.
- **Menu bar, Dock and notifications.** Drawn by macOS, so they keep the Mac's own look. In the menu bar every word starts with a capital, as in other Mac menus, but the words are the same as in the window: "Stay on Top", "About This File".
- **Icon.** See the logo, above. `src/ui/icon.svg` is a copy of `assets/icon.svg` for the dialogs.

## Movement

Movement answers something you did, or shows that something changed. It is short, and never in the way of the next click.

| What | How |
|---|---|
| Buttons | Shrink a little when pressed and spring back. The plus and the cross turn under the pointer |
| Pause and play | The new icon pops in |
| Opening a torrent | The arrow turns and the contents unfold in 220 ms. Closing folds them away |
| New torrent, removed torrent | Slides in, folds away |
| Status changes | The round mark changes colour and its icon pops |
| Progress bar | Slides as data arrives, with a soft light running along it while downloading. The light rests after 20 seconds without input, or when another app is in front |
| Looking for peers | The magnifying glass drifts |
| Dialogs, menus, small messages | Rise into place |
| Wrong link | The field shakes once |
| Empty window | Water pours in from the left and settles into a slow swell, drawn 20 times a second. It draws at full speed only while it is being played with, comes to rest after 20 seconds without input, and draws nothing while hidden or behind a dialog |

The two curves are `--spring` and `--glide` in `theme.css`; `play()` in `kit.js` runs the rest. With "Reduce motion" on in macOS, nothing moves. The water in the empty window stands still, and only its colour changes softly near the pointer.

## How it behaves

1. **One next step.** At most one orange button in a window or dialog, on the right, or on top in an alert.
2. **Ask before what can't be undone.** The safe answer is the orange one, the one that deletes has red words, and there is always "Cancel".
3. **Say it in the right place.** Something to choose: a dialog. Something went wrong: beside the field, or an alert. Good news: a small message, which goes away. Never put an error in a small message.
4. **Answer straight away.** Settings apply as they change. If something takes time, show that it started, and let people carry on.
5. **Design every state.** Empty, busy, wrong, finished and not possible. An empty place says what it is and what to do next.
6. **Everything works from the keyboard.** The focus ring is always visible, Escape closes what is open, and icon buttons have a `title` and an `aria-label`.
7. **The smallest window counts.** 620 by 420 px. Long names are cut with "…" (`.cut`), and the full name is in the `title`. In a dialog a name gets two lines (`.cut.two`).

## For everyone

- Everything works from the keyboard. Closing a dialog or a menu puts you back where you were.
- Words have a contrast of at least 4.5 to 1. The one exception is white on the orange button, explained above.
- Colour is never the only sign: each status has its own icon and its own words.
- The page only changes what is different from the last update, so a long list stays light to draw. Keep it that way when adding to a row.
- Move things with `transform` and `opacity`, not with `width`, `left` or `height`. The graphics chip can do those two by itself, so ten moving bars cost next to nothing. A bar gets `--level`, from 0 to 1.

## Words

Write as you would speak to a friend who has never used a torrent.

- Say what happened, then what to do: "There isn't enough space in this folder. Free up 3.9 GB or choose another one."
- Titles of alerts start with "Couldn't" and what didn't work: "Couldn't add that torrent". No "Error", no codes, no "Oops", no exclamation marks.
- A button says what it does: "Keep files", "Move files to Trash". Not "OK" or "Yes", unless there is only one button.
- Only the first word has a capital. No full stop on buttons, titles or status lines, unless there are two sentences. Then both have one.
- No words from inside the app: "Finding the file list", not "Fetching metadata". *Seeder*, *leecher* and *ratio* are kept, with an explanation when you point at them.
- Whole words and units: "2 min left", "3.9 GB of 5.9 GB, 66%". Always rounded down. Use the functions in `format.js`.
- Curly quotes and apostrophes in the app: ’ “ ”.

## What kit.js offers

| Function | What it does |
|---|---|
| `h` | Makes an element. Text is always added as text, never as HTML |
| `icon`, `ICONS` | An icon by name. 16 px, or 12 px next to words, with a 1.5 px line |
| `logo`, `LOGO` | The orange sign, by height. Goes before the name, in something with `class="brand"` |
| `button` | A button. Add `main`, `plain`, `small` or `danger` |
| `tabs` | A row of choices with a pale pill that slides to the chosen one |
| `searchField` | A search field. Escape empties it |
| `showDialog` | A dialog. The promise ends with what was chosen |
| `askDialog` | A dialog that asks for one thing, and says what is wrong with the answer |
| `alertBox` | A short alert with one button |
| `notice` | A line with a red or, with `warn`, yellow sign |
| `showMenu`, `closeMenu` | A right-click menu |
| `toast` | A small message that goes away. Needs `<div class="toasts" id="toasts" role="status">` in the page |
| `play`, `pop`, `shake`, `unfold` | Movement: any, an icon arriving, a wrong field, something opening or closing |
| `setText`, `dialogOpen` | Changes text only if it is different; says whether a dialog is open |
| `BADGE` | The address of the app's icon |

A new window links `theme.css`, imports `kit.js`, and has one stylesheet of its own for its layout.

## Dark theme

Undertow's main window is always light for now. The dark theme is there for windows that need it, such as one that plays video: put `class="dark"` on `<html>`, and every part follows. It keeps the orange, on warm charcoal instead of blue-black. Words on orange turn dark there, because the orange is lighter.

The names describe the light theme, so in the dark one `--white` is charcoal and `--peach` is a deep orange-brown.

Something that follows a picture or album art may take its colours, accent included, by setting the same names again. The colours are kept light enough to read, a picture without colour gives orange, and there is a switch to turn it off. The next part has the rules.

## Player

The player is Undertow in the dark, with the film in charge. It uses `class="dark"`, and `src/player/ui/player.css` sets again only what has to differ over a film.

Three rules on top of the others:

1. **The picture goes from edge to edge.** Controls float over it and leave when nobody needs them. Nothing is drawn on the film itself, no dark bands either.
2. **One material.** All that floats is the same glass: the film behind it blurred, made half as bright, and tinted. So it reads the same on snow as at night.
3. **One accent.** The orange family follows the picture. Never add a second accent, and never use a tint as decoration.

### What takes the picture’s colours

| Name | Follows | Used for |
|---|---|---|
| `--tint` | The strongest colour in the picture | What `--orange` is elsewhere: play, progress, what is chosen, switches |
| `--tint-ink` | The same, lighter | What `--orange-ink` is elsewhere: small words and icons on glass |
| `--tint-2` | The second colour | The far end of a visualiser, and a repeated part |
| `--tint-soft` | The first, mostly see-through | Under what is chosen |
| `--tint-deep` | The first, almost black | In the glass |
| `--on-tint` | The first, almost black | Words on `--tint` |

- Films are looked at three times a second, music once, by its cover. Colours glide in about a second, and quicker after a cut.
- Black, white and grey pictures, a missing cover and the empty window give Undertow’s orange.
- Warm colours lean towards orange, so skin and sand don’t turn the buttons brown. Teal and cyan become green or blue.
- Main words stay `--ink`, second-level words `--soft`, errors `--bad`.
- “Controls take the picture’s colours” in the panel, under Picture, switches it off. Then everything is orange.

On the worst scene, a white film, words have at least 4.5 to 1 and controls 3 to 1. Check a new part on a white, a black and a busy film. The kit has all three, under Player.

### Parts of the player

- **Name.** Top left, on the same glass as the Mac’s three buttons: the film, then the chapter in grey. The three buttons hide with the controls.
- **Bar.** At the bottom, at most 800 px wide. The seek bar on top, then volume on the left, play in the middle, everything else on the right. In a narrow window the 10 second buttons and the speed go first, then the volume.
- **Seek bar.** A thin line, with a gap between chapters. Under the pointer it opens into the piece map’s columns and swells like a wave. The small picture above it takes the place of the subtitles for a moment.
- **Panel.** On the right, 344 px. The film gets smaller beside it, so all of it can still be seen. Under 760 px the panel lies over the film.
- **Messages.** A pill at the top for something you just did, such as the volume. Things that were saved use the small messages at the bottom.
- **Music.** The cover, the words, and the music drawn as Columns (the default), Drift, Wave, Meters or Halo. Columns and Drift run along the bottom of the whole window, behind the glass. In Halo the cover becomes a record. A song without a cover gets columns made from its name.
- **Empty window.** The sign and the name at the top, the wave of columns, “Open files”, and recent files.

### Sizes

Words follow the table above: 13 px, 12 px for the second level. The numbers under the equaliser are 11 px. Only a song’s name is bigger, 20 to 46 px with the window. Buttons on glass are 32 px, play is 42 px, and nothing you can click is smaller than 26 px. Icons are 16 px as elsewhere, but the 10 second buttons have a number inside, so they are 22 px. The smallest window is 480 by 270 px.

### Movement in the player

Also on `--glide` and `--spring`. The panel has its own curve, `--swing`, with a very small overshoot. Only place, size and see-through change, so it stays smooth over a film, and everything can be turned around halfway.

| What | How |
|---|---|
| Opening a film | Fades in and settles from 102% |
| Controls | Leave through their own edge after 2.5 seconds, come back at once |
| Pause and play | The two bars close into the arrow |
| Seek bar | Swells under the pointer, and runs along by itself while loading |
| Panel | Slides in while the film glides to its new size |
| Next song | The next cover comes from the right and pushes the last one out to the left. Back goes the other way |
| Playlist | Rows slide in, fold away, and glide to their new place |
| Volume and time | The message stays and its small bar glides |
| Snapshot | A short pale flash, and the film blinks |
| Recording | The round mark beats slowly |

A part made of glass must fade by itself. Fading what is around it takes the blur away.
