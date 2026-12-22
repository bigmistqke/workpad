/**
 * The overview's context menu on a page's card, and the dialog that archives or deletes the page.
 *
 * Right-click a card (or its menu key, Shift+F10) for a menu at the pointer: Archive, Delete…. Each
 * opens the dialog with that choice picked; the other beside it. The button says the choice and turns red for
 * Delete. It asks the page's project (POST <base>/api/wp/archive or /destroy, with the token's
 * cookie); the card then leaves with the overview's next live update. The dialog is the browser's
 * own <dialog>: Esc and Cancel close it. It sits outside what a live update writes again.
 */

const CHOICES = [
  {
    how: 'archive',
    label: 'Archive',
    text: 'Leaves the overview. Kept as markdown in .workpad/archive, with what was answered on it.',
  },
  { how: 'destroy', label: 'Delete for good', text: 'Its file and everything said on it are removed. Nothing is kept.' },
] as const

let dialog: HTMLDialogElement | null = null
/** the page the dialog is open for: its project's path and its id */
let target: { base: string; page: string } | null = null

function make(): HTMLDialogElement {
  const d = document.createElement('dialog')
  d.className = 'wp-remove'
  const title = document.createElement('h3')
  title.className = 'wp-remove-title'
  const body = document.createElement('div')
  body.className = 'wp-remove-body'
  for (const c of CHOICES) {
    const label = document.createElement('label')
    label.className = 'wp-remove-choice'
    label.dataset.how = c.how
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = 'how'
    input.value = c.how
    const text = document.createElement('span')
    const name = document.createElement('b')
    name.textContent = c.label
    const said = document.createElement('p')
    said.textContent = c.text
    text.append(name, said)
    label.append(input, text)
    body.append(label)
  }
  const error = document.createElement('p')
  error.className = 'wp-remove-error'
  error.hidden = true
  body.append(error)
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
  d.addEventListener('change', () => sync(d))
  document.body.append(d)
  return d
}

const chosen = (d: HTMLDialogElement) => d.querySelector<HTMLInputElement>('input[name=how]:checked')?.value ?? 'archive'

/** The button as the choice says: Archive, or Delete in red. */
function sync(d: HTMLDialogElement) {
  const go = d.querySelector<HTMLButtonElement>('.wp-remove-go')!
  const destroy = chosen(d) === 'destroy'
  go.textContent = destroy ? 'Delete' : 'Archive'
  go.dataset.how = chosen(d)
}

async function act(d: HTMLDialogElement) {
  if (!target) return
  const go = d.querySelector<HTMLButtonElement>('.wp-remove-go')!
  const error = d.querySelector<HTMLElement>('.wp-remove-error')!
  go.disabled = true
  error.hidden = true
  try {
    const res = await fetch(`${target.base}/api/wp/${chosen(d)}`, {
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

type How = (typeof CHOICES)[number]['how']

/** Open the dialog for the page of the card `row`, `how` picked. */
function open(row: HTMLElement, how: How) {
  dialog ??= make()
  target = { base: row.dataset.wpBase ?? '', page: row.dataset.wpRemove! }
  dialog.querySelector('.wp-remove-title')!.textContent = `Remove “${row.dataset.wpTitle ?? target.page}”?`
  dialog.querySelector<HTMLInputElement>(`input[value=${how}]`)!.checked = true
  dialog.querySelector<HTMLElement>('.wp-remove-error')!.hidden = true
  sync(dialog)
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
    if (e.key === 'Escape') return hide()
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
