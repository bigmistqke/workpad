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

The items are laid over each other, so the pane is as tall as the tallest
and switching doesn't move the page. Which item shows stays when the page
updates, even when an item is added before it.

A link to an item, `#tab:<its title as a slug>` (`#tab:switch-the-reads`;
a badge or a `:when` in the title is not in it), or `#tab:<its number>` for an
untitled one, shows that item.

Attributes: `wide`, `height`.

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
