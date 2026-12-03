// A window (src/pages/window.ts: the iframe block, `:::window`, any block that draws one) filling the
// browser window, and back: its header's button, or Esc. Which one is kept across the page's
// updates, which can write the block anew: by its place among the page's windows.
//
// A parked form's window (plugins/form, marked data-wp-parked by the core) is folded to its bar; a
// click on the bar, or its chevron, unfolds it (data-wp-unfolded), and folds it again. Which are
// unfolded is kept across the page's updates, by the form's name.
import type { Api } from '../../define.ts'

// those that can fill it: the windows with the button (a chat's or a form's has none)
const windows = () =>
  [...document.querySelectorAll<HTMLElement>('#wp-main [data-wp-maximize]')].map(b => b.closest<HTMLElement>('.wp-window')!)
let maximized: number | null = null

function apply() {
  const all = windows()
  if (maximized != null && !all[maximized]) maximized = null
  all.forEach((win, i) => {
    const on = i === maximized
    win.toggleAttribute('data-wp-maximized', on)
    const button = win.querySelector<HTMLButtonElement>(':scope > .wp-window-bar [data-wp-maximize]')
    if (button) {
      button.title = on ? 'Back into the page (Esc)' : 'Fill the window'
      button.setAttribute('aria-label', button.title)
      button.setAttribute('aria-pressed', String(on))
    }
  })
  document.documentElement.toggleAttribute('data-wp-window-maximized', maximized != null)
}

// the parked forms the reader unfolded, by name
const unfolded = new Set<string>()

function applyFolds() {
  for (const form of document.querySelectorAll<HTMLFormElement>('#wp-main form[data-parked]')) {
    const open = unfolded.has(form.getAttribute('name') ?? '')
    form.toggleAttribute('data-wp-unfolded', open)
    const chevron = form.querySelector<HTMLButtonElement>(':scope > .wp-window-bar [data-wp-unfold]')
    if (chevron) {
      chevron.setAttribute('aria-expanded', String(open))
      chevron.title = open ? 'Fold' : 'Unfold'
      chevron.setAttribute('aria-label', chevron.title)
    }
  }
}

export function trackWindows(api: Api) {
  // a parked form's bar (not a link in its title) folds and unfolds it
  document.addEventListener('click', e => {
    const target = e.target as Element
    const bar = target.closest?.('form[data-wp-parked] > .wp-window-bar')
    if (!bar || (target.closest('a') && !target.closest('[data-wp-unfold]'))) return
    const name = bar.parentElement!.getAttribute('name') ?? ''
    if (!unfolded.delete(name)) unfolded.add(name)
    applyFolds()
  })
  document.addEventListener('click', e => {
    const win = (e.target as Element).closest?.('[data-wp-maximize]')?.closest<HTMLElement>('.wp-window')
    if (!win) return
    const i = windows().indexOf(win)
    maximized = maximized === i ? null : i
    apply()
  })
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && maximized != null) {
      maximized = null
      apply()
    }
  })
  api.onRendered(apply)
  api.onRendered(applyFolds)
  api.forms.on(applyFolds)
  applyFolds()
}
