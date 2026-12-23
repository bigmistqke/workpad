/**
 * How a chat's messages scroll in the browser.
 *
 * A chat's messages scrolling: where they stay, the pill to the newest, the page following a new message.
 */
import { onSettled } from 'solid-js'
import { follow } from '../../../src/client/follow.ts'
import { markTrigger, moveScroll, shortSelector } from '../../../src/client/trace.ts'

/** What the scrolling needs of the window: its elements, and whether it grows, is docked or a glimpse. */
export interface ScrollWindow {
  win: () => HTMLElement | undefined
  list: () => HTMLElement
  home: () => HTMLElement
  grows: () => boolean
  noGlimpse: () => boolean
  docked: () => boolean
}

export function useScroll({ win, list, home, grows, noGlimpse, docked }: ScrollWindow) {
  onSettled(() => {
    win()!.dispatchEvent(new CustomEvent('wp-chat-window', { bubbles: true }))
    // its messages scroll: it opens at the newest, and keeps to it. On the page they scroll only
    // once the reader has turned it on (style.css), so the wheel scrolls the page over it
    // Grown (`::chat{height=auto}`), they don't scroll on their own: the page does, and none of this
    // moves it. Below means below in the page then: its end under the view's
    // Docked, a grown or stretched chat scrolls in the dock as any does
    const scroller = list()
    const marks = () => {
      scroller.toggleAttribute('data-wp-more', scroller.scrollTop > 2)
      // not at its end: the pill to the newest shows (style.css)
      scroller.toggleAttribute(
        'data-wp-below',
        grows() && !docked()
          ? scroller.getBoundingClientRect().bottom - innerHeight > 40
          : scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 40,
      )
      if (grows() && !docked()) lift()
    }
    // Grown, its pill sticks to the view's bottom: lifted above the page's bar, a docked window or a
    // toast, only where one of them is under it. Where neither is, it sits at the view's bottom
    // (--wp-chat-latest-bottom, style.css)
    const lift = () => {
      const pill = scroller.querySelector<HTMLElement>('.wp-chat-latest')
      if (!pill || !scroller.hasAttribute('data-wp-below')) return
      const box = scroller.getBoundingClientRect()
      const half = (pill.offsetWidth || 40) / 2
      const left = box.left + box.width / 2 - half
      const right = left + 2 * half
      let clear = 0
      for (const el of document.querySelectorAll<HTMLElement>('#wp-bar, [data-wp-docked], .wp-toast')) {
        const r = el.getBoundingClientRect()
        if (!r.width || !r.height || r.right <= left || r.left >= right) continue
        clear = Math.max(clear, innerHeight - r.top)
      }
      pill.style.setProperty('--wp-chat-latest-bottom', clear ? `${Math.ceil(clear) + 8}px` : '')
    }
    const stop = follow(scroller, marks)
    // Grown, the page keeps to its newest as a list does (follow): while the chat's end is in view, a
    // message that comes in keeps the chat's end (its box) where it was on the screen, the page going
    // down by what it takes, before it is drawn: no jump down and back. What the message draws after
    // it (its blocks, the reader's own once the server has it) for a moment after it came is kept
    // the same way; the chat drawing itself as the page opens is not a message coming in, and moves
    // nothing. By where the end is, not by how much the chat grew: the browser's own scroll anchoring
    // (something of the page in view below the chat) may have kept it there already. Scrolled up to
    // read back, the page stays. Known from the page's own scrolling only, so what comes in can't
    // make it look scrolled up
    const endInView = () => scroller.getBoundingClientRect().bottom - innerHeight <= 40
    const endAt = () => scroller.parentElement!.getBoundingClientRect().bottom
    const count = () => scroller.querySelectorAll(':scope > .wp-chat-message').length
    let atEnd = endInView()
    let end = endAt()
    let seen = count()
    let pinUntil = 0
    let owed = 0
    // where its own scroll put the page: the scroll event of that comes a moment after it, by when
    // the chat may have grown on, which must not be taken as where its end was. Any other scroll is
    // the reader's (or the browser's anchoring), and ends the keeping
    let mine = NaN
    const onPage = () => {
      if (Math.abs(scrollY - mine) < 1) return
      mine = NaN
      pinUntil = 0
      atEnd = endInView()
      end = endAt()
    }
    const keepPage = () => {
      if (!grows() || docked() || scroller.clientHeight === 0) return
      const n = count()
      if (n > seen) pinUntil = performance.now() + 1000
      seen = n
      const now = endAt()
      if (atEnd && performance.now() < pinUntil && Math.abs(now - end + owed) >= 1) {
        // the page scrolls by whole pixels: what that rounds off is carried to the next
        const want = now - end + owed
        const from = scrollY
        moveScroll(window, { by: want, behavior: 'instant' }, 'chat.keepPage', `${shortSelector(scroller)}: its end moved ${Math.round(want)}px`)
        owed = want - (scrollY - from)
        mine = scrollY
      }
      end = endAt()
    }
    // the chat's size, and the page's (what is above it moving it, not a message): after layout, so
    // what the browser's anchoring did is known
    const grownSize = new ResizeObserver(keepPage)
    // a message added: only counted here, before layout; the size observer, after it, moves the page
    const grown = new MutationObserver(() => {
      const n = count()
      if (n > seen && grows() && !docked()) pinUntil = performance.now() + 1000
      seen = n
    })
    // a message added: the trigger of what moves the scroll after it, as the scroll trace records it
    let messages = count()
    const traced = new MutationObserver(() => {
      const n = count()
      if (n > messages) markTrigger(`message added ${shortSelector(scroller)}`)
      messages = n
    })
    traced.observe(scroller, { childList: true })
    // grown, again as what its pill keeps clear of comes, goes or grows: a toast, the bar's pills
    const sizes = new ResizeObserver(marks)
    const watch = () => document.querySelectorAll('#wp-bar, .wp-toasts').forEach(el => sizes.observe(el))
    const added = new MutationObserver(watch)
    if (grows()) {
      addEventListener('scroll', onPage, { passive: true })
      addEventListener('resize', onPage)
      grown.observe(scroller, { childList: true, subtree: true, characterData: true })
      grownSize.observe(scroller.parentElement!)
      grownSize.observe(document.body)
      addEventListener('scroll', marks, { passive: true })
      addEventListener('resize', marks)
      marks()
      watch()
      added.observe(document.getElementById('wp-root') ?? document.body, { childList: true })
    }
    moveScroll(scroller, { top: scroller.scrollHeight }, 'chat.open', 'opens at its newest')
    // Folded, its messages are not drawn and lose where they were scrolled to: what is shown is kept,
    // and put back when it unfolds (at the end: the end, newest included)
    let kept = { top: scroller.scrollTop, end: true }
    const remember = () => {
      if (scroller.clientHeight > 0)
        kept = { top: scroller.scrollTop, end: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40 }
    }
    scroller.addEventListener('scroll', remember)
    // only on its coming back: `open` is set again on a window already open (a jump opens every
    // details around its target), and its list(), just scrolled to the target, stays there
    let shown = scroller.clientHeight > 0
    const unfolds = new MutationObserver(() => {
      const was = shown
      shown = scroller.clientHeight > 0
      if (!shown || was) return
      moveScroll(scroller, { top: kept.end ? scroller.scrollHeight : kept.top }, 'chat.unfold', 'back where it was before it folded')
    })
    unfolds.observe(win()!, { attributes: true, attributeFilter: ['open', 'data-wp-unfolded'] })
    // Docked, and back: at the newest, as a chat opens
    let wasDocked = docked()
    const docks = new MutationObserver(() => {
      if (wasDocked === docked()) return
      wasDocked = docked()
      requestAnimationFrame(() => {
        moveScroll(scroller, { top: scroller.scrollHeight }, 'chat.dock', 'at its newest, docked or back')
        marks()
      })
    })
    docks.observe(win()!, { attributes: true, attributeFilter: ['data-wp-docked'] })
    if (wasDocked) requestAnimationFrame(() => moveScroll(scroller, { top: scroller.scrollHeight }, 'chat.dock', 'opens docked at its newest'))
    // folded to its bar by the reader (its details closed: src/client/page/window.ts)
    const folded = () => win() instanceof HTMLDetailsElement && !(win() as HTMLDetailsElement).open
    // the hint for Alt + wheel (style.css) shows while the pointer is over the chat window, where there is
    // something to scroll to and the list is not already scrolling by itself
    const hint = (on: boolean) =>
      win()!.toggleAttribute(
        'data-wp-scroll-hint',
        on &&
          !noGlimpse() &&
          !home().closest('.wp-chat-bubble') &&
          !docked() &&
          !folded() &&
          scroller.scrollHeight > scroller.clientHeight + 2,
      )
    // Alt (Option) and the wheel over the chat scroll its messages in place: the
    // list is overflow-hidden, but its scrollTop can still be set. Plain, the wheel goes to the page.
    // (`remember` and `follow` listen to the list's scroll event, which this fires like any scroll.)
    // One gesture goes to one place: a wheel within GESTURE ms of the last is the same gesture, so a
    // trackpad's momentum after Alt is let go still scrolls the list(), and pressing Alt mid-fling
    // doesn't take a page scroll over. Its size says nothing (momentum often starts faster than the
    // hand ended), but a hand put back on the trackpad stops the momentum, and its own scroll starts
    // after a pause longer than the momentum's steady beat: that, or a turn the other way, is a new
    // gesture, and without Alt it is the page's.
    const GESTURE = 120
    let last = -Infinity
    let speed = 0
    let toChat = false
    const wheel = (e: WheelEvent) => {
      const delta = e.deltaY || e.deltaX
      const same = e.timeStamp - last < GESTURE && Math.sign(delta) !== -Math.sign(speed)
      last = e.timeStamp
      if (delta) speed = delta
      if (!same) toChat = e.altKey
      // grown, the page scrolls it, and stretched, the list scrolls itself: the wheel needs no Alt
      if (!toChat || noGlimpse() || home().closest('.wp-chat-bubble')) return
      if (docked() || folded()) return
      if (scroller.scrollHeight <= scroller.clientHeight) return
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? scroller.clientHeight : 1
      e.preventDefault()
      moveScroll(scroller, (e.deltaY || e.deltaX) * unit, 'chat.wheel', 'Alt and the wheel')
    }
    win()!.addEventListener('wheel', wheel, { passive: false })
    const hintOn = () => hint(true)
    const hintOff = () => hint(false)
    win()!.addEventListener('pointerenter', hintOn)
    win()!.addEventListener('pointerleave', hintOff)
    return () => {
      win()?.removeEventListener('pointerenter', hintOn)
      win()?.removeEventListener('pointerleave', hintOff)
      removeEventListener('scroll', marks)
      removeEventListener('resize', marks)
      removeEventListener('scroll', onPage)
      removeEventListener('resize', onPage)
      grown.disconnect()
      traced.disconnect()
      grownSize.disconnect()
      sizes.disconnect()
      added.disconnect()
      stop()
      unfolds.disconnect()
      docks.disconnect()
      scroller.removeEventListener('scroll', remember)
    }
  })
}
