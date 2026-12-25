# Undertow

A torrent downloader for Mac: Electron with plain JavaScript, HTML and CSS. No UI framework, no bundler, no TypeScript. `README.md` says how to run, build and test it.

## Anything people can see

Read `DESIGN.md` first. In short:

- Use the names in `src/ui/theme.css` for every colour, size, corner, shadow and transition. Never write a colour anywhere else.
- Make elements with `src/ui/kit.js` (`h`, `button`, `icon`, `logo`, `showDialog`, `alertBox`, `notice`, `showMenu`, `toast`, `play`). Don't make a second version of a part that exists: look in `design/kit/parts.js`.
- White does most of the work. Orange is only for the next step, what is chosen, and what is moving. At most one `main` button in a window or dialog. No teal or cyan.
- Colour goes in shapes, words stay `--ink` or `--soft`. Small orange words use `--orange-ink`.
- Keep it compact: 13 px text, 26 to 28 px controls, thin lines instead of cards. It must work at 620 by 420 px.
- Plain words, a capital only at the start, no exclamation marks. Errors say what happened and what to do.
- Movement answers an action or shows a change, and goes through `play()` or the theme's transitions, so Reduce Motion works.
- Every icon button has a `title` and an `aria-label`. Everything works from the keyboard.
- A new shared part goes in `kit.js` and `theme.css`, with an entry in `design/kit/parts.js` and `DESIGN.md`. A new name goes in `theme.css` and `design/kit/tokens.js`.

Before you finish: look at it in the kit (`npm run kit`, or `PORT=4000 npm run kit` without a browser opening) in both themes and the smallest window, then run `node --test test/design.test.js`.
