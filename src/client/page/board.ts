// The shared server's overview as columns (src/pages/board.ts): every layout is on the page, a
// column per state, a column per project and a column per label, and the reader's switch shows one.
// The choice is the page's address (`?columns=project`, `?columns=label`), so a link keeps it; the
// bare address shows the columns by state. It lives on <html>, outside what a live update writes
// again, so an update never switches back.
import { setView, viewList, viewParam } from '../url.ts'
import { storageKey } from '../base.ts'
const VIEWS = ['state', 'project', 'label'] as const
type View = (typeof VIEWS)[number]
const isView = (v: string | null | undefined): v is View => VIEWS.includes(v as View)

function chosen(): View {
  const asked = new URLSearchParams(location.search).get('columns')
  return isView(asked) ? asked : 'state'
}

/** Show `view`, and say which on the switch (written again by a live update, so asked each time). */
export function applyBoard(view: View = (document.documentElement.dataset.wpBoard as View) ?? chosen()) {
  if (!document.querySelector('.wp-board')) return
  document.documentElement.dataset.wpBoard = view
  for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-wp-board]'))
    b.setAttribute('aria-pressed', String(b.dataset.wpBoard === view))
}

// ---- search and the label filter ---------------------------------------------------------------
// A query narrows every layout to what matches every word of it: a page by its title, its labels
// and its project, a file by its title and name, a project by its name (then all of it stays). A
// label pressed in Labels ▾ narrows them to the pages with that label (nothing else has one); it
// shows in the search as a token, `label:` and its name, its × taking it off. Typed in the search,
// `label:<name>` and a space or Enter is the same as pressing it; Backspace in the empty field takes
// it off. Likewise `in:<path>`, the address's `?in=`: only what is in the projects at that path
// or under it (by whole folders: `rg/jobs` has `/rg/jobs/x`, not `/rg/jobsx`), as the server sends
// a reader there from a path that holds projects (src/hub.ts); any path is taken, in use or not.
// Another machine's path (an ssh entry's) has its entry and a colon before it, as ssh and `-C`
// write a host's: `in:mini:rg/jobs`, so a local `mini/rg/jobs` is never taken for it. Entries ▾,
// with more than one entry, narrows them to the projects of the entries picked (see below).
// Columns left empty go; folds with a match open while it lasts. The query is the address's `?q=`,
// the label its `?label=`, and they live here, not in what a live update writes again, so they are
// applied again after each.

let query = new URLSearchParams(location.search).get('q') ?? ''
let label = new URLSearchParams(location.search).get('label') ?? ''
const slashless = (path: string) => path.replace(/^\/+|\/+$/g, '')
let within = slashless(new URLSearchParams(location.search).get('in') ?? '')

// The entries picked in Entries ▾, null for all of them: the address's `?entries=gh,mini`
// (`?entries=` for none), and kept in this browser for the next visit, where an address that names
// entries wins over it. Names no entry has any more are let be: they pick nothing.
const ENTRIES_KEY = storageKey('wp-overview-entries')
function keptEntries(): string[] | null {
  if (viewParam('entries') != null) return viewList('entries')
  try {
    const kept = JSON.parse(localStorage.getItem(ENTRIES_KEY) ?? 'null') as unknown
    return Array.isArray(kept) ? kept.filter(x => typeof x === 'string') : null
  } catch {
    return null
  }
}
let picked = keptEntries()
/** Entries ▾'s checkboxes, a box an entry; none with one entry, when nothing is filtered by entry. */
const entryBoxes = () => [...document.querySelectorAll<HTMLInputElement>('.wp-entry-menu input[type=checkbox]')]
/** The entry a row is of: the first folder of its base (`/mini/rg/jobs`: `mini`). */
const entryOf = (el: HTMLElement) => (el.dataset.wpBase ?? '').split('/')[1] ?? ''

const ITEMS =
  '.wp-board-card, .wp-folded-documents .wp-index li, .wp-board-empty li, .wp-convos .wp-convo, .wp-documents > .wp-board-cards > li'

/** Narrow the overview to `query` (all of it with none); asked again after each live update. */
export function applySearch() {
  const input = document.querySelector<HTMLInputElement>('.wp-board-search')
  if (!input) return
  if (input.value !== query && document.activeElement !== input) input.value = query
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const hit = (text: string) => words.every(w => text.includes(w))
  const labelled = (item: Element) =>
    !label || [...item.querySelectorAll<HTMLElement>('[data-wp-label]')].some(c => c.dataset.wpLabel === label)
  // a row (or a column) is in a project at `within`'s path or under it; the base it was drawn with
  // says which, and data-wp-remote whether it is another machine's, whose path has its host first
  const host = /^([^/:]+):(.*)$/.exec(within)
  const at = host ? `/${host[1]}${slashless(host[2]!) ? `/${slashless(host[2]!)}` : ''}` : `/${within}`
  const inside = (el: HTMLElement) => {
    const base = el.dataset.wpBase
    return (
      !within || (base != null && 'wpRemote' in el.dataset === (host != null) && (base === at || base.startsWith(`${at}/`)))
    )
  }
  // Entries ▾: only the rows of the entries picked, with the menu there
  const boxes = entryBoxes()
  const byEntry = boxes.length > 0 && picked != null
  const ofPicked = (el: HTMLElement) => !byEntry || picked!.includes(entryOf(el))
  drawEntries(boxes)
  const narrowed = words.length > 0 || label !== '' || within !== '' || byEntry
  for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-wp-filter]'))
    b.setAttribute('aria-pressed', String(b.dataset.wpFilter === label))
  drawToken()
  // open through a live update, which writes its place away
  const menu = document.querySelector<HTMLElement>('.wp-label-menu:popover-open')
  if (menu) placeMenu(menu)
  document.documentElement.toggleAttribute('data-wp-searching', narrowed)
  for (const board of document.querySelectorAll<HTMLElement>('.wp-board')) {
    let columns = 0
    for (const col of board.querySelectorAll<HTMLElement>(':scope > .wp-board-column')) {
      const head = (col.querySelector('.wp-board-head, :scope > summary')?.textContent ?? '').toLowerCase()
      // a column whose title matches keeps all it holds, of what the label lets through
      const whole = words.length > 0 && hit(head)
      let shown = 0
      for (const item of col.querySelectorAll<HTMLElement>(ITEMS)) {
        const show = inside(item) && ofPicked(item) && labelled(item) && (!words.length || whole || hit(`${item.textContent ?? ''} ${head}`.toLowerCase()))
        item.hidden = !show
        if (show) shown++
      }
      // a fold with a match opens while searching, and closes again after, as it was
      const folds = [...col.querySelectorAll<HTMLDetailsElement>('details')]
      // the column of projects without pages is a fold itself
      if (col instanceof HTMLDetailsElement) folds.unshift(col)
      for (const d of folds) {
        const has = [...d.querySelectorAll<HTMLElement>(ITEMS)].some(i => !i.hidden)
        if (narrowed && has && !d.open) {
          d.open = true
          d.dataset.wpSearchOpened = ''
        } else if ((!narrowed || !has) && 'wpSearchOpened' in d.dataset) {
          d.open = false
          delete d.dataset.wpSearchOpened
        }
      }
      // a project's files column, its files not listed yet, stays while it is in
      const unlisted = col.dataset.wpBase != null && inside(col) && ofPicked(col) && label === '' && !words.length
      col.hidden = narrowed && shown === 0 && (label !== '' || byEntry || !whole) && !unlisted
      if (!col.hidden) columns++
    }
    board.dataset.wpMatches = String(columns)
  }
  const none = document.querySelector<HTMLElement>('.wp-board-nomatch')
  const current = document.querySelector<HTMLElement>(`.wp-board[data-board="${document.documentElement.dataset.wpBoard ?? 'state'}"]`)
  if (none) none.hidden = !narrowed || current?.dataset.wpMatches !== '0'
}

/**
 * What filters, as tokens in the search: the label, and the path (`in:`). Drawn by the browser
 * (data-wp-drawn), so a live update keeps them; the label coloured as its chip, its hue the one the
 * server gave Labels ▾.
 */
function drawToken() {
  const box = document.querySelector<HTMLElement>('.wp-board-tokens')
  if (!box) return
  const draw = (kind: 'label' | 'in', value: string, unfilter: string) => {
    let token = box.querySelector<HTMLElement>(`.wp-board-token[data-wp-token="${kind}"]`)
    if (!value) return token?.remove()
    if (!token) {
      token = document.createElement('span')
      token.className = 'wp-label wp-board-token'
      token.dataset.wpToken = kind
      token.setAttribute('data-wp-drawn', '')
      token.innerHTML = `<span class="wp-board-token-key">${kind}:</span><span></span><button type="button" data-wp-unfilter${kind === 'in' ? '="in"' : ''}>×</button>`
      box.append(token)
    }
    token.children[1]!.textContent = value
    token.querySelector('button')!.setAttribute('aria-label', unfilter)
    return token
  }
  const labelToken = draw('label', label, `Show all pages, not only those labelled ${label}`)
  if (labelToken) {
    const hue = labelButton(label)?.style.getPropertyValue('--wp-label-hue')
    if (hue) labelToken.style.setProperty('--wp-label-hue', hue)
    else labelToken.style.removeProperty('--wp-label-hue')
  }
  draw('in', within, `Show all projects, not only those in ${within}`)
}

/** Entries ▾ as `picked` says: its boxes, and the button what is picked (all, none, or their names). */
function drawEntries(boxes: HTMLInputElement[]) {
  for (const b of boxes) b.checked = picked == null || picked.includes(b.value)
  const said = document.querySelector('.wp-entry-said')
  if (!said) return
  const on = boxes.filter(b => b.checked).map(b => b.value)
  said.textContent = on.length === boxes.length ? 'all' : on.length === 0 ? 'none' : on.join(', ')
}

/**
 * Show the projects of the entries `names` (all of them with null), said in the address's
 * `?entries=`; picked by the reader (`keep`), kept for the next visit too.
 */
function setEntries(names: string[] | null, keep = true) {
  const all = entryBoxes().map(b => b.value)
  picked = names == null || all.every(n => names.includes(n)) ? null : all.filter(n => names.includes(n))
  setView({ entries: picked == null ? null : picked.length ? picked : '' })
  if (keep)
    try {
      if (picked == null) localStorage.removeItem(ENTRIES_KEY)
      else localStorage.setItem(ENTRIES_KEY, JSON.stringify(picked))
    } catch {
      /* storage unavailable */
    }
  applySearch()
}

/** Labels ▾'s menu under its button, their right edges lined up. */
function placeMenu(menu: HTMLElement) {
  const r = document.querySelector('.wp-label-menu-button')!.getBoundingClientRect()
  const gap = parseFloat(getComputedStyle(menu).getPropertyValue('--space-xs'))
  menu.style.top = `${r.bottom + gap}px`
  menu.style.left = `${r.right}px`
}

/** Labels ▾'s button for `l`, if the label is in use. */
const labelButton = (l: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button[data-wp-filter]')].find(b => b.dataset.wpFilter === l)

/** Show only the pages labelled `l` (all of them with ''), said in the address's `?label=`. */
function setLabel(l: string) {
  label = l
  setView({ label: l || null })
  applySearch()
}

/** Show only what is in the projects at `path` or under it (all with ''), said in the address's `?in=`. */
function setIn(path: string) {
  within = slashless(path)
  setView({ in: within || null })
  applySearch()
}

function setQuery(q: string) {
  query = q
  setView({ q: q || null })
  applySearch()
}

function trackSearch() {
  document.addEventListener('input', e => {
    const input = e.target as HTMLInputElement
    if (input.matches?.('.wp-board-search')) setQuery(input.value)
  })
  document.addEventListener('keydown', e => {
    const input = document.querySelector<HTMLInputElement>('.wp-board-search')
    if (!input) return
    const typing = (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]')
    // `/` anywhere but in a field: to the search
    if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      input.focus()
      input.select()
    } else if (e.key === 'Escape' && e.target === input) {
      input.value = ''
      setQuery('')
      input.blur()
    } else if ((e.key === 'Enter' || e.key === ' ') && e.target === input) {
      // `label:<name>` just typed, of a label in use: its token, the words around it kept
      const at = input.selectionStart ?? input.value.length
      const head = input.value.slice(0, at)
      const typedIn = /(^|\s)in:(\S+)$/.exec(head)
      const typed = typedIn ?? /(^|\s)label:(\S+)$/.exec(head)
      if (!typed || (!typedIn && !labelButton(typed[2]!))) return
      e.preventDefault()
      const from = typed.index + typed[1]!.length
      input.value = input.value.slice(0, from) + input.value.slice(at)
      input.setSelectionRange(from, from)
      query = input.value
      setView({ q: query || null })
      if (typedIn) setIn(typed[2]!)
      else setLabel(typed[2]!)
    } else if (e.key === 'Backspace' && e.target === input && input.value === '' && (label || within)) {
      // the last token drawn goes first
      const last = document.querySelector('.wp-board-tokens')?.lastElementChild as HTMLElement | null
      if (last?.dataset.wpToken === 'in') setIn('')
      else setLabel('')
    }
  })
  // a click in the search's frame (not on its token's ×): the cursor to the field
  document.addEventListener('click', e => {
    const box = (e.target as Element).closest?.('.wp-board-search-box')
    if (box && !(e.target as Element).closest('button, input')) box.querySelector<HTMLInputElement>('.wp-board-search')?.focus()
  })
  applySearch()
}

export function trackBoard() {
  // a label in Labels ▾: pressed, only its pages; pressed again, all of them. The token's ×: all.
  document.addEventListener('click', e => {
    const chip = (e.target as Element).closest?.<HTMLButtonElement>('button[data-wp-filter]')
    if (chip) setLabel(chip.dataset.wpFilter === label ? '' : chip.dataset.wpFilter!)
    const unfilter = (e.target as Element).closest?.<HTMLButtonElement>('button[data-wp-unfilter]')
    if (unfilter) unfilter.dataset.wpUnfilter === 'in' ? setIn('') : setLabel('')
  })
  // a label on a card: only the pages with it, instead of opening the card's page
  document.addEventListener('click', e => {
    const chip = (e.target as Element).closest?.<HTMLElement>('.wp-board-labels [data-wp-label]')
    if (!chip || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    setLabel(chip.dataset.wpLabel!)
  })
  // Entries ▾: a box ticked or not; All, None; an entry's "only", that entry alone
  document.addEventListener('change', e => {
    if ((e.target as Element).closest?.('.wp-entry-menu'))
      setEntries(entryBoxes().filter(b => b.checked).map(b => b.value))
  })
  document.addEventListener('click', e => {
    const which = (e.target as Element).closest?.<HTMLButtonElement>('button[data-wp-entries]')?.dataset.wpEntries
    if (which) setEntries(which === 'all' ? null : [])
    const only = (e.target as Element).closest?.<HTMLButtonElement>('button[data-wp-only]')
    if (only) {
      // not the row's checkbox as well
      e.preventDefault()
      setEntries([only.dataset.wpOnly!])
    }
  })
  // what the address names, or was kept from the last visit, into the address, which says how the page is viewed
  if (picked != null && entryBoxes().length) setEntries(picked, false)
  // Labels ▾'s menu opens under its button
  document.addEventListener(
    'beforetoggle',
    e => {
      const menu = e.target as HTMLElement
      if (menu.matches?.('.wp-label-menu') && (e as ToggleEvent).newState === 'open') placeMenu(menu)
    },
    true,
  )
  document.addEventListener('click', e => {
    const button = (e.target as Element).closest?.<HTMLButtonElement>('button[data-wp-board]')
    const view = button?.dataset.wpBoard
    if (!isView(view)) return
    setView({ columns: view === 'state' ? null : view })
    applyBoard(view)
    applySearch()
  })
  // a project's files fold without its files in it: the server lists them once it is opened
  document.addEventListener(
    'toggle',
    e => {
      const fold = e.target as HTMLDetailsElement
      if (fold.dataset?.wpFiles && fold.open) void loadFiles(fold)
    },
    true,
  )
  applyBoard(chosen())
  trackSearch()
}

async function loadFiles(fold: HTMLDetailsElement) {
  if (fold.dataset.wpLoaded) return
  fold.dataset.wpLoaded = 'loading'
  const count = fold.querySelector('summary .wp-meta')
  if (count) count.textContent = '…'
  try {
    const res = await fetch(`/api/wp/files?base=${encodeURIComponent(fold.dataset.wpFiles!)}`)
    const body = (await res.json()) as { count?: number; html?: string; error?: string }
    if (!res.ok) throw new Error(body.error ?? res.statusText)
    if (count) count.textContent = String(body.count)
    fold.insertAdjacentHTML('beforeend', body.count ? body.html! : '<p class="wp-meta">No markdown files.</p>')
    fold.dataset.wpLoaded = 'yes'
    applySearch()
  } catch (err) {
    delete fold.dataset.wpLoaded
    if (count) count.textContent = ''
    fold.insertAdjacentHTML('beforeend', `<p class="wp-meta">Couldn't list the files: ${String((err as Error).message)}</p>`)
  }
}
