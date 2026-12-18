/**
 * Lets the reader sort a list, with the choice kept in the page's address.
 *
 * A list the reader can sort: a `<select data-wp-sort="<name>">` sorts the `ul` after its heading
 * by what each `li` carries (`data-order`, `data-updated`, `data-title`: the overview's documents).
 * The choice is in the page's address, per list (`?sort=<name>:<value>`, several comma-joined:
 * ../url.ts), and put back after a live update, which writes the list again in the server's order.
 */
import { setView, viewList } from '../url.ts'

/** The sorts the address names, by list: `<name>:<value>`, the value after the last `:`. */
function sorts(): Map<string, string> {
  const by = new Map<string, string>()
  for (const entry of viewList('sort')) {
    const at = entry.lastIndexOf(':')
    if (at > 0) by.set(entry.slice(0, at), entry.slice(at + 1))
  }
  return by
}

function sortList(select: HTMLSelectElement) {
  const list = select.closest('section')?.querySelector('ul')
  if (!list) return
  const by = select.value
  const value = (li: HTMLElement) =>
    by === 'title' ? (li.dataset.title ?? '') : Number(by === 'updated' ? li.dataset.updated : li.dataset.order)
  const rows = [...list.children] as HTMLElement[]
  rows.sort((a, b) => {
    const x = value(a),
      y = value(b)
    if (by === 'updated') return (y as number) - (x as number)
    return typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number)
  })
  list.append(...rows)
}

export function applySorts() {
  const kept = sorts()
  for (const select of document.querySelectorAll<HTMLSelectElement>('select[data-wp-sort]')) {
    const chosen = kept.get(select.dataset.wpSort!)
    if (chosen && [...select.options].some(o => o.value === chosen)) select.value = chosen
    sortList(select)
  }
}

export function trackSorts() {
  document.addEventListener('change', e => {
    const select = e.target as HTMLSelectElement
    if (!select.matches?.('select[data-wp-sort]')) return
    const kept = sorts()
    kept.set(select.dataset.wpSort!, select.value)
    setView({ sort: [...kept].map(([name, value]) => `${name}:${value}`) })
    sortList(select)
  })
  applySorts()
}
