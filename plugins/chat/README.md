A chat between the reader and you: the reader types (Enter sends,
Shift+Enter starts a new line), you answer, the reader's messages on one side
and yours on the other. Every form has one under it, for questions about the
question; a `chat` block puts one anywhere, for talk that isn't about a form;
and every page ends with one, the chat `page`, for whatever is about none of
its questions. A page turns that one off with `plugins: { chat: false }` in
its frontmatter, a project with `chat({ page: false })` in its config, and a
page with a chat named `page` of its own keeps just that.

On the page a chat is a window, its title in its bar (its label, else its
name) and, while it has messages not read yet, the dock's badge with how
many, left of its ↘. In a form it is a band across the form's window
instead, edge to edge, the same bar on top, with a speech bubble where the
title is (the form's bar names the question; the title is said on hover, to
a screen reader, and in the dock, as its name in the form: `pick`, not
`logger/pick`). It shows its last four messages and the box to reply
in; with more, a line above them ("12 earlier · open in the dock") opens
them all in the dock. The reader can add it to the dock at the bottom right
of the window (its panel opens there); the window stays where it is, its ↘
lit. The dock holds only the chats the reader put there, kept in their
browser, the newest first, each with a count of the messages not read yet
and an × that takes it out; a click opens that chat in a panel above it, one
at a time, with ↖ to go to where it is on the page. Nothing opens when you
write: the count goes up. A (…) at the end of the dock lists every chat on
the page, each with its title and unread badge, and counts what is unread in the chats not in
the dock; a click on one adds it, its ↖ goes to where it is on the page. A link or a jump to a message earlier
than its window shows adds its chat to the dock and opens it there, at the
message.

Each message shows when it was written, right after who wrote it (`09:14`,
the full date on hover), and a divider names each new day (Today,
Yesterday, the weekday, then the date): from the time the server logged it,
in English on a 24-hour clock, in the reader's own time zone.

Your messages are small pages: write them as you write a page, with any
block (a form, a details, tabs, a diagram). The reader's are plain markdown:
what they type as `:::…` or `:button` shows as written.

A form in your message is a question like one on the page, named in its
chat: `:::form{name=scope}` in the chat `logger` is the form `logger/scope`,
its answers are events of that type, and a link to it is
`#form:logger/scope`. One without a name is numbered in the chat:
`logger/1`, `logger/2`. It has no chat of its own: the chat it is in is its
chat. A form on the page can't have a `/` in its name.

To rework a message (an option more, a typo), edit it in place:
`workpad edit <its id> --text-file -` with the new text on standard input. It updates in the reader's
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
window's bar, in the dock and in the (…) list: `::chat[Naming the logger]{name=naming}`;
without one, its name is its title. The chat at the bottom of every page
is `::chat[Questions or remarks about this page]{name=page}`. Give each chat on a page its own
name, other than the page's forms' names: a form's chat has the form's name.
A chat block written inside a form is one of the form's chats, named in it:
`::chat{name=speed}` in the form `logger` is the chat `logger/speed`, and a
bare `::chat` there is the form's own (the form plugin's docs). A link to a
chat is `#chat:<name>`, to a form's chat `#chat:<form name>` (or
`#chat:<form>/<name>`), and to one message `#message:<its event id>`; a
finished form's chat opens in the page's dock for it.

A message is a `chat:message` event, `{ "chat": "<name>", "text": "…" }`,
never an answer: under a form it never makes a choice (only the reader can,
with a message of yours marked `answer`, below). Answer in the same chat,
whole: the explanation, the options, a diagram go in your reply, not on the
page. The page changes only when the talk settled something (a decision, a
changed plan); then end your reply with a link to the section you changed.
The reply handles the reader's message; `workpad handled` refuses one. The
text comes from standard input (a quoted heredoc: no shell quoting in the
markdown) or a file (`--text-file reply.md`):

```sh
workpad append --page <file> --type chat:message --data '{"chat":"<name>"}' --text-file - <<'EOF'
your answer, in markdown
EOF
```

Two more fields, both optional:

- `replaces`: the id of an earlier message of yours. Yours takes its place,
  to correct it; the log itself only grows.
- `replyTo` (in a form's chat): the id of a submit of the form whose written
  text you answer (a remark typed into one of its text fields). That text
  shows as the reader's message, right before yours.

When a reply in a form's chat decides the question, settle the form with it:
`--settles` on the `workpad append` settles the form whose chat the message is
in (its own, or one written in it), `--settles logger,storage` those forms of the page. Each links to your
message. A name the page doesn't have appends nothing (exit 1). Without it,
the form keeps waiting for the reader. The reader can do the same from the
chat: **Settle** beside Ask, while the form is open, settles it by what is in
the box (posted as their message) or with nothing; settled, it reads
**Reopen**. You get `form:settle` / `form:reopen` (the form plugin's docs).

When you settle on an answer in a chat that is none of the form's options,
put it to the reader as a form in your message: one with a single
`:button[…]` is a choice they can make with one press, and it is a question
of the page like any other.

Your messages show as the agent's, and your own `listen` skips what you
append, while other agents listening on the page get it. A listen on the
whole page (no `--type`) hands out chat messages too; one with `--type
<form name>` does not. So don't add a free-text field
for questions or remarks to a decision form: its chat is for that, and a
submit stays a choice.

A chat is found by its name. Remove or rename a form or a chat block and its
chat stays in the page's dock, a bubble marked as no longer on the page,
read-only for the reader (you can still answer there); bring it back under
its name and the chat is in its place again. `workpad check` names each
such chat until it is back or pruned. So rework a question in its form rather than
replacing the form.

When you take a question or a chat off a page for good, remove its talk too,
so it doesn't stay behind in the dock:

```sh
workpad chat prune <file> <name>
```
