// Keeping to the newest message, as a chat does: while the reader is at the bottom of a scroller, a
// message that comes in (or grows, as an answer streams, or the box grows as they type) keeps them
// there; scrolled up to read back, they stay where they are. The dock's panel (page/dock.ts) and a
// chat that fills what holds it (plugins/chat, `fill`) each keep to theirs.

/** Keep `scroller` at its bottom while the reader is there; what it returns stops it. */
export function follow(scroller: HTMLElement): () => void {
  let atBottom = true
  const onScroll = () => {
    atBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40
  }
  const keep = () => {
    if (atBottom) scroller.scrollTop = scroller.scrollHeight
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
