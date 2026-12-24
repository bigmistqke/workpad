/**
 * A chat without a screen, for plugins that draw their own.
 *
 * A chat, headless (Api.chat): its messages, what of them is unread, where the reader's latest went,
 * and sending, for a plugin that draws a chat of its own, and for the chat block itself
 * (plugins/chat/client.tsx), which is one more consumer. And the box the reader writes in
 * (`composer`, `bindComposer`): Enter sends, Shift+Enter starts a new line, ↑ and ↓ go through
 * what the reader sent in the chat, an input method's composing is left alone, what is typed is kept as a draft until it is sent, pictures pasted or
 * dropped are uploaded and go with the message, and a message that never got there goes back in the
 * box with a toast. One implementation for the chat block's box and every plugin's.
 */
import type { Api, ChatHandle, ChatOptions, ComposerOptions, Delivery, Reactive, WpEvent } from '../define.ts'
import { CHAT_MESSAGE, chatsByName, unreadIn, type ChatMessage } from '../chat-model.ts'
import { CHAT_NEW } from '../chat-new.ts'
import { reactive } from './reactive.ts'

const NONE: ChatMessage[] = []

/**
 * A value worked out from others, as a Reactive: `.on` hears its sources and calls back only when
 * what it works out is not the `same` as before.
 */
function derived<T>(compute: () => T, sources: Reactive<unknown>[], same: (a: T, b: T) => boolean): Reactive<T> {
  const value = (() => compute()) as Reactive<T>
  value.on = fn => {
    let was = compute()
    const offs = sources.map(s =>
      s.on(() => {
        const now = compute()
        if (same(was, now)) return
        was = now
        fn(now)
      }),
    )
    return () => offs.forEach(off => off())
  }
  return value
}

/** The same messages: each the same event, in the same order (a message sent is a new event, its server copy another). */
const sameMessages = (a: readonly ChatMessage[], b: readonly ChatMessage[]) =>
  a === b || (a.length === b.length && a.every((m, i) => m.event === b[i]!.event))

const sameDelivery = (a: Delivery | undefined, b: Delivery | undefined) =>
  a === b || (!!a && !!b && a.state === b.state && a.text === b.text && a.by === b.by && a.nobody === b.nobody)

/**
 * Every chat of the page, by name, from the page's events: worked out once per change of them,
 * whichever chats ask (chatsByName, one pass).
 */
function indexOf(api: Pick<Api, 'events'>) {
  let seen: WpEvent[] | null = null
  let chats = new Map<string, ChatMessage[]>()
  // a chat's list is kept as it was while its messages are the same: what draws it sees no change
  const kept = new Map<string, ChatMessage[]>()
  return (name: string): ChatMessage[] => {
    const events = api.events()
    if (events !== seen) {
      seen = events
      chats = chatsByName(events)
    }
    const now = chats.get(name) ?? NONE
    const was = kept.get(name)
    if (was && sameMessages(was, now)) return was
    kept.set(name, now)
    return now
  }
}

/** The handles of a page's chats, one per name, for `api`. */
export function createChats(api: Api): (name: string, options?: ChatOptions) => ChatHandle {
  const handles = new Map<string, ChatHandle & { options: ChatOptions }>()
  const messagesOf = indexOf(api)
  return (name, options = {}) => {
    const had = handles.get(name)
    if (had) {
      // what a later call says that the first didn't
      had.options = { ...options, ...had.options }
      return had
    }
    const messages = derived(() => messagesOf(name), [api.events], sameMessages)
    const unread = derived(() => unreadIn(messagesOf(name), api.attention()), [api.events, api.attention], sameMessages)
    // where the reader's latest message went, while no answer of the agent's came after it (a quiet
    // message, status, is none): as the chat block says it under that message
    const delivery = derived(
      (): Delivery | undefined => {
        const list = messagesOf(name)
        const lastAgent = list.findLastIndex(m => m.from === 'agent' && !m.quiet)
        const lastOwn = list.findLastIndex(m => m.from === 'reader' && !m.sending && !m.opening)
        return lastOwn > lastAgent ? api.delivery().get(list[lastOwn]!.id) : undefined
      },
      [api.events, api.delivery],
      sameDelivery,
    )
    const handle: ChatHandle & { options: ChatOptions } = {
      name,
      options,
      messages,
      unread,
      delivery,
      birth() {
        const { source, about } = handle.options
        const has = api.events().some(e => e.type === CHAT_NEW && e.data?.chat === name)
        if (has || !source) return Promise.resolve()
        return api.append(CHAT_NEW, { chat: name, source, ...(about ? { about } : {}) }).then(() => {})
      },
      send(text) {
        // its birth first, once (src/chat-new.ts): the chat is the plugin's, never gone from its page
        handle.birth().catch(err => console.error(`chat ${name}:`, err))
        return api.append(CHAT_MESSAGE, { chat: name, text })
      },
      markRead(ids) {
        const these = ids ?? unread().map(m => m.id)
        if (these.length) api.markRead(these)
      },
      bindComposer: (box, opts) => bindComposer(api, handle, box, opts),
    }
    handles.set(name, handle)
    return handle
  }
}

// ---- the box ----------------------------------------------------------------------------------

/** A picture pasted or dropped on a chat, going with the next message (a thumbnail above the box). */
export interface Picture {
  id: number
  /** its file's name, for its title */
  name: string
  /** what the thumbnail draws: the reader's own file (an object URL, let go with it), else its address; none for a file that is no picture */
  preview?: string
  state: 'uploading' | 'done' | 'failed'
  /** where the chat keeps it, once uploaded: what the message names */
  address?: string
  /** why it can't go, when it failed or was refused */
  error?: string
}

/** The box's part of a chat, whoever draws the box (createComposer). */
export interface Composer {
  /** the pictures that go with the next message, in the order they came */
  pictures: Reactive<Picture[]>
  /** upload these files, each a thumbnail at once */
  attach(files: File[]): void
  /** take a picture out: it doesn't go, and an upload of it still under way is ignored */
  remove(id: number): void
  /** the draft back in `box`, and kept as the reader types (on the element: a sent box's input doesn't bubble) */
  restore(box: HTMLTextAreaElement): void
  /**
   * Send what is in the box, its pictures first, then `after` with the message's id (none when the
   * box was empty). Optimistic: the box is empty at once (`sending` is told), so a second press has
   * nothing to send again; should it never get there, the text goes back in the box (unless
   * something else was written meanwhile), its pictures above it, and a toast says so.
   */
  post(
    box: HTMLTextAreaElement,
    options?: { after?: (message: string | undefined) => Promise<unknown>; sending?: () => void; failed?: string },
  ): Promise<void>
  /**
   * ↑ and ↓ in `box`: through the reader's earlier messages in the chat, as a shell's history, when
   * the caret is on the box's first line (↑) or last (↓). Whether it took the key.
   */
  recall(box: HTMLTextAreaElement, e: KeyboardEvent): boolean
  /** let go of what it holds: the reader's own files drawn for thumbnails */
  dispose(): void
}

/** Set a box's value from code, measured again: a value set so fires no input event. */
export const writeBox = (box: HTMLTextAreaElement, value: string) => {
  box.value = value
  box.dispatchEvent(new Event('input'))
}

/**
 * The box's part of chat `handle`: drafts kept per page and chat (`wp-chat-draft:<path>|<chat>`, as
 * forms keep theirs), pictures uploaded to the chat plugin (`POST /api/chat/upload`) and kept with the
 * draft, and sending, with its failure. `options.send` sends in place of a message in the chat.
 */
/**
 * How many rows `text` takes in `box` as laid out (its wrapping, not only its line breaks): a copy
 * of the box, hidden, at its width and in its font, holds the text and is measured.
 */
let measure: HTMLTextAreaElement | undefined
function rowsOf(box: HTMLTextAreaElement, text: string): number {
  measure ??= Object.assign(document.createElement('textarea'), { tabIndex: -1, ariaHidden: 'true' })
  const style = getComputedStyle(box)
  for (const p of ['font', 'letter-spacing', 'word-spacing', 'tab-size', 'text-indent', 'text-transform', 'white-space', 'overflow-wrap', 'word-break', 'padding', 'border', 'box-sizing'])
    measure.style.setProperty(p, style.getPropertyValue(p))
  Object.assign(measure.style, { position: 'fixed', top: '0', left: '-9999px', visibility: 'hidden', height: '0', minHeight: '0', overflow: 'hidden', width: `${box.getBoundingClientRect().width}px` })
  if (!measure.isConnected) document.body.append(measure)
  const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2
  measure.value = text
  const tall = measure.scrollHeight
  measure.value = ''
  return Math.round((tall - measure.scrollHeight) / line) + 1
}
/** Whether the caret at `at` is on the box's first row as it shows, a wrapped line counted by its rows. */
const onFirstRow = (box: HTMLTextAreaElement, at: number) => rowsOf(box, box.value.slice(0, at)) === 1
/** Whether the caret at `at` is on the box's last row as it shows. */
const onLastRow = (box: HTMLTextAreaElement, at: number) => rowsOf(box, box.value.slice(0, at)) === rowsOf(box, box.value)

export function createComposer(
  api: Api,
  // its messages only read (a Reactive, or a framework's accessor of one): what the reader sent
  handle: Pick<ChatHandle, 'name' | 'send'> & { messages: () => ChatMessage[] },
  options: ComposerOptions = {},
): Composer {
  const draft = options.draft === false ? null : (options.draft ?? handle.name)
  const draftKey = draft === null ? null : `wp-chat-draft:${location.pathname}|${draft}`
  const picturesKey = draft === null ? null : `wp-chat-draft-pictures:${location.pathname}|${draft}`
  const keep = (text: string) => {
    if (!draftKey) return
    try {
      if (text.trim()) localStorage.setItem(draftKey, text)
      else localStorage.removeItem(draftKey)
    } catch {
      /* storage unavailable */
    }
  }
  let uploads = 0
  // the uploaded ones are kept with the draft: a reload draws them again from the chat's copy
  let list: Picture[] = (() => {
    if (!picturesKey) return []
    try {
      const kept = JSON.parse(localStorage.getItem(picturesKey) ?? '[]') as unknown
      return Array.isArray(kept)
        ? kept
            .filter((a): a is string => typeof a === 'string')
            .map((address): Picture => ({ id: ++uploads, name: 'the picture', preview: address, state: 'done', address }))
        : []
    } catch {
      return []
    }
  })()
  const pictures = reactive(() => list)
  const show = (next: Picture[]) => {
    list = next
    pictures.notify()
    if (!picturesKey) return
    try {
      const kept = next.flatMap(p => (p.address ? [p.address] : []))
      if (kept.length) localStorage.setItem(picturesKey, JSON.stringify(kept))
      else localStorage.removeItem(picturesKey)
    } catch {
      /* storage unavailable */
    }
  }
  const change = (id: number, to: Partial<Picture>) => {
    if (list.some(p => p.id === id)) show(list.map(p => (p.id === id ? { ...p, ...to } : p)))
  }
  const letGo = (gone: Picture[]) => {
    for (const p of gone) if (p.preview?.startsWith('blob:')) URL.revokeObjectURL(p.preview)
  }
  // the uploads under way, by picture: what a send waits for
  const uploading = new Map<number, Promise<void>>()
  const send = options.send ?? ((text: string) => handle.send(text))
  // ↑/↓ through what the reader sent (recall): where in it the box is, -1 what they were typing,
  // 0 their newest message, 1 the one before; and what the box held at each place they left, so a
  // half-typed message, or a recalled one edited, is there again when they come back to it
  let at = -1
  const edits = new Map<number, string>()
  const history = () =>
    handle
      .messages()
      .filter(m => m.from === 'reader' && m.text.trim())
      .map(m => m.text)
      .reverse()
  return {
    pictures,
    recall(box, e) {
      const up = e.key === 'ArrowUp'
      if ((!up && e.key !== 'ArrowDown') || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || e.isComposing) return false
      const { value, selectionStart: start, selectionEnd: end } = box
      // a selection, or a line to move to first: the box's own
      if (start !== end) return false
      if (up ? !onFirstRow(box, start) : !onLastRow(box, end)) return false
      const list = history()
      const to = up ? at + 1 : at - 1
      if (to < -1 || to >= list.length) return false
      e.preventDefault()
      edits.set(at, value)
      at = to
      writeBox(box, edits.get(at) ?? list[at] ?? '')
      // the caret at its end, as a shell puts it
      box.setSelectionRange(box.value.length, box.value.length)
      return true
    },
    attach(files) {
      const added = files.map(
        (file): Picture => ({
          id: ++uploads,
          name: file.name || 'the picture',
          // a file that is no picture has nothing to draw: the thumbnail's own background stands
          preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
          state: 'uploading',
        }),
      )
      show([...list, ...added])
      files.forEach((file, i) => {
        const { id } = added[i]!
        const job = fetch(api.url('/api/chat/upload'), {
          method: 'POST',
          headers: { 'content-type': file.type || 'application/octet-stream' },
          body: file,
        })
          .then(async res => {
            const out = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
            if (!res.ok || !out.url) throw new Error(out.error ?? `the server answered ${res.status}`)
            change(id, { state: 'done', address: api.url(out.url) })
          })
          .catch((err: Error) => change(id, { state: 'failed', error: err.message }))
          .finally(() => uploading.delete(id))
        uploading.set(id, job)
      })
    },
    remove(id) {
      letGo(list.filter(p => p.id === id))
      uploading.delete(id)
      show(list.filter(p => p.id !== id))
    },
    restore(box) {
      box.addEventListener('input', () => keep(box.value))
      if (!draftKey) return
      try {
        const text = localStorage.getItem(draftKey)
        if (text && !box.value) {
          box.value = text
          queueMicrotask(() => box.dispatchEvent(new Event('input')))
        }
      } catch {
        /* storage unavailable */
      }
    },
    async post(box, { after, sending, failed } = {}) {
      // a picture still uploading goes with it, once it is there; one that failed is left out
      if (uploading.size) await Promise.allSettled([...uploading.values()])
      const typed = box.value.trim()
      // its pictures first, in the order they came, then the text; one dropped meanwhile, still
      // uploading, waits for the next
      const sent = list.filter(p => p.state !== 'uploading')
      const text = [...sent.flatMap(p => (p.address ? [`![](${p.address})`] : [])), ...(typed ? [typed] : [])].join('\n')
      if (!text && !after) return
      if (text) {
        // sent: the history starts again from the newest, with nothing of it edited
        at = -1
        edits.clear()
        writeBox(box, '')
        show(list.filter(p => !sent.includes(p)))
        letGo(sent)
        sending?.()
      }
      try {
        const message = text ? await send(text) : undefined
        if (message) options.onSent?.(message)
        await after?.(message?.id)
      } catch (err) {
        console.error(err)
        // it never got there: back into the box, unless something else was written meanwhile, and
        // its pictures back above it, first (drawn from the server now)
        if (text && !box.value.trim()) writeBox(box, typed)
        if (text) show([...sent.flatMap(p => (p.address ? [{ ...p, preview: p.address }] : [])), ...list])
        options.onFailed?.(typed, err)
        api.toast(failed ?? options.failed ?? "Couldn't send the message", {
          kind: 'alert',
          name: 'chat-failed',
          details: text ? "It's back in the box: send it again." : 'Press it again.',
        })
      }
    },
    dispose: () => letGo(list),
  }
}

/** The files a paste or a drop brings, if any. */
export const filesOf = (data: DataTransfer | null): File[] => [...(data?.files ?? [])]

/**
 * A plugin's own textarea as a chat's box (ChatHandle.bindComposer): the composer's keys, draft,
 * pictures (pasted, or dropped on the box; their thumbnails in a list just before it, the chat's own
 * `.wp-chat-pictures`) and failure. Returns what unbinds it.
 */
export function bindComposer(
  api: Api,
  handle: Pick<ChatHandle, 'name' | 'send'> & { messages: () => ChatMessage[] },
  box: HTMLTextAreaElement,
  options: ComposerOptions = {},
): () => void {
  const c = createComposer(api, handle, options)
  c.restore(box)
  const keydown = (e: KeyboardEvent) => {
    if (c.recall(box, e)) return
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
    e.preventDefault()
    void c.post(box)
  }
  const paste = (e: ClipboardEvent) => {
    const files = filesOf(e.clipboardData)
    if (!files.length) return
    e.preventDefault()
    c.attach(files)
  }
  const over = (e: DragEvent) => {
    if (!e.dataTransfer?.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  const drop = (e: DragEvent) => {
    const files = filesOf(e.dataTransfer)
    if (!files.length) return
    e.preventDefault()
    box.focus()
    c.attach(files)
  }
  box.addEventListener('keydown', keydown)
  box.addEventListener('paste', paste)
  box.addEventListener('dragover', over)
  box.addEventListener('drop', drop)
  // the thumbnails, drawn as the chat block draws its own (plugins/chat/public/style.css)
  const thumbs = document.createElement('ul')
  thumbs.className = 'wp-chat-pictures'
  thumbs.setAttribute('aria-label', 'Pictures for your message')
  const draw = (list: Picture[]) => {
    if (!list.length) return thumbs.remove()
    if (!thumbs.isConnected) box.before(thumbs)
    thumbs.replaceChildren(
      ...list.map(p => {
        const li = document.createElement('li')
        li.className = 'wp-chat-picture'
        li.dataset.state = p.state
        li.title = p.state === 'failed' ? `Couldn't add ${p.name}: ${p.error}` : p.name
        if (p.state === 'uploading') li.setAttribute('aria-busy', 'true')
        if (p.preview) {
          const img = document.createElement('img')
          img.src = p.preview
          img.alt = p.name
          li.append(img)
        }
        if (p.state !== 'done') {
          const veil = document.createElement('span')
          veil.className = 'wp-chat-picture-veil'
          if (p.state === 'uploading') {
            veil.setAttribute('aria-label', 'Uploading')
            veil.innerHTML = '<span class="wp-chat-picture-spinner"></span>'
          } else {
            veil.setAttribute('role', 'img')
            veil.setAttribute('aria-label', `Couldn't add ${p.name}: ${p.error}`)
            veil.textContent = '!'
          }
          li.append(veil)
        }
        const x = document.createElement('button')
        x.type = 'button'
        x.className = 'wp-chat-picture-remove'
        x.title = 'Take it out'
        x.setAttribute('aria-label', `Take ${p.name} out`)
        x.textContent = '×'
        x.addEventListener('click', () => {
          c.remove(p.id)
          box.focus()
        })
        li.append(x)
        return li
      }),
    )
  }
  draw(c.pictures())
  const off = c.pictures.on(draw)
  return () => {
    off()
    box.removeEventListener('keydown', keydown)
    box.removeEventListener('paste', paste)
    box.removeEventListener('dragover', over)
    box.removeEventListener('drop', drop)
    thumbs.remove()
    c.dispose()
  }
}
