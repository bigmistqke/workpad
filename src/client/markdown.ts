/**
 * Renders messages written in markdown (comments, chat messages) as HTML, through the server.
 *
 * Messages written in markdown (comments, chat messages), as HTML: rendered on the server like a
 * page (code fences highlighted, `#12` linked), without raw HTML or directives (api.markdown). The
 * texts asked for at once go in one request; each text is rendered once, then cached. A
 * stylesheet a message needs (the code block's) is linked once it is first used.
 */
import { url } from './base.ts'

const cache = new Map<string, Promise<string>>()

// renders asked of the server and not back yet: the page shows itself once there are none (rendersDone)
let inFlight = 0
const track = (got: Promise<string>) => {
  inFlight++
  const done = () => void inFlight--
  got.then(done, done)
}

/**
 * Once no render asked of the server is out: those back, and those their drawing asked for in turn
 * (a message drawn, its chat's next one). Checked again a task later, so one asked meanwhile counts.
 */
export async function rendersDone(): Promise<void> {
  for (;;) {
    await new Promise(r => setTimeout(r, 0))
    if (!inFlight) return
    await new Promise<void>(r => {
      const check = () => (inFlight ? setTimeout(check, 10) : r())
      check()
    })
  }
}
// what has resolved, to draw again in the same frame (a chat drawn anew must not flash its raw text)
const done = new Map<string, string>()
const settled = (map: Map<string, string>, key: string, got: Promise<string>) =>
  void got.then(html => map.set(key, html), () => {})
let queue: { text: string; resolve: (html: string) => void; reject: (err: unknown) => void }[] = []

async function flush() {
  const batch = queue
  queue = []
  try {
    const res = await fetch(url('/api/wp/markdown'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts: batch.map(b => b.text) }),
    })
    if (!res.ok) throw new Error(await res.text())
    const { html, styles } = (await res.json()) as { html: string[]; styles: string[] }
    linkStyles(styles)
    batch.forEach((b, i) => b.resolve(html[i] ?? ''))
  } catch (err) {
    for (const b of batch) {
      cache.delete(b.text)
      b.reject(err)
    }
  }
}

export function markdown(text: string): Promise<string> {
  let got = cache.get(text)
  if (!got) {
    got = new Promise((resolve, reject) => {
      if (!queue.length) queueMicrotask(flush)
      queue.push({ text, resolve, reject })
    })
    cache.set(text, got)
    track(got)
    settled(done, text, got)
  }
  return got
}

/** A markdown text as HTML if it has been rendered already, else undefined. */
export const markdownNow = (text: string): string | undefined => done.get(text)

// ---- the agent's chat messages, as small pages ------------------------------------------------------
// Rendered by the server by their id (Api.message): every block, as on the page. Cached by id and
// text, so an edited message renders again. Their islands go to the page module to mount
// (`wp-islands`), the same way the page's own do.

const messages = new Map<string, Promise<string>>()
const messagesDone = new Map<string, string>()
const messageKey = (event: { id: string; data: Record<string, unknown> }) => `${event.id}\0${String(event.data.text ?? '')}`
let pending: { id: string; resolve: (html: string) => void; reject: (err: unknown) => void; key: string }[] = []

function linkStyles(styles: string[]) {
  for (const href of styles) {
    if (
      ![...document.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].some(
        l => new URL(l.href).pathname === new URL(href, location.href).pathname,
      )
    )
      document.head.insertAdjacentHTML('beforeend', `<link rel="stylesheet" href="${href.replace(/"/g, '&quot;')}">`)
  }
}

async function flushMessages() {
  const batch = pending
  pending = []
  try {
    const res = await fetch(url('/api/wp/messages'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: batch.map(b => b.id) }),
    })
    if (!res.ok) throw new Error(await res.text())
    const { html, islands, styles } = (await res.json()) as {
      html: string[]
      islands: Record<string, unknown>
      styles: string[]
    }
    linkStyles(styles)
    document.dispatchEvent(new CustomEvent('wp-islands', { detail: islands }))
    batch.forEach((b, i) => b.resolve(html[i] ?? ''))
  } catch (err) {
    for (const b of batch) {
      messages.delete(b.key)
      b.reject(err)
    }
  }
}

/** An agent's chat message as HTML, rendered by the server as a small page (Api.message). */
export function message(event: { id: string; data: Record<string, unknown> }): Promise<string> {
  const key = messageKey(event)
  let got = messages.get(key)
  if (!got) {
    got = new Promise((resolve, reject) => {
      if (!pending.length) queueMicrotask(flushMessages)
      pending.push({ id: event.id, resolve, reject, key })
    })
    messages.set(key, got)
    track(got)
    settled(messagesDone, key, got)
  }
  return got
}

/** An agent's chat message as HTML if it has been rendered already, else undefined. */
export const messageNow = (event: { id: string; data: Record<string, unknown> }): string | undefined =>
  messagesDone.get(messageKey(event))

// ---- markdown a plugin's client puts in what it draws ----------------------------------------------
// Rendered by the server with every block, as on the page (Api.blocks): a chat in a plugin's own
// thread, say. Cached by text. Their islands go to the page module to mount (`wp-islands`), as a
// message's do, once the HTML is in the page.

const rendered = new Map<string, Promise<string>>()
let asked: { text: string; resolve: (html: string) => void; reject: (err: unknown) => void }[] = []

async function flushBlocks(page: string) {
  const batch = asked
  asked = []
  try {
    const res = await fetch(url('/api/wp/blocks'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ page, texts: batch.map(b => b.text) }),
    })
    if (!res.ok) throw new Error(await res.text())
    const { html, islands, styles } = (await res.json()) as {
      html: string[]
      islands: Record<string, unknown>
      styles: string[]
    }
    linkStyles(styles)
    document.dispatchEvent(new CustomEvent('wp-islands', { detail: islands }))
    batch.forEach((b, i) => b.resolve(html[i] ?? ''))
  } catch (err) {
    for (const b of batch) {
      rendered.delete(b.text)
      b.reject(err)
    }
  }
}

/** Markdown with every block, as on page `page`, as HTML (Api.blocks). */
export function blocks(page: string, text: string): Promise<string> {
  let got = rendered.get(text)
  if (!got) {
    got = new Promise((resolve, reject) => {
      if (!asked.length) queueMicrotask(() => flushBlocks(page))
      asked.push({ text, resolve, reject })
    })
    rendered.set(text, got)
    track(got)
  }
  return got
}
