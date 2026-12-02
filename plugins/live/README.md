A block that keeps itself up to date: a ```` ```js live ```` fence holds a
script that runs in the reader's browser and shows what it returns, again
whenever what it read changed. For data that changes while the page is
open (open merge requests, a pipeline, a count of what waits), instead of
rewriting the page each time it does.

````markdown
```js live title="Open MRs"
const mrs = await ctx.run('open-mrs')                 // the config's live command, its latest result
const waiting = await ctx.wb.forms({ state: 'open' })  // workpad's state
return table(mrs.map(m => ({ ...m, waiting: waiting.filter(f => f.question.includes(m.iid)).length })))
```
````

It shows as a card: the title (`title=…`, else "live"), a dot that is
green while all is well and red on an error, when what it shows was
updated, and ↻, which runs it again with fresh data. A row of a table that
is new since the last run lights up.

**The script** is the body of an async function: `await` what it needs and
`return` what to show.

- `return table(rows, { columns })`: a row per item, a column per key (all
  keys in the order they come, or the `columns` named).
- `return number(value, { label, trend })`: one value, large; `trend` the
  values before it (the last compared) or the change itself, shown as ▲ or
  ▼ with the difference.
- A string, a number or anything else shows as text (an object as JSON).
- An error, thrown or refused, shows in the card, in place of what it
  shows; the rest of the page is untouched.

**Its only way out is `ctx`.** The script runs in a sandboxed frame,
without the page's origin, cookies or token, and may load or fetch
nothing; `ctx` is carried by the page to the server, which decides:

- `ctx.run(name)`: the result (JSON) of the config's command `name`, which
  must say `live: true`; any other is refused. The server runs it, never
  the page: the first time a page asks, on ↻, and with `every` by itself at
  that pace, once for every open tab. Each new result goes to the open
  pages, and the blocks that read it run again. A command that fails
  rejects with its message.
- `ctx.wb`: workpad's state, as the API client has it
  (`@bigmistqke/workpad/api`, on this project): `forms(query)`, `form(ref)`,
  `pages()`, `chats()`, `events(query)`, `agents()`, `subscriptions()`,
  `listeners()`, `status()`, `anchors(page)`, `projects()`. A block that
  read any of these runs again when the log grows or the page changes.
  The writes, `hold(form, reason)`, `release(form)`, `settle(form)`,
  `handled(ids)` and `writePage(page, markdown)`, are refused unless the
  config says `live: { wb: 'write' }`, and then need the project's token in
  the reader's browser. A script that writes runs again from what it
  wrote: write only when something calls for it.

Nothing polls: a block runs again on ↻, on a new result of a command it
read, and when the log or the page changes if it read `ctx.wb`.

The config declares the commands; a page can only name them:

```ts
// .workpad/config.ts
import { execSync } from 'node:child_process'
import { defineConfig } from '@bigmistqke/workpad'

export default defineConfig({
  commands: {
    'open-mrs': {
      description: 'the open merge requests',
      live: true,                        // a page's live blocks may run it
      every: '60s',                      // the server runs it again by itself
      run: () => JSON.parse(execSync('glab mr list --output json', { encoding: 'utf8' })),
    },
  },
  live: { wb: 'read' },                  // what ctx.wb may do: 'read' (the default) or 'write'
})
```

**When to use one:** for something that changes on its own while the page
is open: a count, a list from a tool, the state of forms elsewhere. What
you decide or explain stays prose; a live block is for what would
otherwise need the page rewritten to stay true. `workpad build` leaves live
blocks out of a site, which has no server to run them.
