// The list of what plays. Rows can be dragged, or moved with Option and the
// arrow keys.

import { alertBox, h, icon, play, setText, showMenu, toast, unfold } from '/ui/kit.js'
import { ask } from './deck.js'
import { clock, length, titleOf } from './format-time.js'

const inOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare // "Part 2" before "Part 10".
const plain = text => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/** The recent files as menu lines, for the panel and the empty window. */
export function recentChoices (deck) {
  return [
    ...deck.recent.slice(0, 12).map(entry => ({ icon: 'recent', label: entry.name, run: () => ask('openRecent', entry.n).catch(err => deck.problem(err)) })),
    ...(deck.recent.length ? [null, { icon: 'trash', label: 'Clear this list', run: () => ask('clearRecent').then(() => { deck.recent = []; deck.emit('recent') }, err => deck.problem(err)) }] : [])
  ]
}

export function buildPlaylist (deck) {
  const rows = new Map()
  const find = h('input', { type: 'text', placeholder: 'Search', 'aria-label': 'Search the playlist', autocomplete: 'off', spellcheck: false })
  const list = h('ul', { class: 'queue', 'aria-label': 'Playlist' })
  const nothing = h('p', { class: 'nothing' })
  const total = h('span', { class: 'cut total' })
  const tool = (glyph, label, run) => h('button', { type: 'button', class: 'tool', title: label, 'aria-label': label, onclick: run }, icon(glyph, 16, 1.5))
  const loop = tool('loop', 'Repeat', () => deck.act('loop'))
  loop.append(h('span', { class: 'one', 'aria-hidden': 'true' }, '1'))
  const shuffle = tool('shuffle', 'Shuffle', () => deck.act('shuffle'))
  const save = tool('save', 'Save as a playlist', () => ask('savePlaylist', deck.list.items.map(item => item.id)).then(saved => { if (saved) toast('tick', 'Playlist saved') }, err => alertBox('That didn’t work', err.message)))
  const clear = tool('trash', 'Empty the playlist', () => deck.clear())
  const recent = tool('recent', 'Recent files', event => {
    const box = event.currentTarget.getBoundingClientRect()
    showMenu({ clientX: box.left, clientY: box.bottom + 6, preventDefault () {} }, 'Recent files', recentChoices(deck))
  })
  const foot = h('footer', { class: 'queue-foot' }, total, loop, shuffle, h('i'), recent, save, clear)
  find.addEventListener('input', () => page.update())
  find.addEventListener('keydown', event => { if (event.key === 'Escape') { find.value = ''; find.blur(); page.update() } })

  function sort (compare) {
    deck.list.sort(compare)
    deck.emit('list')
  }

  /** Changes the order, and lets every row glide from where it was to its new place. */
  function glide (change) {
    const all = [...list.children]
    const before = all.map(row => row.getBoundingClientRect().top)
    for (const row of all) row.style.transition = 'none' // Or the places below would be those on the way.
    change()
    const by = all.map((row, i) => before[i] - row.getBoundingClientRect().top)
    all.forEach((row, i) => {
      row.style.transition = ''
      if (Math.abs(by[i]) > 1) play(row, { transform: [`translateY(${by[i]}px)`, 'none'] }, { duration: 260 })
    })
  }

  function makeRow (item) {
    const picture = h('span', { class: 'cover' })
    const image = h('img', { alt: '', loading: 'lazy' })
    image.addEventListener('error', () => image.remove())
    const still = Math.max(1, Math.round(Math.min(item.duration * 0.12, 300)))
    if (item.cover || item.kind === 'video') {
      image.src = item.cover ? `/media/${item.id}/cover` : `/media/${item.id}/thumb?at=${still}&w=120`
      picture.append(icon(item.kind === 'video' ? 'film' : 'note', 15, 1.4), image)
    } else picture.append(icon('note', 15, 1.4))
    picture.append(h('span', { class: 'dance', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')))
    const more = item.tags?.artist || ''
    const main = h('button', { type: 'button', class: 'queue-main', title: item.name, onclick: () => { if (!moved) deck.open(item.id) } },
      picture, h('span', { class: 'queue-words' }, h('span', { class: 'cut' }, titleOf(item)), more ? h('small', { class: 'cut' }, more) : null), h('time', {}, clock(item.duration)))
    const el = h('li', { class: 'queue-row' }, main,
      h('button', { type: 'button', class: 'tool remove', title: 'Remove', 'aria-label': `Remove ${titleOf(item)}`, onclick: () => deck.remove(item.id) }, icon('remove', 13)))
    let moved = false
    main.addEventListener('keydown', event => {
      const by = { ArrowUp: -1, ArrowDown: 1 }[event.key]
      if (by) {
        event.preventDefault()
        event.stopPropagation()
        if (!event.altKey) return (by < 0 ? el.previousElementSibling : el.nextElementSibling)?.querySelector('.queue-main')?.focus()
        glide(() => {
          deck.list.move(item.id, deck.list.items.indexOf(item) + by)
          deck.emit('list')
          page.update()
        })
        main.focus()
      } else if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault()
        ;(el.nextElementSibling ?? el.previousElementSibling)?.querySelector('.queue-main')?.focus()
        deck.remove(item.id)
      }
    })
    el.addEventListener('contextmenu', event => showMenu(event, titleOf(item), [
      { icon: 'play', label: 'Play', run: () => deck.open(item.id) },
      { icon: 'folder', label: 'Show in Finder', run: () => ask('show', item.id).catch(err => deck.problem(err)) },
      ...(deck.list.items.length > 1 ? [null, { icon: 'list', label: 'Sort by name', run: () => sort((a, b) => inOrder(titleOf(a), titleOf(b))) }, { icon: 'clock', label: 'Sort by length', run: () => sort((a, b) => a.duration - b.duration) }] : []),
      null, { icon: 'remove', label: 'Remove', run: () => deck.remove(item.id) }
    ]))
    // Dragging: the row follows the pointer and the others step aside.
    main.addEventListener('pointerdown', event => {
      moved = false
      if (event.button !== 0 || find.value) return
      const start = event.clientY + list.scrollTop
      const siblings = [...list.children].filter(row => row !== el && !row.classList.contains('leaving'))
      const from = [...list.children].indexOf(el)
      const high = el.offsetHeight
      let to = from
      const abort = new AbortController()
      const { signal } = abort
      const move = event => {
        const by = event.clientY + list.scrollTop - start
        if (!moved && Math.abs(by) < 5) return
        moved = true
        el.classList.add('dragged')
        el.style.transform = `translateY(${by}px)`
        const box = list.getBoundingClientRect()
        if (event.clientY < box.top + 24) list.scrollBy(0, -8)
        if (event.clientY > box.bottom - 24) list.scrollBy(0, 8)
        to = Math.max(0, Math.min(siblings.length, Math.round(from + by / high)))
        siblings.forEach((row, i) => { row.style.transform = i >= to && i < from ? `translateY(${high}px)` : i < to && i >= from ? `translateY(${-high}px)` : '' })
      }
      const stop = event => {
        abort.abort()
        el.classList.remove('dragged')
        glide(() => {
          for (const row of [el, ...siblings]) row.style.transform = ''
          if (moved && event.type === 'pointerup' && to !== from) {
            deck.list.move(item.id, to)
            deck.emit('list')
            page.update()
          }
        })
        setTimeout(() => { moved = false })
      }
      addEventListener('pointermove', move, { signal })
      addEventListener('pointerup', stop, { signal })
      addEventListener('pointercancel', stop, { signal })
    })
    return el
  }

  const page = {
    el: h('div', { class: 'page queue-page' },
      h('div', { class: 'queue-head' }, h('label', { class: 'find' }, icon('search', 14), find), h('button', { type: 'button', class: 'button small main', onclick: () => deck.act('enqueue') }, icon('plus', 13, 2), 'Add')),
      list, nothing, foot),
    shown: () => rows.get(deck.list.current)?.scrollIntoView({ block: 'center' }),
    update () {
      const { items } = deck.list
      const words = plain(find.value).split(/\s+/)
      const shown = items.filter(item => { const text = plain(`${titleOf(item)} ${item.name} ${item.tags?.artist ?? ''}`); return words.every(word => text.includes(word)) })
      const ids = new Set(shown.map(item => item.id))
      const alive = new Set(items.map(item => item.id))
      for (const [id, el] of rows) {
        if (ids.has(id)) continue
        rows.delete(id)
        if (alive.has(id)) { el.remove(); continue }
        el.classList.add('leaving')
        el.inert = true
        unfold(el, true).then(() => el.remove())
      }
      let next = list.firstElementChild
      for (const item of shown) {
        while (next?.classList.contains('leaving')) next = next.nextElementSibling
        let el = rows.get(item.id)
        const fresh = !el
        if (fresh) rows.set(item.id, el = makeRow(item))
        if (el === next) next = next.nextElementSibling
        else list.insertBefore(el, next)
        if (fresh && shown.length < 60) play(el, { opacity: [0, 1], transform: ['translateY(6px)', 'none'] })
        const on = item.id === deck.list.current
        el.classList.toggle('on', on)
        el.classList.toggle('playing', on && deck.playing)
        el.querySelector('.queue-main').setAttribute('aria-current', on)
      }
      nothing.hidden = shown.length > 0
      setText(nothing, items.length ? 'Nothing with that name.' : 'Drop films or music here, or press Add.')
      setText(total, items.length ? `${items.length} ${items.length === 1 ? 'file' : 'files'}, ${length(deck.list.duration < 600 ? deck.list.duration : Math.round(deck.list.duration / 60) * 60)}` : 'Empty')
      loop.dataset.mode = deck.list.loop
      loop.setAttribute('aria-label', `Repeat: ${{ none: 'off', all: 'all', one: 'this one' }[deck.list.loop]}`)
      loop.title = loop.getAttribute('aria-label')
      loop.classList.toggle('on', deck.list.loop !== 'none')
      shuffle.classList.toggle('on', deck.list.shuffle)
      shuffle.setAttribute('aria-pressed', deck.list.shuffle)
      save.disabled = clear.disabled = !items.length
      recent.disabled = !deck.recent.length
    }
  }
  return page
}
