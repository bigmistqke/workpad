A highlighted box, written the way GitHub, Obsidian and most markdown tools
already write it: a quote that starts with its type. A title can follow the
type (as in Obsidian); without one, the box is named after its type.

```markdown
> [!WARNING] Heads up
> Solid 2 is a release candidate; APIs can still move.
```

> [!WARNING] Heads up
> Solid 2 is a release candidate; APIs can still move.

The types: GitHub's `NOTE`, `TIP`, `IMPORTANT`, `WARNING` and `CAUTION`, and
Obsidian's `SUCCESS`, `DANGER` and `QUESTION`, in any case (`[!tip]`). Any
other type is a quote like any other, as on GitHub.

The quote's lines are any markdown: a list, code, a diagram, other blocks,
each line behind `> `.
