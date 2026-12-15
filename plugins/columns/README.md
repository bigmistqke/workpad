Columns side by side, as on a kanban board: one per item, an
`:::item[Title]` container, a window with its title in the bar (without a
label, a column without a bar). The column's body is any markdown, other
blocks included. The block takes one colon more than its items:
`::::columns` around `:::item`. A column per stage, per person.

The row runs wider than the text, up to the page's width, and scrolls
sideways when its columns don't fit. A column taller than its cap scrolls
itself, its bar staying on top. The overview's board is laid out the same.

Keep it to a few short columns. Columns that are long or many put a
scrollbar inside a scrollbar, sideways for the row and down in each column,
and the reader loses their place. A list of forms or notes reads better
one under another, without the block.

A `:::form` directly in the block is a column as it is, its bar the
column's: it folds, answers and folds up finished as anywhere on the page.
Write it without an `:::item` around it. A `:::details` directly in it is
in a column of its own.

Attributes: `width`, each column's width (default `300`; a number is
pixels, or a CSS length: `20rem`), and `height`, the row's height, as on
every box: its columns share it, each as tall as its cards and at most the
row, scrolling its own list past that (a number is pixels, or a CSS length:
`500`, `60vh`). Without it the row is as tall as its tallest column.

```markdown
::::columns{width=280 height=60vh}
:::item[Parser :badge[done]]
- remark + remark-directive
- tests pass
:::

:::item[Islands :badge[active]]
Solid components mounted per block.
:::

:::form[Docs :badge[todo]]{name=docs chat=false}
Start on them? :button[Start it]
:::
::::
```

::::columns{width=280 height=60vh}
:::item[Parser :badge[done]]
- remark + remark-directive
- tests pass
:::

:::item[Islands :badge[active]]
Solid components mounted per block.
:::

:::form[Docs :badge[todo]]{name=docs chat=false}
Start on them? :button[Start it]
:::
::::
