// What the toasts (client/toast.ts, document.ts CORNER_STYLE) sit above: while the docked chat or ☰'s
// panel is open above the bar, each says how far its top edge is from the window's bottom, in a
// custom property on :root (`--wp-dock-top`, `--wp-outline-top`), and the toasts' stylesheet lifts
// their stack over the higher of the two. Closed, the property is gone and the stack is at the bottom.
// A ResizeObserver keeps it right while the panel grows or shrinks (a message comes in, the window
// resizes); the panel's bottom is fixed, so its top moves only when its size does.

/** Publish how far `panel`'s top edge is above the window's bottom, as `property`, while it is shown. */
export function liftToasts(panel: HTMLElement, property: '--wp-dock-top' | '--wp-outline-top') {
  const root = document.documentElement
  const update = () => {
    const shown = panel.isConnected && !panel.hidden && panel.getClientRects().length > 0
    if (!shown) return root.style.removeProperty(property)
    root.style.setProperty(property, `${Math.max(0, Math.ceil(root.clientHeight - panel.getBoundingClientRect().top))}px`)
  }
  new ResizeObserver(update).observe(panel)
  window.addEventListener('resize', update)
  return update
}
