// A chat's messages in a box of their own height at most (--wp-chat-max-height), scrolling inside:
// it opens at the newest message, and keeps the newest in view as messages come (or grow, rendered)
// while the reader is at the end; scrolled up to read, they stay where they are. A ref directive,
// set up in `onSettled` with its cleanup returned, as autosize.ts.
//
//   const follow = followNewest()
//   <div ref={follow.ref}><div>…messages…</div></div>
//
// The box's first child holds the messages: its size changing is what a new message does.
import { onSettled } from 'solid-js'

/** Within this many pixels of the end counts as at the end (rounding, a fraction of a line). */
const NEAR = 4

export function followNewest() {
  let node: HTMLElement | undefined
  let atEnd = true
  // where this scrolled the box to last, until something else scrolls it: its own scrolling is no
  // reader's (its scroll event comes a frame late, when a message more can have moved the end)
  let ours: number | null = null
  const near = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < NEAR
  // earlier messages above what shows: the box fades in at its top (style.css), so a reader sees
  // there is more; none at the top, nor in a box that holds all its messages
  const mark = (el: HTMLElement) => el.toggleAttribute('data-wp-earlier', el.scrollTop > 1)
  const toEnd = () => {
    if (!node) return
    node.scrollTop = node.scrollHeight
    ours = node.scrollTop
    mark(node)
  }
  onSettled(() => {
    const el = node
    if (!el) return
    toEnd()
    // the reader's scrolling, or a link's to a message in it, says whether they are at the end
    const scrolled = () => {
      mark(el)
      if (el.scrollTop === ours) return
      ours = null
      atEnd = near(el)
    }
    el.addEventListener('scroll', scrolled, { passive: true })
    const observer = new ResizeObserver(() => {
      // scrolled by something else since, its scroll event not here yet (a link, in the same frame)
      if (ours !== null && el.scrollTop !== ours) {
        ours = null
        atEnd = near(el)
      }
      if (atEnd) toEnd()
      else mark(el)
    })
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => {
      el.removeEventListener('scroll', scrolled)
      observer.disconnect()
    }
  })
  return {
    ref: (el: HTMLElement) => {
      node = el
    },
    /** to the end, and following it again: the reader sent a message */
    end() {
      atEnd = true
      toEnd()
    },
  }
}
