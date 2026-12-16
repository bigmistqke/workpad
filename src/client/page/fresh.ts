// New-content tracking. A top-level block of the page is "new" when its content was not on the
// page last time the reader saw it: since the previous live update, or since their previous
// visit. What they saw is in the log: each top-level block carries its version (`data-wp-version`,
// its anchor and a hash of its markdown: src/set.ts versionsOf), and the page flags the versions the
// reader has seen `seen` (api.flag: a `workpad:flag` event); the server lists those changed since
// as waiting for them (status.ts, api.attention), and those are new on a visit. New blocks get
// .wp-new (a bar on their left; a card's own left edge) until they have been in view for a moment
// with the tab visible. A pill in the page's bar (bottom right) goes from one unseen block to the
// next (cycle.ts); the tab's title counts them (the runtime, from the list).

import { html } from '../../html.ts'
import type { Api } from '../../define.ts'
import { isVersion } from '../../status.ts'
import { viewBottom } from './view'
import { cycle, topOf, type Cycle } from './cycle'
import { jumpTo } from '../scroll'
import { untilFound } from '../dom'

const DWELL_MS = 600
const FADE_MS = 2500

// the classes of a mark: new, seen and fading, and (placeBar) on a card's own edge
const MARKS = ['wp-new', 'wp-new-seen', 'wp-new-card']

const unseen = new Set<Element>()
const timers = new WeakMap<Element, number>()
// set by trackInitial: a page that tracks nothing (the overview) has no bubbles, and flags nothing
let core: Api | undefined

// the data-wp-* attributes the server writes into a page; every other one is the browser's (a
// form's state, a mark, a key), and not part of what the server sent
const SERVER_MARKS = new Set([
  'data-wp-at',
  'data-wp-items',
  'data-wp-key',
  'data-wp-maximize',
  'data-wp-other',
  'data-wp-other-text',
  'data-wp-quiet',
  'data-wp-self',
  'data-wp-sort',
])

/**
 * FNV-1a over the block's HTML as the server sent it, ignoring anything quiet: content inside
 * [data-wp-quiet] can appear, change or go without the block counting as changed. What the browser
 * added is left out, so a block in the page and the same block in a new render have one signature:
 * an island's content (it draws itself; its props are in its key), the parts the browser draws into
 * it (data-wp-drawn: a folded form's card, a form's status line), its marks (data-wp-* the server
 * doesn't write: a form's state), its classes for new content, whether a window is folded, where
 * a bar sticks and how tall a frame's page measured.
 */
export function signature(el: Element): string {
  const clone = el.cloneNode(true) as Element
  for (const q of clone.querySelectorAll('[data-wp-quiet], [data-wp-drawn], .wp-folded')) q.remove()
  for (const n of [clone, ...clone.querySelectorAll('*')]) {
    // measured by the browser: where a bar sticks (page/sticky.ts), how tall a frame's page is
    // (plugins/iframe/client.ts)
    if (n.hasAttribute('data-wp-sticky') || n.hasAttribute('data-wp-measured')) n.removeAttribute('style')
    for (const { name } of [...n.attributes])
      if (name.startsWith('data-wp-') && !SERVER_MARKS.has(name)) n.removeAttribute(name)
    // a tab's state, which the browser sets as tabs switch (plugins/tabs): which shows, which takes the focus
    if (n.getAttribute('role') === 'tab') {
      n.removeAttribute('aria-selected')
      n.removeAttribute('tabindex')
    }
    // what the browser hides until it is found (a tab not showing)
    if (untilFound(n)) n.removeAttribute('hidden')
    // a window folded to its bar: the reader's (page/window.ts)
    if (n.matches('details.wp-fold')) n.removeAttribute('open')
    n.classList.remove(...MARKS)
    if (!n.classList.length) n.removeAttribute('class')
  }
  for (const island of clone.querySelectorAll('[data-wp-key]')) island.replaceChildren()
  const s = clone.outerHTML
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(36)
}

/** Signatures of the top-level blocks in an HTML string, in order. */
export function signaturesOf(html: string): string[] {
  const t = document.createElement('template')
  t.innerHTML = html
  return [...t.content.children].map(signature)
}

/**
 * Flag `seen` the versions of the top-level blocks with nothing unseen in them: what the reader has
 * seen of the page, for their next visit and every other tab (api.flag leaves out those flagged
 * already). An element without a version (the rest of a block that is more than one) goes with the
 * block before it.
 */
function remember(main: HTMLElement) {
  if (!core) return
  const versions = new Map<string, boolean>()
  let version: string | undefined
  for (const el of main.children) {
    version = (el as HTMLElement).dataset.wpVersion ?? version
    if (!version) continue
    const pending = unseen.has(el) || [...unseen].some(u => el.contains(u))
    versions.set(version, (versions.get(version) ?? false) || pending)
    // a block inside an element the page's HTML opened (a form in a <section>) is top-level in the
    // source, with a version of its own, but not here: it goes with the block it is in
    for (const inner of el.querySelectorAll<HTMLElement>('[data-wp-version]')) {
      const v = inner.dataset.wpVersion!
      versions.set(v, (versions.get(v) ?? false) || pending)
    }
  }
  const seen = [...versions].flatMap(([v, pending]) => (pending ? [] : [v]))
  if (seen.length) core.flag(seen)
}

// ---- seen detection ----------------------------------------------------------------------------
// Measured directly on scroll, resize and tab switches (and every half second while anything is
// unseen, since layout also moves without scrolling). An IntersectionObserver only reports at fixed
// fractions of a block's own height, which a block taller than twice the screen never reaches.

let mainEl: HTMLElement

/** In view enough to count as read: half the block, or half the screen for blocks taller than that. */
function inView(el: Element) {
  const r = el.getBoundingClientRect()
  const bottom = viewBottom()
  const overlap = Math.min(r.bottom, bottom) - Math.max(r.top, 0)
  return overlap > 0 && overlap >= Math.min(r.height, bottom) * 0.5
}

/** Start the dwell timer of unseen blocks in view; stop it for blocks that left the view. */
function check() {
  const active = document.visibilityState === 'visible'
  for (const el of unseen) {
    if (!el.isConnected) {
      unseen.delete(el)
      continue
    }
    const pending = timers.has(el)
    if (active && inView(el)) {
      if (!pending)
        timers.set(
          el,
          window.setTimeout(() => {
            timers.delete(el)
            markSeen(el)
          }, DWELL_MS),
        )
    } else if (pending) {
      clearTimeout(timers.get(el))
      timers.delete(el)
    }
  }
}

let checkFrame = 0
const scheduleCheck = () => {
  cancelAnimationFrame(checkFrame)
  checkFrame = requestAnimationFrame(check)
}
addEventListener('scroll', scheduleCheck, { passive: true })
addEventListener('resize', scheduleCheck)
document.addEventListener('visibilitychange', scheduleCheck)
setInterval(() => {
  if (unseen.size) check()
}, 500)

function markSeen(el: Element) {
  if (!unseen.delete(el)) return
  // a seen copy of its content now (trackUpdate)
  const k = markedAs.get(el)
  if (k) seenShowing.set(k, (seenShowing.get(k) ?? 0) + 1)
  el.classList.add('wp-new-seen')
  // faded, unless marked again meanwhile (reused for new content): that mark is not yet seen
  setTimeout(() => {
    if (!unseen.has(el)) el.classList.remove(...MARKS)
  }, FADE_MS)
  remember(mainEl)
  update()
}

const opaque = (color: string) => color !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(color)

/**
 * A card: a framed box of its own (a border on its left and rounded corners: a grid's card, a form
 * or details as one, the overview's columns), or a row of a window (data-wp-row: the overview's
 * pages). Its bar is its own left edge, inside it.
 */
function isCard(el: Element) {
  // a row of a window (the overview's pages): the window clips what is beside it, so its bar is on
  // its own edge, as a card's
  if (el.hasAttribute('data-wp-row')) return true
  const s = getComputedStyle(el)
  return parseFloat(s.borderLeftWidth) > 0 && parseFloat(s.borderTopLeftRadius) > 0
}

/**
 * A card has its bar on its own left edge (wp-new-card), wherever it is. Another item (a list's):
 * its bar where the bars of blocks are, not in the list's indent by its bullet. Beside something on its left in its row (a card in a grid's second column), in the
 * middle of the gap between. Else, when the item is in a frame (a card, a board's column: a box
 * with a background of its own, the block itself or in it), in that frame's left padding, its gap
 * covered in the frame's colour. Measured from the block's edge, an item in a second column of cards had its bar at the
 * first column's left, and the shadow between painted over that column. Set inline (the morph
 * keeps it), so set again after an update that moved things.
 */
function placeBar(el: Element) {
  if (!mainEl?.contains(el)) return
  const item = el as HTMLElement
  item.classList.toggle('wp-new-card', isCard(el))
  if (el.parentElement === mainEl || item.classList.contains('wp-new-card')) {
    for (const p of BAR_PLACE) item.style.removeProperty(p)
    return
  }
  let frame: Element | null = null
  let block: Element = el
  for (let p = el.parentElement; p && p !== mainEl; p = p.parentElement) {
    if (!frame && opaque(getComputedStyle(p).backgroundColor)) frame = p
    block = p
  }
  const box = item.getBoundingClientRect()
  const left = box.left
  // something beside it on its left in the same row (a card in a grid's second column, a column
  // of the overview): the bar in the middle of the gap between, its half by the item covered
  let beside = -Infinity
  for (const other of item.parentElement?.children ?? []) {
    const r = other.getBoundingClientRect()
    if (other !== item && r.width && r.right <= left + 0.5 && r.bottom > box.top && r.top < box.bottom)
      beside = Math.max(beside, r.right)
  }
  if (beside > -Infinity) {
    item.style.setProperty('--wp-new-at', `${Math.max(3, (left - beside + 3) / 2)}px`)
    if (frame) item.style.setProperty('--wp-new-cover', getComputedStyle(frame).backgroundColor)
    else item.style.removeProperty('--wp-new-cover')
    return
  }
  if (!frame) {
    const base = parseFloat(getComputedStyle(item).getPropertyValue('--wp-new-base')) || 14
    item.style.setProperty('--wp-new-at', `${base + left - block.getBoundingClientRect().left}px`)
    item.style.removeProperty('--wp-new-cover')
    return
  }
  const style = getComputedStyle(frame)
  const padding = parseFloat(style.paddingLeft) || 0
  // the bar in the middle of the frame's padding
  const bar = frame.getBoundingClientRect().left + (parseFloat(style.borderLeftWidth) || 0) + Math.max(0, (padding - 3) / 2)
  item.style.setProperty('--wp-new-at', `${Math.max(3, left - bar)}px`)
  item.style.setProperty('--wp-new-cover', style.backgroundColor)
}

const BAR_PLACE = ['--wp-new-at', '--wp-new-cover']

// what names an element, not what the reader sees of it: a form's name (by its place on the page, so
// a form put in above renames it) and its fields', ids, what a label is for, where a form sends
const IDENTITY = ['name', 'id', 'for', 'form', 'action', 'method', 'aria-controls', 'aria-labelledby', 'aria-describedby']

/**
 * Leave in `root` (a copy) only what the reader sees: not what names an element (IDENTITY), a hidden
 * field, the value a button or a choice sends, or an island's place among the render's islands (its
 * number, the count after its key); and not times. Times shown as "5m ago" are the page's, not the
 * server's: it writes their text and their title (the date in full) as time passes. Their moment is
 * left out too, as it changes when nothing else does: a page that only got older (stamp says
 * whether something was written again).
 */
function shown(root: Element) {
  for (const h of root.querySelectorAll('input[type=hidden]')) h.remove()
  for (const n of [root, ...root.querySelectorAll('*')]) {
    for (const a of IDENTITY) n.removeAttribute(a)
    if (n.matches('button, input[type=radio], input[type=checkbox]')) n.removeAttribute('value')
    // (its number, data-wp-island, signature leaves out already)
    const key = n.getAttribute('data-wp-key')
    if (key) n.setAttribute('data-wp-key', key.replace(/-\d+$/, ''))
  }
  for (const t of root.querySelectorAll('time[data-ts]')) {
    t.textContent = ''
    t.removeAttribute('title')
    t.removeAttribute('data-ts')
  }
  return root
}

/**
 * The latest moment the times in `root` show (0: none). Later than before, what shows them was
 * written again (a page's card on the overview, updated): news. Earlier, time passed: not news.
 */
function stamp(root: Element) {
  let t = 0
  for (const time of root.querySelectorAll('time[data-ts]'))
    if (!time.closest('[data-wp-quiet]')) t = Math.max(t, Number(time.getAttribute('data-ts')) || 0)
  return t
}

/** What an element shows: its content, not its own attributes, what only names it, the times in it or where bars are placed. */
function contentOf(el: Element) {
  const clone = el.cloneNode(true) as Element
  for (const { name } of [...clone.attributes]) clone.removeAttribute(name)
  for (const n of clone.querySelectorAll<HTMLElement>('[style]')) {
    for (const p of BAR_PLACE) n.style.removeProperty(p)
    if (!n.style.length) n.removeAttribute('style')
  }
  return signature(shown(clone))
}

/**
 * A live update patches `from` into `to`. A mark goes over with it only when what the element shows
 * stays the same: elements are reused for other content (an item patched into the next one, a form
 * moved by its id into another block), and a mark that went along marked content the reader had
 * seen. Dropped, the element is new again only if its new content is (trackUpdate).
 */
export function carryMark(from: HTMLElement, to: HTMLElement) {
  if (!from.classList.contains('wp-new')) return
  if (contentOf(from) !== contentOf(to)) {
    // the content it marked is unseen still, wherever it went (trackUpdate finds it)
    if (unseen.delete(from)) lost.push(markedAs.get(from) ?? contentOf(from))
    clearTimeout(timers.get(from))
    timers.delete(from)
    return
  }
  for (const c of MARKS) if (from.classList.contains(c)) to.classList.add(c)
  // where its bar is (placeBar), set inline: the new render has no style for it, and taken away
  // the bar jumps, or slides while it fades
  for (const p of BAR_PLACE) {
    const v = from.style.getPropertyValue(p)
    if (v && !to.style.getPropertyValue(p)) to.style.setProperty(p, v)
  }
}

// what each unseen mark marks (contentOf): unchanged while it is marked, as a mark goes along only
// with the same content (carryMark)
const markedAs = new WeakMap<Element, string>()
// marks an update took off content the reader had not seen: its element went, or was reused for
// other content (a form moved by its id into another's place); trackUpdate puts them back on it
let lost: string[] = []

function markNew(el: Element) {
  // a block that is quiet as a whole is never news
  if (el.matches('[data-wp-quiet]')) return
  el.classList.remove('wp-new-seen')
  el.classList.add('wp-new')
  placeBar(el)
  unseen.add(el)
  markedAs.set(el, contentOf(el))
  scheduleCheck()
}

/**
 * Something that changed in place, outside a page update (an agent's chat message, edited: it says
 * so with `wp-changed`): new until the reader has seen it, as a changed block is.
 */
export function markChanged(el: Element) {
  markNew(el)
  update()
}

// ---- navigator ---------------------------------------------------------------------------------

// the "new" pill, in the page's bar at the bottom right (cycle.ts): from one unseen block to the next, top to bottom;
// its ✕ counts everything new as seen. Their count is in the tab title.
let pill: Cycle | null = null

/** What is new and not seen yet, top to bottom. */
function unseenList(): HTMLElement[] {
  for (const el of unseen) if (!el.isConnected) unseen.delete(el)
  return ([...unseen] as HTMLElement[]).sort((a, b) => topOf(a) - topOf(b))
}

let raf = 0
function update() {
  cancelAnimationFrame(raf)
  raf = requestAnimationFrame(() => {
    pill?.refresh()
  })
}

/** Gone to as a link goes: below the header, lit up; what hides it shows it (a chat's message). */
function go(to: HTMLElement) {
  jumpTo(to)
}
const seeAll = () => {
  for (const el of [...unseen]) markSeen(el)
}
addEventListener('scroll', update, { passive: true })
addEventListener('resize', update)

// ---- entry points ------------------------------------------------------------------------------

/**
 * First render: the blocks the server lists as changed since the reader saw them (api.attention:
 * their versions) are new. On a first visit, or when so little is known that the page is
 * effectively a different one (a rewrite, say), it lists none (status.ts unseenVersions): marking
 * every block tells the reader nothing. Every other block is seen as it is now.
 */
export function trackInitial(main: HTMLElement, api: Api) {
  core = api
  pill = cycle('new', unseenList, go, { tone: 'alert', name: 'new', order: 1, onDismiss: seeAll })
  mainEl = main
  const changed = new Set(api.attention().flatMap(i => (i.kind === 'read' && isVersion(i.id) ? [i.id] : [])))
  for (const el of main.children) {
    const version = (el as HTMLElement).dataset.wpVersion
    if (version && changed.has(version)) markNew(el)
    // a block inside an element the page's HTML opened (see remember)
    else
      for (const inner of el.querySelectorAll<HTMLElement>('[data-wp-version]'))
        if (changed.has(inner.dataset.wpVersion!)) markNew(inner)
  }
  remember(main)
  update()
}

// ---- items --------------------------------------------------------------------------------------
// A list is often one block (the overview's pages, a long list on a page, a grid of cards): one item
// new in it would mark the whole of it. Items are a list's items, and the children of an element the
// server marks `data-wp-items` (a grid's cards, the overview's columns); they nest: a card is an item,
// the list in it holds items of its own. Each block and each item is judged by its own content: what
// it shows outside the items in it (its skeleton). In a block that changed, the items whose own
// content was not on the page before are what is new, and only they are marked, the outermost: a new
// card, not also each of its items. The block itself is marked when its own content is new and it
// holds nothing that was there before (a new list; a new grid, which shows nothing itself, has its
// cards marked), or when none of its items is new and something outside them changed. Content is
// what the reader sees of it (shown), not what names it nor its times. Items that only moved (sorted again, from one of its lists to another: a
// card going from one column of the overview to the next) or went are nothing new to show, and
// neither is an item that holds them: marking it for them marked what the reader had seen.

const ITEMS = 'li, [data-wp-items] > *'

/** The items in `root`, but those in something quiet. */
const itemsOf = (root: Element) => [...root.querySelectorAll(ITEMS)].filter(it => !it.closest('[data-wp-quiet]'))

/** What an element shows, to find it again after an update: its signature, and when it was written (stamp). */
type Look = { key: string; at: number }

/**
 * What `clone` (a copy of an element) shows: without its own attributes unless `own` (an item's are
 * its place in a sort, its name by its place), without where bars are placed, and only what the
 * reader sees (shown).
 */
function look(clone: Element, own: boolean): Look {
  if (!own) for (const { name } of [...clone.attributes]) clone.removeAttribute(name)
  for (const n of [clone, ...clone.querySelectorAll('[style]')] as HTMLElement[]) {
    for (const p of BAR_PLACE) n.style?.removeProperty(p)
    if (!n.getAttribute('style')) n.removeAttribute('style')
  }
  const at = stamp(clone)
  return { key: signature(shown(clone)), at }
}

/** A copy of `el` without the items in it, nor the lists and white space left of them. */
function bare(el: Element) {
  const clone = el.cloneNode(true) as Element
  for (const it of clone.querySelectorAll(ITEMS)) it.remove()
  for (const list of clone.querySelectorAll('ul, ol')) if (!list.children.length) list.remove()
  // and the white space that was between them, which counts them still
  const walk = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT)
  const blank: ChildNode[] = []
  while (walk.nextNode()) if (!walk.currentNode.textContent!.trim()) blank.push(walk.currentNode as ChildNode)
  for (const n of blank) n.remove()
  return clone
}

/** A block or an item without the items in it: what it shows itself. */
const skeleton = (el: Element, item: boolean) => look(bare(el), !item)
const itemLook = (it: Element) => skeleton(it, true)
/** A block without items, whole. */
const blockLook = (el: Element) => look(el.cloneNode(true) as Element, true)

/** Of each look, when each element that shows it was written. */
type Tally = Map<string, number[]>
const add = (tally: Tally, l: Look) => tally.set(l.key, [...(tally.get(l.key) ?? []), l.at])
/**
 * Take one of `l` from `tally`: whether it was there, written no later. One written later (its
 * time later than before) is the same thing written again, taken as the new one of it.
 */
const take = (tally: Tally, l: Look) => {
  const ats = tally.get(l.key)
  if (!ats?.length) return false
  const sorted = [...ats].sort((a, b) => a - b)
  const was = sorted.find(at => at >= l.at)
  ats.splice(ats.indexOf(was ?? sorted[sorted.length - 1]), 1)
  return was !== undefined
}
const copy = (tally: Tally): Tally => new Map([...tally].map(([k, v]) => [k, [...v]]))

/** What is on the page, by look (each item, each block's skeleton, each block without items): what the next update compares with. */
let itemsBefore: Tally = new Map()
let skeletonsBefore: Tally = new Map()
let blocksBefore: Tally = new Map()
let seenShowing = new Map<string, number>()
/** of each item's whole content (with the items in it), how many there are */
let wholeBefore = new Map<string, number>()
export function countItems(main: HTMLElement) {
  mainEl = main
  itemsBefore = new Map()
  skeletonsBefore = new Map()
  blocksBefore = new Map()
  wholeBefore = new Map()
  for (const it of itemsOf(main)) {
    add(itemsBefore, itemLook(it))
    const k = contentOf(it)
    wholeBefore.set(k, (wholeBefore.get(k) ?? 0) + 1)
  }
  for (const block of main.children)
    if (itemsOf(block).length) add(skeletonsBefore, skeleton(block, false))
    else add(blocksBefore, blockLook(block))
  // how many seen copies there are of what is marked and unseen: a mark the next update takes off
  // goes back only on a copy beyond those
  seenShowing = new Map()
  const pending = new Set([...unseen].map(el => markedAs.get(el)))
  if (pending.size)
    for (const el of [...main.children, ...itemsOf(main)]) {
      if ([...unseen].some(u => u.contains(el))) continue
      const k = contentOf(el)
      if (pending.has(k)) seenShowing.set(k, (seenShowing.get(k) ?? 0) + 1)
    }
}

/** The new items in a block that changed: the outermost ones, as what is new in a new item is new with it. */
function newItems(block: Element, fresh: Set<Element>) {
  const own = itemsOf(block).filter(it => fresh.has(it))
  return own.filter(it => !own.some(other => other !== it && other.contains(it)))
}

/**
 * Which of `its` (the items of the blocks that changed) are new: not on the page before by their
 * look. Items of one look are told apart by the rest of their content: those shown whole before
 * take the looks there were first (a card copied whose list was edited since: the copy is the new
 * one, not the card that kept its list).
 */
function freshItems(its: Element[], items: Tally, kept: Element[]) {
  const whole = new Map(wholeBefore)
  // the items of the blocks that did not change hold theirs first
  for (const it of kept) {
    const k = contentOf(it)
    whole.set(k, (whole.get(k) ?? 0) - 1)
  }
  const known = new Set(
    its.filter(it => {
      const k = contentOf(it)
      const n = whole.get(k) ?? 0
      if (n) whole.set(k, n - 1)
      return n > 0
    }),
  )
  const order = [...its.filter(it => known.has(it)), ...its.filter(it => !known.has(it))]
  return new Set(order.filter(it => !take(items, itemLook(it))))
}

/**
 * After a live update: blocks whose content was not on the page before are new, or in a list, the
 * items. The server's render says which blocks changed (their signatures), what the reader sees of
 * them (their looks) which of that is new.
 */
export function trackUpdate(main: HTMLElement, previous: string[], next: string[]) {
  const before = new Map<string, number>()
  for (const s of previous) before.set(s, (before.get(s) ?? 0) + 1)
  const items = copy(itemsBefore)
  const skeletons = copy(skeletonsBefore)
  const looks = copy(blocksBefore)
  const blocks = [...main.children]
  const changed = blocks.filter((_, i) => {
    const left = before.get(next[i]) ?? 0
    before.set(next[i], left - 1)
    return left <= 0
  })
  // the blocks that did not change hold their items and skeletons first: an item of a changed block
  // is new when there is one more of it than before, though an unchanged block further down holds
  // the one that was there
  for (const el of blocks) {
    if (changed.includes(el)) continue
    for (const it of itemsOf(el)) take(items, itemLook(it))
    if (itemsOf(el).length) take(skeletons, skeleton(el, false))
    else take(looks, blockLook(el))
  }
  const kept = blocks.filter(el => !changed.includes(el)).flatMap(itemsOf)
  const freshSet = freshItems(changed.flatMap(itemsOf), items, kept)
  const judged = changed.map(el => {
    const all = itemsOf(el)
    const fresh = all.length ? newItems(el, freshSet) : []
    return { el, all, fresh, whole: !!fresh.length && all.every(it => fresh.some(f => f.contains(it))), own: false }
  })
  // the blocks holding items that were there take their skeletons first: a new grid with the
  // skeleton of one further down (an empty grid of as many columns) is the new one of the two
  for (const j of [...judged.filter(j => !j.whole), ...judged.filter(j => j.whole)])
    if (j.all.length) j.own = !take(skeletons, skeleton(j.el, false))
  for (const { el, all, fresh, whole, own } of judged) {
    // a block without items: its content is what changed, unless the reader saw it as it is now
    // (only what names it changed: a form renamed, as one went in above it)
    if (!all.length) {
      if (!take(looks, blockLook(el))) markNew(el)
      continue
    }
    // a new block, nothing in it there before: the block (a new list); but when it shows nothing of
    // its own and its items are cards (a new grid), each card, on its own edge, as anywhere
    if (own && whole) {
      if (fresh.every(isCard) && !bare(el).textContent!.trim()) fresh.forEach(markNew)
      else markNew(el)
    } else if (fresh.length) fresh.forEach(markNew)
    // nothing new in its items: they moved or went, and the block is news only if it changed itself
    else if (own) markNew(el)
  }
  // a mark the update took off content the reader had not seen goes back on it, in a block that
  // changed: its element went or was reused for other content, and it is elsewhere now
  for (const el of [...unseen])
    if (!el.isConnected) {
      unseen.delete(el)
      const was = markedAs.get(el)
      if (was) lost.push(was)
    }
  if (lost.length) {
    // of each content, as many marked as there are copies beyond those the reader had seen: the
    // marked copy of a card edited, its seen original is still nothing new
    const showing = new Map<string, Element[]>()
    for (const el of [...blocks, ...itemsOf(main)]) {
      const k = contentOf(el)
      if (lost.includes(k)) showing.set(k, [...(showing.get(k) ?? []), el])
    }
    for (const k of new Set(lost)) {
      const els = showing.get(k) ?? []
      let room = Math.min(
        lost.filter(l => l === k).length,
        // less those marked unseen already (one seen, its mark fading, is a seen copy)
        els.length - (seenShowing.get(k) ?? 0) - els.filter(el => [...unseen].some(u => u.contains(el))).length,
      )
      // those in a block that changed first, where content moved to goes; then those in a block
      // that didn't: content the update moved into an element that showed it already (a paragraph
      // a heading's move took the place of) is in no block that changed, and is unseen all the same
      const inChanged = (el: Element) => changed.some(b => b.contains(el))
      for (const el of [...els.filter(inChanged), ...els.filter(el => !inChanged(el))]) {
        if (room <= 0) break
        if (el.closest('.wp-new')) continue
        markNew(el)
        room--
      }
    }
    lost = []
  }
  countItems(main)
  for (const el of unseen) placeBar(el)
  remember(main)
  update()
}
