One pane, its items as tabs, one showing at a time: an A/B, versions of a
design, the parts of an answer, a before and an after. It is a window, so ⤢
fills the browser window with it.

A heading at the block's shallowest heading level starts an item, its title
the tab's label, and so does a `---`: an untitled item, whose tab is its
number. A row of tabs too long for the header scrolls sideways; ‹ › step
through the items, and so do ← and → when the block has the focus (a click
in it) or fills the window.

The items are laid over each other, so the pane is as tall as the tallest
and switching doesn't move the page. Which item shows stays when the page
updates, even when an item is added before it.

A link to an item, `#tab:<its title as a slug>` (`#tab:switch-the-reads`),
or `#tab:<its number>` for an untitled one, shows that item.

Attributes: `wide`, `height`.

```markdown
:::tabs[Two headers]
### A
The label on the left, the buttons on the right.

### B
Everything centred.
:::
```

:::tabs[Two headers]
### A
The label on the left, the buttons on the right.

### B
Everything centred.
:::
