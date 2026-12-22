How far a long piece of work is, live: a task list. The agent doing the
work plans its steps with `workpad task new`, ticks each with `workpad task
tick`, logs what it is doing with `workpad task log` and ends it with `workpad task
done` or `task failed`. Each appends an event to the pad's log and leaves
the pad as it is, so it never fights another writer, and a job can move a
task list on a pad that isn't its own. Nothing goes in the pad's text:
the id is a name of your choosing for the piece of work.

A task list needs a pad: `workpad task new` without one exits 1 and says
how to make one, `workpad new <topic>`.

Every task list has a plan. `task log`, `task done` and `task failed` on
an id without one exit 1, write nothing, and point to `workpad task new
<pad> <id> --file -`.

**Steps.** A plan is JSON, `{ title, description, steps }`: `title` is a
line, what the card shows in place of the id; `description` is text shown
under it, and may be left out; `steps` is an array of titles, each a plain
line of text. A step has no status: it is done by its `task tick`, and the
current step is the first one not yet ticked.
`workpad task new <pad> <id> --file -` appends it to the log as a
`task:plan` event `{ id, title, description, steps }`, kept as data. A field
but those three (a step's `status` as an object too), a step that is not a
line of text, no title, no steps or markdown instead of JSON exits 1 and
appends nothing. The first plan of a task list comes with its first update
(0 ticked, no note), so its card is on the pad from the moment it is
planned, before its first `task log`. Ticking, `task show`, the window and the count work on
that data directly. The task list's count is the ticked steps out of
all of them; a count given to `workpad task log` is left out.

```sh
workpad task new goldens faster --file - <<'EOF'
{
  "title": "Faster tests",
  "description": "Make the browser suite faster.",
  "steps": ["Setup in-process", "The slowest 15"]
}
EOF
workpad task log goldens faster "building the stack"
workpad task done goldens faster "all of it faster"
workpad task failed goldens faster "Docker ran out of disk"
```

On its pad it is a small card in the corner's stack, like a toast, of two
lines. The first has its title (its plan's title, else its id) and
how long ago it moved; the second the count (`2/6`) and the step it is on.
Done, it says ✓ and that every step is done; failed, ✗ and the step it
stopped at with the note. Its bar is a thin line right under its title bar. It is
there while the work runs; an ended one, done or failed, gets a ✕ and
stays until the reader clicks it. A click on the card docks its window,
and again undocks it.

With three or more task lists on the pad they share one card instead: it
counts them (`8 task lists`, `6 running · 2 ended`), names the one that moved
last and when, and has a bar of all their steps. A click unfolds the list of
them above it, a row each with its title and its count or how it ended; a row
docks that task list's window and folds the list back, and the docked one's
row is marked. A failed one turns the card red and names it, until the
reader opens it from its row; opening an ended one there is seeing it, as its
own card's ✕ is, so it leaves. With one left, it has its own card again.

`workpad status` lists the running ones, and the
shared server's overview shows each pad's on its card: a click on that
line opens the pad with its window docked
(`<pad>?dock=task:<id>`). From three on, the card says them together, as
the shared card does: one line with a bar of all their steps across the
card, how many, the steps done of all and the newest; a click on it (or
Enter or Space) unfolds a line each, and again folds them.

**Its chat.** Under its steps, the task list's window has the task list's
chat: an ordinary chat of the pad, named `task-<id>`, drawn as a band
across the window as a form's chat is. It is counted and read as any chat,
and `#chat:task-<id>` links to it. Each time the card docks the window,
the chat starts folded to its bar, which shows its unread count; the
reader unfolds it from the bar, and it stays as they leave it while the
window is docked. Unfolded it is as tall as its messages, up to
70% of the view, past which they scroll in it; folded, it is its bar. It has no dock button of its own: it comes along when its task
list's window is docked. Docked, the window's steps scroll above it and it
stays whole at the bottom. The corner card never shows it. A message in it reaches
everyone following the pad, as any pad chat does, and you answer in it as
in any chat:

```sh
workpad append --pad <file> --type chat:message --data '{"chat":"task-<id>"}' --text-file - <<'MSG'
your answer
MSG
```

`workpad task new` writes the chat's birth (`chat:new`, `source: "task"`),
so it is never listed as a chat gone from the pad.

A click on the card opens the task list's window, docked at the bottom
right: its title in the bar, and under it the description and the steps,
drawn as the pad draws a timeline: a ticked step with its time, its
debrief and what was logged on it. It follows the task list live, and stays docked across
reloads until its ✕ closes it; the card opens it again.

**In a pad.** `::task{id=<id> page=<page>}` draws a task list's window
where it stands, the same window the card docks: its title, its progress
line, its description and its steps, each with its time, its debrief and
its log, following the task list live. `page` is the pad it was planned
on, by default the pad the block is on; there it has its chat under its
steps as well. A task list of another pad has its chat on that pad: its
window here has none, and its title links to it docked there. A job's pad
can show each of its task lists in its Tasks section so:

```md
## Tasks

::task{id=import page=importer}
::task{id=review}
```

`workpad check` names a `::task` without an id, or with an id that isn't
one. It shows task lists of the project's own log only.

A plugin's block places task lists itself with `ctx.task(page, id)`,
which this plugin adds to every block's context: it returns the HTML the
`::task{id=… page=…}` block renders. `page` left out (`ctx.task(id)`) or
null is the block's own pad.

```ts
html: async ctx => (await Promise.all(ids.map(id => ctx.task(page, id)))).join('')
```

`workpad task tick <pad> <id> "<title>" --reflection -` ticks a step, found
by its title (an unknown one lists the titles), with a `task:tick` event:
its time and author are the event's. The reflection is required, with three
parts, each a line: **Happened:** what was done and its numbers, **Why
different:** where it went otherwise than planned, and **Next:** what that
changes. **Happened:** may instead be a markdown list under it, one thing
done each (`**Happened:**`, then `- one thing`, `- another`), which the
debrief draws as a list. A reflection may also carry a **Friction:** line, when the step met a
real obstacle (an API that was missing, a workaround that had to be written,
something surprising): what it was, and what would remove it. Nothing requires
it or reads it yet; it shows in the debrief with the other parts. A step ticked
already is refused. Then it moves the task list with
the new count, and prints the
steps still open, to re-plan by. Ticking the last step ends the task list
as done: its card says ✓ and gets a ✕ to close it.

```sh
workpad task tick goldens faster "Setup in-process" --reflection - <<'EOF'
**Happened:** commands 28.2 s → 3.7 s on 3 files.
**Why different:** the server start, 460 ms a test, is left.
**Next:** the slowest 15.
EOF
```

`workpad task show <pad> <id>` prints the task list as it is read, as
plain text: its title and description, then each step, a ticked one `[x]`
with its time and its reflection indented under it, an open one `[ ]`. `GET
/api/task/<pad>/<id>` serves the same text.

**Re-planning** is `workpad task new` again, with the whole new plan. It
replaces the plan, and the ticks carry over by title. It is refused when it
drops a ticked step: a ticked step stays in the plan, and stays ticked.

Ids are per pad, letters, digits, `-` and `_`. Several on a pad are one
per piece of work. When the pad talks about the work, say so in words
("the import runs; its task list is in the corner"): the card is not part
of the text.

**Stale:** a running task list without an update for 15 minutes is
stale: its card says how long it has had no update. The server
then nudges the agent that last moved it, once, and again at most every 15
minutes while it stays stale: a `task:stale` event, handed out like an
answer (a channel pushes it, `workpad listen --wait` returns with it, the
turn-end check mentions it). Moving the task list, or ending it done or
failed, answers it. So move it while the work runs, and end it when the
work ends, failed too.

**ETA:** `workpad task log <file> <id> "<note>" --eta 30m` (`90s`, `1h30m`)
says when the whole task list will be done, counted from that line. It
holds until another `--eta` replaces it or the list ends; a line that moves
it is in the list's log as `ETA 10:42 → 11:10: <note>` (one that sets it
first, `ETA 10:42: <note>`), so the note is the reason. While it runs, the
toast's corner shows when it is due (`ETA 10:42`); once past it, how far
over, in orange. The
server then nudges the agent with `task:overdue` instead of `task:stale`:
one nudge per task list at most every 15 minutes, overdue when it is past
its ETA, else stale. Before its ETA a task list is never stale: a list
waiting hours on someone (a review, a colleague) says so with
`task log … "waiting for X's review" --eta 4h` and stays quiet until then.
`task tick` takes no `--eta`.

The times are the plugin's options, in milliseconds, in the config:
`task({ staleAfter, nudgeEvery, checkEvery })`, imported from
`@bigmistqke/workpad/task`.
