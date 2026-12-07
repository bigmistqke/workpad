How far a long piece of work is, live: the agent doing the work moves it
with `workpad progress`. Moving it appends an event to the page's log and
leaves the page as it is, so it never fights another writer, and a job can
move a progress on a page that isn't its own. Nothing goes in the page's
text: the id is a name of your choosing for the piece of work.

```sh
workpad progress goldens probe 287/1413 "captures 3 and 4" --eta 20m
workpad progress goldens probe "building the stack"        # no count
workpad progress goldens probe 1413/1413 "all 287 checked" # n = total: done
workpad progress goldens probe done "all 287 checked"
workpad progress goldens probe failed "Docker ran out of disk"
```

On its page it is a card in the corner's stack, like a toast: its id, the
count (or the note, without one), the time left (`--eta`, else from the rate
so far) or how long ago it moved, and its bar a thin line along the bottom.
It is there while the work runs; a done one stays a few seconds, a failed
one until the reader clicks it. `workpad status` lists the running ones,
and the shared server's overview shows each page's on its card: a click on
that line opens the page and lights its card up (`<page>#progress:<id>`).

Ids are per page, letters, digits, `-` and `_`. Several on a page are one
per piece of work. When the page talks about the work, say so in words
("the import runs; its progress is in the corner"): the card is not part of
the text.

**Stale:** a running progress past its ETA, or without an update for 15
minutes, is stale: its card says how long it has had no update. The server then nudges the agent that last moved it, once,
and again at most every 15 minutes while it stays stale: a `progress:stale`
event, handed out like an answer (a channel pushes it, `workpad listen
--wait` returns with it, the turn-end check mentions it). Moving the
progress, or marking it done or failed, answers it. So move it while the
work runs, and end it when the work ends, failed too.

The times are the plugin's options, in milliseconds, in the config:
`progress({ staleAfter, nudgeEvery, checkEvery })`.

A page written for an older workpad may still have `:progress{id=…}`
markers in its text: `workpad migrate` lists them, and `migrate --write`
takes them out.
