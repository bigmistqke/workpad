// A frame of a file beside the pages, live (index.ts): when the server says files there changed
// (`wp-files`, their addresses), each frame that shows one of them loads again, in place: the page,
// its window and a window filling the browser stay as they are. What a frame shows: a frame the
// page can look into (same origin, not sandboxed) says itself, its document's address and what it
// loaded since (its resource timing), and reloads where it is; one it can't, its `src` and the
// files in that one's folder and below, and it is pointed at its `src` again. A frame of another
// origin (a deployed site, a dev server on another port) is left be, and so is a sketch (srcdoc),
// which its page's own update renders again. Nothing is put in the frame.
import type { PluginMount } from '../../src/define'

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

const mount: PluginMount = () => {
  document.addEventListener('wp-files', e => {
    const changed = new Set<string>()
    for (const url of (e as CustomEvent<string[]>).detail ?? []) {
      const p = pathOf(url)
      if (p) changed.add(p)
    }
    if (!changed.size) return
    for (const frame of document.querySelectorAll<HTMLIFrameElement>('.wp-iframe-frame > iframe[src]')) {
      const src = pathOf(frame.getAttribute('src')!)
      if (src != null && shows(frame, src, changed)) reload(frame)
    }
  })
}

export default mount
