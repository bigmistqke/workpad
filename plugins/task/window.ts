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
// Under its steps it has the task list's chat (`task-<id>`, state.ts chatOf): an ordinary chat of the
// page (plugins/chat), drawn as a band across the window as a form's chat is, so it links
// (`#chat:task-<id>`) and counts its unread as any chat, and comes along with the docked window. The
// card never has it.
import { Idiomorph } from 'idiomorph'
import type { Api, ToastBar } from '../../src/define.ts'
import { viewParam } from '../../src/client/url.ts'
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
 * The steps drawn again in place: what stays the same stays the same element, so a details the reader
 * opened (a step's log, how it went) stays open, and its scroll stays; the new render never opens one.
 */
function patch(content: HTMLElement, html: string) {
  Idiomorph.morph(content, html, {
    morphStyle: 'innerHTML',
    restoreFocus: false,
    callbacks: {
      beforeAttributeUpdated: (name, el, how) => !(name === 'open' && how === 'remove' && el instanceof HTMLDetailsElement),
    },
  })
}

/**
 * Task list `id` drawn as a window: its title in the bar, its plan as it is read in the body (without
 * the heading the title comes from), and its progress line directly under its bar (`line`). `draw`
 * draws it again when its events changed since.
 */
export function taskListWindow(api: Api, id: string) {
  const win = document.createElement('section')
  win.className = 'wp-window wp-task-window'
  win.innerHTML =
    '<header class="wp-window-bar"><span class="wp-window-name"><span class="wp-window-title"></span></span>' +
    '<span class="wp-window-buttons"></span></header><div class="wp-window-body"></div>'
  // what it was drawn from: the task list's events, so another event changes nothing
  let from: string | null = null
  let ended = false

  // the task list's chat: under the steps, after the body (which is drawn anew), its title the task
  // list's; drawn again only when that changes. Unfolded it is the glimpse's height (base.css
  // --wp-chat-glimpse), whatever it holds, its messages scrolling in it; folded, its bar (style.css).
  // It starts folded to its bar, which counts its unread (src/client/page/window.ts keeps the
  // reader's fold, until the card docks the window again: `toggle`)
  const chat = Object.assign(document.createElement('div'), { className: 'wp-task-chat' })
  chat.setAttribute('data-wp-start-folded', '')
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
    const text = windowTextOf(api.events(), api.page, id)
    const html = text ? await api.blocks(withoutTitle(text)) : ''
    // drawn again meanwhile, or ended: that one is what shows
    if (ended || from !== now) return
    const content = win.querySelector<HTMLElement>('.wp-window-body')!
    if (content.innerHTML !== html) patch(content, html)
    centre()
  }

  // whether it has been scrolled to its current step since it was docked: once as it opens docked
  // (from the card or the address), never on a tick; undocked, it is ready again
  let centred = false
  const content = () => win.querySelector<HTMLElement>('.wp-window-body')!
  /**
   * Docked, its own scroller (not the page) is scrolled so the current step, the first open one (the
   * ringed one), is in the middle of the dock; the description above scrolls away. With no open step (all done, or none) it stays at the top. Only once
   * its chat is drawn under the steps, which takes from the dock's height what the steps have.
   */
  function centre() {
    if (centred || !win.hasAttribute('data-wp-docked')) return
    const body = content()
    if (!body.firstChild || !chat.querySelector('.wp-chat-window, .wp-error')) return
    centred = true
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

  /**
   * A click on the toast: task list `id`'s window docked, or, already docked, undocked (which ends it).
   * Docked so, its chat starts folded again, whatever the reader did with it the last time.
   */
  function toggle(id: string) {
    if (open?.id === id && open.win.hasAttribute('data-wp-docked'))
      open.win.dispatchEvent(new CommandEvent('command', { command: '--undock' }))
    else {
      document.dispatchEvent(new CustomEvent('wp-fold-reset', { detail: `chat:${chatOf(id)}` }))
      show(id)
    }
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
        if (id && list.some(t => t.id === id)) show(id)
        return
      }
      void open.draw()
    },
  }
}
