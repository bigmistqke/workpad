# Other agents on a board

Any number listen on a page, and each hears everything there: the user's
answers, and other agents' messages (each once), never your own. So agents can work on
one board together, talking in its chats as the user does. The green dot
in the page's header lists who listens (click it), `workpad agent list`
shows who is on the board, and `workpad status` names who is subscribed to
each page.

Anyone listening may act on an answer. Before you do, check it isn't
handled already (`workpad thread <id>` shows who handled it, the page
says "decided"); leave one someone else handled, unless you have
something to add.

When you pass the reader's words to another agent, quote them as they
wrote them, with a link to where (`workpad url <page> <anchor>`), not your
summary: a paraphrase turns "min padding" into "grow toward the edges".
Going the other way, put another agent's terms in plain words before they
reach the reader.

## What you hear

Your channel brings the answers on the pages you hear, and the turn-end
check reminds you of what is left on them. With no role, you hear every
page once your channel is confirmed, from then on: what earlier sessions
left waiting is not brought to you nor counted at your turn's end; the
confirm lists it, by page, with `workpad listen --channel --page <page>`
to take one up. The same goes for a role's `'*'`; a page or folder a role
names is taken up, with what waits there for you: the reader's answers,
messages and comments. What other agents said on a page before you took it
up is not brought (`workpad thread <id>` reads one); what they say from then
on comes as it comes. With a role (`workpad agent ping
--role worker --set job=42`, or `WORKPAD_ROLE=worker WORKPAD_SET="job=42"`
in your environment), you hear what the project's config says the role
hears: `'*'` every page, a page id, a folder ending in `/`, `'own'` the
pages you made, showed or checked; `{job}` is filled from your values.
`workpad agent ping` says what you hear, `workpad agent list` what everyone
does. A page made later in a folder you hear reaches you too.

A coordinator spawning job agents gives itself the role that hears every
page, and each job agent the worker role with its job:

```ts
// .workpad/config.ts
roles: { coordinator: { hears: '*' }, worker: { hears: ['jobs/{job}/', 'own'] } }
```

```sh
WORKPAD_ROLE=worker WORKPAD_SET="job=42" claude …   # in the job's worktree
```

A session in a git worktree of the project uses the main checkout's board
(its pages, its server), unless the worktree's `.workpad/` has a `pages/`
folder of its own (`workpad init` there makes one). So write pages where
`workpad new` says, not into the worktree's `.workpad/pages/`.

An agent started elsewhere that should work on this board gets
`WORKPAD_PROJECT=<the project's folder>` in its environment: its commands,
hooks and channel then use that board. One command does the same with
`workpad -C <folder> <command>`, which wins over the variable. Either can
name another machine's board as `<host>:<path>` (`mini:~/rg/develop`): the
command runs there over ssh, by that machine's workpad, with a local file
named by `--file` or `--text-file` sent as its standard input (images in a
message's markdown aren't sent).

## Pages someone else writes

A page someone else writes for you (a helper agent, a script that exits)
must have a follower before its link goes to the reader: an answer on a
page nobody follows reaches nobody. Take it on yourself (`workpad listen
--channel --page <file>`), or make sure a coordinator's `workpad listen
--unfollowed` covers it.

## A coordinator

`workpad listen --unfollowed` is for a coordinator, so no page swallows
an answer: it takes only the pages no live session follows (its
session gone, parked, or with a channel never confirmed), across the
shared server's projects, and hands out the user's answers there that no
other agent received. A page drops out while its own session listens again
and joins when it goes; new pages join. What you get counts as received;
act on it in its project, or hand it on. It takes `--wait` (re-run it after
each) and, with a confirmed channel, `--channel`.
