/**
 * A drag that carries files over the chat: its overlay, and the drop.
 */
import { filesOf } from './composer'

export function useDrop(win: () => HTMLElement | undefined, focus: () => void, attach: (files: File[]) => void) {
  // A drag that carries files, over any of the chat (its bar, its messages, its box): the overlay
  // says the chat takes it (`data-wp-chat-drop` on the window, style.css), until the drag leaves or
  // drops. Each child entered and left fires its own pair, so the overlay counts them, not
  // flickering as the pointer crosses the messages. Folded to its bar, the chat takes none. A chat
  // inside a message takes its own drag, so the one around it doesn't count it
  let depth = 0
  const carriesFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
  const unfolded = () => !(win() instanceof HTMLDetailsElement) || (win() as HTMLDetailsElement).open
  const takes = (e: DragEvent) => carriesFiles(e) && unfolded()
  const overlay = (on: boolean) => win()!.toggleAttribute('data-wp-chat-drop', on)
  const dragEnter = (e: DragEvent) => {
    if (!takes(e)) return
    e.preventDefault()
    e.stopPropagation()
    depth++
    overlay(true)
  }
  const dragOver = (e: DragEvent) => {
    if (!takes(e)) return
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  }
  const dragLeave = (e: DragEvent) => {
    if (!carriesFiles(e)) return
    e.stopPropagation()
    if (--depth > 0) return
    depth = 0
    overlay(false)
  }
  const drop = (e: DragEvent) => {
    depth = 0
    overlay(false)
    const files = filesOf(e.dataTransfer)
    if (!files.length || !unfolded()) return
    e.preventDefault()
    e.stopPropagation()
    focus()
    attach(files)
  }
  return { dragEnter, dragOver, dragLeave, drop }
}
