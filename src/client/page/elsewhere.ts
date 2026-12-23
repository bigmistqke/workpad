/**
 * A menu in the page's header for what waits for the reader on other pages.
 *
 * What waits for the reader on other pages: a menu in the page's header, there only while another
 * page has a question they haven't answered or a message from the agent they haven't read. It
 * lists those pages, each with how many; a click goes to the first of them on the page, by its own
 * anchor (`#form:<name>`, `#message:<id>`: the server's FirstAnchors). This page's own are in its
 * corner, not here.
 */
import type { Api, FirstAnchors, PadHandle, PadStatus } from '../../define.ts'
import { firstAnchors } from '../../status.ts'
import { destinationUrl } from '../../destination.ts'
import { CHAT_ICON, INBOX_ICON, QUESTION_ICON, awaitingLabel } from '../../icons.ts'
import { base, url } from '../base.ts'

/**
 * A link to a page at an anchor (`#form:logger`), with the view its place needs (a task list's chat
 * docks its window: `?dock=task:<id>`, src/destination.ts); the page's own without an anchor.
 */
const linkTo = (href: string, anchor: string | null | undefined, view?: Record<string, string>) =>
  anchor ? destinationUrl(href, { view: view ?? {}, anchor }) : href

const box = document.createElement('div')
box.className = 'wp-elsewhere'
box.hidden = true
box.innerHTML =
  '<button type="button" class="wp-elsewhere-toggle wp-awaiting" aria-haspopup="true" aria-expanded="false"></button><ul class="wp-elsewhere-list" hidden></ul>'
const toggle = box.querySelector('button')!
// an inbox, and how many questions wait in it
toggle.innerHTML = `${INBOX_ICON}<span class="wp-elsewhere-count"></span>`
const count = toggle.querySelector('span')!
const list = box.querySelector('ul')!

function open(yes: boolean) {
  list.hidden = !yes
  toggle.setAttribute('aria-expanded', String(yes))
  // open, the header rises over the page, so the menu is not under it
  box.closest('.wp-nav')?.toggleAttribute('data-wp-menu-open', yes)
}

let current = ''

/** A page with something waiting, in a group of the menu (its project, under a server of the root). */
interface Waiting {
  /** the page's address, without a hash */
  href: string
  title: string
  /** its title's badges as HTML, as the page draws them (PadStatus.badges) */
  badges: string
  /** its open questions, and the agent's messages not read */
  questions: number
  unread: number
  /** where the first of each is (FirstAnchors) */
  first: FirstAnchors
}

const pageHref = (page: string) => `${base}/${page.split('/').map(encodeURIComponent).join('/')}`
const waiting = (w: Waiting) => w.questions + w.unread

/** This project's pages with something waiting, but this one. */
async function here(): Promise<Waiting[]> {
  const pages = (await (await fetch(url('/api/wp/status'), { cache: 'no-store' })).json()) as PadStatus[]
  return pages
    .filter(p => p.pad !== current)
    .map(p => ({
      href: pageHref(p.pad),
      title: p.title,
      badges: p.badges,
      questions: p.open.length,
      unread: p.unread.length,
      first: firstAnchors(p),
    }))
    .filter(w => waiting(w) > 0)
}

/**
 * Under a server of the root (see Entries in DESIGN.md): the other projects of this one's entry, by
 * project, as the server's index has them; empty on a server of its own, or when it can't say.
 */
async function others(): Promise<{ label: string; pages: Waiting[] }[]> {
  if (!base) return []
  const entry = base.split('/')[1]
  try {
    const res = await fetch(`/api/wp/index?server=${encodeURIComponent(entry ?? '')}`, { cache: 'no-store' })
    if (!res.ok) return []
    const projects = (await res.json()) as {
      label: string
      base: string
      pads: { title: string; badges: string; url: string; open: string[]; unread: number; first: FirstAnchors }[]
    }[]
    return projects
      .filter(p => p.base !== base)
      .map(p => ({
        label: p.label,
        pages: p.pads
          .map(x => ({ href: x.url, title: x.title, badges: x.badges, questions: x.open.length, unread: x.unread, first: x.first }))
          .filter(w => waiting(w) > 0),
      }))
      .filter(g => g.pages.length)
  } catch {
    return []
  }
}

async function load() {
  let mine: Waiting[]
  let rest: { label: string; pages: Waiting[] }[]
  try {
    ;[mine, rest] = await Promise.all([here(), others()])
  } catch {
    return
  }
  const all = [...mine, ...rest.flatMap(g => g.pages)]
  const total = all.reduce((sum, w) => sum + waiting(w), 0)
  box.hidden = total === 0
  if (!total) open(false)
  count.textContent = String(total)
  toggle.title = awaitingLabel(total, ` on ${all.length === 1 ? 'another pad' : `${all.length} other pads`}`)
  toggle.setAttribute('aria-label', toggle.title)
  const item = (w: Waiting) => {
    const li = document.createElement('li')
    li.className = 'wp-elsewhere-item'
    const a = document.createElement('a')
    a.href = linkTo(w.href, w.first.any, w.first.views?.any)
    a.textContent = w.title
    li.append(a)
    // after the title, its badges as on the page (the server drew them, from the page's heading)
    if (w.badges) {
      const badges = document.createElement('span')
      badges.className = 'wp-elsewhere-badges'
      badges.innerHTML = w.badges
      li.append(badges)
    }
    // what waits on it, as on the overview's rows: a pill per kind, each to the first of its kind
    const pill = (kind: 'question' | 'unread', n: number, icon: string, anchor: string | null, title: string, view?: Record<string, string>) => {
      if (!n) return
      const p = document.createElement('a')
      p.className = 'wp-count-pill'
      p.dataset.kind = kind
      p.href = linkTo(w.href, anchor, view)
      p.title = title
      p.innerHTML = `${icon}${n}`
      li.append(p)
    }
    const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`)
    pill('question', w.questions, QUESTION_ICON, w.first.question, plural(w.questions, 'question waiting for you', 'questions waiting for you'))
    pill('unread', w.unread, CHAT_ICON, w.first.unread, plural(w.unread, 'message you haven’t read', 'messages you haven’t read'), w.first.views?.unread)
    return li
  }
  const heading = (text: string) =>
    Object.assign(document.createElement('li'), { className: 'wp-elsewhere-group', textContent: text, title: text })
  // this project's own first; the others by project, named only when there are others
  list.replaceChildren(
    ...(rest.length && mine.length ? [heading('here')] : []),
    ...mine.map(item),
    ...rest.flatMap(g => [heading(g.label), ...g.pages.map(item)]),
  )
}

// several changes at once (an answer is an event and a listener less) load once; a hidden tab
// loads once it is shown, and not before (the index asks every project of the server)
let timer = 0
let stale = false
const reload = () => {
  clearTimeout(timer)
  if (document.hidden) return void (stale = true)
  timer = window.setTimeout(load, 100)
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !stale) return
  stale = false
  reload()
})

export function trackElsewhere(root: HTMLElement, handle: PadHandle, core: Api) {
  current = handle.id
  const nav = root.querySelector('.wp-nav')
  if (!nav) return
  // before the plugins' place in the header bar (its header slot), and the theme button after it
  ;(nav.querySelector('[data-wp-slot=header]') ?? nav.querySelector('.wp-theme'))?.before(box)
  toggle.addEventListener('click', () => open(!!list.hidden))
  document.addEventListener('click', e => {
    if (!box.contains(e.target as Node)) open(false)
  })
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !list.hidden) {
      // taken, so nothing else does it too (a chat folding, window.ts)
      e.preventDefault()
      open(false)
      toggle.focus()
    }
  })
  // what waits changes with an answer (events here, `wp-status` for another page's), a wait starting
  // or ending (listeners), and a page's forms (a page changed)
  core.events.on(reload)
  document.addEventListener('wp-status', reload)
  core.listeners.on(reload)
  handle.onChange(reload)
  load()
  // another project's pages, log or listeners changed: the root's server says so on the live
  // channel (and the channel opening again may have missed some)
  if (base) document.addEventListener('wp-elsewhere', reload)
}
