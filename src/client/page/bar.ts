// The page's bar, at the bottom right of the window: one floating pill holding what waits for the
// reader, side by side (open questions, unread, not received, new: cycle.ts, each shown only while
// it counts something), then a rule and ☰, which opens the page's table of contents above it (outline.ts).
// A chat the reader docked (plugins/dock) stands above it too. What is in it is the callers'; this
// makes the bar once, the first time it is asked for, in the page's root, after its content.
import { STRUCTURE_ICON } from '../../icons.ts'
import { liftToasts } from './lift'

export interface Bar {
  /** the bar itself (#wp-bar) */
  el: HTMLElement
  /** where the count pills go, side by side, in their `order` */
  pills: HTMLElement
  /** ☰: it opens the page's table of contents (outline.ts gives it its popover) */
  menu: HTMLButtonElement
  /** the rule between the pills and ☰, shown while a pill is */
  sync(): void
}

let bar: Bar | null = null

export function bottomBar(): Bar {
  if (bar?.el.isConnected) return bar
  const el = document.createElement('nav')
  el.id = 'wp-bar'
  el.dataset.wpFrame = 'bar'
  el.setAttribute('aria-label', 'what waits on this page')
  const pills = document.createElement('div')
  pills.className = 'wp-bar-pills'
  const rule = document.createElement('span')
  rule.className = 'wp-bar-rule'
  rule.setAttribute('aria-hidden', 'true')
  const menu = document.createElement('button')
  menu.type = 'button'
  menu.className = 'wp-bar-menu'
  menu.title = "The page's sections, questions and chats"
  menu.setAttribute('aria-label', "the page's contents")
  menu.innerHTML = STRUCTURE_ICON
  el.append(pills, rule, menu)
  // in the page's root, after its content: #wp-main alone is drawn anew on an update
  ;(document.getElementById('wp-root') ?? document.body).append(el)
  // the rule only between something and ☰: set here, not by a :has() rule (WebKit flips no display by it)
  const sync = () => {
    const any = [...pills.children].some(p => !(p as HTMLElement).hidden)
    rule.hidden = !any
    pills.hidden = !any
  }
  sync()
  // its top, for a maximized chat to end above it (plugins/chat/public/style.css)
  liftToasts(el, '--wp-bar-top')()
  bar = { el, pills, menu, sync }
  return bar
}
