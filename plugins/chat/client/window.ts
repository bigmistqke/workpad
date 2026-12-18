/**
 * The chat's window: how tall it is allowed to be, whether it is docked, what it is called.
 */
import { onSettled } from 'solid-js'
import type { ChatProps } from '../index'
import { question } from '../../../src/client/page/question.ts'
import { getClientApi } from './api'
import { chatTitle } from './types'

export function useWindow(
  props: ChatProps,
  banded: () => boolean,
  win: () => HTMLElement | undefined,
  list: () => HTMLElement,
) {
  // its `height` (ChatProps.height): `auto` grows with its messages, the page scrolling them;
  // `stretch` fills the view, its messages scrolling in it. Neither is a glimpse. In a box that
  // shares its room (base.css) the box decides: its messages scroll in its part (style.css), so
  // it grows only where they don't scroll
  const grows = () => props.height === 'auto' && getComputedStyle(list()).overflowY === 'visible'
  const noGlimpse = () => props.height === 'auto' || props.height === 'stretch'
  // docked (the dock marks the window, plugins/dock): its messages scroll in it
  const docked = () => win()!.hasAttribute('data-wp-docked')
  // In a form its bar has no title, only a speech bubble: the window says what it is called (its
  // `aria-label`, which the dock names it by), the form's own chat by the form's question, another by
  // its title. Again when the page changes, which can change the question
  onSettled(() => {
    const label = () => {
      const el = win()
      if (!banded() || !el) return
      const form = el.closest('form')
      const own = !!form && props.chat === props.form && form.getAttribute('name') === props.form
      const text = (own && question(form!)) || chatTitle(props)
      if (el.getAttribute('aria-label') !== text) el.setAttribute('aria-label', text)
    }
    label()
    return getClientApi().onRendered(label)
  })
  return { grows, noGlimpse, docked }
}
