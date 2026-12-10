The dock: a window the reader lifts out of the page to the bottom right,
above the page's bar, where it stays while the page scrolls. ↘ in a window's
bar docks it, ↘ again or ✕ puts it back, ↖ puts it back and goes to it. On a wide window (from 1240px, where the page and the dock fit side by
side) the docked window keeps its look and its place above the bar, and
grows up to under the page's header; the page centres itself in the room
left of it (`--wp-pane` on the root, as `--wp-aside` is for the table of
contents), so the window covers nothing. Undocked, the page is back. One
window at a time; which one is in the page's address (`?dock=chat:<name>`, `?dock=task:<id>`). Nothing docks
by itself.

It is built in, and has nothing to write on a page. A plugin's window
offers itself by saying it can be docked, as HTML's `draggable` says an
element can be dragged:

```html
<section class="wp-window" data-wp-dockable>
  <header class="wp-window-bar">
    <span class="wp-window-name"><span class="wp-window-title">Notes</span></span>
    <span class="wp-window-buttons"></span>
  </header>
  …
</section>
```

The dock puts its ↘ in the window's `.wp-window-buttons`, and while the
window is docked marks it `data-wp-docked` and lifts it into the browser's
top layer, as it is: nothing is drawn twice. Other parts of the page dock it
or put it back by sending the window the commands `--dock` and `--undock`
(`command` and `commandfor` on a button). While a window is docked,
`--wp-dock-top` on the root says how far up the view it reaches, so what
sits at the bottom of the view can keep clear of it (none on a wide window,
where it reaches up to the header).
