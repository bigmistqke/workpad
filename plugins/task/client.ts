/**
 * The page's side of task lists, drawn from the log.
 *
 * The page's side of task lists (index.ts): a quiet toast in the corner, drawn from the log, again as
 * updates come and every few seconds for its times. A task list is there while the work runs; an
 * ended one until the reader has seen it (its card's ✕, or opening it from the shared card's list),
 * which is kept per page in localStorage, by the update that ended it. Up to SHARED_FROM - 1 task
 * lists there have a card each; from SHARED_FROM on they share one card, which unfolds to a list of
 * them (a page can have many, and a card each covered the page). Nothing of it is in the page's text: a link to a task list
 * (`?dock=task:<id>`, the overview's line) opens the page with its window docked. A click on a card,
 * or a row of the list, opens the task list's window, docked (window.ts).
 */
import type { PageHandle, PluginMount, Toast, ToastBar, ToastOptions, ToastPart, ToastSub } from '../../src/define.ts'
import { STALE_AFTER, ago, isOverdue, isStale, span, taskListsOn, countText, type TaskList } from './state.ts'
import { barOf, taskWindows } from './window.ts'

/** From how many task lists on a page they share one card: fewer have a card each. */
export const SHARED_FROM = 3

/** A task list's name: its plan's title, else its id. */
const titleOf = (p: TaskList) => p.plan?.title || p.id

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
  const text = titleOf(p)
  const lead = countText(p) || undefined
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
  const eta: ToastPart[] | null = p.due != null ? [{ label: 'ETA', text: clock(p.due) }] : null
  return {
    text,
    meta: eta
      ? over
        ? [...eta, { text: `${span(now - p.due!)} over`, chip: true, tone: 'warn' as const }]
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

  // the task list whose window is docked: its card, or its row in the shared card's list, marked
  // (style.css), its progress line on the window
  let docked: string | null = null
  const markDocked = () => {
    for (const id of toasts.keys()) {
      const el = document.querySelector<HTMLElement>(`.wp-toasts [data-toast="task-${CSS.escape(id)}"]`)
      el?.toggleAttribute('data-task-docked', id === docked)
    }
    if (shared) for (const [id, row] of shared.rows) row.toggleAttribute('data-task-docked', id === docked)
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

  /** Task list `p`'s own card, the corner's when it is the only one there. */
  function drawCard(p: TaskList, now: number) {
    let toast = toasts.get(p.id)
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
  }

  // Two or more task lists share one card (`data-toast="tasks"`, no task list's id can be that): it
  // counts them, names the one moved last, and a click unfolds the list of them above it, a row
  // each, which docks that one's window. Its rows are buttons, so they are the toast's panel, not
  // inside it (src/client/toast.ts). A failed one not yet opened turns it to the alert colour and
  // names it; opening an ended one from its row is seeing it, as is its row's ✕ (an ended one's, as
  // its own card's ✕), so it leaves.
  let shared: { toast: Toast; panel: HTMLElement; rows: Map<string, HTMLButtonElement> } | null = null

  /** Unfold the shared card's list, or fold it; the card says which (aria-expanded). */
  function fold(open: boolean) {
    if (!shared) return
    shared.panel.hidden = !open
    document.querySelector('.wp-toasts [data-toast=tasks]')?.setAttribute('aria-expanded', String(open))
  }

  // a row: that task list's window docked (or undocked, as a card's click), the list folded back
  function picked(id: string) {
    fold(false)
    const p = current.get(id)
    if (p && p.state !== 'running') remember(p.event)
    windows.toggle(id)
    draw()
  }

  /**
   * A row of the shared card's list: the task list's title, and its count or how it ended; an ended
   * one's ✕ beside it, which puts it away unopened. The row and its ✕ are two buttons in one line
   * (`.wp-task-line`): a button holds no other.
   */
  function rowOf(id: string) {
    const line = document.createElement('div')
    line.className = 'wp-task-line'
    const row = document.createElement('button')
    row.type = 'button'
    row.className = 'wp-task-row'
    row.dataset.task = id
    row.append(
      Object.assign(document.createElement('span'), { className: 'wp-task-row-title' }),
      Object.assign(document.createElement('span'), { className: 'wp-task-row-count' }),
    )
    row.addEventListener('click', () => picked(id))
    const x = document.createElement('button')
    x.type = 'button'
    x.className = 'wp-task-row-dismiss'
    x.textContent = '✕'
    x.hidden = true
    x.addEventListener('click', () => {
      const p = current.get(id)
      if (p) remember(p.event)
      draw()
    })
    line.append(row, x)
    return row
  }

  function drawShared(shown: TaskList[], now: number) {
    const failed = shown.filter(p => p.state === 'failed')
    const ended = shown.filter(p => p.state !== 'running').length
    const running = shown.length - ended
    const text = `${shown.length} task lists`
    const meta: ToastPart[] = [running && `${running} running`, ended && `${ended} ended`]
      .filter(Boolean)
      .map(text => ({ text: text as string, chip: true }))
    // the one moved last; moved in the same millisecond, the later in the log
    const newest = shown.reduce((a, b) => (Date.parse(b.ts) >= Date.parse(a.ts) ? b : a))
    const sub: ToastSub = failed.length
      ? { text: `${failed.map(titleOf).join(', ')} failed`, tone: 'bad' }
      : { text: `newest: ${titleOf(newest)}`, lead: ago(now - Date.parse(newest.ts)) }
    const kind = failed.length ? 'alert' : 'quiet'
    // how far they are together: the steps done of all the steps of those with a count
    const counted = shown.filter(p => p.total)
    const total = counted.reduce((sum, p) => sum + p.total!, 0)
    const done = counted.reduce((sum, p) => sum + (p.state === 'done' ? p.total! : (p.n ?? 0)), 0)
    const bar: ToastBar = { value: total ? done / total : null, tone: 'accent' }
    if (!shared) {
      const panel = document.createElement('div')
      panel.className = 'wp-task-rows'
      panel.setAttribute('role', 'group')
      panel.ariaLabel = 'Task lists'
      panel.hidden = true
      const toast = api.toast(text, {
        kind,
        ms: 0,
        name: 'tasks',
        order: -3,
        meta,
        sub,
        bar,
        panel,
        onClick: () => fold(!!shared?.panel.hidden),
      })
      shared = { toast, panel, rows: new Map() }
      fold(false)
    } else shared.toast.update(text, { kind, meta, sub, bar })
    // its rows in the task lists' order: each kept, its words changed; a new one made, a gone one removed
    const { panel, rows } = shared
    shown.forEach((p, i) => {
      let row = rows.get(p.id)
      if (!row) rows.set(p.id, (row = rowOf(p.id)))
      const title = row.firstElementChild!
      const count = row.lastElementChild!
      if (title.textContent !== titleOf(p)) title.textContent = titleOf(p)
      const said = p.state !== 'running' ? p.state : countText(p)
      if (count.textContent !== said) count.textContent = said
      row.dataset.state = p.state
      const x = row.nextElementSibling as HTMLButtonElement
      x.hidden = p.state === 'running'
      x.ariaLabel = `Put away ${titleOf(p)}`
      const line = row.parentElement!
      if (panel.children[i] !== line) panel.insertBefore(line, panel.children[i] ?? null)
    })
    for (const [id, row] of rows)
      if (!shown.some(p => p.id === id)) {
        row.parentElement!.remove()
        rows.delete(id)
      }
  }

  function draw() {
    const now = Date.now()
    const list = taskListsOn(api.events(), api.page)
    drawnFrom = JSON.stringify(list)
    // done before the page was opened: nothing to say again
    if (first) for (const p of list) if (p.state === 'done') remember(p.event)
    first = false
    // the ones the corner shows: running, or ended and not yet seen
    const shown = list.filter(p => p.state === 'running' || !seen.has(p.event))
    current.clear()
    for (const p of shown) current.set(p.id, p)
    // a few have a card each; from SHARED_FROM on they share one
    const own = shown.length < SHARED_FROM ? shown : []
    const owned = new Set(own.map(p => p.id))
    for (const [id, toast] of toasts)
      if (!owned.has(id)) {
        toast.close()
        toasts.delete(id)
        dismissable.delete(id)
      }
    for (const p of own) drawCard(p, now)
    if (shown.length >= SHARED_FROM) drawShared(shown, now)
    else if (shared) {
      shared.toast.close()
      shared = null
    }
    for (const p of shown) windows.line(p.id, barOf(p))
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
  // the page's address changed by a link followed on the page (src/client/destination.ts): the window it docks
  document.addEventListener('wp-view', () => windows.sync(taskListsOn(api.events(), api.page)))
}

export default mount
