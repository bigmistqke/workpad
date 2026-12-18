/** Draws one chat message: the reader's as markdown, the agent's as a small page. */

import { createEffect, createMemo, Loading } from 'solid-js'
import { useWorkpad } from '@bigmistqke/workpad/solid'
import type { WpEvent } from '@bigmistqke/workpad'

/** A message: the reader's as markdown; the agent's as a small page, every block and all (Api.message). */
export function Bubble(props: { text: string; event?: WpEvent }) {
  const wp = useWorkpad()
  // already rendered: drawn at once, so a chat drawn anew shows no raw text meanwhile
  const md = createMemo(() =>
    props.event
      ? (wp.messageNow(props.event) ?? wp.message(props.event))
      : (wp.markdownNow(props.text) ?? wp.markdown(props.text)),
  )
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
  return (
    <Loading fallback={<div class="wp-chat-bubble" />}>
      {/* a picture in it opens large on a click (the lightbox plugin, when the page has it) */}
      <div ref={e => (el = e)} class="wp-chat-bubble" data-md="" data-lightbox="" innerHTML={md()} />
    </Loading>
  )
}
