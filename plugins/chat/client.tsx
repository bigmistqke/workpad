// A chat (rendered by the chat block, on its own or under a form): the reader writes, the agent
// answers (`workpad append --type chat:message --data '{"chat":"<name>","text":"…"}'`). A message
// is a `chat:message` event, never an answer, so talking about a form's choice never makes it. But
// under a form, an agent's message marked `answer` has a button that answers the form with its
// text, for an answer the two settled on in the chat that is none of the form's options. Under an
// open form, Settle beside Ask settles it, by what is in the box if anything; settled, Reopen.
//
// A chat is a window where it is: a title bar with its name, how many of its messages are new, and a
// button that moves it to the page's dock at the bottom right (src/client/page/dock.ts) and opens its
// panel there. Under the bar, its last few messages (LAST) and the box to reply in; more than that,
// a line above them says how many came earlier and opens the panel, which has them all. Docked, a
// line stays in its place, with a way back. Open or docked is the reader's, kept per page and chat in
// this browser. The dock shows the chat's messages and box (`.wp-chat`, moved there whole) in a panel
// above its bubble.
import { createEffect, createMemo, createSignal, flush, For, Loading, onSettled, Show } from 'solid-js'
import { solid, useWorkpad } from '@bigmistqke/workpad/solid'
import type { ChatProps } from './index'
import type { Delivery, WpEvent } from '@bigmistqke/workpad'
import { autosize } from './autosize'
import { clock, dayLabel, dayStarts, fullTime } from './time'
import { follows } from '../../src/runs.ts'

/** A message in a chat: the chat block's own event type. */
const MESSAGE = 'chat:message'

/** How many of its messages a chat's window shows: the last ones; the dock's panel has them all. */
const LAST = 4

interface Message {
  id: string
  from: 'you' | 'agent'
  text: string
  /** shown at once, but the server hasn't confirmed it yet */
  sending?: boolean
  /** the agent's message as it is in the log: it shows as a small page (Api.message) */
  event?: WpEvent
  /** the reader's message: where it went, said under it (see `messages`) */
  delivery?: Delivery
  /** when the server logged it (the event's `ts`); none while it is still being sent */
  at?: Date
  /** the first message of its day: a divider above it names the day */
  newDay?: boolean
  /** written by the same author soon after the one before (src/runs.ts): no header of its own */
  follows?: boolean
  /** before the last LAST: not shown in the window, only in the dock's panel */
  earlier?: boolean
  /** the first the window shows: its header shown there, even when it follows one not shown */
  firstShown?: boolean
}

/**
 * What the reader wrote in a submit of a form: every text in it that is not one of the form's
 * choices (also from a field the form no longer has).
 */
function written(submit: WpEvent, choiceNames: string[]) {
  const choices = new Set(choiceNames)
  return Object.entries(submit.data)
    .filter(([k, v]) => !choices.has(k) && typeof v === 'string' && v.trim())
    .map(([, v]) => String(v).trim())
    .join('\n\n')
}

/**
 * A listener on the element itself. Solid listens for its handlers (onClick) on the island's element,
 * and the messages and the box move out of it, to the dock's panel: what is in them listens on its own.
 */
const on =
  <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void) =>
  (el: HTMLElement) =>
    el.addEventListener(type, fn as EventListener)

/** Where a chat is: open in the page, or in the dock. */
type Place = 'open' | 'docked'

function Chat(props: ChatProps) {
  const wp = useWorkpad()
  // The chat's messages in order. A message can take the place of an earlier one (`replaces` its
  // id), to correct it. Under a form, a message can answer something the reader wrote in a submit
  // of the form (`replyTo` its id): that text shows as theirs, right before the answer.
  const messages = createMemo((): Message[] => {
    const events = wp.events()
    const own = events.filter(e => e.type === MESSAGE && e.data.chat === props.chat)
    const replaced = new Set(
      own
        .map(e => e.data.replaces)
        .filter(Boolean)
        .map(String),
    )
    const out: Message[] = []
    for (const e of own) {
      if (replaced.has(e.id)) continue
      const to =
        props.form && e.data.replyTo ? events.find(x => x.id === e.data.replyTo && x.type === props.form) : undefined
      const asked = to ? written(to, props.choices) : ''
      if (to && asked && !out.some(m => m.id === to.id))
        out.push({ id: to.id, from: 'you', text: asked, at: new Date(to.ts) })
      out.push({
        id: e.id,
        from: e.from === 'cli' ? 'agent' : 'you',
        text: String(e.data.text ?? ''),
        sending: !!e.sending,
        event: e.from === 'cli' ? e : undefined,
        at: e.sending ? undefined : new Date(e.ts),
      })
    }
    // Where the reader's messages went, said quietly under the one it is about: their latest, while
    // the agent hasn't answered after it (an answer says it all), and any no agent received for long
    const delivery = wp.delivery()
    const lastAgent = out.findLastIndex(m => m.from === 'agent')
    const lastOwn = out.findLastIndex(m => m.from === 'you' && !m.sending)
    // where a new day starts, from the message before it: a divider there names the day
    const starts = dayStarts(out.map(m => m.at ?? null))
    const now = Date.now()
    return out.map((m, i) => {
      const d = m.from === 'you' && !m.sending ? delivery.get(m.id) : undefined
      // a run of one author's messages: only its first says who and when; a new day starts a run
      const run = (x: Message) => ({ from: x.from, at: x.at?.getTime() })
      const together = !starts[i] && i > 0 && follows(run(out[i - 1]), run(m), now)
      const withDay = starts[i] ? { ...m, newDay: true } : together ? { ...m, follows: true } : m
      // the window shows the last LAST (the dock's panel all)
      const first = out.length - LAST
      const shown = i < first ? { ...withDay, earlier: true } : i === first ? { ...withDay, firstShown: true } : withDay
      return d && (d.state === 'late' || (i === lastOwn && i > lastAgent)) ? { ...shown, delivery: d } : shown
    })
  })
  let box: HTMLTextAreaElement | undefined
  // what the reader is typing, kept until it is sent: a reload, the page's tab sent elsewhere or the
  // chat drawn again loses nothing; per page and chat, as forms keep theirs (the path tells pages,
  // and on a shared server projects, apart)
  const draftKey = `wp-chat-draft:${location.pathname}|${props.chat}`
  const keep = (text: string) => {
    try {
      if (text.trim()) localStorage.setItem(draftKey, text)
      else localStorage.removeItem(draftKey)
    } catch {
      /* storage unavailable */
    }
  }
  // on the element itself: sending empties the box with an input event that doesn't bubble
  const restore = (el: HTMLTextAreaElement) => {
    el.addEventListener('input', () => keep(el.value))
    try {
      const text = localStorage.getItem(draftKey)
      if (text && !el.value) {
        el.value = text
        queueMicrotask(() => el.dispatchEvent(new Event('input')))
      }
    } catch {
      /* storage unavailable */
    }
  }
  const write = (value: string) => {
    box!.value = value
    // measure again: a value set from code fires no input event
    box!.dispatchEvent(new Event('input'))
  }
  /**
   * Send what is in the box, then `after` with the message's id (none when the box was empty).
   * Optimistic: the message is in the chat at once, grey until the server has it, and the box is
   * empty, so a second press has nothing to send again.
   */
  const post = async (after?: (message: string | undefined) => Promise<unknown>) => {
    const text = box?.value.trim()
    if (!text && !after) return
    if (text) write('')
    try {
      const message = text ? (await wp.append(MESSAGE, { chat: props.chat, text })).id : undefined
      await after?.(message)
    } catch (err) {
      console.error(err)
      // it never got there: back into the box, unless something else was written meanwhile
      if (text && !box!.value.trim()) write(text)
      wp.toast(after ? "Couldn't settle the question" : "Couldn't send the message", {
        kind: 'alert',
        name: 'chat-failed',
        details: text ? "It's back in the box: send it again." : 'Press it again.',
      })
    }
  }
  // Under a form: where it stands, for Settle (while it waits for the reader) or Reopen (settled).
  // The reader's settle is handed to the agent like an answer (status.ts, READER_SETTLE); with
  // text in the box, that message is what settled it
  const state = () => (props.form ? wp.forms().find(f => f.name === props.form)?.state : undefined)
  const settle = () =>
    post(message => wp.append('form:settle', message ? { form: props.form, message } : { form: props.form }))
  const reopen = () => wp.append('form:reopen', { form: props.form }).catch(err => console.error(err))

  // where it is (Place), the reader's: kept per page and chat, as drafts are
  const placeKey = `wp-chat-place:${location.pathname}|${props.chat}`
  const stored = (): Place => {
    try {
      const v = localStorage.getItem(placeKey)
      return v === 'docked' ? v : 'open'
    } catch {
      return 'open'
    }
  }
  const [place, setPlace] = createSignal<Place>(stored())
  let win: HTMLElement | undefined
  /** Move it, and tell the dock (it moves the messages and the box to its panel and back). */
  const moveTo = (to: Place) => {
    try {
      if (to === 'open') localStorage.removeItem(placeKey)
      else localStorage.setItem(placeKey, to)
    } catch {
      /* storage unavailable */
    }
    setPlace(to)
    flush()
    win?.dispatchEvent(new CustomEvent('wp-chat-window', { bubbles: true }))
    // docked: its panel opens at once
    if (to === 'docked') openPanel()
  }
  /** Its panel in the dock, open (dock.ts). */
  const openPanel = () => win?.dispatchEvent(new CustomEvent('wp-chat-open', { bubbles: true }))
  /** Back into the page from the dock: its panel closes too. */
  const bringBack = () => {
    moveTo('open')
    document.getElementById(`wp-chat-panel:${props.chat}`)?.hidePopover()
  }
  // the dock asks for it back (its panel's "↖ page")
  onSettled(() => {
    const back = () => moveTo('open')
    win!.addEventListener('wp-chat-undock', back)
    win!.dispatchEvent(new CustomEvent('wp-chat-window', { bubbles: true }))
    return () => win?.removeEventListener('wp-chat-undock', back)
  })
  // how many of its messages the reader hasn't read: in its title bar, and its bubble's badge
  const fresh = createMemo(() => wp.unread().filter(e => e.type === MESSAGE && e.data.chat === props.chat).length)
  // how many the window doesn't show (the dock's panel does)
  const earlier = createMemo(() => Math.max(0, messages().length - LAST))

  const body = (
    // a div, not a form: forms don't nest, and the box has no name, so it is never part of an answer
    <div class="wp-chat" data-under-form={props.form ? '' : undefined}>
      {/* keyed by id: a new message adds its own element and leaves the others be (the list is
          built anew on every event, so by identity each message would be drawn again, and its
          markdown with it, moving the page under the reader) */}
      <For each={messages()} keyed={m => m.id}>
        {m => (
          // the reader's messages on the right, the agent's on the left
          // the agent's: read once in view (the core marks it, see EventSpec.forReader)
          // #message:<id> goes to it (src/anchors.ts); one still sending has no id in the log yet
          <>
            <Show when={m().newDay && m().at}>
              {at => (
                // a new day: named as short as it can be (Today, Yesterday, Monday, Tue 3 Sep), as of now
                <div class="wp-chat-day" role="separator" data-earlier={m().earlier ? '' : undefined}>
                  <span>{dayLabel(at(), new Date())}</span>
                </div>
              )}
            </Show>
            <div
              id={m().sending ? undefined : `message:${m().id}`}
              class="wp-chat-message"
              data-from={m().from}
              data-sending={m().sending ? '' : undefined}
              // the same author's again, soon after: its header is there for a screen reader, not shown
              data-follows={m().follows ? '' : undefined}
              // before the last LAST: in the window not shown (style.css), in the dock's panel shown
              data-earlier={m().earlier ? '' : undefined}
              data-first-shown={m().firstShown ? '' : undefined}
              data-wp-message={m().from === 'agent' ? m().id : undefined}
            >
              <span class="wp-chat-head">
                <span class="wp-chat-who">{m().from}</span>
                <Show when={m().at}>
                  {at => (
                    <time class="wp-chat-time" datetime={at().toISOString()} title={fullTime(at())}>
                      {clock(at())}
                    </time>
                  )}
                </Show>
              </span>
              <Bubble text={m().text} event={m().event} />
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
      <div class="wp-chat-new">
        <textarea
          ref={[
            el => (box = el),
            autosize({ maxRows: 10 }),
            restore,
            // Enter sends, Shift+Enter starts a new line; not while an input method is composing
            on('keydown', e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault()
                post()
              }
            }),
          ]}
          rows={1}
          placeholder={props.form ? "Ask about this question (doesn't choose anything)" : 'Write a message'}
        />
        <button type="button" ref={on('click', () => post())}>
          {props.form ? 'Ask' : 'Send'}
        </button>
        <Show when={state() === 'open'}>
          <button
            type="button"
            class="wp-chat-settle"
            ref={on('click', settle)}
            title="Settle this question; what is in the box says how"
          >
            Settle
          </button>
        </Show>
        <Show when={state() === 'settled'}>
          <button type="button" class="wp-chat-settle" ref={on('click', reopen)} title="Open this question again">
            Reopen
          </button>
        </Show>
      </div>
    </div>
  ) as HTMLElement

  return (
    <div
      ref={el => (win = el)}
      class="wp-chat-window"
      data-chat={props.chat}
      data-form={props.form ?? undefined}
      data-place={place()}
    >
      <div class="wp-chat-bar">
        <span class="wp-chat-name">
          <span class="wp-chat-title">{props.chat}</span>
          <Show when={fresh()}>{n => <span class="wp-chat-fresh">{n()} new</span>}</Show>
        </span>
        <button
          type="button"
          class="wp-chat-button"
          data-wp-chat-dock
          title="Move it to the dock, bottom right"
          aria-label="dock"
          onClick={() => moveTo('docked')}
        >
          ↘
        </button>
      </div>
      {/* more than the window shows: how many came before, and the panel that has them */}
      <Show when={earlier()}>
        {n => (
          <button type="button" class="wp-chat-earlier" onClick={openPanel}>
            {n()} earlier · open in the dock
          </button>
        )}
      </Show>
      {/* in the dock (docked, or opened from its bubble there): a line in its place */}
      <div class="wp-chat-away">
        {props.chat} is in the dock ↘ ·{' '}
        <button type="button" class="wp-chat-back" onClick={bringBack}>
          bring it back
        </button>
      </div>
      {/* the messages and the box: here, or in the dock's panel (dock.ts moves them) */}
      <div class="wp-chat-home">{body}</div>
    </div>
  )
}

/** A message as markdown, rendered by the server; its plain text until then. */
/** A message: the reader's as markdown; the agent's as a small page, every block and all (Api.message). */
function Bubble(props: { text: string; event?: WpEvent }) {
  const wp = useWorkpad()
  const md = createMemo(() => (props.event ? wp.message(props.event) : wp.markdown(props.text)))
  // the agent edited it (`workpad edit`: the same message, new text): the page marks it new until
  // the reader has seen it, as a changed block on the page. Compared with the text it showed, not
  // `defer`: the effect runs again as what it reads settles after mount, with the same text, and
  // that is no edit (it marked every message new, the reader's own too)
  let el: HTMLElement | undefined
  let shown: string | undefined
  createEffect(
    () => props.text,
    text => {
      if (shown !== undefined && text !== shown) el?.dispatchEvent(new CustomEvent('wp-changed', { bubbles: true }))
      shown = text
    },
  )
  return (
    <Loading fallback={<div class="wp-chat-bubble">{props.text}</div>}>
      <div ref={e => (el = e)} class="wp-chat-bubble" data-md="" innerHTML={md()} />
    </Loading>
  )
}

export default solid(Chat)
