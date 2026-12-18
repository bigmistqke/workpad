/** Labelled parts and chips as DOM, the browser's twin of src/parts.ts: same classes, no separator between parts. */

import type { ToastPart } from '../define.ts'

/** One part of a line: a value, a label when it needs one, or a chip (`tone: 'warn'` past its time). */
export type DomPart = ToastPart

/** A small count or state as a chip. */
export function chipEl(text: string, tone?: 'warn') {
  const el = Object.assign(document.createElement('span'), { className: 'wp-chip', textContent: text })
  if (tone) el.dataset.tone = tone
  return el
}

/** Parts side by side (see `parts` in src/parts.ts): a description list when each has a label, else spans. */
export function partsEl(items: (DomPart | false | null | undefined)[]) {
  const list = items.filter((p): p is DomPart => !!p)
  const labelled = list.length > 0 && list.every(p => p.label != null)
  const root = document.createElement(labelled ? 'dl' : 'div')
  root.className = 'wp-parts'
  for (const p of list) {
    const value = p.chip ? chipEl(p.text, p.tone) : document.createTextNode(p.text)
    const part = document.createElement(labelled ? 'div' : 'span')
    part.className = 'wp-part'
    if (labelled) {
      const dd = document.createElement('dd')
      dd.append(value)
      part.append(Object.assign(document.createElement('dt'), { textContent: p.label }), dd)
    } else {
      if (p.label != null) part.append(Object.assign(document.createElement('span'), { className: 'wp-part-label', textContent: p.label }))
      const v = document.createElement('span')
      v.className = 'wp-part-value'
      v.append(value)
      part.append(v)
    }
    root.append(part)
  }
  return root
}
