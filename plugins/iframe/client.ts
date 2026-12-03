// A sketch's light or dark, when the reader pinned the page's (the header's theme button: <html
// data-theme>). Inside the frame, light-dark() follows the frame's own color-scheme, and its
// prefers-color-scheme is the system's: the page's color-scheme doesn't reach it, and the sandbox
// lets nothing of the page in. So the theme style the server put first in the sketch
// (`<style data-wp-theme>:root{color-scheme:light dark}`, index.ts) is rewritten to the pinned
// scheme, which loads the sketch again. With no pin (the usual case) nothing is touched, and
// without scripts the sketch follows the system.
import type { PluginMount } from '../../src/define.ts'

const THEME = /(<style data-wp-theme>:root\{color-scheme:)(light dark|light|dark)\}/

/** The sketch's document with the scheme it should have: the page's pinned one, else the system's. */
const pinned = (srcdoc: string) => {
  const theme = document.documentElement.dataset.theme
  const scheme = theme === 'light' || theme === 'dark' ? theme : 'light dark'
  return srcdoc.replace(THEME, `$1${scheme}}`)
}

const mount: PluginMount = root => {
  const pin = () => {
    for (const frame of root.querySelectorAll<HTMLIFrameElement>('[data-wp-sketch] > iframe[srcdoc]')) {
      const want = pinned(frame.srcdoc)
      // only a change: setting srcdoc loads it again
      if (want !== frame.srcdoc) frame.srcdoc = want
    }
  }
  pin()
  // the reader's choice, and sketches that arrive or change (a page update writes the server's back)
  new MutationObserver(pin).observe(document.documentElement, { attributeFilter: ['data-theme'] })
  new MutationObserver(pin).observe(root, { childList: true, subtree: true, attributeFilter: ['srcdoc'] })
}

export default mount
