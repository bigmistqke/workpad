// The recorder's browser part (index.ts): on every page it notes where the page and what scrolls
// in it are, and where the reader's place is (the element at the middle of the view). When one of
// them moves and the reader did not do it (no wheel, touch, key, press or scrollbar drag just
// before), it posts a record: what moved, how far, and what changed on the page within 300 ms.
// Batched, and sent as the page goes.
import type { Api, PageHandle, PluginMount } from '../../src/define.ts'

/** A move under this many pixels is not one. */
const MIN = 4
/** Moves this soon after the reader's input are theirs. */
const AFTER_INPUT = 500
/** What changed this soon before a move is its cause. */
const CAUSE = 300
/** Not before the page has settled: the first drawing moves lists to their newest message. */
const SETTLE = 1500
/** How long after a page update what it rewrote is watched. */
const CHURN = 300

interface ChurnItem {
  where: string
  /** 'text', 'node', 'hidden' or 'attr:<name>' */
  what: string
  count: number
}
/** What a page update rewrote for nothing. */
interface Churn {
  kind: 'churn'
  ts: string
  page: string
  /** the `wp-patched` detail: the blocks it moved, added and removed */
  cause: unknown
  items: ChurnItem[]
}

interface Change {
  t: number
  what: string
}
interface Shift {
  kind: 'shift'
  ts: string
  page: string
  move: 'scroller' | 'place' | 'layout-shift'
  what: string
  block: string | null
  chat: string | null
  from: number
  to: number
  delta: number
  cause: string | null
  focused: boolean
  viewport: { w: number; h: number }
  scrollY: number
}

/** `tag.class#id` of an element. */
const label = (el: Element) =>
  el.tagName.toLowerCase() +
  (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') +
  (el.id ? '#' + el.id : '')

const mount: PluginMount = (_root: HTMLElement, handle: PageHandle, _api: Api) => {
  const main = document.getElementById('wp-main')
  if (!main || !handle.live) return
  const started = performance.now()
  const BASE: string = (() => {
    try {
      return JSON.parse(document.getElementById('wp-page')?.textContent ?? '{}').base ?? ''
    } catch {
      return ''
    }
  })()

  // ---- the reader's own input -----------------------------------------------------------------
  let lastInput = -Infinity
  let pressed = false
  const input = () => {
    lastInput = performance.now()
  }
  const reading = () => pressed || performance.now() - lastInput < AFTER_INPUT
  for (const type of ['wheel', 'touchstart', 'touchmove', 'touchend', 'keydown', 'click'])
    addEventListener(type, input, { capture: true, passive: true })
  // a scrollbar drag is scroll events while the pointer is down
  addEventListener(
    'pointerdown',
    () => {
      pressed = true
      input()
    },
    { capture: true, passive: true },
  )
  for (const type of ['pointerup', 'pointercancel'])
    addEventListener(
      type,
      () => {
        pressed = false
        input()
      },
      { capture: true, passive: true },
    )

  // ---- what changed lately --------------------------------------------------------------------
  const changes: Change[] = []
  const changed = (what: string) => {
    const t = performance.now()
    changes.push({ t, what })
    while (changes.length && t - changes[0].t > 2000) changes.shift()
  }
  const cause = () => {
    const now = performance.now()
    const recent = changes.filter(c => now - c.t < CAUSE).map(c => c.what)
    return recent.length ? [...new Set(recent)].slice(-4).join('; ') : null
  }
  document.addEventListener('wp-patched', e => {
    const { moved = [], added = [], removed = [] } = (e as CustomEvent).detail ?? {}
    const list = (name: string, keys: string[]) => (keys.length ? ` ${name} ${keys.join(', ')}` : '')
    changed(`page patched:${list('moved', moved)}${list('added', added)}${list('removed', removed)}` || 'page patched')
  })
  new MutationObserver(records => {
    let added = 0,
      removed = 0
    let at: Element | null = null
    const marks: string[] = []
    for (const r of records) {
      if (r.type === 'attributes') {
        marks.push(`${r.attributeName} on ${label(r.target as Element)}`)
        continue
      }
      added += [...r.addedNodes].filter(n => n.nodeType === 1).length
      removed += [...r.removedNodes].filter(n => n.nodeType === 1).length
      at ??= r.target as Element
    }
    if (added || removed) changed(`dom: ${added} added, ${removed} removed in ${at ? label(at) : '?'}`)
    for (const m of new Set(marks)) changed(`attribute ${m}`)
    soon()
  }).observe(main, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-wp-mounted', 'data-wp-focus', 'data-wp-docked', 'open'],
  })
  const sizes = new ResizeObserver(entries => {
    changed(`resize: ${entries.length ? label(entries[0].target) : '?'}${entries.length > 1 ? ` and ${entries.length - 1} more` : ''}`)
    soon()
  })
  sizes.observe(main)
  sizes.observe(document.documentElement)

  // ---- what a page update rewrote for nothing ---------------------------------------------------
  // After each `wp-patched`, and for CHURN ms after it (the page's own code puts its marks back then),
  // every change under the page is kept; then those that changed nothing are summed up: a text or an
  // element taken out and an equal one put in its place, an attribute written with the value it had
  // (or switched and back; `hidden` too, which is a collapse and an expand), an island taken out.
  interface Batch {
    cause: unknown
    records: MutationRecord[]
    timer: number
  }
  let batch: Batch | null = null
  /** `[block=…][chat=…] tag.class > tag.class`: where, short: the last four elements of the way down from the page. */
  const where = (el: Element | null) => {
    const names: string[] = []
    for (let e = el; e && e !== main; e = e.parentElement)
      if (names.length < 4) names.unshift(e.tagName.toLowerCase() + (e.classList[0] ? `.${e.classList[0]}` : ''))
    const block = el?.closest<HTMLElement>('[data-wp-block]')?.dataset.wpBlock
    const chat = el?.closest<HTMLElement>('[data-chat]')?.dataset.chat
    return `${block ? `[block=${block}]` : ''}${chat ? `[chat=${chat}]` : ''} ${names.join(' > ')}`.trim()
  }
  const elementOf = (n: Node) => (n instanceof Element ? n : n.parentElement)
  /** What makes two nodes equal: an element's markup, a text's words. */
  const sameness = (n: Node) => (n.nodeType === 1 ? (n as Element).outerHTML : n.nodeType === 3 ? `#${n.textContent}` : '')
  /** The newlines between the page's blocks: drawn as nothing, and the patch puts them back where it moves a block. */
  const gap = (n: Node, parent: Node) => parent === main && n.nodeType === 3 && !n.textContent?.trim()

  function summarize(records: MutationRecord[], cause: any): ChurnItem[] {
    const sums = new Map<string, ChurnItem>()
    const add = (at: string, what: string, count = 1) => {
      const key = `${what}\u0000${at}`
      const item = sums.get(key)
      if (item) item.count += count
      else sums.set(key, { where: at, what, count })
    }
    const attrs = new Map<Node, Map<string, MutationRecord[]>>()
    const texts = new Map<Node, MutationRecord[]>()
    // children: taken out, and an equal one put in at the same parent
    const out = new Map<Node, Map<string, number>>()
    const into = new Map<Node, Map<string, number>>()
    const tally = (m: Map<Node, Map<string, number>>, parent: Node, sig: string) => {
      const counts = m.get(parent) ?? new Map<string, number>()
      counts.set(sig, (counts.get(sig) ?? 0) + 1)
      m.set(parent, counts)
    }
    const added = new Set<Node>()
    const removedNodes = new Set<Node>()
    for (const r of records) for (const n of r.addedNodes) added.add(n)
    for (const r of records) {
      if (r.type === 'attributes') {
        const byName = attrs.get(r.target) ?? new Map<string, MutationRecord[]>()
        byName.set(r.attributeName!, [...(byName.get(r.attributeName!) ?? []), r])
        attrs.set(r.target, byName)
      } else if (r.type === 'characterData') {
        texts.set(r.target, [...(texts.get(r.target) ?? []), r])
      } else {
        // a node that went out and came back in itself is a move, not a rewrite
        for (const n of r.removedNodes) {
          removedNodes.add(n)
          if (!added.has(n) && !gap(n, r.target)) tally(out, r.target, sameness(n))
        }
        for (const n of r.addedNodes) if (!removedNodes.has(n) && !gap(n, r.target)) tally(into, r.target, sameness(n))
      }
    }
    for (const [target, byName] of attrs) {
      if (!target.isConnected) continue
      for (const [name, list] of byName) {
        const el = target as Element
        const final = el.getAttribute(name)
        // each write of the value that was there, or all of them when it ends as it began
        const redundant =
          final === list[0].oldValue
            ? list.length
            : list.filter((r, i) => r.oldValue === (list[i + 1] ? list[i + 1].oldValue : final)).length
        if (redundant) add(where(el), name === 'hidden' ? 'hidden' : `attr:${name}`, redundant)
      }
    }
    for (const [target, list] of texts)
      if (target.isConnected && list[0].oldValue === target.textContent) add(where(elementOf(target)), 'text', list.length)
    for (const [parent, counts] of out) {
      const back = into.get(parent)
      if (!back || !parent.isConnected) continue
      for (const [sig, n] of counts) {
        const same = Math.min(n, back.get(sig) ?? 0)
        if (same) add(where(elementOf(parent)), sig.startsWith('#') ? 'text' : 'node', same)
      }
    }
    // an island taken out that the update didn't say it removed or moved
    const said = new Set<string>([...(cause?.moved ?? []), ...(cause?.removed ?? [])])
    for (const node of removedNodes) {
      if (!(node instanceof Element) || node.isConnected) continue
      const islands = node.matches('[data-wp-island]') ? [node] : [...node.querySelectorAll('[data-wp-island]')]
      for (const island of islands) {
        const key = island.closest<HTMLElement>('[data-wp-block]')?.dataset.wpBlock
        if (key && said.has(key)) continue
        add(`island ${label(island)}${key ? ` in [block=${key}]` : ''}`, 'node')
      }
    }
    return [...sums.values()].sort((a, b) => b.count - a.count)
  }

  const finish = () => {
    if (!batch) return
    const { cause, records, timer } = batch
    batch = null
    clearTimeout(timer)
    const items = summarize(records, cause)
    if (!items.length) return
    queue.push({ kind: 'churn', ts: new Date().toISOString(), page: handle.id, cause, items })
    if (!flushTimer) flushTimer = window.setTimeout(() => flush(), 2000)
  }
  const watching = new MutationObserver(records => batch?.records.push(...records))
  watching.observe(main, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeOldValue: true,
    characterData: true,
    characterDataOldValue: true,
  })
  document.addEventListener('wp-patched', e => {
    finish()
    // what the patch itself wrote is still pending: not yet handed to the observer
    batch = { cause: (e as CustomEvent).detail ?? null, records: watching.takeRecords(), timer: window.setTimeout(finish, CHURN) }
  })

  // ---- where things are -----------------------------------------------------------------------
  interface Scroller {
    top: number
    /** at its newest: the end of a list that keeps there is not a move */
    atEnd: boolean
  }
  const scrollers = new Map<Element, Scroller>()
  const note = (el: Element) => ({ top: el.scrollTop, atEnd: el.scrollHeight - el.scrollTop - el.clientHeight < 40 })
  /** The element at the middle of the view, below the header, and its top. */
  const placeNow = () => {
    const nav = document.querySelector('.wp-nav')?.getBoundingClientRect().bottom ?? 0
    const el = document.elementFromPoint(innerWidth / 2, (Math.max(0, nav) + innerHeight) / 2)
    return el && main.contains(el) ? { el, top: el.getBoundingClientRect().top } : null
  }
  let place = placeNow()
  const scan = () => {
    for (const el of [...scrollers.keys()]) if (!el.isConnected) scrollers.delete(el)
    for (const el of main.querySelectorAll('*')) if (el.scrollTop && !scrollers.has(el)) scrollers.set(el, note(el))
  }
  scan()

  const queue: (Shift | Churn)[] = []
  let flushTimer = 0
  const flush = (leaving = false) => {
    clearTimeout(flushTimer)
    flushTimer = 0
    if (!queue.length) return
    const body = JSON.stringify({ records: queue.splice(0) })
    const url = BASE + '/api/shifts/record'
    if (leaving && navigator.sendBeacon?.(url, new Blob([body], { type: 'application/json' }))) return
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {})
  }
  const record = (r: Omit<Shift, 'kind' | 'ts' | 'page' | 'cause' | 'focused' | 'viewport' | 'scrollY' | 'block' | 'chat'>, el: Element | null) => {
    queue.push({
      kind: 'shift',
      ts: new Date().toISOString(),
      page: handle.id,
      ...r,
      block: el?.closest<HTMLElement>('[data-wp-block]')?.dataset.wpBlock ?? null,
      chat: el?.closest<HTMLElement>('[data-chat]')?.dataset.chat ?? null,
      cause: cause(),
      focused: !!document.querySelector('.wp-chat-window[data-wp-focus]'),
      viewport: { w: innerWidth, h: innerHeight },
      scrollY: Math.round(scrollY),
    })
    if (!flushTimer) flushTimer = window.setTimeout(() => flush(), 2000)
  }

  const settled = () => performance.now() - started > SETTLE

  /** Has anything that scrolls moved, or the reader's place, without the reader? Then note where all is now. */
  function check() {
    frame = 0
    if (reading() || !settled()) {
      for (const [el, was] of scrollers) if (el.isConnected) Object.assign(was, note(el))
      scan()
      place = placeNow()
      return
    }
    for (const [el, was] of scrollers) {
      if (!el.isConnected) continue
      const now = note(el)
      const delta = now.top - was.top
      // a list that was at its newest and is again followed what came in
      if (Math.abs(delta) > MIN && !(was.atEnd && now.atEnd))
        record({ move: 'scroller', what: label(el), from: Math.round(was.top), to: Math.round(now.top), delta: Math.round(delta) }, el)
      Object.assign(was, now)
    }
    scan()
    if (place?.el.isConnected) {
      const top = place.el.getBoundingClientRect().top
      if (Math.abs(top - place.top) > MIN)
        record({ move: 'place', what: label(place.el), from: Math.round(place.top), to: Math.round(top), delta: Math.round(top - place.top) }, place.el)
    }
    place = placeNow()
  }
  let frame = 0
  /** Look once the page has drawn and what keeps the reader's place has had its turn: two frames on. */
  function soon() {
    if (frame) return
    frame = requestAnimationFrame(() => (frame = requestAnimationFrame(check)))
  }
  // a scroller's own move comes as a scroll event: any scroller, in the page or not
  addEventListener('scroll', e => {
    const el = e.target
    if (el instanceof Element && main.contains(el) && reading()) scrollers.set(el, note(el))
    else if (el instanceof Element && main.contains(el) && !scrollers.has(el)) scrollers.set(el, { top: 0, atEnd: false })
    soon()
  }, { capture: true, passive: true })
  addEventListener('resize', () => {
    changed('window resized')
    soon()
  })

  // the browser's own account of what shifted
  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries() as (PerformanceEntry & {
        value: number
        hadRecentInput: boolean
        sources?: { node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[]
      })[]) {
        if (entry.hadRecentInput || entry.value < 0.001 || reading() || !settled()) continue
        const source = entry.sources?.find(s => s.node)
        const node = source?.node instanceof Element ? source.node : (source?.node?.parentElement ?? null)
        if (!source || !node) continue
        const from = Math.round(source.previousRect.top)
        const to = Math.round(source.currentRect.top)
        if (Math.abs(to - from) > MIN)
          record({ move: 'layout-shift', what: label(node), from, to, delta: to - from }, node)
      }
    }).observe({ type: 'layout-shift', buffered: true })
  } catch {
    /* not in this browser */
  }

  addEventListener('pagehide', () => flush(true))
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush(true))
}

export default mount
