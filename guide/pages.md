# Pages

Each page is a conversation between you and the agent that writes it:
forms you answer, a chat under each form, comments on any passage, and a
page that shows at a glance what waits on whom.

````markdown
# Release plan

The parser is rewritten and its tests pass; the docs are not started.

::::grid{cols=2}
:::item[Parser :badge[done]]
Rewritten, all tests pass.
:::

:::item[Docs :badge[todo]]
Not started.
:::
::::

:::form[When do we ship the docs?]{name=ship}
- :radio[This week]{name=when recommended}
  The docs are small; ship and follow up.
- :radio[Next week]{name=when}
  Ship with the docs complete.
:::
````

- **Forms.** A form's label is its question (`:::form[When do we ship?]`),
  each option a list item that sends its own label: the question and the
  answer read the same in the bar, in ☰, on the finished question and to
  the agent. The writer's recommended option is tagged, never preselected,
  so a choice is only made by picking it. What you type is kept until you
  send it, across live updates and reloads. Sending confirms itself.
- **A chat under every form,** to ask about a question without answering
  it: a message is never a submit. `:::chat{name=…}` puts one anywhere,
  and in a form adds another chat to it, between its prose. A form is a
  window: its bar holds the question and where it stands ("● unanswered").
  Each chat is a window where it is (in a form, a band across the form's,
  a speech bubble in its bar for its title), its title in its bar (its
  label, else its name) and, while you have unread messages there, a
  badge with how many, left of its ↘; it shows every message and the box
  to reply in. You read and answer a chat where it is. Its ↘ (or the
  same ↘ by its row in ☰) docks it, when you want to keep talking while you read elsewhere: the chat's
  window lifts out of the page to the bottom right, above the bar, where it
  stays while you scroll, and a slim bar in its place says "in the dock" (a
  click on that brings it back). On a wide screen (from 1240 px) it grows up
  to under the header and wider with the screen, and the page moves left to
  stay centred beside it, so it covers nothing. It is the same chat, not a copy: what you
  typed, where you were in it and a link to one of its messages are its
  own. One chat at a time: docking another puts the first back, and its ✕
  does too; its ↖ puts it back and takes you there. Esc and a click
  elsewhere leave it docked, and ☰ opens over it. Nothing docks by itself
  when the agent writes. The docked chat is in the page's address (`?dock=chat:<name>`), so a link or a reload keeps it docked. An open form and a chat fold
  to their bar: the chevron at the bar's end, or a click on the bar, folds
  it and unfolds it. Folded, an open form still says "● unanswered" and
  still waits for you; a folded chat's bar still counts its unread
  messages, and a new one unfolds nothing. What you folded is in the page's
  address (`?fold=`); going to it from ☰, a pill or a link unfolds it.
- **What waits for you.** Your to-do, not whether an agent's process runs:
  a question you haven't answered (or one the agent asks again), and a
  message from the agent you haven't read (a reply to your comment, a chat
  message). A message is read once it has been in view, and that is
  recorded in the log, so it holds in every browser. An answered form waits
  for an agent to receive it; once one has it, the question is finished and
  its window folds. Its bar has a ✓, the question, and,
  when there is more to say, "received by \<agent>" while the agent is on
  it or "in the chat" for one settled in its chat; its chevron (or a click
  on it) unfolds it, the question again with your answer picked and still
  decided: pick another option and Change sends it, Keep puts the answer
  back, the chevron folds it again. Under it, after a ↳, the answer: what you chose, in the options' words (several answers each on a line, under the
  button you pressed) and what you wrote, or the message that settled it.
  At its foot, a bar for each of its chats: the question's own is the speech
  bubble and how many messages it holds, another its title; its badge while it
  has unread messages, and ↘; a click on the bar opens that chat under the
  question, every message and its box, to talk in there (a click on its
  own bar folds it again); its ↘ docks it.
  Folded, it shows none of the chats' messages: a new one from the agent
  is counted on the chat's bar and in ☰, and opens nothing. A form you are
  writing in a chat of doesn't fold from under you. An open
  question says "● unanswered" in its bar.
- **The bar at the bottom right.** One floating pill: what waits for you,
  one pill per kind and drawn as the overview's (an icon and how many),
  each only while there is any, then ☰. The pills go to the next open
  question (a box with a tick), the next unread message (a speech bubble,
  whose ✕ puts it away until another comes), the next answer not received
  (a clock) and the next new block ("new"); a shift-click to the one
  before; once you went to one, the number says where you are among them
  ("2/5"). ☰ opens the page's table of contents above the bar, numbered as
  the page is: its `##` and `###` (2, 2.1), and under them its questions
  (a box, ticked once decided; its own chat a bubble at the line's end),
  its other chats (a bubble) and its comments (a bubble with two lines),
  the page's own chat last; an icon is blue while it waits for you; the
  section you are reading is lit. **All · Forms · Chats · Needs You ·
  Dangling** at its foot: everything on the page; the questions; the
  chats and comments (two toggles above them hide either kind); only what
  waits for you (the default, with a dot while something does); and, while
  there is any, what is no longer on the page (a chat whose form or block
  was removed, a comment whose text is gone); your choice is kept.
  A heading's line takes you to the heading, a question's to the question;
  its chat's bubble, a chat's or a comment's line to that chat, open in
  place with the new messages marked; ↘, on hover, docks
  the chat, or puts it back. Esc or a click outside closes it. The tab title
  gets a `(!n)` prefix.
- **Where what you sent went.** Beside an answer, a chat message or a
  comment, in a small line: "not received: no one follows this page — it
  waits until an agent listens", or "not received: \<agent> isn't listening"
  when the agent that follows the page runs no listen (it stays in the log
  for whoever listens next), "waiting for an agent to receive it", "received by \<agent>", "handled". One no
  agent received after 10 minutes says "not received after 10 min" in the
  warning colour, and a pill in the bar at the bottom right goes to each (a clock: "not received"). A send
  the server doesn't answer is tried again a few times (never appended
  twice); one that never gets through says so, with a button to try again.
- **Who listens.** The dot at the end of the header is green while the page
  is live and its answers reach its agent: one that follows the page (made,
  showed or listened on it) listens there, or, on a page nobody follows,
  anyone listens. In the warning colour when the page's agent isn't
  listening ("Job isn't listening; answers wait unreceived"), whoever else
  listens; grey when nobody follows or listens (answers wait in the log),
  and a ring while the page reconnects. A click on it lists who listens,
  each by name (`--agent`, `WORKPAD_AGENT`, or an agent's session), and
  which of the page's agents isn't listening.
- **What waits on other pages.** The header shows an inbox with how much
  waits for you on other pages; it opens a list of those pages, and a page
  in it opens at the first thing. The overview marks the same pages with
  the inbox.
- **Messages are markdown.** Comments, replies and chat messages, yours
  and the agent's: code, lists, links, `#12`, rendered like a page, but
  blocks show as written. Raw HTML shows as text there too (below).
- **Pictures in a chat.** Paste or drop a screenshot into a chat's box: it
  is uploaded to the project's `.workpad/assets/chat/` and put in your message
  as `![](…)`, where the cursor was; a click on it opens it large. The
  agent is handed the file's path with your message, so it can look at it,
  and shows you one by naming a file in its own message (`![](shot.png)`).
  It needs no token, as a message doesn't, but is refused from another
  site's page; it takes png, jpeg, gif or webp, up to 20 MB.
- **Who said what.** Each agent in a chat shows as itself: its messages
  under the name it gave itself (`workpad agent name`), else the first four
  characters of its session, the whole id on hover; a new run where the
  author changes, and a colour of its own, the same on every page, on its
  name and its bubble's left edge. Two agents in one chat are told apart at
  a glance.
- **Comments.** Select any passage and comment on it; the agent replies in
  the thread or edits the page. Passages are found again after edits. A
  thread with a reply you haven't read has a dot on its badge.
- **What changed.** A block you haven't seen gets a bar until it has been
  in view a moment. What you saw is kept in the log (`workpad:flag`), not
  the browser, so coming back, in any browser, shows what changed since,
  and the page's status counts it. `:::quiet` content never counts as new.
- **Reading.** Updates keep your place: focus, typed values, what you
  unfolded and scroll. A frame with breadcrumbs, the time of the last
  update and a theme toggle. Numbered headings. An overview of the
  project's pages and markdown documents, and repository files rendered at
  `/-/`.
- **No HTML runs on a page.** Raw HTML in a page or a message shows as the
  text it is, so nothing written into a page can run a script there or
  send a form elsewhere: all projects of a server share its origin. Write
  the block instead (`:::details[…]` for `<details>`, `:::form` for a
  form, `![](…)` or `::image{src}` for `<img>`); `workpad check` names each
  raw tag and what to write. A `<` meant as text is `\<`. A link or an
  image goes only to http(s), mailto or the server's own addresses. HTML
  meant to run goes in a `:::iframe` sketch: it is served from an address
  of its own (`/_/sandbox/…`), sandboxed, and reaches nothing of the page.
  Pages are sent with a Content-Security-Policy that runs only the
  server's own scripts.
