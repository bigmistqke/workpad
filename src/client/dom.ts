/**
 * Writes to the page that change only what differs, so unchanged values cause no mutation.
 *
 * Writes that change only what differs. A write of the value an element already has is still a
 * mutation (observers see it, the browser lays out again, and an assistive technology may say it
 * again), and for `hidden` a visible collapse and expand: so after a page update, which sets
 * everything again, the page writes through these and leaves what is right alone.
 */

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

/**
 * Whether `el` is hidden until found (`hidden="until-found"`): hidden, but the browser's
 * Find-in-page and a link's #fragment can reach what is in it, and show it.
 */
export const untilFound = (el: Element) => el.getAttribute('hidden')?.toLowerCase() === 'until-found'

/**
 * Hide `el` until found, or show it, only when it differs. Whoever hides it shows it again when it
 * is found: it hears `beforematch` from it first.
 */
export function setUntilFound(el: Element, on: boolean) {
  setAttr(el, 'hidden', on ? 'until-found' : null)
}

/** Set a `data-*` attribute by its dataset name (`null` removes it), only when it differs. */
export function setData(el: HTMLElement, key: string, value: string | null) {
  if (value === null) {
    if (key in el.dataset) delete el.dataset[key]
  } else if (el.dataset[key] !== value) el.dataset[key] = value
}

/**
 * Is `el` of the page: in its content (`root`), or in a slot the plugins draw into beside it (a
 * comment's badge in the margin, its thread's chat over the page: plugins/comments), whose anchors a
 * link names and whose forms are the page's questions too.
 */
export const ofPage = (root: ParentNode, el: Element) => root.contains(el) || !!el.closest('[data-wp-slot]')
