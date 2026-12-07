// A task list's window (client.ts opens it when its toast is clicked): the task list as it is read,
// docked. Its plan with its ticks folded in, read from the page's events as everywhere else (tasks.ts
// `taskOf`), rendered as the page renders markdown (`api.blocks`): the timeline, the `:when` stamps,
// the "How it went" details. Its bar names it by the task list's title (the plan's first heading,
// else its id), so its body starts after that heading; the dock's buttons go in its bar.
//
// It says it can be docked (`data-wp-dockable`) and is docked as it opens (the command `--dock`,
// plugins/dock), so it is the dock's window with nothing of its own drawn around it. It has no place
// on the page: it sits in a part of the reading area hidden until found, which the dock keeps drawn
// for the window it lifts out of it, and it exists only while docked. Once the dock lets it go (its
// ✕, or another window docked), it is gone, and a click on the toast opens it again. Which one is
// open is kept per page in this browser, so after a reload it opens again, and the dock, which keeps
// it by its id, docks it again.
import type { Api, ToastBar } from '../../src/define.ts'
import { PLAN, TICK, UPDATE, type TaskList } from './state.ts'
import { taskOf, windowTextOf, withoutTitle } from './tasks.ts'

/** The window's id: its own, not `task:<id>`, which a link to the task list's toast is. */
export const windowIdOf = (id: string) => `task-window:${id}`

/** The window of a task list, opened and docked; at most one is open at a time, as the dock holds one. */
export function taskWindows(api: Api, root: HTMLElement, onDocked: (id: string | null) => void = () => {}) {
  const body = root.closest<HTMLElement>('.wp-body') ?? root.querySelector<HTMLElement>('.wp-body') ?? root
  const openKey = `wp-task-window:${location.pathname}`
  const stored = (): string | null => {
    try {
      const v = JSON.parse(localStorage.getItem(openKey) ?? 'null')
      return typeof v === 'string' ? v : null
    } catch {
      return null
    }
  }
  const store = (id: string | null) => {
    try {
      if (id) localStorage.setItem(openKey, JSON.stringify(id))
      else localStorage.removeItem(openKey)
    } catch {
      /* storage unavailable */
    }
  }

  // where the windows are: in the reading area, where the dock looks, hidden until found, so nothing
  // shows there (the dock keeps the way to a docked window drawn, and all beside it hidden)
  let place: HTMLElement | null = null
  const placeOf = () => {
    if (!place?.isConnected) {
      place = document.createElement('div')
      place.className = 'wp-task-windows'
      place.setAttribute('hidden', 'until-found')
      body.append(place)
    }
    return place
  }

  interface Open {
    id: string
    win: HTMLElement
    // what it was drawn from: the task list's events, so another event changes nothing
    from: string
    observer: MutationObserver
  }
  let open: Open | null = null

  /** The events a task list's window is drawn from: its plan, its ticks and its updates. */
  const drawnFrom = (id: string) =>
    api
      .events()
      .filter(e => e.page === api.page && e.data?.id === id && (e.type === PLAN || e.type === TICK || e.type === UPDATE))
      .map(e => e.id)
      .join(' ')

  /** What the window shows: the plan as it is read, without its title, which is in its bar. */
  async function draw(o: Open) {
    const from = drawnFrom(o.id)
    o.from = from
    const steps = taskOf(api.events(), api.page, o.id)
    o.win.querySelector('.wp-window-title')!.textContent = steps?.title || o.id
    const text = windowTextOf(api.events(), api.page, o.id)
    const html = text ? await api.blocks(withoutTitle(text)) : ''
    // drawn again meanwhile, or closed: that one is what shows
    if (open !== o || o.from !== from) return
    const content = o.win.querySelector<HTMLElement>('.wp-window-body')!
    if (content.innerHTML !== html) content.innerHTML = html
  }

  function close() {
    if (!open) return
    open.observer.disconnect()
    open.win.remove()
    open = null
    store(null)
    onDocked(null)
  }

  /** Open task list `id`'s window and dock it. */
  function show(id: string) {
    if (open?.id !== id) {
      close()
      const win = document.createElement('section')
      win.className = 'wp-window wp-task-window'
      win.id = windowIdOf(id)
      win.setAttribute('data-wp-dockable', '')
      win.innerHTML =
        '<header class="wp-window-bar"><span class="wp-window-name"><span class="wp-window-title"></span></span>' +
        '<span class="wp-window-buttons"></span></header><div class="wp-window-body"></div>'
      // once docked, the dock letting it go ends it
      let docked = false
      const observer = new MutationObserver(() => {
        if (win.hasAttribute('data-wp-docked')) {
          docked = true
          onDocked(id)
        } else if (docked) close()
      })
      observer.observe(win, { attributes: true, attributeFilter: ['data-wp-docked'] })
      open = { id, win, from: '', observer }
      store(id)
      placeOf().append(win)
      void draw(open)
    }
    const win = open!.win
    // the dock docks the window it kept as it comes (after a reload); any other, it is told to
    requestAnimationFrame(() => {
      if (open?.win === win && !win.hasAttribute('data-wp-docked'))
        win.dispatchEvent(new CommandEvent('command', { command: '--dock' }))
    })
  }

  /** A click on the toast: task list `id`'s window docked, or, already docked, undocked (which ends it). */
  function toggle(id: string) {
    if (open?.id === id && open.win.hasAttribute('data-wp-docked'))
      open.win.dispatchEvent(new CommandEvent('command', { command: '--undock' }))
    else show(id)
  }

  /** The card's progress line, along the bottom edge of task list `id`'s window while it is open. */
  function line(id: string, bar: ToastBar | undefined) {
    if (open?.id !== id) return
    let el = open.win.querySelector<HTMLElement>(':scope > .wp-toast-bar')
    if (!bar) return void el?.remove()
    if (!el) {
      el = Object.assign(document.createElement('span'), { className: 'wp-toast-bar' })
      el.append(document.createElement('span'))
      open.win.append(el)
    }
    el.dataset.tone = bar.tone ?? 'accent'
    el.toggleAttribute('data-indeterminate', bar.value == null)
    el.style.setProperty('--wp-toast-bar', bar.value == null ? '' : `${Math.max(0, Math.min(1, bar.value)) * 100}%`)
  }

  return {
    show,
    toggle,
    line,
    /** The page's task lists now: the open window drawn again when its own changed, opened again after a reload. */
    sync(list: TaskList[]) {
      if (!open) {
        const id = stored()
        if (id && list.some(t => t.id === id)) show(id)
        else if (id) store(null)
        return
      }
      if (drawnFrom(open.id) !== open.from) void draw(open)
    },
  }
}
