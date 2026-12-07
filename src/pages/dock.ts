// The dock's ↘ (the browser's side: src/client/page/dock.ts), rendered once on every page as a
// window button: the page copies it into the bar of every window that states it can be docked
// (`data-wp-dockable`, a chat's: plugins/chat), with `commandfor` set to that window's id
// (src/client/page/window-buttons.ts). A press sends `--dock` to the window; the dock takes it.
import { html, raw } from '../html.ts'
import { DOCK_ICON } from '../icons.ts'

export const DOCK_BUTTON = html`<template data-wp-window-button for="[data-wp-dockable]"
  ><button
    type="button"
    class="wp-window-button"
    data-wp-dock
    data-wp-frame="dock-button"
    command="--dock"
    commandfor=""
    title="Dock it: keep it at the bottom right while you scroll"
    aria-label="dock"
  >${raw(DOCK_ICON)}</button
></template>`
