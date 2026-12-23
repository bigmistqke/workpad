/** Draws one chat message. */

import { createEffect, createMemo, Loading } from 'solid-js'
import { useWorkpad } from '@bigmistqke/workpad/solid'
import type { WpEvent } from '@bigmistqke/workpad'

/**
 * A quote's link back to the message it is from: `[from](#message:<id>)` right after a `>` quote (on
 * the line after it, which markdown takes into the quote's last paragraph, or as a paragraph of its
 * own after it) shows under the quote as "↩ from <who>", `who` naming the message's author as the chat
 * does. Elsewhere such a link stays as written. The HTML as it was when there is none.
 */
export function fromLinks(html: string, who: (id: string) => string | undefined): string {
  if (!html.includes('href="#message:')) return html
  const template = document.createElement('template')
  template.innerHTML = html
  let changed = false
  for (const a of template.content.querySelectorAll<HTMLAnchorElement>('a[href^="#message:"]')) {
    if (a.textContent !== 'from') continue
    const p = a.parentElement
    if (p?.tagName !== 'P') continue
    let quote: Element | null = null
    const only = (el: Element) => [...el.childNodes].every(n => n === a || (n.nodeType === Node.TEXT_NODE && !n.textContent!.trim()))
    // the line after the quote: the last thing in its last paragraph, after a line break
    const last = p.parentElement?.tagName === 'BLOCKQUOTE' && p === p.parentElement.lastElementChild
    if (last && !a.nextSibling?.textContent?.trim()) {
      const before = a.previousSibling
      if (before?.nodeType === Node.TEXT_NODE && /\n\s*$/.test(before.textContent!)) before.textContent = before.textContent!.replace(/\s+$/, '')
      else if (before instanceof HTMLBRElement) before.remove()
      else if (before) continue
      quote = p.parentElement
      a.remove()
      if (!p.textContent!.trim() && !p.children.length) p.remove()
    } else if (p.previousElementSibling?.tagName === 'BLOCKQUOTE' && only(p)) {
      quote = p.previousElementSibling
      p.remove()
    }
    if (!quote) continue
    const id = a.getAttribute('href')!.slice('#message:'.length)
    const from = document.createElement('a')
    from.className = 'wp-chat-from'
    from.href = a.getAttribute('href')!
    from.textContent = `↩ from ${who(id) ?? 'a message'}`
    quote.after(from)
    changed = true
  }
  return changed ? template.innerHTML : html
}

/** A message: the reader's as markdown; the agent's as a small page, every block and all (Api.message). */
export function Bubble(props: { text: string; event?: WpEvent; who?: (id: string) => string | undefined }) {
  const wp = useWorkpad()
  // already rendered: drawn at once, so a chat drawn anew shows no raw text meanwhile
  const md = createMemo(() =>
    props.event
      ? (wp.messageNow(props.event) ?? wp.message(props.event))
      : (wp.markdownNow(props.text) ?? wp.markdown(props.text)),
  )
  // a quote's link back to its message, as "↩ from <who>" (fromLinks)
  const drawn = createMemo(() => {
    const html = md()
    return props.who ? fromLinks(html, props.who) : html
  })
  // the agent edited it (`workpad edit`: the same message, new text): the page marks it new until
  // the reader has seen it, as a changed block on the page. Compared with the text it showed, not
  // `defer`: the effect runs again as what it reads settles after mount, with the same text, and
  // that is no edit (it marked every message new, the reader's own too). A quiet message (a tool
  // call, a status line: src/status.ts isQuiet) is no news: edited, it isn't marked
  let el: HTMLElement | undefined
  let shown: string | undefined
  createEffect(
    () => props.text,
    text => {
      if (shown !== undefined && text !== shown && props.event?.data.quiet !== true)
        el?.dispatchEvent(new CustomEvent('wp-changed', { bubbles: true }))
      shown = text
    },
  )
  // still rendering: busy, so the core does not read a message the reader can't see yet (read.ts)
  return (
    <Loading fallback={<div class="wp-chat-bubble" aria-busy="true" />}>
      {/* a picture in it opens large on a click (the lightbox plugin, when the page has it) */}
      <div ref={e => (el = e)} class="wp-chat-bubble" data-md="" data-lightbox="" innerHTML={drawn()} />
    </Loading>
  )
}
