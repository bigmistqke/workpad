One pane, its items as tabs, one showing at a time: an A/B, versions of a
design, the parts of an answer, a before and an after. It is a window, so ⤢
fills the browser window with it.

Each item is an `:::item[Title]` container, its label the tab's label;
without a label it is untitled, and its tab is its number. Inside an item,
headings of any level are its content. The tabs take one colon more than
their items: `::::tabs` around `:::item`. A `:::form[Title]` or a
`:::details[Title]` directly in it is an item as it is, its label the tab.
A row of tabs too long for the header scrolls sideways; ‹ › step through
the items, and so do ← and → when the block has the focus (a click in it)
or fills the window.

The pane is as tall as the item showing, so a short tab is not left in the
room of a long one. Which item shows stays when the page updates, even
when an item is added before it.

With `same-height` the items are laid over each other: the pane is as tall
as the tallest, and switching moves nothing. Use it for versions of one
design to flip between in place, where what changes should be all that
moves. `height=` makes the pane a box of that height that shares its room,
flex-style: text keeps its size, and pictures, diagrams, sketches and chats
take what it leaves, each an equal part, a picture shrunk to fit and never
grown past its own size. A box in it (a window, tabs) takes its part and
shares it in turn; inside, the box decides, so their own `height`s do
nothing there (`workpad migrate` drops them).

A link to an item, `#tab:<its title as a slug>` (`#tab:switch-the-reads`;
a badge or a `:when` in the title is not in it), or `#tab:<its number>` for an
untitled one, shows that item.

Attributes: `wide`, `height`, `same-height`. Tabs are wide only when they
say so: a wide sketch in one of their items doesn't widen them.

```markdown
::::tabs[Two headers]
:::item[A]
The label on the left, the buttons on the right.
:::

:::item[B]
Everything centred.
:::
::::
```

::::tabs[Two headers]
:::item[A]
The label on the left, the buttons on the right.
:::

:::item[B]
Everything centred.
:::
::::
