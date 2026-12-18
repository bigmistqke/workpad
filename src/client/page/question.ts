/**
 * Names the question a form asks in a line, for the outline, cards and the form's chat.
 *
 * The question a form asks, as the page names it in a line (☰, a finished question's card) and as a
 * form's own chat names itself (plugins/chat). A module of its own, holding nothing: a plugin's
 * browser code, bundled on its own, takes it without the page's state.
 */

/** The question a form asks, short: the title in its bar, else its first block's first sentence. */
export function question(form: HTMLFormElement) {
  const own = '.wp-folded, .wp-form-bar, .wp-form-held, .wp-form-settled, .wp-form-status, .wp-form-chat'
  const body = form.querySelector<HTMLElement>(':scope > .wp-fold > .wp-form-body') ?? form
  const first =
    form.querySelector<HTMLElement>(':scope > .wp-fold > .wp-form-bar .wp-window-title') ??
    [...body.children].find(
      (el): el is HTMLElement => el instanceof HTMLElement && !el.matches(own) && !!el.textContent?.trim(),
    )
  const text = (first?.textContent ?? '').replace(/\s+/g, ' ').trim()
  // up to and with the first "?" or "." that ends a sentence
  const sentence = /^.*?[?.](?=\s|$)/.exec(text)?.[0] ?? text
  return sentence.length > 160 ? `${sentence.slice(0, 160)}…` : sentence
}
