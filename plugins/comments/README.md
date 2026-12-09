## Comments

The reader can select text on any page and comment on it, or comment on
whole lines of a code block (a "+" beside each line; dragging it takes
several). Each comment comes to you as an event on the page, like a form
answer:

```json
{"id":"…","page":"plan","type":"comments:new","data":{"quote":"the selected text","before":"…","after":"…","block":3,"text":"their comment"}}
```

On lines that say where they are from, `data.at` says it too: in a
`diff` fence, `"src/a.ts:12"` (a line of the new file), `"src/a.ts (old):9"`
(a removed line), or `"src/a.ts:12 – src/a.ts:15"` for several. Any block
can say where its parts are from with a `data-wp-at` attribute.

Replies to a thread come as `comments:reply` (`data.replyTo` is the comment's
id), and `comments:resolve` when the reader closed it. A thread stays on the
page until the reader closes it. Answer every comment in its thread,
whole, the reply's markdown on standard input:
`workpad append --page <file> --type comments:reply --data '{"replyTo":"<comment id>"}' --text-file -`.
The reply handles it; `workpad handled` refuses a comment. The reply is
checked as a page is: one with a problem (a link to a place the page
doesn't have) is refused, its problems printed and nothing appended (exit
1); fix it and send it again.

- **It asks a question:** the answer (the explanation, the options, a
  diagram) goes in the reply, not on the page.
- **It asks for a change, or the talk settled one:** edit the page, and end
  the reply with a link to the section you changed.

Your replies show as the agent's, and your own `listen` skips what you
append, so you don't hear your own replies. Comments and replies are
markdown: code in backticks or fences, lists, links, `#12`, a
```mermaid diagram; raw HTML and directives (`:::…`, `:button`) show as
written.
