Another page inside this one: a running app (a dev server), a deployed
site, or an HTML file next to the pages. Drag the frame's bottom edge to
make it taller. With `compose=window`, it is in a window: a header with its label
(or, without one, its address), a button that opens it on its own, and one
that fills the browser window with it (the same button, or Esc, puts it
back).

Attributes: `src` (required: an http(s) URL, or a path such as `demo.html`
for `.workpad/pages/demo.html`), `height` (a number of pixels or a CSS
length, default 480), `compose=window`, `wide` (wider than the text column).

```markdown
::iframe[The app as it runs now]{src="http://localhost:5173" height=600 compose=window wide}
```

A file beside the pages is live: when it, or a file it loads from there
(its `.css`, its `.js`), changes, the frame loads it again, in place.

A site that forbids being framed (most large ones do, with
`X-Frame-Options` or `frame-ancestors`) shows as a blank or refused frame;
link to it instead.

## A sketch: HTML in the page

To show how an interface could look, write it in HTML, not ASCII: put the
HTML in a `:::iframe` container, and it shows in a frame, with no file of
its own.

```markdown
:::iframe[Chat dock]{height=320}
<link rel="stylesheet" href="@workpad/theme.css">
<style>
  .dock { position: fixed; inset: auto 16px 16px auto; width: 280px;
          border: 1px solid var(--border); border-radius: var(--radius);
          background: var(--surface); box-shadow: var(--shadow-pop) }
  .dock header { padding: 8px 12px; border-bottom: 1px solid var(--border) }
  .dock p { margin: 0; padding: 12px; color: var(--muted) }
</style>

<div class="dock">
  <header>Chat <button popovertarget="menu">⋯</button></header>
  <p>No messages yet.</p>
</div>
<div id="menu" popover>Mute · Close</div>
:::
```

- **For the page's look, link `@workpad/theme.css`**: the page's
  variables (`--bg`, `--surface`, `--text`, `--muted`, `--border`,
  `--accent`, `--accent-text`, `--code-bg`, the fonts `--sans`, `--serif`,
  `--mono`, `--radius-*`, `--shadow-pop`, the spacing `--space-*`), and the
  page's background, text colour and font on `html` and `body`. Use the
  variables instead of colours of your own; styles after the link win.
  `@workpad/base.css` is the page's whole stylesheet: its buttons, inputs
  and tables too. Without a link, the sketch is a blank document.
- **Light or dark follows the system**, not the page's theme button: the
  frame can't see the page.
- **`@workpad/…` works in any `href` or `src`** and points at where the
  page loads it from (under a shared server's path, or beside a built
  site). `workpad check` names one that isn't there.
- **The HTML is taken as written**, not as markdown: blank lines, `*`,
  `:` and indentation are yours. A fragment gets a doctype; a whole
  document (`<!doctype html>`, `<html>`) is used as it is.
- **It is sandboxed** (`allow-scripts allow-popups allow-forms`, never the
  page's origin): scripts, popovers, forms and `<dialog>` work, but the
  sketch can't reach the page, its cookies or workpad's API. Use the
  browser's own parts (`popover`, `<details>`, `<dialog>`, `:has()`) before
  a script.
- **Editing it** updates the frame (it loads again).
- **A line of only colons** (`:::`) in the HTML ends the container: give
  the container more colons than any such line (`::::iframe` … `::::`). No
  line of the HTML may start with `:::` and a name, which would open a
  block inside it.

A sketch is in a window without saying `compose=window`: its label the
window's title, with a button that fills the browser window with it.
`compose=""` shows it without one.

Attributes: the label (`[Chat dock]`), `height`, `compose`, `wide`; `src`
is for `::iframe` on one line.
