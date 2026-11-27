// The dot at the end of the header: is the page live, and does anyone listen for its answers? Green:
// the live channel is open and a listen covers the page (one on it or above it, or one on every
// page). Grey: live, but nobody listens, so answers wait in the log. A ring: not connected, the
// page may be out of date (the core reconnects and catches up). What it says on hover tells them
// apart. Only the overview and folders have no answers: there it says only whether the page is live.
// On a page, a click on the dot lists who listens: each by its identity (`--as`, `WHITEBOARD_AS`, a
// plugin's session), and how far it listens when that is more than this page.
import type { Api, Listener, PageHandle } from '../../define.ts'

export function trackLive(root: HTMLElement, handle: PageHandle, api: Api) {
  const dot = root.querySelector<HTMLElement>('.wb-live')
  if (!dot) return
  const hasAnswers = handle.kind === 'page' || handle.kind === 'file'
  const show = () => {
    const live = document.documentElement.hasAttribute('data-wb-live')
    const listeners = hasAnswers ? api.listeners() : []
    const agent = live && listeners.length > 0
    dot.toggleAttribute('data-agent', agent)
    dot.title = !live
      ? 'Reconnecting… the page may be out of date'
      : !hasAnswers
        ? 'Live'
        : listeners.length
          ? `Live · ${listeners.length === 1 ? 'one listens' : `${listeners.length} listen`} on this page`
          : 'Live · nobody is listening right now; answers wait in the log'
    dot.setAttribute('aria-label', dot.title)
  }
  api.listeners.on(show)
  new MutationObserver(show).observe(document.documentElement, { attributes: true, attributeFilter: ['data-wb-live'] })
  show()
  if (hasAnswers) listenersPopup(dot, handle, api)
}

/** One listener, as the list says it: who, and how far it listens beyond this page. */
function describe(l: Listener, page: string): { who: string; scope: string } {
  const who = l.as ?? 'an unnamed process'
  const scope = [
    !l.page ? 'on every page' : l.page !== page ? `on ${l.page} and below` : '',
    l.type ? `for ${l.type} only` : '',
  ]
    .filter(Boolean)
    .join(', ')
  return { who, scope }
}

/** The dot as a button: a click opens the list of who listens on the page, kept up to date while open. */
function listenersPopup(dot: HTMLElement, handle: PageHandle, api: Api) {
  dot.setAttribute('role', 'button')
  dot.tabIndex = 0
  const box = document.createElement('div')
  box.className = 'wb-listeners'
  box.popover = 'auto'
  document.body.append(box)
  const render = () => {
    const listeners = api.listeners()
    box.replaceChildren()
    const title = document.createElement('div')
    title.className = 'wb-listeners-title'
    title.textContent = listeners.length ? 'Listening on this page' : 'Nobody is listening'
    box.append(title)
    if (!listeners.length) {
      const p = document.createElement('p')
      p.textContent = 'Answers wait in the log for whoever listens next.'
      box.append(p)
      return
    }
    const list = document.createElement('ul')
    for (const l of listeners) {
      const { who, scope } = describe(l, handle.id)
      const li = document.createElement('li')
      const name = document.createElement('span')
      name.className = 'wb-listeners-who'
      name.textContent = who
      li.append(name)
      if (scope) {
        const more = document.createElement('span')
        more.className = 'wb-listeners-scope'
        more.textContent = scope
        li.append(more)
      }
      list.append(li)
    }
    box.append(list)
  }
  const place = () => {
    const r = dot.getBoundingClientRect()
    box.style.top = `${r.bottom + 8}px`
    box.style.left = `${Math.max(8, Math.min(r.left - 12, innerWidth - box.offsetWidth - 8))}px`
  }
  const toggle = () => {
    if (box.matches(':popover-open')) return box.hidePopover()
    render()
    box.showPopover()
    place()
  }
  dot.addEventListener('click', toggle)
  dot.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      toggle()
    }
  })
  api.listeners.on(() => {
    if (box.matches(':popover-open')) render()
  })
}
