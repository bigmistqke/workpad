/**
 * Goes to a destination on the page already open: its view set in the address, then its anchor.
 *
 * What following a link to a destination (src/destination.ts) does when the page is the one open: the
 * view params it needs written into the address (`?dock=task:<id>`), told to the plugins that show a
 * view (`wp-view`, on the document: the task plugin opens the window the address docks), and its
 * anchor gone to once drawn, as a link's #fragment is (scroll.ts scrollToAnchor).
 */
import { itemDestination, type Destination } from '../destination.ts'
import type { AttentionItem } from '../define.ts'
import { setView, viewParam } from './url.ts'
import { scrollToAnchor } from './scroll.ts'

/** Go to `d` on this page. */
export function followDestination(d: Destination) {
  const changes = Object.entries(d.view).filter(([name, value]) => viewParam(name) !== value)
  if (changes.length) {
    setView(Object.fromEntries(changes))
    document.dispatchEvent(new CustomEvent('wp-view'))
  }
  const url = new URL(location.href)
  url.hash = d.anchor
  history.replaceState(history.state, '', url)
  // the whole page: a window a view docks is drawn beside the content, not in it
  scrollToAnchor(document.body)
}

/** Go to where an item of the attention list is. */
export const followItem = (item: AttentionItem) => followDestination(itemDestination(item))
