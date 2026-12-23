/**
 * The chat's input box: what the reader writes and sends.
 *
 * The box's part: what is typed and kept, the pictures, sending, and settling the form a chat is under.
 */
import { createSignal, onSettled } from 'solid-js'
import { useWorkpad } from '@bigmistqke/workpad/solid'
import { createComposer, filesOf, type Picture } from '../../../src/client/chat.ts'
import type { ChatProps } from '../index'
import { getClientApi } from './api'
import { moveScroll } from '../../../src/client/trace.ts'

export { filesOf }

/** `focus` puts the cursor back in the box, `list` is the chat's list of messages. */
export function useComposer(
  props: ChatProps,
  chat: ReturnType<ReturnType<typeof useWorkpad>['chat']>,
  focus: () => void,
  list: () => HTMLElement,
) {
  const wp = useWorkpad()
  // The box's part (src/client/chat.ts createComposer), the same as a plugin's own box: what the
  // reader is typing is kept until it is sent (a reload, the page's tab sent elsewhere or the chat
  // drawn again loses nothing; per page and chat, as forms keep theirs), and pictures pasted or
  // dropped on the chat each show at once as a thumbnail above the box, drawn from the reader's own
  // file, and are kept for the chat (POST /api/chat/upload, uploads.ts). A veil with a spinner covers
  // one until it is there; one refused (not a picture a chat takes, too large) or failed is marked
  // so, the reason its title. The box holds only text: the message sent is its pictures'
  // `![](<address>)`, in the order they came, then the text (`post`)
  const composer = createComposer(getClientApi(), chat)
  const [thumbs, setThumbs] = createSignal<Picture[]>(composer.pictures())
  onSettled(() => {
    const off = composer.pictures.on(next => setThumbs(next))
    return () => {
      off()
      composer.dispose()
    }
  })
  const restore = (el: HTMLTextAreaElement) => composer.restore(el)
  /** Take a picture out (its ×): it doesn't go. */
  const remove = (id: number) => {
    composer.remove(id)
    focus()
  }
  const attach = (files: File[]) => composer.attach(files)
  /** ↑ and ↓ through what the reader sent in the chat (createComposer): whether it took the key */
  const recall = (box: HTMLTextAreaElement, e: KeyboardEvent) => composer.recall(box, e)
  /**
   * Send what is in the box, then `after` with the message's id (none when the box was empty).
   * Optimistic (createComposer): the message is in the chat at once, grey until the server has it,
   * and the box is empty, so a second press has nothing to send again. The reader's own message
   * always shows: the messages go to the newest, where they were scrolled up or not
   */
  const post = (box: HTMLTextAreaElement, after?: (message: string | undefined) => Promise<unknown>) =>
    composer.post(box, {
      after,
      sending: () => {
        const toEnd = () => {
          moveScroll(list(), { top: list().scrollHeight }, 'chat.send', 'to the newest as the reader sends')
        }
        toEnd()
        requestAnimationFrame(toEnd)
      },
      ...(after && { failed: "Couldn't settle the question" }),
    })
  // Under a form: where it stands, for Settle (while it waits for the reader). A settled one opens
  // again by unfolding it and answering (page/waiting.ts), not from its chat.
  // The reader's settle is handed to the agent like an answer (status.ts, READER_SETTLE); with
  // text in the box, that message is what settled it
  const state = () => (props.form ? wp.forms().find(f => f.name === props.form)?.state : undefined)
  const settle = (box: HTMLTextAreaElement) =>
    post(box, message => wp.append('form:settle', message ? { form: props.form, message } : { form: props.form }))
  return { thumbs, restore, remove, attach, recall, post, state, settle }
}
