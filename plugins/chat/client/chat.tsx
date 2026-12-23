/**
 * Draws a chat in the browser.
 *
 * A chat (rendered by the chat block, on its own or under a form): the reader writes, the agent
 * answers (`workpad append --type chat:message --data '{"chat":"<name>","text":"…"}'`). A message
 * is a `chat:message` event, never an answer, so talking about a form's choice never makes it. But
 * under a form, an agent's message marked `answer` has a button that answers the form with its
 * text, for an answer the two settled on in the chat that is none of the form's options. Under an
 * open form, Settle beside Ask settles it, by what is in the box if anything.
 *
 * A chat is a window where it is (the page's .wp-window; in a form, a band across the form's window):
 * a title bar with its title, how many of its messages are unread (the badge, only while there are
 * any), and the buttons other plugins offer on it (`.wp-window-buttons`): the dock's ↘, as the chat
 * says it can be docked (`data-wp-dockable`), which lifts the window itself to the bottom right,
 * above the page's bar (plugins/dock), where it stays while the page scrolls. Its title is
 * its label, else its name: in a form, its own name in it (`pick`, not `logger/pick`; the form's own
 * chat, the form's name). The window carries it (`data-title`), so the dock, ☰ and a finished
 * question's bars name it the same. In a form its bar shows a speech bubble instead of the title (the
 * form's bar names the question), its title on hover and to a screen reader. Under the bar, every one
 * of its messages and the box to reply in. Docked (plugins/dock marks it `data-wp-docked`), it is the same
 * window, its messages scrolling in it (style.css); the dock leaves a slim bar of its
 * own in its place. Its chevron, last in the bar, folds it to its bar and unfolds it
 * (src/client/page/window.ts).
 */
import { For, onSettled, Show } from 'solid-js'
import { useWorkpad } from '@bigmistqke/workpad/solid'
import type { ChatProps } from '../index'
import { autosize } from '../autosize'
import { clock, dayLabel, fullTime } from '../time'
import { CHAT_ICON, CHECK_ICON, FOLD_ICON, SEND_ICON } from '../../../src/icons.ts'
import { authorHue } from '../authors'
import { chatTitle } from './types'
import { useMessages } from './messages'
import { filesOf, useComposer } from './composer'
import { useDrop } from './drop'
import { useWindow } from './window'
import { useScroll } from './scroll'
import { reveal } from '../../../src/client/scroll.ts'
import { moveScroll } from '../../../src/client/trace.ts'
import { useUnread } from './unread'
import { Bubble } from './bubble'

export function Chat(props: ChatProps) {
  const wp = useWorkpad()
  // the chat, headless (Api.chat, src/client/chat.ts): its messages, unread, sending
  const chat = wp.chat(props.chat)
  // its messages and box alone (ChatProps.chrome): no bar, no fold, no dock, drawn inside something
  // of a plugin's own (a comment's thread, a note)
  const bare = props.chrome === 'bare'
  // a band across the window it is in, its title a speech bubble: in a form, or a task list's (ChatProps.band)
  const banded = () => !bare && (!!props.form || !!props.band)
  const messages = useMessages(props, chat)
  /** A message's author as the chat names them, for a quote's "↩ from <who>" (bubble.tsx fromLinks). */
  const who = (id: string) => {
    const m = messages().find(x => x.id === id)
    return m && (m.name ?? m.from)
  }
  // the box to write in
  let box!: HTMLTextAreaElement
  let win: HTMLElement | undefined
  // the list of its messages, in the window: what scrolls on the page (not the box under it)
  let list!: HTMLElement
  const { thumbs, restore, remove, attach, recall, post, state, settle } = useComposer(props, chat, () => box.focus(), () => list)
  const { dragEnter, dragOver, dragLeave, drop } = useDrop(() => win, () => box.focus(), attach)
  const { grows, noGlimpse, docked } = useWindow(props, banded, () => win, () => list)
  useScroll({ win: () => win, list: () => list, home: () => home, grows, noGlimpse, docked })
  const { fresh, line } = useUnread(chat)

  /** The messages and the box, in the window. */
  const view = () => {
    return (
      // a div, not a form: forms don't nest, and the box has no name, so it is never part of an answer
      <div
        class="wp-chat"
        data-under-form={props.form ? '' : undefined}
        // a box that is one line saying Reply until it is written in (style.css)
        data-wp-composer={props.composer ?? undefined}
      >
        {/* keyed by id: a new message adds its own element and leaves the others be (the list is
            built anew on every event, so by identity each message would be drawn again, and its
            markdown with it, moving the page under the reader) */}
        <div class="wp-chat-messages" ref={el => (list = el)}>
          <For each={messages()} keyed={m => m.id}>
            {m => (
              // the reader's messages on the right, the agent's on the left
              // the agent's: read once in view (the core marks it, see EventSpec.forReader)
              // #message:<id> goes to it (src/anchors.ts); one still sending has no id in the log yet
              <>
                <Show when={m().newDay && m().at}>
                  {at => (
                    // a new day: named as short as it can be (Today, Yesterday, Monday, Tue 3 Sep), as of now
                    <div class="wp-chat-day" role="separator">
                      <span>{dayLabel(at(), new Date())}</span>
                    </div>
                  )}
                </Show>
                <Show when={m().id === line()}>
                  <div class="wp-chat-since" role="separator">
                    <span>new</span>
                  </div>
                </Show>
                <div
                  id={m().sending ? undefined : `message:${m().id}`}
                  data-wp-id={m().sending ? undefined : m().id}
                  class="wp-chat-message"
                  data-from={m().from}
                  data-sending={m().sending ? '' : undefined}
                  // the same author's again, soon after: its header is there for a screen reader, not shown
                  data-follows={m().follows ? '' : undefined}
                  data-wp-message={m().from === 'agent' ? m().id : undefined}
                  // the agent's colour (style.css), on its name and its bubble's edge
                  data-wp-hue={m().by ? authorHue(m().by!) : undefined}
                >
                  <span class="wp-chat-head">
                    <span class="wp-chat-who" title={m().by}>
                      {m().name ?? m().from}
                    </span>
                    <Show when={m().at}>
                      {at => (
                        <time class="wp-chat-time" datetime={at().toISOString()} title={fullTime(at())}>
                          {clock(at())}
                        </time>
                      )}
                    </Show>
                  </span>
                  <Bubble text={m().text} event={m().event} who={who} />
                  <Show when={m().delivery}>
                    {d => (
                      <span class="wp-chat-delivery" role="status" data-wp-delivery={d().state}>
                        {d().text}
                      </span>
                    )}
                  </Show>
                </div>
              </>
            )}
          </For>
          {/* to the newest message, shown while the list is not at its end (style.css); it moves the
            list in code, which works whether it scrolls for the reader or not; a grown chat's
            moves the page, its end below the view's (docked, its list). It puts the cursor in the box */}
          <button
            type="button"
            class="wp-chat-latest"
            title="To the newest message"
            aria-label={fresh() ? `To the newest message, ${fresh()} new` : 'To the newest message'}
            data-unread={fresh() ? '' : undefined}
            onClick={() => {
              const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
              // and the cursor in its box, to answer at once; the scroll below is what moves the view
              box.focus({ preventScroll: true })
              if (!grows() || docked()) {
                moveScroll(list, { top: list.scrollHeight, behavior }, 'chat.latest', 'to the newest, by its pill')
                return
              }
              // grown, what scrolls it does (the page, or a box it is in: the editor's): its end,
              // the box to write in, at the bottom of that box's view; the boxes around that one
              // only as far as shows it
              reveal(list.parentElement!, { align: ({ depth }) => (depth ? 'nearest' : 'end'), who: 'chat.latest' })
            }}
          >
            {fresh() ? `↓ ${fresh()} new` : '↓'}
          </button>
        </div>
        {/* the pictures that go with the next message, above the box: each at once, from the
          reader's own file; veiled while it uploads, marked when it can't go (its reason its title) */}
        <Show when={thumbs().length}>
          <ul class="wp-chat-pictures" aria-label="Pictures for your message">
            <For each={thumbs()} keyed={p => p.id}>
              {p => (
                <li
                  class="wp-chat-picture"
                  data-state={p().state}
                  aria-busy={p().state === 'uploading' ? 'true' : undefined}
                  title={p().state === 'failed' ? `Couldn't add ${p().name}: ${p().error}` : p().name}
                >
                  <Show when={p().preview}>{src => <img src={src()} alt={p().name} />}</Show>
                  <Show when={p().state === 'uploading'}>
                    <span class="wp-chat-picture-veil" aria-label="Uploading">
                      <span class="wp-chat-picture-spinner" />
                    </span>
                  </Show>
                  <Show when={p().state === 'failed'}>
                    <span class="wp-chat-picture-veil" role="img" aria-label={`Couldn't add ${p().name}: ${p().error}`}>
                      !
                    </span>
                  </Show>
                  {/* takes it out: it doesn't go with the message */}
                  <button
                    type="button"
                    class="wp-chat-picture-remove"
                    title="Take it out"
                    aria-label={`Take ${p().name} out`}
                    onClick={() => remove(p().id)}
                  >
                    ×
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
        <div class="wp-chat-input">
          <textarea
            ref={[el => (box = el), autosize({ maxRows: 10 }), restore]}
            // Enter sends, Shift+Enter starts a new line; not while an input method is composing.
            // ↑ and ↓ on its first or last line go through what the reader sent
            onKeyDown={(e: KeyboardEvent) => {
              if (recall(box, e)) return
              if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault()
                post(box)
              }
            }}
            // a picture pasted: uploaded, as one dropped anywhere on the chat (its window's drop)
            onPaste={(e: ClipboardEvent) => {
              const files = filesOf(e.clipboardData)
              if (!files.length) return
              e.preventDefault()
              attach(files)
            }}
            rows={1}
            placeholder={props.composer === 'reply' ? 'Reply' : props.form ? 'Ask about this question' : 'Write a message'}
          />
          {/* its buttons, icons after a divider (style.css): ✓ settles an open form's question, the
            arrow sends; then the buttons other plugins offer on a chat with no bar (a comment thread's
            close: src/client/page/window-buttons.ts copies them in) */}
          <span class="wp-chat-input-buttons">
            <Show when={state() === 'open'}>
              <button
                type="button"
                class="wp-chat-button wp-chat-settle"
                aria-label="Settle"
                onClick={() => settle(box)}
                title="Settle this question; what is in the box says how"
                innerHTML={CHECK_ICON}
              />
            </Show>
            <button
              type="button"
              class="wp-chat-button wp-chat-send"
              aria-label={props.form ? 'Ask' : 'Send'}
              title={props.form ? 'Ask (Enter)' : 'Send (Enter)'}
              onClick={() => post(box)}
              innerHTML={SEND_ICON}
            />
            <span class="wp-window-buttons" />
          </span>
        </div>
      </div>
    ) as HTMLElement
  }
  // its messages and box where it is
  const home = view()

  // Bare: a plain section, its messages and box. What the page finds chats by stays (scroll.ts,
  // outline.ts, waiting.ts, place.ts, the list of chats gone: `.wp-chat-window[data-chat]`), and
  // `#chat:<name>` reaches it where nothing around it has that id already; its messages keep theirs
  // (`message:<id>`, the attention's anchor). It grows with its messages; what is unread shows by
  // the line above the first of them, and through the chat's handle for the plugin's own badge
  if (bare) {
    onSettled(() => {
      const id = `chat:${props.chat}`
      if (!document.getElementById(id)) win!.id = id
    })
    return (
      <section
        ref={el => (win = el)}
        class="wp-chat-window wp-chat-bare"
        data-wp-chrome="bare"
        data-chat={props.chat}
        data-title={chatTitle(props)}
        data-form={props.form ?? undefined}
        data-wp-height={props.height === 'auto' || props.height === 'stretch' ? props.height : props.height ? 'box' : 'auto'}
        style={props.height && !noGlimpse() ? { '--wp-chat-height': props.height } : undefined}
        aria-label={chatTitle(props)}
        onDragEnter={dragEnter}
        onDragOver={dragOver}
        onDragLeave={dragLeave}
        onDrop={drop}
      >
        <div class="wp-chat-home">{home}</div>
        <div class="wp-chat-drop" aria-hidden="true" />
      </section>
    )
  }

  // the page's window (base.css .wp-window): on its own, a framed window; in a form, a band across
  // the form's window, edge to edge. A <details> (.wp-fold), its bar the summary: the browser folds
  // its messages and box to the bar (src/client/page/window.ts keeps the reader's fold), and opens
  // it for Find-in-page and a #fragment into it. It says it can be docked (`data-wp-dockable`, as
  // `draggable` says an element can be dragged): whatever docks windows offers its button on it
  const classes = banded() ? 'wp-window wp-window-band wp-chat-window' : 'wp-window wp-chat-window'
  return (
    <details
      ref={el => (win = el)}
      open
      class={`${classes} wp-fold`}
      data-chat={props.chat}
      data-title={chatTitle(props)}
      data-form={props.form ?? undefined}
      // its `height` (style.css): `auto`, `stretch`, or `box`, the length in --wp-chat-height
      data-wp-height={props.height === 'auto' || props.height === 'stretch' ? props.height : props.height ? 'box' : undefined}
      style={props.height && !noGlimpse() ? { '--wp-chat-height': props.height } : undefined}
      data-wp-dockable
      // a picture dragged over any of it: dropped, it goes with the next message
      onDragEnter={dragEnter}
      onDragOver={dragOver}
      onDragLeave={dragLeave}
      onDrop={drop}
    >
      {/* data-wp-scroll-hint-text: what the bar hints at while the pointer is on the messages'
        background (style.css draws it as generated content, so it is no text of the bar) */}
      <summary class="wp-window-bar" data-wp-scroll-hint-key={scrollKey} data-wp-scroll-hint-text="+ scroll">
        {/* folds the window to its bar and unfolds it, as a click on the bar does: the reader's,
          kept in the page's address (src/client/page/window.ts, which also hides it where nothing folds).
          Only a sign: the bar is the control, the summary of the window's details */}
        <span class="wp-window-button wp-window-fold" data-wp-unfold aria-hidden="true" title="Fold" innerHTML={FOLD_ICON} />
        <span class="wp-window-name">
          {/* in a form, a speech bubble for its title: the form's bar names the question; its
            title is said to a screen reader and on hover, and in the dock */}
          <Show when={banded()} fallback={<span class="wp-window-title">{chatTitle(props)}</span>}>
            <span
              class="wp-chat-icon"
              role="img"
              aria-label={`chat ${chatTitle(props)}`}
              title={chatTitle(props)}
              innerHTML={CHAT_ICON}
            />
          </Show>
        </span>
        {/* how many are unread: the badge (base.css .wp-unread-badge), left of the ↘ */}
        <Show when={fresh()}>{n => <span class="wp-unread-badge">{n()}</span>}</Show>
        {/* the buttons other plugins offer on the window, which the page copies in (the dock's ↘,
          for a window that is `data-wp-dockable`: src/client/page/window-buttons.ts) */}
        <span class="wp-window-buttons" />
      </summary>
      <div class="wp-chat-home">{home}</div>
      {/* over the whole window while a drag with files is over it (style.css) */}
      <div class="wp-chat-drop" aria-hidden="true">
        Drop to add the picture to your message
      </div>
    </details>
  )
}

/** The key the hint names for Alt + wheel: ⌥ on a Mac, Alt elsewhere (the word "scroll" follows it). */
const scrollKey = (() => {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  return /mac|iphone|ipad/i.test(nav.userAgentData?.platform || navigator.platform || '') ? '⌥' : 'Alt'
})()

// while Alt is held the hint lights up (style.css): <html data-wp-alt>, once for the page, let go
// also when the window loses focus (its keyup goes elsewhere)
if (typeof document !== 'undefined' && !document.documentElement.hasAttribute('data-wp-alt-watched')) {
  document.documentElement.setAttribute('data-wp-alt-watched', '')
  const alt = (on: boolean) => document.documentElement.toggleAttribute('data-wp-alt', on)
  document.addEventListener('keydown', e => alt(e.altKey))
  document.addEventListener('keyup', e => alt(e.altKey))
  window.addEventListener('blur', () => alt(false))
}
