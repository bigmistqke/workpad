/**
 * Copies a heading's link when the reader clicks the section number before it.
 *
 * A click on a section's number (the `1.2` hanging before one of the page's own headings) copies the
 * heading's link and puts it in the address bar, without scrolling. The number is the heading's
 * ::before (base.css), so a click on it lands on the heading itself: it is a click on the number when
 * it falls before where the heading's text starts. For a moment the number shows it was copied.
 */

/** The heading whose number was clicked, if the click was on one. */
function numberOf(main: HTMLElement, e: MouseEvent): HTMLElement | null {
  const heading = e.target as HTMLElement
  if (!(heading instanceof HTMLElement) || heading.parentElement !== main) return null
  if (!/^H[2-6]$/.test(heading.tagName) || !heading.id) return null
  const range = document.createRange()
  range.selectNodeContents(heading)
  const first = range.getClientRects()[0]
  return first && e.clientX < first.left ? heading : null
}

export function trackHeadingLinks(main: HTMLElement) {
  main.addEventListener('click', async e => {
    const heading = numberOf(main, e)
    if (!heading) return
    const url = new URL(location.href)
    url.hash = heading.id
    history.replaceState(history.state, '', url)
    try {
      await navigator.clipboard.writeText(url.href)
      heading.dataset.wpCopied = ''
      setTimeout(() => delete heading.dataset.wpCopied, 1200)
    } catch {
      // not copied (no permission): the link is still in the address bar
    }
  })
}
