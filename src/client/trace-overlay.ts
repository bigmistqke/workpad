/**
 * The scroll trace in the page (`?trace=scroll`): the last moves live, and the element the page keeps in place outlined.
 *
 * A strip fixed at the view's bottom left shows the last moves of the scroll trace (trace.ts) as they
 * come: under the trigger they followed, the ms since it, who moved it and why, what scrolled and by
 * how much; a move no code claimed in red (the browser's) or muted (the reader's own scrolling). A
 * dashed box lies over the element place.ts keeps in place. Both are drawn in a shadow root of one
 * element fixed over the page: they take no room in it, catch no pointer but the close button, and
 * their changes are no mutations the page's own observers see.
 */
import { keptNow, onTrace, traceRecords, type ScrollRecord } from './trace.ts'
import { setView } from './url.ts'

/** How many moves the strip shows. */
const SHOWN = 8

const STYLE = `
:host { all: initial; color-scheme: dark; }
.box { position: fixed; pointer-events: none; z-index: 2147483647; outline: var(--hairline) dashed var(--bad); }
.strip {
  position: fixed; left: var(--space-md); bottom: var(--space-md); z-index: 2147483647;
  max-width: calc(100vw - 2 * var(--space-md)); box-sizing: border-box;
  padding: var(--space-sm) var(--space-md); border-radius: var(--radius-sm);
  background: var(--surface); color: var(--text); box-shadow: var(--shadow-pop);
  font: var(--ui-tiny) / var(--ui-line-height) var(--mono); pointer-events: none;
  display: grid; grid-template-columns: repeat(5, auto); column-gap: var(--space-md);
}
.head { grid-column: 1 / -1; display: flex; justify-content: space-between; gap: var(--space-md); color: var(--muted); }
.trigger { grid-column: 1 / -1; color: var(--accent); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row { display: contents; }
.row > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 40ch; }
.row > .delta { text-align: end; }
.row[data-who=browser] { color: var(--bad); }
.row[data-who=reader] { color: var(--muted); }
.row[hidden], .trigger[hidden] { display: none; }
button {
  pointer-events: auto; font: inherit; color: inherit; background: none; border: 0; padding: 0;
  cursor: pointer;
}
`

const signed = (n: number) => `${n > 0 ? '+' : ''}${Math.round(n * 10) / 10}`

/** Show the trace in the page until its close button is pressed. */
export function showTraceOverlay() {
  const host = document.createElement('wp-trace-overlay')
  const root = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = STYLE
  const box = document.createElement('div')
  box.className = 'box'
  const strip = document.createElement('div')
  strip.className = 'strip'
  strip.setAttribute('role', 'log')
  strip.setAttribute('aria-label', 'Scroll trace')
  const head = document.createElement('div')
  head.className = 'head'
  const title = document.createElement('span')
  title.textContent = 'scroll trace'
  const close = document.createElement('button')
  close.type = 'button'
  close.textContent = '×'
  close.title = 'Close the scroll trace'
  close.setAttribute('aria-label', 'Close the scroll trace')
  head.append(title, close)
  strip.append(head)
  // a row per move shown, each with the trigger above it when it differs from the row before's
  const rows = Array.from({ length: SHOWN }, () => {
    const trigger = document.createElement('div')
    trigger.className = 'trigger'
    const row = document.createElement('div')
    row.className = 'row'
    const cells = ['when', 'who', 'why', 'scroller', 'delta'].map(name => {
      const span = document.createElement('span')
      span.className = name
      row.append(span)
      return span
    })
    strip.append(trigger, row)
    return { trigger, row, cells }
  })
  root.append(style, box, strip)
  document.documentElement.append(host)

  let dirty = true
  const draw = () => {
    const last = traceRecords().slice(-SHOWN)
    rows.forEach(({ trigger, row, cells }, i) => {
      const r: ScrollRecord | undefined = last[i]
      row.hidden = !r
      const before = last[i - 1]
      trigger.hidden = !r || (!!before && before.triggerT === r.triggerT && before.trigger === r.trigger)
      if (!r) return
      trigger.textContent = r.trigger ?? '(no trigger yet)'
      row.dataset.who = r.claimed ? 'code' : r.who
      const text = [
        r.ms == null ? '' : `+${r.ms}ms f${r.frame}`,
        r.who,
        r.why,
        r.scroller,
        r.from == null ? `→ ${Math.round(r.to)}` : signed(r.to - r.from),
      ]
      text.forEach((t, j) => {
        if (cells[j]!.textContent !== t) cells[j]!.textContent = t
      })
      cells[2]!.title = r.why
    })
  }
  const stop = onTrace(() => (dirty = true))
  let frame = 0
  const tick = () => {
    if (dirty) {
      dirty = false
      draw()
    }
    // the element kept in place, outlined where it is now
    const kept = keptNow()
    const r = kept?.isConnected ? kept.getBoundingClientRect() : null
    box.hidden = !r
    if (r) box.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  close.addEventListener('click', () => {
    cancelAnimationFrame(frame)
    stop()
    host.remove()
    setView({ trace: null })
  })
}
