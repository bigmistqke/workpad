/**
 * The overview's dialog that archives or deletes a page, opened from the ⋯ on its card.
 *
 * Archive is picked when it opens; Delete beside it. The button says the choice and turns red for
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

/** Open the dialog for the page of the ⋯ `button`, Archive picked. */
function open(button: HTMLElement) {
  dialog ??= make()
  const row = button.closest<HTMLElement>('[data-wp-base]')
  target = { base: row?.dataset.wpBase ?? '', page: button.dataset.wpRemove! }
  dialog.querySelector('.wp-remove-title')!.textContent = `Remove “${button.dataset.wpTitle ?? target.page}”?`
  dialog.querySelector<HTMLInputElement>('input[value=archive]')!.checked = true
  dialog.querySelector<HTMLElement>('.wp-remove-error')!.hidden = true
  sync(dialog)
  dialog.showModal()
}

export function trackRemove() {
  document.addEventListener('click', e => {
    const button = (e.target as Element).closest?.<HTMLElement>('button[data-wp-remove]')
    if (!button) return
    // not the card's link under it
    e.preventDefault()
    open(button)
  })
}
