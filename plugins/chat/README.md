A chat between the reader and you: the reader types (Enter sends,
Shift+Enter starts a new line), you answer, the reader's messages on one side
and yours on the other. Every form has one under it, for questions about the
question; a `chat` block puts one anywhere, for talk that isn't about a form;
and every pad ends with one, the chat `page`, for whatever is about none of
its questions. A pad turns that one off with `plugins: { chat: false }` in
its frontmatter, a project with `chat({ page: false })` in its config, and a
pad with a chat named `page` of its own keeps just that.

On the pad a chat is a window, its title in its bar (its label, else its
name) and, while it has messages not read yet, a badge with how many, left
of its ↘. In a form it is a band across the form's window instead, edge to
edge, the same bar on top, with a speech bubble where the title is (the
form's bar names the question; the title is said on hover, to a screen
reader, and in ☰, as its name in the form: `pick`, not `logger/pick`). It
shows every message and the box to reply in: the reader reads and answers a
chat where it is. Nothing opens when you write: the counts go up, on the
chat's bar, in the pad's bar at the bottom right and in its ☰, whose rows
take the reader to each chat. The reader can dock a chat (its ↘) to keep
talking while reading elsewhere: its window itself lifts to the bottom right
above the pad's bar (the browser's top layer), where it stays while the
pad scrolls, and a slim bar in its place says "in the dock". One at a
time, kept in their browser; ✕ puts it back. The ↘ is the dock's,
not the chat's: a chat's window says it can be docked (`data-wp-dockable`)
and has a place in its bar for the buttons other plugins offer on it
(`.wp-window-buttons`), and the pad copies the dock's ↘ in there
(`<template data-wp-window-button for="[data-wp-dockable]">`, see
[Writing a plugin](../../guide/plugins.md#writing-a-plugin)).

The chevron in front of a chat's title, or a click on the bar, folds the
chat to its bar and unfolds it, kept in the reader's browser per pad. A
folded chat's bar still shows its unread badge, and a new message unfolds
nothing; ☰'s row for it, or a `#chat:<name>` link, does. Docked, it stays
folded for when it is back. A form or a window in a message folds the
same way.

Each message shows when it was written, right after who wrote it (`09:14`,
the full date on hover), and a divider names each new day (Today,
Yesterday, the weekday, then the date): from the time the server logged it,
in English on a 24-hour clock, in the reader's own time zone.

Your messages are small pads: write them as you write a pad, with any
block (a form, a details, tabs, a diagram). The reader's are plain markdown:
what they type as `:::…` or `:button` shows as written. Raw HTML in either
shows as the text it is, and a link goes only to http(s), mailto or the
server's own addresses. `workpad append` refuses a message of yours with
raw HTML in it, naming the block to write instead; a `<` meant as text is
written `\<`.

A picture goes in a message as a markdown image. The reader pastes one into
the box or drops it anywhere on the chat, its messages and bar too (png,
jpeg, gif or webp, up to 20 MB); while a picture is dragged over the chat,
an overlay says it takes it. The picture shows at once as a thumbnail above
the box, drawn from the reader's own file, with a spinner until it is
uploaded and kept in the chat's folder for its files, `.workpad/assets/chat/`,
under a name of its own (each paste or drop is its own file, the same
picture twice two files). Its × takes it out again. One the chat doesn't
take is marked on its thumbnail, the reason on hover, and is not sent. The
box holds only the text: the message sent is its pictures' `![](…)`, one a
line in the order they were added, then the text; a send while one still
uploads waits for it, and a message can be pictures alone. Unsent pictures
stay with the draft through a reload. The message shows a picture as wide
as its bubble at most, and a click opens it large. Uploading needs no token, as a chat message doesn't, but an upload sent
from another site's page is refused; the pictures are served by the chat plugin
(`GET /api/chat/upload?file=<name>`), whatever the config's `files` shows.

A picture belongs to the message that names it, and goes with it: when
messages leave the log for good (`workpad chat prune`, `workpad prune`,
`workpad destroy`, a chat taken off its pad with `--drop-answers`), the
pictures they name are removed. `workpad archive` keeps them, as the archive
keeps the messages. Pictures named by their content, from before
each had a uuid, are never removed by a prune, since other chats may name
them too.

You are handed such a message with the path of each picture on disk after
its text, a line `images: /…/.workpad/assets/chat/3f9a….png`, so you can read
it; the log keeps the text as written. To show a picture yourself, name
the file in your message: `![](shot.png)` (from the folder you run the
command in) or `![](/abs/path/shot.png)`. `workpad append` (and `workpad
edit`) keeps it in `.workpad/assets/chat/` and puts its address in the text, so
it shows wherever the pad is read and stays when the file goes. A path
that is no picture here stays as written.

A form in your message is a question like one on the pad, named in its
chat: `:::form{name=scope}` in the chat `logger` is the form `logger/scope`,
its answers are events of that type, and a link to it is
`#form:logger/scope`. One without a name is numbered in the chat:
`logger/1`, `logger/2`. It has no chat of its own: the chat it is in is its
chat. A form on the pad can't have a `/` in its name. It counts as waiting
for the reader, like a form on the pad, until the reader sends a message in
that chat after it; then it leaves the bar, ☰, the overview and `workpad status`:
it no longer asks you either, and `workpad settle` can still name it. Pressing one of its options
still answers it.

To rework a message (an option more, a typo), edit it in place:
`workpad edit <its id> --text-file -` with the new text on standard input, checked as a new
message is (with problems, the message is left as it was). It updates in the reader's
tab, marked new until they've seen it, and a form in it that keeps its name
keeps its answers.

```markdown
:::chat{name=notes}
Anything about the plan that isn't a decision: write it here.
:::
```

:::chat{name=notes}
Anything about the plan that isn't a decision: write it here.
:::

What the block says above the chat is ordinary markdown, and optional:
`::chat{name=page}` alone is a bare chat. Its label is its title, in its
window's bar, in the dock and in ☰: `::chat[Naming the logger]{name=naming}`;
without one, its name is its title. The chat at the bottom of every pad
is `::chat[Questions or remarks about this pad]{name=page}`. Give each chat on a pad its own
name, other than the pad's forms' names: a form's chat has the form's name.
A chat block written inside a form is one of the form's chats, named in it:
`::chat{name=speed}` in the form `logger` is the chat `logger/speed`, and a
bare `::chat` there is the form's own (the form plugin's docs). A link to a
chat is `#chat:<name>`, to a form's chat `#chat:<form name>` (or
`#chat:<form>/<name>`), and to one message `#message:<its event id>`; a
finished form's chat opens under it for it. A `[from](#message:<id>)` link
on the line right after a `>` quote in a message is the quote's link back
to the message it is from: the chat shows it under the quote as "↩ from
<who>", named as the chat names that message's author, and it goes to the
message. The reader's Quote (the comments plugin) writes its quotes so.

A chat on the pad is as tall as its messages: there is no box of its own,
and the pad's scroll is the chat's. A chat gets a box only when it says a
`height`, and room of its own by docking it (the ↘ in its bar), where it
scrolls as it always does. While the chat's end is below the view (docked:
while its messages are not at the newest), a small ↓ shows; it reads "↓ 2
new", in the accent, while messages below are unread, and a line labelled
"new" marks where they begin until they are read. Pressing it takes the pad
down to the chat's end, its box just above the pad's bar, and puts the
cursor in the box. A message that comes in leaves a reader who has scrolled
up where they are.

A message's look is its bubble's few CSS variables, set on `.wp-chat-bubble`
for the agent's and on `.wp-chat-message[data-from='you'] .wp-chat-bubble`
for the reader's; everything in its markdown reads only these: `--md-bg`,
`--md-text`, `--md-mute` (how much of the text muted text keeps) and
`--md-muted`, `--md-rule`, `--md-link`, `--md-code-bg`, `--md-code-text`,
`--md-mark`, `--md-check`, and a highlighted block's tokens by kind,
`--md-syntax-keyword`, `-function`, `-constant`, `-string`, `-comment`,
`-variable`, `-tag`. A project's stylesheet changes a bubble by setting
them; each pair as shipped keeps 4.5:1 for text and 3:1 for rules and
markers, light and dark.

A chat's size is its `height`, with CSS's meanings, as the window's, the
iframe's and the tabs' `height` read:

| `height` | the chat |
|---|---|
| none, or `auto` | as tall as its messages; the pad scrolls them |
| `stretch` | the view under the pad's header and above its bar; its messages scroll in it, its box always in view |
| a length: `24rem`, `60vh`, `400` (px) | that box; its messages a glimpse in it |

In a box that shares its room (tabs or a window with a `height`, a window
filling the browser), the box decides, whatever the chat's own `height`: it
takes its part, its messages scrolling in it and its box at its foot.

Grown (no `height`, or `auto`), a chat has nothing to scroll inside it: no
Alt hint, and the wheel over it, Alt or not, scrolls the pad. It opens
where the pad is, not moved to its newest message; its messages are read
as the pad brings them into view, and a `#message:<id>` link or a toast
goes to the message in the pad. It still folds to its bar, docks, and in
the dock scrolls in it as any chat.

In a box (a length), its messages are a glimpse, kept at the newest: no
scrollbar, and the wheel scrolls the pad, with a soft fade at the top
while older messages are above. With Alt (Option) held, the wheel over
them scrolls them in place (a small hint in its header says so while the
pointer is on them).

`::chat{height=stretch}` fills the view under the pad's header and above
its bar, without holding the pad still: its
messages scroll in it under the wheel and its box stays in view. A pad that is one conversation ends with
`::chat{name=page height=stretch}`.

`::chat{name=notes bare}` draws the chat without its window: its messages
and its box alone, no bar, nothing that folds or docks it, as tall as its
messages. A message waiting for the reader shows a "new" line above it until
it is read, and `#chat:notes` and `#message:<id>` reach it as they do any
chat. It is the chat inside something of its own: a plugin draws one in its
own markup through `api.blocks('::chat-thread{chat="note-1" chrome="bare"}')`
(`composer="reply"`: its box one line saying Reply, which grows as the reader
writes in it), or builds its own chat on `api.chat(name)` (see
plugins/README.md).

A message is a `chat:message` event, `{ "chat": "<name>", "text": "…" }`,
never an answer: under a form it never makes a choice (only the reader can,
with a message of yours marked `answer`, below). Answer in the same chat,
whole: the explanation, the options, a diagram go in your reply, not on the
pad. The pad changes only when the talk settled something (a decision, a
changed plan); then end your reply with a link to the section you changed.
The reply handles the reader's message; `workpad handled` refuses one. The
text comes from standard input (a quoted heredoc: no shell quoting in the
markdown) or a file (`--text-file reply.md`):

```sh
workpad append --pad <file> --type chat:message --data '{"chat":"<name>"}' --text-file - <<'EOF'
your answer, in markdown
EOF
```

The message is checked as `workpad new` checks a pad, rendered as the
chat will show it: one with a problem (a diagram that doesn't parse, a link
to a place the pad doesn't have) is refused, its problems printed and
nothing appended (exit 1). Fix it and send it again.

Three more fields, all optional:

- `replaces`: the id of an earlier message of yours. Yours takes its place,
  to correct it; the log itself only grows.
- `replyTo` (in a form's chat): the id of a submit of the form whose written
  text you answer (a remark typed into one of its text fields). That text
  shows as the reader's message, right before yours.
- `quiet: true` (`workpad append --quiet`): the message is status, not
  prose, such as a tool call you ran, a progress line or a notice that you
  couldn't answer. Quiet as the `quiet` block is: it shows in its chat as
  any message and stays in the log, but it is no news to the reader (never
  unread, so no badge, toast or count, and an edit doesn't mark it new) and
  no prompt for an agent (no listen or channel hands it out). Nor is it a
  reply: the reader's message before it still waits for one, in `workpad
  status` and at the end of your turn. A quiet message can't `--settles`.

When a reply in a form's chat decides the question, settle the form with it:
`--settles` on the `workpad append` settles the form whose chat the message is
in (its own, or one written in it), `--settles logger,storage` those forms of the pad. Each links to your
message. A name the pad doesn't have appends nothing (exit 1). Without it,
the form keeps waiting for the reader. The reader can do the same from the
chat: **Settle** beside Ask, while the form is open, settles it by what is in
the box (posted as their message) or with nothing; settled, it reads
**Reopen**. You get `form:settle` / `form:reopen` (the form plugin's docs).

When you settle on an answer in a chat that is none of the form's options,
put it to the reader as a form in your message: one with a single
`:button[…]` is a choice they can make with one press, and it is a question
of the pad like any other.

Your messages show under your name (`workpad agent name`), else the first
four characters of your session's id, in a colour of your own picked from
that id, so when several agents talk in one chat the reader sees who said
what. Each change of author starts a new run with its own header. Your own
`listen` skips what you append, while other agents listening on the pad get
it. A listen on the
whole pad (no `--type`) hands out chat messages too; one with
`--type <form name>` does not. So don't add a free-text field
for questions or remarks to a decision form: its chat is for that, and a
submit stays a choice.

A chat is found by its name. Remove or rename a form or a chat block and its
chat is no longer in its place, its talk kept in the log: the pad lists it
after its content, under "No longer on this pad" (hidden until gone to: ☰
lists it under Dangling, and its line opens it), where its messages can be read and the reader can remove it. Its
messages are never unread: a chat gone from the pad is an error for the agent to settle, so the unread
pill, the overview and `workpad status` don't count it. Bring it back under its name and
the chat is in its place again. `workpad check` names each such chat (the chat
plugin's `check`) until it is back or pruned. So rework a question in its form rather than replacing the
form.

Only a chat the pad's markdown draws can be gone that way. A chat's birth is
a `chat:new` event, `{ "chat": "<name>", "source": "…" }`, one per chat on a
pad, kept when its block is removed and put back. The server writes it with
`source: "document"` the first time it renders the pad with the chat. A
plugin that opens a chat of its own, drawn by its own window rather than the
pad's markdown, writes it with its own name as `source`, before the chat's
first message; such a chat is never gone. From a plugin's server code:

```ts
import { chatNew } from '@bigmistqke/workpad/log'

// writes chat:new once; nothing when the chat has one already
chatNew(eventsFile, page, ['task-build'], 'task')
```

A task list's chat (`task-<id>`, the task plugin's) is such a chat: drawn
under the task list's steps, as a band across its window as a form's chat
is.

A chat can be born about an event of the reader's: `about`, that event's
id. It opens with that event's text, as the reader's message, and a reply
in the chat handles that event. A comment's thread (`comment-<id>`, the
comments plugin's) is such a chat, born about the comment, and drawn in
the thread's popover. The forms in the agent's messages of a chat a plugin
opened are questions of the pad as those in a chat on it are: waiting for
the reader, in `workpad status`, settled with `--settles`.

When you take a question or a chat off a pad for good, remove its talk too,
so it doesn't stay behind in the log:

```sh
workpad chat prune <file> <name> [<name>…]
workpad chat prune <file> --gone
```

Name several chats to prune each, or give `--gone` to prune every chat whose
block is no longer on the pad (the chats `workpad check` lists). Naming chats
together with `--gone` is an error. It works on one pad at a time.
