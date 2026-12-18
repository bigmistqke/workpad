/**
 * Reloads frames of files beside the pages in place when they change, and reports what they show.
 *
 * A frame of a file beside the pages, live (index.ts): when the server says files there changed
 * (`wp-files`, their addresses), each frame that shows one of them loads again, in place: the page,
 * its window and a window filling the browser stay as they are. What a frame shows: a frame the
 * page can look into (same origin, not sandboxed) says itself, its document's address and what it
 * loaded since (its resource timing), and reloads where it is; one it can't, its `src` and the
 * files in that one's folder and below, and it is pointed at its `src` again. A frame of another
 * origin (a deployed site, a dev server on another port) is left be, and so is a sketch
 * (data-wp-sketch), which its page's own update renders again at a new address.
 *
 * A frame without a `height` (data-wp-fit, index.ts) is as tall as what it shows: a page the page
 * can look into it measures itself, as it changes (a ResizeObserver in the frame's document); a
 * sketch, which it can't, says its own height (the script index.ts puts at its end posts it). The
 * height goes on the iframe, marked data-wp-measured so a page update keeps it (page/main.ts). A
 * page of another origin says nothing and stays as it is. A document as tall as its frame (one whose
 * `html` is `height: 100%`) measures what the frame has, so it keeps the height it started with; one
 * whose height grows with its frame's (`height: 120vh`) would grow without end, so a frame stops
 * following one that grows on every measure.
 */
import type { PluginMount } from '../../src/define'
import { contentHeight, HEIGHT_MESSAGE, MEASURE_MESSAGE } from './measure'

/** A same-origin address's path, or null for one elsewhere. */
function pathOf(address: string): string | null {
  try {
    const u = new URL(address, location.href)
    return u.origin === location.origin ? u.pathname : null
  } catch {
    return null
  }
}

/** The frame's window, when the page may look into it; else null. */
function readable(frame: HTMLIFrameElement): Window | null {
  try {
    const win = frame.contentWindow
    return win && win.document && win.location.href !== 'about:blank' ? win : null
  } catch {
    return null
  }
}

/** Does the frame show one of the `changed` paths? */
function shows(frame: HTMLIFrameElement, src: string, changed: Set<string>): boolean {
  const win = readable(frame)
  if (win) {
    const loaded = [win.location.href, ...win.performance.getEntriesByType('resource').map(e => e.name)]
    return loaded.some(address => {
      const p = pathOf(address)
      return p != null && changed.has(p)
    })
  }
  const folder = src.slice(0, src.lastIndexOf('/') + 1)
  return [...changed].some(p => p === src || p.startsWith(folder))
}

function reload(frame: HTMLIFrameElement) {
  const win = readable(frame)
  if (win) return win.location.reload()
  frame.setAttribute('src', frame.getAttribute('src')!)
}

/** Growths in a row after which a frame stops following its page: one whose height follows its frame's. */
const RUNAWAY = 12
const grown = new WeakMap<HTMLIFrameElement, number>()

/** The frame as tall as `height`, when it is one that fits what it shows. */
function fit(frame: HTMLIFrameElement, height: number) {
  if (!frame.parentElement?.hasAttribute('data-wp-fit') || !(height > 0)) return
  const was = parseFloat(frame.style.height) || 0
  const h = Math.ceil(height)
  if (Math.abs(h - was) < 1) return
  const n = h > was ? (grown.get(frame) ?? 0) + 1 : 0
  grown.set(frame, n)
  if (n > RUNAWAY) return
  if (!frame.hasAttribute('data-wp-measured')) frame.setAttribute('data-wp-measured', '')
  frame.style.height = `${h}px`
}

/** A page the frame can look into: measured as it changes, from its own document. */
function watch(frame: HTMLIFrameElement) {
  const win = readable(frame)
  if (!win || !frame.parentElement?.hasAttribute('data-wp-fit')) return
  const doc = win.document
  const measure = () => fit(frame, contentHeight(doc))
  const ro = new (win as Window & typeof globalThis).ResizeObserver(measure)
  ro.observe(doc.documentElement)
  if (doc.body) ro.observe(doc.body)
  measure()
}

const mount: PluginMount = () => {
  // a sketch says its height (index.ts); the frame it came from is the one whose window sent it
  addEventListener('message', e => {
    const data = e.data as { type?: unknown; height?: unknown } | null
    if (!data || data.type !== HEIGHT_MESSAGE || typeof data.height !== 'number') return
    for (const frame of document.querySelectorAll<HTMLIFrameElement>('.wp-iframe-frame[data-wp-fit] > iframe'))
      if (frame.contentWindow === e.source) fit(frame, data.height)
  })
  // a sketch that loaded before this listened is asked again; a page of this origin is watched
  const measure = (frame: HTMLIFrameElement) => {
    if (!frame.parentElement?.hasAttribute('data-wp-fit')) return
    if (frame.parentElement.hasAttribute('data-wp-sketch')) frame.contentWindow?.postMessage(MEASURE_MESSAGE, '*')
    else watch(frame)
  }
  // each time one loads (load doesn't bubble: caught on the way down)
  document.addEventListener(
    'load',
    e => {
      const frame = e.target as Element
      if (frame instanceof HTMLIFrameElement && frame.matches('.wp-iframe-frame > iframe')) measure(frame)
    },
    true,
  )
  for (const frame of document.querySelectorAll<HTMLIFrameElement>('.wp-iframe-frame > iframe')) measure(frame)
  document.addEventListener('wp-files', e => {
    const changed = new Set<string>()
    for (const url of (e as CustomEvent<string[]>).detail ?? []) {
      const p = pathOf(url)
      if (p) changed.add(p)
    }
    if (!changed.size) return
    for (const frame of document.querySelectorAll<HTMLIFrameElement>('.wp-iframe-frame:not([data-wp-sketch]) > iframe[src]')) {
      const src = pathOf(frame.getAttribute('src')!)
      if (src != null && shows(frame, src, changed)) reload(frame)
    }
  })
}

export default mount
