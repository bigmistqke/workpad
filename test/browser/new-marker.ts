// What the "new" marker (fresh.ts, .wp-new in base.css) must hold to, checked in the page by the
// marker's fuzz test (new-marker-fuzz.test.ts) and its regression tests. Installed with
// page.addInitScript(probe): it runs in the page, so it uses nothing from this module's scope.
//
// - Watched every frame: while an element is marked, its bar is where it ends up (it fades in and
//   out, it never slides in); once unmarked, it has no shadow left. A card (a framed box: a border
//   on its left, rounded corners; or a window's row, data-wp-row, which the window clips) has its
//   bar on itself, on its left edge inside its border; other
//   elements have it beside them.
// - After an update (window.__wpProbe.check()): only what was not on the page before is marked
//   (or what was marked already, unchanged), and what is new is marked, it or what holds it; items
//   are a list's, a grid's cards and the overview's columns, and nest; a block or an item is marked
//   as a whole only when something outside its items changed, not when its items changed, moved
//   or went, a block that holds cards and shows nothing itself (a grid) never (its cards are), and
//   the overview's boards never, its columns only when new. Content is what the reader sees: not
//   what names an element (a form's name, which moves with its place), nor a time, unless it is
//   later than before (written again). The bar overlaps no other
//   element, stays in the frame it is in (a card, a column) and covers its gap in the colour of that
//   frame, or on a card, is inside it and nothing of it outside; marking doesn't change the
//   element's own box-shadow (a card's bar is laid over it, one shadow more) or its ::before and
//   ::after.
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import type { BrowserContextOptions, Page } from 'playwright'
import { createHub } from '../../src/hub.ts'
import { browser, project } from './project.ts'
import { upToDate } from '../fixture.ts'

export interface Probe {
  /** remember the page as it is now: what the next check compares with */
  snapshot(): void
  /** the problems with the marks since the snapshot (and those seen by the frame watcher) */
  check(): string[]
  /** the blocks' keys: they change when an update has been patched in */
  keys(): string
}

declare global {
  interface Window {
    __wpProbe: Probe
  }
}

export function probe() {
  const problems: string[] = []
  const everMarked = new Set<Element>()
  // the frame watcher says each element's problem once
  const told = new WeakSet<Element>()
  const tell = (el: Element, problem: string) => {
    if (told.has(el)) return
    told.add(el)
    problems.push(problem)
  }
  const main = () => document.getElementById('wp-main')!

  const describe = (el: Element) => {
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
    const cls = [...el.classList].filter(c => !c.startsWith('wp-new')).join('.')
    return `<${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}> "${text}"`
  }

  // what names an element, not what it shows: a form's name and its fields', ids, what a label is for
  const IDENTITY = ['name', 'id', 'for', 'form', 'action', 'method', 'aria-controls', 'aria-labelledby', 'aria-describedby']

  /**
   * What an element shows, as the server sent it: no marks, no inline style, nothing that only
   * names it (a form's name, which goes by its place on the page: one put in above renames it), no
   * hidden field, no value a button or a choice sends, no island's key (a form's chat island is keyed
   * by the form's name) and no times: a time's text, title and moment are not its content
   * (stamp says whether it was written again).
   */
  const norm = (el: Element, own = true) => {
    const clone = el.cloneNode(true) as Element
    if (!own) for (const { name } of [...clone.attributes]) clone.removeAttribute(name)
    for (const h of clone.querySelectorAll('input[type=hidden]')) h.remove()
    for (const n of [clone, ...clone.querySelectorAll('*')]) {
      n.classList.remove('wp-new', 'wp-new-seen', 'wp-new-card')
      if (!n.classList.length) n.removeAttribute('class')
      n.removeAttribute('style')
      n.removeAttribute('hidden')
      for (const a of IDENTITY) n.removeAttribute(a)
      if (n.matches('button, input[type=radio], input[type=checkbox]')) n.removeAttribute('value')
      for (const { name } of [...n.attributes])
        if (name.startsWith('data-wp-') && !['data-wp-quiet', 'data-wp-sort'].includes(name)) n.removeAttribute(name)
      if (n.getAttribute('role') === 'tab') n.removeAttribute('aria-selected'), n.removeAttribute('tabindex')
    }
    for (const t of clone.querySelectorAll('time'))
      (t.textContent = ''), t.removeAttribute('title'), t.removeAttribute('data-ts')
    for (const q of clone.querySelectorAll('[data-wp-quiet]')) q.remove()
    for (const i of clone.querySelectorAll('.wp-island')) i.replaceChildren()
    return clone.outerHTML
  }
  /**
   * The latest moment an element's times show (0: none): one later than before is the thing
   * written again, news; one earlier is time passing (the fuzz makes a file older for it), not news.
   */
  const stamp = (el: Element) => {
    let t = 0
    for (const time of el.querySelectorAll('time[data-ts]'))
      if (!time.closest('[data-wp-quiet]')) t = Math.max(t, Number(time.getAttribute('data-ts')) || 0)
    return t
  }
  // an item: a list's, a grid's card, a child of a container the server says holds items (the
  // overview's boards: their columns); items nest (a card is one, the list in it has its own)
  const ITEMS = 'li, .wp-grid > *, [data-wp-items] > *'
  const items = (root: Element) => [...root.querySelectorAll(ITEMS)].filter(li => !li.closest('[data-wp-quiet]'))
  const isItem = (el: Element) => el.parentElement !== main() && el.matches(ITEMS)
  /** of each content, the stamps of the elements that show it */
  type Tally = Map<string, number[]>
  const tally = (list: [string, number][]): Tally => {
    const m: Tally = new Map()
    for (const [s, t] of list) m.set(s, [...(m.get(s) ?? []), t])
    return m
  }
  /** how many of `now` are new against `was`: not paired with one there before at least as late */
  const unpaired = (now: number[] = [], was: number[] = []) => {
    const n = [...now].sort((a, b) => b - a)
    const w = [...was].sort((a, b) => b - a)
    let j = 0
    let fresh = 0
    for (const t of n) {
      if (j < w.length && w[j] >= t) j++
      else fresh++
    }
    return fresh
  }

  /** `el` without the items in it */
  const bare = (el: Element) => {
    const clone = el.cloneNode(true) as Element
    for (const it of clone.querySelectorAll(ITEMS)) it.remove()
    for (const l of clone.querySelectorAll('ul, ol')) if (!l.children.length) l.remove()
    return clone
  }
  /**
   * A block or an item without the items in it: what a change outside them changes. An item's own
   * attributes (its place) are not its content.
   */
  const skeleton = (el: Element) =>
    // the white space between items: lists of 1 and of 3 items have one skeleton
    norm(bare(el), !isItem(el)).replace(/>\s+</g, '><')
  /** the blocks and items that hold items, by skeleton */
  const skeletons = (m: Element) =>
    tally(
      [...[...m.children].filter(c => items(c).length), ...items(m)].map(el => [skeleton(el), stamp(bare(el))]),
    )

  let before = {
    blocks: new Map() as Tally,
    items: new Map() as Tally,
    marked: new Map<Element, string>(),
    /** marked and not yet seen at the snapshot, with what it showed */
    unseen: [] as (readonly [Element, string])[],
    skeletons: new Map() as Tally,
    columns: [] as string[],
  }

  // ---- the bar's geometry ----
  const px = (v: string) => parseFloat(v) || 0
  const at = (el: Element) => px(getComputedStyle(el).getPropertyValue('--wp-new-at'))
  /** how wide the bar is (base.css --wp-new-width) */
  const barWidth = () => px(getComputedStyle(document.documentElement).getPropertyValue('--wp-new-width'))
  /** a computed box-shadow's shadows: colour and x offset each */
  const shadows = (v: string) =>
    v === 'none'
      ? []
      : v.split(/,(?![^(]*\))/).map(s => {
          const color = s.match(/(rgba?|color)\([^)]*\)/)?.[0] ?? ''
          const nums = s.replace(color, '').match(/-?[\d.]+px/g) ?? []
          return { color, x: px(nums[0] ?? '0'), inset: /inset/.test(s) }
        })
  const transparent = (c: string) => !c || c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c)
  const bgOf = (el: Element) => getComputedStyle(el).backgroundColor
  /** a card: a framed box of its own, a border on its left and rounded corners; or a window's row */
  const framed = (el: Element) => {
    if (el.hasAttribute('data-wp-row')) return true
    const s = getComputedStyle(el)
    return px(s.borderLeftWidth) > 0 && px(s.borderTopLeftRadius) > 0
  }
  /** a card's bar: an inset shadow the bar's width from its left edge */
  const onCard = (l: ReturnType<typeof shadows>) => l.filter(s => s.inset && Math.abs(s.x - barWidth()) < 0.5)

  // every frame: a marked element's bar is where it ends; an unmarked one has none
  const watch = () => {
    for (const el of main()?.querySelectorAll('.wp-new') ?? []) everMarked.add(el)
    for (const el of everMarked) {
      if (!el.isConnected) {
        everMarked.delete(el)
        continue
      }
      const all = shadows(getComputedStyle(el).boxShadow)
      // what shows outside it (a card's fallback for --wp-shadow is a transparent one)
      const s = all.filter(s => !s.inset && !transparent(s.color))
      if (el.classList.contains('wp-new') && el.classList.contains('wp-new-card')) {
        if (s.length) tell(el, `the card ${describe(el)} has a bar outside it, at x ${s.map(s => s.x).join(', ')}`)
        if (onCard(all).length !== 1) tell(el, `the card ${describe(el)} has no bar on its edge: ${getComputedStyle(el).boxShadow}`)
      } else if (el.classList.contains('wp-new')) {
        // both shadows, transparent ones too: the red one is while it fades in
        const a = at(el)
        const xs = all.filter(s => !s.inset).map(s => s.x).sort((p, q) => p - q)
        const want = [-a, barWidth() - a]
        if (xs.length !== 2 || Math.abs(xs[0] - want[0]) > 0.5 || Math.abs(xs[1] - want[1]) > 0.5)
          tell(el, `the bar of ${describe(el)} moves: its shadows at x ${xs.join(', ')}, not at ${want.join(', ')}`)
      } else if (s.length || onCard(all).length)
        tell(el, `${describe(el)}, no longer marked, still has a shadow: ${getComputedStyle(el).boxShadow}`)
    }
    requestAnimationFrame(watch)
  }
  requestAnimationFrame(watch)

  // what was marked since the snapshot: a mark can be seen and gone before a slow check looks
  let markedSince = new Set<Element>()
  // and a mark taken away before it was seen, though what it marked is still there unchanged
  const markedAs = new Map<Element, string>()
  // marked elements the reader saw (the mark fading); an element reused for other content and
  // marked for it is unseen again (the snapshot forgets it)
  const seenOnce = new WeakSet<Element>()
  new MutationObserver(records => {
    for (const r of records) {
      const el = r.target as Element
      if (!el.classList) continue
      if (el.classList.contains('wp-new-seen')) seenOnce.add(el)
      if (el.classList.contains('wp-new')) {
        markedSince.add(el)
        if (!markedAs.has(el)) markedAs.set(el, norm(el, !isItem(el)))
      } else if (markedAs.has(el)) {
        if (!seenOnce.has(el) && el.isConnected && markedAs.get(el) === norm(el, !isItem(el)))
          problems.push(`${describe(el)} lost its mark before it was seen, though it did not change`)
        markedAs.delete(el)
      }
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] })

  /** Is `el` shown (not in a hidden board or column)? */
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0
  }

  function geometry(el: Element) {
    const r = el.getBoundingClientRect()
    const card = framed(el)
    if (card !== el.classList.contains('wp-new-card'))
      problems.push(`${describe(el)} is ${card ? '' : 'not '}a card, but its bar is ${card ? 'beside' : 'on'} it`)
    const a = at(el)
    if (!card && a < barWidth()) problems.push(`the bar of ${describe(el)} is on the element itself (--wp-new-at ${a}px)`)
    // a card's: inside its left border; another's: --wp-new-at left of it
    const edge = r.left + px(getComputedStyle(el).borderLeftWidth)
    const bar = card
      ? { left: edge, right: edge + barWidth(), top: r.top, bottom: r.bottom }
      : { left: r.left - a, right: r.left, top: r.top, bottom: r.bottom }
    const overlaps = (o: DOMRect) =>
      Math.min(o.right, bar.right) - Math.max(o.left, bar.left) > 0.5 &&
      Math.min(o.bottom, bar.bottom) - Math.max(o.top, bar.top) > 0.5
    for (const other of main().querySelectorAll('*')) {
      if (other === el || other.contains(el) || el.contains(other) || !shown(other)) continue
      if (getComputedStyle(other).visibility === 'hidden') continue
      if (overlaps(other.getBoundingClientRect()))
        problems.push(`the bar of ${describe(el)} covers ${describe(other)}`)
    }
    // the frame it is in: the nearest box around it with a background of its own
    let frame: Element | null = el.parentElement
    while (frame && frame !== main() && transparent(bgOf(frame))) frame = frame.parentElement
    const cover = shadows(getComputedStyle(el).boxShadow).find(s => !s.inset && Math.abs(s.x - (barWidth() - a)) < 0.5)?.color
    if (card) {
      // on the card, in it: no shadow outside it (no cover, no bar beside it)
      const outside = shadows(getComputedStyle(el).boxShadow).filter(s => !s.inset && !transparent(s.color))
      if (outside.length) problems.push(`the card ${describe(el)} has a shadow outside it: ${getComputedStyle(el).boxShadow}`)
    } else if (frame && frame !== main()) {
      const f = frame.getBoundingClientRect()
      const cs = getComputedStyle(frame)
      const inner = f.left + px(cs.borderLeftWidth)
      if (bar.left < inner - 0.5)
        problems.push(`the bar of ${describe(el)} leaves its frame ${describe(frame)} (${(inner - bar.left).toFixed(1)}px)`)
      if (cover && cover !== bgOf(frame))
        problems.push(`the bar of ${describe(el)} covers its frame ${describe(frame)} in ${cover}, not its ${bgOf(frame)}`)
    }
  }

  /** The marker leaves the element's own box-shadow, ::before and ::after as they are. */
  function ownLook(el: HTMLElement) {
    const look = () => {
      const s = getComputedStyle(el)
      const pseudo = (p: string) => {
        const c = getComputedStyle(el, p)
        return [c.content, c.position, c.left, c.right, c.top, c.width, c.height, c.boxShadow, c.borderLeft].join('|')
      }
      return { shadows: shadows(s.boxShadow), before: pseudo('::before'), after: pseudo('::after') }
    }
    const { transition, animation } = el.style
    el.style.transition = 'none'
    el.style.animation = 'none'
    const classes = ['wp-new', 'wp-new-seen'].filter(c => el.classList.contains(c))
    const marked = look()
    el.classList.remove(...classes)
    const plain = look()
    el.classList.add(...classes)
    getComputedStyle(el).boxShadow // the marked style again, before transitions come back
    el.style.transition = transition
    el.style.animation = animation
    if (marked.before !== plain.before) problems.push(`marking ${describe(el)} changes its ::before`)
    if (marked.after !== plain.after) problems.push(`marking ${describe(el)} changes its ::after`)
    const key = (l: { x: number; color: string; inset: boolean }[]) => l.map(s => `${s.inset}${s.x}${s.color}`)
    const kept = key(plain.shadows).every(k => key(marked.shadows).includes(k))
    if (!kept) problems.push(`marking ${describe(el)} hides its own box-shadow`)
    // a card's bar is one shadow more, the only one that shows besides its own
    if (el.classList.contains('wp-new-card') && !el.classList.contains('wp-new-seen')) {
      const extra = marked.shadows.filter(s => !key(plain.shadows).includes(key([s])[0]) && !transparent(s.color))
      if (extra.length !== 1 || onCard(extra).length !== 1)
        problems.push(`marking the card ${describe(el)} adds ${extra.length} shadows, not its bar alone`)
    }
  }

  const self: Probe = {
    keys: () => [...main().children].map(c => (c as HTMLElement).dataset.wpBlock ?? '').join(' '),
    snapshot() {
      markedSince = new Set()
      for (const el of document.querySelectorAll('.wp-new:not(.wp-new-seen)')) seenOnce.delete(el)
      // what each mark marks now: an update can reuse a marked element for other content and mark
      // it for that, its class never off for the observer to see
      for (const el of document.querySelectorAll('#wp-main .wp-new')) markedAs.set(el, norm(el, !isItem(el)))
      const m = main()
      before = {
        blocks: tally([...m.children].map(c => [norm(c), stamp(c)])),
        items: tally(items(m).map(li => [norm(li, false), stamp(li)])),
        marked: new Map([...m.querySelectorAll('.wp-new')].map(el => [el, norm(el, !isItem(el))])),
        unseen: [...m.querySelectorAll('.wp-new:not(.wp-new-seen)')].map(el => [el, norm(el, !isItem(el))] as const),
        skeletons: skeletons(m),
        columns: [...m.querySelectorAll('.wp-board-column h2')].map(h => h.textContent ?? ''),
      }
    },
    check() {
      const m = main()
      const blocks = tally([...m.children].map(c => [norm(c), stamp(c)]))
      const its = tally(items(m).map(li => [norm(li, false), stamp(li)]))
      const key = (el: Element) => norm(el, !isItem(el))
      /**
       * how many of `el`'s content are new: more of it than before (an item twice that was once: one
       * new), or written again (its time later than before)
       */
      const surplus = (el: Element) => {
        const n = key(el)
        const [now, was] = isItem(el) ? [its, before.items] : [blocks, before.blocks]
        return unpaired(now.get(n), was.get(n))
      }
      const skels = skeletons(m)
      /** how many of `el`'s skeleton are new: its own content, outside its items, is */
      const skeletonSurplus = (el: Element) => {
        const n = skeleton(el)
        return unpaired(skels.get(n), before.skeletons.get(n))
      }
      /** the outermost items in `el` */
      const outer = (el: Element) => {
        const all = items(el)
        return all.filter(it => !all.some(o => o !== it && o.contains(it)))
      }
      // marked before and unchanged: still unseen, rightly marked
      const kept = (el: Element) => before.marked.get(el) === key(el)
      const marked = [...m.querySelectorAll('.wp-new')]
      const newlyMarked = marked.filter(el => !kept(el))
      for (const el of newlyMarked) {
        // the overview: its news is in its cards, the board as a whole is everything
        if (el.matches('.wp-board')) problems.push(`the whole ${describe(el)} is marked new`)
        // a column of it only when it is new: not for a card coming or going
        // (or one new and not yet seen, its mark gone along with it into another element)
        const carried = before.unseen.some(([u, k]) => k === key(el) && !seenOnce.has(u))
        if (el.matches('.wp-board-column') && !carried && before.columns.includes(el.querySelector('h2')?.textContent ?? ''))
          problems.push(`the column ${describe(el)} is marked new, but it was there before`)
        // a block or an item (a card) marked as a whole: something in it outside its items changed;
        // not when its items only changed, moved (in it, or from one of its lists to another) or went
        if (items(el).length && surplus(el) && !skeletonSurplus(el))
          problems.push(`${describe(el)} is marked new as a whole, but only its items changed, moved or went`)
        // what holds cards and shows nothing itself (a grid): its cards are marked, each on its own edge
        const cards = outer(el)
        if (cards.length && cards.every(framed) && !(bare(el).textContent ?? '').trim())
          problems.push(`${describe(el)} is marked new as a whole, not each of its cards`)
      }
      // of each content, no more marked than there are more of it than before: only what is new
      const groups = new Map<string, Element[]>()
      for (const el of [...items(m), ...m.children]) {
        const k = `${el.tagName} ${key(el)}`
        groups.set(k, [...(groups.get(k) ?? []), el])
      }
      for (const group of groups.values()) {
        const newly = group.filter(el => newlyMarked.includes(el)).length
        // a mark on content not yet seen goes along with it, into another element
        const k = key(group[0])
        const carried = before.unseen.filter(([el, was]) => was === k && !seenOnce.has(el) && !group.includes(el)).length
        if (newly > surplus(group[0]) + carried)
          problems.push(`${describe(group[0])} is marked new, but it was on the page before`)
      }
      // and what is new is marked, it or what it is in: a block without items when its content is
      // new, an item when its own content is (outside the items in it)
      const covered = (el: Element) => {
        for (let p: Element | null = el; p && p !== m; p = p.parentElement)
          if (marked.includes(p) || markedSince.has(p)) return true
        return false
      }
      const required = new Map<string, Element[]>()
      for (const el of [...items(m), ...[...m.children].filter(c => !items(c).length)]) {
        if (el.closest('[data-wp-quiet]')) continue
        const k = isItem(el) ? `item ${skeleton(el)}` : `block ${key(el)}`
        required.set(k, [...(required.get(k) ?? []), el])
      }
      for (const group of required.values()) {
        const extra = isItem(group[0]) ? skeletonSurplus(group[0]) : surplus(group[0])
        const marks = group.filter(covered).length
        if (marks < Math.min(extra, group.length))
          problems.push(`${describe(group[0])} is new, but not marked (${marks} of ${extra} more copies)`)
      }
      // what was marked and not yet seen stays marked while it is on the page, wherever the update
      // put it (its element reused for something else, it in another): of each content, as many
      // marked as are shown beyond the copies the reader had seen
      const shows = new Map<string, Element[]>()
      for (const el of [...items(m), ...m.children]) shows.set(key(el), [...(shows.get(key(el)) ?? []), el])
      const unseenOf = new Map<string, { all: number; unseen: number }>()
      for (const [el, k] of before.unseen) {
        const u = unseenOf.get(k) ?? { all: 0, unseen: 0 }
        u.all++
        if (!seenOnce.has(el)) u.unseen++
        unseenOf.set(k, u)
      }
      for (const [k, u] of unseenOf) {
        const now = shows.get(k) ?? []
        const seen = (before.blocks.get(k) ?? before.items.get(k) ?? []).length - u.all
        const want = Math.min(u.unseen, now.length - seen)
        if (now.filter(covered).length < want) problems.push(`${describe(now[0])} lost its mark, though it was not seen`)
      }
      for (const el of m.querySelectorAll<HTMLElement>('.wp-new')) {
        if (!shown(el)) continue
        geometry(el)
        if (!before.marked.has(el)) ownLook(el)
      }
      return problems.splice(0)
    },
  }
  window.__wpProbe = self
}

/** Wait until the page has patched in an update: its blocks' keys are no longer `keys`. */
export async function updated(page: Page, keys: string, timeout = 8000) {
  await page.waitForFunction(k => window.__wpProbe.keys() !== k, keys, { timeout, polling: 20 })
}

// ---- a page ------------------------------------------------------------------------------------

export type Card = { form: boolean; title: string; body: string; list: string[] }
export type Block =
  | { k: 'h'; text: string }
  | { k: 'p'; text: string }
  | { k: 'list'; items: string[] }
  | { k: 'grid'; cols: number; cards: Card[] }

/** An edit, as data: what it does to the page, with numbers that pick what (taken modulo what is there). */
export type PageEdit = { op: string; a: number; b: number; text: string; kind?: string }

export function markdown(blocks: Block[]) {
  let form = 0
  const card = (c: Card) => {
    const list = c.list.length ? `\n\n${c.list.map(i => `- ${i}`).join('\n')}` : ''
    return c.form
      ? `:::form[${c.title}]{name=f${++form}}\n${c.body}${list}\n\n:button[Go]\n:::`
      : `:::item[${c.title}]\n${c.body}${list}\n:::`
  }
  return (
    '# Fuzzed\n\n' +
    blocks
      .map(b =>
        b.k === 'h'
          ? `## ${b.text}`
          : b.k === 'p'
            ? b.text
            : b.k === 'list'
              ? b.items.map(i => `- ${i}`).join('\n')
              : `::::grid{cols=${b.cols}}\n${b.cards.map(card).join('\n\n')}\n::::`,
      )
      .join('\n\n') +
    '\n'
  )
}

export const WORDS = ['alpha', 'bravo', 'delta', 'echo', 'kilo', 'lima', 'oscar', 'tango', 'zulu']

function newBlock(kind: string, text: (n?: number) => string, a: number): Block {
  if (kind === 'h') return { k: 'h', text: text() }
  if (kind === 'p') return { k: 'p', text: text() }
  if (kind === 'list') return { k: 'list', items: [text(), text(), text()].slice(0, 1 + (a % 3)) }
  return {
    k: 'grid',
    cols: 2 + (a % 2),
    cards: [0, 1, 2].slice(0, 2 + (a % 2)).map(i => newCard(text, a + i)),
  }
}
function newCard(text: () => string, a: number): Card {
  return { form: a % 3 === 0, title: text(), body: text(), list: a % 2 ? [text(), text()] : [] }
}

/** A block in a line: what it is and how it starts. */
function blockName(b: Block) {
  return b.k === 'h'
    ? `heading '${b.text}'`
    : b.k === 'p'
      ? `paragraph '${b.text}'`
      : b.k === 'list'
        ? `list of ${b.items.length} ('${b.items[0]}', …)`
        : `grid of ${b.cards.length} cards ('${b.cards[0]?.title}', …)`
}
const cardName = (c: Card) => `${c.form ? 'form card' : 'card'} '${c.title}'`

/**
 * Apply an edit to the blocks: what it did, in a line a person reads ("inserted card 'kilo 3' at 2
 * in grid 1"), or false when there is nothing for it to act on. Places count from 1.
 */
export function applyPageEdit(blocks: Block[], e: PageEdit): string | false {
  let n = 0
  const text = () => `${e.text}${n++ ? n : ''}`
  const lists = blocks.filter(b => b.k === 'list') as Extract<Block, { k: 'list' }>[]
  const grids = blocks.filter(b => b.k === 'grid') as Extract<Block, { k: 'grid' }>[]
  const texts = blocks.filter(b => b.k === 'h' || b.k === 'p') as Extract<Block, { k: 'h' | 'p' }>[]
  const cardLists = grids.flatMap(g => g.cards.filter(c => c.list.length))
  const swap = <T>(l: T[], i: number, j: number) => ([l[i], l[j]] = [l[j], l[i]])
  const list = (l: (typeof lists)[number]) => `list ${lists.indexOf(l) + 1}`
  const grid = (g: (typeof grids)[number]) => `grid ${grids.indexOf(g) + 1}`
  switch (e.op) {
    case 'insert-block': {
      const at = e.a % (blocks.length + 1)
      const b = newBlock(e.kind!, text, e.b)
      blocks.splice(at, 0, b)
      return `inserted a ${blockName(b)} as block ${at + 1}`
    }
    case 'remove-block': {
      if (blocks.length < 2) return false
      const at = e.a % blocks.length
      const [b] = blocks.splice(at, 1)
      return `removed block ${at + 1}, the ${blockName(b)}`
    }
    case 'move-block': {
      if (blocks.length < 2) return false
      const from = e.a % blocks.length
      const [b] = blocks.splice(from, 1)
      const to = e.b % (blocks.length + 1)
      blocks.splice(to, 0, b)
      return `moved block ${from + 1}, the ${blockName(b)}, to ${to + 1}`
    }
    case 'edit-text': {
      if (!texts.length) return false
      const t = texts[e.a % texts.length]
      const was = t.text
      t.text = text()
      return `changed the ${t.k === 'h' ? 'heading' : 'paragraph'} '${was}' to '${t.text}'`
    }
    case 'list-insert': {
      if (!lists.length) return false
      const l = lists[e.a % lists.length]
      const at = e.b % (l.items.length + 1)
      l.items.splice(at, 0, text())
      return `inserted item '${l.items[at]}' at ${at + 1} in ${list(l)}`
    }
    case 'list-remove': {
      const l = lists.filter(l => l.items.length > 1)[e.a % Math.max(1, lists.length)]
      if (!l) return false
      const at = e.b % l.items.length
      const [it] = l.items.splice(at, 1)
      return `removed item ${at + 1} '${it}' from ${list(l)}`
    }
    case 'list-edit': {
      if (!lists.length) return false
      const l = lists[e.a % lists.length]
      const at = e.b % l.items.length
      const was = l.items[at]
      l.items[at] = text()
      return `changed item ${at + 1} of ${list(l)} from '${was}' to '${l.items[at]}'`
    }
    case 'list-dup': {
      // an item again: the same content twice in the list
      if (!lists.length) return false
      const l = lists[e.a % lists.length]
      const at = e.b % (l.items.length + 1)
      l.items.splice(at, 0, l.items[e.b % l.items.length])
      return `inserted a copy of item '${l.items[at]}' at ${at + 1} in ${list(l)}`
    }
    case 'block-dup': {
      if (!blocks.length) return false
      const from = e.a % blocks.length
      const at = e.b % (blocks.length + 1)
      blocks.splice(at, 0, structuredClone(blocks[from]))
      return `inserted a copy of block ${from + 1}, the ${blockName(blocks[at])}, as block ${at + 1}`
    }
    case 'list-swap': {
      const l = lists.filter(l => l.items.length > 1)[e.a % Math.max(1, lists.length)]
      if (!l) return false
      const i = e.b % l.items.length
      const j = (i + 1) % l.items.length
      swap(l.items, i, j)
      return `swapped items ${i + 1} and ${j + 1} of ${list(l)} ('${l.items[j]}', '${l.items[i]}')`
    }
    case 'card-insert': {
      if (!grids.length) return false
      const g = grids[e.a % grids.length]
      const at = e.b % (g.cards.length + 1)
      g.cards.splice(at, 0, newCard(text, e.b))
      return `inserted ${cardName(g.cards[at])} at ${at + 1} in ${grid(g)}`
    }
    case 'card-remove': {
      const g = grids.filter(g => g.cards.length > 1)[e.a % Math.max(1, grids.length)]
      if (!g) return false
      const at = e.b % g.cards.length
      const [c] = g.cards.splice(at, 1)
      return `removed ${cardName(c)}, card ${at + 1} of ${grid(g)}`
    }
    case 'card-dup': {
      // a card again: the same content twice in the grid
      const g = grids[e.a % Math.max(1, grids.length)]
      if (!g) return false
      const at = e.b % (g.cards.length + 1)
      g.cards.splice(at, 0, structuredClone(g.cards[e.b % g.cards.length]))
      return `inserted a copy of ${cardName(g.cards[at])} at ${at + 1} in ${grid(g)}`
    }
    case 'card-swap': {
      const g = grids[e.a % Math.max(1, grids.length)]
      if (!g || g.cards.length < 2) return false
      const i = e.b % g.cards.length
      const j = (i + 1) % g.cards.length
      swap(g.cards, i, j)
      return `swapped cards ${i + 1} and ${j + 1} of ${grid(g)} ('${g.cards[j].title}', '${g.cards[i].title}')`
    }
    case 'card-title':
    case 'card-body': {
      const cards = grids.flatMap(g => g.cards)
      if (!cards.length) return false
      const c = cards[(e.a + e.b) % cards.length]
      const where = `${cardName(c)} of ${grid(grids.find(g => g.cards.includes(c))!)}`
      if (e.op === 'card-title') {
        c.title = text()
        return `retitled the ${where} to '${c.title}'`
      }
      c.body = text()
      return `changed the body of the ${where} to '${c.body}'`
    }
    case 'card-list-insert':
    case 'card-list-edit': {
      if (!cardLists.length) return false
      const c = cardLists[e.a % cardLists.length]
      const where = `${cardName(c)} of ${grid(grids.find(g => g.cards.includes(c))!)}`
      if (e.op === 'card-list-insert') {
        const at = e.b % (c.list.length + 1)
        c.list.splice(at, 0, text())
        return `inserted item '${c.list[at]}' at ${at + 1} in the list of the ${where}`
      }
      const at = e.b % c.list.length
      const was = c.list[at]
      c.list[at] = text()
      return `changed item ${at + 1} of the list of the ${where} from '${was}' to '${c.list[at]}'`
    }
  }
  return false
}

export const PAGE_OPS = [
  'insert-block',
  'remove-block',
  'move-block',
  'edit-text',
  'list-insert',
  'list-remove',
  'list-edit',
  'list-swap',
  'card-insert',
  'card-remove',
  'card-swap',
  'card-dup',
  'card-title',
  'card-body',
  'card-list-insert',
  'card-list-edit',
  'list-dup',
  'block-dup',
]

export const START: Block[] = [
  { k: 'h', text: 'Start' },
  { k: 'p', text: 'An opening paragraph.' },
  { k: 'list', items: ['first item', 'second item', 'third item'] },
  {
    k: 'grid',
    cols: 2,
    cards: [
      { form: false, title: 'Card one', body: 'Body one.', list: ['one a', 'one b'] },
      { form: false, title: 'Card two', body: 'Body two.', list: ['two a', 'two b'] },
    ],
  },
  { k: 'h', text: 'Forms' },
  {
    k: 'grid',
    cols: 3,
    cards: [
      { form: true, title: 'Form one', body: 'Pick one.', list: [] },
      { form: true, title: 'Form two', body: 'Pick two.', list: ['two x', 'two y'] },
      { form: true, title: 'Form three', body: 'Pick three.', list: [] },
    ],
  },
]

/**
 * Watching a run from outside (the gallery, new-marker-gallery.ts): told of the page before it is
 * opened and around each edit. A watched run goes on past a step that fails.
 */
export interface Watch {
  /** the browser's window: its colour scheme, its pixel density */
  context?: BrowserContextOptions
  /** the page, before it is first opened: for init scripts */
  open?(page: Page): Promise<void>
  /** before the edit is written: `what` it does, in words */
  before?(page: Page, step: number, what: string): Promise<void>
  /** after it was patched in and checked: the probe's problems (none: it passed) */
  after?(page: Page, step: number, what: string, problems: string[]): Promise<void>
}

/** A page, opened in a browser with the probe; `steps` edits written to it, checked after each. */
export async function runPage(edits: PageEdit[], start: Block[] = START, width = 1300, watch?: Watch) {
  const blocks = structuredClone(start)
  const proj = await project({ pages: { p: markdown(blocks) } })
  const { browser: b, page } = await browser(watch?.context)
  try {
    await page.addInitScript(probe)
    await watch?.open?.(page)
    await page.setViewportSize({ width, height: 1600 })
    await page.goto(proj.url('p'))
    await page.waitForSelector('#wp-main h1')
    for (let i = 0; i < edits.length; i++) {
      const before = markdown(blocks)
      const what = applyPageEdit(blocks, edits[i])
      if (!what || markdown(blocks) === before) continue
      await watch?.before?.(page, i, what)
      const problems = await step(page, () => proj.page('p', markdown(blocks)))
      await watch?.after?.(page, i, what, problems)
      if (problems.length && !watch) return { step: i, problems }
    }
    return null
  } finally {
    await b.close()
    await proj.close()
  }
}

/** Snapshot the page, make a change, wait until it is patched in, and check the marks. */
async function step(page: Page, change: () => void) {
  await page.evaluate(() => window.__wpProbe.snapshot())
  const keys = await page.evaluate(() => window.__wpProbe.keys())
  change()
  await updated(page, keys)
  // let the frame watcher see a few frames of the marks' transitions, and a second render that
  // often follows (the overview renders again for the events and listeners it shows)
  await page.evaluate(() => new Promise(r => setTimeout(r, 250)))
  return page.evaluate(() => window.__wpProbe.check())
}

// ---- the edits of a run, from a seed -----------------------------------------------------------

/** mulberry32: a small seeded generator */
export function rng(seed: number) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (n: number) => Math.floor(next() * n)
  return { int, pick: <T>(list: readonly T[]): T => list[int(list.length)], chance: (p: number) => next() < p }
}
export type Rng = ReturnType<typeof rng>

export function makePageEdits(r: Rng, n: number): PageEdit[] {
  let id = 0
  return Array.from({ length: n }, () => ({
    op: r.pick(PAGE_OPS),
    a: r.int(1000),
    b: r.int(1000),
    text: `${r.pick(WORDS)} ${++id}`,
    kind: r.pick(['h', 'p', 'list', 'grid']),
  }))
}

export function makeBoardEdits(r: Rng, n: number): BoardEdit[] {
  let id = 0
  return Array.from({ length: n }, () => ({
    op: r.pick(['add', 'retitle', 'age', 'touch', 'ask', 'remove']),
    project: r.int(3),
    page: r.int(1000),
    text: `${r.pick(WORDS)} ${++id}`,
  }))
}

/** A fuzz run's width of the window, from its seed: wide, the article's, a phone's. */
export const widthOf = (seed: number) => rng(seed + 1).pick([1300, 900, 480])
/** A fuzz run's columns of the overview, from its seed. */
export const viewOf = (seed: number) => rng(seed + 2).pick(['state', 'project'] as const)

// ---- the overview ------------------------------------------------------------------------------

/** An edit of the overview: a page of a project written, aged, given a question, or removed. */
export type BoardEdit = { op: string; project: number; page: number; text: string }

const QUESTION = `\n\n:::form{name=pick}\n:radio[A]{name=x} :radio[B]{name=x}\n:::\n`

export async function runBoard(edits: BoardEdit[], view: 'state' | 'project' = 'state', width = 1300, watch?: Watch) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-fuzz-')))
  const pages = new Map<string, { title: string; hoursAgo: number; question: boolean }>()
  const file = (key: string) => {
    const [proj, name] = key.split('/')
    return path.join(root, 'jobs', proj, '.workpad', 'pads', `${name}.md`)
  }
  const write = (key: string) => {
    const p = pages.get(key)!
    const f = file(key)
    upToDate(path.join(root, 'jobs', key.split('/')[0]!))
    fs.mkdirSync(path.dirname(f), { recursive: true })
    // written whole, its time set, then put in place: the server never reads it half done
    const tmp = path.join(root, 'tmp.md')
    fs.writeFileSync(tmp, `# ${p.title}\n${p.question ? QUESTION : ''}`)
    const when = new Date(Date.now() - p.hoursAgo * 3_600_000)
    fs.utimesSync(tmp, when, when)
    fs.renameSync(tmp, f)
  }
  const start: [string, number][] = [
    ['one/a', 0],
    ['one/b', 5],
    ['two/c', 1],
    ['two/d', 8],
    ['three/e', 6],
  ]
  for (const [key, hoursAgo] of start) {
    pages.set(key, { title: `Page ${key}`, hoursAgo, question: false })
    write(key)
  }
  const machine = path.join(root, 'machine')
  fs.mkdirSync(machine)
  fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ root: { include: ['~/jobs/*'] } }))
  const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
  const server = http.createServer((req, res) => void hub.handle(req, res))
  server.on('upgrade', (req, conn, head) => hub.upgrade(req, conn, head))
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const { browser: b, page } = await browser(watch?.context)
  try {
    await page.addInitScript(probe)
    await watch?.open?.(page)
    await page.setViewportSize({ width, height: 1200 })
    await page.goto(`${base}/${view === 'project' ? '?columns=project' : ''}`)
    await page.waitForSelector('.wp-board-card', { state: 'attached' })
    for (let i = 0; i < edits.length; i++) {
      const e = edits[i]
      const projects = ['one', 'two', 'three']
      const keys = [...pages.keys()]
      let change: (() => void) | null = null
      let what = ''
      if (e.op === 'add') {
        const key = `${projects[e.project % 3]}/n${i}`
        what = `added page ${key} '${e.text}'`
        change = () => {
          pages.set(key, { title: e.text, hoursAgo: 0, question: false })
          write(key)
        }
      } else if (keys.length) {
        const key = keys[e.page % keys.length]
        const p = pages.get(key)!
        const name = `page ${key} '${p.title}'`
        if (e.op === 'retitle') {
          what = `retitled ${name} to '${e.text}' (written now)`
          change = () => ((p.title = e.text), (p.hoursAgo = 0), write(key))
        } else if (e.op === 'age' && p.hoursAgo < 4) {
          what = `aged ${name} to ${4 + (e.page % 5)}h ago`
          change = () => ((p.hoursAgo = 4 + (e.page % 5)), write(key))
        } else if (e.op === 'touch' && p.hoursAgo >= 4) {
          what = `touched ${name} (written now, was ${p.hoursAgo}h ago)`
          change = () => ((p.hoursAgo = 0), write(key))
        } else if (e.op === 'ask') {
          what = p.question ? `took the question off ${name}` : `put a question on ${name}`
          change = () => ((p.question = !p.question), write(key))
        } else if (e.op === 'remove' && keys.length > 2) {
          what = `removed ${name}`
          change = () => {
            pages.delete(key)
            fs.rmSync(file(key))
          }
        }
      }
      if (!change) continue
      await watch?.before?.(page, i, what)
      const problems = await step(page, change)
      await watch?.after?.(page, i, what, problems)
      if (problems.length && !watch) return { step: i, problems }
    }
    return null
  } finally {
    await b.close()
    hub.close()
    server.closeAllConnections()
    server.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

