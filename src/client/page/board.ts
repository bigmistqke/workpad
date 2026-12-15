// The shared server's overview as columns (src/pages/board.ts): every layout is on the page, a
// column per state, a column per project and a column per label, and the reader's switch shows one.
// The choice is the page's address (`?columns=project`, `?columns=label`), so a link keeps it; the
// bare address shows the columns by state. It lives on <html>, outside what a live update writes
// again, so an update never switches back.
import { setView } from '../url.ts'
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
// it off.
// Columns left empty go; folds with a match open while it lasts. The query is the address's `?q=`,
// the label its `?label=`, and they live here, not in what a live update writes again, so they are
// applied again after each.

let query = new URLSearchParams(location.search).get('q') ?? ''
let label = new URLSearchParams(location.search).get('label') ?? ''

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
  const narrowed = words.length > 0 || label !== ''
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
        const show = labelled(item) && (!words.length || whole || hit(`${item.textContent ?? ''} ${head}`.toLowerCase()))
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
      col.hidden = narrowed && shown === 0 && (label !== '' || !whole)
      if (!col.hidden) columns++
    }
    board.dataset.wpMatches = String(columns)
  }
  const none = document.querySelector<HTMLElement>('.wp-board-nomatch')
  const current = document.querySelector<HTMLElement>(`.wp-board[data-board="${document.documentElement.dataset.wpBoard ?? 'state'}"]`)
  if (none) none.hidden = !narrowed || current?.dataset.wpMatches !== '0'
}

/**
 * The label that filters as a token in the search, or none: drawn by the browser (data-wp-drawn),
 * so a live update keeps it; coloured as the label's chip, its hue the one the server gave Labels ▾.
 */
function drawToken() {
  const box = document.querySelector<HTMLElement>('.wp-board-tokens')
  if (!box) return
  let token = box.querySelector<HTMLElement>('.wp-board-token')
  if (!label) return token?.remove()
  if (!token) {
    token = document.createElement('span')
    token.className = 'wp-label wp-board-token'
    token.setAttribute('data-wp-drawn', '')
    token.innerHTML = '<span class="wp-board-token-key">label:</span><span></span><button type="button" data-wp-unfilter>×</button>'
    box.append(token)
  }
  token.children[1]!.textContent = label
  token.querySelector('button')!.setAttribute('aria-label', `Show all pages, not only those labelled ${label}`)
  const hue = labelButton(label)?.style.getPropertyValue('--wp-label-hue')
  if (hue) token.style.setProperty('--wp-label-hue', hue)
  else token.style.removeProperty('--wp-label-hue')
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
      const typed = /(^|\s)label:(\S+)$/.exec(input.value.slice(0, at))
      if (!typed || !labelButton(typed[2]!)) return
      e.preventDefault()
      const from = typed.index + typed[1]!.length
      input.value = input.value.slice(0, from) + input.value.slice(at)
      input.setSelectionRange(from, from)
      query = input.value
      setView({ q: query || null })
      setLabel(typed[2]!)
    } else if (e.key === 'Backspace' && e.target === input && input.value === '' && label) {
      setLabel('')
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
    if ((e.target as Element).closest?.('button[data-wp-unfilter]')) setLabel('')
  })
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
