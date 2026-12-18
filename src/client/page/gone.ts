/**
 * The folded place after a page's content for what is no longer on the page.
 *
 * What is no longer on the page, after its content: one folded <details> the server draws
 * (`data-wp-frame="gone"`, src/pages/render.ts), in which plugins put their own sections, each with
 * its heading (the chat plugin its chats whose block is gone, the comments plugin its threads whose
 * passage is). The core knows nothing of them: a section shows or it doesn't (`hidden`, or not there),
 * and its first heading says what it holds ("2 chats"). The place shows while one of them shows, and
 * its summary names their headings, in the order they are laid out (a section's CSS `order`): set
 * here rather than by a :has() rule, which WebKit doesn't always lay out again (page/bar.ts).
 * Going to something in it unfolds it, as any details on the page (scroll.ts, jumpTo); so do
 * Find-in-page and a link's #fragment, the browser's own.
 */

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
    if (place.hidden !== !shown.length) place.hidden = !shown.length
  }
  new MutationObserver(say).observe(place, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['hidden'],
  })
  say()
}
