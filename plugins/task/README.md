How far a long piece of work is, live: a task list. The agent doing the
work plans its steps with `workpad task new`, ticks each with `workpad task
tick`, logs what it is doing with `workpad task log` and ends it with `workpad task
done` or `task failed`. Each appends an event to the page's log and leaves
the page as it is, so it never fights another writer, and a job can move a
task list on a page that isn't its own. The id is a name of your choosing
for the piece of work. Of the task list, the page's text says at most
where it shows: `::tasklist{id=<id>}` (below).

A task list needs a page: `workpad task new` without one exits 1 and says
how to make one, `workpad new <topic>`, then `::tasklist{id=<id>}` in it.

Every task list has a plan. `task log`, `task done` and `task failed` on
an id without one exit 1, write nothing, and point to `workpad task new
<page> <id> --file -`.

**Steps.** A plan is a task list in a `:::timeline` (the timeline takes a
list as its steps), with a heading and a description above it if you like.
`workpad task new <page> <id> --file -` appends it to the log as a
`task:plan` event, checked first as `workpad check` checks a page on that
page: on a problem it exits 1 and appends nothing. The task list's count is
the ticked steps out of all of them, sub steps included; a count given to
`workpad task log` is left out.

```sh
workpad task new goldens faster --file - <<'EOF'
# Faster tests

:::timeline
- [ ] Setup in-process

  Commands a test runs go to one host process per file.
- [ ] The slowest 15
:::
EOF
workpad task log goldens faster "building the stack"
workpad task done goldens faster "all of it faster"
workpad task failed goldens faster "Docker ran out of disk"
```

On its page it is a small card in the corner's stack, like a toast, of two
lines. The first has its title (its plan's first heading, else its id) and
how long ago it moved; the second the count (`2/6`) and the step it is on.
Done, it says ✓ and that every step is done; failed, ✗ and the step it
stopped at with the note. Its bar is a thin line right under its title bar. It is
there while the work runs; an ended one, done or failed, gets a ✕ and
stays until the reader clicks it. A click on the card docks its window,
and again undocks it (on a page with its block, the block's own window). `workpad status` lists the running ones, and the
shared server's overview shows each page's on its card: a click on that
line opens the page with its window docked
(`<page>?dock=task:<id>`).

**The block.** `::tasklist{id=<id>}`, on a line of its own, shows the page's
task list `id` in place: drawn as its window is (below), its title in the
bar, its steps under it and its progress line right under the bar, and live as
it is planned, ticked and moved. The text only says *where*: the plan and
its ticks stay events, so a tick or a re-plan never touches the page's
file. An id with no plan yet shows a quiet line until `workpad task new`
plans it. It is a block, never inline in a sentence (`workpad check` says
so), and its anchor is `#tasklist:<id>`: `workpad anchors` lists it and
`workpad url <page> tasklist:<id>` links to it.

```md
## The plan

::tasklist{id=faster}
```

While the block is in view there is no card for it; scrolled away, the
card shows, and a click on it docks the block's window, as its ↘ does
(`?dock=task:<id>`), and leaves the page where it is. A link to
`#tasklist:<id>` goes to the block. A task list whose page has no block
keeps its card as above, and a click on it docks its window.

**Its chat.** Under its steps, the task list's window has the task list's
chat: an ordinary chat of the page, named `task-<id>`, drawn as a band
across the window as a form's chat is. It is counted and read as any chat,
and `#chat:task-<id>` links to it. Unfolded it has a fixed height, the
glimpse a chat on the page shows (`--wp-chat-glimpse`), its messages
scrolling in it; folded, it is its bar. Its maximize button makes it the
whole page. It has no dock button of its own: it comes along when its task
list's window is docked. Docked or maximized, the window's steps scroll
above it and it stays whole at the bottom. The window the card docks on a page
without the block has it too: docked is docked. The corner card never
shows it. A message in it reaches
everyone following the page, as any page chat does, and you answer in it as
in any chat:

```sh
workpad append --page <file> --type chat:message --data '{"chat":"task-<id>"}' --text-file - <<'MSG'
your answer
MSG
```

`workpad task new` writes the chat's birth (`chat:new`, `source: "task"`),
so it is never listed as a chat gone from the page.

A click on the card opens the task list's window, docked at the bottom
right: its title in the bar, and under it its steps as `task show` prints
them (without the heading the title comes from), rendered as the page
renders a timeline. It follows the task list live, and stays docked across
reloads until its ✕ closes it; the card opens it again.

`workpad task tick <page> <id> "<title>" --reflection -` ticks a step, found
by its title (an unknown one lists the titles), with a `task:tick` event:
its time and author are the event's. The reflection is required, with three
parts, each a line: **Happened:** what was done and its numbers, **Why
different:** where it went otherwise than planned, and **Next:** what that
changes. A step ticked already is refused. Then it moves the task list with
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

`workpad task show <page> <id>` prints the task list as it is read: the
latest plan with its ticks folded in, each ticked step `[x]` with
`:when[<date time>]` at the end of its line and its reflection under its
description in a `<details><summary>How it went</summary>`. `GET
/api/task/<page>/<id>` serves the same markdown.

**Re-planning** is `workpad task new` again, with the whole new plan. It
replaces the plan, and the ticks carry over by title. It is refused when it
drops a ticked step or leaves one `[ ]`: a ticked step stays, as `[x]`. A
step `[x]` that no tick ticked is refused too. Editing what `task show`
prints is the easy way: its times and reflections come from the ticks, so
what it has of them is left as the ticks say.

Ids are per page, letters, digits, `-` and `_`. Several on a page are one
per piece of work. Put `::tasklist{id=<id>}` where the page talks about
the work, so the reader sees it there.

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
its ETA, else stale. `task tick` takes no `--eta`.

The times are the plugin's options, in milliseconds, in the config:
`task({ staleAfter, nudgeEvery, checkEvery })`, imported from
`@bigmistqke/workpad/task`.

**From an older workpad:** this was once named progress (`workpad
progress`, `progress:*` events). `workpad migrate --write` renames the
events in the log. A page may still have `:progress{id=…}` markers in its
text: `workpad migrate` lists them, and `migrate --write` takes them out.
Steps were once a file, `.workpad/tasks/<id>.md`, edited by `task new
<id>` and `task tick <id>`: `workpad migrate` lists each, and `--write`
turns it into a `task:plan` on the page its task list last moved on and a
`task:tick` for each ticked step, at its `:when` with its reflection, then
removes it. A task list moved without a plan, before every task list had
one, stays in the log as it was.
