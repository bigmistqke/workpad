/**
 * Draws the unread count badge the same way everywhere a chat is named.
 *
 * How many of a chat's messages are unread is said the same everywhere a chat is named: the badge
 * (base.css .wp-unread-badge), an accent pill with the number, only while there are any: on the
 * docked chat's bar (plugins/dock), a chat window's bar and a finished question's bar for it (waiting.ts,
 * right-aligned, left of its ↘).
 */
import { setHidden, setText } from '../dom'

/** Set a chat's unread badge: its number, shown only while there are any. */
export function badge(el: HTMLElement, unread: number) {
  setText(el, unread ? String(unread) : '')
  setHidden(el, !unread)
}
