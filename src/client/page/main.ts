/**
 * The page in the browser: mounts blocks' islands and patches the page in place.
 *
 * The page in the browser: mounts blocks' islands, patches the page in place when it changes, and
 * shows what an agent waits for on the page's named forms (the core sends them and marks their
 * state). Comments are a plugin of their own. Framework-free: an island's client module exports
 * mount(element, props, api) (see types.ts).
 */
import { Idiomorph } from 'idiomorph'
import { setData, untilFound } from '../dom'
import type { Api, PageHandle, PluginMount } from '../../define.ts'
import type { ClientApi, Mount } from '../../define.ts'
import { carryMark, countItems, markChanged, signature, signaturesOf, trackInitial, trackUpdate } from './fresh'
import { currentTheme, setThemePreference, themePreference, type ThemePreference } from './theme'
import { trackWaiting } from './waiting'
import { ago } from './time'
import { trackElsewhere } from './elsewhere'
import { trackLive } from './live'
import { applySorts, trackSorts } from './sort'
import { applyBoard, applySearch, trackBoard } from './board'
import { trackSticky } from './sticky'
import { beforeUpdate, trackPlace } from './place'
import { moveScroll } from '../trace.ts'
import { trackWindows } from './window'
import { trackWindowButtons } from './window-buttons'
import { trackHeadingLinks } from './heading-link'
import { trackOutline } from './outline'
import { trackGone } from './gone'
import { html } from '../../html.ts'

interface Island {
  block: string
  client: string
  props: unknown
}
interface Data {
  islands: Record<string, Island>
  styles: string[]
  mtime: number | null
}

let main: HTMLElement
let page = ''
let api: ClientApi
let islands: Record<string, Island> = {}
const disposers = new Map<Element, () => void>()

// ---- islands -----------------------------------------------------------------------------------

/** The islands' client modules, by address, once loaded (loadIslands). */
const modules = new Map<string, { default: unknown }>()
const addressOf = (island: Island) => new URL(island.client, document.baseURI).href

/**
 * The client modules of `table`'s islands loaded, before an update patches them in: mounted then
 * without waiting for a module, an island is drawn in the same frame as the rest of the update, not
 * one frame later with its box empty. One that fails to load is left to mountOne, which says so.
 */
async function loadIslands(table: Record<string, Island>) {
  const addresses = new Set(Object.values(table).map(addressOf))
  await Promise.all(
    [...addresses]
      .filter(a => !modules.has(a))
      .map(a =>
        import(a).then(
          mod => void modules.set(a, mod),
          () => {},
        ),
      ),
  )
}

/**
 * Mount one island: at once (no waiting) when its module is loaded and its mount returns no
 * promise, so the update it comes with is drawn in one frame; else a promise for when it is.
 */
function mountOne(el: HTMLElement): void | Promise<void> {
  const island = islands[el.dataset.wpIsland!]
  el.dataset.wpMounted = ''
  if (!island) return
  const failed = (err: unknown) => {
    console.error(`island ${island.block}:`, err)
    el.insertAdjacentHTML(
      'afterbegin',
      String(html`<pre class="wp-error">block "${island.block}" failed to mount: ${(err as Error).message}</pre>`),
    )
  }
  const start = (mod: { default: unknown }) => {
    if (!el.isConnected) return
    const mount = mod.default as Mount
    if (typeof mount !== 'function')
      throw new Error('the client module must export a mount(element, props, api) function as default')
    el.replaceChildren()
    const done = (dispose: unknown) => void (typeof dispose === 'function' && disposers.set(el, dispose as () => void))
    const dispose = mount(el, island.props, api)
    if (dispose instanceof Promise) return dispose.then(done)
    done(dispose)
  }
  const address = addressOf(island)
  const loaded = modules.get(address)
  try {
    const running = loaded
      ? start(loaded)
      : import(address).then(mod => {
          modules.set(address, mod)
          return start(mod)
        })
    if (running instanceof Promise) return running.catch(failed)
  } catch (err) {
    failed(err)
  }
}

/**
 * Mount islands outermost first; nested islands show up once their parent has rendered. Without
 * waiting while none has to (mountOne): the caller's frame is the one they are drawn in.
 */
function mountIslands(root: ParentNode = main): void | Promise<void> {
  for (;;) {
    const pending = [...root.querySelectorAll<HTMLElement>('[data-wp-island]:not([data-wp-mounted])')].filter(
      el => !el.parentElement?.closest('[data-wp-island]:not([data-wp-mounted])'),
    )
    if (!pending.length) return
    const waiting = pending.map(mountOne).filter((r): r is Promise<void> => r instanceof Promise)
    if (waiting.length) return Promise.all(waiting).then(() => mountIslands(root))
  }
}

function disposeWithin(node: Node) {
  for (const [el, dispose] of disposers) {
    if (node === el || node.contains(el)) {
      dispose()
      disposers.delete(el)
    }
  }
}

// ---- theme -------------------------------------------------------------------------------------

const NEXT: Record<ThemePreference, ThemePreference> = { auto: 'light', light: 'dark', dark: 'auto' }
// the preference as an icon: half a circle for following the system, a sun, a moon
const svg = (d: string) => `<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">${d}</svg>`
const THEME_ICON: Record<ThemePreference, string> = {
  auto: svg(
    '<circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 2.5a5.5 5.5 0 0 1 0 11Z" fill="currentColor"/>',
  ),
  light: svg(
    '<circle cx="8" cy="8" r="2.8" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 1.2v1.8M8 13v1.8M1.2 8H3M13 8h1.8M3.2 3.2l1.3 1.3M11.5 11.5l1.3 1.3M3.2 12.8l1.3-1.3M11.5 4.5l1.3-1.3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
  ),
  dark: svg(
    '<path d="M13.5 9.6A5.8 5.8 0 0 1 6.4 2.5a5.8 5.8 0 1 0 7.1 7.1Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  ),
}
const THEME_LABEL: Record<ThemePreference, string> = {
  auto: 'Theme: follows the system',
  light: 'Theme: light',
  dark: 'Theme: dark',
}

function themeToggle(root: HTMLElement) {
  const button = root.querySelector<HTMLButtonElement>('.wp-theme')
  if (!button) return
  const show = () => {
    const pref = themePreference()
    button.innerHTML = THEME_ICON[pref]
    button.dataset.pref = pref
    // what it is now, and that a click changes it
    button.title = `${THEME_LABEL[pref]} (click for ${NEXT[pref]})`
    button.setAttribute('aria-label', button.title)
  }
  show()
  button.addEventListener('click', () => {
    setThemePreference(NEXT[themePreference()])
    show()
  })
}

// ---- time --------------------------------------------------------------------------------------

function tickTimes() {
  for (const t of document.querySelectorAll<HTMLTimeElement>('time[data-ts]')) {
    const ts = Number(t.dataset.ts)
    t.textContent = ago(ts)
    t.title = new Date(ts).toLocaleString()
  }
}

// ---- live reload -------------------------------------------------------------------------------

let blockSigs: string[] = []

const FIELD = (n: Element): n is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
  n instanceof HTMLInputElement || n instanceof HTMLTextAreaElement || n instanceof HTMLSelectElement

/** Patch the page in place: focus, caret, typed values, open <details> and unchanged islands survive. */
/**
 * A <details> element's identity across renders: its summary, the nearest heading above its
 * top-level block, and how many before it share both. Blocks are matched by position when the page
 * updates, so a block inserted above an open section would otherwise pair it with a different
 * element and close it; this finds the same section wherever it moved.
 */
function detailsKeys(root: HTMLElement): Map<HTMLDetailsElement, string> {
  const keys = new Map<HTMLDetailsElement, string>()
  const seen = new Map<string, number>()
  // a window's fold is the reader's, kept apart (readerSet)
  for (const el of root.querySelectorAll<HTMLDetailsElement>('details:not(.wp-fold)')) {
    let block: Element = el
    while (block.parentElement && block.parentElement !== root) block = block.parentElement
    let heading = ''
    for (let b: Element | null = block; b; b = b.previousElementSibling) {
      if (/^H[1-6]$/.test(b.tagName)) {
        heading = b.textContent?.trim() ?? ''
        break
      }
    }
    // a fold that names itself (data-wp-fold: a card's folded task lists) is known by that
    const base = el.dataset.wpFold ?? `${heading}\u0000${el.querySelector(':scope > summary')?.textContent?.trim() ?? ''}`
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    keys.set(el, `${base}\u0000${n}`)
  }
  return keys
}

/** Each block's key: its signature, and which of the blocks with that signature it is. */
function keyBlocks(parent: HTMLElement, sigs: string[]) {
  const seen = new Map<string, number>()
  ;[...parent.children].forEach((el, i) => {
    const sig = sigs[i]
    if (!sig) return
    const nth = seen.get(sig) ?? 0
    seen.set(sig, nth + 1)
    // a write of the same key still counts as a mutation (src/client/dom.ts)
    setData(el as HTMLElement, 'wpBlock', `${sig}#${nth}`)
  })
}

/** What has the focus, to give it back if the patch took it: the element, its caret, and how to find it again. */
function focusOf() {
  const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null
  if (!el || el === document.body || !main.contains(el)) return null
  const form = el.closest('form')?.getAttribute('name')
  let start: number | null = null,
    end: number | null = null
  try {
    start = el.selectionStart
    end = el.selectionEnd
  } catch {
    /* not a text field */
  }
  return { el, form, name: el.getAttribute('name'), start, end }
}

function giveFocusBack(f: ReturnType<typeof focusOf>) {
  if (!f || document.activeElement === f.el) return
  let el: HTMLElement | null = f.el.isConnected ? f.el : null
  // replaced: the field of the same name in the form of the same name
  if (!el && f.form && f.name)
    el = main.querySelector<HTMLElement>(`form[name="${CSS.escape(f.form)}"] [name="${CSS.escape(f.name)}"]`)
  if (!el) return
  el.focus({ preventScroll: true })
  if (f.start != null && 'setSelectionRange' in el)
    try {
      ;(el as HTMLInputElement).setSelectionRange(f.start, f.end ?? f.start)
    } catch {
      /* not a text field */
    }
}

/** Are two elements, before and after a patch, the same field of the same form? */
function sameField(from: Element, to: Element) {
  if (from.tagName !== to.tagName || from.getAttribute('name') !== to.getAttribute('name')) return false
  const formOf = (el: Element) => el.closest('form')?.getAttribute('name') ?? null
  if (formOf(from) !== formOf(to)) return false
  const type = from.getAttribute('type')
  if (
    (type === 'radio' || type === 'checkbox') &&
    (to.getAttribute('type') !== type || from.getAttribute('value') !== to.getAttribute('value'))
  )
    return false
  return true
}

/**
 * An attribute of `el` that the browser set, not the server, kept when the new render lacks it:
 * a plugin's mark (`data-wp-*`; data-wp-mounted is the page's own, so a replaced island mounts
 * afresh), and `hidden="until-found"` on what a plugin hides until it is found (a tab not showing),
 * which would otherwise show until the plugin hides it again; and the style of what the browser
 * measured, which the server never writes there: a bar that sticks (`data-wp-sticky`: page/sticky.ts
 * measures where), a frame as tall as what it shows (`data-wp-measured`: plugins/iframe/client.ts).
 */
const browserSet = (el: Element, name: string) =>
  (name.startsWith('data-wp-') && name !== 'data-wp-mounted') ||
  (name === 'style' && (el.hasAttribute('data-wp-sticky') || el.hasAttribute('data-wp-measured'))) ||
  (name === 'hidden' && untilFound(el)) ||
  readerSet(el, name)

/**
 * An attribute that is the reader's whatever the new render says: whether a window is folded to its
 * bar (the `open` of its details, .wp-fold: page/window.ts keeps it), which the server always
 * writes open. Not patched either way.
 */
const readerSet = (el: Element, name: string) => name === 'open' && el.matches('details.wp-fold')

/** What the server writes on an island (markdown.ts) that makes an element one, and the page's own mark that it mounted. */
const ISLAND_ATTRIBUTES = ['data-wp-island', 'data-wp-key', 'data-wp-quiet', 'data-wp-mounted']

/** A top-level block with no id in it (a paragraph, a list, a code block): idiomorph pairs it by place. */
const plain = (el: Element) => !el.id && !el.querySelector('[id]')

/** The top-level block of the page holding the element of this id, if any. */
function blockOf(main: HTMLElement, id: string): Element | null {
  let at = main.querySelector(`[id="${CSS.escape(id)}"]`)
  while (at && at.parentElement !== main) at = at.parentElement
  return at
}

/**
 * Put `node` into `parent` before `before` without taking it out of the page where the browser can
 * (moveBefore): an iframe in it doesn't load again, and what is scrolled or focused in it stays so.
 * Elsewhere (Safari) it is taken out and put in.
 */
function moveInto(parent: Node, node: Node, before: Node | null) {
  const p = parent as Node & { moveBefore?: (node: Node, child: Node | null) => void }
  if (node.isConnected && parent.isConnected && p.moveBefore)
    try {
      return p.moveBefore(node, before)
    } catch {
      /* not movable here: inserted instead */
    }
  parent.insertBefore(node, before)
}

/** A part the browser drew into the content, parked: where it goes back. */
interface DrawnPart {
  node: Element
  parent: Node
  /** the server's node after it (an element or text), or null: last in its parent */
  next: Node | null
  /** the server's element after it, should `next` be text the patch replaced */
  nextElement: Element | null
}

/**
 * Before the patch, what the browser owns in the content moves aside into a hidden holder in the
 * page, so the patch sees only what the server wrote: the server's render against the server's
 * render. That is each part the browser drew into the content, marked `data-wp-drawn` where it is
 * made. Moved, not taken out (moveInto): an iframe in it doesn't load again, what is scrolled in it
 * stays so. Each part notes where it goes back (putBack). A mounted island is not parked: the patch
 * skips it whole while its key is the same, and the parts drawn in it stay with it.
 */
function park(main: HTMLElement) {
  const holder = document.createElement('div')
  holder.hidden = true
  // outside the content, as idiomorph keeps what it moves (its pantry)
  document.documentElement.append(holder)
  const MOUNTED = '[data-wp-island][data-wp-mounted]'
  const drawn = (n: Node | null) => n instanceof Element && n.hasAttribute('data-wp-drawn')
  // the outermost of each: what is in a drawn part goes along with it, and what is in a mounted
  // island stays with it
  const outermost = (el: Element) => !el.parentElement!.closest(`[data-wp-drawn], ${MOUNTED}`)
  const parts: DrawnPart[] = [...main.querySelectorAll('[data-wp-drawn]')].filter(outermost).map(node => {
    let next = node.nextSibling
    while (drawn(next)) next = next!.nextSibling
    let nextElement = node.nextElementSibling
    while (drawn(nextElement)) nextElement = nextElement!.nextElementSibling
    return { node, parent: node.parentNode!, next, nextElement }
  })
  // Chromium keeps the focus of what it moves, but then scrolls the page to it, wherever the reader
  // reads: a drawn part with the focus in it (a decided form's Change) lets it go first, and has it
  // back after the patch, where it is (giveFocusBack)
  const active = document.activeElement
  if (active instanceof HTMLElement && parts.some(p => p.node.contains(active))) active.blur()
  for (const { node } of parts) moveInto(holder, node, null)
  return { holder, parts }
}

/**
 * After the patch, each parked part back where it was: before the same server node, in the same
 * parent, if both are still there (or last in that parent, if it was last). Else it is let go: its
 * handler draws it again in api.rendered() if it still applies.
 */
function putBack(main: HTMLElement, { holder, parts }: ReturnType<typeof park>) {
  for (const { node, parent, next, nextElement } of parts) {
    if (!main.contains(parent)) continue
    const before =
      next == null
        ? null
        : next.parentNode === parent
          ? next
          : nextElement?.parentNode === parent
            ? nextElement
            : // its neighbour was text the patch replaced, with no element after it: still last
              !nextElement && next.nodeType === Node.TEXT_NODE
              ? null
              : undefined
    if (before !== undefined) moveInto(parent, node, before)
  }
  // what is let go goes with the holder
  holder.remove()
}

/** Which of `values` (in order) are a longest increasing run: their positions. */
function increasing(values: number[]): Set<number> {
  const tails: number[] = []
  const before = new Array<number>(values.length).fill(-1)
  values.forEach((v, i) => {
    let lo = 0,
      hi = tails.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (values[tails[mid]] < v) lo = mid + 1
      else hi = mid
    }
    if (lo > 0) before[i] = tails[lo - 1]
    tails[lo] = i
  })
  const run = new Set<number>()
  for (let i = tails.at(-1) ?? -1; i >= 0; i = before[i]) run.add(i)
  return run
}

/**
 * The page's top-level blocks lined up with the new render's before idiomorph patches them, so it
 * finds each in its place and only patches what is in it. A plain block pairs with one of the same
 * content (its signature): of the plain blocks, the longest run the two have in the same order (so of
 * two equal paragraphs, the one already in place stays). A block with ids pairs with the page's block
 * holding the first of them. A plain block the new render no longer has goes; a new block whose ids
 * are all new goes in as it is; the paired blocks out of order are moved (as few as can be: those
 * outside the longest run already in order), without leaving the page where the browser can.
 *
 * Left to itself, idiomorph pairs a block with no id by its place (a paragraph added above others
 * pairs with the first of them, and each takes the text of the one before it), and to move a block
 * with ids up it drops every plain block in between and makes it again (a selection, a comment's
 * highlight or the new-content mark in one is lost). Nothing is written that the update does not
 * change.
 */
function lineUp(main: HTMLElement, next: HTMLElement, sigs: { from: string[]; to: string[] }) {
  const olds = [...main.children]
  const news = [...next.children]
  const pairs = new Map<Element, Element>()
  // plain blocks: the longest common subsequence of their signatures
  const a = olds.flatMap((el, i) => (sigs.from[i] && plain(el) ? [{ el, sig: sigs.from[i] }] : []))
  const b = news.flatMap((el, i) => (sigs.to[i] && plain(el) ? [{ el, sig: sigs.to[i] }] : []))
  const longest = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      longest[i][j] = a[i].sig === b[j].sig ? longest[i + 1][j + 1] + 1 : Math.max(longest[i + 1][j], longest[i][j + 1])
  for (let i = 0, j = 0; i < a.length && j < b.length; )
    if (a[i].sig === b[j].sig) pairs.set(b[j++].el, a[i++].el)
    else if (longest[i + 1][j] >= longest[i][j + 1]) i++
    else j++
  // blocks with ids: by the first of their ids the page has, in a block not paired yet
  const used = new Set(pairs.values())
  const ids = (el: Element) => [el, ...el.querySelectorAll('[id]')].map(e => e.id).filter(Boolean)
  for (const el of news) {
    if (plain(el)) continue
    for (const id of ids(el)) {
      const at = blockOf(main, id)
      if (at && !plain(at) && !used.has(at)) {
        pairs.set(el, at)
        used.add(at)
        break
      }
    }
  }
  for (const { el } of a) if (!used.has(el)) el.remove()
  // what each block of the new render is in the page: its pair, a copy of it if all of it is new, or
  // nothing (a block holding ids the page has elsewhere: idiomorph moves those into it)
  const target = news.map(el => {
    const pair = pairs.get(el)
    if (pair) return { el: pair, kept: true }
    if (plain(el) || ids(el).every(id => !blockOf(main, id))) return { el: el.cloneNode(true) as Element, kept: false }
    return null
  })
  const index = new Map(olds.map((el, i) => [el, i]))
  const kept = target.flatMap((t, i) => (t?.kept ? [i] : []))
  const inOrder = increasing(kept.map(i => index.get(target[i]!.el)!))
  const stays = new Set(kept.filter((_, k) => inOrder.has(k)))
  const move = (el: Element, before: Element | null) => moveInto(main, el, before)
  let before: Element | null = null
  for (let i = target.length - 1; i >= 0; i--) {
    const t = target[i]
    if (!t) continue
    if (!stays.has(i) && (t.el.parentElement !== main || t.el.nextElementSibling !== before)) move(t.el, before)
    before = t.el
  }
}

function morph(html: string, sigs: { from: string[]; to: string[] }) {
  const focus = focusOf()
  // An element the patch moves keeps its state where the browser can move it (moveBefore), but
  // elsewhere (Safari) it is taken out of the page for a moment and forgets how far it was scrolled
  // (a chat's message list, a code block): so what is scrolled is noted here and put back below,
  // before anything is drawn. What is parked too.
  const scrolled: { el: Element; top: number; left: number; bottom: boolean }[] = []
  for (const el of main.querySelectorAll('*'))
    if (el.scrollTop || el.scrollLeft)
      scrolled.push({
        el,
        top: el.scrollTop,
        left: el.scrollLeft,
        // at its newest: stays there if what it holds grew meanwhile
        bottom: el.scrollHeight - el.scrollTop - el.clientHeight < 2,
      })
  const next = main.cloneNode(false) as HTMLElement
  next.innerHTML = html
  // what the browser owns in the content, out of the patch and back after it
  const parked = park(main)
  const open = new Set<string>()
  for (const [el, key] of detailsKeys(main)) if (el.open) open.add(key)
  // the white space between blocks is out of the patch, and put back after it: idiomorph would pair
  // it with the white space after a block it keeps, taking that block out to put it back. It shows
  // nothing, but it is in the page's text (a comment finds its passage by the text around it).
  const space = (n: Node | null) => (n?.nodeType === Node.TEXT_NODE && !n.textContent!.trim() ? n.textContent! : null)
  const lead = space(next.firstChild)
  const gaps = [...next.children].map(el => space(el.nextSibling))
  for (const root of [main, next])
    for (const n of [...root.childNodes]) if (space(n) != null) n.remove()
  // each block's signature (data-wp-block): which blocks the patch moved, added or took away (below)
  keyBlocks(main, sigs.from)
  keyBlocks(next, sigs.to)
  for (const [el, key] of detailsKeys(next)) el.open = open.has(key)
  // which top-level blocks the patch took out and put back: told to whoever listens (below)
  const keyBefore = new Map([...main.children].map(el => [el, (el as HTMLElement).dataset.wpBlock ?? '']))
  const blocks = new MutationObserver(() => {})
  blocks.observe(main, { childList: true })
  lineUp(main, next, sigs)
  // the fields whose typed value stays: the same field of the same form (sameField)
  const keepValue = new WeakSet<Element>()
  // Idiomorph pairs elements by the ids in them (headings, forms, chats, tabs: what a link
  // reaches), wherever they moved, and moves them without taking them out of the page where the
  // browser can (moveBefore): a chat keeps its iframes, scroll, focus and animations. What has no id
  // is paired by its place, the blocks lined up first (lineUp).
  Idiomorph.morph(main, [...next.childNodes], {
    morphStyle: 'innerHTML',
    restoreFocus: false,
    callbacks: {
      beforeNodeMorphed(from, to) {
        if (!(from instanceof HTMLElement) || !(to instanceof HTMLElement)) return true
        if (from.dataset.wpKey) {
          if (from.dataset.wpKey === to.dataset.wpKey && 'wpMounted' in from.dataset) {
            setData(from, 'wpIsland', to.dataset.wpIsland ?? null) // ids are per render; the key is what's stable
            return false
          }
          disposeWithin(from)
          // it is patched into something else (a grid, say) and stops being an island: what made it
          // one goes, or browserSet would keep it (quiet and keyed, its forms gone, unjudged for
          // news) on the element of the new render
          for (const name of ISLAND_ATTRIBUTES) from.removeAttribute(name)
        }
        if (FIELD(from)) {
          if (from === document.activeElement) return false
          // what the reader typed or picked goes over only to the same field: the same form, name and
          // (for a radio or checkbox) value. Patched into another field (a block moved), it would
          // answer another question.
          if (sameField(from, to)) keepValue.add(from)
        }
        // <details> open state was set on the new tree by detailsKeys(), matched by identity, not position
        // the new-content mark, if what it shows stays the same
        carryMark(from, to)
        return true
      },
      beforeAttributeUpdated(name, el, how) {
        // what a plugin set on an element stays, unless the new render sets it (`browserSet`); a
        // window's fold stays as the reader left it (`readerSet`)
        if (how === 'remove' && browserSet(el, name)) return false
        if (readerSet(el, name)) return false
        if ((name === 'value' || name === 'checked') && keepValue.has(el)) return false
        if (name === 'selected' && keepValue.has(el.closest('select')!)) return false
        return true
      },
      // An element the patch discards can hold an island it moves elsewhere: islands are not
      // disposed here, but after the patch, if gone.
    },
  })
  ;[...main.children].forEach((el, i) => gaps[i] != null && el.after(gaps[i]!))
  if (lead != null) main.prepend(lead)
  putBack(main, parked)
  for (const [el, dispose] of disposers) {
    if (!el.isConnected) {
      dispose()
      disposers.delete(el)
    }
  }
  for (const { el, top, left, bottom } of scrolled) {
    if (!el.isConnected) continue
    const to = bottom ? el.scrollHeight : top
    if (el.scrollTop !== to) moveScroll(el, { top: to }, 'main.morph', bottom ? 'at its newest again after the patch' : 'back where it was after the patch')
    if (el.scrollLeft !== left) el.scrollLeft = left
  }
  giveFocusBack(focus)
  // The page says it has patched, to whoever wants to know what moved: a DOM event
  // only, never in the event log, which holds what happened to the document and not how it was shown.
  // Added and removed by signature; moved: a block taken out and put back (by its signature before).
  const out = new Set<Node>()
  const moved = new Set<string>()
  for (const r of blocks.takeRecords()) {
    for (const n of r.removedNodes) out.add(n)
    for (const n of r.addedNodes) if (out.has(n) && keyBefore.get(n as Element)) moved.add(keyBefore.get(n as Element)!)
  }
  blocks.disconnect()
  const before = new Set(keyBefore.values())
  const after = new Set([...main.children].map(el => (el as HTMLElement).dataset.wpBlock ?? ''))
  before.delete('')
  after.delete('')
  document.dispatchEvent(
    new CustomEvent('wp-patched', {
      detail: {
        moved: [...moved],
        added: [...after].filter(key => !before.has(key)),
        removed: [...before].filter(key => !after.has(key)),
      },
    }),
  )
}

/** The new render of the page, patched in. */
// the page is going (its own reload below, or the reader went elsewhere): a render still in flight is
// cut off then, and its failure is not the page's
let leaving = false
addEventListener('pagehide', () => {
  leaving = true
})

async function refresh() {
  let next: Awaited<ReturnType<PageHandle['render']>>
  try {
    next = await currentPage.render()
  } catch (err) {
    if (leaving) return
    // the page is gone (closed, deleted): load what its address shows now, the "Not found" page,
    // which turns into the page again if it is written back. Already that page (it has no file, so
    // no time it was edited): still not there, nothing to do
    if (/: 404$/.test((err as Error).message)) {
      if ((currentPage.data() as Data | null)?.mtime == null) return
      leaving = true
      return location.reload()
    }
    throw err
  }
  const data = next.data as Data
  // the islands' modules loaded while the page still shows what it showed: the update below,
  // its new islands mounted, is drawn in one frame (loadIslands)
  await loadIslands(data.islands)
  islands = data.islands
  for (const href of data.styles) {
    if (
      ![...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].some(
        l => new URL(l.href).pathname === new URL(href, location.href).pathname,
      )
    )
      document.head.insertAdjacentHTML('beforeend', String(html`<link rel="stylesheet" href="${href}" />`))
  }
  const parsed = new DOMParser().parseFromString(next.html, 'text/html')
  const content = parsed.getElementById('wp-main')?.innerHTML ?? ''
  // the overview's ssh boards in the top bar, outside #wp-main: taken over from the update as they are
  const remotes = document.querySelector('.wp-nav .wp-board-remotes')
  const nextRemotes = parsed.querySelector('.wp-nav .wp-board-remotes')
  if (nextRemotes) {
    const fresh = document.importNode(nextRemotes, true)
    if (remotes) remotes.replaceWith(fresh)
    else document.querySelector('.wp-nav [data-wp-slot="header"]')?.before(fresh)
  } else remotes?.remove()
  const nextSigs = signaturesOf(content)
  // the reader's place, found again if the update replaces it (what moves it later, as islands
  // mount and plugins redraw, place.ts puts back as it happens)
  const restorePlace = beforeUpdate(blockSigs, nextSigs)
  morph(content, { from: blockSigs, to: nextSigs })
  // a list the reader sorted comes back in the server's order: sorted again at once, before the
  // rest of the update, so it never shows unsorted
  applySorts()
  applyBoard()
  applySearch()
  restorePlace()
  const updated = document.getElementById('wp-updated')
  if (updated && data.mtime) updated.dataset.ts = String(data.mtime)
  if (next.title) core.title(next.title)
  trackUpdate(main, blockSigs, nextSigs)
  blockSigs = nextSigs
  // at once, their modules loaded above: awaited only for an island whose mount waits
  const mounting = mountIslands()
  if (mounting) await mounting
  tickTimes()
  // plugins change what they add to the content in place: an update kept it (data-wp-drawn)
  api.rendered()
}

let currentPage: PageHandle
let core: Api

const mount: PluginMount = async (root: HTMLElement, handle: PageHandle, coreApi: Api) => {
  currentPage = handle
  core = coreApi
  page = handle.id
  main = root.querySelector<HTMLElement>('#wp-main')!
  islands = (handle.data() as Data).islands
  // the islands of an agent's chat message (Api.message): mounted like the page's own once it is in
  document.addEventListener('wp-islands', e => Object.assign(islands, (e as CustomEvent).detail))
  // what changed in place (an agent's message, edited): new until seen, as a changed block is; from
  // the root, as a chat's messages can be after the content (what is no longer on the page)
  root.addEventListener('wp-changed', e => markChanged(e.target as Element))
  api = { ...core, theme: currentTheme }
  const isDir = handle.kind === 'pages' || handle.kind === 'folder'

  themeToggle(root)
  setInterval(tickTimes, 15000)
  // islands rendered later (after async loading inside a component) still get mounted; anywhere on
  // the page, beside the content too: a plugin's window kept in the reading area (a task list's
  // docked one with its chat, plugins/task), or what a plugin draws in a slot (a comment's thread,
  // a chat: plugins/comments)
  new MutationObserver(() => {
    if (document.body.querySelector('[data-wp-island]:not([data-wp-mounted])')) mountIslands(document.body)
  }).observe(document.body, { childList: true, subtree: true })

  handle.onChange(() => refresh())
  // the overview shows when pages were last answered
  if (isDir) core.events.on(() => refresh())
  // the overview shows which pages an agent is waiting on
  if (isDir) core.listeners.on(() => refresh())

  blockSigs = [...main.children].map(signature)
  countItems(main)
  // what is new, what waits, what is elsewhere, whether it's live: the server's, not a built page's
  if (handle.live) {
    if (!isDir) trackInitial(main, core)
    if (!isDir) trackWaiting(main, core)
    trackElsewhere(root, handle, core)
    trackLive(root, handle, core)
  }
  if (isDir) {
    trackSorts()
    core.onRendered(applySorts)
    trackBoard()
  }
  trackSticky(main, fn => core.onRendered(fn))
  trackPlace(main)
  trackHeadingLinks(main)
  trackWindows(core)
  trackWindowButtons(core)
  // what is no longer on the page, after its content: shown while a plugin lists something in it
  trackGone(root)
  // the bar at the bottom right: what waits (above), ☰ for the page's contents; a docked window
  // (plugins/dock) above it
  if (!isDir) trackOutline(main, core)
  await mountIslands()
  tickTimes()
}

export default mount
