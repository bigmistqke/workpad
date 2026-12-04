// The shared server's overview as columns (src/pages/board.ts): both layouts are on the page, a
// column per state and a column per project, and the reader's switch shows one. The choice is
// the page's address (`?columns=project`), so a link keeps it, and kept in this browser for the next
// visit to the bare address. It lives on <html>, outside what a live update writes again, so an
// update never switches back.
import { storageKey } from '../base.ts'

const KEY = storageKey('wp-board')
const VIEWS = ['state', 'project'] as const
type View = (typeof VIEWS)[number]
const isView = (v: string | null | undefined): v is View => VIEWS.includes(v as View)

function chosen(): View {
  const asked = new URLSearchParams(location.search).get('columns')
  if (isView(asked)) return asked
  try {
    const kept = localStorage.getItem(KEY)
    if (isView(kept)) return kept
  } catch {
    /* private window */
  }
  return 'state'
}

/** Show `view`, and say which on the switch (written again by a live update, so asked each time). */
export function applyBoard(view: View = (document.documentElement.dataset.wpBoard as View) ?? chosen()) {
  if (!document.querySelector('.wp-board')) return
  document.documentElement.dataset.wpBoard = view
  for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-wp-board]'))
    b.setAttribute('aria-pressed', String(b.dataset.wpBoard === view))
}

// ---- search -----------------------------------------------------------------------------------
// A query narrows both layouts to what matches every word of it: a page by its title and its
// project, a file by its title and name, a project by its name (then all of it stays). Columns
// left empty go; folds with a match open while it lasts. The query is the address's `?q=`, and
// lives here, not in the input a live update writes again, so it is applied again after each.

let query = new URLSearchParams(location.search).get('q') ?? ''

const ITEMS =
  '.wp-board-card, .wp-folded-documents .wp-index li, .wp-board-empty li, .wp-convos .wp-convo, .wp-documents > .wp-board-cards > li'

/** Narrow the overview to `query` (all of it with none); asked again after each live update. */
export function applySearch() {
  const input = document.querySelector<HTMLInputElement>('.wp-board-search')
  if (!input) return
  if (input.value !== query && document.activeElement !== input) input.value = query
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const hit = (text: string) => words.every(w => text.includes(w))
  document.documentElement.toggleAttribute('data-wp-searching', words.length > 0)
  for (const board of document.querySelectorAll<HTMLElement>('.wp-board')) {
    let columns = 0
    for (const col of board.querySelectorAll<HTMLElement>(':scope > .wp-board-column')) {
      const head = (col.querySelector('.wp-board-head, :scope > summary')?.textContent ?? '').toLowerCase()
      const whole = words.length > 0 && hit(head)
      let shown = 0
      for (const item of col.querySelectorAll<HTMLElement>(ITEMS)) {
        const show = !words.length || whole || hit(`${item.textContent ?? ''} ${head}`.toLowerCase())
        item.hidden = !show
        if (show) shown++
      }
      // a fold with a match opens while searching, and closes again after, as it was
      const folds = [...col.querySelectorAll<HTMLDetailsElement>('details')]
      // the column of projects without pages is a fold itself
      if (col instanceof HTMLDetailsElement) folds.unshift(col)
      for (const d of folds) {
        const has = [...d.querySelectorAll<HTMLElement>(ITEMS)].some(i => !i.hidden)
        if (words.length && has && !d.open) {
          d.open = true
          d.dataset.wpSearchOpened = ''
        } else if ((!words.length || !has) && 'wpSearchOpened' in d.dataset) {
          d.open = false
          delete d.dataset.wpSearchOpened
        }
      }
      col.hidden = words.length > 0 && !whole && shown === 0
      if (!col.hidden) columns++
    }
    board.dataset.wpMatches = String(columns)
  }
  const none = document.querySelector<HTMLElement>('.wp-board-nomatch')
  const current = document.querySelector<HTMLElement>(`.wp-board[data-board="${document.documentElement.dataset.wpBoard ?? 'state'}"]`)
  if (none) none.hidden = !words.length || current?.dataset.wpMatches !== '0'
}

function setQuery(q: string) {
  query = q
  const url = new URL(location.href)
  if (q) url.searchParams.set('q', q)
  else url.searchParams.delete('q')
  history.replaceState(history.state, '', url)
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
    }
  })
  applySearch()
}

export function trackBoard() {
  document.addEventListener('click', e => {
    const button = (e.target as Element).closest?.<HTMLButtonElement>('button[data-wp-board]')
    const view = button?.dataset.wpBoard
    if (!isView(view)) return
    try {
      localStorage.setItem(KEY, view)
    } catch {
      /* private window */
    }
    const url = new URL(location.href)
    if (view === 'state') url.searchParams.delete('columns')
    else url.searchParams.set('columns', view)
    history.replaceState(history.state, '', url)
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
    const res = await fetch(`/api/files?base=${encodeURIComponent(fold.dataset.wpFiles!)}`)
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
