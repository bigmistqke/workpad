A block that keeps itself up to date: a ```` ```js live ```` fence holds a
script that runs in the reader's browser and shows what it returns, again
whenever what it read changed. For data that changes while the page is
open (open merge requests, a pipeline, a count of what waits), instead of
rewriting the page each time it does.

````markdown
```js live title="Open MRs"
const mrs = await (await fetch('open-mrs')).json()                       // the config's route
const waiting = await (await fetch('@workpad/forms?state=open')).json()  // workpad's state
return table(mrs.map(m => ({ ...m, waiting: waiting.filter(f => f.question.includes(m.iid)).length })))
```
````

It shows as a card: the title (`title=…`, else "live"), a dot that is
green while all is well and red on an error, when what it shows was
updated, and ↻, which runs it again with fresh data. A row of a table that
is new since the last run lights up.

**The script** is the body of an async generator function: `await` what it
needs and `return` what to show, or `yield` each value as it has it (each
shows in place of the one before).

- `return table(rows, { columns })`: a row per item, a column per key (all
  keys in the order they come, or the `columns` named).
- `return number(value, { label, trend })`: one value, large; `trend` the
  values before it (the last compared) or the change itself, shown as ▲ or
  ▼ with the difference.
- A string, a number or anything else shows as text (an object as JSON).
- An error, thrown or refused, shows in the card, in place of what it
  shows; the rest of the page is untouched.

**Its only way out is `fetch` and `EventSource`, which are workpad's own.**
The script runs in a sandboxed frame, without the page's origin, cookies or
token, and may load or reach nothing itself. Its `fetch` and `EventSource`
go through the page to the project's server, and only to:

- **a relative URL**: one of the config's routes (below), with what follows
  its name, a sub-path and a query: `fetch('commits?n=5')`,
  `fetch('review', { method: 'POST', body })`. The answer is a real
  `Response`, its body streamed as it comes. A route needs the project's
  token in the reader's browser (a link the command line gives sets it);
  without it the route answers 403.
- **`@workpad/…`**: workpad's own API, the one the command line and the API
  client (`@bigmistqke/workpad/api`) use. It reads with GET:
  `@workpad/forms?state=open`, `pages`, `chats`, `events`, `status`,
  `agents`, `subscriptions`, `listeners`, `anchors?page=…`, `page?page=…`,
  `projects`, and `stream` for the log as it grows (an EventSource). It
  writes with POST (a JSON body, as the API takes it) to `forms/hold`,
  `forms/release`, `forms/settle`, `handled` and `page`, only when the
  config says `live: { workpad: 'write' }`, and then with the project's
  token in the reader's browser. A script that writes runs again from what
  it wrote: write only when something calls for it.

Anything else (another site, another path of the server) is refused: the
promise rejects, saying so.

**A stream** shows each value as it comes: an `EventSource` is also an
async iterable of its message events, so a script yields each.

````markdown
```js live title="Build"
for await (const e of new EventSource('build')) yield JSON.parse(e.data).line
```
````

It behaves as the browser's EventSource otherwise (`onmessage`, named
events with `addEventListener`, `close()`, reconnecting after a stream
that ended). One that can't be had (refused, not found, not a stream), or
that sends `event: error`, makes the iteration throw, with why. What a run
opened is closed when the next one starts.

**When it runs again:** on ↻, and when the log or the page changes if it
read workpad's state (a GET of `@workpad/…`, not its stream). Nothing
polls: a route whose data changes says so itself, as a stream.

The config declares the routes; a page can only name them. A route takes a
web `Request` and returns a `Response`; `sse(async (send, signal) => …)`
makes one of server-sent events, each `send(value)` an event whose data is
`value` as JSON, until the function returns or the reader goes (`signal`
aborts):

```ts
// .workpad/config.ts
import { execSync } from 'node:child_process'
import { defineConfig, sse } from '@bigmistqke/workpad'

const openMrs = () => JSON.parse(execSync('glab mr list --output json', { encoding: 'utf8' }))

export default defineConfig({
  routes: {
    'open-mrs': () => Response.json(openMrs()),
    // their count each minute, for as long as a block shows it
    'mr-count': () =>
      sse(async (send, signal) => {
        while (!signal.aborted) {
          send({ open: openMrs().length })
          await new Promise(r => setTimeout(r, 60_000))
        }
      }),
  },
  live: { workpad: 'read' },             // what @workpad/ may do: 'read' (the default) or 'write'
})
```

The command line asks a route the same way: `workpad fetch 'open-mrs'`.

**When to use one:** for something that changes on its own while the page
is open: a count, a list from a tool, the state of forms elsewhere. What
you decide or explain stays prose; a live block is for what would
otherwise need the page rewritten to stay true. `workpad build` leaves live
blocks out of a site, which has no server to run them.
