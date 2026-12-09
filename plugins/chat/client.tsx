// A chat (rendered by the chat block, on its own or under a form): the reader writes, the agent
// answers (`workpad append --type chat:message --data '{"chat":"<name>","text":"…"}'`). A message
// is a `chat:message` event, never an answer, so talking about a form's choice never makes it. But
// under a form, an agent's message marked `answer` has a button that answers the form with its
// text, for an answer the two settled on in the chat that is none of the form's options. Under an
// open form, Settle beside Ask settles it, by what is in the box if anything.
//
// A chat is a window where it is (the page's .wp-window; in a form, a band across the form's window):
// a title bar with its title, how many of its messages are unread (the badge, only while there are
// any), and the buttons other plugins offer on it (`.wp-window-buttons`): the dock's ↘, as the chat
// says it can be docked (`data-wp-dockable`), which lifts the window itself to the bottom right,
// above the page's bar (plugins/dock), where it stays while the page scrolls. Its title is
// its label, else its name: in a form, its own name in it (`pick`, not `logger/pick`; the form's own
// chat, the form's name). The window carries it (`data-title`), so the dock, ☰ and a finished
// question's bars name it the same. In a form its bar shows a speech bubble instead of the title (the
// form's bar names the question), its title on hover and to a screen reader. Under the bar, every one
// of its messages and the box to reply in. Docked (plugins/dock marks it `data-wp-docked`), it is the same
// window, its messages scrolling in it, as when maximized (style.css); the dock leaves a slim bar of its
// own in its place. Its chevron, last in the bar, folds it to its bar and unfolds it
// (src/client/page/window.ts).
import { createEffect, createMemo, createSignal, For, Loading, onSettled, Show } from 'solid-js'
import { solid, useWorkpad } from '@bigmistqke/workpad/solid'
import type { ChatProps } from './index'
import type { ClientApi, Delivery, Mount, WpEvent } from '@bigmistqke/workpad'
import { Portal } from '@solidjs/web'
import { chatsGone, THREAD_BLOCK } from './gone'
import { autosize } from './autosize'
import { clock, dayLabel, dayStarts, fullTime } from './time'
import { follows } from '../../src/runs.ts'
import { CHAT_ICON, MAXIMIZE_ICON, FOLD_ICON } from '../../src/icons.ts'
import { setView, viewParam } from '../../src/client/url.ts'
import { follow } from '../../src/client/follow.ts'
import { scrollToAnchor } from '../../src/client/scroll.ts'
import { question } from '../../src/client/page/question.ts'
import { authorHue, authorName } from './authors'

/** A message in a chat: the chat block's own event type. */
const MESSAGE = 'chat:message'

/** A picture pasted or dropped on a chat, going with the next message (a thumbnail above the box). */
interface Picture {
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

interface Message {
  id: string
  from: 'you' | 'agent'
  /**
   * an agent's: who wrote it, as the chat names it (authors.ts), and the agent's id (the event's
   * `by`), which tells its run and its colour; none when the log doesn't say which agent
   */
  name?: string
  by?: string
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
  /** text the reader wrote in a submit of the form, shown as theirs before the answer to it: no message of the chat's */
  asked?: boolean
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
 * Which chats the reader turned scrolling on for, by name, for as long as this page is open: a page
 * update can draw a chat again, and it keeps to what they chose (the window's `data-wp-chat-maximized` too).
 * Across visits the maximized chat is in the page's address (`?max=chat:<name>`, see src/client/url.ts):
 * a reload or a return to the address maximizes it again. View state, not in the log.
 */
const maximizedChats = new Map<string, boolean>()

const storedMaximized = () => {
  const max = viewParam('max')
  return max?.startsWith('chat:') ? max.slice('chat:'.length) : null
}
const storeMaximized = (name: string | null) => setView({ max: name == null ? null : `chat:${name}` })

/** A chat's title: its label, else its name; in a form, its name in the form (the form's own: the form's). */
const chatTitle = (props: ChatProps) =>
  props.title ?? (props.form ? props.chat.slice(props.chat.lastIndexOf('/') + 1) : props.chat)

function Chat(props: ChatProps) {
  const wp = useWorkpad()
  // a band across the window it is in, its title a speech bubble: in a form, or a task list's (ChatProps.band)
  const banded = () => !!props.form || !!props.band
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
        out.push({ id: to.id, from: 'you', text: asked, at: new Date(to.ts), asked: true })
      const agent = e.from === 'cli'
      out.push({
        id: e.id,
        from: agent ? 'agent' : 'you',
        ...(agent && { name: authorName(e), by: e.by }),
        text: String(e.data.text ?? ''),
        sending: !!e.sending,
        event: agent ? e : undefined,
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
      // a run of one author's messages: only its first says who and when; a new day starts a run,
      // and so does another agent, two agents talking in a chat being two authors
      const run = (x: Message) => ({ from: x.from === 'agent' ? `agent:${x.by ?? ''}` : x.from, at: x.at?.getTime() })
      const together = !starts[i] && i > 0 && follows(run(out[i - 1]), run(m), now)
      const shown = starts[i] ? { ...m, newDay: true } : together ? { ...m, follows: true } : m
      return d && (d.state === 'late' || (i === lastOwn && i > lastAgent)) ? { ...shown, delivery: d } : shown
    })
  })
  // the box to write in
  let box!: HTMLTextAreaElement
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
  const write = (box: HTMLTextAreaElement, value: string) => {
    box.value = value
    // measure again: a value set from code fires no input event
    box.dispatchEvent(new Event('input'))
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
  // Pictures pasted or dropped on a chat: each shows at once as a thumbnail above the box, drawn
  // from the reader's own file, and is kept for the chat (POST /api/chat/upload, uploads.ts). A veil
  // with a spinner covers it until it is there; one refused (not a picture a chat takes, too large)
  // or failed is marked so, the reason its title. The box holds only text: the message sent is its
  // pictures' `![](<address>)`, in the order they came, then the text (`post`).
  // The list itself is the truth the handlers read at once; the signal draws it (keyed by id, so a
  // thumbnail is drawn once and only its state changes). The uploaded ones are kept with the draft:
  // a reload draws them again from the chat's copy
  const picturesKey = `wp-chat-draft-pictures:${location.pathname}|${props.chat}`
  let uploads = 0
  let pictures: Picture[] = (() => {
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
  const [thumbs, setThumbs] = createSignal<Picture[]>(pictures)
  const show = (next: Picture[]) => {
    pictures = next
    setThumbs(next)
    try {
      const kept = next.flatMap(p => (p.address ? [p.address] : []))
      if (kept.length) localStorage.setItem(picturesKey, JSON.stringify(kept))
      else localStorage.removeItem(picturesKey)
    } catch {
      /* storage unavailable */
    }
  }
  /** Change the picture `id`, if it is still there. */
  const change = (id: number, to: Partial<Picture>) => {
    if (pictures.some(p => p.id === id)) show(pictures.map(p => (p.id === id ? { ...p, ...to } : p)))
  }
  /** The reader's own file drawn for a thumbnail is let go with it. */
  const letGo = (gone: Picture[]) => {
    for (const p of gone) if (p.preview?.startsWith('blob:')) URL.revokeObjectURL(p.preview)
  }
  onSettled(() => () => letGo(pictures))
  // the uploads under way, by picture: what a send waits for
  const uploading = new Map<number, Promise<void>>()
  /** Take a picture out (its ×): it doesn't go, and an upload of it still under way is ignored. */
  const remove = (id: number) => {
    letGo(pictures.filter(p => p.id === id))
    uploading.delete(id)
    show(pictures.filter(p => p.id !== id))
    box.focus()
  }
  const attach = (files: File[]) => {
    const added = files.map(
      (file): Picture => ({
        id: ++uploads,
        name: file.name || 'the picture',
        // a file that is no picture has nothing to draw: the thumbnail's own background stands
        preview: file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined,
        state: 'uploading',
      }),
    )
    show([...pictures, ...added])
    files.forEach((file, i) => {
      const { id } = added[i]!
      const job = fetch(wp.url('/api/chat/upload'), {
        method: 'POST',
        headers: { 'content-type': file.type || 'application/octet-stream' },
        body: file,
      })
        .then(async res => {
          const out = (await res.json().catch(() => ({}))) as { url?: string; error?: string }
          if (!res.ok || !out.url) throw new Error(out.error ?? `the server answered ${res.status}`)
          change(id, { state: 'done', address: wp.url(out.url) })
        })
        .catch((err: Error) => change(id, { state: 'failed', error: err.message }))
        .finally(() => uploading.delete(id))
      uploading.set(id, job)
    })
  }
  /** The files a paste or a drop brings, if any. */
  const filesOf = (data: DataTransfer | null) => [...(data?.files ?? [])]
  // A drag that carries files, over any of the chat (its bar, its messages, its box): the overlay
  // says the chat takes it (`data-wp-chat-drop` on the window, style.css), until the drag leaves or
  // drops. Each child entered and left fires its own pair, so the overlay counts them, not
  // flickering as the pointer crosses the messages. Folded to its bar, the chat takes none. A chat
  // inside a message takes its own drag, so the one around it doesn't count it
  let depth = 0
  const carriesFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
  const unfolded = () => !(win instanceof HTMLDetailsElement) || win.open
  const takes = (e: DragEvent) => carriesFiles(e) && unfolded()
  const overlay = (on: boolean) => win!.toggleAttribute('data-wp-chat-drop', on)
  const dragEnter = (e: DragEvent) => {
    if (!takes(e)) return
    e.preventDefault()
    e.stopPropagation()
    depth++
    overlay(true)
  }
  const dragOver = (e: DragEvent) => {
    if (!takes(e)) return
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  }
  const dragLeave = (e: DragEvent) => {
    if (!carriesFiles(e)) return
    e.stopPropagation()
    if (--depth > 0) return
    depth = 0
    overlay(false)
  }
  const drop = (e: DragEvent) => {
    depth = 0
    overlay(false)
    const files = filesOf(e.dataTransfer)
    if (!files.length || !unfolded()) return
    e.preventDefault()
    e.stopPropagation()
    box.focus()
    attach(files)
  }

  /**
   * Send what is in the box, then `after` with the message's id (none when the box was empty).
   * Optimistic: the message is in the chat at once, grey until the server has it, and the box is
   * empty, so a second press has nothing to send again.
   */
  const post = async (box: HTMLTextAreaElement, after?: (message: string | undefined) => Promise<unknown>) => {
    // a picture still uploading goes with it, once it is there; one that failed is left out
    if (uploading.size) await Promise.allSettled([...uploading.values()])
    const typed = box.value.trim()
    // its pictures first, in the order they came, then the text; one dropped meanwhile, still
    // uploading, waits for the next
    const sent = pictures.filter(p => p.state !== 'uploading')
    const text = [...sent.flatMap(p => (p.address ? [`![](${p.address})`] : [])), ...(typed ? [typed] : [])].join('\n')
    if (!text && !after) return
    if (text) {
      write(box, '')
      show(pictures.filter(p => !sent.includes(p)))
      letGo(sent)
      // the reader's own message always shows: the messages go to the newest, where they were scrolled
      // up or not
      const toEnd = () => {
        list.scrollTop = list.scrollHeight
      }
      toEnd()
      requestAnimationFrame(toEnd)
    }
    try {
      const message = text ? (await wp.append(MESSAGE, { chat: props.chat, text })).id : undefined
      await after?.(message)
    } catch (err) {
      console.error(err)
      // it never got there: back into the box, unless something else was written meanwhile, and
      // its pictures back above it, first (drawn from the server now)
      if (text && !box.value.trim()) write(box, typed)
      if (text) show([...sent.flatMap(p => (p.address ? [{ ...p, preview: p.address }] : [])), ...pictures])
      wp.toast(after ? "Couldn't settle the question" : "Couldn't send the message", {
        kind: 'alert',
        name: 'chat-failed',
        details: text ? "It's back in the box: send it again." : 'Press it again.',
      })
    }
  }
  // Under a form: where it stands, for Settle (while it waits for the reader). A settled one opens
  // again by unfolding it and answering (page/waiting.ts), not from its chat.
  // The reader's settle is handed to the agent like an answer (status.ts, READER_SETTLE); with
  // text in the box, that message is what settled it
  const state = () => (props.form ? wp.forms().find(f => f.name === props.form)?.state : undefined)
  const settle = (box: HTMLTextAreaElement) =>
    post(box, message => wp.append('form:settle', message ? { form: props.form, message } : { form: props.form }))

  let win: HTMLElement | undefined
  // the list of its messages, in the window: what scrolls on the page (not the box under it)
  let list!: HTMLElement
  // its `height` (ChatProps.height): `auto` grows with its messages, the page scrolling them;
  // `stretch` fills the view, its messages scrolling in it. Neither has anything to maximize
  const grows = () => props.height === 'auto'
  const noMaximize = () => props.height === 'auto' || props.height === 'stretch'
  // whether the chat is maximized: it fills the view and scrolls (on the page; docked, it always does)
  const [maximized, setMaximized] = createSignal(false)
  const set = (on: boolean) => {
    win!.toggleAttribute('data-wp-chat-maximized', on)
    maximizedChats.set(props.chat, on)
    // kept in the address; a chat going off because another turned on leaves the other's name
    if (on) storeMaximized(props.chat)
    else if (storedMaximized() === props.chat) storeMaximized(null)
    setMaximized(on)
    // while one is on the page itself does not scroll (style.css); only one is on at a time
    document.documentElement.toggleAttribute('data-wp-chat-maximized', on)
    away(on)
  }
  // Maximized, the page around the chat is a second way to put it back, as a modal's backdrop is: over
  // it the button lights as when hovered, a click on it (its own thing still happens) and Esc end the
  // maximized state. Not over the chat itself or the page's frame (header, bar, toasts), nor over a docked chat.
  // Only while maximized.
  const FRAME = '[data-wp-frame], .wp-nav, #wp-bar, .wp-toasts, [data-wp-docked]'
  const outside = (e: Event) => e.target instanceof Element && !win!.contains(e.target) && !e.target.closest(FRAME)
  const awayOver = (e: Event) => {
    if (outside(e)) win!.setAttribute('data-wp-chat-maximize-hover', '')
    else if (e.target instanceof Node && win!.contains(e.target) && !list.contains(e.target))
      win!.removeAttribute('data-wp-chat-maximize-hover')
  }
  // a link to a place on this page (`#heading`, `#form:name`, or the page's own URL with a hash), here in
  // the chat or in the page around it, restores the chat, so the page, not locked any more,
  // can go there (the hashchange does that: src/client/runtime.ts)
  const toHere = (e: Event) => {
    const a = e instanceof MouseEvent && e.button === 0 && !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)
      ? (e.target as Element | null)?.closest?.('a[href]')
      : null
    if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== '_self') || a.hasAttribute('download')) return false
    const to = new URL(a.href, location.href)
    return to.hash.length > 1 && to.origin === location.origin && to.pathname === location.pathname && to.search === location.search
  }
  const awayClick = (e: Event) => {
    if (outside(e)) set(false)
    else if (toHere(e)) {
      set(false)
      // the same hash again is no change, so no hashchange: go there from here
      const a = (e.target as Element).closest('a[href]') as HTMLAnchorElement
      if (a.hash === location.hash) setTimeout(() => scrollToAnchor(document.getElementById('wp-root')!))
    }
  }
  // going somewhere else on the page (the bar's or a toast's unread chat, ☰, a question's link):
  // restored first, so the page can scroll there
  const awayJump = (e: Event) => {
    if (e.target instanceof Node && !win!.contains(e.target)) set(false)
  }
  const awayKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return
    // a dialog or popover open takes its own Esc
    if (e.target instanceof Element && e.target.closest('dialog[open], [role=dialog], :popover-open')) return
    set(false)
  }
  const away = (on: boolean) => {
    const act = on ? 'addEventListener' : 'removeEventListener'
    document[act]('pointerover', awayOver)
    document[act]('click', awayClick, true)
    document[act]('keydown', awayKey as EventListener)
    document[act]('wp-jump', awayJump)
    if (!on) win!.removeAttribute('data-wp-chat-maximize-hover')
  }
  // A chat is in one of three states, never two at once: minimized (folded to its bar, kept by
  // src/client/page/window.ts), as it is, or maximized (here). Maximizing a minimized chat unfolds it
  // first, so its messages show; minimizing a maximized one restores it (the observer in onSettled);
  // restoring goes back to as it is.
  const toggle = () => {
    const on = !win!.hasAttribute('data-wp-chat-maximized')
    // on: the whole chat comes into view first (its top just under the page's header), then the
    // page is locked, and the window grows to the bottom of the view (style.css), its box in it
    if (on) {
      // minimized: unfolded first (window.ts keeps that as the reader's unfold)
      if (win instanceof HTMLDetailsElement && !win.open) win.open = true
      const nav = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--wp-nav-height')) || 0
      scrollTo({ top: Math.max(0, scrollY + win!.getBoundingClientRect().top - nav), behavior: 'instant' })
    }
    set(on)
    if (on) document.dispatchEvent(new CustomEvent('wp-chat-maximize', { detail: win }))
    // off, it is back at the newest message
  }
  // docked (the dock marks the window, plugins/dock): its messages scroll in it
  const docked = () => win!.hasAttribute('data-wp-docked')
  // In a form its bar has no title, only a speech bubble: the window says what it is called (its
  // `aria-label`, which the dock names it by), the form's own chat by the form's question, another by
  // its title. Again when the page changes, which can change the question
  onSettled(() => {
    const label = () => {
      if (!banded() || !win) return
      const form = win.closest('form')
      const own = !!form && props.chat === props.form && form.getAttribute('name') === props.form
      const text = (own && question(form!)) || chatTitle(props)
      if (win.getAttribute('aria-label') !== text) win.setAttribute('aria-label', text)
    }
    label()
    return clientApi.onRendered(label)
  })
  onSettled(() => {
    win!.dispatchEvent(new CustomEvent('wp-chat-window', { bubbles: true }))
    // its messages scroll: it opens at the newest, and keeps to it. On the page they scroll only
    // once the reader has turned it on (style.css), so the wheel scrolls the page over it
    // Grown (`::chat{height=auto}`), they don't scroll on their own: the page does, and none of this
    // moves it. Below means below in the page then: its end under the view's
    // Docked, a grown or stretched chat scrolls in the dock as any does
    const scroller = list
    const marks = () => {
      scroller.toggleAttribute('data-wp-more', scroller.scrollTop > 2)
      // not at its end: the pill to the newest shows (style.css)
      scroller.toggleAttribute(
        'data-wp-below',
        grows() && !docked()
          ? scroller.getBoundingClientRect().bottom - innerHeight > 40
          : scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight > 40,
      )
    }
    const stop = follow(scroller, marks)
    if (grows()) {
      addEventListener('scroll', marks, { passive: true })
      addEventListener('resize', marks)
      marks()
    }
    scroller.scrollTop = scroller.scrollHeight
    // Folded, its messages are not drawn and lose where they were scrolled to: what is shown is kept,
    // and put back when it unfolds (at the end: the end, newest included)
    let kept = { top: scroller.scrollTop, end: true }
    const remember = () => {
      if (scroller.clientHeight > 0)
        kept = { top: scroller.scrollTop, end: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40 }
    }
    scroller.addEventListener('scroll', remember)
    // only on its coming back: `open` is set again on a window already open (a jump opens every
    // details around its target), and its list, just scrolled to the target, stays there
    let shown = scroller.clientHeight > 0
    const unfolds = new MutationObserver(() => {
      // minimized while maximized (its chevron, a press on its bar, a finished question's chat folded
      // back under it: waiting.ts): restored, so no hidden chat keeps the page locked
      if (win!.hasAttribute('data-wp-chat-maximized') && (folded() || foldedUnder())) set(false)
      const was = shown
      shown = scroller.clientHeight > 0
      if (!shown || was) return
      scroller.scrollTop = kept.end ? scroller.scrollHeight : kept.top
    })
    unfolds.observe(win!, { attributes: true, attributeFilter: ['open', 'data-wp-unfolded'] })
    // Docked, and back: at the newest, as a chat opens; docked, restored (the dock is no place to
    // fill the view from)
    let wasDocked = docked()
    const docks = new MutationObserver(() => {
      if (wasDocked === docked()) return
      wasDocked = docked()
      if (wasDocked && win!.hasAttribute('data-wp-chat-maximized')) set(false)
      requestAnimationFrame(() => {
        scroller.scrollTop = scroller.scrollHeight
        marks()
      })
    })
    docks.observe(win!, { attributes: true, attributeFilter: ['data-wp-docked'] })
    if (wasDocked) requestAnimationFrame(() => (scroller.scrollTop = scroller.scrollHeight))
    // folded to its bar by the reader (its details closed: src/client/page/window.ts)
    const folded = () => win instanceof HTMLDetailsElement && !win.open
    // a finished question's chat, not opened under it (page/waiting.ts marks the one opened)
    const foldedUnder = () => !!win!.closest('form[data-wp-folded]') && !win!.hasAttribute('data-wp-unfolded')
    // the hint for Alt + wheel (style.css) shows while the pointer is over the chat window, where there is
    // something to scroll to and the list is not already scrolling by itself
    const hint = (on: boolean) =>
      win!.toggleAttribute(
        'data-wp-scroll-hint',
        on &&
          !noMaximize() &&
          !home.closest('.wp-chat-bubble') &&
          !['data-wp-chat-maximized', 'data-wp-docked'].some(a => win!.hasAttribute(a)) &&
          !folded() &&
          scroller.scrollHeight > scroller.clientHeight + 2,
      )
    // Alt (Option) and the wheel over the chat scroll its messages without maximizing it: the
    // list is overflow-hidden, but its scrollTop can still be set. Plain, the wheel goes to the page.
    // (`remember` and `follow` listen to the list's scroll event, which this fires like any scroll.)
    // One gesture goes to one place: a wheel within GESTURE ms of the last is the same gesture, so a
    // trackpad's momentum after Alt is let go still scrolls the list, and pressing Alt mid-fling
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
      if (!toChat || noMaximize() || home.closest('.wp-chat-bubble')) return
      if (['data-wp-chat-maximized', 'data-wp-docked'].some(a => win!.hasAttribute(a)) || folded()) return
      if (scroller.scrollHeight <= scroller.clientHeight) return
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? scroller.clientHeight : 1
      e.preventDefault()
      scroller.scrollTop += (e.deltaY || e.deltaX) * unit
    }
    win!.addEventListener('wheel', wheel, { passive: false })
    const hintOn = () => hint(true)
    const hintOff = () => hint(false)
    win!.addEventListener('pointerenter', hintOn)
    win!.addEventListener('pointerleave', hintOff)
    // grown or stretched, there is no maximize to put back (one stored from before is forgotten)
    if (noMaximize()) {
      if (storedMaximized() === props.chat) storeMaximized(null)
    } else if (maximizedChats.get(props.chat)) set(true)
    else {
      setMaximized(win!.hasAttribute('data-wp-chat-maximized'))
      // a visit before left it maximized: maximize it again once its messages are drawn, as a press does
      if (!maximizedChats.has(props.chat) && storedMaximized() === props.chat) {
        let tries = 0
        const restore = () => {
          if (!win!.isConnected || maximizedChats.has(props.chat)) return
          if (!list.querySelector('.wp-chat-message') && tries++ < 120) return void requestAnimationFrame(restore)
          toggle()
          list.scrollTop = list.scrollHeight
          // the page is locked now, but the browser may still put back where it was scrolled to (and
          // the page grow as it loads): the chat's place under the header is asserted for a while
          const nav = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--wp-nav-height')) || 0
          let frames = 0
          const hold = () => {
            if (!win!.hasAttribute('data-wp-chat-maximized')) return
            const off = win!.getBoundingClientRect().top - nav()
            if (Math.abs(off) > 1) scrollTo({ top: Math.max(0, scrollY + off), behavior: 'instant' })
            if (frames++ < 40) requestAnimationFrame(hold)
          }
          requestAnimationFrame(hold)
        }
        requestAnimationFrame(restore)
      }
    }
    // the chat that was maximized is not on the page any more: forget it
    const gone = storedMaximized()
    if (gone && !maximizedChats.has(gone))
      setTimeout(() => {
        if (storedMaximized() === gone && !maximizedChats.has(gone) && ![...document.querySelectorAll('.wp-chat-window')].some(w => w.getAttribute('data-chat') === gone)) storeMaximized(null)
      }, 3000)
    // another chat turned on: this one goes off
    const other = (e: Event) => {
      if ((e as CustomEvent).detail !== win && win!.hasAttribute('data-wp-chat-maximized')) {
        set(false)
      }
    }
    document.addEventListener('wp-chat-maximize', other)
    return () => {
      document.removeEventListener('wp-chat-maximize', other)
      if (win?.hasAttribute('data-wp-chat-maximized')) document.documentElement.removeAttribute('data-wp-chat-maximized')
      away(false)
      win?.removeEventListener('pointerenter', hintOn)
      win?.removeEventListener('pointerleave', hintOff)
      removeEventListener('scroll', marks)
      removeEventListener('resize', marks)
      stop()
      unfolds.disconnect()
      docks.disconnect()
      scroller.removeEventListener('scroll', remember)
    }
  })
  // how many of its messages the reader hasn't read: in its title bar, and its bubble's badge. What
  // waits for the reader that is a message of this chat, as the log has it, in its order
  const unreadHere = createMemo(() => {
    const ids = new Set(wp.attention().map(i => i.id))
    return ids.size ? wp.events().filter(e => ids.has(e.id) && e.type === MESSAGE && e.data.chat === props.chat) : []
  })
  const fresh = createMemo(() => unreadHere().length)
  // the first of them: a line above it says where the new messages begin, until they are read
  const firstUnread = createMemo(() => unreadHere()[0]?.id)

  /** The messages and the box, in the window. */
  const view = () => {
    return (
      // a div, not a form: forms don't nest, and the box has no name, so it is never part of an answer
      <div class="wp-chat" data-under-form={props.form ? '' : undefined}>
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
                <Show when={m().id === firstUnread()}>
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
          {/* to the newest message, shown while the list is not at its end (style.css); it moves the
            list in code, which works whether it scrolls for the reader or not; a grown chat's
            moves the page, its end below the view's (docked, its list) */}
          <button
            type="button"
            class="wp-chat-latest"
            title="To the newest message"
            aria-label={fresh() ? `To the newest message, ${fresh()} new` : 'To the newest message'}
            data-unread={fresh() ? '' : undefined}
            onClick={() => {
              const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
              if (!grows() || docked()) return list.scrollTo({ top: list.scrollHeight, behavior })
              // grown: the page goes down to the chat's end, its box just above the page's bar
              const end = list.parentElement!.getBoundingClientRect().bottom
              const bar = document.querySelector<HTMLElement>('#wp-bar')?.getBoundingClientRect()
              const clear = bar && bar.height ? innerHeight - bar.top + 8 : 0
              scrollTo({ top: scrollY + end - innerHeight + clear, behavior })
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
            // Enter sends, Shift+Enter starts a new line; not while an input method is composing
            onKeyDown={(e: KeyboardEvent) => {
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
            placeholder={props.form ? 'Ask about this question' : 'Write a message'}
          />
          <button type="button" onClick={() => post(box)}>
            {props.form ? 'Ask' : 'Send'}
          </button>
          <Show when={state() === 'open'}>
            <button
              type="button"
              class="wp-chat-settle"
              onClick={() => settle(box)}
              title="Settle this question; what is in the box says how"
            >
              Settle
            </button>
          </Show>
        </div>
      </div>
    ) as HTMLElement
  }
  // its messages and box where it is
  const home = view()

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
      style={props.height && !noMaximize() ? { '--wp-chat-height': props.height } : undefined}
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
        {/* maximizes the chat and restores it; a grown or stretched chat has nothing to maximize */}
        <Show when={!noMaximize()}>
          <button
            type="button"
            class="wp-window-button"
            data-wp-chat-maximize
            title={maximized() ? 'Restore the chat' : 'Maximize the chat'}
            aria-label={maximized() ? 'Restore the chat' : 'Maximize the chat'}
            aria-pressed={maximized() ? 'true' : 'false'}
            onClick={toggle}
            innerHTML={MAXIMIZE_ICON}
          />
        </Show>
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

/** A message: the reader's as markdown; the agent's as a small page, every block and all (Api.message). */
function Bubble(props: { text: string; event?: WpEvent }) {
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
    <Loading fallback={<div class="wp-chat-bubble" />}>
      {/* a picture in it opens large on a click (the lightbox plugin, when the page has it) */}
      <div ref={e => (el = e)} class="wp-chat-bubble" data-md="" data-lightbox="" innerHTML={md()} />
    </Loading>
  )
}

/**
 * The chats whose block is gone from the page (gone.ts), after its content: each drawn as a chat,
 * so what waits in it can be read and answered, with a button that removes it from the log, as
 * `workpad chat prune` does. Nothing while there are none. A section of its own, with its heading,
 * in the page's folded place for what is no longer on it (`data-wp-frame="gone"`), where the core
 * names it in the summary; where the page has no such place, where the island is.
 */
function Gone() {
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
    const off = clientApi.onRendered(look)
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
    const ids = new Set(wp.attention().map(i => i.id))
    const unread = wp.events().flatMap(e => (ids.has(e.id) && e.type === MESSAGE && e.data.chat === name ? [e.id] : []))
    if (unread.length) clientApi.markRead(unread)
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

// the page's api as the islands get it: what useWorkpad leaves out (read marks, the page's updates)
let clientApi: ClientApi
const mountChat = solid(Chat)
const mountGone = solid(Gone)

/** The chat's islands: a chat (the thread block), or the list of chats whose block is gone. */
const mount: Mount<ChatProps | { gone: true }> = (el, props, api) => {
  clientApi = api
  return 'gone' in props ? mountGone(el, {}, api) : mountChat(el, props, api)
}
export default mount
