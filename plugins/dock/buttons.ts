/**
 * The dock's buttons, offered on every window that can be docked.
 *
 * The dock's buttons (the browser's side: client.ts), rendered once on every page as window buttons,
 * in the dock's element of the `overlay` slot (index.ts): the page copies each into the bar of every
 * window its `for` matches, with `commandfor` set to that window's id
 * (src/client/page/window-buttons.ts). A press sends its command to the window; the dock takes it.
 *   ↘ on every window that states it can be docked (`data-wp-dockable`, a chat's: plugins/chat):
 *     `--dock`, into the dock; again, back
 *   ↖ and ✕ on the docked window (`data-wp-docked`), which is the dock: `--undock-to`, back to its
 *     place on the page and there; `--undock`, back
 */
import { html, raw } from '../../src/html.ts'
import { CLOSE_ICON, DOCK_ICON } from '../../src/icons.ts'

export const DOCK_BUTTON = html`<template data-wp-window-button for="[data-wp-dockable]"
  ><button
    type="button"
    class="wp-window-button"
    data-wp-dock
    data-wp-frame="dock-button"
    command="--dock"
    commandfor=""
    aria-pressed="false"
    title="Dock it: keep it at the bottom right while you scroll"
    aria-label="dock"
  >${raw(DOCK_ICON)}</button
></template>
<template data-wp-window-button for="[data-wp-dockable][data-wp-docked]"
  ><button
    type="button"
    class="wp-window-button wp-dock-goto"
    data-wp-frame="dock-button"
    command="--undock-to"
    commandfor=""
    title="Back to the page, where it is"
    aria-label="go to it on the page"
  >↖</button
  ><button
    type="button"
    class="wp-window-button wp-dock-close"
    data-wp-frame="dock-button"
    command="--undock"
    commandfor=""
    title="Put it back where it is on the page"
    aria-label="put it back"
  >${raw(CLOSE_ICON)}</button
></template>`
