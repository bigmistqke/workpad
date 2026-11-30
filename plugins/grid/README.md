Cards in a responsive grid, one per item: an `:::item[Title]` container,
titled by its label (without one, an untitled card). The card's body is any
markdown, other blocks and headings of any level included. The grid takes
one colon more than its items: `::::grid` around `:::item`.

A label that ends in a badge (`:::item[Parser :badge[done]]`) shows it at
the card's right edge.

A `:::form` or a `:::details` directly in the grid is a card as it is, not
wrapped in a card of its own: `:::form[Docs]{name=docs}` is the card,
titled `Docs`, with the question in it. Write it without an `:::item`
around it.

Attributes: `cols` (target column count on a wide screen, default 3),
`narrow`.

```markdown
::::grid{cols=3}
:::item[Parser :badge[done]]
remark + remark-directive.
:::

:::item[Islands :badge[active]]
Solid components mounted per block.
:::

:::form[Docs :badge[todo]]{name=docs chat=false}
Start on them? :button[Start it]
:::
::::
```

::::grid{cols=3}
:::item[Parser :badge[done]]
remark + remark-directive.
:::

:::item[Islands :badge[active]]
Solid components mounted per block.
:::

:::form[Docs :badge[todo]]{name=docs chat=false}
Start on them? :button[Start it]
:::
::::
