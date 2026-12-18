/**
 * Toasts: short labels that say what is going on and take the reader there.
 *
 * Toasts (api.toast): short labels, stacked one above the other at the bottom left of the window
 * (fixed, the newest at the bottom, beside a docked window or ☰'s panel when they fit there and
 * hidden while it is open when they don't, above the terminal drawer)
 * that say what is going on and take the reader there: a speech bubble
 * and "2" (the messages unread), "new 3", "Sent, but no agent is listening". One goes after a few seconds, or on a click; one
 * with `ms: 0` stays until closed, and changes its text, or hides and shows again, through what
 * toast() returns. A click runs `onClick` (and closes a toast that goes by itself); `onDismiss`
 * adds a ✕ that runs it and closes the toast. A toast stays short: what more there is to say goes in
 * `details`, which a ▸ unfolds under it; unfolded, it doesn't go by itself until folded again. What
 * a click unfolds that has buttons of its own (a list of rows) is its `panel`, drawn above it in the
 * stack, as a toast is a button and can't hold buttons. Their look is the core's (server.ts), in the page's
 * theme colours.
 */
import type { Toast, ToastBar, ToastOptions, ToastPart, ToastSub } from '../define.ts'
import { CLOSE_ICON } from '../icons.ts'
import { partsEl } from './parts.ts'

let box: HTMLElement | null = null
function place() {
  if (box?.isConnected) return box
  box = document.createElement('div')
  box.className = 'wp-toasts'
  box.dataset.wpFrame = 'toasts'
  box.setAttribute('role', 'status')
  box.setAttribute('aria-live', 'polite')
  // in the page's root, not in the corner slot: its own stacking, under the page's panels (document.ts)
  ;(document.getElementById('wp-root') ?? document.body).append(box)
  // beside a docked window, at the bottom, when they fit there; else hidden until it closes. The
  // dock sets --wp-dock-top on the root as it opens, closes or resizes: that, the stack's own size
  // and the window's say when to look again
  new ResizeObserver(fit).observe(box)
  new MutationObserver(fit).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
  window.addEventListener('resize', fit)
  // a toast over the field the reader types in steps back (fade): as the focus moves, the page
  // scrolls, the view or the field (a box that grows as they type) changes size, or a toast comes
  const field = new ResizeObserver(fade)
  let watched: Element | null = null
  const follow = () => {
    const now = typing()
    if (now !== watched) {
      if (watched) field.unobserve(watched)
      if (now) field.observe(now)
      watched = now
    }
    fade()
  }
  document.addEventListener('focusin', follow)
  document.addEventListener('focusout', () => setTimeout(follow))
  window.addEventListener('scroll', fade, { passive: true, capture: true })
  window.addEventListener('resize', fade)
  new MutationObserver(fade).observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] })
  return box
}

/** The field the reader types in, if the focus is in one. */
function typing(): Element | null {
  const el = document.activeElement
  if (!el) return null
  if (el instanceof HTMLTextAreaElement) return el
  if (el instanceof HTMLInputElement && !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image'].includes(el.type)) return el
  return (el as HTMLElement).isContentEditable ? el : null
}

/** Each toast that lies over the field the reader types in fades to a quarter (data-wp-faded, document.ts). */
function fade() {
  if (!box) return
  const f = typing()?.getBoundingClientRect()
  for (const toast of box.children) {
    const t = toast.getBoundingClientRect()
    const over = !!f && t.width > 0 && t.left < f.right && t.right > f.left && t.top < f.bottom && t.bottom > f.top
    toast.toggleAttribute('data-wp-faded', over)
  }
}

/** Hide the stack while it would overlap the docked window or ☰'s panel, show it while it fits beside them. */
function fit() {
  if (!box) return
  let clash = false
  if (box.childElementCount) {
    const s = box.getBoundingClientRect()
    for (const open of document.querySelectorAll<HTMLElement>('[data-wp-docked]:popover-open, #wp-outline:popover-open')) {
      const d = open.getBoundingClientRect()
      if (s.right + 10 > d.left && s.top < d.bottom && s.bottom > d.top) clash = true
    }
  }
  box.toggleAttribute('data-wp-under-dock', clash)
}

/** How long a timed toast stays once the cursor has left it. */
const AFTER_HOVER = 1000

export function createToast() {
  return function toast(
    text: string,
    {
      kind = 'info',
      ms = 7000,
      onClick,
      onDismiss,
      name,
      order = 0,
      details,
      icon,
      meta,
      sub,
      bar,
      title,
      label: called,
      panel,
    }: ToastOptions = {},
  ): Toast {
    const el = document.createElement('button')
    let timer: ReturnType<typeof setTimeout> | undefined
    const close = () => {
      clearTimeout(timer)
      el.remove()
      panel?.remove()
    }
    // its panel directly above it in the stack, where it is among the toasts as it is
    const placePanel = () => {
      if (!panel) return
      panel.style.order = String(order)
      el.before(panel)
    }
    // a timed toast goes after `ms`, but not while the cursor is on it or its details are open; a
    // second after the cursor leaves it, it goes
    let hovered = false
    const arm = (after = ms) => {
      clearTimeout(timer)
      if (ms && !hovered && !el.hasAttribute('data-open')) timer = setTimeout(close, after)
    }
    el.addEventListener('pointerenter', () => {
      hovered = true
      clearTimeout(timer)
    })
    el.addEventListener('pointerleave', () => {
      hovered = false
      arm(AFTER_HOVER)
    })
    el.type = 'button'
    el.className = 'wp-toast'
    el.dataset.kind = kind
    if (name) el.dataset.toast = name
    if (title) el.title = title
    if (called) el.ariaLabel = called
    el.style.order = String(order)
    // the label: its icon (if any) before the text, then a
    // space, so that the label still reads "→ unread (2)"
    const label = document.createElement('span')
    label.className = 'wp-toast-text'
    const words = document.createTextNode(text)
    label.append(words)
    el.append(label)
    let iconEl: HTMLElement | null = null
    const setIcon = (to: string | null | undefined) => {
      if (!to) {
        iconEl?.remove()
        words.data = words.data.replace(/^ /, '')
        return
      }
      iconEl ??= Object.assign(document.createElement('span'), { className: 'wp-toast-icon' })
      // a symbol as text, or an icon's SVG (src/icons.ts)
      if (to.startsWith('<svg')) iconEl.innerHTML = to
      else iconEl.textContent = to
      if (iconEl.parentNode !== label) label.prepend(iconEl)
      if (!words.data.startsWith(' ')) words.data = ` ${words.data}`
    }
    setIcon(icon)
    // a quiet toast's time at the right, and its bar under the line (a task list)
    let metaEl: HTMLElement | null = null
    let barEl: HTMLElement | null = null
    const setMeta = (to: string | ToastPart[] | null | undefined) => {
      if (!to || (Array.isArray(to) && !to.length)) return void metaEl?.remove()
      metaEl ??= Object.assign(document.createElement('span'), { className: 'wp-toast-meta' })
      // kept as it is when it says the same, so a redraw every few seconds changes nothing
      const key = typeof to === 'string' ? to : JSON.stringify(to)
      if (metaEl.dataset.key !== key) {
        metaEl.dataset.key = key
        if (typeof to === 'string') metaEl.textContent = to
        else metaEl.replaceChildren(partsEl(to))
      }
      if (!metaEl.isConnected) label.after(metaEl)
    }
    const setBar = (to: ToastBar | null | undefined) => {
      if (!to) return void barEl?.remove()
      if (!barEl) {
        barEl = Object.assign(document.createElement('span'), { className: 'wp-toast-bar' })
        barEl.append(document.createElement('span'))
      }
      barEl.dataset.tone = to.tone ?? 'accent'
      barEl.toggleAttribute('data-indeterminate', to.value == null)
      barEl.style.setProperty('--wp-toast-bar', to.value == null ? '' : `${Math.max(0, Math.min(1, to.value)) * 100}%`)
      if (!barEl.isConnected) el.append(barEl)
    }
    // a second line under it (a task list's count and step): the toast a card of two lines
    let subEl: HTMLElement | null = null
    let wordsEl: HTMLElement | null = null
    let leadEl: HTMLElement | null = null
    const setSub = (to: ToastSub | null | undefined) => {
      if (!to) {
        subEl?.remove()
        delete el.dataset.sub
        delete el.dataset.tone
        return
      }
      subEl ??= Object.assign(document.createElement('span'), { className: 'wp-toast-sub' })
      // the words under the text, the lead (a count) under the time, at the right; kept across
      // updates, only their text changing, so what holds them (a reader, a test) holds them still
      wordsEl ??= Object.assign(document.createElement('span'), { className: 'wp-toast-words' })
      if (wordsEl.textContent !== (to.text ?? '')) wordsEl.textContent = to.text ?? ''
      if (!wordsEl.isConnected) subEl.prepend(wordsEl)
      if (to.lead) {
        leadEl ??= Object.assign(document.createElement('span'), { className: 'wp-toast-lead' })
        if (leadEl.textContent !== to.lead) leadEl.textContent = to.lead
        if (!leadEl.isConnected) subEl.append(leadEl)
      } else leadEl?.remove()
      el.dataset.sub = ''
      el.dataset.tone = to.tone ?? 'accent'
      if (!subEl.isConnected) (metaEl ?? label).after(subEl)
    }
    setMeta(meta)
    setSub(sub)
    setBar(bar)
    let more: HTMLElement | null = null
    let detail: HTMLElement | null = null
    if (details) {
      more = document.createElement('span')
      more.className = 'wp-toast-more'
      detail = document.createElement('span')
      detail.className = 'wp-toast-details'
      detail.textContent = details
      // read out with the toast, folded or not
      el.setAttribute('aria-description', details)
      el.append(more, detail)
      fold(false)
    }
    function fold(open: boolean) {
      el.toggleAttribute('data-open', open)
      detail!.hidden = !open
      more!.textContent = open ? '▾' : '▸'
      more!.title = open ? 'Less' : 'More'
      // being read: it stays; folded again, it goes as it would have
      arm()
    }
    if (onDismiss) {
      const x = document.createElement('span')
      x.className = 'wp-toast-dismiss'
      x.innerHTML = CLOSE_ICON
      x.title = x.ariaLabel = 'Dismiss'
      el.append(x)
    }
    el.addEventListener('click', e => {
      const target = e.target as HTMLElement
      if (onDismiss && target.closest('.wp-toast-dismiss')) {
        close()
        onDismiss()
        return
      }
      // the ▸, or the details themselves: fold or unfold, nothing else
      if (details && target.closest('.wp-toast-more, .wp-toast-details')) return fold(!el.hasAttribute('data-open'))
      if (ms) close()
      onClick?.(e)
    })
    // a toast with details stays until it has been unfolded and folded again
    if (!details) arm()
    place().append(el)
    placePanel()
    return {
      close,
      update: (next, more) => {
        // (a closed toast is out of the document, its icon still in its label)
        words.data = iconEl?.parentNode === label ? ` ${next}` : next
        if (more?.kind) el.dataset.kind = more.kind
        if (more && 'icon' in more) setIcon(more.icon)
        if (more && 'meta' in more) setMeta(more.meta)
        if (more && 'sub' in more) setSub(more.sub)
        if (more && 'bar' in more) setBar(more.bar)
        if (more?.title !== undefined) el.title = more.title ?? ''
        if (more?.label !== undefined)
          if (more.label) el.setAttribute('aria-label', more.label)
          else el.removeAttribute('aria-label')
      },
      hide: () => {
        el.hidden = true
        // out of the stack, its own fold (hidden) kept for when it shows again
        panel?.remove()
      },
      show: () => {
        if (!el.isConnected) place().append(el)
        el.hidden = false
        placePanel()
      },
    }
  }
}
