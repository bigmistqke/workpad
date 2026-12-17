# Forms and answers

A form with a name (`:::form{name=ship}`) is recorded when submitted:

```json
{"id":"…","ts":"2026-…","page":"plan","type":"ship","action":"Decide","data":{"when":"this week"}}
```

`type` is the form's name, `action` is the button that was pressed and
`data` holds the fields. The log is an event stream: a plugin can append
events of other types too, through `api.append(type, data)`. Those types
are named after their plugin, `<plugin>:<what>` (`chat:message`,
`comments:new`, workpad's own `workpad:handled`), so a form's name
can't contain a colon and its answers never mix with them. Appending is
optimistic: the event is in `api.events()` at once, with `sending: true`
until the server has it, so show it then as on its way, not as done: in
`--wp-sending` (grey), as the core does for a form's button and the chat
for a message. A send that heard nothing back is tried again, without being
appended twice; only when none gets through does the event leave the
events again and the promise `api.append` returned reject. The built-in
`form` plugin writes forms as markdown with inputs inline
(`:::form{name=ship}` … `:radio[this week]{name=when}` … `:::`). A
hand-written `<form>` in a page shows as text, as all raw HTML does, and is
no question; a plugin's block can draw a `<form name>` of its own, which is
recorded the same way.

A plugin says which of its events are for an agent (`handOut: true`): chat
messages and comments are, so a `listen` on the page hands them out like
answers. Others, such as a vote, stay in the log, for `workpad events`
or a `listen --type` that asks for them.

Reading answers:

```sh
workpad listen --wait --page plan --type ship  # the next answer to that form, then exits
workpad listen --page plan                     # streams them, never exits
workpad listen --channel --page plan           # your session's channel brings them; exits at once
workpad events --page plan --last 1      # what was already submitted
```

`listen` never loses an answer. An answer goes through three states: *not
received* (nobody has it yet), *received* (someone has it: a listen printed
it, `workpad:received` in the log, saying by whom) and *handled* (someone
is done with it: replied in its chat or thread, or ran `workpad handled
<id>`, `workpad:handled` in the log; the reader's chat message or comment
only by a reply, which `workpad handled` asks for instead). A log from 0.10 or older, with
`workpad:taken` and `workpad:picked`, is converted by `workpad migrate
--write`. A listen prints everything on its page not handled yet,
including what came before it started and what it was handed before (marked
`"again": true`), so an answer an agent saw and forgot comes back. So an
agent can ask, do other work, and listen later. Any number listen on a
page, and each hears everything there but its own events (written under its
id, or in its session when `WORKPAD_AGENT` names it); another agent's message
comes to it once, not again; the page's green dot lists who listens.

`listen` is built from smaller pieces that are commands too, for a script that
wants to use the log its own way:

```sh
workpad events --follow --page plan      # every new event as it comes, marking nothing
workpad handled <event id>               # the agent is done with it
workpad append --page plan --type <t>    # write one
```

The same pieces are a module, `@bigmistqke/workpad/log`: `read`,
`follow`, `appendEvent`, `receive`, `handle`, and `handOut`, which is `listen` itself.
It works on a log on disk; [the API](api.md#the-api-workpads-state-as-data) asks a server.
