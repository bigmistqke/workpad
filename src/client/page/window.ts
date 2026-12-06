// A window (src/pages/window.ts: the iframe block, `:::window`, any block that draws one) filling the
// browser window, and back: its header's button, or Esc. Which one is kept across the page's
// updates, which can write the block anew: by its place among the page's windows.
//
// An open form's window (plugins/form) and a chat's (plugins/chat) fold to their bar: the chevron in front of the title,
// or a click on the bar's empty part or its title, folds it (data-wp-collapsed) and
// unfolds it. A parked form (marked data-wp-parked by the core) starts folded. The bar's other
// controls keep their own meaning, and so does a bar that has one already: a docked chat's (dock.ts
// brings it back) and a chat opened under a finished question (waiting.ts folds it back). A decided
// question (marked data-wp-decided) folds its own way, to its card (waiting.ts), and is not folded
// here; which decided question the reader unfolded is kept here too, with the others (`decidedOpen`).
// Folding only hides: a folded open form still waits for its answer, and a folded chat still counts
// its unread messages in its bar. Which are folded is the reader's, kept in this browser per page and
// window (`form:<name>`, `chat:<name>`, `decided:<name>`), across reloads and the page's updates.
// What a fold hides (a form's question, a chat's messages: `partsOf`) is hidden until found
// (`hidden="until-found"`, base.css), so the browser's Find-in-page and a link's #fragment reach it;
// the browser then says so (`beforematch`) and the window unfolds. Going to a window (☰, the bar's
// pills, a link: scroll.ts) unfolds it and what holds it (`unfoldTo`): by `beforematch` too when the
// target is in what is hidden, by `wp-reveal` when it is the window itself or what a fold leaves
// showing (its bar, a form's chats). Nothing folds on a page without its chrome or on one part shown
// alone.
import type { Api } from '../../define.ts'
import { partOfPath } from '../../parts.ts'
import { bare } from '../base'
import { setAttr, setUntilFound } from '../dom'

// those that can fill it: the windows with the button (a chat's or a form's has none)
const windows = () =>
  [...document.querySelectorAll<HTMLElement>('#wp-main [data-wp-maximize]')].map(b =>
    b.closest<HTMLElement>('.wp-window')!,
  )
let maximized: number | null = null

function apply() {
  const all = windows()
  if (maximized != null && !all[maximized]) maximized = null
  all.forEach((win, i) => {
    const on = i === maximized
    win.toggleAttribute('data-wp-maximized', on)
    const button = win.querySelector<HTMLButtonElement>(':scope > .wp-window-bar [data-wp-maximize]')
    if (button) {
      const title = on ? 'Back into the page (Esc)' : 'Fill the window'
      setAttr(button, 'title', title)
      setAttr(button, 'aria-label', title)
      setAttr(button, 'aria-pressed', String(on))
    }
  })
  document.documentElement.toggleAttribute('data-wp-window-maximized', maximized != null)
}

// the windows the reader folded (true) or unfolded (false) against how they start, and the decided
// questions they unfolded (the decision they unfolded: its id): per page, in this browser
const foldKey = () => `wp-fold:${location.pathname}`
let folds: Record<string, boolean | string> = {}
let loaded = false
function loadFolds() {
  loaded = true
  try {
    const v = JSON.parse(localStorage.getItem(foldKey()) ?? '{}')
    folds = v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  } catch {
    folds = {}
  }
}
function storeFolds() {
  try {
    if (Object.keys(folds).length) localStorage.setItem(foldKey(), JSON.stringify(folds))
    else localStorage.removeItem(foldKey())
  } catch {
    /* storage unavailable */
  }
}

/** Whether windows fold on this view: not without its chrome, nor on one part alone. */
const folding = () => !bare() && partOfPath(location.pathname) == null

const FOLDABLE = 'form.wp-form.wp-window, .wp-chat-window:not([data-wp-fill])'
/**
 * A window that folds: an open form's or a chat's on the page, one in a chat's messages too (a
 * question asked in the chat folds as one on the page does). Not the dock's copy of a chat's
 * messages, outside the page: its window on the page is the one that folds.
 */
const foldable = (el: Element | null): el is HTMLElement => !!el?.matches(FOLDABLE) && !!el.closest('#wp-main')
const foldables = () => [...document.querySelectorAll<HTMLElement>(`#wp-main :is(${FOLDABLE})`)].filter(foldable)

/** Its key in what is kept: `form:<name>` or `chat:<name>`. */
const keyOf = (win: HTMLElement) =>
  win.matches('form') ? `form:${win.getAttribute('name') ?? ''}` : `chat:${win.dataset.chat ?? ''}`
/** How it starts: a parked form folded, every other unfolded. */
const startsFolded = (win: HTMLElement) => win.hasAttribute('data-wp-parked')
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

/**
 * What a window's fold hides, and what could be: a chat's messages and box (its home); a form's body,
 * or, when it has chats, the rest of it (the question: its chats stay, the talk about it going on).
 */
function partsOf(win: HTMLElement): { hides: Element[]; could: Element[] } {
  const home = win.querySelector(':scope > .wp-chat-home')
  if (!win.matches('form')) return { hides: home ? [home] : [], could: home ? [home] : [] }
  const body = win.querySelector(':scope > .wp-form-body')
  if (!body) return { hides: [], could: [] }
  const rest = [...body.children]
  const question = rest.filter(el => !el.matches('.wp-form-chat'))
  return { hides: question.length < rest.length ? question : [body], could: [body, ...rest] }
}

/** Each window's fold as kept: drawn again (page/waiting.ts, once a question was decided or opened). */
export function applyFolds() {
  const on = folding()
  document.documentElement.toggleAttribute('data-wp-no-fold', !on)
  for (const win of foldables()) {
    // a decided question folds to its card instead (waiting.ts): shown, it is unfolded
    const decided = win.hasAttribute('data-wp-decided')
    const folded = on && !decided && isFolded(win)
    win.toggleAttribute('data-wp-collapsed', folded)
    // what it hides, hidden until found; a chat a finished question opened under it shows whole
    const { hides, could } = partsOf(win)
    const hiding = folded && !win.closest('form[data-wp-folded]')
    for (const el of could) setUntilFound(el, hiding && hides.includes(el))
    const chevron = win.querySelector<HTMLButtonElement>(':scope > .wp-window-bar > [data-wp-unfold]')
    if (!chevron) continue
    // a chat a finished question opened under it shows whole (waiting.ts)
    const open = decided || !folded || !!win.closest('form[data-wp-folded]')
    const title = open ? 'Fold' : 'Unfold'
    setAttr(chevron, 'aria-expanded', String(open))
    setAttr(chevron, 'title', title)
    setAttr(chevron, 'aria-label', title)
  }
}

/**
 * Unfold `el` and every folded window around it: going to it (☰, a pill, a link). A docked chat
 * keeps its fold for when it is back.
 */
export function unfoldTo(el: Element | null) {
  if (!folding()) return
  let changed = false
  for (let win = el?.closest(FOLDABLE) ?? null; win; win = win.parentElement?.closest(FOLDABLE) ?? null) {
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
  // unfolds it; a bar that means something else already keeps that. Before the page's other clicks:
  // a docked chat's bar, which dock.ts brings back, is not folded too
  document.addEventListener(
    'click',
    e => {
      if (!folding()) return
      const target = e.target as Element
      const win = target.closest?.('.wp-window-bar')?.parentElement ?? null
      if (!foldable(win)) return
      const chevron = target.closest('[data-wp-unfold]')
      if (!chevron && target.closest('a, button, input, select, textarea, label, [contenteditable]')) return
      if (win.hasAttribute('data-wp-docked') || win.matches('[data-wp-decided]') || win.closest('form[data-wp-folded]'))
        return
      setFolded(win, !isFolded(win))
      applyFolds()
    },
    { capture: true },
  )
  // the chevron is a span acting as a button (plugins/form): Enter and Space press it
  document.addEventListener('keydown', e => {
    const chevron = (e.target as Element).closest?.<HTMLElement>('[data-wp-unfold]')
    if (!chevron || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    chevron.click()
  })
  // what a fold hides found (Find-in-page, a #fragment, the page's own jumps into it): what folds
  // it unfolds; and going to the window itself or what a fold leaves showing (#form:…, #chat:…, a
  // message in a form's chat, a pill's jump)
  document.addEventListener('beforematch', e => unfoldTo(e.target as Element))
  document.addEventListener('wp-reveal', e => unfoldTo(e.target as Element))
  // a chat drawn (plugins/chat): its fold
  document.addEventListener('wp-chat-window', () => applyFolds())
  document.addEventListener('click', e => {
    const win = (e.target as Element).closest?.('[data-wp-maximize]')?.closest<HTMLElement>('.wp-window')
    if (!win) return
    const i = windows().indexOf(win)
    maximized = maximized === i ? null : i
    apply()
  })
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && maximized != null) {
      maximized = null
      apply()
    }
  })
  api.onRendered(apply)
  api.onRendered(applyFolds)
  api.forms.on(applyFolds)
  applyFolds()
}
