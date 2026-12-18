/**
 * The place after a page's content for what is no longer on the page.
 *
 * What is no longer on the page, after its content: one <details> the server draws
 * (`data-wp-frame="gone"`, src/pages/render.ts), in which plugins put their own sections, each with
 * its heading (the chat plugin its chats whose block is gone, the comments plugin its threads whose
 * passage is). The core knows nothing of them: a section shows or it doesn't (`hidden`, or not there),
 * and its first heading says what it holds ("2 chats"). What is in it is listed by ☰ under Dangling
 * (outline.ts), not on the page: the place is hidden until found (`hidden="until-found"`) while a
 * section shows, and shows, unfolded, once something in it is gone to (☰'s line, the bar's pill, a
 * link: scroll.ts reveal); folded by the reader, it is hidden again. Its summary names the sections'
 * headings, in the order they are laid out (a section's CSS `order`): set here rather than by a
 * :has() rule, which WebKit doesn't always lay out again (page/bar.ts).
 */
import { setAttr } from '../dom'

const HEADING = 'h2, h3, h4, h5, h6'

export function trackGone(root: ParentNode) {
  const place = root.querySelector<HTMLDetailsElement>('[data-wp-frame="gone"]')
  const counts = place?.querySelector<HTMLElement>(':scope > summary > .wp-frame-gone-counts')
  if (!place || !counts) return
  const say = () => {
    const shown = [...place.children]
      .filter((el): el is HTMLElement => el instanceof HTMLElement && el.tagName !== 'SUMMARY' && !el.hidden)
      .map(el => ({ el, order: Number(getComputedStyle(el).order) || 0 }))
      .sort((a, b) => a.order - b.order)
    const text = shown
      .map(({ el }) => el.querySelector(HEADING)?.textContent?.trim())
      .filter(Boolean)
      .join(', ')
    if (counts.textContent !== text) counts.textContent = text
    // nothing in it: hidden; something, and not gone to (or folded since): hidden until found
    if (!shown.length) setAttr(place, 'hidden', '')
    else if (place.hidden || !place.open) setAttr(place, 'hidden', 'until-found')
  }
  // found (reveal shows it): unfolded, to read what it was found for
  place.addEventListener('beforematch', () => (place.open = true))
  // folded by the reader: hidden again
  place.addEventListener('toggle', say)
  new MutationObserver(say).observe(place, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['hidden'],
  })
  say()
}
