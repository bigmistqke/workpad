/**
 * Fills the browser window with a window and puts it back again.
 *
 * A window (src/pages/window.ts: the iframe block, `:::window`, any block that draws one) filling the
 * browser window, and back: its header's button, or Esc. Which one is kept across the page's
 * updates by its place among the page's windows.
 *
 * An open form's window (plugins/form) and a chat's (plugins/chat) fold to their bar, the summary of
 * a <details> (.wp-fold): the browser folds what it holds and opens it for Find-in-page and a link's
 * #fragment. The chevron, the bar's empty part or its title folds and unfolds it, and Esc in a
 * chat folds it; a parked form
 * (data-wp-parked) starts folded. The bar's other controls keep their meaning, as does a bar with a
 * fold already: a docked chat's (plugins/dock), a chat opened under a finished question (waiting.ts
 * folds it back). A decided question (data-wp-decided) folds to its card (waiting.ts) instead, but
 * which one the reader unfolded is kept here (`decidedOpen`).
 * Folding only hides: a folded open form still waits, a folded chat still counts its unread messages.
 * What is folded is the reader's, kept in the address (`?fold=`) by window (`form:<name>`,
 * `chat:<name>`, `decided:<name>`); a fold the browser opened itself counts as the reader's unfold.
 * Going to a window (☰, the pills, a link) unfolds it and what holds it (`unfoldTo`).
 */
import type { Api } from '../../define.ts'
import { setAttr } from '../dom'
import { setView, viewList } from '../url'

// those that can fill it: the windows with the button (a chat's or a form's has none)
const windows = () =>
  [...document.querySelectorAll<HTMLElement>('.wp-body [data-wp-maximize]')].map(b =>
    b.closest<HTMLElement>('.wp-window')!,
  )
let maximized: number | null = null

function apply() {
  const all = windows()
  // docked, a window is restored (the dock is no place to fill the view from, as for a chat)
  if (maximized != null && all[maximized]?.hasAttribute('data-wp-docked')) maximized = null
  if (maximized != null && !all[maximized]) maximized = null
  all.forEach((win, i) => {
    const on = i === maximized
    win.toggleAttribute('data-wp-maximized', on)
    const button = win.querySelector<HTMLButtonElement>(':scope > .wp-window-bar [data-wp-maximize]')
    if (button) {
      const title = on ? 'Back into the pad (Esc)' : 'Fill the window'
      setAttr(button, 'title', title)
      setAttr(button, 'aria-label', title)
      setAttr(button, 'aria-pressed', String(on))
    }
  })
  document.documentElement.toggleAttribute('data-wp-window-maximized', maximized != null)
}

// the windows the reader folded (true) or unfolded (false) against how they start, and the decided
// questions they unfolded (the decision they unfolded: its id): in the page's address, a list
// (`?fold=chat:notes,-form:pick,decided:size@<id>`, ../url.ts): a window folded by its key, one
// unfolded by its key after a `-`, a decided question unfolded by its key, `@` and the decision's id
// (an event's id has no `@`)
let folds: Record<string, boolean | string> = {}
let loaded = false
function loadFolds() {
  loaded = true
  folds = {}
  for (const entry of viewList('fold')) {
    const at = entry.lastIndexOf('@')
    if (entry.startsWith('decided:') && at > 0) folds[entry.slice(0, at)] = entry.slice(at + 1)
    else if (entry.startsWith('-')) folds[entry.slice(1)] = false
    else folds[entry] = true
  }
}
function storeFolds() {
  setView({
    fold: Object.entries(folds).map(([key, v]) => (typeof v === 'string' ? `${key}@${v}` : v ? key : `-${key}`)),
  })
}

// (a bare chat, ChatProps.chrome, has no bar to fold it by)
const FOLDABLE = 'form.wp-form.wp-window, .wp-chat-window:not([data-wp-chrome=bare])'
/**
 * A window that folds: an open form's or a chat's on the page (in its reading area, .wp-body: its
 * content and what is no longer on it, after it), one in a chat's messages too (a question asked in
 * the chat folds as one on the page does).
 */
const foldable = (el: Element | null): el is HTMLElement => !!el?.matches(FOLDABLE) && !!el.closest('.wp-body')
const foldables = () => [...document.querySelectorAll<HTMLElement>(`.wp-body :is(${FOLDABLE})`)].filter(foldable)

/** Its key in what is kept: `form:<name>` or `chat:<name>`. */
const keyOf = (win: HTMLElement) =>
  win.matches('form') ? `form:${win.getAttribute('name') ?? ''}` : `chat:${win.dataset.chat ?? ''}`
/**
 * How it starts: a parked form folded, and a chat in a place that says its chats start folded
 * (`data-wp-start-folded`: a task list's docked window, plugins/task); every other unfolded.
 */
const startsFolded = (win: HTMLElement) => win.hasAttribute('data-wp-parked') || !!win.closest('[data-wp-start-folded]')
const isFolded = (win: HTMLElement) => {
  if (!loaded) loadFolds()
  return !!(folds[keyOf(win)] ?? startsFolded(win))
}

function setFolded(win: HTMLElement, on: boolean) {
  if (!loaded) loadFolds()
  const key = keyOf(win)
  if (on === startsFolded(win)) delete folds[key]
  else folds[key] = on
  storeFolds()
}

/**
 * Whether the reader unfolded the decided question `form` for its decision `by` (the decision's id,
 * page/waiting.ts): a newer decision folds it again. Kept as the other folds are, also where
 * windows don't fold: a decided question's card is the only way to its answer.
 */
export function decidedOpen(form: HTMLFormElement, by: string): boolean {
  if (!loaded) loadFolds()
  return folds[`decided:${form.getAttribute('name') ?? ''}`] === by
}

/** The reader unfolded the decided question `form` for its decision `by`, or folded it (null). */
export function setDecidedOpen(form: HTMLFormElement, by: string | null) {
  if (!loaded) loadFolds()
  const key = `decided:${form.getAttribute('name') ?? ''}`
  if (by == null) delete folds[key]
  else folds[key] = by
  storeFolds()
}

/** A window's fold: the details whose summary is its bar (a chat's window is that details itself). */
const foldOf = (win: Element) =>
  win.matches('details') ? (win as HTMLDetailsElement) : win.querySelector<HTMLDetailsElement>(':scope > details.wp-fold')
/** The window a fold folds. */
const windowOf = (fold: Element) => (fold.matches('.wp-window') ? fold : fold.parentElement)

/**
 * Whether the reader folds `win` here: a window that folds, whose bar means no other thing (a docked chat's, a decided question's, a chat opened under a finished one).
 */
const foldsHere = (win: Element | null): win is HTMLElement =>
  foldable(win) &&
  !win.hasAttribute('data-wp-docked') &&
  !win.hasAttribute('data-wp-decided') &&
  !win.closest('form[data-wp-folded]')

/** Each window's fold as kept: drawn again (page/waiting.ts, once a question was decided or opened). */
export function applyFolds() {
  for (const win of foldables()) {
    const fold = foldOf(win)
    if (!fold) continue
    // a decided question folds to its card instead (waiting.ts): shown, it is unfolded; a chat a
    // finished question opened under it shows whole, and so does a docked one (plugins/dock), its fold
    // kept for when it is back
    const folded =
      !win.hasAttribute('data-wp-decided') &&
      !win.hasAttribute('data-wp-docked') &&
      !win.closest('form[data-wp-folded]') &&
      isFolded(win)
    // only a change is written: the page's updates count what changed (no-churn)
    if (fold.open === folded) fold.open = !folded
    const chevron = fold.querySelector<HTMLElement>(':scope > .wp-window-bar > [data-wp-unfold]')
    if (chevron) setAttr(chevron, 'title', folded ? 'Unfold' : 'Fold')
  }
}

/**
 * Unfold `el` and every folded window around it: going to it (☰, a pill, a link). A docked chat
 * keeps its fold for when it is back.
 */
export function unfoldTo(el: Element | null, within?: Element) {
  let changed = false
  for (let win = el?.closest(FOLDABLE) ?? null; win; win = win.parentElement?.closest(FOLDABLE) ?? null) {
    // up to the docked window around it, not beyond: what hides its place outside doesn't hide it
    if (within && !within.contains(win)) break
    // a decided question unfolds its own way (waiting.ts, on the same wp-reveal)
    if (!foldable(win) || win.hasAttribute('data-wp-docked') || win.hasAttribute('data-wp-decided') || !isFolded(win))
      continue
    setFolded(win, false)
    changed = true
  }
  if (changed) applyFolds()
}

export function trackWindows(api: Api) {
  if (!loaded) loadFolds()
  // a window's chevron, or a click on its bar (not on a link or another of its controls), folds and
  // unfolds it; a bar that means something else already keeps that. The browser's own toggle of the
  // details is taken from it: the fold is the reader's, kept here. A key that presses the bar (Enter, Space) clicks it. Before the page's other clicks: a
  // docked chat's bar does not fold it
  document.addEventListener(
    'click',
    e => {
      const target = e.target as Element
      const bar = target.closest?.('details.wp-fold > summary')
      if (!bar) return
      if (!target.closest('[data-wp-unfold]') && target.closest('a, button, input, select, textarea, label, [contenteditable]'))
        return
      e.preventDefault()
      const win = windowOf(bar.parentElement!)
      if (!foldsHere(win)) return
      const unfolding = isFolded(win)
      setFolded(win, !unfolding)
      applyFolds()
      // a chat the reader unfolds: the caret in its box, to type at once (not one that unfolds by
      // itself, for a search or a link: that is the `toggle` and `wp-reveal` below)
      if (unfolding && win.matches('.wp-chat-window'))
        win.querySelector<HTMLElement>('.wp-chat-input textarea')?.focus({ preventScroll: true })
    },
    { capture: true },
  )
  // a fold the browser opened (Find-in-page, a #fragment into it) or the page did (scroll.ts, going
  // to what it holds): the reader's unfold, kept
  document.addEventListener(
    'toggle',
    e => {
      const fold = e.target as Element
      if (!fold.matches?.('details.wp-fold')) return
      const win = windowOf(fold)
      if (!foldable(win)) return
      const open = (fold as HTMLDetailsElement).open
      if (foldsHere(win) && open === isFolded(win)) setFolded(win, !open)
      applyFolds()
    },
    { capture: true },
  )
  // a finished question's chevron is a span acting as a button (waiting.ts): Enter and Space press it
  document.addEventListener('keydown', e => {
    const chevron = (e.target as Element).closest?.<HTMLElement>('[data-wp-unfold]')
    if (!chevron || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    chevron.click()
  })
  // going to the window or to what is in it (#form:…, #chat:…, a message, a pill's jump): what folds
  // it unfolds
  document.addEventListener('wp-reveal', e => unfoldTo(e.target as Element))
  // the same inside a docked window (scroll.ts reveal keeps the first from reaching beyond it)
  document.addEventListener('wp-reveal-in', e => {
    const target = e.target as Element
    // a link to a chat names the block around its window (scroll.ts): the window is inside it
    unfoldTo(target.querySelector('.wp-chat-window') ?? target, (e as CustomEvent<{ within: Element }>).detail.within)
  })
  // a chat drawn (plugins/chat): its fold
  document.addEventListener('wp-chat-window', () => applyFolds())
  // a window that starts afresh (a task list's chat as its window docks, plugins/task): the reader's
  // fold of it (`detail`, its key: `chat:<name>`) is forgotten, so it is as it starts
  document.addEventListener('wp-fold-reset', e => {
    const key = (e as CustomEvent<string>).detail
    if (!loaded) loadFolds()
    if (!(key in folds)) return
    delete folds[key]
    storeFolds()
    applyFolds()
  })
  // a window docked or back (`data-wp-docked`, set by whatever docks windows: plugins/dock): it shows
  // whole while docked, its fold kept for when it is back
  new MutationObserver(applyFolds).observe(document.body, {
    attributes: true,
    attributeFilter: ['data-wp-docked'],
    subtree: true,
  })
  document.addEventListener('click', e => {
    const win = (e.target as Element).closest?.('[data-wp-maximize]')?.closest<HTMLElement>('.wp-window')
    if (!win) return
    const i = windows().indexOf(win)
    maximized = maximized === i ? null : i
    apply()
  })
  // a window docked is restored
  new MutationObserver(apply).observe(document.body, {
    attributes: true,
    attributeFilter: ['data-wp-docked'],
    subtree: true,
  })
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && maximized != null) {
      // taken: a chat in it stays as it is (below)
      e.preventDefault()
      maximized = null
      apply()
    }
  })
  // Esc in a chat (its box, its bar, its messages) folds it to its bar, as it closes a popover
  // elsewhere; the focus to its bar, where Enter unfolds it again. Last, on the window: what takes
  // Esc on the page (☰, a popover, a window filling the view, a thread's popover, the lightbox) says
  // so (preventDefault) and keeps it. A docked chat stays docked and whole, its bar the dock's
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
    // a popover open (a docked window is one, which Esc leaves be) or a dialog: theirs
    if (document.querySelector(':popover-open:not([data-wp-docked]), dialog[open]')) return
    const win = (e.target as Element).closest?.('.wp-chat-window') ?? null
    if (!foldsHere(win) || isFolded(win)) return
    e.preventDefault()
    setFolded(win, true)
    applyFolds()
    foldOf(win)?.querySelector<HTMLElement>(':scope > summary')?.focus({ preventScroll: true })
  })
  api.onRendered(apply)
  api.onRendered(applyFolds)
  api.forms.on(applyFolds)
  applyFolds()
}
