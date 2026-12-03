// Chats no longer on the page. A chat is found by its name: a form's chat by the form's, a chat
// block by its own. So when the writer removes or renames one, what the reader and the agent said in
// it would vanish from the page without a trace. The page lists those chats after its
// content instead, read-only and folded: the agent can still answer in one (`workpad append --type
// chat:message`), and prunes one it is done with (`workpad chat prune <page> <name>`). What the
// agent wrote in one is not unread (read.ts): the list is a record, nothing waits for the reader there.
import type { Api } from '../../define.ts'
import { html, raw } from '../../html.ts'
import { chatsNotShown } from '../../status.ts'
import { chatsShown } from '../read.ts'

/** How many chats the folded list's line names; the rest it counts. */
const NAMED = 3

export function trackOrphanThreads(main: HTMLElement, api: Api) {
  // after the page's content, not in it: #wp-main is compared block by block on every update
  const box = document.createElement('section')
  box.className = 'wp-orphans'
  box.hidden = true
  main.after(box)

  const drawnOpen = new WeakSet<Element>()
  function draw() {
    const threads = chatsNotShown(api.events(), chatsShown() ?? new Set())
    box.hidden = threads.size === 0
    if (box.hidden) return box.replaceChildren()
    // folded: talk left over from questions taken off the page, kept for whoever wants it; its line
    // names them and how long each is, so a reader looking for one sees it is here
    const open = box.querySelector('details')?.open ?? false
    // a long chat scrolls in its own box, as on the page (plugins/chat: --wp-chat-max-height): each
    // kept where the reader scrolled it, or at its newest message, across the drawing anew
    const scrolled = new Map(
      [...box.querySelectorAll<HTMLElement>('.wp-orphan')].map(o => {
        const list = o.querySelector<HTMLElement>('.wp-orphan-messages')!
        const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 4
        return [o.dataset.chat!, atEnd ? null : list.scrollTop] as const
      }),
    )
    const named = [...threads].map(([chat, messages]) => `${chat} (${messages.length})`)
    const more = named.length - NAMED
    const which = more > 1 ? `${named.slice(0, NAMED).join(', ')} and ${more} more` : named.join(', ')
    const title = `${threads.size} chat${threads.size === 1 ? '' : 's'} no longer on this page`
    box.innerHTML = String(
      html`<details ${open ? raw('open') : ''}>
        <summary title="${title}: ${named.join(', ')}">
          <span class="wp-orphans-title">${title}: ${which}</span>
        </summary>
        ${[...threads].map(
          ([chat, messages]) =>
            html`<div class="wp-orphan" data-chat="${chat}">
              <h3>${chat}</h3>
              <div class="wp-orphan-messages">
                ${messages.map(m => {
                  const who = m.from === 'cli' ? 'agent' : 'you'
                  return html`<div class="wp-orphan-message" data-from="${who}">
                    <span class="wp-orphan-who">${who}</span
                    ><span class="wp-orphan-text">${String(m.data.text ?? '')}</span>
                  </div>`
                })}
              </div>
            </div>`,
        )}
      </details>`,
    )
    // drawn open: its toggle event is no opening by the reader
    if (open) drawnOpen.add(box.querySelector('details')!)
    for (const o of box.querySelectorAll<HTMLElement>('.wp-orphan')) {
      const list = o.querySelector<HTMLElement>('.wp-orphan-messages')!
      list.scrollTop = scrolled.get(o.dataset.chat!) ?? list.scrollHeight
    }
  }

  // folded, the lists have no height to scroll by: opened, each shows its newest messages
  box.addEventListener(
    'toggle',
    e => {
      const details = e.target as HTMLDetailsElement
      if (drawnOpen.delete(details) || !details.open) return
      for (const list of box.querySelectorAll<HTMLElement>('.wp-orphan-messages')) list.scrollTop = list.scrollHeight
    },
    true,
  )
  api.events.on(draw)
  api.onRendered(draw)
  draw()
}
