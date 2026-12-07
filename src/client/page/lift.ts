// What the toasts (client/toast.ts, document.ts CORNER_STYLE) sit above: while the docked window or
// ☰'s panel is open above the bar, each says how far its top edge is from the window's bottom, in a
// custom property on :root (`--wp-dock-top`, `--wp-outline-top`), and the toasts' stylesheet lifts
// their stack over the higher of the two. Closed, the property is gone and the stack is at the bottom.
// A ResizeObserver keeps it right while the panel grows or shrinks (a message comes in, the window
// resizes); the panel's bottom is fixed, so its top moves only when its size does. The bar publishes
// its top the same way (`--wp-bar-top`), for a maximized chat to end above it.

/**
 * Publish how far a panel's top edge is above the window's bottom, as `property`, while it is shown.
 * What it returns says it again; given an element, that is the panel from now on (the dock's is
 * whichever window is docked), or none.
 */
export function liftToasts(
  panel: HTMLElement | null,
  property: '--wp-dock-top' | '--wp-outline-top' | '--wp-bar-top',
) {
  const root = document.documentElement
  const update = () => {
    if (!panel?.isConnected || panel.hidden || !panel.getClientRects().length)
      return root.style.removeProperty(property)
    root.style.setProperty(
      property,
      `${Math.max(0, Math.ceil(root.clientHeight - panel.getBoundingClientRect().top))}px`,
    )
  }
  const sizes = new ResizeObserver(update)
  if (panel) sizes.observe(panel)
  window.addEventListener('resize', update)
  return (next?: HTMLElement | null) => {
    if (next !== undefined && next !== panel) {
      if (panel) sizes.unobserve(panel)
      panel = next
      if (panel) sizes.observe(panel)
    }
    update()
  }
}
