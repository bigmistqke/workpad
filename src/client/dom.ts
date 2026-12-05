// Writes that change only what differs. A write of the value an element already has is still a
// mutation (observers see it, the browser lays out again, and an assistive technology may say it
// again), and for `hidden` a visible collapse and expand: so after a page update, which sets
// everything again, the page writes through these and leaves what is right alone.

/** Set an attribute (`null`/`false` removes it, `true` sets it empty), only when it differs. */
export function setAttr(el: Element, name: string, value: string | boolean | null) {
  if (value === null || value === false) {
    if (el.hasAttribute(name)) el.removeAttribute(name)
  } else {
    const v = value === true ? '' : value
    if (el.getAttribute(name) !== v) el.setAttribute(name, v)
  }
}

/** Set an element's text, only when it differs. */
export function setText(el: Node, text: string) {
  if (el.textContent !== text) el.textContent = text
}

/** Show or hide an element (`hidden`), only when it differs. */
export function setHidden(el: HTMLElement, hidden: boolean) {
  if (el.hidden !== hidden) el.hidden = hidden
}

/** Set a `data-*` attribute by its dataset name (`null` removes it), only when it differs. */
export function setData(el: HTMLElement, key: string, value: string | null) {
  if (value === null) {
    if (key in el.dataset) delete el.dataset[key]
  } else if (el.dataset[key] !== value) el.dataset[key] = value
}
