/**
 * The dot in the header that says whether the page is live and heard.
 *
 * The dot at the end of the header: is the page live, and do its answers reach its agent? Green:
 * the live channel is open and they do (status.ts reaches): an agent that follows the page listens
 * on it (its channel, a listen), or, on a page nobody follows, anyone listens there. The warning
 * colour: live, the page has agents that follow it, and none of them listens (a session that wrote
 * the page and runs no listen): what the reader sends waits unreceived, whoever else listens. Grey:
 * live, nobody follows or listens, so answers wait in the log. A ring: not connected, the page may
 * be out of date (the core reconnects and catches up). What it says on hover tells them apart. Only
 * the overview and folders have no answers: there it says only whether the page is live.
 * On a page, a click on the dot lists who listens: each by its name, else its id (`--agent`,
 * `WORKPAD_AGENT`, a plugin's session), with a button that copies the id (what reopens its
 * session: `claude --resume <id>`).
 */
import type { Api, Follower, Listener, PageHandle } from '../../define.ts'
import { CHECK_ICON, COPY_ICON } from '../../icons.ts'
import { notListening as said, reaches } from '../../status.ts'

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
    const followers = hasAnswers ? api.followers() : []
    const reached = reaches(listeners, followers.map(f => f.agent))
    const agent = live && reached
    dot.toggleAttribute('data-agent', agent)
    // followed, and none of its followers listens: what the reader sends reaches no agent of the page
    dot.toggleAttribute('data-wp-unheard', live && hasAnswers && !reached && followers.length > 0)
    dot.title = !live
      ? 'Reconnecting… the page may be out of date'
      : !hasAnswers
        ? 'Live'
        : reached
          ? `Live · ${listeners.length === 1 ? 'one listens' : `${listeners.length} listen`} on this page`
          : followers.length
            ? `Live · ${notListening(followers)}; answers wait unreceived`
            : 'Live · nobody is listening right now; answers wait in the log'
    dot.setAttribute('aria-label', dot.title)
  }
  api.listeners.on(show)
  api.followers.on(show)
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

/** The followers of a page that don't listen on it, said by name (status.ts notListening). */
const notListening = (followers: Follower[]): string =>
  said(
    followers.map(f => f.agent),
    new Map(followers.flatMap(f => (f.name ? [[f.agent, f.name] as const] : []))),
  )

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
    const followers = api.followers()
    const reached = reaches(listeners, followers.map(f => f.agent))
    box.replaceChildren()
    const title = document.createElement('div')
    title.className = 'wp-listeners-title'
    title.textContent = listeners.length ? 'Listening on this page' : 'Nobody is listening'
    box.append(title)
    // the page's agent isn't listening: said first, whoever else listens
    if (!reached && followers.length) {
      const p = document.createElement('p')
      p.textContent = `${notListening(followers)} on this page: what you send waits unreceived until ${followers.length === 1 ? 'it listens' : 'one of them listens'}.`
      box.append(p)
    }
    if (!listeners.length) {
      if (followers.length) return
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
  const again = () => {
    if (box.matches(':popover-open')) render()
  }
  api.listeners.on(again)
  api.followers.on(again)
}
