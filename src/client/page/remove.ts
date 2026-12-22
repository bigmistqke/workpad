/**
 * The overview's context menu on a page's card, and the dialog that confirms archiving or deleting it.
 *
 * Right-click a card (or its menu key, Shift+F10) for a menu at the pointer: Archive, Delete…. Each
 * opens the dialog for that one: what it does, what still waits on the page (questions for you,
 * messages unread or that no agent received, task lists still running), and its button, red for
 * Delete. It asks the page's project (POST <base>/api/wp/archive or /destroy, with the token's
 * cookie); the card then leaves with the overview's next live update. The dialog is the browser's
 * own <dialog>: Esc and Cancel close it. It sits outside what a live update writes again.
 */

const ACTIONS = {
  archive: {
    title: (page: string) => `Archive “${page}”?`,
    text: 'It leaves the overview. Kept as markdown in .workpad/archive, with what was answered on it.',
    button: 'Archive',
  },
  destroy: {
    title: (page: string) => `Delete “${page}” for good?`,
    text: 'Its file and everything said on it are removed. Nothing is kept.',
    button: 'Delete',
  },
} as const

type How = keyof typeof ACTIONS

let dialog: HTMLDialogElement | null = null
/** what the dialog is open for: the page's project's path, its id, and what to do */
let target: { base: string; page: string; how: How } | null = null

function make(): HTMLDialogElement {
  const d = document.createElement('dialog')
  d.className = 'wp-remove'
  const title = document.createElement('h3')
  title.className = 'wp-remove-title'
  const body = document.createElement('div')
  body.className = 'wp-remove-body'
  const text = document.createElement('p')
  text.className = 'wp-remove-text'
  const pending = document.createElement('div')
  pending.className = 'wp-remove-pending'
  const error = document.createElement('p')
  error.className = 'wp-remove-error'
  error.hidden = true
  body.append(text, pending, error)
  const footer = document.createElement('footer')
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  cancel.addEventListener('click', () => d.close())
  const go = document.createElement('button')
  go.type = 'button'
  go.className = 'wp-remove-go'
  go.addEventListener('click', () => void act(d))
  footer.append(cancel, go)
  d.append(title, body, footer)
  document.body.append(d)
  return d
}

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`)

/** What still waits on the card's page, a line each: its counts (render.ts removable), its running task lists. */
function waiting(row: HTMLElement): string[] {
  const [open = 0, unread = 0, unreceived = 0] = (row.dataset.wpWaiting ?? '').split(' ').map(Number)
  const tasks = [...row.querySelectorAll('.wp-board-task-title')].map(t => t.textContent ?? '')
  return [
    open > 0 && plural(open, 'question waiting for you', 'questions waiting for you'),
    unread > 0 && plural(unread, 'message you haven’t read', 'messages you haven’t read'),
    unreceived > 0 && plural(unreceived, 'message no agent received', 'messages no agent received'),
    ...tasks.map(t => `a task list still running: ${t}`),
  ].filter((x): x is string => !!x)
}

async function act(d: HTMLDialogElement) {
  if (!target) return
  const go = d.querySelector<HTMLButtonElement>('.wp-remove-go')!
  const error = d.querySelector<HTMLElement>('.wp-remove-error')!
  go.disabled = true
  error.hidden = true
  try {
    const res = await fetch(`${target.base}/api/wp/${target.how}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ page: target.page }),
    })
    if (!res.ok) {
      const said = ((await res.json().catch(() => null)) as { error?: string } | null)?.error
      throw new Error(
        res.status === 403 ? 'This needs the project’s token: open its sign-in link first.' : (said ?? res.statusText),
      )
    }
    d.close()
  } catch (err) {
    error.textContent = (err as Error).message
    error.hidden = false
  } finally {
    go.disabled = false
  }
}

/** Open the dialog to `how` the page of the card `row`. */
function open(row: HTMLElement, how: How) {
  dialog ??= make()
  const action = ACTIONS[how]
  target = { base: row.dataset.wpBase ?? '', page: row.dataset.wpRemove!, how }
  dialog.querySelector('.wp-remove-title')!.textContent = action.title(row.dataset.wpTitle ?? target.page)
  dialog.querySelector('.wp-remove-text')!.textContent = action.text
  const pending = dialog.querySelector<HTMLElement>('.wp-remove-pending')!
  const lines = waiting(row)
  pending.replaceChildren()
  pending.hidden = lines.length === 0
  if (lines.length) {
    const head = document.createElement('p')
    head.textContent = 'Still waiting on it:'
    const list = document.createElement('ul')
    for (const line of lines) {
      const li = document.createElement('li')
      li.textContent = line
      list.append(li)
    }
    pending.append(head, list)
  }
  dialog.querySelector<HTMLElement>('.wp-remove-error')!.hidden = true
  const go = dialog.querySelector<HTMLButtonElement>('.wp-remove-go')!
  go.textContent = action.button
  go.dataset.how = how
  dialog.showModal()
}

let menu: HTMLElement | null = null
/** the card the menu is open for */
let menuRow: HTMLElement | null = null

/**
 * The menu: a manual popover, closed here by Esc, a press outside it, a scroll or the window losing
 * focus. Not an auto one: the right-click's own release, outside it, would close it at once.
 */
function makeMenu(): HTMLElement {
  const m = document.createElement('div')
  m.className = 'wp-board-menu'
  m.popover = 'manual'
  m.setAttribute('role', 'menu')
  for (const [how, label] of [
    ['archive', 'Archive'],
    ['destroy', 'Delete…'],
  ] as const) {
    const b = document.createElement('button')
    b.type = 'button'
    b.setAttribute('role', 'menuitem')
    b.dataset.how = how
    b.textContent = label
    b.addEventListener('click', () => {
      m.hidePopover()
      if (menuRow) open(menuRow, how)
    })
    m.append(b)
  }
  const hide = () => m.matches(':popover-open') && m.hidePopover()
  document.addEventListener('pointerdown', e => !m.contains(e.target as Node) && hide(), true)
  addEventListener('scroll', hide, true)
  addEventListener('blur', hide)
  m.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault()
      return hide()
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = [...m.querySelectorAll('button')]
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]!.focus()
  })
  document.body.append(m)
  return m
}

/** Show the menu for `row` at (x, y), kept inside the window. */
function showMenu(row: HTMLElement, x: number, y: number) {
  menu ??= makeMenu()
  menuRow = row
  menu.style.left = '0px'
  menu.style.top = '0px'
  menu.showPopover()
  const { width, height } = menu.getBoundingClientRect()
  menu.style.left = `${Math.max(0, Math.min(x, innerWidth - width - 4))}px`
  menu.style.top = `${Math.max(0, Math.min(y, innerHeight - height - 4))}px`
  menu.querySelector('button')!.focus()
}

export function trackRemove() {
  document.addEventListener('contextmenu', e => {
    const row = (e.target as Element).closest?.<HTMLElement>('[data-wp-remove]')
    if (!row) return
    e.preventDefault()
    // from the keyboard (menu key, Shift+F10) there is no pointer: under the focused card's title
    if (e.button !== 2 && e.clientX === 0 && e.clientY === 0) {
      const r = (document.activeElement?.closest('[data-wp-remove]') === row ? document.activeElement! : row).getBoundingClientRect()
      showMenu(row, r.left, r.bottom)
    } else showMenu(row, e.clientX, e.clientY)
  })
}
