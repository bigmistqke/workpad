/**
 * Copies the window buttons plugins offer into the windows they apply to.
 *
 * A window's buttons from elsewhere: a plugin that offers an action on other plugins' windows (the
 * dock's ↘, plugins/dock/buttons.ts) renders its button once on the page, as a template:
 *
 *   <template data-wp-window-button for="[data-wp-dockable]">
 *     <button type="button" class="wp-window-button" command="--dock" commandfor>…</button>
 *   </template>
 *
 * and the page copies its content into the button area of the bar (`.wp-window-buttons`) of every
 * window that matches `for`, a CSS selector on the window itself. In each copy, every `commandfor`
 * is set to the window's id (one is given to a window without), so a press on the button sends its
 * command to that window (HTML's invoker commands: a `command` event on the window, its `source`
 * the button). A window that stops matching loses its copy at the next pass, and one that starts gets it.
 *
 * Copied in the browser: the windows that take buttons today are islands the browser draws (a chat),
 * which the server never sees. As each window appears (a mutation anywhere on the page) and after
 * every patch of the page. What the buttons do is the plugin's; this knows only templates and bars.
 */
import type { Api } from '../../define.ts'

const TEMPLATES = 'template[data-wp-window-button][for]'

/**
 * A window's button area: in its own bar, the window's or its fold's (a form's bar is in a details);
 * a chat with no bar (a comment's thread, plugins/chat) has it in its input row.
 */
const areaOf = (win: Element) =>
  win.querySelector<HTMLElement>(
    ':scope > .wp-window-bar > .wp-window-buttons, :scope > details.wp-fold > .wp-window-bar > .wp-window-buttons',
  ) ??
  win.querySelector<HTMLElement>(
    ':scope.wp-chat-bare > .wp-chat-home > .wp-chat > .wp-chat-input > .wp-chat-input-buttons > .wp-window-buttons',
  )

// which template each copied element came from: what is in an area already, and what to take out
// once its window or its template stops being one
const copyOf = new WeakMap<Element, HTMLTemplateElement>()
let windowIds = 0

/**
 * A window's id, for a button's `commandfor` to name it: its own, or one given now. Also for a
 * button the page draws elsewhere that acts on the window (☰'s ↘, a finished question's: outline.ts,
 * waiting.ts).
 */
export function windowId(win: Element) {
  if (!win.id) win.id = `wp-window-${++windowIds}`
  return win.id
}

/**
 * Send a window a command, as a button with `command` and `commandfor` does when pressed: for an
 * action that is part of another one, with no button of its own (a finished question's chat opened
 * in place leaves the dock first: waiting.ts).
 */
export function sendCommand(win: Element, command: `--${string}`) {
  win.dispatchEvent(new CommandEvent('command', { command }))
}

/** The windows `for` matches, or none when it is no selector. */
function matching(selector: string): Element[] {
  try {
    return [...document.querySelectorAll(selector)]
  } catch {
    return []
  }
}

/** Copy every template into the bars it matches, and take out the copies that no longer belong. */
export function applyWindowButtons() {
  const templates = [...document.querySelectorAll<HTMLTemplateElement>(TEMPLATES)]
  // each area's templates, in the page's order, with the window that takes them
  const wanted = new Map<HTMLElement, Map<HTMLTemplateElement, Element>>()
  for (const template of templates)
    for (const win of matching(template.getAttribute('for')!)) {
      const area = areaOf(win)
      if (!area) continue
      if (!wanted.has(area)) wanted.set(area, new Map())
      wanted.get(area)!.set(template, win)
    }
  for (const area of document.querySelectorAll<HTMLElement>('.wp-window-buttons')) {
    const want = wanted.get(area)
    const has = new Set<HTMLTemplateElement>()
    for (const el of [...area.children]) {
      const template = copyOf.get(el)
      if (!template) continue
      if (want?.has(template)) has.add(template)
      else el.remove()
    }
    if (!want) continue
    for (const [template, win] of want) {
      if (has.has(template)) continue
      const id = windowId(win)
      const copy = template.content.cloneNode(true) as DocumentFragment
      for (const el of copy.querySelectorAll('[commandfor]')) el.setAttribute('commandfor', id)
      // its elements only: the whitespace around them is the template's layout, not the bar's
      const els = [...copy.children]
      for (const el of els) {
        copyOf.set(el, template)
        // the browser's, kept through a page update (page/main.ts)
        el.setAttribute('data-wp-drawn', '')
      }
      area.append(...els)
    }
  }
}

export function trackWindowButtons(api: Api) {
  // A `--dock` is marked on the window it is sent to (`data-wp-dock-asked`), for the dock plugin to
  // take when it mounts: its browser module loads after the page, and a ↘ pressed before then would
  // be lost. The dock, once mounted, takes the mark off as it takes the command (plugins/dock). The
  // core cannot name the window as the dock does (its key), so it only marks it. Capture: a command
  // does not bubble.
  document.addEventListener(
    'command',
    e => {
      if ((e as CommandEvent).command === '--dock') (e.target as Element | null)?.setAttribute?.('data-wp-dock-asked', '')
    },
    { capture: true },
  )
  // one pass for what a batch of changes brought (a window drawn), not one for each node
  let queued = false
  const queue = () => {
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      applyWindowButtons()
    })
  }
  // and as a window says it can be docked, or is (`data-wp-dockable`, `data-wp-docked`: the dock's
  // buttons are for those, plugins/dock)
  new MutationObserver(queue).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-wp-dockable', 'data-wp-docked'],
  })
  api.onRendered(applyWindowButtons)
  applyWindowButtons()
}
