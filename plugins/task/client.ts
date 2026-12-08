// The page's side of task lists (index.ts): a quiet toast per task list of the page, drawn from the
// log, again as updates come and every few seconds for its times. It is there while the work runs;
// a done one stays a few seconds, a failed one until the reader clicks it, which is kept per page in
// localStorage, by the update that ended it. Nothing of it is in the page's text: a link to a
// task list (`?dock=task:<id>`, the overview's line) opens the page with its window docked. A click on
// the toast opens the task list's window, docked (window.ts).
//
// A task list whose page shows it in place (`::tasklist{id=…}`, block.ts) has its card only while
// that block is out of view: in view, the block says it all. A click on its card goes to the block,
// as a link to it does (api.jumpTo), and puts the block's anchor in the address (`#tasklist:<id>`),
// replaced: where the page takes the reader is always in its #.
import type { PageHandle, PluginMount, Toast, ToastOptions } from '../../src/define.ts'
import { STALE_AFTER, ago, isOverdue, isStale, span, taskListsOn, thousands, type TaskList } from './state.ts'
import { barOf, taskWindows } from './window.ts'

/** A time of day, local, `10:42`. */
const clock = (ms: number) => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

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
      bar: barOf(p),
    }
  if (p.state === 'failed')
    return {
      text,
      icon: '✗',
      meta: since,
      sub: { lead, text: [p.plan?.step, p.note].filter(Boolean).join(': ') || 'failed', tone: 'bad' },
      bar: barOf(p),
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
    bar: barOf(p),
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
  // the block that shows a task list in place, the first of its id on the page (index.ts), or null
  const blockOf = (id: string) => root.querySelector<HTMLElement>(`.wp-tasklist[data-task="${CSS.escape(id)}"]`)
  const windows = taskWindows(
    api,
    root,
    id => {
      docked = id
      draw()
    },
    blockOf,
  )
  // in view: any of it between the view's top and bottom (one hidden, in a tab not showing, isn't)
  const inView = (el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    return el.getClientRects().length > 0 && r.bottom > 0 && r.top < innerHeight
  }
  // the cards hidden because their block is in view (a card drawn anew starts shown)
  const hidden = new WeakSet<Toast>()
  /** Each card hidden while its task list's block is in view, and shown again once it is out of it. */
  function placeCards() {
    for (const [id, toast] of toasts) {
      const block = blockOf(id)
      const hide = !!block && inView(block)
      if (hide === hidden.has(toast)) continue
      if (hide) {
        toast.hide()
        hidden.add(toast)
      } else {
        toast.show()
        hidden.delete(toast)
      }
    }
  }
  // the blocks come into view and go out of it as the page scrolls, and come and go with its text
  const watching = new Set<Element>()
  const seeing = new IntersectionObserver(() => placeCards())
  function watchBlocks() {
    const now = new Set(root.querySelectorAll('.wp-tasklist[data-task]'))
    for (const el of watching) if (!now.has(el)) seeing.unobserve(el)
    for (const el of now) if (!watching.has(el)) seeing.observe(el)
    watching.clear()
    for (const el of now) watching.add(el)
    placeCards()
  }
  let pending = 0
  new MutationObserver(() => {
    cancelAnimationFrame(pending)
    pending = requestAnimationFrame(watchBlocks)
  }).observe(root, { childList: true, subtree: true })

  // a click goes to its block when the page has one, and puts the block's anchor in the address;
  // else it opens its window, docked, and again undocks it, running or ended: an ended one's card
  // stays until its ✕
  function clicked(id: string) {
    const block = blockOf(id)
    if (!block) return windows.toggle(id)
    api.jumpTo(block)
    if (block.id) {
      const url = new URL(location.href)
      url.hash = block.id
      history.replaceState(history.state, '', url)
    }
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
    placeCards()
  }

  draw()
  watchBlocks()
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
