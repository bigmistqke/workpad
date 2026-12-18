/**
 * The dock plugin: a window the reader lifts out of the page and keeps in view while the page scrolls.
 *
 * The dock: a window the reader lifts out of the page to the bottom right, above the page's bar,
 * where it stays while the page scrolls (client.ts). A window says it can be docked
 * (`data-wp-dockable`, as `draggable` says an element can be dragged); the dock offers its ↘ on it,
 * and ↖ and ✕ on the one docked (buttons.ts, rendered once on the page as window buttons, in its
 * element of the `overlay` slot). The core keeps only the names: `data-wp-dockable`,
 * `data-wp-docked`, the commands `--dock` and `--undock`, and `--wp-dock-top`, how far the docked
 * window reaches up the view.
 */
import { definePlugin, type Plugin } from '@bigmistqke/workpad'
import { builtinPublic } from '../../src/package.ts'
import { DOCK_BUTTON } from './buttons.ts'

export default function dock(): Plugin {
  return definePlugin({
    name: 'dock',
    public: builtinPublic('dock'),
    style: 'style.css',
    setup: () => ({
      client: 'client.js',
      slots: () => ({ overlay: DOCK_BUTTON }),
    }),
  })
}
