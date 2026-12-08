// The `::tasklist{id=…}` block's island (index.ts renders the block around it): task list `id` of
// the page drawn in place, live, as its docked window draws it (window.ts `taskListWindow`): its bar,
// its progress line and its steps. The page's text only says where it goes; the plan and its ticks
// are events, so a tick or a re-plan draws it again and never touches the page's file. An id without
// a plan yet shows a quiet line, and fills in once `workpad task new` plans it.
//
// While it is in view, its corner card stays away (client.ts, which watches the block's element).
import type { ClientApi, Mount } from '../../src/define.ts'
import { keyOf, taskListsOf } from './state.ts'
import { taskOf } from './tasks.ts'
import { barOf, taskListWindow } from './window.ts'

export interface TaskListProps {
  id: string
}

const mount: Mount<TaskListProps> = (el, { id }, api: ClientApi) => {
  const empty = `<p class="wp-tasklist-empty">No task list ${id.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)} yet: it shows here once <code>workpad task new</code> plans it.</p>`
  const drawn = taskListWindow(api, id, empty, true)
  el.append(drawn.win)
  // the page may name it (`?max=task:<id>`: src/client/page/window.ts)
  drawn.win.dispatchEvent(new CustomEvent('wp-window-drawn', { bubbles: true }))

  /** Draw it from the page's events now: its steps, and its line from its latest update, else its plan's count. */
  function draw() {
    void drawn.draw()
    const events = api.events()
    const p = taskListsOf(events).get(keyOf(api.page, id))
    const steps = p ? null : taskOf(events, api.page, id)
    drawn.line(p ? barOf(p) : steps ? barOf({ ...steps, state: 'running' }) : undefined)
  }

  draw()
  const off = api.events.on(draw)
  return () => {
    off()
    drawn.end()
  }
}

export default mount
