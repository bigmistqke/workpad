A named form, written as markdown. Submitting it appends
`{ id, ts, page, type, action, data }` to the events log, where `type` is the
form's `name`, `action` is the button that was pressed and `data` holds the
inputs. The form starts from its last answer. A link to it is `#form:<name>`; a
second form with the same name on a pad gets no link and says so. A name has
no `:` (those are event types') and no `/` (those are forms in a chat message,
`<chat>/<name>`: see the chat plugin).

The reader can settle an open form from its chat (**Settle**, beside Ask),
by what they typed there if anything, and open a settled one again
(**Reopen**). You are handed these like answers: `form:settle`,
`{ form, message? }` (`message`: their chat message that settled it), and
`form:reopen`, `{ form }`. Rework the pad for a settle; reply in the form's
chat, or `workpad handled <id>`.

The body of `:::form{name=…}` is ordinary markdown, and inputs are inline
directives that can sit anywhere in it: in a paragraph, a list, a table
cell, a heading, a grid card. So a question sits with everything that
explains it.

**A form is visual.** It is an enclosure: it holds one decision's whole
problem space and shows it, rather than telling it. Above the options, the
problem: a screenshot, a diagram of how it works now, the numbers as a
chart. Then each option, shown: a sketch or a diagram per option, in
`tabs` inside the form or one under each option. Words only for what a
picture can't show. Nothing about the decision lives outside the form.
A simple choice (a yes or no, a name) stays simple: it needs no picture.

````markdown
:::::form[Where does a new message's chat go?]{name=placement}
Now a chat opens at the end of the pad, far from its question:

```mermaid
flowchart LR
  Q[The question] -.-> P[(the rest of the pad)] -.-> C[Its chat]
```

::::tabs{same-height}
:::item[Under its question]
```mermaid
flowchart LR
  Q[The question] --> C[Its chat] --> P[(the rest of the pad)]
```
:::
:::item[Docked beside the pad]
```mermaid
flowchart LR
  P[(The pad)] --- D[Docked: its chat]
```
:::
::::

- :radio[Under its question]{name=where recommended}
  Read together; the pad grows under it.
- :radio[Docked beside the pad]{name=where}
  Stays in view while scrolling; needs a wide window.
:::::
````

| input | written as | sends |
| --- | --- | --- |
| one choice | `:radio[This week]{name=when}` per option, or a `- ( ) This week` item | the picked label's text, or `null` |
| an answer not on the list | `:radio[Other]{name=when other}` (or `:checkbox[…]{… other}`) | what the reader typed in its box |
| several choices | `:checkbox[Android]{name=phones}` per option, or a `- [ ] Android` item | an array of the checked labels |
| one checkbox | `:checkbox[I read it]{name=read}` | `true` or `false` |
| text | `:text[Title]{name=title placeholder="a short name"}` | the text |
| more text | `:textarea[Notes]{name=notes}` | the text |
| number, date, range | `:number[Count]{name=count min=0 max=10}`, `:date[Due]{name=due}`, `:range[…]{name=… min=0 max=100}` | the value |
| dropdown | `:select[Target]{name=env options="staging, production"}` | the picked option |
| fixed value | `:hidden{name=version value=2.3}` | the value |
| buttons | `:button[Approve]` `:button[Hold]` | which one is `action` |

- The label in `[…]` is markdown. An option sends its label as plain text
  (`:radio[This **week**]` sends `This week`), unless `value=…` says what
  to send instead. Let the label be the answer: it is what the log, the
  agent and the finished question read. A `value=` that says less
  (`value=a`) makes the answer say less; the finished question still
  shows the option's label for it, while the option is on the pad.
- `other` makes an option for an answer not on the list: it has a text box,
  typing in it picks the option, and it sends what was typed (`placeholder`
  says what goes in the box). Prefer it to a separate free-text field.
- `recommended` tags an option as the writer's recommendation; it is never
  preselected, so a choice is only made by picking it. `checked` does
  preselect one; use it for defaults, not for decisions.
- Without a `:button`, the form gets one `Send` button. The first button is
  the primary one.
- `value=…` on `:text`, `:textarea`, `:select` and the others sets what
  they start with.

**Choices as list items.** In a form, a list item that starts `( )` is a
radio choice and one that starts `[ ]` a checkbox choice, each sending its
label (as plain text) like `:radio` and `:checkbox`; `(x)` and `[x]`
preselect it. The label is the item's first line, markdown and all (code, a
link); what follows it in the item explains it, as under a `:radio`.

```markdown
:::form[Which logger?]{name=logger}
- ( ) Pino
- (x) `console` and jq
- ( ) [Winston](https://github.com/winstonjs/winston)
:::
```

:::form[Which logger?]{name=logger}
- ( ) Pino
- (x) `console` and jq
- ( ) [Winston](https://github.com/winstonjs/winston)
:::

All the radio items of a list are one group, and a list's checkboxes
another. A group is named after the form (`logger` above sends
`{ "logger": "Pino" }`; checkboxes send an array of labels, or `true` /
`false` for a lone one); a form's further lists are named `<form>-2`,
`<form>-3`, … in the order they are written. To name a group, or for
`recommended`, `other` or `value`, write the choice as `:radio` or
`:checkbox`; both ways can share a form. Outside a form a `- [ ]` item stays
a state in a list of them and `- ( )` stays text.

**Options with what they mean.** When the options of a decision need
explaining, put each one at the start of a list item, with its explanation
under it. Such an item reads as a row to pick:

````markdown
:::form[Where are answers kept?]{name=storage}
- :radio[One log per project]{name=where recommended}
  Simple, and the agent waits on one file.
- :radio[One log per pad]{name=where}
  Pads can be moved with their answers.
- :radio[Somewhere else]{name=where other placeholder="where?"}
:::
````

:::form[Where are answers kept?]{name=storage}
- :radio[One log per project]{name=where recommended}
  Simple, and the agent waits on one file.
- :radio[One log per pad]{name=where}
  Pads can be moved with their answers.
- :radio[Somewhere else]{name=where other placeholder="where?"}
:::

An option's explanation can be any markdown: a code block, a table, a
picture, a `:::details` block. Indent it under the item, and mind the
colons: a container inside the form needs fewer colons than the form, so
write the form as `::::form` around a `:::details`.

**Inputs anywhere.** Since an input is a word-sized element, any layout
can hold one: a card per option in a grid, a checkbox per row of a table.

`````markdown
:::::form[Ship v2.3 to production?]{name=deploy-review}
::::grid{cols=2}
:::item[:radio[Staging]{name=env}]
Runs the migration on a copy first.
:::

:::item[:radio[Production]{name=env recommended}]
The migration is reversible.
:::
::::

:button[Approve] :button[Hold]
:::::
`````

:::::form[Ship v2.3 to production?]{name=deploy-review}
::::grid{cols=2}
:::item[:radio[Staging]{name=env}]
Runs the migration on a copy first.
:::

:::item[:radio[Production]{name=env recommended}]
The migration is reversible.
:::
::::

:button[Approve] :button[Hold]
:::::

**A form is a window.** On the pad a form is a framed window: a bar on
top with the question's title and where it stands ("● open",
"● sending", "● not received", "● received", "● not sent"), and the
form under it. The title is its label, `:::form[Which logger do we use?]{name=…}`:
the way to write it, a whole question that stands on its own (no "1."),
since ☰, the finished question and the agent show it with nothing around
it. Without one, the title is taken from its first block when that is a title: a heading, a paragraph all in
bold (`**Which logger?**`), or a paragraph that starts with a question in
bold (`**Is this it?** More words…`, the words after it staying in the
form). Its first sentence (up to the first "?" or ".") moves into the bar,
the rest of the block staying at the top of the form; anything else stays
in the form and the bar has only where it stands. Every window's title, a
form's as a chat's, is set in the same face (`--wp-window-title-font`, the
serif). Directly in a grid, tabs or a timeline, a
form is an item as it is, the label its title: in a grid the form is the
card, not a card around a form.

**Folding an open form.** The chevron at the end of an open form's bar,
or a click on the bar (not on a link in its title), folds the form to its
bar, and unfolds it. Folded, it keeps its title and where it stands
("● open"), and its chat at its foot stays under the bar, the talk
going on; chats written in its prose (and its own, when placed there)
fold with the question. It still waits for an answer: it is counted in the
pad's bar, ☰ and the overview, and going to it from there, or by a
`#form:<name>` link, unfolds it. What the reader folded is theirs, kept
in the pad's address (`?fold=`) across reloads and the pad's updates. A
finished form folds its own way (below).

Finished (an agent received or handled the answer, or it was settled), the
window folds to a card: its bar has the chevron, ✓ and the question's first
sentence ("received by …" while an agent is on it, "in the chat" for one
settled there); then the answer after a ↳, in the
options' own words (an option sent as `value=a` shows its label), and a bar at its foot
for each of its chats: the form's own one is the speech bubble and how many
messages it holds ("3 messages"), as the open form's bar is the bubble alone,
another its title; then its unread badge while there is any, and ↘. A click on
the bar opens that chat under the question, every message and its box, to talk in there; its ↘ docks it.

The chevron, or a click on the card, unfolds it: the question again, still
finished (it counts nowhere as waiting, and the agent hears nothing). Its bar
keeps the decision in a word (`✓ received` while an agent has only received it, `✓ handled` once it has handled it; who and when in its tooltip), the answer is marked
"✓ your answer" and the options not picked step back. Settled in the chat, the
settling message is quoted at its top, ↗ to it, and nothing is picked. Picking
another option is a change: the bar says `● changing`, **Change** sends it
as a new answer, **Keep** puts the answer back (settled in the chat: **Answer**
and **Keep**); their tooltips name the answers. The chevron, or a click on the bar, folds it again, dropping a change not sent.
Which you unfolded is kept like the other folds; going to it (☰, a link)
unfolds it. Its chats sit at its foot, as on an open question.

**Wide: room for its sketches.** A form written `wide`
(`:::form[…]{name=x wide}`) runs past the text column, as wide tabs or a
wide window do, and what is inside it fills that width: a sketch of a
layout, tabs of versions side by side.

**Parked: an idea set aside.** A form written `parked` waits for no one
until it is answered: a card on a pad of follow-ups whose button starts
the work. It shows folded to its bar, its title and "● parked" (muted, no
"● open"); a click on the bar, or its chevron, unfolds it, button and
all, as for any open form. It is not counted as open anywhere (the pad's counts, the overview,
`workpad status`, the turn-end check); an answer to it is handed out as any
form's, and from then on it is a form like any other.

```markdown
:::form[Delete a pad from the overview]{name=start-overview-delete chat=false parked}
A card's menu could archive it, destroy behind a confirm.

:button[Start it]
:::
```

Forms don't nest, and inputs belong inside a form: outside one they show
but send nothing.

**A chat under every form.** The reader can ask about a question without
answering it: at the foot of every form is a chat (see the chat plugin),
named after the form, whose messages are never a submit, so talking about a
choice never makes it. Answer there with `workpad append --type chat:message
--data '{"chat":"<form name>"}' --text-file -` (the text on standard input), and don't add a free-text field
for questions to a decision form. A form that asks nothing to talk about (a
lone button that starts something) can leave its chat out:
`:::form{name=start chat=false}`.

**More chats in a form**, between its prose: a chat block written in a form
is one of its chats, named in the form, `<form>/<name>`. A bare `::chat`
there is the form's own chat, put there instead of at its foot. Each shows
as a band across the form, edge to edge: its bar (a speech bubble, the
form's bar naming the question; ☰ and the dock name it `pick` for `logger/pick`;
and its unread badge while there is any, ↘), every message and its box. Settle works from any of
them, and `workpad append --settles` without names settles the form from
any of them.

```markdown
:::form{name=logger}
**Which logger?**

Pino writes JSON lines; jq reads them back.

::chat{name=speed}

Whichever we pick, the name goes in the config.

::chat

:radio[pino]{name=x} :radio[console + jq]{name=x}
:::
```

Here the chats are `logger/speed` and `logger` (the form's own, placed
above the options); `#chat:logger/speed` links to the first. A chat's name
in a form has no `/`.

**A button that is an action, not a question.** A form is a question: until
it is answered it waits for the reader. A button that only has the agent do
something (Investigate, Retry, Redeploy), maybe once per item of a list, is an
`action` (see the action plugin): never open, pressable again, and its data
says which item it is about.

A hand-written `<form>` shows as text, as all raw HTML in a pad does:
write this block.
