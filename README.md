# workpad

A workpad for you and your agent.

Some things are too much for text in a terminal: a plan with open questions,
a comparison, the state of a long-running task. With workpad the agent
writes them as a markdown page, and you read the page live in your browser
next to the conversation. Every save updates the open page, and what changed
is marked until you've seen it. When the agent needs something from you, it
puts a form on the page. Your answer goes into a log the agent is waiting on.

It stays small: markdown files, one server per project, and one way to
interact (submitting a form). Everything else, from cards and diagrams to a
terminal at the bottom of the page, is a plugin.

> **Formerly whiteboard.** The package was `@bigmistqke/whiteboard`. To move a
> project over, install `@bigmistqke/workpad`, stop its server, and run
> `workpad migrate --write` in it: `.whiteboard/` becomes `.workpad/`, the
> log's events and the config's imports (`ctx.wb` → `ctx.wp`, `wb-` → `wp-`)
> take the new names, and the machine's folders move from `whiteboard` to
> `workpad`. Re-run `workpad claude doctor` for the MCP server and the skill.

## Install

In the repository you work in:

```sh
npm i -D @bigmistqke/workpad
npx workpad init                # creates .workpad/ with a pages folder
```

Then give your agent the skill that tells it how to use the workpad
([below](#the-agent-skill)).

Requires Node 22.18 or later (it runs the TypeScript config itself).

<details>
<summary>Without npm in the repository, or for every project at once</summary>

Install the command globally instead and run it as `workpad`:

```sh
npm i -g @bigmistqke/workpad
workpad init
```

A project needs no `node_modules` of its own: the server resolves the
package's imports in `.workpad/config.ts` itself, so a Rust or Go
repository can have a workpad too.

</details>

## Quick start

Write a page:

````sh
cat > .workpad/pages/plan.md <<'EOF'
# Release plan

::::grid{cols=2}
:::item[Parser :badge[done]]
Rewritten, all tests pass.
:::

:::item[Docs :badge[todo]]
Not started.
:::
::::

:::form[When do we ship the docs?]{name=ship}
- :radio[This week]{name=when recommended}
- :radio[Next week]{name=when}

:button[Decide]
:::
EOF
npx workpad show plan           # starts the server, prints http://localhost:4777/plan
````

Open the URL, then listen for the answer in another terminal:

```sh
npx workpad listen --wait --page plan --type ship
# {"id":"…","ts":"…","page":"plan","type":"ship","action":"Decide","data":{"when":"this week"}}
```

That round trip is the whole idea. In practice the agent writes the page and
runs `listen`; you read and answer.

Agents make their pages with `workpad new <name>`, which creates the file
under a name no other page has: `plan`, else `plan-2`, and so on, and
subscribes whoever runs it (`--agent`, `WORKPAD_AGENT`, or the session an
agent plugin names) to it. `workpad show <page>` and `workpad check
<page>` do too, so a page an agent writes is a page it follows, also one
it wrote straight into `.workpad/pages/`: following it hands the agent
what the reader answered there before, then each new answer. Several agents can work in one project without
writing into each other's pages, or on one page together: any number listen
on a page, and each hears the reader's answers and the other agents'
messages there.

What an agent **hears** (the answers its channel brings, and the pages it
is reminded of) follows from its role. With no role, an agent hears every
page once its channel is confirmed (`workpad agent ping`): one agent, one
workpad, nothing more to do. Several agents on one board get roles from the
config (`roles`, [below](#roles-who-hears-what)): a coordinator hears every
page, a worker its job's pages and its own.

## How it works

A project is a folder with a `.workpad/` folder in it. Everything workpad keeps of a project is there; outside a project it
writes only the shared server's state, when you run one
([below](#many-projects-one-server)).

```
.workpad/
  config.ts       optional: what differs from the defaults (plugins, a stylesheet, options)
  pages/          the pages: pages/plan.md is served at /plan
  events.ndjson   the events, one JSON object per line: form submits, comments, replies,
                  and which ones an agent received and handled
  token           the secret for what runs code (the terminal)
  server.json     the port and process of the running server
  server.log      that server's output
```

Pages, the event log and the server files are gitignored by default.

- **One server per project,** or one for many ([below](#many-projects-one-server)).
  `workpad show` starts the project's server when it isn't running. It
  takes the port it had last time, else 4777 (or `$WORKPAD_PORT`), else
  the next free one.
- **Markdown, extended by plugins.** A page is markdown, and plugins add
  blocks to it: `:::form`, `:::grid`, `:::chat`, ```` ```mermaid ```` and
  the rest are built-in plugins, and a project can add its own.
- **Live pages.** Every save of a page updates the open tab in place, and
  blocks that changed are marked until you've seen them.
- **Repository files render too.** `/-/README.md` shows that file as a page,
  `/-/src/` lists a folder, and other text files show as highlighted code.
  Relative links between documents work the way they do in the repository.
- **Markdown never breaks a page.** A block nobody brings renders its
  content as plain markdown, and one that throws shows an error in place of
  that block only. A config that fails to load leaves pages as their raw
  text, with the error above it.

## Many projects, one server

With many checkouts at once (git worktrees, job folders), one server per
project means one port per project, and no place that shows them all. A
machine config gathers them under one server instead:

```json
// ~/.config/workpad/config.json  ($XDG_CONFIG_HOME/workpad, or $WORKPAD_HOME)
{
  "port": 4777,
  "entries": {
    "rg": {
      "include": ["~/rg/develop", "~/rg/develop/.claude/worktrees/*", "~/rg/worksite/jobs/*"],
      "exclude": ["~/rg/worksite/archive/**"]
    }
  }
}
```

Every folder an include matches, that no exclude matches and that has a
`.workpad/` folder, is a project of that entry. It is served at
`/<entry>/<path>/`, where `<path>` is the include's last plain folder and what
its wildcards matched: `/rg/develop/`, `/rg/worktrees/cmux/`,
`/rg/jobs/2026-11-19-solid-port/`. A second folder that would get the same path
gets `-2`. The server looks for projects again every few seconds, so a new
worktree with a `.workpad/` shows up, and a removed one goes, without a
restart.

An entry's `files` is the default `files` of each of its projects, with a
config and without: `"files": false` serves none of their own files and
watches only their `.workpad/`, and `"files": { "include": [...], "exclude":
[...] }` says which, as in a project's config (below). A project's config
that sets `files` still has its way. Left out, a project serves its files, as
without the machine config.

- **`/` is the board of every project,** as a project's own overview is the
  board of its pages, and it looks and updates the same: a column per state
  (*Waiting for you*, *Active*, *Quiet*), each page a card saying its project
  and what waits on it, or, with the switch, a column per project, its
  documents folded under its pages. Projects without pages are folded at the
  end, under the server's version and the folders it is boxed to.
- **Chats are a column of the board,** next to *Waiting for you*, in either
  view: every chat with messages, the newest first, each with its page, when
  its last message came and how many you haven't read, its question for a
  form's chat, and the first line of that message. A click opens the chat in
  place. All of them, the column scrolling; a folder's
  overview lists its own above its pages.
- **A project's documents are a column too,** after *Quiet* in a project's
  own overview: its markdown files, each with its folder and when it was
  edited, sorted from the column's bar (by folder, last updated, by title;
  your choice is in the address, `?sort=`). By project, they are folded under the project's
  pages.
- **One project, no switch.** A board of a single project has no *By state
  | By project*: its columns are the state view.
- **Every page's menu of what waits elsewhere** (the inbox in its header)
  lists the other projects of its entry too, under each project's name.
- **Commands work as before,** in the project's folder: `show`, `url`,
  `listen`, `append`, `events`, `status` act on their own project and find the
  shared server. Events stay in each project's own `.workpad/events.ndjson`.
  A project outside every include runs its own server, as without the config.
- **A listen without a page covers the whole entry.** `workpad listen`
  without `--page` in a project of an entry listens on every page of each of
  the entry's projects, from each project's own log, and says where each
  answer is from (`project`, its folder, and the page's `url`). So an agent
  overseeing the others runs `workpad listen` once (it runs on) and hears
  everything, also what the others hear.
- **Commands never start the shared server.** `show` without it says so; a
  `listen` waits for it to appear, and the answers in the log reach it either
  way; `status` and `docs` answer without it. A project outside every include
  still starts its own, with `show`.
- **You start it, outside the agents' sandboxes:** `workpad serve` outside
  any project, in a terminal or as a login service. It runs every project's
  config and plugins (the terminal runs programs), so it can do whatever any
  of them can; started from inside one agent's sandbox, it would be boxed in
  there and miss the other folders. Box it on its own instead, with a
  wrapper of your own, as you may do for your agent: `workpad paths
  --write` and `--read` print what it needs (`:` between folders), so the
  box follows the config:
  ```sh
  safehouse --workdir= --add-dirs="$(workpad paths --write)" \
    --add-dirs-ro="$(workpad paths --read)" \
    -- WORKPAD_SANDBOX="$(workpad paths --write)" workpad serve
  ```
  `$WORKPAD_SANDBOX`, when set, is what the overview says it is boxed to.
  The server writes only its state folder (`~/.local/state/workpad`:
  `server.json`, its log, the overview's project) and reads the config, so
  nothing running inside it can change how it is served or boxed next time.
  See [DESIGN.md](DESIGN.md#entries-one-server-for-many-projects).
- **Versions.** The server records its version (in `server.json` in its state
  folder, and in the overview). `serve` from a newer workpad takes an older
  server over: it asks it to exit and starts in its place. A command from a
  newer workpad uses an older server and says to restart it; an older one
  never replaces a newer one.
- **In a container.** A shared server in a container (Docker, OrbStack),
  with every folder mounted at its own path, is reached from outside it.
  These fields of the config say how; each one left out keeps the default:
  - `"host": "0.0.0.0"` (or `$WORKPAD_HOST`): the address the servers
    listen on, the shared one and a project's own. By default `127.0.0.1`:
    this machine alone.
  - `"origins": ["https://workpad.local"]`: where else a page may be
    open, to follow its changes and use the project's token (the terminal).
    By default only a page at `http://localhost` or `http://127.0.0.1` may;
    one of any other site never can.
  - `"url": "https://workpad.local"` (or `$WORKPAD_URL`): where the
    shared server is reached, when not at `http://localhost:<port>`: a
    scheme, a host and a port, no path. The server records it in its
    `server.json`, and the commands reach it there and print it (`show`,
    `url --full`). `$WORKPAD_URL` does the same for a project's own server
    started with it. By default `http://localhost:<port>`.
  - `"files": false` on an entry (see above) keeps its projects from
    watching more than their `.workpad/`; `"files": { "exclude": ["**/dist"]
    }` leaves out what nothing needs to show. A page's own folder is watched
    besides, once it is opened, so a page in a folder made and written into
    at once (which a container's mount may say nothing of) still goes live.
- **A project per checkout.** A folder is a project once it has a
  `.workpad/`: have whatever makes worktrees and job folders run
  `workpad init` in each, and every one appears on the index by itself, its
  pages and answers its own.

## Forms and answers

A form with a `name` and no `action` attribute is recorded when submitted:

```json
{"id":"…","ts":"2026-…","page":"plan","type":"ship","action":"Decide","data":{"when":"this week"}}
```

`type` is the form's name, `action` is the button that was pressed and
`data` holds the fields. The log is an event stream: a plugin can append
events of other types too, through `api.append(type, data)`. Those types
are named after their plugin, `<plugin>:<what>` (`chat:message`,
`comments:reply`, workpad's own `workpad:handled`), so a form's name
can't contain a colon and its answers never mix with them. Appending is
optimistic: the event is in `api.events()` at once, with `sending: true`
until the server has it, so show it then as on its way, not as done: in
`--wp-sending` (grey), as the core does for a form's button and the chat
for a message. A send that heard nothing back is tried again, without being
appended twice; only when none gets through does the event leave the
events again and the promise `api.append` returned reject. The built-in
`form` plugin writes forms as markdown with inputs inline
(`:::form{name=ship}` … `:radio[this week]{name=when}` … `:::`); a
hand-written `<form name="…">` works without it.

A plugin says which of its events are for an agent (`handOut: true`): chat
messages and comments are, so a `listen` on the page hands them out like
answers. Others, such as a vote, stay in the log, for `workpad events`
or a `listen --type` that asks for them.

Reading answers:

```sh
workpad listen --wait --page plan --type ship  # the next answer to that form, then exits
workpad listen --page plan                     # streams them, never exits
workpad listen --channel --page plan           # your session's channel brings them; exits at once
workpad events --page plan --last 1      # what was already submitted
```

`listen` never loses an answer. An answer goes through three states: *not
received* (nobody has it yet), *received* (someone has it: a listen printed
it, `workpad:received` in the log, saying by whom) and *handled* (someone
is done with it: replied in its chat or thread, or ran `workpad handled
<id>`, `workpad:handled` in the log; the reader's chat message or comment
only by a reply, which `workpad handled` asks for instead). A log from 0.10 or older, with
`workpad:taken` and `workpad:picked`, is converted once, the first
time it is read. A listen prints everything on its page not handled yet,
including what came before it started and what it was handed before (marked
`"again": true`), so an answer an agent saw and forgot comes back. So an
agent can ask, do other work, and listen later. Any number listen on a
page, and each hears everything there but its own events (written under its
id, or in its session when `WORKPAD_AGENT` names it); another agent's message
comes to it once, not again; the page's green dot lists who listens.

`listen` is built from smaller pieces that are commands too, for a script that
wants to use the log its own way:

```sh
workpad events --follow --page plan      # every new event as it comes, marking nothing
workpad handled <event id>               # the agent is done with it
workpad append --page plan --type <t>    # write one
```

The same pieces are a module, `@bigmistqke/workpad/log`: `read`,
`follow`, `appendEvent`, `receive`, `handle`, and `handOut`, which is `listen` itself.
It works on a log on disk; [the API](#the-api-workpads-state-as-data) asks a server.

## The API: workpad's state as data

A script that builds boards of its own (every form waiting for you across
projects, open merge requests, a kanban) or acts on them reads workpad's
state through `@bigmistqke/workpad/api`, a typed client whose every call
is an HTTP request to a server: it works from another process, a container
or another machine as well as from the project's folder.

```ts
import { connect } from '@bigmistqke/workpad/api'

const wp = await connect()   // $WORKPAD_PROJECT's project, else this folder's (its server, or the shared server's path for it), else the shared server
// or: connect('/path/to/project'), connect('http://localhost:4777'),
//     connect('https://workpad.local/rg/develop'), connect({ shared: true, agent: 'mini' })

for (const form of await wp.forms({ state: 'open' }))
  console.log(form.project, form.page, form.question, form.options.map(o => o.label), form.askedAt, form.url)

const merge = await wp.form({ project: '/rg/jobs', page: 'awaiting-you', name: 'merge-2152' })
await wp.hold(merge!, 'waits for !2145')     // and later: wp.release(merge!)

for await (const e of wp.live({ kind: ['answer', 'chat'] }))
  console.log(e.project, e.page, e.type, e.data)
```

Connected to the shared server, the lists cover every project it serves,
each item with its project's path (`project`: `/rg/develop`; `''` on a
project's own server); name one with `project` (its path, folder or name).
A form as a list gave it is a reference to it (`wp.hold(form, …)`), as is
`'page#name'` on one project.

| call | what it gives or does |
| --- | --- |
| `projects()` | the projects: `base` (their path), `name`, `label`, `dir`, `entry` |
| `pages(scope?)` | each page: `title`, `url`, `file`, `modified`, `subscribers`, its questions (`forms`), how much `awaiting` the reader |
| `forms({ project?, page?, state?, name? })` | each question: `name`, `question` (its text), `options` (`field`, `label`, `value`, `kind`, `recommended`, `other`), `buttons`, `anchor` (`form:<name>`, or `message:<id>` for one in a chat message), `url`, `askedAt`, `state` (open, pending, received, handled, held, settled, parked), `hold` (`reason`, `since`, `by`), the latest `answer`, its `chat` |
| `form(ref)` | one form, or null |
| `status(scope?)` | what `workpad status` reports, per page (`PageStatus`) |
| `chats({ project?, page?, chat? })` | each chat's `messages`, and whether it is `awaitingReply` |
| `events({ project?, page?, type?, kind?, since? })` | the log's events, each with its `project` and `kind` (answer, chat, comment, mark, other) |
| `live({ …the same, signal? })` | the events as they come, an async iterable; `since` replays what came after an event first |
| `subscriptions(scope?)`, `agents({ project? })`, `listeners(scope?)` | who is subscribed where; each agent's `name`, `subscribed`, `listening`, `lastSeen`; who listens now |
| `anchors(page, { project? })` | what a page can be linked to |
| `writePage(page, markdown, { project? })` | write a page whole; a page made is subscribed to by whoever writes (a form keeps its answers while it keeps its name) |
| `hold(form, reason)`, `release(form)`, `settle(form)` | a form's state, as `workpad hold`, `release` and `settle` |
| `handled(events, { project? })` | done with these answers, as `workpad handled` |

Writes send the project's token (`.workpad/token`): read from the
project's folder when the machine has it, else given, `connect({ token })`
(one, or a function of the project). Who writes is `agent` (default
`WORKPAD_AGENT`), the `by` of what is appended. A failed call throws a
`WorkpadError` with the server's `status` and message. Every type is
exported (`FormInfo`, `PageInfo`, `LiveEvent`, `FormState`, …).

A command gets the same client as `ctx.wp`, connected to its project's
server (started at its first call) and writing as whoever runs it:

```ts
commands: {
  '': {
    description: 'what waits for the reader here',
    async run(ctx) {
      for (const f of await ctx.wp.forms({ state: 'open' })) console.log(`${f.page}#${f.name}: ${f.question}`)
    },
  },
},
```

### Over HTTP

The client is a thin layer on the server's endpoints, which any language
can call. A project's are at its path (`/rg/develop/api/workpad/…` under the
shared server); the shared server answers the lists and the stream at its
root for every project.

| endpoint | |
| --- | --- |
| `GET /api/workpad/projects` | the projects served |
| `GET /api/workpad/pages?page=` | the pages, `page` and those below it |
| `GET /api/workpad/forms?page=&state=open,held&name=` | the forms (`state` and `name` take several, comma-separated) |
| `GET /api/workpad/chats?page=&chat=` | the chats |
| `GET /api/workpad/subscriptions?page=&agent=`, `GET /api/workpad/agents` | subscriptions, agents |
| `GET /api/workpad/stream?page=&type=&kind=&since=` | the log as it grows, as server-sent events: `event: event`, its `data` a `LiveEvent` |
| `GET /api/workpad/status?page=`, `GET /api/workpad/events?page=&type=&kind=&since=`, `GET /api/workpad/listeners?page=`, `GET /api/workpad/anchors?page=` | one project's |
| `POST /api/workpad/forms/hold` `{ page, forms, reason, agent? }` | hold forms (token) |
| `POST /api/workpad/forms/release` `{ page, forms, agent? }` | release them (token) |
| `POST /api/workpad/forms/settle` `{ page, forms \| all: true, agent? }` | settle them (token) |
| `POST /api/workpad/handled` `{ ids, agent? }` | mark answers handled (token) |
| `POST /api/workpad/page` `{ page, markdown, agent? }` | write a page (token) |

The token goes in the header `x-workpad-token`; a write without it is
refused (403), one the state doesn't allow (holding an answered form,
releasing one not held) is a 400 with what is wrong. The stream is
server-sent events rather than the pages' WebSocket (`/api/workpad/live`): that one
only tells a page that something changed, and is for the server's own pages;
a script wants the events themselves, over plain HTTP that any proxy passes
and `fetch` reads, and picks up after a dropped connection where it was
(`since`, as the client does).

## A terminal on every page

The terminal plugin (`@bigmistqke/workpad/terminal`) puts a terminal
drawer at the bottom of every page, with tabs whose sessions outlive the
browser tab and the server; an agent can show you a page where your
drawer is. See [its README](plugins/terminal/README.md).

## Claude Code

The Claude Code plugin (`@bigmistqke/workpad/claude`) brings your
answers to an agent session without the agent having to listen for them,
through a channel that pushes them into the session, and sends a turn that
ends with something left on its pages on once, through a hook. See
[its README](plugins/claude/README.md).

## opencode

The opencode plugin (`@bigmistqke/workpad/opencode`) does the same for
an [opencode](https://opencode.ai) session, with a plugin opencode loads,
and needs no flag. See [its README](plugins/opencode/README.md).

## Commands

Every command works on the project of the current folder: the nearest folder
upward with a `.workpad/` folder (in a git worktree, its main checkout's,
unless the worktree's `.workpad/` has a `pages/` folder of its own).
`workpad -C <folder> <command> …` runs a command as if started in that
folder, as `git -C` does: another project's board, without `cd`
(`workpad -C ../round_table append …`). Its pages, its log, its server
(started there when none runs), its channel; paths on the command line are
read from that folder too. `-C` goes before the command, or after it for
the built-in ones. `WORKPAD_PROJECT=<folder>` in the environment does the
same, for scripts and spawned agents; `-C` wins over it. A folder that
isn't there, or isn't in a project, is an error that names it.
`workpad <command> --help` (or `workpad help <command>`) says what a
command takes and does, its options included, and runs nothing; a plugin's
commands answer it too.

| command | does |
| --- | --- |
| `workpad init [name]` | make this folder a project |
| `workpad root` | print the folder pages go into |
| `workpad new <name>` | create a page under a name no other page has (`name`, else `name-2`, …), print its path |
| `workpad show <page\|file> [<anchor>]` | start the project's server if needed (never the shared one), print the page's URL; with an anchor, one that opens the page there; whoever runs it follows the page, and is told so on stderr with what brings its answers |
| `workpad url <page\|file> [<anchor>] [--full]` | a link to a page or a place on it, from the server's root (`/rg/jobs/x/decisions#form:logger`), so it works however the board is opened; `--full` for the whole URL; checks the anchor |
| `workpad settle <page\|file> <form>… \| --all` | settle questions answered elsewhere (a chat, the design moving on): no longer unanswered; an answer opens one again. With one form and `--replace-with <file\|->`, the form on the page is replaced with that markdown (what was decided) in the same step |
| `workpad hold <page\|file> <form>… "<reason>"` | hold questions that wait on something else ("waits for !2145"): shown held with the reason, not waiting for the reader, not settled; an answer ends the hold |
| `workpad release <page\|file> <form>…` | release held questions: they wait for the reader again |
| `workpad check [<page\|file>…]` | what is wrong on pages as they render, a line each, links to an anchor that isn't there included (on the page, or on another page of the project, with the nearest it has) and what the plugins find from the log (a chat the page no longer shows); exits 1 when there is any; whoever runs it follows the pages named, as with `show` |
| `workpad migrate [<folder\|file>…] [--write]` | after updating workpad, pages written in an older syntax in the current one (0.15: items as `:::item`, `steps` → `tabs`, callouts → alerts, `:check` → `:checkbox`, an ansi fence's title window; since: `:progress{id=…}` markers out of the text). The log's events too: `workpad:read` → `workpad:flag`, `progress:*` → `task:*`; code is left alone, a second run changes nothing. Before that, a project or machine still under the old name, whiteboard, moves to the new one (see above). A dry run lists each page and what would change, exiting 1 when any would; `--write` rewrites them. Default: `.workpad/pages` |
| `workpad anchors <page\|file> [<selector>] [--json]` | what a page can be linked to: `#open-questions` (a heading), `#form:logger`, `#chat:notes`, `#tab:intro`, `#details:why`; with a selector (below), only the blocks that fit; `--json` prints an array of `{ anchor, type, name, label, attrs? }`, one per block in page order |
| `workpad get <page\|file> [<anchor\|selector>]` | print a page's markdown, or one block of it by its anchor, as written; a selector prints each block it fits, a blank line between, in page order |
| `workpad set <page\|file> <anchor\|selector> --file <file\|-> [--all] [--dry-run]` | replace one block of a page, found by parsing it: a form (`form:logger`), a heading's section (`open-questions`, up to the next heading of its level), a named block (`chat:notes`), with markdown from a file or standard input; `--replace '<old>' '<new>'` instead changes one text inside the block, refused unless it is there exactly once; the rest of the page stays byte for byte; a name the page lacks exits 1, listing what it has; with a selector matching several blocks, `--file` needs `--all` (else exit 1, listing them) and `--replace` is applied in each, a block without the text left alone and counted (`changed 2 of 3 forms (1 without the text)`, exit 0); the page is written once, all or nothing; `--dry-run` prints a unified diff per changed block and writes nothing |
| `workpad add <page\|file> [--after\|--before\|--into <anchor>] --file <file\|->` | put markdown in a page as a block of its own: next to a block, at the end of a container, or at the end of the page; refused when it brings an anchor the page has, or doesn't stand as a block there (a container left open) |
| `workpad remove <page\|file> <anchor\|selector> [--dry-run]` | take one block off a page (a selector: every block it fits, in one write), with the blank lines after it; taking off a form or chat the log holds answers or messages of (here or with `set`) is refused unless `--drop-answers` (removed from the log) or `--keep-answers`, for the lot, the refusal listing which have answers; `--dry-run` prints the diffs and writes nothing |
| `workpad move <page\|file> <anchor\|form> --after\|--before\|--into <anchor>` | move one block next to another or into a container, its text and its answers as they were |
| `workpad mv <page> <new page>` | move a page to another id with everything said on it: its file moves (only the page's file, not files beside it), the log gets one `workpad:moved` event and is read through it, so its comments, chats and answers follow it; the old address redirects while no page is there, and who listens on the old id goes on hearing it. Never `git mv` or `mv` a page: its history stays behind |
| `workpad archive <page>` | a page that did its job: it leaves the pages and its events the log, kept in `.workpad/archive/` as markdown with what was answered on it |
| `workpad destroy <page>` | a throwaway page: remove its file, and all its events from the log |
| `workpad prune <page> [--type <t>] [--id <id>]` | remove a page's events from the log (all, one type, or one), keep the page |
| `workpad edit <event id> --data <json> \| --file <file\|-> \| --text-file <file\|->` | change an agent's own event in place: merged into its data, its id kept |
| `workpad thread <event id>` | an answer or chat message with its question: the form as written (chosen options marked), its answers and its chat, in order |
| `workpad scroll <page\|file> <where>` | scroll the tabs that have the page open to a heading's text, a form's name or any text on it; exits 1 when nothing matches or no tab has it open |
| `workpad docs [<topic\|block\|plugin> \| --all]` | print how to write pages in this project: a line per block, grouped by what it is for (ask, show, arrange, mark), and the topics; with a topic's name, that topic (`listen`, `status`, `agents`, `review`, `browser`); with a block's or plugin's name, that plugin's docs; with `--all`, all of them |
| `workpad events [filters] [--follow]` | print recorded events; with `--follow`, then each new one as it comes, marking nothing |
| `workpad listen [filters] [--wait \| --channel] [--agent <who>]` | print everything matching you haven't handled (the reader's answers, other agents' messages; one handed out before with `"again": true`), then each as it comes, never exiting; with `--wait`, exit once it printed what there is, or with nothing there the next; with `--channel`, make the pages yours and exit, your session's confirmed channel bringing their answers (without `--page`, every page, also later ones); any number listen on a page; with `--page`, subscribes you to it; without, every page (in a project of the machine config's entries, every page of the entry, each event with its `project` and `url`) |
| `workpad append --page <p> --type <t> [--data <json> \| --file <file\|->] [--text-file <file\|->]` | add an event to a page's log, such as a reply to a comment: its data as JSON on the command line, or from a file or standard input (`--file`), with markdown from a file or standard input as its `text` (`--text-file`); prints only its id (`appended <id>`); a page with no file is refused |
| `workpad handled <event id…>` | you handled these answers (a reply in their chat does it too): no listen hands them out again; the reader's chat message or comment it refuses, naming the reply to write |
| `workpad agent [name <n> \| name --clear \| list \| unsubscribe <agent> [--page <p>…] \| ping [<code>] [--role <r> [--set <k>=<v>…]]]` | who you are (your id, `--agent`): alone, your id and name; `name` names you (one per agent, shown in the list of who listens and in `status`); `list` everyone on the board, with each one's role and what it hears, saying who is subscribed and not listening; `unsubscribe` takes an agent (id or name) off the pages named, else off all, its role too; `ping` checks that an agent plugin's channel reaches you (it pushes a pong with a code; with the code, confirms it, and the channel then brings the answers on the pages you hear, as received); `--role` (or `WORKPAD_ROLE`, values `WORKPAD_SET`) gives you a role of the config's ([Roles](#roles-who-hears-what)) |
| `workpad status [--page <p>]` | per page: who is subscribed, questions without an answer, answers nobody received, answers received and not handled, chats waiting for a reply, who is listening |
| `workpad build [globs…] [--out <dir>] [--skip <a,b>]` | pages as a static site (see [Building a site](#building-a-site)) |
| `workpad serve` | run the server in the foreground; for a project of the machine config's entries, or outside any project, the shared server |
| `workpad skill [dir]` | print where the agent skill is, or link it into a skills folder |
| `workpad paths [--write\|--read]` | the folders the shared server needs, `:` between them, for a sandbox wrapper to grant (see [Many projects, one server](#many-projects-one-server)) |

**Selectors.** `anchors`, `get`, `set` and `remove` take, besides an anchor (`#form:logger`, `#open-questions`) or a bare name, a CSS-like selector for many blocks at once: a type alone (`form`, `chat`, `details`, `tab`, `heading`: the types `workpad anchors` prints) is every block of that type, and attribute tests narrow it: `form[parked]` (present), `[name=x]`, `[name^=start-]` (starts with), `[name$=-mr]` (ends with), `[name*=ock]` (contains); several parts must all hold, `form[name^=start-][parked]`. The attributes are those the block is written with, and `name` is the anchor's name. Nothing more: no pseudo-classes, descendants or commas; a selector that doesn't parse shows the accepted forms, and one that matches nothing exits 1. A bare word that is a block type on the page selects that type (name a block called so by `#form:form`). Quote selectors in the shell:

```sh
workpad set follow-ups.md 'form[name^=start-]' --replace ':button[Start it]' ':button[Start it] :button[Drop it]' --dry-run
workpad get plan 'details[name*=why]'
workpad anchors plan form --json
```

Filters: `--page <page|file>` (includes pages below it), `--type <type>` (a form's type is its name).
`listen --wait` also takes `--timeout <seconds>` (exits 2 on timeout);
commands that act as someone take `--agent <who>` (else `WORKPAD_AGENT`, else the session an agent plugin names);
`events` takes `--since <time or event id>` and `--last <n>`.

## Configuration

A project needs no config. Without one it has the defaults: the built-in
plugins and the folder's name. Add `.workpad/config.ts` to change any of
that; it takes effect at once, also while the server runs. Every field is
optional:

```ts
// .workpad/config.ts
import { defineConfig } from '@bigmistqke/workpad'
import terminal from '@bigmistqke/workpad/terminal'
import code from '@bigmistqke/workpad/code'

export default defineConfig({
  name: 'my-project',            // shown in titles (default: the folder name)
  plugins: [                     // added to the built-in ones
    terminal(),
    code({ themes: { light: 'github-light', dark: 'github-dark' } }),   // same name: replaces the built-in
  ],
  style: new URL('./site.css', import.meta.url),   // a stylesheet on every page, after the others
  files: true,                   // serve and watch the rest of the project at /-/ (default: true, or its machine config entry's files)
  build: { pages: ['docs/**/*.md'] },   // what `workpad build` makes (see Building a site)
  roles: {                       // what an agent given a role hears (see Roles)
    coordinator: { hears: '*' },
    worker: { hears: ['jobs/{job}/', 'own'] },
  },
})
```

### Routes of the project's own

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
the plugin's folder, the config, the project's state (`wp`), whether the
request carries the project's token (`authorized`), and two ways to keep up
with the project:

- `ctx.onChange(fn)` calls `fn` with each thing the server hears, until the
  function it returns is called: `{ type: 'change', page }` (a page changed;
  no `page`: every page may have), `{ type: 'events', pages }` (the log grew
  on those pages; no `pages`: on any), `{ type: 'listeners' }` (an agent
  started or stopped waiting), `{ type: 'style' }`, `{ type: 'reload' }`
  (browser code changed), `{ type: 'files', urls }` (files beside the pages
  changed), `{ type: 'created', page, title }` (`workpad new` made a page) and
  `{ type: 'elsewhere' }` (under a shared server, another project's). A
  route that pushes to its page subscribes when its socket opens and stops
  when it closes, so it needs no polling.
- `ctx.follow(page, { dir })` says a tab shows `page` (with `dir`, the pages
  listed under it), until the function it returns is called: the server
  watches the page's file from then on, and counts the tab in what `workpad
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
`workpad`: `/api/workpad/live`, which every page opens. That plugin is
always there, apart from the config (a config that fails to load still has
it), and no other plugin can be named `workpad`.

A route needs the project's token, from the cookie a link from the command
line sets or the `x-workpad-token` header, and the server refuses a request
without it before the route runs. One that any page of the reader's may ask,
and that runs nothing (the chat's message, a picture pasted into it), says
`auth: false`. `route({ description, auth }, fn)` sets both; a
`description` is what `workpad docs` says of the route.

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

A page that holds a connection open asks for a WebSocket, not a stream:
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
always, as the page's own channel's: a WebSocket has no CORS. Text only:
`send` takes a string, and binary messages from the browser are dropped; a
message is at most 1 MiB, a longer one closes the socket with 1009. A route
that returns any other Response turns the upgrade down with it, and
`upgradeWebSocket` on a request that isn't an upgrade (`fetch`, `workpad
fetch`) throws, as in Deno. The sockets close when the server stops.

The command line reaches a plugin's route with `workpad fetch
<plugin>/<path>`, with curl's flags; `@workpad/…` there is workpad's own
API:

```sh
workpad fetch mrs
workpad fetch mrs/clock                     # one event's data per line, as they come
workpad fetch mrs/note -d '{"mr":12,"text":"looks good"}'
workpad fetch '@workpad/forms?state=open'   # workpad's API, with the project's token
```

`-X` is the method, `-d` the body (`-d @file`, `-d @-` for standard
input; a body makes it a POST), `-H` a header, as often as needed. The
request carries the project's token. The body is printed as it comes; an
answer that isn't 2xx goes to standard error, and it exits 1. `workpad
docs <plugin>` lists its routes. A plugin's browser code asks one at
`api.url('/api/<plugin>/…')`.

A plugin can't be named `workpad`, whose routes are workpad's own API (`/api/workpad/…`), nor
`health`.

### Roles: who hears what

`roles` names roles by what an agent given one hears: whose answers its
channel brings, and which pages it is reminded of when its turn ends. A
`hears` entry is one of:

- `'*'`: every page, also those made later;
- a page id: that page (`inbox`);
- a folder ending in `/`: the pages below it (`jobs/42/`);
- `'own'`: the pages the agent made, showed or checked.

`{name}` is filled from the values the agent was given. An agent gets its
role with its ping, `workpad agent ping --role worker --set job=42`, or
from the environment, so a spawner needn't touch the command:
`WORKPAD_ROLE=worker WORKPAD_SET="job=42"` (`WORKPAD_SET` takes pairs
separated by spaces or commas; `--set` wins). The role is kept with the
agent, `workpad agent list` shows it, and a later ping with another role
changes it. A role the config doesn't name is an error that lists those
it does. What an agent hears is worked out when an answer comes, so a page
made later under `jobs/42/` reaches the worker for job 42; the reader's
answers waiting on a page an agent starts to hear come to it once.

Without a role, an agent hears every page once its channel is confirmed;
before that, the pages it made, showed, checked or listened on. Every page
from the confirm on: the board outlives sessions, so what earlier ones
left waiting (their chats, old forms) isn't brought to a new one, nor
counted by its turn-end check. The confirm lists it instead, by page, with
the counts and the command that takes the page up (`workpad listen
--channel --page <page>`); making, showing, checking or listening on a page
takes it up too, and then what waits there comes. A role's `'*'` works the
same; a page or folder a role names brings what waits there. Nothing is
lost: it stays on the page, in its counts and in `workpad status`. Besides
its role, an agent always hears what it listened on by name (`workpad
listen --channel --page <file>`).

A coordinator with job agents, each in a git worktree of the project:

```sh
# the coordinator, in the main checkout
WORKPAD_ROLE=coordinator claude --dangerously-load-development-channels server:workpad
# each job agent it spawns, in the job's worktree
git worktree add ../jobs/42 && cd ../jobs/42
WORKPAD_ROLE=worker WORKPAD_SET="job=42" claude --dangerously-load-development-channels server:workpad
```

Each confirms its channel with its first `workpad agent ping`, which
gives it its role; the worker then hears `jobs/42/…` and the pages it
writes. A worktree reaches the main checkout's board (below), so all of
them are on one board.

**A git worktree uses its main checkout's board.** Commands and a channel
started in a linked git worktree (`git worktree add`) use the main
checkout's project when that has a `.workpad/`: its pages, its log, its
server. A `.workpad/` in the worktree without a `pages/` folder of its own
is only the config git checked out. A worktree that should have a board of
its own gets one with `workpad init` there, which makes that `pages/`
folder; write pages where `workpad new` and `workpad root` say, never into
a worktree's `.workpad/pages/` by hand.

A command of the project's own is a plugin's: a plugin in
`.workpad/plugins/` with `commands` (see
[plugins/README.md](plugins/README.md)).

The page's look is CSS custom properties, set in the base stylesheet and
used by every built-in plugin, which a project's stylesheet overrides:

- colours: `--bg`, `--text`, `--muted`, `--border`, `--accent`,
  `--accent-text`, `--ok`, `--warn`, `--bad`;
- type: `--serif`, `--sans`, `--mono`; `--text-size`, one size for the
  article and the interface beside it (buttons, inputs, tables; `--ui-small`
  and `--ui-text` follow it), with headings as multiples of it, never
  smaller; the article's `--line-height` (its margins are in `em`, so they
  follow); small labels' `--ui-tiny`, and `--ui-line-height`;
- space: the article's `--rhythm` (1.2 × `--text-size`) and the steps made
  of it, from far to close: `--gap-section` (above a section's heading),
  `--gap-subsection` (above a subsection's), `--gap-heading` (under a
  heading), `--gap-block` (a set-off block: an alert, a form, a grid),
  `--gap-prose` (around a list, code, a table among paragraphs),
  `--gap-paragraph` (paragraph to paragraph),
  `--gap-group` (things side by side) and `--gap-attach` (a part attached to
  what is above it); inside a form, list item, card, details, alert or
  timeline step, the block and prose steps are the attach step; the interface's `--space-2xs` … `--space-3xl` (2, 4,
  6, 8, 10, 12, 16, 24px);
- shape: `--radius-sm`, `--radius`, `--radius-lg`, `--radius-pill`,
  `--hairline`, `--shadow-pop`; tints `--tint-faint`, `--tint-soft`,
  `--tint-strong`; `--speed`;
- widths: `--measure`, `--wide`; layers: `--layer-aside`,
  `--layer-popover`, `--layer-window`, `--layer-top` (for a plugin's own
  floating things).

Every colour is a `light-dark()` pair, so one line sets it for both themes:

```css
/* .workpad/site.css */
:root { --accent: light-dark(#c2410c, #fb923c); --serif: "Source Serif 4", Georgia, serif; }
/* denser: smaller text, tighter blocks */
:root { --text-size: 14px; --rhythm: 1em; }
```

### Hooks a stylesheet can count on

A project's stylesheet (or a page's own, see below) can find the page's frame
and its blocks by attribute, not by class name:

- `data-wp-frame="header"` the bar at the top, `bar` the bar at the bottom
  right, `outline` ☰'s panel, `toasts` the toasts at the top right,
  `dock-button` the dock's buttons in a chat's bar (its ↘, copied into every
  window marked `data-wp-dockable`, and ↖ and ✕ in the docked one), `gone`
  the folded "No longer on this page" after the content, where plugins list
  what is gone from the page (the chat plugin its chats whose form or block
  was removed, the comments plugin its threads whose text was). `toasts`
  exists once one is shown; `gone` shows only while something is listed in
  it. The docked chat is no part of the frame: it is the chat's own window,
  lifted out of the page (`[data-wp-docked]`);
- `data-block="<block name>"` on every block (`data-block="form"`,
  `data-block="alert"`, ...).

```css
[data-wp-frame] { display: none }               /* the page, without its frame */
[data-wp-frame="bar"], [data-block="comments"] { display: none }
```

These change only as a breaking change. Class names (`.wp-nav`, `#wp-bar`)
are not a promise.

A page can bring its own stylesheet: `style: session.css` in its frontmatter
links that file, resolved from the page's own folder, on that page alone,
after every other stylesheet (the project's included). It must be a `.css`
file inside the project; a missing one, or a value that is not a path, is
reported on the page and by `workpad check`. It reloads as you save it.

```markdown
---
style: session.css
---
```

```css
/* session.css: this page, without its frame */
[data-wp-frame] { display: none }
```

The built-in plugins are alert, ansi, badge, chat, code, columns, comments, details, dock, draft,
forge, form, grid, iframe, lightbox, mermaid, quiet, tabs, task, timeline, toc and window: every
project has them, and `workpad docs` shows how to write each. A config's `plugins` add to
them, and one with a built-in's name replaces it. The table of contents (`toc`) shows on a page
that asks for it in its frontmatter (`plugins: { toc: true }`), or on every page with
`toc({ always: true })` in the config. The terminal and the agent plugins (Claude Code, opencode) are opt-in, since
they run code or are about one agent.

Named forms need nothing in the config: the core sends a submit of any
`<form name>` as an event, on any page.

Set `files: false` for a project whose folder is not a repository, such as
your home folder. Then only `.workpad/` is served and watched.
`workpad init` sets it when run in the home folder.

Or say which of the project's files are shown (listed, served at `-/…`,
linked to and watched), with globs relative to the project folder:

```ts
export default defineConfig({
  files: { include: ['docs/**', '*.md'], exclude: ['docs/drafts'] },
})
```

Without `include`, all files are shown but what `exclude` names.
`node_modules` and `.git` are always left out, at any depth (in folders
whose name starts with a dot too), and never watched. On Linux each folder
that can hold something shown is watched on its own, so what is left out
costs no watches; `WORKPAD_WATCH=folders` does the same elsewhere.

## Building a site

Docs can be written as pages: the agent drafts, you comment on passages, a
form settles a choice, a chat clears up a question. Kept in a folder of the
repository (`docs/`), they are live pages at `/-/docs/…` while you write
them. `workpad build` turns them into a site: plain HTML files with their
images and styles, links between them relative, for GitHub Pages or any
file host.

```ts
export default defineConfig({
  build: {
    pages: ['docs/**/*.md', '!docs/notes/**'],    // which pages, as globs; ! leaves out
    skip: ['form', 'chat', 'comments', 'draft'],   // plugins or blocks left out (this is the default)
    out: 'site',                                   // where it goes (default: site)
  },
})
```

```sh
workpad build                                   # as configured
workpad build 'docs/guide/*.md' --out preview   # or what is given, over the config
```

- **What is for writing is left out:** the live channel and the event log
  (so no answers, chats or comments), new-content marks and toasts, and the
  plugins and blocks in `skip`: their blocks render as nothing, their
  stylesheets, browser modules and what they add to the page aren't included.
  A plugin's `slots` is asked with no request, since no browser asked for the
  page: the terminal's drawer, which is only for the project's own browser,
  isn't there. Files a page names (its images, an iframe's page) are copied
  beside it.
- **What is for reading stays:** tabs, the lightbox, ⤢ on
  windows, the theme toggle, the contents, details. Code and diagrams were
  rendered on the server, so the site loads no highlighter.
- **`:::draft`** is for what is there while you write and not after: a note
  to check something, two versions of a paragraph. It shows marked as a
  draft, and the build leaves it out.
- **Where pages land:** at their places below the folder they share, a
  README.md or index.md as its folder's index.html (`docs/api/forms.md` →
  `site/api/forms.html`). A link to a page outside the build, or to a file
  outside that folder, stays as written, and the build says so.
- **The folder is the build's:** it is replaced on each build, and one that
  holds files a build didn't write is refused.

Open the site through a web server (`npx serve site`) rather than as files:
browsers don't run JavaScript modules from `file://`. The pages read either
way, but tabs, the lightbox and the theme toggle need the server.

## Writing a plugin

Everything that extends workpad is a plugin: syntax for pages (blocks),
behaviour on every page, commands, routes, events, and what goes in the
page's slots (its header bar, a panel beside the text, a drawer, the corner),
and buttons on other plugins' windows: a
`<template data-wp-window-button for="…">` on the page is copied into the bar
of every window its `for` selector matches, as the dock's ↘ is into each
window that states `data-wp-dockable` (a chat's).
A plugin is an object with a name, and everything it adds lives under that
name. Local plugins go in `.workpad/plugins/`.

How to write one, with examples, is in [plugins/README.md](plugins/README.md);
the plugins in that folder are the built-in ones.

## Pages

Each page is a conversation between you and the agent that writes it:
forms you answer, a chat under each form, comments on any passage, and a
page that shows at a glance what waits on whom.

````markdown
# Release plan

> [!NOTE] Status: one question open
> The parser is done; the docs wait on the question below.

::::grid{cols=2}
:::item[Parser :badge[done]]
Rewritten, all tests pass.
:::

:::item[Docs :badge[todo]]
Not started.
:::
::::

:::form[When do we ship the docs?]{name=ship}
- :radio[This week]{name=when recommended}
  The docs are small; ship and follow up.
- :radio[Next week]{name=when}
  Ship with the docs complete.
:::
````

- **Forms.** A form's label is its question (`:::form[When do we ship?]`),
  each option a list item that sends its own label: the question and the
  answer read the same in the bar, in ☰, on the finished question and to
  the agent. The writer's recommended option is tagged, never preselected,
  so a choice is only made by picking it. What you type is kept until you
  send it, across live updates and reloads. Sending confirms itself.
- **A chat under every form,** to ask about a question without answering
  it: a message is never a submit. `:::chat{name=…}` puts one anywhere,
  and in a form adds another chat to it, between its prose. A form is a
  window: its bar holds the question and where it stands ("● unanswered").
  Each chat is a window where it is (in a form, a band across the form's,
  a speech bubble in its bar for its title), its title in its bar (its
  label, else its name) and, while you have unread messages there, a
  badge with how many, left of its ↘; it shows every message and the box
  to reply in. You read and answer a chat where it is. Its ↘ (or the
  same ↘ by its row in ☰) docks it, when you want to keep talking while you read elsewhere: the chat's
  window lifts out of the page to the bottom right, above the bar, where it
  stays while you scroll, and a slim bar in its place says "in the dock" (a
  click on that brings it back). It is the same chat, not a copy: what you
  typed, where you were in it and a link to one of its messages are its
  own. One chat at a time: docking another puts the first back, and its ✕
  does too; its ↖ puts it back and takes you there. Esc and a click
  elsewhere leave it docked, and ☰ opens over it. Nothing docks by itself
  when the agent writes. The docked chat is in the page's address (`?dock=chat:<name>`), so a link or a reload keeps it docked. An open form and a chat fold
  to their bar: the chevron at the bar's end, or a click on the bar, folds
  it and unfolds it. Folded, an open form still says "● unanswered" and
  still waits for you; a folded chat's bar still counts its unread
  messages, and a new one unfolds nothing. What you folded is in the page's
  address (`?fold=`); going to it from ☰, a pill or a link unfolds it.
- **What waits for you.** Your to-do, not whether an agent's process runs:
  a question you haven't answered (or one the agent asks again), and a
  message from the agent you haven't read (a reply to your comment, a chat
  message). A message is read once it has been in view, and that is
  recorded in the log, so it holds in every browser. An answered form waits
  for an agent to receive it; once one has it, the question is finished and
  its window folds. Its bar has a ✓, the question, and,
  when there is more to say, "received by <agent>" while the agent is on
  it or "in the chat" for one settled in its chat; its chevron (or a click
  on it) unfolds it, the question again with your answer picked and still
  decided: pick another option and Change sends it, Keep puts the answer
  back, the chevron folds it again. Under it, after a ↳, the answer: what you chose, in the options' words (several answers each on a line, under the
  button you pressed) and what you wrote, or the message that settled it.
  At its foot, a bar for each of its chats: the question's own is the speech
  bubble and how many messages it holds, another its title; its badge while it
  has unread messages, and ↘; a click on the bar opens that chat under the
  question, every message and its box, to talk in there (a click on its
  own bar folds it again); its ↘ docks it.
  Folded, it shows none of the chats' messages: a new one from the agent
  is counted on the chat's bar and in ☰, and opens nothing. A form you are
  writing in a chat of doesn't fold from under you. An open
  question says "● unanswered" in its bar.
- **The bar at the bottom right.** One floating pill: what waits for you,
  one pill per kind and drawn as the overview's (an icon and how many),
  each only while there is any, then ☰. The pills go to the next open
  question (a box with a tick), the next unread message (a speech bubble,
  whose ✕ puts it away until another comes), the next answer not received
  (a clock) and the next new block ("new"); a shift-click to the one
  before; once you went to one, the number says where you are among them
  ("2/5"). ☰ opens the page's table of contents above the bar, numbered as
  the page is: its `##` and `###` (2, 2.1), and under them its questions
  (a pill while one waits for you, ✓ once decided; its own chat's unread,
  or how many messages it holds, on the same line) and its other chats,
  the page's own chat last; the section you are reading is lit.
  **All | Questions & chats | Needs you** at its foot: every heading; only
  the headings that hold a question or chat, and those; only what waits
  for you (the default); your choice is kept. A heading's line takes you
  to the heading, a question's to the question; its chat's count to that
  chat, open in place with the new messages marked; ↘, on hover, docks
  the chat, or puts it back. Esc or a click outside closes it. The tab title
  gets a `(!n)` prefix.
- **Where what you sent went.** Beside an answer, a chat message or a
  comment, in a small line: "no one follows this page — it waits until an
  agent listens" (it stays in the log for whoever listens next), "waiting
  for an agent to receive it", "received by <agent>", "handled". One no
  agent received after 10 minutes says "not received after 10 min" in the
  warning colour, and a pill in the bar at the bottom right goes to each (a clock: "not received"). A send
  the server doesn't answer is tried again a few times (never appended
  twice); one that never gets through says so, with a button to try again.
- **Who listens.** The dot at the end of the header is green while the page
  is live and someone listens for its answers, grey when nobody does
  (answers wait in the log), and a ring while the page reconnects. A click
  on it lists who listens, each by name (`--agent`, `WORKPAD_AGENT`, or an
  agent's session).
- **What waits on other pages.** The header shows an inbox with how much
  waits for you on other pages; it opens a list of those pages, and a page
  in it opens at the first thing. The overview marks the same pages with
  the inbox.
- **Messages are markdown.** Comments, replies and chat messages, yours
  and the agent's: code, lists, links, `#12`, rendered like a page, but raw
  HTML and blocks show as written.
- **Pictures in a chat.** Paste or drop a screenshot into a chat's box: it
  is uploaded to the project's `.workpad/uploads/` and put in your message
  as `![](…)`, where the cursor was; a click on it opens it large. The
  agent is handed the file's path with your message, so it can look at it,
  and shows you one by naming a file in its own message (`![](shot.png)`).
  It needs no token, as a message doesn't.
- **Who said what.** Each agent in a chat shows as itself: its messages
  under the name it gave itself (`workpad agent name`), else the first four
  characters of its session, the whole id on hover; a new run where the
  author changes, and a colour of its own, the same on every page, on its
  name and its bubble's left edge. Two agents in one chat are told apart at
  a glance.
- **Comments.** Select any passage and comment on it; the agent replies in
  the thread or edits the page. Passages are found again after edits. A
  thread with a reply you haven't read has a dot on its badge.
- **What changed.** A block you haven't seen gets a bar until it has been
  in view a moment. What you saw is kept in the log (`workpad:flag`), not
  the browser, so coming back, in any browser, shows what changed since,
  and the page's status counts it. `:::quiet` content never counts as new.
- **Reading.** Updates keep your place: focus, typed values, open
  `<details>` and scroll. A frame with breadcrumbs, the time of the last
  update and a theme toggle. Numbered headings. An overview of the
  project's pages and markdown documents, and repository files rendered at
  `/-/`.

## The agent skill

The package includes a skill: instructions that teach an agent where pages
go, how to write them, and how to wait for answers. It is a folder with a
`SKILL.md`, the format several coding agents read.

```sh
npx workpad skill                      # prints where the skill folder is
npx workpad skill ~/.claude/skills     # links it into Claude Code's skills folder
```

Link it into whichever folder your agent reads skills from. The link points
into the installed package, so the skill updates when you update workpad.
Agents that don't read skills can be pointed at the `SKILL.md` file directly.

## Working on workpad

Workpad is TypeScript. An installed package runs its build from
`dist/`, because Node won't run TypeScript inside `node_modules`. A clone
can run from source instead, so a change needs no build:

```sh
git clone https://github.com/bigmistqke/workpad && cd workpad
npm install
ln -sf "$PWD/bin/workpad.ts" "$(npm prefix -g)/bin/workpad"   # your global `workpad` runs the source
npm run dev            # rebuilds the browser code as you change it
```

`workpad` then runs from source in every project on your machine. That
includes the server it starts, and what a project's config imports from
the package (the plugins), so a project needs nothing of its
own for this. What a change takes:

| what you change | what it takes |
| --- | --- |
| a plugin's server side (its blocks, commands, routes) | nothing: the server reloads open pages |
| browser code (a plugin's `client.ts`/`client.tsx`, `src/client/`) | `npm run dev` running; open pages reload |
| the core (`src/`, `bin/`, the markdown engine in `src/pages/`) | restart the project's server; commands pick it up on their next run |

Restarting a project's server: stop the process in
`.workpad/server.json` (`kill $(node -p "require('./.workpad/server.json').pid")`),
and the next `workpad show` starts it again from the current source.
Running commands that started before a change (a `listen`, the Claude
channel) keep the code they started with until they are started again;
they do pick up changes to the project's config and its local plugins.

Don't use `npm link` for this: it links `workpad` to the build, which
changes only when you run `npm run build`. Without a global command,
`node bin/workpad.ts <command>` works from inside the clone.

- `npm test`: the unit tests (`node:test`)
- `npm run test:browser`: forms, comments and the terminal in a real browser
  (Playwright; `npx playwright install chromium` once). Each test runs a
  throwaway project with its own server, from source
- `npm run test:browser:changed`: only the browser tests for what changed
  against `main` (committed or not): a test file that changed, one named
  after a changed file or naming it; all of them when `test/browser/project.ts`
  or the build changed. It prints which and why; `--list` stops there
- `npm run check`: type-check everything
- `npm run build`: build `dist/`, what the package ships; `node
  dist/bin/workpad.js` runs it as an installed copy would
- `npm run release`: type-check and test, then release the version at the top
  of `CHANGELOG.md`: bump `package.json` to it, commit and tag it as
  `Release vX.Y.Z`, push, publish to npm, and make the GitHub release with that
  section as its notes (`gh`). Write the section first, for the people who use
  workpad: what they can do now, not how it was built. Publishing reads the
  token from `NPM_TOKEN` (`.npmrc`); it needs a granular token that may publish
  without a one-time password

## Design

[DESIGN.md](https://github.com/bigmistqke/workpad/blob/main/DESIGN.md)
records how workpad works and why: the principles, the engine, the
plugin contract and the page in the browser.

## License

MIT
