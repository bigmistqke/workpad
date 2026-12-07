How far a long piece of work is, live: a task list, which the agent doing
the work moves with `workpad task move` and ends with `workpad task done`
or `task failed`. Each appends an event to the page's log and leaves the
page as it is, so it never fights another writer, and a job can move a task
list on a page that isn't its own. Nothing goes in the page's text: the id
is a name of your choosing for the piece of work.

```sh
workpad task move goldens probe 287/1413 "captures 3 and 4" --eta 20m
workpad task move goldens probe "building the stack"        # no count
workpad task move goldens probe 1413/1413 "all 287 checked" # n = total: done
workpad task done goldens probe "all 287 checked"
workpad task failed goldens probe "Docker ran out of disk"
```

On its page it is a card in the corner's stack, like a toast: its id, the
count (or the note, without one), the time left (`--eta`, else from the rate
so far) or how long ago it moved, and its bar a thin line along the bottom.
It is there while the work runs; a done one stays a few seconds, a failed
one until the reader clicks it. `workpad status` lists the running ones,
and the shared server's overview shows each page's on its card: a click on
that line opens the page and lights its card up (`<page>#task:<id>`).

**Steps.** A task list can have its steps written down: `.workpad/tasks/<id>.md`,
a task list in a `:::timeline` (the timeline takes a list as its steps), with
a heading and a description above it if you like. `workpad task new <id>
--file -` writes it, checked first as `workpad check` checks a page: on a
problem it exits 1 and writes nothing. While a task list has a tasks file,
its count is the ticked steps out of all of them, sub steps included; a
count given to `workpad task move` is left out. The file goes by the id
alone, so a task list of that id on any page counts from it.

```sh
workpad task new faster --file - <<'EOF'
# Faster tests

:::timeline
- [ ] Setup in-process

  Commands a test runs go to one host process per file.
- [ ] The slowest 15
:::
EOF
```

`workpad task tick <id> "<title>" --reflection -` ticks a step, found by its
title (an unknown one lists the titles): it sets `[x]`, puts `:when[<date
time>]` at the end of its line, and folds the reflection under the step's
description in a `<details><summary>How it went</summary>`. The reflection
is required, with three parts, each a line: **Happened:** what was done and
its numbers, **Why different:** where it went otherwise than planned, and
**Next:** what that changes. Then it moves the task list of that id that
moved last, with the new count (`--eta` as `workpad task move` takes it),
and prints the steps still open, to re-plan by. Ticking the last step
doesn't end the task list: `workpad task done <page> <id> "<note>"` does.

```sh
workpad task tick faster "Setup in-process" --reflection - <<'EOF'
**Happened:** commands 28.2 s → 3.7 s on 3 files.
**Why different:** the server start, 460 ms a test, is left.
**Next:** the slowest 15.
EOF
```

Ids are per page, letters, digits, `-` and `_`. Several on a page are one
per piece of work. When the page talks about the work, say so in words
("the import runs; its task list is in the corner"): the card is not part
of the text.

**Stale:** a running task list past its ETA, or without an update for 15
minutes, is stale: its card says how long it has had no update. The server
then nudges the agent that last moved it, once, and again at most every 15
minutes while it stays stale: a `task:stale` event, handed out like an
answer (a channel pushes it, `workpad listen --wait` returns with it, the
turn-end check mentions it). Moving the task list, or ending it done or
failed, answers it. So move it while the work runs, and end it when the
work ends, failed too.

The times are the plugin's options, in milliseconds, in the config:
`task({ staleAfter, nudgeEvery, checkEvery })`, imported from
`@bigmistqke/workpad/task`.

**From an older workpad:** this was once named progress (`workpad
progress`, `progress:*` events). `workpad migrate --write` renames the
events in the log. A page may still have `:progress{id=…}` markers in its
text: `workpad migrate` lists them, and `migrate --write` takes them out.
