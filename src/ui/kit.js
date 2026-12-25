// Parts that every window shares: elements, icons, movement, menus, dialogs and
// small messages. Words are always added as text, never as HTML.

export const BADGE = new URL('icon.svg', import.meta.url).href

/** Undertow's sign: a U that a wave cuts in two. design/brand/make.js draws the app icon from it. */
export const LOGO = [
  'M246 397.1V276a86 86 0 0 1 172 0V491.8C389.3 485.7 360.7 470.1 332 451.6C303.3 433.1 274.7 412 246 397.1zM606 422.3V276a86 86 0 0 1 172 0V384.6C749.3 374.1 720.7 372.2 692 379.6C663.3 387 634.7 403.4 606 422.3z',
  'M246 443.1V540a266 266 0 0 0 532 0V430.6C749.3 420.1 720.7 418.2 692 425.6C663.3 433 634.7 449.4 606 468.3V540a94 94 0 0 1 -188 0V537.8C389.3 531.7 360.7 516.1 332 497.6C303.3 479.1 274.7 458 246 443.1z'
]

export function h (tag, props = {}, ...children) {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value)
    else if (key === 'class') el.className = value
    else if (key in el) el[key] = value
    else el.setAttribute(key, value)
  }
  el.append(...children.flat().filter(child => child !== null && child !== undefined))
  return el
}

export const ICONS = {
  down: 'M8 3v9.5M4 8.7l4 4 4-4',
  up: 'M8 13V3.5M4 7.3l4-4 4 4',
  tick: 'm3.5 8.5 3 3 6-7',
  pause: 'M5.7 4v8M10.3 4v8',
  play: 'M5.2 3.6v8.8L12.3 8z',
  clock: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11M8 5v3.2l2 1.3',
  look: 'M7.2 3a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4M10.4 10.4l2.8 2.8',
  check: 'M13.5 8a5.5 5.5 0 1 1-3.6-5.2M5.8 8.2l1.7 1.7 3-3.6',
  warn: 'M8 4v5M8 11.9v.1',
  cloud: 'M4.7 11.6a2.7 2.7 0 0 1-.4-5.4 3.8 3.8 0 0 1 7.3.6 2.5 2.5 0 0 1 .1 4.8M8 13.3V8.2M6.2 9.9 8 8.1l1.8 1.8',
  clouded: 'M4.7 12h6.7a2.6 2.6 0 0 0 .2-5.2 3.8 3.8 0 0 0-7.3-.6A2.9 2.9 0 0 0 4.7 12M6.2 8.9l1.3 1.3 2.4-2.6',
  link: 'M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2.1-2.1a2.6 2.6 0 0 0-3.7-3.7l-.9.9M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.4 8.9a2.6 2.6 0 0 0 3.7 3.7l.9-.9',
  back: 'M5.8 3.4 2.8 6.4l3 3M3.2 6.4h6.4a3.3 3.3 0 0 1 0 6.6H7',
  retry: 'M13 8a5 5 0 1 1-1.6-3.7M13 2.2v2.6h-2.6',
  folder: 'M2 4.4c0-.6.4-1 1-1h3l1.5 1.6H13c.6 0 1 .4 1 1v5.6c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z',
  stop: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11M6.2 6.2h3.6v3.6H6.2z',
  remove: 'm4.2 4.2 7.6 7.6M11.8 4.2l-7.6 7.6',
  arrow: 'M6 3.8 10.2 8 6 12.2',
  plus: 'M8 3.5v9M3.5 8h9',
  film: 'M3.2 3.2h9.6c.6 0 1 .4 1 1v7.6c0 .6-.4 1-1 1H3.2c-.6 0-1-.4-1-1V4.2c0-.6.4-1 1-1M5 3.2v9.6M11 3.2v9.6M2.2 8h2.8M11 8h2.8',
  alert: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2M8 5v3.4M8 10.9v.1'
}

function drawing (attributes, paths) {
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  for (const [key, value] of Object.entries({ ...attributes, 'aria-hidden': 'true' })) svg.setAttribute(key, value)
  for (const d of paths) {
    const path = document.createElementNS(NS, 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}

/** Lines are 1.5 px thick at every size, so icons look alike next to each other. */
export const icon = (name, pixels = 16, weight = 24 / pixels) => drawing({ viewBox: '0 0 16 16', width: pixels, height: pixels, fill: 'none', stroke: 'currentColor', 'stroke-width': weight, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [ICONS[name]])

/** The sign alone, in orange. `pixels` is its height. In windows it always stands beside the name. */
export const logo = (pixels = 20) => drawing({ class: 'logo', viewBox: '246 190 532 616', height: pixels, width: pixels * 532 / 616, fill: 'currentColor' }, LOGO)

/** Plays a short animation, unless the Mac is set to reduce motion. Resolves when it ends. */
export function play (el, frames, options) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve()
  return el.animate(frames, { duration: 200, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', ...options }).finished.catch(() => {})
}
/** A field shakes once after a wrong answer. */
export const shake = el => play(el, { transform: ['none', 'translateX(-5px)', 'translateX(4px)', 'translateX(-2px)', 'none'] }, { duration: 260 })
export const pop = el => play(el, { transform: ['scale(0.4)', 'scale(1.18)', 'scale(1)'], opacity: [0, 1, 1] }, { duration: 260 })

/** Slides something open, or closed when `reverse` is set. */
export function unfold (el, reverse = false) {
  const { marginTop, marginBottom, paddingTop, paddingBottom } = getComputedStyle(el)
  el.classList.add('folding')
  const closed = { height: '0px', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 }
  const open = { height: `${el.offsetHeight}px`, marginTop, marginBottom, paddingTop, paddingBottom, opacity: 1 }
  return play(el, reverse ? [open, closed] : [closed, open], { duration: 220 }).then(() => el.classList.remove('folding'))
}

export const setText = (el, text) => { if (el.textContent !== text) el.textContent = text }
export const button = (text, props = {}) => h('button', { type: 'button', ...props, class: `button ${props.class || ''}` }, text)

/** A row of choices with a pale pill that slides to the chosen one. `choices` is
 *  [[id, ...what it shows]]. A press chooses one and calls `run` with its id. With
 *  the role "tablist" each choice stands for a page. */
export function tabs (choices, run, props = {}) {
  const [role, state] = props.role === 'tablist' ? ['tab', 'aria-selected'] : [undefined, 'aria-pressed']
  const pill = h('i', { class: 'slider' })
  const buttons = new Map(choices.map(([id, ...shows]) => [id, h('button', { type: 'button', class: 'tab', role, onclick: () => { choose(id); run(id) } }, shows)]))
  const el = h('div', { role: 'group', ...props, class: 'tabs' }, pill, ...buttons.values())
  let chosen = null
  function place () {
    const { offsetWidth, offsetLeft } = buttons.get(chosen)
    if (!offsetWidth) return // Not on the page yet.
    pill.style.width = `${offsetWidth}px`
    pill.style.transform = `translateX(${offsetLeft}px)`
  }
  function choose (id) {
    if (id === chosen) return
    chosen = id
    for (const [other, button] of buttons) button.setAttribute(state, other === id)
    place()
  }
  choose(choices[0][0])
  const watch = new ResizeObserver(place) // A longer count moves everything after it.
  for (const button of buttons.values()) watch.observe(button)
  return { el, buttons, choose }
}

/** A search field. `run` gets the words whenever they change. Escape empties it. */
export function searchField (label, run) {
  const input = h('input', { type: 'text', placeholder: 'Search', 'aria-label': label, autocomplete: 'off', spellcheck: false, oninput: () => run(input.value) })
  input.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    input.value = ''
    input.blur()
    run('')
  })
  return h('label', { class: 'search' }, icon('look', 12), input)
}

/** A small message at the bottom of the window that goes away by itself. */
export function toast (glyph, text, action) {
  const box = document.getElementById('toasts')
  const el = h('div', { class: 'toast' }, h('span', { class: 'mark' }, icon(glyph, 12)), h('span', { class: 'cut' }, text))
  const leave = () => {
    clearTimeout(timer)
    play(el, { opacity: [1, 0], transform: ['none', 'translateY(6px)'] }, { duration: 140, fill: 'forwards' }).then(() => el.remove())
  }
  let timer = setTimeout(leave, action ? 6000 : 2500)
  if (action) {
    el.append(h('button', { type: 'button', class: 'link', onclick: () => { leave(); action.run() } }, action.label))
    const wait = () => clearTimeout(timer)
    const go = () => {
      wait()
      if (!el.matches(':hover, :focus-within')) timer = setTimeout(leave, 2000)
    }
    for (const event of ['pointerenter', 'focusin']) el.addEventListener(event, wait)
    for (const event of ['pointerleave', 'focusout']) el.addEventListener(event, go)
  }
  box.append(el)
  if (box.children.length > 3) box.firstElementChild.remove()
  play(el, { opacity: [0, 1], transform: ['translateY(14px) scale(0.96)', 'none'] }, { duration: 260 })
}

// ---------------------------------------------------------------------------
// Right-click menu

/** Closes the menu that is open, if any. */
export let closeMenu = () => {}

/** Shows a menu at the pointer, or under what has the focus when it was asked for
 *  with the keyboard. `choices` is [{ icon, label, run }], with null for a line. */
export function showMenu (event, label, choices) {
  event.preventDefault()
  closeMenu()
  const from = document.activeElement
  const items = choices.filter(Boolean).map(choice => {
    const el = h('button', { type: 'button', role: 'menuitem', tabIndex: -1, onclick: () => { closeMenu(); choice.run() } }, icon(choice.icon), h('span', { class: 'cut' }, choice.label))
    el.choice = choice
    return el
  })
  const menu = h('div', { class: 'menu', role: 'menu', 'aria-label': label }, choices.map(choice => choice ? items.find(el => el.choice === choice) : h('hr')))
  document.body.append(menu)
  const keyboard = event.type === 'keydown'
  const { left, bottom } = from.getBoundingClientRect()
  menu.style.left = `${Math.min(keyboard ? left : event.clientX, innerWidth - menu.offsetWidth - 8)}px`
  menu.style.top = `${Math.min(keyboard ? bottom : event.clientY, innerHeight - menu.offsetHeight - 8)}px`

  const controller = new AbortController()
  const { signal } = controller
  closeMenu = () => {
    controller.abort()
    menu.remove()
    closeMenu = () => {}
    from?.focus?.()
  }
  menu.addEventListener('keydown', e => {
    const at = items.indexOf(document.activeElement)
    if (e.key === 'ArrowDown') items[(at + 1) % items.length].focus()
    else if (e.key === 'ArrowUp') items[at <= 0 ? items.length - 1 : at - 1].focus()
    else if (e.key === 'Escape' || e.key === 'Tab') closeMenu()
    else return
    e.preventDefault()
  })
  // One line is chosen at a time, whether by the pointer or by the keys.
  menu.addEventListener('pointermove', e => e.target.closest('button')?.focus({ focusVisible: false, preventScroll: true }))
  menu.addEventListener('pointerleave', () => menu.focus({ focusVisible: false }))
  document.addEventListener('pointerdown', e => { if (!menu.contains(e.target)) closeMenu() }, { signal, capture: true })
  window.addEventListener('blur', () => closeMenu(), { signal })
  window.addEventListener('resize', () => closeMenu(), { signal })
  document.addEventListener('scroll', e => { if (e.target !== menu) closeMenu() }, { signal, capture: true }) // A long menu scrolls by itself.
  play(menu, { opacity: [0, 1], transform: ['scale(0.94)', 'none'] }, { duration: 130 })
  menu.tabIndex = -1
  if (keyboard) items[0].focus()
  else menu.focus({ focusVisible: false })
}

// ---------------------------------------------------------------------------
// Dialogs

export const dialogOpen = () => document.querySelector('dialog[open]') !== null

/** Shows a dialog. The promise ends when it closes, with what was chosen. */
export function showDialog (className, build) {
  closeMenu()
  const el = h('dialog', { class: className })
  const done = Promise.withResolvers()
  let answer = null
  const close = value => {
    answer = value ?? null
    el.close()
  }
  el.append(...build(close, el))
  const title = el.querySelector('h2')
  title.id = `title-${Math.random().toString(36).slice(2)}`
  el.setAttribute('aria-labelledby', title.id)
  if (className === 'alert') el.role = 'alertdialog'
  el.addEventListener('close', () => {
    el.remove()
    done.resolve(answer)
  })
  document.body.append(el)
  el.showModal()
  play(el, { opacity: [0, 1], transform: ['translateY(10px) scale(0.965)', 'none'] }, { duration: 240 })
  play(el, { opacity: [0, 1] }, { duration: 200, pseudoElement: '::backdrop' })
  return done.promise
}

export function alertBox (title, text) {
  return showDialog('alert', close => [h('div', { class: 'dialog-body' },
    h('img', { class: 'badge', src: BADGE, alt: '' }),
    h('h2', {}, title),
    h('p', { class: 'sub' }, text),
    h('div', { class: 'stack' }, button('OK', { class: 'main', autofocus: true, onclick: () => close() })))])
}

/** A dialog that asks for one thing. `send` gets what was typed and gives the answer.
 *  What it throws shows under the field, which turns red and shakes. `hint` goes under
 *  the title, `left` is a button for the left of the footer, the rest is for the field. */
export function askDialog ({ title, hint, label, go, send, left, ...field }) {
  return showDialog('', close => {
    const problem = h('div')
    const input = h('input', { type: 'text', autocomplete: 'off', spellcheck: false, autofocus: true, ...field })
    const done = button(go, { class: 'main', type: 'submit', disabled: !input.value.trim() })
    input.addEventListener('input', () => {
      done.disabled = !input.value.trim()
      input.classList.remove('wrong')
      problem.replaceChildren()
    })
    const submit = async event => {
      event.preventDefault()
      if (done.disabled) return
      done.disabled = true
      try {
        close(await send(input.value.trim()))
      } catch (err) {
        done.disabled = false
        input.classList.add('wrong')
        shake(input)
        problem.replaceChildren(notice(err.message))
        input.focus()
      }
    }
    queueMicrotask(() => input.select())
    return [h('form', { onsubmit: submit },
      h('div', { class: 'dialog-body' },
        h('h2', {}, title),
        hint ? h('p', { class: 'sub' }, hint) : null,
        h('label', { class: 'field' }, label, input),
        problem),
      h('div', { class: 'dialog-foot' }, left?.(close) ?? null, h('span', { class: 'push' }), button('Cancel', { onclick: () => close() }), done))]
  })
}

export const notice = (text, kind = '') => h('p', { class: `notice ${kind}`, role: 'alert' }, icon('alert', 16), h('span', {}, text))
