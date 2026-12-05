// The page's side of `:progress` (index.ts): each marker drawn from the log, again as updates come,
// as the page is patched, as one comes in later (an agent's chat message), and every few seconds
// for its times; and a quiet toast in the corner per progress, there while it runs whether its
// marker is in view or not, a click going to the marker: the page's first, then the chat's.
// One that ended (done, failed) stays until the reader has clicked to it; which they have is kept
// per page in localStorage, by the update that ended it.
import type { Api, PageHandle, PluginMount, Toast, ToastOptions } from '../../src/define.ts'
import { STALE_AFTER, ago, countText, isStale, leftText, progressOn, span, type Progress } from './state.ts'

/** An element with a class, and text when given. */
function h(tag: string, className: string, text?: string): HTMLElement {
  const el = document.createElement(tag)
  el.className = className
  if (text != null) el.textContent = text
  return el
}

/** `14:12`: when it ended, as the reader's clock says. */
const clock = (ts: string) =>
  new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** How far, 0 to 1, or null without a count. */
const fraction = (p: Progress) => (p.n != null && p.total ? p.n / p.total : null)

const WORDS = { running: 'running', done: 'done', failed: 'failed' } as const

/**
 * A marker's content for `p` (undefined: no update yet) at `now`: a pill like the corner's card, on
 * one line. A dot in the state's colour; the count, or the state's word without one; the note, cut
 * with … when the line is too short; the time, muted; and the bar a thin line along its bottom edge.
 */
function drawMarker(el: HTMLElement, p: Progress | undefined, now: number, staleAfter: number) {
  const body = el.querySelector<HTMLElement>(':scope > .wp-progress-body')
  if (!body) return
  el.dataset.wpDrawnFor = el.dataset.progress
  if (!p) {
    el.dataset.wpProgress = 'waiting'
    el.removeAttribute('data-wp-stale')
    body.replaceChildren(h('span', 'wp-progress-dot'), h('span', 'wp-progress-note', 'waiting to start'))
    return
  }
  const stale = isStale(p, now, staleAfter)
  el.dataset.wpProgress = p.state
  el.toggleAttribute('data-wp-stale', stale)
  const parts: HTMLElement[] = [h('span', 'wp-progress-dot')]
  const f = fraction(p)
  const bar = h('span', 'wp-progress-bar')
  const fill = h('span', '')
  bar.append(fill)
  if (p.state === 'running' && f != null) {
    fill.style.width = `${Math.round(f * 1000) / 10}%`
    bar.setAttribute('role', 'progressbar')
    bar.setAttribute('aria-valuemin', '0')
    bar.setAttribute('aria-valuemax', String(p.total))
    bar.setAttribute('aria-valuenow', String(p.n))
    parts.push(h('span', 'wp-progress-count', countText(p)))
  } else {
    // running without a count: a stripe going along; ended: full, in its colour
    if (p.state === 'running') bar.toggleAttribute('data-indeterminate', true)
    parts.push(h('span', 'wp-progress-state', WORDS[p.state]))
  }
  if (p.note) parts.push(h('span', 'wp-progress-note', p.note))
  const when: string[] = []
  if (p.state !== 'running') when.push(clock(p.ts))
  else if (stale) when.push(`no update for ${span(now - Date.parse(p.ts))}`)
  else {
    const left = leftText(p, now)
    if (left) when.push(left)
    when.push(ago(now - Date.parse(p.ts)))
  }
  parts.push(h('span', 'wp-progress-when', when.join(' · ')), bar)
  body.replaceChildren(...parts)
  el.title = `${p.id}: ${p.state}${p.note ? `, ${p.note}` : ''}${p.by ? `, moved by ${p.by}` : ''}`
}

/** What a progress's toast says, and its time and bar. */
function toastOf(
  p: Progress,
  now: number,
  staleAfter: number,
): { text: string } & Pick<ToastOptions, 'icon' | 'meta' | 'bar'> {
  const what = p.state === 'running' ? countText(p) || p.note : p.note || WORDS[p.state]
  const icon = p.state === 'done' ? '✓' : p.state === 'failed' ? '✗' : undefined
  const text = `${p.id}${what ? ` · ${what}` : ''}`
  if (p.state !== 'running')
    return {
      text,
      icon,
      meta: ago(now - Date.parse(p.ts)),
      bar: { value: 1, tone: p.state === 'done' ? 'good' : 'bad' },
    }
  const stale = isStale(p, now, staleAfter)
  return {
    text,
    meta: stale ? `no update ${span(now - Date.parse(p.ts))}` : leftText(p, now) || ago(now - Date.parse(p.ts)),
    bar: { value: fraction(p), tone: 'accent' },
  }
}

const mount: PluginMount = (root: HTMLElement, page: PageHandle, api: Api) => {
  if (!page.live) return
  const staleAfter =
    Number(document.querySelector<HTMLMetaElement>('meta[name=wp-progress]')?.dataset.staleAfter) || STALE_AFTER
  // the ended ones the reader has clicked to, by the update that ended them
  const seenKey = `wp-progress-seen:${location.pathname}`
  let seen = new Set<string>()
  try {
    seen = new Set(JSON.parse(localStorage.getItem(seenKey) ?? '[]') as string[])
  } catch {
    /* storage unavailable */
  }
  const remember = (event: string) => {
    seen.add(event)
    try {
      localStorage.setItem(seenKey, JSON.stringify([...seen].slice(-200)))
    } catch {
      /* storage unavailable */
    }
  }

  const toasts = new Map<string, Toast>()
  // the progress each toast is of now, read on its click
  const current = new Map<string, Progress>()
  // the marker a click went to last, per id: a progress shown in several places goes to each in turn
  const turn = new Map<string, number>()

  // the page's own markers first, then those in the agent's chat messages (each a small page)
  const markers = (id: string) => {
    const all = [...root.querySelectorAll<HTMLElement>('.wp-progress[data-progress]')].filter(
      el => el.dataset.progress === id,
    )
    const inChat = (el: HTMLElement) => !!el.closest('.wp-chat')
    return [...all.filter(el => !inChat(el)), ...all.filter(inChat)]
  }

  function jump(id: string) {
    const p = current.get(id)
    if (p && p.state !== 'running') {
      remember(p.event)
      toasts.get(id)?.close()
      toasts.delete(id)
    }
    const list = markers(id)
    if (!list.length) return
    const i = ((turn.get(id) ?? -1) + 1) % list.length
    turn.set(id, i)
    const el = list[i]!
    // said first, as the page's own going-to does (src/client/scroll.ts land): a chat in focus lets go
    el.dispatchEvent(new CustomEvent('wp-land', { bubbles: true }))
    el.scrollIntoView({ block: 'center', behavior: 'instant' })
    el.classList.remove('wp-flash')
    void el.offsetWidth
    el.classList.add('wp-flash')
  }

  // a done one stays in the bar a few seconds, then goes (a failed one stays until clicked to)
  const DONE_FOR = 5000
  const leaving = new Set<string>()
  let first = true

  // `fresh`: only the markers not drawn yet (for this id); a patch of the page keeps the others' body
  function draw(fresh = false) {
    const now = Date.now()
    const list = progressOn(api.events(), api.page)
    // done before the page was opened: nothing to say again
    if (first) for (const p of list) if (p.state === 'done') remember(p.event)
    first = false
    const byId = new Map(list.map(p => [p.id, p]))
    for (const el of root.querySelectorAll<HTMLElement>('.wp-progress[data-progress]')) {
      if (fresh && el.dataset.wpDrawnFor === el.dataset.progress) continue
      drawMarker(el, byId.get(el.dataset.progress!), now, staleAfter)
    }
    for (const p of list) {
      const wanted = p.state === 'running' || !seen.has(p.event)
      let toast = toasts.get(p.id)
      if (!wanted) {
        toast?.close()
        toasts.delete(p.id)
        continue
      }
      current.set(p.id, p)
      if (p.state === 'done' && !leaving.has(p.id)) {
        leaving.add(p.id)
        setTimeout(() => {
          leaving.delete(p.id)
          if (current.get(p.id)?.state !== 'done') return
          remember(p.event)
          toasts.get(p.id)?.close()
          toasts.delete(p.id)
        }, DONE_FOR)
      }
      const { text, icon, meta, bar } = toastOf(p, now, staleAfter)
      if (!toast) {
        toast = api.toast(text, {
          kind: 'quiet',
          ms: 0,
          name: `progress-${p.id}`,
          order: -3,
          icon,
          meta,
          bar,
          onClick: () => jump(p.id),
        })
        toasts.set(p.id, toast)
      } else toast.update(text, { icon: icon ?? null, meta: meta ?? null, bar: bar ?? null })
    }
    for (const [id, toast] of toasts)
      if (!byId.has(id)) {
        toast.close()
        toasts.delete(id)
      }
  }

  draw()
  api.events.on(() => draw())
  // a patched page keeps the body of the markers it had (data-wp-drawn); one the patch brought is
  // there as the server rendered it, and drawn now
  api.onRendered(() => draw(true))
  // a marker can come later than the page: in an agent's chat message, rendered once the server
  // has it and put in without a patch. Drawn as it comes, not "waiting to start" until an update
  const isMarker = (n: Node): n is HTMLElement =>
    n instanceof HTMLElement &&
    (n.matches('.wp-progress[data-progress]') || !!n.querySelector('.wp-progress[data-progress]'))
  new MutationObserver(records => {
    if (records.some(r => [...r.addedNodes].some(isMarker))) draw(true)
  }).observe(root, { childList: true, subtree: true })
  setInterval(() => draw(), 10_000)
}

export default mount
