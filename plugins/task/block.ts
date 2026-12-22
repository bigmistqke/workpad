/**
 * The `::task` block in the browser: a task list's window drawn in the page, following it live.
 *
 * The same window the card docks (window.ts `taskListWindow`), in the block's place: its title, its
 * progress line, its description and steps, and its chat. Of the page it is on, it follows the
 * page's events as the docked one does. Of another page, it loads that page's task events, and again
 * each time the server says another page's events changed (`wp-status`); its chat is on that page,
 * where its title links to.
 */
import type { Mount, WpEvent } from '../../src/define.ts'
import { PLAN, TICK, UPDATE, taskListsOn } from './state.ts'
import { barOf, taskListWindow } from './window.ts'

/** The block's props (index.ts): the task list's id and the pad it was planned on. */
export interface TaskBlockProps {
  id: string
  pad: string
}

const mount: Mount<TaskBlockProps> = (el, { id, pad: page }, api) => {
  const own = page === api.pad
  let elsewhere: WpEvent[] = []
  const events = own ? () => api.events() : () => elsewhere
  const drawn = taskListWindow(api, id, { page, events })
  el.append(drawn.win)

  function draw() {
    const p = taskListsOn(events(), page).find(t => t.id === id)
    drawn.line(p ? barOf(p) : undefined)
    void drawn.draw()
  }

  // another page's task events, loaded whole: only that page's, only a task list's kinds
  let loading = 0
  async function load() {
    const n = ++loading
    try {
      const q = `pad=${encodeURIComponent(page)}&type=${[PLAN, TICK, UPDATE].join(',')}`
      const res = await fetch(api.url(`/api/wp/events?${q}`))
      if (!res.ok || n !== loading) return
      elsewhere = await res.json()
    } catch {
      return
    }
    draw()
  }

  if (own) {
    draw()
    const off = api.events.on(draw)
    return () => {
      off()
      drawn.end()
    }
  }
  void load()
  document.addEventListener('wp-status', load)
  return () => {
    document.removeEventListener('wp-status', load)
    drawn.end()
  }
}

export default mount
