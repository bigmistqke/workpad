/** Lists the chats whose block is gone from the page, so their messages can still be read and removed. */

import { createMemo, createSignal, For, onSettled, Show } from 'solid-js'
import { useWorkpad } from '@bigmistqke/workpad/solid'
import { Portal } from '@solidjs/web'
import { chatsGone, THREAD_BLOCK } from '../gone'
import { Chat } from './chat'
import { getClientApi } from './api'

/**
 * The chats whose block is gone from the page (gone.ts), after its content: each drawn as a chat,
 * so what waits in it can be read and answered, with a button that removes it from the log, as
 * `workpad chat prune` does. Nothing while there are none. A section of its own, with its heading,
 * in the page's folded place for what is no longer on it (`data-wp-frame="gone"`), where the core
 * names it in the summary; where the page has no such place, where the island is.
 */
export function Gone() {
  const wp = useWorkpad()
  // the chats the page's content draws, by name; null until every chat in it has drawn its window
  const [shown, setShown] = createSignal<ReadonlySet<string> | null>(null)
  // removed here: the log no longer has them, but this page's events do until it loads again
  const [removed, setRemoved] = createSignal<ReadonlySet<string>>(new Set())
  const gone = createMemo(() => {
    const on = shown()
    if (!on) return []
    return [...chatsGone(wp.events(), on).keys()].filter(name => !removed().has(name))
  })
  // what is outside this list: its own chats aren't the page's
  const outside = (el: Element) => !el.closest('.wp-chats-gone')
  const place = document.querySelector<HTMLElement>('[data-wp-frame="gone"]')
  const look = () => {
    const islands = [...document.querySelectorAll(`[data-block="${THREAD_BLOCK}"]`)].filter(outside)
    // one not drawn yet (its island mounting, or a form just put back): asked again once it is
    if (islands.some(i => !i.querySelector('.wp-chat-window, .wp-error'))) return
    const names = new Set(
      [...document.querySelectorAll<HTMLElement>('.wp-chat-window[data-chat]')].filter(outside).map(w => w.dataset.chat!),
    )
    const was = shown()
    if (!was || was.size !== names.size || [...names].some(n => !was.has(n))) setShown(names)
  }
  onSettled(() => {
    look()
    // a chat drawn, and the page's content changed (a form taken off or put back)
    document.addEventListener('wp-chat-window', look)
    const off = getClientApi().onRendered(look)
    return () => {
      document.removeEventListener('wp-chat-window', look)
      off()
    }
  })
  async function remove(name: string) {
    if (!confirm(`Remove the chat ${name}? Its messages, and the answers to the forms in them, go from the log.`))
      return
    const res = await fetch(wp.url('/api/chat/prune'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ page: wp.page, chat: name }),
    }).catch(() => null)
    if (!res?.ok) {
      wp.toast(`Couldn't remove the chat ${name}`, { kind: 'alert', name: 'chat-remove-failed' })
      return
    }
    // its unread messages are gone with it: none waits for the reader any more
    getClientApi().chat(name).markRead()
    setRemoved(was => new Set([...was, name]))
  }
  return (
    <Show when={gone().length}>
      {n => {
        const list = (
          <section class="wp-chats-gone">
            <h3 class="wp-chats-gone-title">
              {n()} chat{n() === 1 ? '' : 's'}
            </h3>
            <p class="wp-chats-gone-note">
              {n() === 1 ? 'Its' : 'Their'} form or chat block was removed. What was said is kept until you remove it.
            </p>
            <For each={gone()}>
              {name => (
                // named as its block was (`chat:<name>`): what waits in it is anchored there, and a
                // link to the chat reaches it here
                <div class="wp-chat-gone" data-chat-gone={name} id={`chat:${name}`}>
                  <Chat chat={name} title={null} form={null} choices={[]} height={null} />
                  <button type="button" class="wp-chat-gone-remove" onClick={() => remove(name)}>
                    Remove this chat
                  </button>
                </div>
              )}
            </For>
          </section>
        )
        return place ? <Portal mount={place}>{list}</Portal> : list
      }}
    </Show>
  )
}
