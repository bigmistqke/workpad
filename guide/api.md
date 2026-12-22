# The API: workpad's state as data

A script that builds overviews of its own (every form waiting for you across
projects, open merge requests, a kanban) or acts on them reads workpad's
state through `@bigmistqke/workpad/api`, a typed client whose every call
is an HTTP request to a server: it works from another process, a container
or another machine as well as from the project's folder.

```ts
import { connect } from '@bigmistqke/workpad/api'

const wp = await connect()   // $WORKPAD_PROJECT's project, else this folder's (its server, or the shared server's path for it), else the shared server
// or: connect('/path/to/project'), connect('http://localhost:4777'),
//     connect('https://workpad.local/develop'), connect({ shared: true, agent: 'mini' })

for (const form of await wp.forms({ state: 'open' }))
  console.log(form.project, form.pad, form.question, form.options.map(o => o.label), form.askedAt, form.url)

const merge = await wp.form({ project: '/jobs', pad: 'awaiting-you', name: 'merge-2152' })
await wp.hold(merge!, 'waits for !2145')     // and later: wp.release(merge!)

for await (const e of wp.live({ kind: ['answer', 'chat'] }))
  console.log(e.project, e.page, e.type, e.data)
```

Connected to the shared server, the lists cover every project it serves,
each item with its project's path (`project`: `/develop`; `''` on a
project's own server); name one with `project` (its path, folder or name).
A form as a list gave it is a reference to it (`wp.hold(form, …)`), as is
`'pad#name'` on one project.

| call | what it gives or does |
| --- | --- |
| `projects()` | the projects: `base` (their path), `name`, `label`, `dir`, `server` (which of the shared server's: `root` or a remote's name; null on a project's own server) |
| `pads(scope?)` | each pad: `pad` (its id), `title`, `url`, `file`, `modified`, `subscribers`, its questions (`forms`), how much `awaiting` the reader |
| `forms({ project?, pad?, state?, name? })` | each question: `pad`, `name`, `question` (its text), `options` (`field`, `label`, `value`, `kind`, `recommended`, `other`), `buttons`, `anchor` (`form:<name>`, or `message:<id>` for one in a chat message), `url`, `askedAt`, `state` (open, not-received, received, handled, held, settled, parked), `hold` (`reason`, `since`, `by`), the latest `answer`, its `chat` |
| `form(ref)` | one form, or null |
| `status(scope?)` | what `workpad status` reports, per pad (`PadStatus`) |
| `chats({ project?, pad?, chat? })` | each chat's `pad`, `chat`, `messages`, and whether it is `awaitingReply` |
| `events({ project?, pad?, type?, kind?, since? })` | the log's events, each with its `project` and `kind` (answer, chat, comment, mark, other) |
| `live({ …the same, signal? })` | the events as they come, an async iterable; `since` replays what came after an event first |
| `subscriptions(scope?)`, `agents({ project? })`, `listeners(scope?)` | who is subscribed where; each agent's `name`, `subscribed`, `listening`, `lastSeen`; who listens now |
| `anchors(pad, { project? })` | what a pad can be linked to |
| `writePad(pad, markdown, { project? })` | write a pad whole, giving `{ pad, file, url, created }`; a pad made is subscribed to by whoever writes (a form keeps its answers while it keeps its name) |
| `hold(form, reason)`, `release(form)`, `settle(form)` | a form's state, as `workpad hold`, `release` and `settle` |
| `handled(events, { project? })` | done with these answers, as `workpad handled` |

Writes send the project's token (`.workpad/token`): read from the
project's folder when the machine has it, else given, `connect({ token })`
(one, or a function of the project). Who writes is `agent` (default
`WORKPAD_AGENT`), the `by` of what is appended. A failed call throws a
`WorkpadError` with the server's `status` and message. Every type is
exported (`FormInfo`, `PadInfo`, `LiveEvent`, `FormState`, …).

A command gets the same client as `ctx.wp`, connected to its project's
server (started at its first call) and writing as whoever runs it:

```ts
commands: {
  '': {
    description: 'what waits for the reader here',
    async run(ctx) {
      for (const f of await ctx.wp.forms({ state: 'open' })) console.log(`${f.pad}#${f.name}: ${f.question}`)
    },
  },
},
```

## Over HTTP

The client is a thin layer on the server's endpoints, which any language
can call. A project's are at its path (`/develop/api/wp/…` under the
shared server); the shared server answers the lists and the stream at its
root for every project. A server answers only at `localhost`,
`127.0.0.1`, `[::1]`, its own address and the names in the machine
config's `origins` and `url`: a script that reaches it by another name
(`https://workpad.local`) gets a 421 until that name is in `origins` (see
[Many projects, one server](projects.md#many-projects-one-server)).

| endpoint | |
| --- | --- |
| `GET /api/wp/projects` | the projects served |
| `GET /api/wp/pads?pad=` | the pads, `pad` and those below it |
| `GET /api/wp/forms?pad=&state=open,held&name=` | the forms (`state` and `name` take several, comma-separated) |
| `GET /api/wp/chats?pad=&chat=` | the chats |
| `GET /api/wp/subscriptions?pad=&agent=`, `GET /api/wp/agents` | subscriptions, agents |
| `GET /api/wp/stream?pad=&type=&kind=&since=` | the log as it grows, as server-sent events: `event: event`, its `data` a `LiveEvent` |
| `GET /api/wp/status?pad=`, `GET /api/wp/events?pad=&type=&kind=&since=`, `GET /api/wp/listeners?pad=`, `GET /api/wp/anchors?pad=` | one project's |
| `POST /api/wp/forms/hold` `{ pad, forms, reason, agent? }` | hold forms (token) |
| `POST /api/wp/forms/release` `{ pad, forms, agent? }` | release them (token) |
| `POST /api/wp/forms/settle` `{ pad, forms \| all: true, agent? }` | settle them (token) |
| `POST /api/wp/handled` `{ ids, agent? }` | mark answers handled (token) |
| `POST /api/wp/pad` `{ pad, markdown, agent? }` | write a pad: `{ pad, file, url, created }` (token) |
| `POST /api/wp/archive` `{ pad }` | archive a pad, as `workpad archive`: `{ pad, how, file, archive, events }` (token) |
| `POST /api/wp/destroy` `{ pad }` | destroy a pad and its events, as `workpad destroy` (token) |

The token goes in the header `x-workpad-token`; a write without it is
refused (403), one the state doesn't allow (holding an answered form,
releasing one not held) is a 400 with what is wrong. The stream is
server-sent events rather than the pads' WebSocket (`/api/wp/live`): that one
only tells a pad that something changed, and is for the server's own pads;
a script wants the events themselves, over plain HTTP that any proxy passes
and `fetch` reads, and picks up after a dropped connection where it was
(`since`, as the client does).
