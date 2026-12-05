## Shifts

A recorder of the scroll moves the reader did not make, for finding what
makes a page jump in real use. Not built in: a project turns it on by listing
it in its config, and off by taking it out.

```ts
import shifts from '@bigmistqke/workpad/shifts'

export default defineConfig({ plugins: [shifts()] })
```

On every page it watches where the page is scrolled, how far each box in it
(a chat's message list, a code block) is scrolled, and where the reader's place
is: the element at the middle of the view. Whenever something moves and the
reader did not do it (no wheel, touch, key, press or scrollbar drag within
500 ms before), it records one line: what moved (`tag.class#id`, its block and
chat), from where to where, how far, what changed on the page within 300 ms
before (a page update with the blocks that moved, were added or removed; a
message drawn; something resized), whether a chat was in focus, and the size
of the window. The browser's own layout-shift reports are recorded the same
way. A list that was at its newest and still is, following a new message, is
not a move.

```sh
workpad shifts            # the latest 20 records, oldest first
workpad shifts --n 50
workpad shifts --clear    # empty the record
```

The records are in `shifts.ndjson` in the plugin's folder under `.workpad/`.
They never go in the project's event log: that holds what happened to the
documents and what people did with it, never how a view showed it.

### Churn

The same recorder notes what a page update rewrote for nothing. After each
page update (the page's `wp-patched` event) and for 300 ms after it, it
watches every change under the page and sums up the redundant ones: a text or
an element taken out and an equal one put in its place, an attribute written
with the value it already had or switched and back, `hidden` toggled and
back (a visible collapse and expand), and an island taken out that the update
did not say it removed. The newlines between blocks are left out. One line is
written per update, only when there is churn, and none for an update that
rewrote nothing:

```json
{ "kind": "churn", "ts": "…", "page": "p", "cause": { "moved": [], "added": [], "removed": [] },
  "items": [{ "where": "[block=ab12#0][chat=talk] form.wp-form > div.wp-folded", "what": "hidden", "count": 4 }] }
```

`what` is `text`, `node`, `hidden` or `attr:<name>`; `where` is the element's
block, chat and the last four `tag.class` on the way down to it. The scroll
records have `kind: "shift"`, with what moved in `move` (`scroller`, `place` or
`layout-shift`).

```sh
workpad shifts --kind churn   # only what page updates rewrote for nothing
workpad shifts --kind shift   # only the scroll moves
```
