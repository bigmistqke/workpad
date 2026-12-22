# Plugins

## Routes of the project's own

A route is always a plugin's. For one of the project's own, write the
plugin inline in the config: it needs only a name and its routes.

```ts
// .workpad/config.ts
import { defineConfig, definePlugin, json, route, sse, upgradeWebSocket } from '@bigmistqke/workpad'
import { execSync } from 'node:child_process'

const mrs = definePlugin({
  name: 'mrs',
  setup: () => ({
    routes: {
      // GET /api/mrs: `workpad fetch mrs`
      'GET /': route({ description: 'the open merge requests' }, () =>
        Response.json(JSON.parse(execSync('glab mr list --output json', { encoding: 'utf8' }))),
      ),
      // JSON in and out, its fields checked before it runs: POST /api/mrs/note
      'POST /note': json({ body: { mr: 'number', text: 'string' } }, ({ body }) => ({ noted: body.mr })),
      // a stream of server-sent events: each send() an event, until the reader goes
      'GET /clock': () =>
        sse(async (send, signal) => {
          while (!signal.aborted) {
            send({ now: new Date().toISOString() })
            await new Promise(r => setTimeout(r, 1000))
          }
        }),
      // a WebSocket, as Deno's: what a page holds open (new WebSocket(api.url('/api/mrs/feed')))
      'GET /feed'(req) {
        const { socket, response } = upgradeWebSocket(req)
        socket.onopen = () => socket.send('hi')
        socket.onmessage = e => socket.send(`echo ${e.data}`)
        return response
      },
    },
  }),
})

export default defineConfig({ plugins: [mrs] })
```

A route is a function that takes a web `Request` and returns a `Response`
(or a promise of one), like `fetch` turned around, keyed by its method and
path. A plugin's routes are mounted under its name, at `/api/<plugin>/…`:
`'POST /note'` is `/api/mrs/note`, `'GET /'` is `/api/mrs` itself. A path
ending in `/*` takes that path and every one below it (`'GET /files/*'`:
`/files`, `/files/a/b`); an exact path comes first, then the longest `/*`.
The method is `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, or `*` for any. The
Request's URL is the whole one asked for, its sub-path and query in it
(`new URL(req.url).searchParams.get('n')`), and so is a body (`await
req.json()`). A route gets a second argument too, its context: the project,
the plugin's folders (`dataDir` for its state, `assetsDir` for the files it
keeps, `.workpad/assets/<plugin>/`), the config, the project's state (`wp`), whether the
request carries the project's token (`authorized`), and two ways to keep up
with the project:

- `ctx.onChange(fn)` calls `fn` with each thing the server hears, until the
  function it returns is called: `{ type: 'change', page }` (a pad changed;
  no `page`: every pad may have), `{ type: 'events', pages }` (the log grew
  on those pads; no `pages`: on any), `{ type: 'listeners' }` (an agent
  started or stopped waiting), `{ type: 'style' }`, `{ type: 'reload' }`
  (browser code changed), `{ type: 'files', urls }` (files beside the pads
  changed), `{ type: 'created', page, title }` (`workpad new` made a pad) and
  `{ type: 'elsewhere' }` (under a shared server, another project's). A
  route that pushes to its pad subscribes when its socket opens and stops
  when it closes, so it needs no polling.
- `ctx.follow(page, { dir })` says a tab shows `page` (with `dir`, the pads
  listed under it), until the function it returns is called: the server
  watches the pad's file from then on, and counts the tab in what `workpad
  scroll` and `workpad new` say they reached.

```ts
'GET /changes'(req, ctx) {
  const { socket, response } = upgradeWebSocket(req)
  const off = ctx.onChange(change => socket.send(JSON.stringify(change)))
  socket.onclose = () => off()
  return response
},
```

workpad's own live channel is a route like that, of the core's own plugin,
`wp`: `/api/wp/live`, which every pad opens. That plugin is
always there, apart from the config (a config that fails to load still has
it), and no other plugin can be named `wp`.

A route needs the project's token, from the cookie a link from the command
line sets or the `x-workpad-token` header, and the server refuses a request
without it before the route runs. One that any pad of the reader's may ask,
and that runs nothing (the chat's message, a picture pasted into it), says
`auth: false`. `route({ description, auth }, fn)` sets both; a
`description` is what `workpad docs` says of the route. Such a route, asked
with any method but GET, HEAD and OPTIONS, is refused when a pad of another
origin sends it (its `Origin`, or the browser's `Sec-Fetch-Site`), and when
its body isn't `application/json` (a `raw` route checks its own type): any
site open in the reader's browser could send a form there.

`json({ description, auth, body, query, raw }, fn)` makes a route that takes
and answers JSON. The query's and the body's fields are checked against
their types (`'string'`, `'number'`, `'boolean'`, `'string[]'`, with `?`
when optional; any other field is refused) before `fn({ body, query, req,
ctx })` runs, and a wrong one answers 400 with why. What `fn` returns is
sent as JSON (`{ ok: true }` for nothing), a Response as it is, and an
error it throws as `{ error }` with the error's `status` (`failure(message,
404)` makes one). `raw: true` reads no body: `fn` reads `req` itself (an
upload's bytes).

A Response's body is sent as it comes: `sse(async (send, signal) => …)`
makes one of server-sent events, each `send(value)` an event whose data is
`value` as JSON, ending when the function returns or the reader goes
(`signal` aborts).

A pad that holds a connection open asks for a WebSocket, not a stream:
`upgradeWebSocket(req)` has the shape of Deno's `Deno.upgradeWebSocket`. It
gives the `socket`, not yet open, and the `response` the route returns; once
it does, the server answers the upgrade and the socket opens (what was sent
before then goes first). The socket is the browser's WebSocket turned
around: `send(text)`, `close(code?, reason?)`, `readyState`, `onopen`,
`onmessage` (`e.data` is a string), `onclose` (`e.code`, `e.reason`),
`onerror`, and `addEventListener` for each. Why not `sse()` for this: a
browser keeps at most six HTTP/1.1 connections to an origin, every workpad
tab shares one, and each open stream holds one of the six; WebSockets don't
count. An upgrade goes to the `GET` route of its path, checked as its
request is (the token, unless the route says `auth: false`), and its origin
always, as the pad's own channel's: a WebSocket has no CORS. Text only:
`send` takes a string, and binary messages from the browser are dropped; a
message is at most 1 MiB, a longer one closes the socket with 1009. A route
that returns any other Response turns the upgrade down with it, and
`upgradeWebSocket` on a request that isn't an upgrade (`fetch`, `workpad
fetch`) throws, as in Deno. The sockets close when the server stops.

The command line reaches a plugin's route with `workpad fetch
<plugin>/<path>`, with curl's flags; the core is the plugin `wp`, so `wp/…`
is workpad's own API:

```sh
workpad fetch mrs
workpad fetch mrs/clock                     # one event's data per line, as they come
workpad fetch mrs/note -d '{"mr":12,"text":"looks good"}'
workpad fetch 'wp/forms?state=open'         # workpad's own API, with the project's token
```

`-X` is the method, `-d` the body (`-d @file`, `-d @-` for standard
input; a body makes it a POST), `-H` a header, as often as needed. The
request carries the project's token. The body is printed as it comes; an
answer that isn't 2xx goes to standard error, and it exits 1. `workpad
docs <plugin>` lists its routes. A plugin's browser code asks one at
`api.url('/api/<plugin>/…')`.

A plugin can't be named `wp`, whose routes are workpad's own API (`/api/wp/…`).

## Writing a plugin

Everything that extends workpad is a plugin: syntax for pads (blocks),
behaviour on every pad, commands, routes, events, and what goes in the
pad's slots (its header bar, a panel beside the text, a drawer, the corner),
and buttons on other plugins' windows: a
`<template data-wp-window-button for="…">` on the pad is copied into the bar
of every window its `for` selector matches, as the dock's ↘ is into each
window that states `data-wp-dockable` (a chat's).
A plugin is an object with a name, and everything it adds lives under that
name. Local plugins go in `.workpad/plugins/`.

How to write one, with examples, is in [plugins/README.md](../plugins/README.md);
the plugins in that folder are the built-in ones.

### Migration steps

A plugin that changes the shape of what it keeps (its events, its blocks in
pads, its files) brings a step for it in `migrations`, beside its `events`
and `commands`; `workpad migrate` runs those a project hasn't had (see
[Migrating a project](commands.md#migrating-a-project)). A step is data:
its number (the plugin's next, from 1), a title, and parts.

```ts
import { definePlugin, step, renameAttribute } from '@bigmistqke/workpad'

export default definePlugin({
  name: 'task',
  migrations: [
    step(1, '::task{page=} is pad=', {
      after: { workpad: 1 },
      events: { 'task:plan': e => ('text' in e.data ? { ...e, data: planOf(e.data.text) } : e) },
      blocks: { task: b => renameAttribute(b, 'page', 'pad') },
    }),
  ],
})
```

| part | what it changes |
| --- | --- |
| `events` | per event type, a function from the old event to the new one; `null` drops it, a list puts several in its place; `'*'` every event, before the others. In the log and in the gone records; ids and order kept |
| `blocks` | per directive name, in pads and archived pads: a block returned with another name, attributes or label has its opening written anew, one with another `text` is written whole; the rest of the pad stays byte for byte, code untouched. The reader's seen flags follow a rewritten block |
| `links` | an anchor renamed in the links of pads and archived pads: `{ '#chat:page': '#chat:pad' }` |
| `files` | a file or folder under `.workpad` (`*` any name, `**` any folders, a folder ends in `/`): `{ moveTo }`, `{ write }`, `{ remove: true }`, or a function, text in and out (for `.json`, its value) |
| `after` | another owner's step it needs first: `{ workpad: 1 }` |
| `config` | what the project's `config.ts` must change by hand, one sentence each; it is never rewritten |
| `run(tree)` | anything else, after the parts: `tree` reads and writes `.workpad` as the steps before left it (`read`, `write`, `move`, `remove`, `list`, `events`, `carryFlags`), and `note` says what changed for the dry run |

A step changes only what it finds old (`e.data.chat === 'page'`), so run on
data already new it changes nothing. Typed with the event shapes before and
after, `step<V1, V2>(…)`, a type whose shape changed needs a function, and
that function must return the new shape: `npm run check` finds a step
forgotten.
