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
