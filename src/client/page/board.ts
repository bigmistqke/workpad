/**
 * The root's server's overview in the browser.
 *
 * The root's server's overview as columns (src/pages/board.ts): every layout is on the page, a
 * column per state, a column per project and a column per label, and the reader's choice (a select) shows one.
 * The choice is the page's address (`?columns=project`, `?columns=label`), so a link keeps it; the
 * bare address shows the columns by state. It lives on <html>, outside what a live update writes
 * again, so an update never switches back.
 */
import { setView, viewList, viewParam } from '../url.ts'
import { storageKey } from '../base.ts'
import { trackRemove } from './remove.ts'
import { NO_LABEL, NO_LABEL_SAID } from '../../pages/board.ts'
const VIEWS = ['state', 'project', 'label'] as const
type View = (typeof VIEWS)[number]
const isView = (v: string | null | undefined): v is View => VIEWS.includes(v as View)

function chosen(): View {
  const asked = new URLSearchParams(location.search).get('columns')
  return isView(asked) ? asked : 'state'
}

/** Show `view`, and say which in the select (written again by a live update, so asked each time). */
export function applyBoard(view: View = (document.documentElement.dataset.wpBoard as View) ?? chosen()) {
  if (!document.querySelector('.wp-board')) return
  document.documentElement.dataset.wpBoard = view
  const select = document.querySelector<HTMLSelectElement>('select.wp-board-view')
  // a layout it doesn't offer (`?columns=project` on one project): left as it is, not blank
  if (select && select.value !== view && [...select.options].some(o => o.value === view)) select.value = view
  // what it groups by, said on its pill (the select itself is laid over the pill, unseen)
  const said = document.querySelector('.wp-board-view-said')
  if (said && select) said.textContent = select.selectedOptions[0]?.textContent ?? ''
  for (const fold of document.querySelectorAll<HTMLDetailsElement>('details.wp-board-tasks')) expanded(fold)
}

/**
 * A card's task lists said together (render.ts taskLines) are a fold, its summary their line: the
 * line says whether it is unfolded (aria-expanded), as the corner card it mirrors does. Said again
 * on each toggle, and after a live update, which writes the line anew and keeps the fold open.
 */
function expanded(fold: HTMLDetailsElement) {
  fold.querySelector(':scope > summary')?.setAttribute('aria-expanded', String(fold.open))
}

// ---- search and the filters --------------------------------------------------------------------
// A query narrows every layout to what matches every word of it: a page by its title, labels and
// project, a file by its title and name, a project by its name (then all of it stays).
// `in:<path>` (typed in the search, then a space or Enter; the address's `?in=`) narrows to the
// projects at that path or under it, by whole folders (`rg/jobs` has `/rg/jobs/x`, not `/rg/jobsx`),
// as the server sends a reader there from a path that holds projects (src/hub.ts); any path is taken.
// It shows as a token, its × (or Backspace in the empty field) taking it off. Another machine's path
// has its entry and a colon before it, as ssh and `-C` write a host's (`in:mini:rg/jobs`), so a local
// `mini/rg/jobs` is never taken for it. Labels ▾ and Servers ▾ narrow together: a page shows when
// both its server and one of its labels are picked. Emptied columns go; folds with a match open while
// it lasts. The query is the address's `?q=`; these live here, not in what a live update writes, so
// they are applied again after each.

let query = new URLSearchParams(location.search).get('q') ?? ''
const slashless = (path: string) => path.replace(/^\/+|\/+$/g, '')
let within = slashless(new URLSearchParams(location.search).get('in') ?? '')

// What Labels ▾ and Servers ▾ pick (render.ts filterMenu), null for all of it: the address's
// `?labels=design,bug`, `?servers=root,mini` (`?labels=` for none), and kept in this browser for the
// next visit, where an address that names some wins over it. Names no longer in use are let be:
// they pick nothing. A page shows when it has any of the labels picked; one without a label is the
// row No label (NO_LABEL in the address), picked or not like any other.
type Filter = 'labels' | 'servers'
const KEPT: Record<Filter, string> = { labels: storageKey('wp-overview-labels'), servers: storageKey('wp-overview-servers') }
function kept(filter: Filter): string[] | null {
  if (viewParam(filter) != null) return viewList(filter)
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT[filter]) ?? 'null') as unknown
    return Array.isArray(kept) ? kept.filter(x => typeof x === 'string') : null
  } catch {
    return null
  }
}
const picked: Record<Filter, string[] | null> = { labels: kept('labels'), servers: kept('servers') }
/** A filter's checkboxes, a box a value; none without its menu (no labels in use, one server), when nothing is filtered by it. */
const boxesOf = (filter: Filter) => [
  ...document.querySelectorAll<HTMLInputElement>(`.wp-filter-menu[data-wp-filter="${filter}"] input[type=checkbox]`),
]
/** The server a row is of: a remote's name (the first part of its path), else the root. */
const serverOf = (el: HTMLElement) => ('wpRemote' in el.dataset ? (el.dataset.wpBase ?? '').split('/')[1] : null) ?? 'root'

const ITEMS =
  '.wp-board-card, .wp-folded-documents .wp-index li, .wp-board-empty li, .wp-convos .wp-convo, .wp-documents > .wp-board-cards > li'

/** Narrow the overview to `query` (all of it with none); asked again after each live update. */
export function applySearch() {
  const input = document.querySelector<HTMLInputElement>('.wp-board-search')
  if (!input) return
  if (input.value !== query && document.activeElement !== input) input.value = query
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const hit = (text: string) => words.every(w => text.includes(w))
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
  // Servers ▾: only the rows of the servers picked; Labels ▾: only the pages with a label picked
  const serverBoxes = boxesOf('servers')
  const labelBoxes = boxesOf('labels')
  const byServer = serverBoxes.length > 0 && picked.servers != null
  const byLabel = labelBoxes.length > 0 && picked.labels != null
  const ofPicked = (el: HTMLElement) => !byServer || picked.servers!.includes(serverOf(el))
  // a page without a label has NO_LABEL as its only one
  const labelled = (item: Element) => {
    if (!byLabel) return true
    const has = [...item.querySelectorAll<HTMLElement>('[data-wp-label]')].map(c => c.dataset.wpLabel!)
    return (has.length ? has : [NO_LABEL]).some(l => picked.labels!.includes(l))
  }
  drawFilter('servers', serverBoxes)
  drawFilter('labels', labelBoxes)
  const narrowed = words.length > 0 || byLabel || within !== '' || byServer
  drawToken()
  document.documentElement.toggleAttribute('data-wp-searching', narrowed)
  for (const board of document.querySelectorAll<HTMLElement>('.wp-board')) {
    let columns = 0
    for (const col of board.querySelectorAll<HTMLElement>(':scope > .wp-board-column')) {
      const head = (col.querySelector('.wp-board-head, :scope > summary')?.textContent ?? '').toLowerCase()
      // a column whose title matches keeps all it holds, of what the filters let through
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
      const unlisted = col.dataset.wpBase != null && inside(col) && ofPicked(col) && !byLabel && !words.length
      col.hidden = narrowed && shown === 0 && (byLabel || byServer || !whole) && !unlisted
      col.toggleAttribute('data-wp-none', narrowed && shown === 0)
      if (!col.hidden) columns++
    }
    board.dataset.wpMatches = String(columns)
    // nothing matches: the board keeps its shape, each column empty, saying none (base.css); not
    // the fold of projects without pads, which is no column of the board's own
    if (narrowed && columns === 0)
      for (const col of board.querySelectorAll<HTMLElement>(':scope > .wp-board-column:not(details)')) col.hidden = false
  }
}

/** The path that narrows (`in:`), as a token in the search. Drawn by the browser (data-wp-drawn), so a live update keeps it. */
function drawToken() {
  const box = document.querySelector<HTMLElement>('.wp-board-tokens')
  if (!box) return
  let token = box.querySelector<HTMLElement>('.wp-board-token[data-wp-token="in"]')
  if (!within) return token?.remove()
  if (!token) {
    token = document.createElement('span')
    token.className = 'wp-label wp-board-token'
    token.dataset.wpToken = 'in'
    token.setAttribute('data-wp-drawn', '')
    token.innerHTML = `<span class="wp-board-token-key">in:</span><span></span><button type="button" data-wp-unfilter="in">×</button>`
    box.append(token)
  }
  token.children[1]!.textContent = within
  token.querySelector('button')!.setAttribute('aria-label', `Show all projects, not only those in ${within}`)
}

/** A filter's menu as `picked` says: its boxes, and the button what is picked (all, none, up to two names, or how many). */
function drawFilter(filter: Filter, boxes: HTMLInputElement[]) {
  const names = picked[filter]
  for (const b of boxes) b.checked = names == null || names.includes(b.value)
  const said = document.querySelector(`.wp-filter-button[data-wp-filter="${filter}"] .wp-filter-said`)
  if (!said) return
  const on = boxes.filter(b => b.checked).map(b => (b.value === NO_LABEL ? NO_LABEL_SAID.toLowerCase() : b.value))
  /* up to two named; more counted, so the button keeps its size (its title still names them all) */
  said.textContent =
    on.length === boxes.length ? 'all' : on.length === 0 ? 'none' : on.length > 2 ? `${on.length} ${filter}` : on.join(', ')
  said.closest('button')!.title = on.length > 2 && on.length < boxes.length ? on.join(', ') : ''
}

/**
 * Show what has the values `names` picked in `filter` (all of it with null), said in the address
 * (`?labels=`, `?servers=`); picked by the reader (`keep`), kept for the next visit too.
 */
function setPicked(filter: Filter, names: string[] | null, keep = true) {
  const all = boxesOf(filter).map(b => b.value)
  const now = names == null || all.every(n => names.includes(n)) ? null : all.filter(n => names.includes(n))
  picked[filter] = now
  setView({ [filter]: now == null ? null : now.length ? now : '' })
  if (keep)
    try {
      if (now == null) localStorage.removeItem(KEPT[filter])
      else localStorage.setItem(KEPT[filter], JSON.stringify(now))
    } catch {
      /* storage unavailable */
    }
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
      // `in:<path>` just typed: its token, the words around it kept
      const at = input.selectionStart ?? input.value.length
      const typed = /(^|\s)in:(\S+)$/.exec(input.value.slice(0, at))
      if (!typed) return
      e.preventDefault()
      const from = typed.index + typed[1]!.length
      input.value = input.value.slice(0, from) + input.value.slice(at)
      input.setSelectionRange(from, from)
      query = input.value
      setView({ q: query || null })
      setIn(typed[2]!)
    } else if (e.key === 'Backspace' && e.target === input && input.value === '' && within) {
      setIn('')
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
  // a fold of a card's task lists, unfolded or folded: its line says so (a toggle doesn't bubble)
  document.addEventListener(
    'toggle',
    e => {
      if (e.target instanceof HTMLDetailsElement && e.target.matches('.wp-board-tasks')) expanded(e.target)
    },
    true,
  )
  // the path's token's ×: all projects
  document.addEventListener('click', e => {
    if ((e.target as Element).closest?.('button[data-wp-unfilter]')) setIn('')
  })
  // a label on a card: only the pages with it (as its "only" in Labels ▾), instead of opening the card's page
  document.addEventListener('click', e => {
    const chip = (e.target as Element).closest?.<HTMLElement>('.wp-board-labels [data-wp-label]')
    if (!chip || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    setPicked('labels', [chip.dataset.wpLabel!])
  })
  // Labels ▾ and Servers ▾: a box ticked or not; All, None; a value's "only", that value alone
  const filterOf = (e: Event) => (e.target as Element).closest?.<HTMLElement>('.wp-filter-menu')?.dataset.wpFilter as Filter | undefined
  document.addEventListener('change', e => {
    const filter = filterOf(e)
    if (filter)
      setPicked(
        filter,
        boxesOf(filter)
          .filter(b => b.checked)
          .map(b => b.value),
      )
  })
  document.addEventListener('click', e => {
    const filter = filterOf(e)
    if (!filter) return
    const which = (e.target as Element).closest<HTMLButtonElement>('button[data-wp-pick]')?.dataset.wpPick
    if (which) setPicked(filter, which === 'all' ? null : [])
    const only = (e.target as Element).closest<HTMLButtonElement>('button[data-wp-only]')
    if (only) {
      // not the row's checkbox as well
      e.preventDefault()
      setPicked(filter, [only.dataset.wpOnly!])
    }
  })
  // what the address names, or was kept from the last visit, into the address, which says how the page is viewed
  for (const filter of ['labels', 'servers'] as const)
    if (picked[filter] != null && boxesOf(filter).length) setPicked(filter, picked[filter], false)
  document.addEventListener('change', e => {
    const view = (e.target as Element).matches?.('select.wp-board-view') ? (e.target as HTMLSelectElement).value : null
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
  // a card's ⋯: archive or delete its page
  trackRemove()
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
