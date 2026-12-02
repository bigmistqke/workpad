// What the "new" marker (fresh.ts, .wp-new in base.css) must hold to, checked in the page by the
// marker's fuzz test (new-marker-fuzz.test.ts) and its regression tests. Installed with
// page.addInitScript(probe): it runs in the page, so it uses nothing from this module's scope.
//
// - Watched every frame: while an element is marked, its bar is where it ends up (it fades in and
//   out, it never slides in); once unmarked, it has no shadow left.
// - After an update (window.__wpProbe.check()): only what was not on the page before is marked
//   (or what was marked already, unchanged), and what is new is marked, it or what holds it; items
//   are a list's, a grid's cards and the overview's columns, and nest; a block or an item is marked
//   as a whole only when something outside its items changed, not when its items changed, moved
//   or went, and the overview's boards never, its columns only when new; the bar overlaps no other
//   element, stays in the frame it is in (a card, a column) and covers its gap in the colour of that
//   frame; marking doesn't change the element's own box-shadow or its ::before and ::after.
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import type { Page } from 'playwright'
import { createHub } from '../../src/hub.ts'
import { browser, project } from './project.ts'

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

  /** What an element shows, as the server sent it: no marks, no inline style, no times' text. */
  const norm = (el: Element, own = true) => {
    const clone = el.cloneNode(true) as Element
    if (!own) for (const { name } of [...clone.attributes]) clone.removeAttribute(name)
    for (const n of [clone, ...clone.querySelectorAll('*')]) {
      n.classList.remove('wp-new', 'wp-new-seen')
      if (!n.classList.length) n.removeAttribute('class')
      n.removeAttribute('style')
      n.removeAttribute('hidden')
      for (const { name } of [...n.attributes])
        if (name.startsWith('data-wp-') && !['data-wp-key', 'data-wp-quiet', 'data-wp-sort'].includes(name))
          n.removeAttribute(name)
      if (n.getAttribute('role') === 'tab') n.removeAttribute('aria-selected'), n.removeAttribute('tabindex')
    }
    // a time's text and title are the page's, written as time passes
    for (const t of clone.querySelectorAll('time')) (t.textContent = ''), t.removeAttribute('title')
    for (const q of clone.querySelectorAll('[data-wp-quiet]')) q.remove()
    for (const i of clone.querySelectorAll('[data-wp-key]')) i.replaceChildren()
    return clone.outerHTML
  }
  // an item: a list's, a grid's card, a child of a container the server says holds items (the
  // overview's boards: their columns); items nest (a card is one, the list in it has its own)
  const ITEMS = 'li, .wp-grid > *, [data-wp-items] > *'
  const items = (root: Element) => [...root.querySelectorAll(ITEMS)].filter(li => !li.closest('[data-wp-quiet]'))
  const isItem = (el: Element) => el.parentElement !== main() && el.matches(ITEMS)
  const count = (list: string[]) => {
    const m = new Map<string, number>()
    for (const s of list) m.set(s, (m.get(s) ?? 0) + 1)
    return m
  }

  /**
   * A block or an item without the items in it: what a change outside them changes. An item's own
   * attributes (its place) are not its content.
   */
  const skeleton = (el: Element) => {
    const clone = el.cloneNode(true) as Element
    for (const it of clone.querySelectorAll(ITEMS)) it.remove()
    for (const l of clone.querySelectorAll('ul, ol')) if (!l.children.length) l.remove()
    // the white space between items: lists of 1 and of 3 items have one skeleton
    return norm(clone, !isItem(el)).replace(/>\s+</g, '><')
  }
  /** the blocks and items that hold items, by skeleton */
  const skeletons = (m: Element) =>
    count([...[...m.children].filter(c => items(c).length), ...items(m)].map(skeleton))

  let before = {
    blocks: new Map<string, number>(),
    items: new Map<string, number>(),
    marked: new Map<Element, string>(),
    skeletons: new Map<string, number>(),
    columns: [] as string[],
  }

  // ---- the bar's geometry ----
  const px = (v: string) => parseFloat(v) || 0
  const at = (el: Element) => px(getComputedStyle(el).getPropertyValue('--wp-new-at'))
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

  // every frame: a marked element's bar is where it ends; an unmarked one has none
  const watch = () => {
    for (const el of main()?.querySelectorAll('.wp-new') ?? []) everMarked.add(el)
    for (const el of everMarked) {
      if (!el.isConnected) {
        everMarked.delete(el)
        continue
      }
      const s = shadows(getComputedStyle(el).boxShadow).filter(s => !s.inset)
      if (el.classList.contains('wp-new')) {
        const a = at(el)
        const xs = s.map(s => s.x).sort((p, q) => p - q)
        const want = [-a, 3 - a]
        if (xs.length !== 2 || Math.abs(xs[0] - want[0]) > 0.5 || Math.abs(xs[1] - want[1]) > 0.5)
          tell(el, `the bar of ${describe(el)} moves: its shadows at x ${xs.join(', ')}, not at ${want.join(', ')}`)
      } else if (s.length) tell(el, `${describe(el)}, no longer marked, still has a shadow at x ${s.map(s => s.x).join(', ')}`)
    }
    requestAnimationFrame(watch)
  }
  requestAnimationFrame(watch)

  // what was marked since the snapshot: a mark can be seen and gone before a slow check looks
  let markedSince = new Set<Element>()
  // and a mark taken away before it was seen, though what it marked is still there unchanged
  const markedAs = new Map<Element, string>()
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
    const a = at(el)
    if (a < 3) problems.push(`the bar of ${describe(el)} is on the element itself (--wp-new-at ${a}px)`)
    const bar = { left: r.left - a, right: r.left, top: r.top, bottom: r.bottom }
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
    const cover = shadows(getComputedStyle(el).boxShadow).find(s => !s.inset && Math.abs(s.x - (3 - a)) < 0.5)?.color
    if (frame && frame !== main()) {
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
  }

  const self: Probe = {
    keys: () => [...main().children].map(c => (c as HTMLElement).dataset.wpBlock ?? '').join(' '),
    snapshot() {
      markedSince = new Set()
      const m = main()
      before = {
        blocks: count([...m.children].map(c => norm(c))),
        items: count(items(m).map(li => norm(li, false))),
        marked: new Map([...m.querySelectorAll('.wp-new')].map(el => [el, norm(el, !isItem(el))])),
        skeletons: skeletons(m),
        columns: [...m.querySelectorAll('.wp-board-column h2')].map(h => h.textContent ?? ''),
      }
    },
    check() {
      const m = main()
      const blocks = count([...m.children].map(c => norm(c)))
      const its = count(items(m).map(li => norm(li, false)))
      const key = (el: Element) => norm(el, !isItem(el))
      /** how many more of `el`'s content there are than before (an item twice that was once: one new) */
      const surplus = (el: Element) => {
        const n = key(el)
        const [now, was] = isItem(el) ? [its, before.items] : [blocks, before.blocks]
        return Math.max(0, (now.get(n) ?? 0) - (was.get(n) ?? 0))
      }
      const skels = skeletons(m)
      /** how many more of `el`'s skeleton there are than before: its own content, outside its items, is new */
      const skeletonSurplus = (el: Element) => {
        const n = skeleton(el)
        return Math.max(0, (skels.get(n) ?? 0) - (before.skeletons.get(n) ?? 0))
      }
      // marked before and unchanged: still unseen, rightly marked
      const kept = (el: Element) => before.marked.get(el) === key(el)
      const marked = [...m.querySelectorAll('.wp-new')]
      const newlyMarked = marked.filter(el => !kept(el))
      for (const el of newlyMarked) {
        // the overview: its news is in its cards, the board as a whole is everything
        if (el.matches('.wp-board')) problems.push(`the whole ${describe(el)} is marked new`)
        // a column of it only when it is new: not for a card coming or going
        if (el.matches('.wp-board-column') && before.columns.includes(el.querySelector('h2')?.textContent ?? ''))
          problems.push(`the column ${describe(el)} is marked new, but it was there before`)
        // a block or an item (a card) marked as a whole: something in it outside its items changed;
        // not when its items only changed, moved (in it, or from one of its lists to another) or went
        if (items(el).length && surplus(el) && !skeletonSurplus(el))
          problems.push(`${describe(el)} is marked new as a whole, but only its items changed, moved or went`)
      }
      // of each content, no more marked than there are more of it than before: only what is new
      const groups = new Map<string, Element[]>()
      for (const el of [...items(m), ...m.children]) {
        const k = `${el.tagName} ${key(el)}`
        groups.set(k, [...(groups.get(k) ?? []), el])
      }
      for (const group of groups.values()) {
        const newly = group.filter(el => newlyMarked.includes(el)).length
        if (newly > surplus(group[0])) problems.push(`${describe(group[0])} is marked new, but it was on the page before`)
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

/** Apply an edit to the blocks; false when there is nothing for it to act on. */
export function applyPageEdit(blocks: Block[], e: PageEdit): boolean {
  let n = 0
  const text = () => `${e.text}${n++ ? n : ''}`
  const lists = blocks.filter(b => b.k === 'list') as Extract<Block, { k: 'list' }>[]
  const grids = blocks.filter(b => b.k === 'grid') as Extract<Block, { k: 'grid' }>[]
  const texts = blocks.filter(b => b.k === 'h' || b.k === 'p') as { text: string }[]
  const cardLists = grids.flatMap(g => g.cards.filter(c => c.list.length))
  const swap = <T>(l: T[], i: number, j: number) => ([l[i], l[j]] = [l[j], l[i]])
  switch (e.op) {
    case 'insert-block':
      blocks.splice(e.a % (blocks.length + 1), 0, newBlock(e.kind!, text, e.b))
      return true
    case 'remove-block':
      if (blocks.length < 2) return false
      blocks.splice(e.a % blocks.length, 1)
      return true
    case 'move-block': {
      if (blocks.length < 2) return false
      const [b] = blocks.splice(e.a % blocks.length, 1)
      blocks.splice(e.b % (blocks.length + 1), 0, b)
      return true
    }
    case 'edit-text':
      if (!texts.length) return false
      texts[e.a % texts.length].text = text()
      return true
    case 'list-insert': {
      if (!lists.length) return false
      const l = lists[e.a % lists.length]
      l.items.splice(e.b % (l.items.length + 1), 0, text())
      return true
    }
    case 'list-remove': {
      const l = lists.filter(l => l.items.length > 1)[e.a % Math.max(1, lists.length)]
      if (!l) return false
      l.items.splice(e.b % l.items.length, 1)
      return true
    }
    case 'list-edit': {
      if (!lists.length) return false
      const l = lists[e.a % lists.length]
      l.items[e.b % l.items.length] = text()
      return true
    }
    case 'list-dup': {
      // an item again: the same content twice in the list
      if (!lists.length) return false
      const l = lists[e.a % lists.length]
      l.items.splice(e.b % (l.items.length + 1), 0, l.items[e.b % l.items.length])
      return true
    }
    case 'block-dup': {
      if (!blocks.length) return false
      blocks.splice(e.b % (blocks.length + 1), 0, structuredClone(blocks[e.a % blocks.length]))
      return true
    }
    case 'list-swap': {
      const l = lists.filter(l => l.items.length > 1)[e.a % Math.max(1, lists.length)]
      if (!l) return false
      const i = e.b % l.items.length
      swap(l.items, i, (i + 1) % l.items.length)
      return true
    }
    case 'card-insert': {
      if (!grids.length) return false
      const g = grids[e.a % grids.length]
      g.cards.splice(e.b % (g.cards.length + 1), 0, newCard(text, e.b))
      return true
    }
    case 'card-remove': {
      const g = grids.filter(g => g.cards.length > 1)[e.a % Math.max(1, grids.length)]
      if (!g) return false
      g.cards.splice(e.b % g.cards.length, 1)
      return true
    }
    case 'card-dup': {
      // a card again: the same content twice in the grid
      const g = grids[e.a % Math.max(1, grids.length)]
      if (!g) return false
      g.cards.splice(e.b % (g.cards.length + 1), 0, structuredClone(g.cards[e.b % g.cards.length]))
      return true
    }
    case 'card-swap': {
      const g = grids[e.a % Math.max(1, grids.length)]
      if (!g || g.cards.length < 2) return false
      const i = e.b % g.cards.length
      swap(g.cards, i, (i + 1) % g.cards.length)
      return true
    }
    case 'card-title':
    case 'card-body': {
      const cards = grids.flatMap(g => g.cards)
      if (!cards.length) return false
      const c = cards[(e.a + e.b) % cards.length]
      if (e.op === 'card-title') c.title = text()
      else c.body = text()
      return true
    }
    case 'card-list-insert':
    case 'card-list-edit': {
      if (!cardLists.length) return false
      const c = cardLists[e.a % cardLists.length]
      if (e.op === 'card-list-insert') c.list.splice(e.b % (c.list.length + 1), 0, text())
      else c.list[e.b % c.list.length] = text()
      return true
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

/** A page, opened in a browser with the probe; `steps` edits written to it, checked after each. */
export async function runPage(edits: PageEdit[], start: Block[] = START, width = 1300) {
  const blocks = structuredClone(start)
  const proj = await project({ pages: { p: markdown(blocks) } })
  const { browser: b, page } = await browser()
  try {
    await page.addInitScript(probe)
    await page.setViewportSize({ width, height: 1600 })
    await page.goto(proj.url('p'))
    await page.waitForSelector('#wp-main h1')
    for (let i = 0; i < edits.length; i++) {
      const before = markdown(blocks)
      if (!applyPageEdit(blocks, edits[i]) || markdown(blocks) === before) continue
      const problems = await step(page, () => proj.page('p', markdown(blocks)))
      if (problems.length) return { step: i, problems }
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


// ---- the overview ------------------------------------------------------------------------------

/** An edit of the overview: a page of a project written, aged, given a question, or removed. */
export type BoardEdit = { op: string; project: number; page: number; text: string }

const QUESTION = `\n\n:::form{name=pick}\n:radio[A]{name=x} :radio[B]{name=x}\n:::\n`

export async function runBoard(edits: BoardEdit[], view: 'state' | 'project' = 'state') {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wp-fuzz-')))
  const pages = new Map<string, { title: string; hoursAgo: number; question: boolean }>()
  const file = (key: string) => {
    const [proj, name] = key.split('/')
    return path.join(root, 'jobs', proj, '.workpad', 'pages', `${name}.md`)
  }
  const write = (key: string) => {
    const p = pages.get(key)!
    const f = file(key)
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
  fs.writeFileSync(path.join(machine, 'config.json'), JSON.stringify({ entries: { box: { include: ['~/jobs/*'] } } }))
  const hub = createHub({ dir: machine, state: path.join(machine, 'state'), home: root, interval: 60_000 })
  const server = http.createServer((req, res) => void hub.handle(req, res))
  server.on('upgrade', (req, conn, head) => hub.upgrade(req, conn, head))
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const { browser: b, page } = await browser()
  try {
    await page.addInitScript(probe)
    await page.setViewportSize({ width: 1300, height: 1200 })
    await page.goto(`${base}/${view === 'project' ? '?columns=project' : ''}`)
    await page.waitForSelector('.wp-board-card', { state: 'attached' })
    for (let i = 0; i < edits.length; i++) {
      const e = edits[i]
      const projects = ['one', 'two', 'three']
      const keys = [...pages.keys()]
      let change: (() => void) | null = null
      if (e.op === 'add') {
        const key = `${projects[e.project % 3]}/n${i}`
        change = () => {
          pages.set(key, { title: e.text, hoursAgo: 0, question: false })
          write(key)
        }
      } else if (keys.length) {
        const key = keys[e.page % keys.length]
        const p = pages.get(key)!
        if (e.op === 'retitle') change = () => ((p.title = e.text), (p.hoursAgo = 0), write(key))
        else if (e.op === 'age' && p.hoursAgo < 4) change = () => ((p.hoursAgo = 4 + (e.page % 5)), write(key))
        else if (e.op === 'touch' && p.hoursAgo >= 4) change = () => ((p.hoursAgo = 0), write(key))
        else if (e.op === 'ask') change = () => ((p.question = !p.question), write(key))
        else if (e.op === 'remove' && keys.length > 2)
          change = () => {
            pages.delete(key)
            fs.rmSync(file(key))
          }
      }
      if (!change) continue
      const problems = await step(page, change)
      if (problems.length) return { step: i, problems }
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

