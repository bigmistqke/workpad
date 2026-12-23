---
name: workpad
description: Show the user a live HTML pad written in markdown, and get answers back through forms on it. Use when an explanation, plan, comparison, status overview or set of open questions would read better as a pad than as terminal text; when the user has to re-ask about something explained earlier (put it on a pad they can keep open); when work is long-running and the user needs an overview of what is pending, running and done; or when you need decisions from the user that you can wait on while they read; or when several agents should work on one project together.
---

# workpad

Pads are markdown files. In a repository set up for workpad they live in
`.workpad/pages/` and are served by the project's server, at the address
`workpad show` prints: the project's own, or one server the user runs for
many projects (their worktrees and job folders), under the project's path.
The user keeps them open in a browser; every save of the file updates the
open pad in place, and the blocks that changed are marked until the user
has seen them. Forms on a pad write the user's answers to an ndjson log,
from where they come to you.

The commands below are written as `workpad …`. When that is not on the
PATH, run them as `npx workpad …`. `workpad <command> --help` says what any
command takes and does (the project's plugins' commands too) and runs
nothing; `workpad help` lists them all. This skill holds what every pad
needs; the rest is in `workpad docs <topic>`, named where you'd need it.
Another project, without `cd`: `workpad -C <its folder> <command>`
(or `WORKPAD_PROJECT=<its folder>` in your environment). Another machine's
project: `workpad -C <host>:<path> <command>` (`-C mini:~/rg/develop`) runs it
there over ssh; a `--file` of yours goes along as standard input, images in
a message's markdown don't.

## Writing a pad

1. Run `workpad docs` once per session and read it: how pads are written
   in this project, a line per block under what you'd want it for (ask,
   show, arrange, mark), and the topics. Then `workpad docs <block>` for
   each block you will use. Do not rely on memory for block syntax; the set
   differs per project. If it says there is no project, ask the user before
   running `workpad init`: it adds a folder to their repository.
   Then read the example pad for your job (ask, compare, progress,
   review, explain, discuss, act): `examples/.workpad/pages/<job>.md` in
   workpad's repository
   (https://github.com/bigmistqke/workpad/tree/main/examples), a pad an
   agent wrote for real work, with a line before each block on why that
   block.
2. Write the pad in one command: `workpad new <topic> --file -`, its
   markdown on standard input (subfolders are fine: `task/plan`):

   ```sh
   workpad new task/plan --file - <<'EOF'
   # The plan
   …
   EOF
   ```

   It checks the pad as it would render, as `workpad check` does (a block
   nobody brings, a diagram that doesn't parse, a link to an anchor that
   isn't there). With problems it prints them, exits 1 and writes nothing:
   fix them and run it again; the name is still free. Without, it writes
   the pad under a name no other pad has (`task/plan`, `task/plan-2`, …),
   starts the project's server if needed, prints the pad's URL, and makes
   you follow the pad (`you follow <pad>`, on standard error, with what
   brings you its answers: your channel, or the `listen` to run). The
   reader's open tabs show a toast for it. That pad is yours: other agents
   may be writing pads in the same project, so never write a pad you did
   not get from `workpad new`, and never pick a pad name yourself. Refer
   to it by the name in its URL (`task/plan-2`).

   Give the user the URL the first time, opened beside the conversation
   where you can (`workpad docs browser`: workpad's terminal drawer, cmux,
   herdr); after that, just keep changing the pad; `workpad show <pad>`
   prints the URL again. When the project is served by the server of the
   machine config's root and that isn't running, `new` and `show` say so and start
   nothing: tell the user, don't start it yourself (it is started outside
   your sandbox). Should a command say it `cannot read` workpad's config,
   your sandbox lacks a grant: tell the user rather than working around
   it. A `listen` still works meanwhile: it waits for the server.
3. Change the pad by anchor, never by reading or patching its
   file, and never with a shell regex (`sed`, `perl`, `python -c`): a
   pattern that misses leaves the pad half-changed. `workpad anchors
   <file>` lists the blocks (a form, a heading's section, a chat, a named
   block), `workpad get <file> <anchor>` prints one, and these change one,
   leaving the rest byte for byte, the markdown on standard input:

   ```sh
   workpad set <file> '#open-questions' --file - <<'EOF'
   ## Open questions

   None left.
   EOF
   workpad set <file> '#form:logger' --replace 'pino' 'pino or winston'
   workpad add <file> --after '#form:logger' --file -     # or --before, --into a container; none: at the end
   workpad remove <file> '#form:logger'
   workpad move <file> '#form:logger' --before '#open-questions'
   ```

   A name the pad doesn't have exits 1, listing those it has. Taking off a
   form or chat that has answers or messages is refused until you say
   `--drop-answers` or `--keep-answers`.

   A `:::timeline` written as a list has an anchor per step, `#step:<its
   title's slug>` (`- [ ] Server start` is `#step:server-start`). The same
   commands change one step: `add --after '#step:…'` puts in a step (a list
   item) at its depth, `move`, `set` and `remove` take one. `workpad tick
   <file> '#step:…'` ticks its box (`--untick` turns it back), changing the
   markdown and nothing else. Removing a ticked step is refused unless
   `--drop-answers`. A form's choices are never yours to tick: tick refuses
   them.

   For many blocks at once, `anchors`, `get`, `set` and `remove` take a
   selector instead of an anchor, quoted: `form` (every form),
   `'form[name^=start-]'`, `'[parked]'`. `set --replace` changes each
   match and skips (and counts) those without the text; `set --file` on
   several needs `--all`; the pad is written once. `--dry-run` shows the
   diff and writes nothing. `anchors --json` lists blocks for a script.
   To change words inside a block, pipe it through any tool: `workpad
   get <file> '#form:x' | sed '…' | workpad set <file> '#form:x' --file -`.

4. Run `workpad check <file>` after each round of changes: it lists what is
   wrong as the pad renders (a block nobody brings, an input outside its
   form because a block is one colon short, a diagram that doesn't parse,
   an attribute a block doesn't read, a link to an anchor that isn't there,
   a chat whose form you removed: put it back or prune it) and exits 1. Fix
   it before telling the user the pad is ready. Like `new` and `show`, it makes you
   follow the pads you name: a pad you write is a pad you follow.
5. A pad that has done its job, once you've acted on its answers:
   `workpad archive <file>` keeps it in `.workpad/archive/` with what was
   answered on it, out of the overview and `workpad status`. A throwaway
   pad (a check, a demo): `workpad destroy <file>`, which keeps nothing.
   Keep pads the user may come back to (plans, reviews, decisions);
   archive or destroy only your own, and ask when unsure. A pad whose file
   is removed another way (`rm`, a git checkout) is archived by the server
   once it has been gone a minute, and comes back with its answers if its
   file returns by itself; one you make with `workpad new` under that name
   starts empty. To move or
   rename a pad, `workpad mv <pad> <new pad>`, never `git mv` or `mv`:
   only `workpad mv` takes its comments, chats and answers along.

Never edit `.workpad/events.ndjson` yourself: an answer arriving while you
write is lost, and running listens stumble over it. To change your own
event (a chat message, a reply), `workpad edit <event id> --text-file -`
with the new text on standard input (`--data <json>` for other fields): it
keeps its id, and the open pad shows the new version. What the user sent
stays as they sent it. To clear a pad's history, `workpad prune <file>`
(its questions are open again), `--type <type>` for one kind or `--id <event
id>` for one. When you take a form or a chat off a pad for good, remove its
chat too, `workpad chat prune <file> <name>`, or it stays listed after the
pad, its unread messages counted.

Files in the repository render too (`workpad show README.md`, unless the
config sets `files: false`): link to existing documents and code with
relative paths instead of copying them. Credential files (`.env`, `*.pem`,
`id_rsa`…) and what a symlink leads to outside the project never are.

### The syntax that is easy to get wrong

Blocks nest by colons: the outer block has one more than what it holds, and
a `:::` closes the first open container whose fence is no longer than its
own, so with equal colons the inner close ends the outer block too. This
counts lines of colons inside a code block too: a code example containing
`::::` needs a container of at least five. There is no block named after an
attribute (`compose`, `cols`): put the attribute on the block it changes.

````md
:::form[Ship the new header this week?]{name=deploy}   one decision: its question as its label, a distinct name
- :radio[Ship it]{name=go recommended}   each option a list item; it sends its own label
  What shipping means, right under it.
- :radio[Hold it]{name=go}
- :radio[Other]{name=go other}      a text box for an answer you didn't list
- :checkbox[Android]{name=phones}   several choices
- ( ) Ship it                      in a form a list item is a choice too: ( ) radio, [ ] checkbox, (x)/[x] preselects; :radio for recommended, other or value
:::

:action[Investigate]{name=investigate call=c-8812}   a button that has you do something; its attributes are its data

:::chat{name=notes}                 talk about one part of the pad
:::

::::grid{cols=2}                    cards: each an :::item (or a :::form); tabs, timeline and columns too
:::item[Parser :badge[done]]
…
:::
::::

::::columns{width=300 height=70vh}  columns side by side, kanban-style: a column per :::item (or :::form); height: the row's, each column scrolls
:::item[Parser :badge[done]]
…
:::
::::

::image[The flow]{src="flow.png" compose=window}   compose=window: in a window, on any block
```mermaid {compose=window title="How it's served"}
:::details[Why not MDX?]            depth, folded
:::
:badge[you]{background=red}  :badge[busy]{color=green live}
````

Items and their labels: `workpad docs grid`; badge colours and presets:
`workpad docs badge`. Plain markdown and GFM tables work without any
block, and an unknown `:::name` block still renders its content, so a typo
never breaks the pad. Raw HTML does not run: it shows as the text it is,
on a pad and in a message. Write the block instead (`:::details[…]` for
`<details>`, `:::form` for a form, `::image{src}` or `![](…)` for
`<img>`), and HTML meant to run as a `:::iframe` sketch; `workpad check`
names each raw tag and what to write. A `<` meant as text is `\<`. Links
and images go to http(s), mailto or the server's own addresses only.

**Heights, flex-style.** Leave `height` out almost always: a block without
one is as tall as its content (a sketch as tall as what it draws, a picture
at most the screen's height). A `height` on tabs or a window makes a box
that shares its room: text keeps its size, pictures, diagrams, sketches and
chats take the rest, and the box decides their heights. On a sketch,
`max-height=100vh` keeps it to the screen, scrolling inside past that; a
sketch's own `height` is a fixed frame, for one meant to scroll inside.

### Show, don't tell

Prose is good at what only prose does: a reason, a trade-off, a nuance,
the thread that ties a pad together. It turns into noise when it carries
what a picture or a structure would show at a glance: an order, a
relation, a state, a comparison. So notice what a passage is really
carrying, and take the first form that carries that:

1. **How something looks**: an image, a screenshot; for an interface
   that doesn't exist yet, a sketch in HTML, not ASCII, linking
   `@workpad/theme.css` for the pad's look
   (`:::iframe[label]` around the HTML, `workpad docs iframe`).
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

Prose is also the glue: a line before a diagram or a table says what to
look for in it; a line after says what it means, and leads to the next.
Without that, a pad is a stack of figures. Put depth the first view
doesn't need in `:::details`, but only depth: a pad that is all folds
hides as much as one that is all prose. Content of one kind gets one form,
the problems included: the names that don't fit go in the same table as
those that do, with a column that marks them.

**A form is visual.** A form is an enclosure: it holds one decision's
whole problem space and shows it. Show, don't tell, inside the form,
for any decision that has something to show, not only one about an
interface:

- **The problem first**, above the options: a screenshot of what's wrong,
  a diagram of how it works now, the numbers as a small chart.
- **Then each option, shown**: a sketch per option (as `tabs` inside the
  form, each tab named like its option, clickable where the idea is
  interaction), a diagram per option, a before → after. The reader sees
  each answer, tries it where it moves, then picks it.
- **Words only for what a picture can't show**: the trade-off, the cost,
  one line under each option.

Nothing about the decision lives outside its form: not in a section above
it, not behind a link. A simple choice stays simple: a yes or no, a name,
"start it now" need no picture. A control in a sketch that only plays an
event (the agent replying, a message arriving) says so in its label
(`▶ try it: …`).

What telling instead of showing looks like, and what it should be:

| Told | Shown |
|---|---|
| An option that is a paragraph: "Frontend and browser only; can't-reject functions allow-listed (storage writers, error-ignoring native calls); the rest decided one by one, about 100–150" | A short label ("Frontend and browser, with an allow-list"), the numbers of all options as one chart above them, one line under it |
| A question that carries its argument: "void-promises: scope (turning off ignoreVoid flags 204 sites in the frontend, not 13)" | The question alone ("How many promises does the lint rule make us look at?"); the 204 goes in the picture above the options |
| States as bold-labelled lines: "**Moved:** …", "**Settled:** …", "**Running:** …" | A `timeline` or a table with a state column, or a task list for what runs |
| Facts joined by `·`: "15 events · 4 users · Galaxy Tab A … · all Android 7.1.1 · 04:47–08:55" | A table, or badges for the few that matter |
| A flow written with arrows in prose: "`!N` → `#(N+5452)`, GitLab URLs → `#N`" | A table of before and after, or a flowchart |
| Numbers in a fragment: "~5.2% of page loads … 17,123 / 331,999, 2–9 Dec, exact" | A small chart, or a table with a line saying what to see in it |

When you rework a pad into this shape, keep every fact; change only where
it sits. In your summary in the terminal, and in a chat reply about
something on the pad, **link to the section or form** (`[the
options](#form:shape)`) instead of retelling it; a reply carries its
answer itself only when the answer isn't on the pad.

### The pad is the Now

A pad shows where things stand, not how they got there. When something
settles part of a pad (a chat ends in a decision, a comment changes the
plan, the user decides in the terminal), rework the pad in the same turn,
before you end it:

- **Replace** the text it supersedes. Don't append "Update:" under the old
  version: the reader would have to work out which one holds.
- **Close the questions it made moot** (see Settling questions, below).
- **Re-cut the outline** to the design as it is now: decided things read as
  decisions, open ones as questions, and sections that argue with each
  other become one. A pad whose shape is the order of the conversation
  (settled questions on top, the current idea at the bottom) tells the
  reader the wrong thing first.
- **Leave a form that was answered where it is.** It folds into its box by
  itself, with the answer and its chat under it: that box is how the pad
  shows the decision. Rework the text around it to the new state; never
  remove the form or put a callout in its place, which takes the
  reader's own answer and its chat off the pad.
- **Fold the path** into one `:::details[How we got here]` at the end: the
  options weighed and why each went, in a few lines, not the transcript.

When a chat settled it, end your reply there with a link to the section
you changed. The same holds for acting on an answer: when a step is done or
a decision made, the pad says so.

### Task lists: everything that runs on

Every process that runs on while you do other things gets a task list: an
agent you started in the background, a test run, a build, a release, a
wait on something outside. The reader sees at a glance everything that is
running, where, and how far it is, without asking you. It shows as a card
in the corner of its pad and a line on the overview; a click on the card
docks its steps in a window, with the task list's chat under them.

1. **Plan it when you start the process**, on the pad the work is about:
   `workpad task new <file> <id> --file -` takes the steps as JSON,
   `{"title": "<one line>", "description": "<text, optional>", "steps":
   ["<title>", …]}`: the title is what the card shows, a step is a line of
   text with no status, a tick is what does it; markdown is refused. Make each step a real phase, small
   enough to finish within about ten minutes, and keep the last one,
   "Reviewed and merged", for yourself when an agent does the rest.
2. **Log it at once**: `workpad task log <file> <id> "started" --eta 30m`.
   A planned task list shows nowhere until its first log or tick. To show
   it in a pad's text as well (a job's Tasks section), write
   `::task{id=<id> pad=<pad>}`: its window, live; never a `::::timeline`
   copy of its steps.
3. **Move it as you go, never at the end.** A `task log` line the moment
   you start each step, and every few minutes in a long one; one tick per
   command, the moment that step is done, before you start the next (never
   two ticks in one command or one turn): `workpad task tick <file> <id> "<title>" --reflection -`, a line
   each for **Happened:** and **Next:**, with **Why different:** between
   them only when the step didn't go as planned. Several steps ticked
   together afterwards tell the reader nothing while it ran.
4. **End it**: ticking the last step ends it as done; `task done <file> <id>
   "note"` ends it sooner, `task failed` as failed. A stale one (no update
   for 15 minutes) nudges you, and so does one past its ETA.

`workpad task show <file> <id>` prints the list with its ticks; to
re-plan, give `task new` the whole new list as JSON (a ticked step must
stay in it, and stays ticked). Without a plan, log, tick, done and failed exit 1 and write
nothing (`workpad docs task`).

**The one doing the work moves it**, as a CI job posts its own status. When
you hand work to another agent, plan and log its task list yourself, then
put this in its brief, with `-C <your project>` when it works in a
worktree:

```
Track your work on a task list as you go, not at the end:
- when you start a step, every ~5 minutes in a long one, and before any
  command that will run long (a test suite), with an --eta that covers it:
  workpad -C <project> task log <file> <id> "<what you're doing>" --eta 20m
- the moment a step is done, one tick per command, before the next step's log:
  workpad -C <project> task tick <file> <id> "<step title>" --reflection - <<'EOF'
  **Happened:** …
  **Next:** …
  EOF
- if it fails for good: workpad -C <project> task failed <file> <id> "<why>"
Leave "Reviewed and merged" to me.
```

### Write for a reader who comes back later

- Start with a summary: two or three lines right under the title saying
  what the pad is about and where things stand. No "TL;DR:" or other
  label: the pad shows it as the introduction. Leave out what you are
  waiting for ("One question: …", a link to a form): it goes stale as soon
  as it is answered, and the pad's bar and ☰ already show what is open.
- Keep a pad short enough to read in one go. Past about 1,000 words,
  split it: a short pad with the state and the questions, linking to pads
  for the depth.
- Update your pad rather than starting a new one for the same topic.
- Every question for the reader goes in a form, on the pad or in your
  chat message, never only in the terminal or in prose: one form per
  decision, each with a distinct name (no colon: those are reserved for
  event types). Show the problem and each option inside the form (A form
  is visual, above), with what a picture can't say right under each
  option. When the user may want an answer
  you didn't list, add `:radio[Other]{name=… other}`.
- A send is a choice, and only that. Questions and remarks about a form go
  in the chat under it: answer them there, and never read a chat message,
  or a note sent with a submit, as a choice. Don't add a notes field. A
  form can hold more chats, between its prose: `::chat{name=speed}` in the
  form `logger` is the chat `logger/speed` (a bare `::chat` there places the
  form's own); `--settles` from any of them settles the form.
- Say what things are with the syntax, not with formatting: workpad reads
  it, and the bar, ☰, the folded question and the agent all show it.
  - The question is the form's label, `:::form[Which logger do we use?]{name=logger}`,
    a whole question that stands on its own: no "1.", no "Q3", nothing that
    only makes sense next to the form above it. A chat block's label is its
    title too (`::chat[Naming the logger]{name=naming}`).
  - Each option is a list item whose label says the choice in words. It
    sends that label, so leave out `value=`: `value=a` makes the answer read
    "a" in the log, to the agent and on the finished question.
  - Mark the option you'd pick `recommended` (shown, never preselected);
    `checked` preselects and is for defaults, not decisions.
- A button the reader presses to have you do something (Retry a job,
  Investigate an event) is an `:action`, not a form: it never counts as
  waiting, can be pressed again, and can sit on every item of a list under
  one name, its attributes saying which. Handle each press as an answer.
- When you need the user to read something before you go on, a form with
  just a button (`:button[Read it]`), so everything you wait for is a form
  the pad can point to.
- When a question changes, rework it inside its form and keep the form's
  name: the chat belongs to the form by name, and a renamed form's chat
  moves to the end of the pad.
- Don't number headings (`### 1. Naming`): the pad numbers them already.
  Refer to a section by its name.
- An echo of what the user answered, or a status line or timestamp, goes in
  `:::quiet` (if the project's docs list it): changed blocks are marked,
  and an echo of their own answer is not news.

### Chats

Every pad ends with a chat, `pad`, for what is about none of its
questions; for talk about one part, put `:::chat{name=…}` in its section.
A chat's size is its `height`, as CSS means it: none (or `auto`) grows
with its messages, the pad scrolling them, `height=stretch` fills the
view, a length (`24rem`, `60vh`) is that box. A pad that is one conversation ends with
`::chat{name=pad height=stretch}`. Not `expand` or `fill`: they are gone.
Reply with your markdown on standard input, never inside `--data` (shell
quoting breaks on quotes, backticks and `$`); for a long one, build it in a
small script file:

```sh
workpad append --pad <file> --type chat:message --data '{"chat":"pad"}' --text-file - <<'EOF'
Your reply, in **markdown**: `code`, "quotes" and $ are safe here.
EOF
```

It prints `appended <id>`, for `workpad edit`. A line that is status, not
prose (a tool call, a progress line), goes with `--quiet`: it shows in the
chat but is never unread, never marked new, and is no reply. Your messages are small
pads: write them with any block. A message is checked as a pad is
(`workpad new`), a reply in a comment's thread too: one with a problem (a diagram
that doesn't parse, a link to a place the pad doesn't have, raw HTML: a
`<tag>` meant as text is written `\<tag>`) is refused,
its problems printed and nothing appended (exit 1). Fix it and send it
again; `workpad edit` checks a new text the same way. When a question comes up in a chat, ask
it right there, as a form in your message: `:::form{name=scope}` in the
chat `logger` is the question `logger/scope`, handled like one on the pad;
once the reader writes in that chat after it, it is passed over: it no longer
counts for them, and `workpad status` leaves it out, though `workpad settle`
can still name it; a form with a single `:button[…]` is a one-press answer. Editing the
message keeps its form's answers while the form keeps its name.

A picture the reader pastes into a chat arrives as `![](…)` in the text,
with a line `images: /abs/path.png` after it: read that file to see it. To
send one, name the file in your message, `![](shot.png)` (relative to your
working folder, or absolute): `workpad append` uploads it.

### Settling questions

How a decision shows depends on where it was made:

| Where it was decided | What you do | What the pad shows |
|---|---|---|
| The reader answered the form | nothing to the form: reply in its chat, or `workpad handled <id>` | the form folded, their answer in its box |
| In the form's chat | `--settles` on your reply | the form folded, your reply as its answer |
| The question went moot, still open | `workpad settle` (`--replace-with` for a callout in its place) | the box, or the callout |
| Without a form (the terminal, a comment) | a Decided callout | the callout, at the top |

- A reply that decides a form settles it, or it stays "unanswered" for
  good: `--settles` on that `workpad append` (the form whose chat it is;
  `--settles a,b` names forms of the pad). The form folds into a finished
  box with your message as its answer, so make that message say the
  decision first.
- Moot without a reply: `workpad settle <file> <form>` (or `--all`); to put
  the decision in the form's place in one step, `--replace-with -` with
  the decision on standard input, as a callout (below). Only for a form
  nobody answered: `settle` saying a form "isn't open (handled)" means
  the reader answered it, and it stays. A settled form counts nowhere; if
  the user answers it after all, it is open again.
- A decision made without a form (in the terminal, in a comment's thread)
  goes in a success callout titled Decided, so it reads as settled at a
  glance. These sit at the pad's top, after the summary and before the
  `---` that ends it:

  ```md
  Where things stand, and what's left to decide.

  > [!SUCCESS] Decided
  > A form in a chat message counts until you write after it in that chat.

  ---
  ```
- Waiting on something else (another merge request, a decision elsewhere):
  `workpad hold <file> <form> "waits for !2145"`. It shows held, with the
  reason, counts nowhere as waiting, and isn't settled: `workpad release
  <file> <form>` opens it again, and an answer from the user ends the hold.
- An idea set aside for later (a follow-up card with `:button[Start it]`):
  write the form `parked`, `:::form[Title]{name=start-x chat=false parked}`.
  It shows folded to its bar with "● parked", counts nowhere as waiting,
  and the user's press on it reaches you as any answer does.

### Pointing and linking

When a message or a pad mentions another pad, a form, a chat or a
section, make it a link, never just its name. Every heading and block has
an anchor: a heading by its slug, as on GitHub (`## Open questions` is
`#open-questions`; a badge or `:when` in it is not part of it, so
`## Parser :badge[done]` is `#parser`), the rest as `#<type>:<name>`:
`#form:logger`, `#chat:notes` (`#chat:logger` for the chat under the
`logger` form, `#chat:logger/speed` for one written in it), `#tab:intro`, `#details:why-not-mdx`, a chat message as
`#message:<event id>`.

`workpad anchors <file>` lists a pad's anchors. `workpad url <file>
<anchor>` prints the link from the server's address, which works however the
user reaches the server, and exits 1 for an anchor the pad doesn't have;
paste it as `[the logger question](…)`. `--full` prints the whole URL, for
outside the browser. `--dock task:<id>` (or `chat:<name>`) links to the pad
with that window docked, and `workpad show` takes it too. Within a pad, `[see below](#open-questions)` is enough;
within a project, a relative link to the pad's file
(`decisions.md#form:logger`). The pad opens at the link and shows what
hides it (a closed details, a docked chat, a finished question's chat).

`workpad scroll <file> <where>` scrolls the pad's open tabs to an anchor,
a heading, a form or any text and lights it up: to point at a part of a
long pad, or a question you just added. It exits 1 when nothing matches or
no tab is connected (then `show` the pad).

## Getting answers

What you are handed is the answer alone. `workpad thread <event id>`
prints it with its question: the form under its heading (the chosen
options marked), every answer it got, and its chat in order. Use it before
acting on an answer whose question you no longer have in mind.

**Answer in the chat, whole; the pad changes only for what the talk
settled.** A chat message (a comment: in its thread) gets its answer in its
chat: the explanation, the options, a diagram go in your reply, not on the
pad. When the talk settled something, rework the pad too (The pad is
the Now) and end the reply with a link to the section you changed. A
question for the reader that comes up there goes in your reply as a form.
Comments on selected text or code lines come as `comments:new`. A
comment's thread is a chat, `comment-<comment id>`: reply there as in any
chat (`--data '{"chat":"comment-<id>"}'`), with any block, a form too
(`comment-<id>/<form>`, settled with `--settles` as any). `workpad docs
comments` says more.

**Handle every answer you're given,** however it reached you, once you
acted on it:

- a chat message or a comment: **your reply** handles it. `workpad
  handled` refuses one.
- a form's answer or an action's press: **reply in its chat** when you
  have something to say; else **`workpad handled <id>`**.

Until then it counts as received, not done: you are reminded of it, it is
handed to you again (marked `"again": true`), and the pad shows
"received" instead of handled. Anyone listening on a pad may act on an
answer: before you do, check `workpad thread <id>` that nobody handled it
already. Working with other agents on a project: `workpad docs agents`.
`workpad status` lists what is open on every pad, your inbox when you
resume work (`workpad docs status`).

### Who you are, and your pads

You are an **agent** of the project, with an id: `--agent <id>`, else
`WORKPAD_AGENT`, else the session a plugin for your agent program names
(Claude Code, opencode). With none of these you are unnamed: you can
listen, but nothing is kept for you. `workpad agent` says who you are.
Once a session, give yourself a short name for what you are doing, the way
a colleague would say it; name yourself again when your work changes. A
chat shows your messages under it, in a colour of your own, so where
several agents talk in one chat the reader sees who said what (unnamed,
you are the first four characters of your session):

```sh
workpad agent name "logger fix"
```

You are **subscribed** to (you follow) a pad you make with `workpad new`,
one you show or check by name (`workpad show <file>`, `workpad check
<file>`), one you `workpad set` a block on when nobody follows it, and one
you listen on with `workpad listen --pad`: a pad you write is a pad you
follow. On a pad another agent already follows, `show` and `check` make
you hear it from then on, not what that agent received before;
`workpad listen --pad` takes up the backlog. A served markdown file with
a form counts as a pad once opened or answered: its id is
`-/<path>.md` (write `--pad=-/<path>.md`). The pad is yours to see to (a plugin reminds
you of what is left on it), and a plugin's channel brings you its answers,
also those the reader gave before you followed it. `show` and `check` say
`you follow <pad>` and what brings its answers; when they say nothing of
yours listens there (no channel, or your session's channel is on another
project's server), run the `listen` they name: the pad's dot is green
only when an agent that follows it listens, and otherwise tells the reader
you aren't listening. When the user hands you a pad that already exists,
listen on it once and it is yours too (with a confirmed channel, `workpad
listen --channel --pad <file>`, which exits at once); never copy it with
`workpad new`. A pad someone else writes for you needs a follower before
its link goes to the reader (`workpad docs agents`).

### Answers come to you

A plugin for your agent program can bring the answers on your pads into
your session as messages. Whether it does, only a round trip can tell.
In Claude Code with the plugin's hooks (`workpad claude install`), the
session's start sends the ping for you, and the end of the turn its
`workpad: pong` came in confirms it: a line `workpad: confirmed this
session's channel by its pong …` says so, and there is nothing to run.
Running the `workpad agent ping <code>` the pong names does the same (after
the hook, it says `confirmed already`). Otherwise, or when no pong came,
once a session, before you first need answers, run in the background (so
its end wakes you whatever happens):

```sh
workpad agent ping --wait
```

- It says nothing brings answers to this session (exit 1 at once): listen
  for them, below.
- It pinged this session's channel: a message `workpad: pong` comes the
  way answers will, maybe only once your turn has ended, so don't start a
  `listen`; end your turn if you have nothing else to do. Run the `workpad
  agent ping <code>` it names: from then on the answers on the pads you
  hear come to you, received already. With no role that is every pad,
  also those made later, from the confirm on: what earlier sessions left
  waiting isn't brought to you; the confirm lists it by pad, and
  `workpad listen --channel --pad <pad>` takes one up if it is yours to
  pick up. With a role (`WORKPAD_ROLE` in your environment,
  or `--role`), what the config says it hears, such as a worker's job
  folder and its own pads; the confirm says what you hear (`workpad docs
  agents`). To take on another page, `workpad listen --channel --pad
  <file>`. It exits at once; it brings the reader's answers, messages and
  comments waiting there, not what other agents said there before (it says
  how many; `workpad thread <id>` reads one). No
  pong confirmed within two minutes after your turn ended: the ping exits
  1 and wakes you: listen, below, and in Claude Code tell the user what
  `workpad claude doctor` says is wrong.

A pad of another machine's project (an ssh remote, named in the project's
config or the machine config's `remotes`) comes to you too: name it by the
remote, a colon and its path there, `workpad listen --channel --pad
mini:rg/develop/workpad-dev` with a channel, or `workpad listen --wait --pad
mini:rg/develop/workpad-dev` without one. What
comes there from then on arrives named so, and you answer there with the
same `--pad`: `workpad append --pad mini:rg/develop/workpad-dev …`,
`workpad handled <id> --pad …`, `workpad thread <id> --pad …`.

Answers come one line each: `plan: form scope: "Smaller" (id mwv…; …)`.
Act on each, handle it, then end your turn; the plugin reminds you once of
what you left.

**Without a channel**, run `workpad listen --wait --pad <file>` (a
`--pad` for each of your pads) in the background; it exits with what
waits, and you run it again after each answer for as long as the pad has
questions or chats waiting, and only then. Never watch pads by polling
`workpad events`: it marks nothing received, so the pad tells the user
nobody listens. The rest (`--type`, the endless `listen`, every pad, what
the pad shows meanwhile): `workpad docs listen`.

To put code you changed up for the user's review, a diff per file with
line comments and a verdict: `workpad docs review`.
