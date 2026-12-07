// The page's side of progress (index.ts): a quiet toast per progress of the page, drawn from the
// log, again as updates come and every few seconds for its times. It is there while the work runs;
// a done one stays a few seconds, a failed one until the reader clicks it, which is kept per page in
// localStorage, by the update that ended it. Nothing of it is in the page's text: a link to a
// progress (`#progress:<id>`, the overview's line) opens the page and lights its toast up.
import type { PageHandle, PluginMount, Toast, ToastOptions } from '../../src/define.ts'
import { STALE_AFTER, ago, countText, isStale, leftText, progressOn, span, type Progress } from './state.ts'

const WORDS = { running: 'running', done: 'done', failed: 'failed' } as const

/** How far, 0 to 1, or null without a count. */
const fraction = (p: Progress) => (p.n != null && p.total ? p.n / p.total : null)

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

/** The progress a link names, `#progress:<id>`; null for any other hash. */
function linked(): string | null {
  try {
    const m = /^#progress:(.+)$/.exec(decodeURIComponent(location.hash))
    return m ? m[1]! : null
  } catch {
    return null
  }
}

/** A toast lit up a moment, as a link's target is (scroll.ts), keeping its round ends. */
function flash(el: HTMLElement) {
  const tone = getComputedStyle(el).getPropertyValue('--accent').trim() || '#1d5bbf'
  el.animate(
    [
      { outline: `3px solid ${tone}`, outlineOffset: '3px' },
      { outline: '3px solid transparent', outlineOffset: '3px' },
    ],
    {
      duration: 2000,
      easing: 'ease-out',
    },
  )
}

const mount: PluginMount = (_root: HTMLElement, page: PageHandle, api) => {
  if (!page.live) return
  const staleAfter =
    Number(document.querySelector<HTMLMetaElement>('meta[name=wp-progress]')?.dataset.staleAfter) || STALE_AFTER
  // the ended ones the reader has clicked, by the update that ended them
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

  // a click on an ended one says the reader has seen it: it goes
  function clicked(id: string) {
    const p = current.get(id)
    if (!p || p.state === 'running') return
    remember(p.event)
    toasts.get(id)?.close()
    toasts.delete(id)
  }

  // a done one stays in the stack a few seconds, then goes (a failed one stays until clicked)
  const DONE_FOR = 5000
  const leaving = new Set<string>()
  let first = true
  // the progress the markers were last drawn from: an event of another kind changes nothing of them
  let drawnFrom = ''

  function draw() {
    const now = Date.now()
    const list = progressOn(api.events(), api.page)
    drawnFrom = JSON.stringify(list)
    // done before the page was opened: nothing to say again
    if (first) for (const p of list) if (p.state === 'done') remember(p.event)
    first = false
    const byId = new Map(list.map(p => [p.id, p]))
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
          onClick: () => clicked(p.id),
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

  // a link to a progress: its toast lit up (the page stays at its top: the progress has no place in it)
  const toLinked = () => {
    const id = linked()
    const el = id && document.querySelector<HTMLElement>(`.wp-toasts [data-toast="progress-${CSS.escape(id)}"]`)
    if (el) flash(el)
  }

  draw()
  // the page's events changed: drawn again only when its progress did (the reader's flags, an
  // answer, a message leave the toasts as they are)
  api.events.on(events => {
    if (JSON.stringify(progressOn(events, api.page)) !== drawnFrom) draw()
  })
  setInterval(() => draw(), 10_000)
  toLinked()
  addEventListener('hashchange', toLinked)
}

export default mount
