A button the reader presses to have the agent do something now: an action,
not a question. Nothing about it waits for the reader: it is never open or
unanswered (not in `workpad status`, the page's counter, the overview or the
reminders), it has no chat under it, and it doesn't keep a last answer. Each
press is an event of its own, handed to the agent as an answer is.

    :action[Investigate]{name=investigate call=c-8812}

A press appends `{ id, ts, page, type, action, data, at }` to the events log:
`type` is the action's `name`, `action` the button's label, and `data` every
other attribute, as strings: `{ "call": "c-8812" }`. That data is how the agent
knows which item it is about. `at` is where on the page it was pressed, as the
page knew it: the title of the item it is in (a timeline's step, a grid's
card), the heading it is under, and the `#…` that goes there:

```json
{ "type": "investigate", "action": "Investigate", "data": { "call": "c-8812" },
  "at": { "item": "Call from +31 6 1234 5678", "heading": "Calls today", "anchor": "#calls-today" } }
```

- A name has no `:` and no `/`, as a form's. Give an action a name of its own,
  not a form's.
- The same action can be on a page any number of times, one per item of a
  list: its data tells them apart. That is what it is for.
- `name`, `id`, `class`, `compose` and `title` are the block's own; every
  other attribute is data.
- The reader can press it again: each press is a new event.
- The button says how a press went: sending, sent, then beside it whether an
  agent received it and when it was handled.

**A dashboard of events.** An item per event, each with its action:

`````markdown
## Calls today

::::timeline
:::item[:when[09:12] Call from +31 6 1234 5678 :badge[missed]]
Rang for 40 seconds, no voicemail.

:action[Investigate]{name=investigate call=c-8812}
:::

:::item[:when[10:47] Call from +44 20 7946 0000]
Two minutes, transferred to sales.

:action[Investigate]{name=investigate call=c-8813}
:::
::::
`````

**With inputs.** When the reader should say something with the press,
write the action as a container around inputs and buttons, as a form is (the
form plugin's `:text`, `:select`, `:hidden`, `:button` and the others): what
they hold is its data, and a container takes no other attribute (a fixed
value is a `:hidden`). Without a `:button` it gets a Send button.

````markdown
:::action{name=redeploy}
:select[Environment]{name=env options="staging, production"}
:hidden{name=service value=api}
:button[Redeploy]
:::
````

**Getting the presses.** They come as answers do: through your session's
channel, or `workpad listen` (`--type investigate` for one action's alone).
Act on each, then `workpad handled <id>` (or reply in a chat): until then it
counts as received and not handled, and a listen hands it out again.
`workpad thread <id>` shows a press with where it was pressed and the
action as written there.
