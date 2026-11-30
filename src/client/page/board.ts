// The shared server's overview as columns (src/pages/board.ts): both layouts are on the page, a
// column per state and a column per project, and the reader's switch shows one. The choice is
// the page's address (`?columns=project`), so a link keeps it, and kept in this browser for the next
// visit to the bare address. It lives on <html>, outside what a live update writes again, so an
// update never switches back.
import { storageKey } from '../base.ts'

const KEY = storageKey('wb-board')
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
export function applyBoard(view: View = (document.documentElement.dataset.wbBoard as View) ?? chosen()) {
  if (!document.querySelector('.wb-board')) return
  document.documentElement.dataset.wbBoard = view
  for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-wb-board]'))
    b.setAttribute('aria-pressed', String(b.dataset.wbBoard === view))
}

export function trackBoard() {
  document.addEventListener('click', e => {
    const button = (e.target as Element).closest?.<HTMLButtonElement>('button[data-wb-board]')
    const view = button?.dataset.wbBoard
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
  })
  applyBoard(chosen())
}
