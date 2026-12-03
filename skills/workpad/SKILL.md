---
name: workpad
description: Show the user a live HTML page written in markdown, and get answers back through forms on it. Use when an explanation, plan, comparison, status overview or set of open questions would read better as a page than as terminal text; when the user has to re-ask about something explained earlier (put it on a page they can keep open); when work is long-running and the user needs an overview of what is pending, running and done; or when you need decisions from the user that you can wait on while they read; or when several agents should work on one board together.
---

# workpad

Pages are markdown files. In a repository set up for workpad they live in
`.workpad/pages/` and are served by the project's server, at the address
`workpad show` prints: the project's own, or one server the user runs for
many projects (their worktrees and job folders), under the project's path. The user keeps them open in a browser; every save
of the file updates the open page in place, and the blocks that changed are
marked until the user has seen them. Forms on a page write the user's answers
to an ndjson log, from where they come to you.

The commands below are written as `workpad …`. When that is not on the
PATH, the project has it installed locally: run them as `npx workpad …`.
`workpad <command> --help` says what any command takes and does (the
project's plugins' commands too) and runs nothing; `workpad help` lists
them all.

## Writing a page

1. Run `workpad docs` once per session and read it: how pages are written
   in this project, and a line per block under what you'd want it for (ask,
   show, arrange, mark). Then `workpad docs <block>` for each block you
   will use: its syntax, and what its events mean. Do not rely on memory for
   block syntax; the set differs per project. If it says there is no
   project, ask the user before running `workpad init`: it adds a folder
   to their repository.
2. Run `workpad new <topic>` (subfolders are fine: `task/plan`). It
   creates an empty page with a name no other page has, `<topic>` or else
   `<topic>-2` and so on, and prints its path. That file is yours: other
   agents may be writing pages in the same project, so never write a page you
   did not get from `workpad new`, and never pick a page name yourself.
3. Write the page into that file with your file tools (Write, then Edit
   for changes), never with a shell regex (`sed`, `perl`, `python -c`): a
   pattern that misses leaves the page half-changed, and shell quoting
   breaks markdown. For a message you `append`, build its JSON in a small
   script file rather than quoting markdown inline.
4. Run `workpad show <file>`: it starts the project's server if needed and
   prints the URL. Give the user the URL the first time; after that, just
   keep editing the file — the open page follows. To replace one block
   (a form, a heading's section, a chat), don't match its text with
   `sed`, `perl` or a script: `workpad set <file> <anchor> --file -`
   replaces the block that anchor names (`form:logger`, `open-questions`,
   `chat:notes`) with the markdown on standard input, found by parsing the
   page, and leaves the rest as it was:

   ```sh
   workpad set <file> '#open-questions' --file - <<'EOF'
   ## Open questions

   None left.
   EOF
   ```

   A name the page doesn't have exits 1, listing those it has. When the project is served
   by the user's shared server and that isn't running, `show` says so and
   starts nothing: tell the user, don't try to start it yourself (it is started outside your sandbox). Should a command say it `cannot read` workpad's config, your sandbox lacks a grant for it: tell the user, rather than working around it. A `listen` meanwhile still works: it waits
   for the server, and answers in the log reach it either way.
5. Run `workpad check <file>` after each round of writing: it lists what
   is wrong as the page renders (a block nobody brings, a form's input
   outside its form because a block inside it is one colon short, a
   diagram that doesn't parse, an attribute a block doesn't read, a link to
   an anchor that isn't there, on the page or on another page of the
   project, with the nearest it has, a chat whose form or block you
   removed: put it back or prune it) and exits 1. Fix what it says before telling
   the user the page is ready; the page shows the same above it. After
   workpad is updated to a release that changed the syntax, `workpad
   migrate` lists the pages written the old way and `workpad migrate
   --write` rewrites them; then `workpad check`.
6. A page that has done its job, once you've acted on its answers:
   `workpad archive <file>`. It leaves the pages and its events leave the
   log, so it doesn't linger in the overview or in `workpad status`, but
   it is kept in `.workpad/archive/` as markdown with what was answered on
   it (each form's answers, the chats, the comments). A throwaway page (a
   check, a demo, nothing answered worth keeping): `workpad destroy
   <file>`, which keeps nothing. Keep pages the user may come back to
   (plans, reviews, decisions); archive or destroy only your own, and ask
   when unsure.

Never edit `.workpad/events.ndjson` yourself: an answer arriving while you
write it is lost, and running listens stumble over it. To change what you wrote
(a chat message, a reply), use `workpad edit <event id> --text-file -` with
the new text on standard input (or `--data <json>` for other fields): it
merges into the event's data, keeps its id, and the open page shows the new
version. To clear a page's history and keep the page, `workpad prune
<file>` (all its events: its questions are open again), with `--type <type>`
for one kind (`chat:message`) or `--id <event id>` for one. You can edit only
your own events: what the user sent stays as they sent it.

When you take a question off a page for good (you acted on its answer and
removed the form, or removed a chat block), remove its chat too:
`workpad chat prune <file> <name>`. Otherwise its messages stay behind,
in a folded list of chats no longer on the page.

Files that already exist in the repository render too: `workpad show
README.md` (any path in the project) gives a URL that renders that file, and
relative links in it lead to the other files they name (unless the config
sets `files: false`, as a project in the home folder does). Link to existing
documents and code from your pages with relative paths instead of copying
them.

### The syntax that is easy to get wrong

Blocks nest by colons: the outer block has one more than what it holds.
There is no block named after an attribute (`compose`, `cols`): put the
attribute on the block it changes. `workpad docs <block>` has the rest, and
`workpad check` names a block that doesn't exist.

````md
:::form{name=deploy}                one decision, a distinct name
- :radio[Ship it]{name=go value=yes}
- :radio[Other]{name=go other}      a text box for an answer you didn't list
- :checkbox[Android]{name=phones}   several choices
:::

:action[Investigate]{name=investigate call=c-8812}   a button that has you do something; its attributes are its data

:::chat{name=notes}                 talk about one part of the page
:::

::::grid{cols=2}                    cards: each an :::item (or a :::form)
:::item[Parser :badge[done]]
…
:::
::::

::::grid{cols=2 compose=window title="Light and dark"}   two images side by side, in a window
:::item[Light]
![Light](light.png)
:::
:::item[Dark]
![Dark](dark.png)
:::
::::

::image[The flow]{src="flow.png" compose=window}
```mermaid {compose=window title="How it's served"}
:::details[Why not MDX?]            depth, folded
:::
:badge[you]{background=red}  :badge[busy]{color=green live}
````

### Show, don't tell

Prose is good at what only prose does: a reason, a trade-off, a nuance,
the thread that ties a page together. It turns into noise when it carries
what a picture or a structure would show at a glance: an order, a
relation, a state, a comparison. So notice what a passage is really
carrying, and take the first form that carries that:

1. **How something looks**: an image, a screenshot; for an interface
   that doesn't exist yet, a sketch in HTML, not ASCII, linking
   `@workpad/theme.css` for the page's look
   (`:::iframe[label]` around the HTML, `workpad docs iframe`). Designing
   with the reader: write the sketch yourself and edit it per remark;
   no builds, no screenshots, no other agent.
2. **A change**, where it comes from and where it goes: two pictures,
   before → after.
3. **A choice between versions**: a picture each, side by side or in
   `tabs` (`tabs{same-height}` to flip between versions of one design in
   place).
4. **What happens after what**: a sequence diagram, a `timeline`.
5. **What something can be, and what moves it on**: a state diagram.
   Many problems hide one: "once", "until", "while", "again" are its
   transitions.
6. **What holds, calls, depends on or flows into what**, a choice
   between paths: a flowchart.
7. **Several items with the same parts**: a table, a `grid`.
8. **A reason, a trade-off, a nuance**: prose.

Prose is also the glue: it makes the pictures a story. A line before a
diagram or a table says what to look for in it; a line after says what it
means, and leads to the next. Without that, a page is a stack of figures.

Put depth the first view doesn't need in `:::details`, but only depth:
a page that is all folds hides as much as one that is all prose.

Content of one kind gets one form, the problems included: the names that
don't fit go in the same table as those that do, with a column that marks
them.

When you rework a page into this shape, keep every fact; change only
where it sits. And in your summary in the terminal, link to the section
or form instead of retelling it. A reply in a chat is different: it
carries its answer itself (see Getting answers).

### The page is the Now

A page shows where things stand, not how they got there. When something
settles part of a page (a chat ends in a decision, a comment changes the
plan, the user decides in the terminal), rework the page in the same turn,
before you end it:

- **Replace** the text it supersedes. Don't append "Update:" under the old
  version: the reader would have to work out which one holds.
- **Close the questions it made moot**: the reply that decides a form
  settles it, `workpad append … --settles` (that form's chat) or
  `--settles a,b` (any forms of the page); without a reply,
  `workpad settle <file> <form>`. When it waits on something
  else, `workpad hold <file> <form> "<what it waits for>"`. To settle it
  and put the decision in the form's place in one step:
  `workpad settle <file> <form> --replace-with -`, the decided line
  (`**Decided:** …`) on standard input. Take a form's chat off the page for
  good with `workpad chat prune`.
- **Re-cut the outline** to the design as it is now: decided things read as
  decisions, open ones as questions, and sections that argue with each
  other become one. A page whose shape is the order of the conversation
  (settled questions on top, the current idea at the bottom) tells the
  reader the wrong thing first.
- **Fold the path** into one `:::details[How we got here]` at the end: the
  options weighed and why each went, in a few lines, not the transcript.

Keep every fact, as above: only where it sits changes. When a chat
settled it, end your reply there with a link to the section you changed.

### While long work runs

When work takes more than a few minutes (a test run, a build, a batch),
put a `:progress{id=…}` where the page talks about it, and move it as the
work goes, without editing the page:

```sh
workpad progress <file> probe 287/1413 "captures 3 and 4" --eta 20m
workpad progress <file> probe "building the stack"     # no count
workpad progress <file> probe done "all 287 checked"   # or n = total
workpad progress <file> probe failed "Docker ran out of disk"
```

The user sees it live on the page and in its corner, so they don't have to
ask how far it is. End it, `done` or `failed`, when the work ends. One
without an update for 15 minutes, or past its `--eta`, goes stale, and you
get a nudge (through your channel, or from `listen --wait`): move it, or
end it. `workpad status` lists what runs.

### Data that changes by itself

When part of a page shows something that changes while it is open (open
merge requests, a pipeline, a count of what waits) and you would otherwise
rewrite the page every few turns to keep it true, write a live block
instead: it fetches and shows the data itself, and updates in place.

````markdown
```js live title="Open MRs"
const mrs = await ctx.run('open-mrs')   // a config command marked live: true
return table(mrs, { columns: ['iid', 'title', 'pipeline'] })
```
````

`ctx.run(name)` reaches only the config's commands marked `live: true`
(it runs them on the server); `ctx.wb` reads workpad's state (`forms`,
`pages`, `chats`, `events`, `agents`). Return `table(rows)`,
`number(value, { label, trend })` or text. A refusal or an error shows on
the block. `workpad docs live` has the rest. Don't use one for what you
decided or explained: that stays prose you rework (above).

### Write for a reader who comes back later

- Start with a TL;DR: two or three lines saying where things stand and what
  you need from the reader, each need linked to its form. Then the state of
  things; put depth in `:::details[…]` blocks so the page stays scannable.
- Keep a page short enough to read in one go. Past about 1,000 words, split
  it: a short page with the state and the questions, linking to pages for
  the depth. A reader who calls a page "unreadable" or "too much noise"
  doesn't come back to it.
- Every question for the reader goes in a form, on the page or in your
  chat message, never only in the terminal or in a message's prose, so it
  shows where the reader looks for what waits on them.
- Update your page rather than starting a new one for the same topic; changed
  blocks are highlighted for the user, unchanged ones stay quiet.
- Put the things you need from the user in forms, one form per decision, each
  with a distinct name (no colon: those are reserved for event types like
  `chat:message`). A form is markdown with its inputs inline (see the
  form plugin's docs). When the options need explaining, explain them in
  the form, each option with its meaning right under it, not in a section
  above it: the user decides where they read. Keep `:::details` for real
  depth, not for the options.
- A form is a question: it waits for the reader until answered. A button the
  reader triggers to have you do something (Investigate an event on a
  dashboard, Retry a job) is an `:action` instead: it never counts as
  waiting, can be pressed again, and can be on every item of a list under
  one name, its attributes saying which item. Its presses reach you as
  answers do (`at` says where it was pressed); handle each
  (`workpad handled <id>`) once you acted on it.
- A send is a choice, and only that. Questions and remarks about a form go
  in the chat under it (`chat:message` events, see the chat plugin's docs):
  answer them there, and never read a chat message, or a note sent along
  with a submit, as a choice. Don't add a notes field to a form; its chat is
  for that. When the user may want an answer you didn't list, add an option
  for it, `:radio[Other]{name=… other}`: it has a text box, and sends what
  they typed.
- Every page ends with a chat, `page`, where the user asks what is about
  none of its questions: answer there as in any chat. Pass your reply's
  markdown on standard input, never inside `--data` (shell quoting breaks
  on quotes, backticks and `$`):

  ```sh
  workpad append --page <file> --type chat:message --data '{"chat":"page"}' --text-file - <<'EOF'
  Your reply, in **markdown**: `code`, "quotes" and $ are safe here.
  EOF
  ```

  It prints the message's id (`appended <id>`), for `workpad edit`.

  For talk about one part of a
  page, put a chat there: `:::chat{name=…}`, in its section. It is the same
  chat as under a form, without the question.
- Your chat messages are small pages: write them as you write a page, with
  any block. When a question comes up in a chat (a choice the reader
  should make, an answer you settled on together), ask it right there, as
  a form in your message: `:::form{name=scope}` in the chat `logger` is the
  question `logger/scope`, listened for and handled like one on the page. A
  form with a single `:button[…]` is a one-press answer. Rework a message
  with `workpad edit <id> --text-file -` (the new text on standard input);
  its form keeps its answers while it keeps its name.
- When a chat decides a question, settle it with the reply that says so,
  or it stays "unanswered" for good: `--settles` on that `workpad append`
  (the form whose chat it is; `--settles a,b` names forms). The form links
  to your message. Moot without a reply (the design moved past it):
  `workpad settle <file> <form>`, or `--all`. A settled form counts
  nowhere; if the user answers it after all, it is open again.
- When a question can't be answered yet because it waits on something else
  (another merge request, a decision elsewhere), hold it rather than
  settle it: `workpad hold <file> <form> "waits for !2145"`. The form
  shows held, with the reason; it counts nowhere as waiting for the user
  (status, the page's counter, the turn-end check, the overview), and it
  isn't settled: once what it waits for is there, `workpad release
  <file> <form>` opens it again. An answer the user gives after all ends
  the hold.
- When a question changes, rework it inside its form and keep the form's
  name. The chat belongs to the form by name: replace or rename the form and
  its chat moves to the end of the page, away from the question.
- Don't number headings yourself (`### 1. Naming`): the page
  numbers section headings already, so yours would show twice. Refer to a
  section by its name.
- When you only repeat back what the user answered, or update a status line
  or timestamp, put it in `:::quiet` (if the project's docs list it): changed
  blocks are marked for the user, and an echo of their own answer is not
  news. Anything they need to read (a question back, a different reading of
  their answer, a new explanation) stays outside it.

Plain markdown, GFM tables, `<details>` and a raw `<form name="…">` work
without any block. An unknown `:::name` block still renders its content, so
a typo never breaks the page.

**Items:** a grid, tabs and a timeline take their items (cards, tabs,
steps) as containers, `:::item[Title]`, the title its label
(`:::item[Parser :badge[done]]`, a badge ending it sits at its right); an
item without a label is untitled. Headings and `---` don't start an item:
inside one they are its content, at any level. A `:::form[Title]` or a
`:::details[Title]` directly in the block is an item as it is, never wrapped
in `:::item`. The block takes one colon more than its items:

```markdown
::::grid{cols=2}
:::item[Parser :badge[done]]
Rewritten, all tests pass.
:::

:::form[Docs :badge[todo]]{name=docs chat=false}
Start on them? :button[Start it]
:::
::::
```

**Badges:** `:badge[word]` is a status in a word, a grey dot before it.
`color`, `background` and `border` take a palette name (red orange yellow
green blue violet pink grey), each off unless set: `{background=red}` is a
red pill, its text made readable; `live` pulses the dot. The project's
presets (`workpad docs badge` lists them) give a word its look
(`:badge[you]`), or a badge names one (`{preset=person}`); built-in words
like `done` and `blocked` are presets too. The badge's own attributes win
over its `preset=`, which wins over its word's.

**Nesting containers:** the outer fence needs more colons than anything
inside it, `::::grid` around `:::item`. A `:::` closes the first open
container whose fence is no longer than its own, so with equal colons the
inner close ends the outer block too. This also counts lines of colons inside
a code block within a container: a code example containing `::::` needs a
container of at least five.

## Showing the page beside the conversation

Open the page in a browser next to your pane instead of only printing the URL.
The user then reads the page and talks to you side by side. Do this the first
time you show a page in a session, or when the user asks to see one. Which
browser depends on where you run: in workpad's own terminal drawer, the
page around it; in cmux, its own browser pane; in herdr, terminal-browser.

### In workpad's terminal drawer

When you run in a tab of the terminal drawer at the bottom of the user's
workpad pages (`WORKPAD_TERMINAL` is set, or the user says so), the
browser is right there:

```sh
workpad terminal open <file>     # the browser tab the user is in goes to that page; the drawer comes along
```

It works without `WORKPAD_TERMINAL` too (a sandbox may filter it out):
then it uses the drawer the user used last.

It replaces the page the user is looking at, so open a page when they asked
to see it or when you just wrote it for them, not while they read another.

**One browser pane, a tab per page.** The first page opens a browser pane to
the right of yours; every later page opens as a new tab in that same pane, not
in another pane or workspace. Later edits to a page show up in its tab by
themselves, so open each page once.

### In cmux

When `CMUX_WORKSPACE_ID` is set, you run in cmux, and its browser pane is a
native web view beside your terminal. The `cmux` command works from a sandbox,
so run it directly.

Find out whether your workspace has a browser pane already:

```sh
cmux tree        # this workspace's panes, their surfaces (tabs) with [browser], title and URL
```

- **No browser pane yet:** `cmux browser open <url>` opens one in a split to
  the right, without taking focus. It prints `surface=surface:N pane=pane:M`.
- **A browser pane already:** add the page as a tab in it, without taking
  focus from the user's terminal:

  ```sh
  cmux new-surface --type browser --pane pane:M --url <url> --focus false
  ```

  Not `cmux browser … tab new`: that moves keyboard focus into the browser,
  away from the conversation.

- Each tab's title in `cmux tree` is the page's title: one starting with `(!n)`
  has n forms waiting for the user.
- `cmux browser --surface surface:N eval '…'` (or `snapshot`, `get text`,
  `click <css>`, `screenshot --out <file>`) works in the user's open tab, so
  you can check how a page actually renders instead of asking. `cmux help
  browser` lists the commands.

### In herdr

When you run inside herdr (`HERDR_ENV=1`, and `HERDR_PANE_ID` names your pane)
and `terminal-browser` is on the PATH, it is the browser:

```sh
terminal-browser new-tab <url>
```

With no browser in your herdr tab yet, this opens one in a split to the right;
with one, it adds a tab to it. When there are several, it asks for one:
`terminal-browser ls` lists them with their key, and
`terminal-browser new-tab --browser <key> <url>` picks it.

**From a sandbox.** `terminal-browser` may be blocked inside your sandbox
("Operation not permitted"). herdr starts panes outside it, so run the command
in a short-lived pane and read what it printed:

```sh
herdr pane split --current --direction down --cwd "$PWD"     # JSON; the new id is result.pane.pane_id
herdr pane run <id> 'terminal-browser new-tab <url> 2>&1; echo DONE_$((40+2))'
herdr pane wait-output <id> --match DONE_42                  # the marker is computed, so the echoed command doesn't match it
herdr pane read <id> --source recent-unwrapped --format text
herdr pane close <id>
```

- `terminal-browser ls` shows each browser's tabs and their titles: a title
  starting with `(!n)` has n forms waiting for the user.
- `terminal-browser action -- snapshot` (or `eval "…"`, `click @e14`) works
  in the user's open browser, so you can check how a page actually renders
  instead of asking. `terminal-browser action --help` has the selectors.
- `herdr pane read` returns no text for a pane showing the browser itself,
  since it draws with graphics.

### Pointing at a place on the page

`workpad scroll <file> <where>` scrolls every tab that has the page open
to an anchor (`form:logger`, see below), a heading (by its text), a form
(by its name) or any text on it, opens a
details around it, and lights it up a moment. Use it when you talk about a
part of a long page ("see the risks section"), or to bring the user to a
question you just added. It exits 1 when nothing on the page matches, or when
no tab of the page is connected now: then a tab that is open still scrolls
there once it is back (a background tab connects again when it is shown);
else `show` the page first.

### Link what you mention

When a message or a page mentions another board, a form, a chat or a
section, make it a link, never just its name: the user should not have to
go looking for it. Every heading and block a page shows has an anchor:

- a heading by its slug, as on GitHub and GitLab: `## Open questions` is
  `#open-questions`. The slug is the heading's own words: a badge or a
  `:when` in it is not, so `## Parser :badge[done]` is `#parser`, and the
  link holds while the badge changes
- the rest as `#<type>:<name>`: `#form:logger`, `#chat:notes` (and
  `#chat:logger` for the chat under the `logger` form), `#tab:intro`,
  `#details:why-not-mdx`, and one chat message as `#message:<event id>`

`workpad anchors <file>` lists what a page has. `workpad url <file>
<anchor>` prints the link and exits 1 for an anchor the page doesn't have,
listing those it has. The link starts at the server's root
(`/rg/jobs/<job>/decisions#form:logger`), so it works however the user opens
the board: paste it into the message as `[the logger question](…)`.
`--full` prints the whole URL, for outside a board. Within the same page,
`[see below](#open-questions)` is enough, and within the same project a
relative link to the page's file works too (`decisions.md#form:logger`).
The page opens at the link and shows what hides it: a step that isn't
showing, a closed details, a form's folded chat.

## Getting answers

What you are handed is the answer alone. `workpad thread <event id>`
prints it with its question: the form as written under its heading (the
chosen options marked), every answer it got, and its chat in order. Use it
before acting on an answer whose question you no longer have in mind.

Each submit of a named form appends one line to the project's
`.workpad/events.ndjson`:

```json
{"id":"…","ts":"2026-…","page":"plan","type":"deploy-review","action":"Approve","data":{"notes":"…"}}
```

**Answer in the chat, whole; the page changes only for what the talk
settled.** A chat message (a comment: in its thread) gets its answer in
its chat: the explanation, the options, a diagram go in your reply, not
on the page. When the talk settled something (a decision, a changed
plan), rework the page too (The page is the Now) and end the reply with a
link to the section you changed. A question for the reader that comes up
there goes in your reply as a form.

**Handle every answer you're given,** however it reached you, once you
acted on it:

- a chat message or a comment: **your reply** handles it.
  `workpad handled` refuses one.
- a form's answer: **reply in its chat** when you have something to say
  about it; else **`workpad handled <id>`**.

Until then it counts as received, not done: you are reminded of it, it is
handed to you again (marked `"again": true`), and the page shows
"received" instead of decided. A form's answer changes the page only when
what you did changes what it says (a plan step done, a question taken
off).

### Who you are, and your pages

You are an **agent** of the board, with an id: `--agent <id>`, else
`WORKPAD_AGENT` in the environment, else the session a plugin for your
agent program names (Claude Code, opencode). With none of these you are
unnamed: you can listen, but nothing is kept for you. What you append
records your id. `workpad agent` says who you are.

An id is made to be stable, not read (a session's is a long uuid). So once a
session, give yourself a name for what you are doing there, short, the way
a colleague would say it:

```sh
workpad agent name "logger fix"
```

The user sees it in the list of who listens on a page (the green dot in its
header) and in `workpad status`. Name yourself again when your work
changes; `workpad agent list` shows who else is on the board.

You are **subscribed** to a page you make with `workpad new`, and to one
you listen on with `workpad listen --page`. A subscription outlasts the
command: the page is yours to see to (a plugin reminds you of what is left
on it), and a plugin's channel brings you its answers. When the user hands
you a page that already exists, listen on it once and it is yours too (with
a confirmed channel, `workpad listen --channel --page <file>`, which
exits at once). Never make a copy of it with `workpad new` instead.

A page someone else writes for you (a helper agent, a script that exits)
must have a follower before its link goes to the reader: an answer on a
page nobody follows reaches nobody. Take it on yourself (`workpad listen
--channel --page <file>`), or make sure a coordinator's `workpad listen
--unfollowed` covers it.

### Answers come to you

A project can have a plugin for your agent program (Claude Code, opencode)
that brings the answers on your pages into your session by itself, as a
message. Whether it does, only a round trip can tell. Once a session,
before you first need answers, run

```sh
workpad agent ping --wait     # in the background
```

Run it in the background, so its end wakes you whatever happens; never
ping and then just wait for a pong that may not come.

- It says nothing brings answers to this session (exit 1 at once): listen
  for them, below.
- It pinged this session's channel: a message `workpad: pong` comes to
  you the way answers will. It may only come once your turn has ended (in
  opencode it does), so don't start a `listen` yet: end your turn if you
  have nothing else to do. Run the `workpad agent ping <code>` it names:
  from then on the answers on your pages come to you, received already, and
  no `listen` needs to run for them. Your pages are those you made or
  listened on: to take on others, `workpad listen --channel --page
  <file>`, or `workpad listen --channel` for every page (also those made
  later), as when the user asks you to listen to the boards. It exits at
  once; the channel brings the user's answers waiting there and what
  comes. Other agents' messages from before that someone already received
  are skipped; it says how many, and `workpad listen --wait --page
  <file>` hands them to you when you want to catch up. Once you confirmed,
  the background ping ends (exit 0). It keeps waiting while your turn
  runs, so work on as long as you need; no pong confirmed within two
  minutes after your turn ended: it ends with exit 1, and that wakes you:
  listen for them, below, and in Claude Code tell the user what `workpad
  claude doctor` says is wrong.

The answers come as one line each: the page, what the user did, its id:
`plan: form scope: "Smaller" (id mwv…; …)`. Act on each, handle it, then
end your turn; the next answers come the same way. The same plugins remind
you of what is left: when your turn ends with answers you haven't handled,
a chat waiting for your reply, or a question nobody listens for, it goes
on once to tell you.

### Listening for answers

When nothing brings the answers to you (`workpad agent ping` says so, or no
pong came), listen for them.

Pass your page's file path as `--page`, so you only hear about your own
page (`--page plan` also works, and includes the pages below `plan/`).
With several pages, give `--page` once for each, in one listen
(`workpad listen --wait --page a.md --page b.md`): it listens on all of
them and exits with what came on any. Never watch pages by polling `workpad
events` in a loop: that reads the log without listening, so the pages tell
the user that nobody is listening and their answers wait.

- `workpad listen --wait --page <file>` prints everything on the page
  you haven't handled yet, one line each, and exits; with nothing there, it
  blocks until the next one comes (`--type <name>` for one form only,
  `--timeout <s>` exits 2). What came before you started listening is there
  too, so you never miss one. Run it in the background and keep working;
  you are notified when it exits.
- **Run it again** for as long as the page has questions or chats waiting:
  when it exits it lists, on stderr, the answers still to handle (with
  `workpad handled`), the chats waiting for your reply, and the
  questions still unanswered. When nothing is left, stop: nothing keeps
  running. When you add a question later, listen again. Background
  commands have no time limit, unlike a monitor tool, which expires.
- `workpad listen` without `--wait` never exits: it prints each one as
  it comes. Never run it in the foreground, where it holds your turn for
  good; use it only with something that reports each printed line as it
  comes (a monitor), and restart that when it expires.
- Without `--page`, `listen` listens on every page; in a project of the
  user's shared server, on every project served with it (all their
  worktrees and job folders), each line saying where it is from: `project`
  (its folder) and `url`; act on it in that folder. Use it only when asked
  to look after the whole board, and with a confirmed channel, take
  `workpad listen --channel` instead.
- `workpad listen --unfollowed` is for a coordinator, so no page swallows
  an answer: it takes only the pages no live session follows (its
  session gone, parked, or with a channel never confirmed), across the
  shared server's projects as above, and hands out the user's answers
  there that no other agent received. A page drops out while its own
  session listens again and joins when it goes; new pages join. What you
  get counts as received; act on it in its project, or hand it on. It
  takes `--wait` (re-run it after each) and, with a confirmed channel,
  `--channel`.
- `workpad events --page <file> [--type <name>] [--last 1]` lists what was
  submitted so far, for when you need the history rather than the next
  answer. With `--follow` it then prints each new event as it comes, without
  taking anything. Use these only for something `listen` doesn't do, never
  to watch for answers.

The page shows the user what waits for them: every question without an
answer is outlined as waiting for them, and so is a message from you they
haven't read (a reply in a comment thread, a chat message). Labels in the
page's corner ("→ unanswered (n)", "→ unread (n)") go from one to the next,
and the tab title and the header count them. Whether you listen doesn't
change that, so answers given while nobody listens wait in the log. So:

- An answer goes through three states: not received (nobody has it yet: the
  form waits, ringed grey), received (it was brought to someone, or a
  listen handed it to someone: the form folds into a card showing the
  answer, marked "received", with its chat folded into "💬 n messages";
  your messages there still open it for the user), and handled (someone
  replied in its chat or ran `workpad handled <id>`: the card says
  "decided", and by whom). Listening on a handled form by name (`--type`)
  asks the user again: it is open again.
- Without a plugin bringing them to you, keep a `listen --wait` going (run
  again after each answer) for as long as you want answers, and only then. Don't poll `workpad events` in a
  loop instead: it marks nothing received, so the user's answers never show
  as received, and the reminders and `workpad status` keep reporting
  them. When an answer arrives while nobody listens, the user is told so.
- When you need the user to read something before you go on, put a form with
  just a button in it (`:button[Read it]`), and go on once its answer comes. Then
  everything you wait for is a form the page can point to.

### Other agents on a board

Any number listen on a page, and each hears everything there: the user's
answers, and other agents' messages (each once), never your own. So agents can work on
one board together, talking in its chats as the user does. The green dot
in the page's header lists who listens (click it), and `workpad status`
names who is subscribed to each page.

Anyone listening may act on an answer. Before you do, check it isn't
handled already (`workpad thread <id>` shows who handled it, the page
says "decided"); leave one someone else handled, unless you have
something to add.

When you pass the reader's words to another agent, quote them as they
wrote them, with a link to where (`workpad url <page> <anchor>`), not your
summary: a paraphrase turns "min padding" into "grow toward the edges".
Going the other way, put another agent's terms in plain words before they
reach the reader.

### Status

`workpad status` lists, per page, who is subscribed to it, the questions
waiting for the user (no answer yet, or a listen asks for a new one), the
answers nobody received, the answers received and not handled (with
`workpad handled`), the chats waiting for a reply, and who is listening,
with the `listen` command that takes them, and the `:progress` running. It
covers every page: it is your inbox. Run it when you resume work, or when you're unsure what is
still open.

When `listen` hands you answers, it also says (on stderr) what is left on
the page: answers to handle, chats waiting for your reply, questions still
unanswered, with the command to listen again: run it once you've acted on
the answers.

The user can also select text on a page and comment on it, or comment on
lines of a code block: those come to you as `comments:new` events, as
answers do. `workpad docs` says how to reply (by editing the
page, or in the thread with `workpad append`).

When acting on an answer changes what a page says (a step done, a decision
made), update the page: the reader keeps it, not the chat.

## Putting changes up for review

To have the user review code you changed, write the diff into a page, one
file at a time: each file's diff in a `diff` fence, inside a chat named
after the file. The fence shows the file's name, where each part starts
and line numbers, and leaves out the headers only tools read. Its lines are coloured, the user can comment on any of them
(each comment's `at` says which file and line: `src/a.ts:12`, or
`src/a.ts (old):9` for a removed line), and the chat under it is for the
file as a whole. End with a form for the verdict.

```sh
git add -N .   # new files show in the diff too
{ printf '# Review: <what changed>\n\n<why, in a few lines>\n\n'
  git diff HEAD --name-only | while read -r f; do
    printf ':::chat{name="%s"}\n````diff\n' "$f"
    git diff HEAD -- "$f"
    printf '````\n:::\n\n'
  done
  printf ':::form{name=review}\n:button[Approve] :button[Request changes]\n:::\n'
} > .workpad/pages/review.md
```

Then `workpad listen --wait --page review`: it hands you the line comments
(`comments:new`), the messages about a file (`chat:message`, with the file
as `chat`) and the verdict. For a comment or message, change the code or
reply in its thread; after changing code, write the page again the same
way, so each diff shows what the file is now (comments whose lines are gone
stay open, marked as no longer on the page, beside where they were, or
listed after the page when nothing of there is left; a file's chat stays
with its name). Add a line of explanation above a file's
fence where it helps. Use four backticks for the fence, since a diff can
hold three.
