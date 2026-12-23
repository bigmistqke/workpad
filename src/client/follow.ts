/**
 * Keeps a scroller at its newest message while the reader is at the bottom of it.
 *
 * Keeping to the newest message, as a chat does: while the reader is at the bottom of a scroller, a
 * message that comes in (or grows, as an answer streams, or the box grows as they type) keeps them
 * there; scrolled up to read back, they stay where they are. A chat's messages (plugins/chat), on
 * the page and in the dock, keep to theirs.
 */
import { moveScroll } from './trace.ts'

/**
 * Keep `scroller` at its bottom while the reader is there; what it returns stops it. `after` is
 * called whenever it scrolled or may have changed (to mark whether more is above).
 */
export function follow(scroller: HTMLElement, after?: () => void): () => void {
  let atBottom = true
  // where its scroll and height were when last looked at: a scroll's event comes a frame after it,
  // and what grows in between must not count as the reader having left the bottom
  let seenTop = scroller.scrollTop
  let seenHeight = scroller.scrollHeight
  const bottom = (height: number) => height - scroller.scrollTop - scroller.clientHeight < 40
  const onScroll = () => {
    atBottom = bottom(scroller.scrollHeight)
    seenTop = scroller.scrollTop
    seenHeight = scroller.scrollHeight
    after?.()
  }
  const keep = () => {
    // scrolled since, its event not here yet (code that took it to the newest, then something grew):
    // judged by the height it was scrolled at
    if (scroller.scrollTop !== seenTop) atBottom = bottom(seenHeight)
    if (atBottom) moveScroll(scroller, { top: scroller.scrollHeight }, 'follow', 'kept at its newest')
    seenTop = scroller.scrollTop
    seenHeight = scroller.scrollHeight
    after?.()
  }
  scroller.addEventListener('scroll', onScroll)
  const mutations = new MutationObserver(keep)
  mutations.observe(scroller, { childList: true, subtree: true, characterData: true })
  // its own size changing (the window resized, the box grown) keeps it there too
  const sizes = new ResizeObserver(keep)
  sizes.observe(scroller)
  return () => {
    scroller.removeEventListener('scroll', onScroll)
    mutations.disconnect()
    sizes.disconnect()
  }
}
