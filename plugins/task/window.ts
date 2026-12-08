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
// docked is in the page's address (`?dock=task:<id>`, the dock's), so a link or a reload with it
// opens it, and the dock docks it.
//
// The `::tasklist{id=…}` block (block.ts) draws the same window in place on the page, with the same
// code (`taskListWindow`): its bar, its progress line and its steps. There it has the buttons a chat's
// window has: the dock's ↘ (it says it can be docked, `data-wp-dockable`, and is the window the
// address names, `?dock=task:<id>`: the dock lifts this one, so docking from the block and from the
// card are the same window) and the one that fills the view (page/window.ts, `?max=task:<id>`).
// Under its steps it has the task list's chat (`task-<id>`, state.ts chatOf): an ordinary chat of the
// page (plugins/chat), drawn as a band across the window as a form's chat is, so it docks, links
// (`#chat:task-<id>`) and counts its unread as any chat; docked or maximized it comes along. The
// window the card docks on a page without the block has it too: docked is docked. The card never does.
import type { Api, ToastBar } from '../../src/define.ts'
import { viewParam } from '../../src/client/url.ts'
import { maximizeButton } from '../../src/icons.ts'
import { PLAN, TICK, UPDATE, chatOf, type TaskList } from './state.ts'
import { taskOf, windowTextOf, withoutTitle } from './tasks.ts'

/** The window's id; the address names it `task:<id>` (plugins/dock maps the one to the other). */
export const windowIdOf = (id: string) => `task-window:${id}`

/** How far, 0 to 1, or null without a count. */
const fraction = (p: Pick<TaskList, 'n' | 'total'>) => (p.n != null && p.total ? p.n / p.total : null)

/** A task list's progress line, its card's and its window's: full and green done, full and red failed, else how far. */
export function barOf(p: Pick<TaskList, 'n' | 'total' | 'state'>): ToastBar {
  if (p.state === 'done') return { value: 1, tone: 'good' }
  if (p.state === 'failed') return { value: 1, tone: 'bad' }
  return { value: fraction(p), tone: 'accent' }
}

/** The events a task list's window is drawn from: its plan, its ticks and its updates. */
const drawnFrom = (api: Api, id: string) =>
  api
    .events()
    .filter(e => e.page === api.page && e.data?.id === id && (e.type === PLAN || e.type === TICK || e.type === UPDATE))
    .map(e => e.id)
    .join(' ')

/**
 * Task list `id` drawn as a window: its title in the bar, its plan as it is read in the body (without
 * the heading the title comes from), and its progress line directly under its bar (`line`). `draw`
 * draws it again when its events changed since; `empty` is what its body holds while it has no plan.
 * The docked window and the block are each one; the block's (`inPlace`) is the one the address docks
 * and maximizes, with the buttons for both.
 */
export function taskListWindow(api: Api, id: string, empty = '', inPlace = false) {
  const win = document.createElement('section')
  win.className = 'wp-window wp-task-window'
  win.innerHTML =
    '<header class="wp-window-bar"><span class="wp-window-name"><span class="wp-window-title"></span></span>' +
    `<span class="wp-window-buttons"></span>${inPlace ? maximizeButton() : ''}</header><div class="wp-window-body"></div>`
  if (inPlace) {
    win.id = windowIdOf(id)
    win.setAttribute('data-wp-dockable', '')
    win.setAttribute('data-wp-max-key', `task:${id}`)
  }
  // what it was drawn from: the task list's events, so another event changes nothing
  let from: string | null = null
  let ended = false

  // the task list's chat, in every window of it (the block's, and the one the card docks): under the
  // steps, after the body (which is drawn anew), its title the task list's; drawn again only when that changes.
  // Unfolded it is the glimpse's height (base.css --wp-chat-glimpse), whatever it holds, its messages
  // scrolling in it; folded, its bar (style.css)
  const chat = Object.assign(document.createElement('div'), { className: 'wp-task-chat' })
  win.append(chat)
  // its window drawn (plugins/chat says so): the steps have the room they keep, to centre in
  chat.addEventListener('wp-chat-window', () => requestAnimationFrame(() => centre()))
  let chatTitle: string | null = null
  async function drawChat(title: string) {
    if (title === chatTitle) return
    chatTitle = title
    const name = chatOf(id)
    const quote = (s: string) => s.replace(/[&"]/g, c => (c === '&' ? '&amp;' : '&quot;'))
    const html = await api.blocks(
      `::chat-thread{chat="${name}" title="${quote(title)}" anchor="chat:${name}" band="true" height="var(--wp-chat-glimpse)"}`,
    )
    if (ended || chatTitle !== title) return
    chat.innerHTML = html
  }

  async function draw() {
    const now = drawnFrom(api, id)
    if (now === from) return
    from = now
    const steps = taskOf(api.events(), api.page, id)
    win.querySelector('.wp-window-title')!.textContent = steps?.title || id
    void drawChat(steps?.title || id)
    win.toggleAttribute('data-wp-empty', !steps)
    const text = windowTextOf(api.events(), api.page, id)
    const html = text ? await api.blocks(withoutTitle(text)) : empty
    // drawn again meanwhile, or ended: that one is what shows
    if (ended || from !== now) return
    const content = win.querySelector<HTMLElement>('.wp-window-body')!
    if (content.innerHTML !== html) content.innerHTML = html
    centre()
  }

  // whether it has been scrolled to its current step since it was docked: once as it opens docked
  // (from the card, the block's ↘, or the address), never on a tick; undocked, it is ready again
  let centred = false
  const content = () => win.querySelector<HTMLElement>('.wp-window-body')!
  /**
   * Docked, its own scroller (not the page) is scrolled so the current step, the first open one (the
   * ringed one), is in the middle of the dock; the description above scrolls away. Not in place on
   * the page, not maximized; with no open step (all done, or none) it stays at the top. Only once
   * its chat is drawn under the steps, which takes from the dock's height what the steps have.
   */
  function centre() {
    if (centred || !win.hasAttribute('data-wp-docked')) return
    const body = content()
    if (!body.firstChild || !chat.querySelector('.wp-chat-window, .wp-error')) return
    centred = true
    if (win.hasAttribute('data-wp-maximized')) return
    const step = body.querySelector<HTMLElement>('[aria-current="step"]')
    if (!step) return
    const box = body.getBoundingClientRect()
    const at = step.getBoundingClientRect()
    const middle = at.top - box.top + body.scrollTop + at.height / 2
    body.scrollTo({ top: Math.max(0, middle - body.clientHeight / 2) })
  }
  new MutationObserver(() => {
    if (win.hasAttribute('data-wp-docked')) centre()
    else centred = false
  }).observe(win, { attributes: true, attributeFilter: ['data-wp-docked'] })

  /** The progress line directly under its bar, as thin as the card's (`barOf`); none without one. */
  function line(bar: ToastBar | undefined) {
    let el = win.querySelector<HTMLElement>(':scope > .wp-toast-bar')
    if (!bar) return void el?.remove()
    if (!el) {
      el = Object.assign(document.createElement('span'), { className: 'wp-toast-bar' })
      el.append(document.createElement('span'))
      win.querySelector(':scope > .wp-window-bar')!.after(el)
    }
    el.dataset.tone = bar.tone ?? 'accent'
    el.toggleAttribute('data-indeterminate', bar.value == null)
    el.style.setProperty('--wp-toast-bar', bar.value == null ? '' : `${Math.max(0, Math.min(1, bar.value)) * 100}%`)
  }

  return {
    win,
    draw,
    line,
    /** It is gone: a draw still under way leaves it as it is. */
    end() {
      ended = true
    },
  }
}

/** The window of a task list, opened and docked; at most one is open at a time, as the dock holds one. */
export function taskWindows(
  api: Api,
  root: HTMLElement,
  onDocked: (id: string | null) => void = () => {},
  // the page's block for a task list (block.ts): its window is the one that docks, so none is opened
  blockOf: (id: string) => HTMLElement | null = () => null,
) {
  const body = root.closest<HTMLElement>('.wp-body') ?? root.querySelector<HTMLElement>('.wp-body') ?? root
  // the task list the page's address docks (`?dock=task:<id>`, which the dock writes: plugins/dock)
  const linked = (): string | null => /^task:(.+)$/.exec(viewParam('dock') ?? '')?.[1] ?? null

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

  interface Open extends ReturnType<typeof taskListWindow> {
    id: string
    observer: MutationObserver
  }
  let open: Open | null = null

  function close() {
    if (!open) return
    open.observer.disconnect()
    open.end()
    open.win.remove()
    open = null
    onDocked(null)
  }

  /** Open task list `id`'s window and dock it. */
  function show(id: string) {
    const inBlock = blockOf(id)?.querySelector<HTMLElement>('.wp-task-window')
    if (inBlock) {
      if (!inBlock.hasAttribute('data-wp-docked')) inBlock.dispatchEvent(new CommandEvent('command', { command: '--dock' }))
      return
    }
    if (open?.id !== id) {
      close()
      const drawn = taskListWindow(api, id)
      const win = drawn.win
      win.id = windowIdOf(id)
      win.setAttribute('data-wp-dockable', '')
      // once docked, the dock letting it go ends it
      let docked = false
      const observer = new MutationObserver(() => {
        if (win.hasAttribute('data-wp-docked')) {
          docked = true
          onDocked(id)
        } else if (docked) close()
      })
      observer.observe(win, { attributes: true, attributeFilter: ['data-wp-docked'] })
      open = { ...drawn, id, observer }
      placeOf().append(win)
      void drawn.draw()
    }
    const win = open!.win
    // the dock docks the window the address names as it comes (a link, a reload); any other, it is told to
    requestAnimationFrame(() => {
      if (open?.win === win && !win.hasAttribute('data-wp-docked'))
        win.dispatchEvent(new CommandEvent('command', { command: '--dock' }))
    })
  }

  /** A click on the toast: task list `id`'s window docked, or, already docked, undocked (which ends it). */
  function toggle(id: string) {
    const inBlock = blockOf(id)?.querySelector<HTMLElement>('.wp-task-window')
    if (inBlock) return void inBlock.dispatchEvent(new CommandEvent('command', { command: '--dock' }))
    if (open?.id === id && open.win.hasAttribute('data-wp-docked'))
      open.win.dispatchEvent(new CommandEvent('command', { command: '--undock' }))
    else show(id)
  }

  /** The card's progress line, directly under the bar of task list `id`'s window while it is open. */
  function line(id: string, bar: ToastBar | undefined) {
    if (open?.id === id) open.line(bar)
  }

  return {
    show,
    toggle,
    line,
    /** The page's task lists now: the open window drawn again when its own changed, opened as the address docks it (a link, a reload). */
    sync(list: TaskList[]) {
      if (!open) {
        const id = linked()
        // the block's window is docked by the dock itself, as the address names it
        if (id && !blockOf(id) && list.some(t => t.id === id)) show(id)
        return
      }
      void open.draw()
    },
  }
}
