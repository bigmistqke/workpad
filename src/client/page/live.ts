/**
 * The dot at the end of the header: is the page live, and does anyone listen for its answers.
 *
 * The dot at the end of the header: is the page live, and does anyone listen for its answers? Green:
 * the live channel is open and a listen covers the page (one on it or above it, or one on every
 * page). Grey: live, but nobody listens, so answers wait in the log. A ring: not connected, the
 * page may be out of date (the core reconnects and catches up). What it says on hover tells them
 * apart. Only the overview and folders have no answers: there it says only whether the page is live.
 * On a page, a click on the dot lists who listens: each by its name, else its id (`--agent`,
 * `WORKPAD_AGENT`, a plugin's session), with a button that copies the id (what reopens its
 * session: `claude --resume <id>`).
 */
import type { Api, Listener, PageHandle } from '../../define.ts'
import { CHECK_ICON, COPY_ICON } from '../../icons.ts'

/** A button that copies an agent's id, a check for a moment once it did. */
function copyButton(id: string): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'wp-listeners-copy'
  button.title = 'copy id'
  button.setAttribute('aria-label', `copy id ${id}`)
  button.innerHTML = COPY_ICON
  button.addEventListener('click', async e => {
    e.stopPropagation()
    try {
      await navigator.clipboard.writeText(id)
      button.innerHTML = CHECK_ICON
      button.dataset.copied = ''
      setTimeout(() => {
        button.innerHTML = COPY_ICON
        delete button.dataset.copied
      }, 1200)
    } catch {
      button.title = 'could not copy'
    }
  })
  return button
}

export function trackLive(root: HTMLElement, handle: PageHandle, api: Api) {
  const dot = root.querySelector<HTMLElement>('.wp-live')
  if (!dot) return
  const hasAnswers = handle.kind === 'page' || handle.kind === 'file'
  const show = () => {
    const live = document.documentElement.hasAttribute('data-wp-live')
    const listeners = hasAnswers ? whoListens(api.listeners()) : []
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
  new MutationObserver(show).observe(document.documentElement, { attributes: true, attributeFilter: ['data-wp-live'] })
  show()
  if (hasAnswers) listenersPopup(dot, api)
}

/**
 * Who listens, one each: an agent listening several ways (its channel, a `listen` it ran besides)
 * is one agent; an unnamed process is one of its own.
 */
const whoListens = (listeners: Listener[]): Listener[] => {
  const seen = new Set<string>()
  return listeners.filter(l => !l.agent || (!seen.has(l.agent) && !!seen.add(l.agent)))
}

/** The dot as a button: a click opens the list of who listens on the page, kept up to date while open. */
function listenersPopup(dot: HTMLElement, api: Api) {
  dot.setAttribute('role', 'button')
  dot.tabIndex = 0
  const box = document.createElement('div')
  box.className = 'wp-listeners'
  box.popover = 'auto'
  document.body.append(box)
  const render = () => {
    const listeners = whoListens(api.listeners())
    box.replaceChildren()
    const title = document.createElement('div')
    title.className = 'wp-listeners-title'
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
      const li = document.createElement('li')
      const name = document.createElement('span')
      name.className = 'wp-listeners-who'
      name.textContent = l.name ?? l.agent ?? 'unnamed'
      // its id on hover (whole, also one cut short); one that said nothing about itself: how it would
      li.title = l.agent ?? 'listening without --agent, WORKPAD_AGENT or an agent plugin naming it'
      li.append(name)
      if (l.agent) {
        // the whole row copies it; the button shows that it does, and is the keyboard's way
        const button = copyButton(l.agent)
        li.append(button)
        li.dataset.copy = ''
        li.addEventListener('click', () => button.click())
      }
      list.append(li)
    }
    box.append(list)
  }
  // under the header with room to spare, and clear of the window's edge (and its scrollbar)
  const place = () => {
    const r = dot.getBoundingClientRect()
    const edge = 16 + (innerWidth - document.body.clientWidth)
    box.style.top = `${r.bottom + 14}px`
    box.style.left = `${Math.max(edge, Math.min(r.right - box.offsetWidth + 12, innerWidth - box.offsetWidth - edge))}px`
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
