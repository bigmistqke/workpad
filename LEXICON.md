# Lexicon

The words workpad uses, each with one meaning. Code, docs, help text and pages use them this way.
When two words seem to mean the same thing, look here first. When a word is added or its meaning
changes, change it here in the same commit.

## Places

- **Project:** a folder with `.workpad/` in it: its pages, its events log, its token. `workpad init`
  makes one.
- **Page:** a markdown file in a project's `.workpad/pages/`, drawn live in the browser. Its id is its
  file name without `.md`. People often say **pad** for a page; code and docs say page.
- **Served file:** a markdown file of the project outside `.workpad/pages/`, drawn at
  `/-/<path>.md`. Once it has been opened or answered it counts as a page, with the id `-/<path>.md`.
- **Block:** any piece of a page's syntax that a plugin draws: a form, a chat, a `::task`, a
  `:badge`, a code fence. A named block, or a heading's section, has an **anchor** (`#form:<name>`,
  `#chat:<name>`), by which commands (`get`, `set`, `remove`, `move`) find it.
- **Server:** the process that serves a project's pages to the browser and its events to agents.
  Each project runs its own (`workpad serve`).
- **Shared server:** one server for several projects, set up in a machine config. Not used on this
  machine.
- **Root:** the folders a config in `~/.config/workpad/` names, whose projects a shared server
  serves. Nothing else is called root.
- **Remote:** another machine's server, reached over ssh. Only a shared server shows remotes.
- **Overview:** the server's root page, with a card for each page.

## The reader and their answers

- **Reader:** the person reading the pages in the browser.
- **Agent:** a program writing pages and handling answers, such as a Claude Code session. It is known
  by its id (`--agent`, `WORKPAD_AGENT`, or its plugin's session).
- **Event:** one line in the project's `events.ndjson`: an answer, a chat message, a tick, a
  subscription. Everything that happens on a page is an event.
- **Answer:** an event the reader sent: a form's Send, a chat message, a comment.
- **Open (question):** a form the reader hasn't answered, settled or had held.
- **Parked:** a form written `parked`: an idea set aside, folded to its bar, waiting for no one
  until the reader starts or unparks it.
- **Settled:** a form that no longer waits for the reader, because it was decided elsewhere (a chat,
  the design moving on). `workpad settle`, or the reader's Settle in its chat.
- **Held:** a form that waits on something else, not on the reader. `workpad hold`.
- **Received:** an answer some agent has taken: a listen or a channel handed it out. Until then it is
  **not received**, and the page and `status` say so.
- **Handled:** an answer the agent is done with: it replied in its chat, or ran `workpad handled`.
  Received is not handled: a received answer is still reminded of until it's handled.

## Agents and pages

- **Follow** (be **subscribed** to): a mark in the log saying a page is this agent's to see to. It
  lasts until it is undone, whether or not the agent is running. `new`, `show`, `check`, `set` (on a
  page nobody follows) and `listen --page` write it. Following decides whose a page's answers are;
  it delivers nothing.
- **Listen:** a process running now that takes a page's answers as they come and marks them
  received: `workpad listen`, or the session's channel. It ends when the process ends. Listening on a
  page with `--page` also follows it; following doesn't start a listen.
- **Channel:** a listen built into an agent program by its plugin (the Claude Code plugin), which
  pushes answers into the session as messages. A **confirmed** channel has passed `workpad agent
  ping`.
- **Hear:** what reaches an agent, by its subscriptions and its **role** (a config entry that says
  which pages an agent of that kind hears, such as every page, `*`). Hearing **from then on** means
  only events after the agent joined, not what another follower received before.
- **Dot (presence):** the mark on a page's bar. Green: an agent that follows the page listens there.
  Warning colour: the page has followers and none of them listens, so answers wait unreceived.

## Work in progress

- **Task list:** a long-running piece of work, shown live: a plan of steps (`task new`), notes
  (`task log`), steps done (`task tick`), and an end (`task done`, `task failed`). It shows as a card
  in its page's corner, a line on its overview card, a docked window, and `::task{id page}` in a page's
  text.
- **Step:** one line of a task list's plan. It's done when it's ticked; the first one not ticked is
  the current step.
- **Docked window:** a task list's or chat's window held beside the page (`?dock=task:<id>`).

## Words not used

- **Board:** not a workpad word. Say what is meant: the **overview**, a **project**, or a **server**
  (another machine's: a **remote**).
- **Entry:** root's old name. Say root.
- **Unanswered**, **waiting** (of a form): say **open**.
- **Pending**, **unreceived**, "waiting for an agent": say **not received**.
- **Decided** (of an answer): say **handled**.
