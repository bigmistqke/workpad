How far a long piece of work is, live, where the reader would ask: a
`:progress{id=…}` inline on a page, moved by the agent doing the work with
`workpad progress`. Moving it appends an event to the page's log and leaves
the page as it is, so it never fights another writer, and a job can move a
progress on a page that isn't its own.

```markdown
## The probe

Captures 3 and 4 :progress{id=probe}
```

```sh
workpad progress goldens probe 287/1413 "captures 3 and 4" --eta 20m
workpad progress goldens probe "building the stack"        # no count
workpad progress goldens probe 1413/1413 "all 287 checked" # n = total: done
workpad progress goldens probe done "all 287 checked"
workpad progress goldens probe failed "Docker ran out of disk"
```

On the page it is a pill on the line, like the corner's card: a dot in its
state's colour, the count, the note (cut with … when the line is too
short), the time left (`--eta`, else from the rate so far) and how long ago
it moved, and its bar a thin line along the bottom; without a count the
word `running` and a pulsing dot; `done` and `failed` with when; "waiting
to start" before its first update. The corner has a card for it while it
runs, and one that stays once it ended until the reader has clicked to it;
a click goes to the marker: the page's first, then the next on each click.
`workpad status` lists the running ones, and the shared server's overview
shows each page's on its card.

A chat message of yours is a small page, so a marker works there too: write
`:progress{id=…}` in it, where the reader sees why the work runs, and move it
with the same `workpad progress <page> <id>`, the page the chat is on. It is
the same progress as a marker of that id in the page's text and the corner's
card; a click on the card goes to the text's marker before the chat's.

Ids are per page, letters, digits, `-` and `_`. Several on a page are one
per piece of work.

**Stale:** a running progress past its ETA, or without an update for 15
minutes, greys. The server then nudges the agent that last moved it, once,
and again at most every 15 minutes while it stays stale: a `progress:stale`
event, handed out like an answer (a channel pushes it, `workpad listen
--wait` returns with it, the turn-end check mentions it). Moving the
progress, or marking it done or failed, answers it. So move it while the
work runs, and end it when the work ends, failed too.

The times are the plugin's options, in milliseconds, in the config:
`progress({ staleAfter, nudgeEvery, checkEvery })`.
