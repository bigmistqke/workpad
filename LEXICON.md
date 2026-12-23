# Lexicon

The words workpad uses, each with one meaning. Code, docs, help text and pads use them this way.
When two words seem to mean the same thing, look here first. When a word is added or its meaning
changes, change it here in the same commit.

## Places

- **Project:** a folder with `.workpad/` in it: its pads, its events log, its token. `workpad init`
  makes one.
- **Config:** a workpad config, wherever it lives. `~/.config/workpad/config.json` (or under
  `$XDG_CONFIG_HOME` or `$WORKPAD_HOME`) is one per machine and holds the port of the server of its
  root, the root and its remotes. A project's `.workpad/config.ts` holds what that project does
  differently from the defaults: its plugins, roles, `files` and remotes. A project needs none.
- **Token:** `.workpad/token`, the project's secret. A write over HTTP, and a plugin route that
  doesn't say `auth: false`, needs it, sent as the `x-workpad-token` header or as the cookie a sign-in
  sets.
- **Sign-in:** opening the link a command prints (`workpad terminal`), which gives the browser the
  project's token as a cookie. What runs code (the terminal drawer, starting agents) needs it, once
  per project in each browser.
- **Pad:** a markdown file in a project's `.workpad/pads/`, drawn live in the browser. Its id is its
  file name without `.md`. Say pad everywhere: in prose, commands (`--pad`), the API (`/api/wp/pads`, `?pad=`) and the
  log (an event's `pad`).
- **Served file:** a markdown file of the project outside `.workpad/pads/`, drawn at
  `/-/<path>.md`. Once it has been opened or answered it counts as a pad, with the id `-/<path>.md`.
  The overview lists these as a project's **documents**.
- **Remote pad:** a pad on a remote's server, named by the remote, a colon and its path there:
  `--pad mini:rg/develop/workpad-dev`.
- **Worktree:** a git worktree of a project uses its main checkout's project (its pads, its server,
  its log), unless its own `.workpad/` has a `pads/` folder.
- **Block:** any piece of a pad's syntax that a plugin draws: a form, a chat, a `::task`, a
  `:badge`, a code fence. A named block, or a heading's section, has an **anchor** (`#form:<name>`,
  `#chat:<name>`), by which commands (`get`, `set`, `remove`, `move`) find it.
- **Server:** the process that serves projects' pads to the browser and their events to agents. One
  kind: it serves one project (`workpad serve` in it), or every project of the machine's root (the
  **root's server**). Say "the server", and how many projects it serves only where that matters;
  never "shared server".
- **Root:** the folders a config in `~/.config/workpad/` names, whose projects the root's server
  serves. Nothing else is called root.
- **Remote:** another machine's server, reached over ssh, named in the machine config or a project's
  config (`remotes`). The server that serves a project relays its remotes' pads.
- **Overview:** the pad at the server's address, with a row for each pad.

## The reader and their answers

- **Reader:** the person reading the pads in the browser.
- **Agent:** a program writing pads and handling answers, such as a Claude Code session. It is known
  by its id (`--agent`, `WORKPAD_AGENT`, or its plugin's session).
- **Event:** one line in the project's `events.ndjson`: an answer, a chat message, a tick, a
  subscription. Everything that happens on a pad is an event.
- **Answer:** an event the reader sent: a form's Send, a chat message, a comment. Some docs use it
  for a form's Send alone.
- **Form:** a question for the reader: a `:::form` with a name, one per decision. Its Send is an
  answer, and its name is the answer's event type.
- **Action:** a `:action` button that has the agent do something now. It is never a question and
  never waits for the reader; it can be pressed again, and each press is an answer to handle.
- **Chat:** a conversation on a pad, found by its name: the pad's own (`pad`), one under each
  form (the form's name), one in a form (`logger/speed`), a task list's (`task-<id>`) and a
  comment's thread (`comment-<id>`).
- **Message:** one entry in a chat, `chat:message`. The reader's are plain markdown; an agent's are
  small pads, checked as a pad is.
- **Reply:** an agent's message in a chat after the reader's. It handles the reader's message. A
  quiet message is no reply.
- **Quiet message:** a status line in a chat (`workpad append --quiet`): shown and kept, but never
  unread, never handed out, and no reply.
- **Comment:** the reader's note on selected text or code lines, `comments:new`. The replies to it
  go in its **thread**.
- **Thread:** a comment's chat, `comment-<comment id>`. It stays on the pad until the reader
  closes it (`comments:resolve`). `workpad thread <id>` is another thing: it prints an answer with
  its question and chat.
- **Quote:** the reader's reply to a passage of one chat message, sent in that chat as a
  `chat:message`: the passage as `> ` lines, its **from link** `[from](#message:<id>)` on the
  line after them (shown as "↩ from <who>"), then the reply.
- **Decision callout:** a success callout at a pad's top for a decision made without a form (in the
  terminal, in a comment). The skill's *Settling questions* shows it.
- **Recommended:** an option marked as the one the agent would pick: shown, never preselected.
  `checked` preselects.
- **Handed out:** an event type that a listen or a channel delivers to agents (`handOut: true`):
  answers, chat messages, comments and a task list's nudge. Other types stay in the log, for
  `workpad events`.
- **Again:** an answer that a listen hands out a second time (`"again": true`), because it was
  received and not handled.
- **Seen:** the reader's mark in the log (`workpad:flag`) that a message or a changed block has been
  in view, in any browser. What has none is **unread** (a message) or **new** (a block).
- **Unread:** an agent's message the reader hasn't seen. Counted on the chat's badge, the bar's
  pills, the header and the overview. A quiet message is never unread.
- **New:** a block whose markdown changed since the reader saw it. It is marked until it has been in
  view a moment; `:::quiet` content never is.
- **Waits for the reader (attention):** what a pad asks of the reader: open questions to answer,
  unread messages and new blocks to see. Shown as *Needs You* in ☰ and *Waiting for you* on the
  overview.
- **Gone (dangling):** a chat whose block is no longer on the pad, or a comment whose passage is
  gone. It stays listed, under *Dangling* in ☰, until pruned (`workpad chat prune --gone`). It is an
  error for the agent, never something the reader waits on.
- **Open (question):** a form the reader hasn't answered, settled or had held.
- **Parked:** a form written `parked`: an idea set aside, folded to its bar, waiting for no one
  until the reader starts or unparks it.
- **Passed over:** a form in an agent's chat message after which the reader wrote in that chat. It
  no longer counts as waiting for the reader (the bar, ☰, the overview), no longer reminds agents,
  and is left out of `workpad status`; `settle` can still name it.
- **Settled:** a form that no longer waits for the reader, because it was decided elsewhere (a chat,
  the design moving on). `workpad settle`, or the reader's Settle in its chat.
- **Held:** a form that waits on something else, not on the reader. `workpad hold`.
- **Received:** an answer some agent has taken: a listen or a channel handed it out. Until then it is
  **not received** (a form's state `not-received` in the API), and the pad and `status` say so.
- **Handled:** an answer the agent is done with: it replied in its chat, or ran `workpad handled`.
  Received is not handled: a received answer is still reminded of until it's handled.

## Agents and pads

- **Follow:** a mark in the log saying a pad is this agent's to see to. It lasts until it is
  undone, whether or not the agent is running. `new`, `show`, `check`, `set` (on a pad nobody
  follows) and `listen --pad` write it. Following decides whose a pad's answers are; it delivers
  nothing.
- **Subscribed:** the wider word. An agent is subscribed to a pad when it follows it or has a role
  that hears it. `workpad status` and the overview list a pad's subscribers, in the order they came.
- **Listen:** a process running now that takes a pad's answers as they come and marks them
  received: `workpad listen`, or the session's channel. It ends when the process ends. Listening on a
  pad with `--pad` also follows it; following doesn't start a listen.
- **Channel:** a listen built into an agent program by its plugin (the Claude Code plugin), which
  pushes answers into the session as messages. A **confirmed** channel has passed `workpad agent
  ping`.
- **Hear:** what reaches an agent, by its subscriptions and its **role** (a config entry that says
  which pads an agent of that kind hears, such as every pad, `*`). Hearing **from then on** means
  only events after the agent joined, not what another follower received before.
- **Dot (presence):** the mark at the end of a pad's header. Green: an agent that follows the pad
  listens there.
  Warning colour: the pad has followers and none of them listens, so answers are not received.
  Grey: nobody follows or listens. A click lists who listens.
- **Session:** one run of an agent program. Its id is the agent's id when no `--agent` or
  `WORKPAD_AGENT` is given, and its channel is per session.
- **Name (of an agent):** a short label an agent gives itself (`workpad agent name`), shown on its
  chat messages and in who listens. Unnamed, it shows as the first four characters of its session.
- **Role:** a kind of agent that a project's config names, with what it hears: `'*'` every pad, a
  pad id, a folder ending in `/`, or `'own'` the pads it made, showed or checked. An agent takes
  one with `--role` or `WORKPAD_ROLE`, and its values with `--set` or `WORKPAD_SET`.
- **Coordinator:** an agent with the role that hears every pad, which takes the answers nobody else
  does (`workpad listen --unfollowed`) and starts worker agents.
- **Worker:** an agent a coordinator starts for one job, with the `worker` role and the job's values
  (`WORKPAD_SET="job=42"`).
- **Unfollowed:** of a pad, that no live session follows: its session gone or stopped, or its channel
  never confirmed.
- **Take up:** to make a pad yours with what waits there for you (`workpad listen --channel
  --pad`): the reader's answers, messages and comments, not what other agents said before.
- **Ping, pong, confirm:** the round trip that proves a channel reaches its session. `workpad agent
  ping` pushes a pong with a code, and the code, run back or seen at a turn's end, confirms it.
- **Turn-end check:** what a plugin runs when an agent's turn ends: with something left on its
  pads, the turn goes on once with that as the reason. In Claude Code it is the Stop hook.
- **Hook:** a command the agent program runs on its own events (`workpad claude hook session` or
  `stop`), installed with the channel. Not the stylesheet hooks of the configuration guide.

## Work in progress

- **Task list:** a long-running piece of work, shown live: a plan of steps (`task new`), notes
  (`task log`), steps done (`task tick`), and an end (`task done`, `task failed`). It shows as a card
  in its pad's corner, a line on its overview row, a docked window, and `::task{id page}` in a pad's
  text.
- **Plan:** a task list's title, description and step titles, as JSON. Planning again gives the
  whole list; ticked steps stay.
- **Log line:** a note on a task list (`task log`), with an optional ETA.
- **Reflection:** what a tick carries: **Happened:**, **Next:**, and **Why different:** and
  **Friction:** when they apply. The window draws it under the step as its debrief.
- **ETA:** when the whole task list will be done, set by a log line's `--eta`. It holds until
  another replaces it or the list ends.
- **Stale:** of a running task list with no update for 15 minutes and no ETA before it.
- **Overdue:** of a running task list that is past its ETA.
- **Nudge:** a handed-out event (`task:stale`, `task:overdue`) that reminds the agent that last
  moved a stale or overdue task list, at most every 15 minutes. Moving the list handles it.
- **Running, ended:** a task list runs from its first log or tick until it is done or failed, and
  then it has ended. A planned list with neither shows nowhere.
- **Task list card:** a task list's two-line card in the pad's corner, a toast of the `quiet` kind;
  three or more share one card. A click docks its window.
- **Timeline step:** an item of a `:::timeline` list, ticked in the markdown with `workpad tick`.
  Not a task list's step.
- **Step:** one line of a task list's plan. It's done when it's ticked; the first one not ticked is
  the current step.
- **Docked window:** a task list's or chat's window held beside the pad (`?dock=task:<id>`).

## The pad in the browser

- **Header:** the pad's top line. It holds the dot and the inbox.
- **Bar:** the strip at the pad's bottom right with its pills and ☰. Other bars (a window's title
  bar, a form's folded line) have their own names.
- **Pill:** an icon and a count in the bar for one kind of thing that needs the reader: open
  questions, unread messages, answers not received, new blocks. A click goes to the next.
- **Selection pill:** the button under a selection of text: Comment on the pad's text, Quote in
  a chat message. Not a pill of the bar.
- **☰ (contents):** the pad's table of contents above the bar: headings, questions, chats and
  comments, filtered by *All*, *Forms*, *Chats*, *Needs You* and *Dangling*.
- **Badge:** a chat's count of unread messages on its bar. Not the `:badge` block.
- **Window:** a framed box with a title bar and a button that fills the browser window: a chat, a
  form, a task list, or any block with `compose=window`. Docked, it is a docked window.
- **Toast:** a short notice in the pad's corner, such as a pad made or a message. A task list's
  card is a toast of the `quiet` kind.
- **Terminal drawer:** a panel of terminal tabs at the bottom of the reader's pads, in which an
  agent can run. It needs a sign-in.
- **Inbox:** the header's count and list of what waits for the reader on other pads. Unrelated to
  `workpad status`, which is the agent's inbox.
- **Overview columns:** the overview's grouping by state (*Waiting for you*, *Active*, *Quiet*), or
  by project or label.
- **Scroll trace:** the record of every move of a pad's scroll, with the code that made it (or
  `browser`) and the trigger it followed. Shown with `?trace=scroll`, printed by `workpad trace`.
- **Label:** a word in a pad's frontmatter `labels`, shown as a chip on its row and used to group
  and filter the overview. It means nothing to workpad. A block's `[label]` is its own thing: a
  form's question, a chat's title.

## Writing pads and plugins

- **Plugin:** what extends workpad with blocks, events, commands, routes and slots. The built-in
  ones are in `plugins/`; a project's own are in its config or in `.workpad/plugins/`.
- **Directive:** the syntax a block is written in: `:::name` around content (container), `::name`
  on a line (leaf), `:name` inside a line (text).
- **Fence:** a code block (```` ```name ````). One block takes every fence no other claims. The
  colons of a container are its fence too, which is how nesting is counted.
- **Container:** a block that holds other blocks (`:::grid`, `:::tabs`, a form). `workpad add
  --into` puts a block at its end.
- **Item:** a `:::item[Title]` inside a grid, columns or tabs: one card, column or tab.
- **Selector:** a CSS-like pattern for many blocks at once (`form[parked]`, `[name^=start-]`),
  taken by `anchors`, `get`, `set` and `remove`.
- **Compose:** an attribute that wraps any block in another plugin's block: `compose=window`.
- **Frontmatter:** the YAML at a pad's top: what this pad changes, such as plugins on or off and
  its labels.
- **Slot:** a place on every pad that the core owns, where a plugin puts its element: `header`,
  `aside`, `bottom`, `overlay` or `corner`.
- **Island:** a block's browser part, mounted on its element and kept across live updates while its
  props don't change.
- **Route:** a plugin's HTTP endpoint at `/api/<plugin>/…`. It needs the token unless it says
  `auth: false`.
- **Migration:** bringing a project's data (its log, its pads, the files in `.workpad/`) to the
  shape a newer workpad reads, by running the steps it hasn't had: `workpad migrate`. Nothing else
  converts old data; the code reads only the newest shape.
- **Step:** one change of shape in a migration, for one **owner**: workpad itself or a plugin
  (`migrations`). Each owner numbers its own steps 1, 2, 3…. A step is data (its parts: `events`,
  `blocks`, `links`, `files`), with `run` for what they can't say.
- **Record:** `.workpad/versions.json`, the number of the last step a project had, per owner. None
  is every owner at 0; `workpad init` writes the newest numbers. The machine config has its own
  beside it. Not the gone records of pads whose file went, nor a server's `server.json`.

## Words not used

- **Page:** say **pad**. It means only a browser page or an HTML page.
- **Board:** not a workpad word. Say what is meant: the **overview**, a **project**, or a **server**
  (another machine's: a **remote**).
- **Entry:** root's old name. Say root.
- **Unanswered**, **waiting** (of a form): say **open**.
- **Pending**, **unreceived**, "waiting for an agent": say **not received**.
- **Decided** (of an answer): say **handled**.
