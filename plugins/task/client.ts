// The page's side of task lists (index.ts): a quiet toast per task list of the page, drawn from the
// log, again as updates come and every few seconds for its times. It is there while the work runs;
// a done one stays a few seconds, a failed one until the reader clicks it, which is kept per page in
// localStorage, by the update that ended it. Nothing of it is in the page's text: a link to a
// task list (`?dock=task:<id>`, the overview's line) opens the page with its window docked. A click on
// the toast opens the task list's window, docked (window.ts).
import type { PageHandle, PluginMount, Toast, ToastOptions } from '../../src/define.ts'
import { STALE_AFTER, ago, isOverdue, isStale, span, taskListsOn, thousands, type TaskList } from './state.ts'
import { taskWindows } from './window.ts'

/** A time of day, local, `10:42`. */
const clock = (ms: number) => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** How far, 0 to 1, or null without a count. */
const fraction = (p: TaskList) => (p.n != null && p.total ? p.n / p.total : null)

/**
 * What a task list's toast says, a card of two lines: its title (its plan's first heading, else its
 * id) and the time since it moved; under it the count (`2/6`) and the step it is on, or the step it
 * stopped at with the note when it failed. Every task list has a plan (`task log` refuses one
 * without); an update from before that, in the log, shows its count alone.
 */
function toastOf(
  p: TaskList,
  now: number,
  staleAfter: number,
): { text: string } & Pick<ToastOptions, 'icon' | 'meta' | 'bar' | 'sub'> {
  const text = p.plan?.title || p.id
  const lead = p.n != null && p.total != null ? `${thousands(p.n)}/${thousands(p.total)}` : undefined
  const since = ago(now - Date.parse(p.ts))
  if (p.state === 'done')
    return {
      text,
      icon: '✓',
      meta: since,
      sub: { lead, text: p.total != null ? `all ${p.total} steps done` : 'done', tone: 'good' },
      bar: { value: 1, tone: 'good' },
    }
  if (p.state === 'failed')
    return {
      text,
      icon: '✗',
      meta: since,
      sub: { lead, text: [p.plan?.step, p.note].filter(Boolean).join(': ') || 'failed', tone: 'bad' },
      bar: { value: 1, tone: 'bad' },
    }
  const stale = isStale(p, now, staleAfter)
  // with an ETA, its time in the corner (past it, how far, that alone in orange); else the time since it moved
  const over = isOverdue(p, now)
  const eta = p.due != null ? `ETA ${clock(p.due)}` : null
  return {
    text,
    meta: eta
      ? over
        ? `${eta} · ${span(now - p.due!)} over`
        : eta
      : stale
        ? `no update ${span(now - Date.parse(p.ts))}`
        : since,
    sub: { lead, text: p.plan?.step ?? '', ...(over ? { tone: 'warn' as const } : {}) },
    bar: { value: fraction(p), tone: 'accent' },
  }
}

const mount: PluginMount = (root: HTMLElement, page: PageHandle, api) => {
  if (!page.live) return
  const staleAfter =
    Number(document.querySelector<HTMLMetaElement>('meta[name=wp-task]')?.dataset.staleAfter) || STALE_AFTER
  // the ended ones the reader has clicked, by the update that ended them
  const seenKey = `wp-task-seen:${location.pathname}`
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
  // the task list each toast is of now, read on its click
  const current = new Map<string, TaskList>()

  // the task list whose window is docked: its card marked (style.css), its progress line on the window
  let docked: string | null = null
  const markDocked = () => {
    for (const id of toasts.keys()) {
      const el = document.querySelector<HTMLElement>(`.wp-toasts [data-toast="task-${CSS.escape(id)}"]`)
      el?.toggleAttribute('data-task-docked', id === docked)
    }
  }
  const windows = taskWindows(api, root, id => {
    docked = id
    draw()
  })

  // a click opens its window, docked, and again undocks it, running or ended: an ended one's card
  // stays until its ✕
  function clicked(id: string) {
    windows.toggle(id)
  }

  // an ended one's ✕: the reader has seen it, and it goes
  function dismissed(id: string) {
    const p = current.get(id)
    if (p) remember(p.event)
    toasts.get(id)?.close()
    toasts.delete(id)
    dismissable.delete(id)
  }

  // the cards with a ✕: an ended task list's (a running one has none); a card that ends is drawn
  // anew with one
  const dismissable = new Set<string>()
  let first = true
  // the task lists the toasts were last drawn from: an event of another kind changes nothing of them
  let drawnFrom = ''

  function draw() {
    const now = Date.now()
    const list = taskListsOn(api.events(), api.page)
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
      const ended = p.state !== 'running'
      // its ✕ comes and goes with its end: drawn anew
      if (toast && ended !== dismissable.has(p.id)) {
        toast.close()
        toasts.delete(p.id)
        toast = undefined
      }
      const { text, icon, meta, bar, sub } = toastOf(p, now, staleAfter)
      if (!toast) {
        if (ended) dismissable.add(p.id)
        else dismissable.delete(p.id)
        toast = api.toast(text, {
          kind: 'quiet',
          ms: 0,
          name: `task-${p.id}`,
          order: -3,
          icon,
          meta,
          sub,
          bar,
          onClick: () => clicked(p.id),
          ...(ended ? { onDismiss: () => dismissed(p.id) } : {}),
        })
        toasts.set(p.id, toast)
      } else toast.update(text, { icon: icon ?? null, meta: meta ?? null, sub: sub ?? null, bar: bar ?? null })
      windows.line(p.id, bar)
    }
    for (const [id, toast] of toasts)
      if (!byId.has(id)) {
        toast.close()
        toasts.delete(id)
      }
    markDocked()
  }

  draw()
  windows.sync(taskListsOn(api.events(), api.page))
  // the page's events changed: drawn again only when its task lists did (the reader's flags, an
  // answer, a message leave the toasts as they are); the open window when its task list's did
  api.events.on(events => {
    const list = taskListsOn(events, api.page)
    if (JSON.stringify(list) !== drawnFrom) draw()
    windows.sync(list)
  })
  setInterval(() => draw(), 10_000)
}

export default mount
