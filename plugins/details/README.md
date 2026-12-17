A collapsible section. The label is the summary line; the body is any
markdown. Use it to keep in-depth explanation out of the way of the main read.
A raw `<details>` tag shows as text (raw HTML runs nowhere): this is the
way to fold. While it
is open, its title stays at the top as you scroll through it, and the title
of a details inside it stacks below.

A link to it, `#details:<its label as a slug>`, opens it.

Directly in a grid, tabs or a timeline, a details is an item as it is, its
label the title: in a grid it is the card, collapsed until opened.

Attributes: `open` (start expanded).

```markdown
:::details[Why remark-directive instead of MDX?]
MDX fails the **whole page** on one stray `<` or `{`. Directives that no
block handles still render as plain markdown.
:::
```

:::details[Why remark-directive instead of MDX?]
MDX fails the **whole page** on one stray `<` or `{`. Directives that no
block handles still render as plain markdown.
:::
