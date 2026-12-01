A status as a word, small and inline wherever text goes: in a heading, a
table cell, a list item, a sentence. A grey dot before it, unless it says
otherwise.

```markdown
### Parser :badge[done]

| step | state |
| --- | --- |
| parse | :badge[done] |
| render | :badge[active] |
| docs | :badge[todo] |

The release is :badge[blocked] on review.
```

### Parser :badge[done]

| step | state |
| --- | --- |
| parse | :badge[done] |
| render | :badge[active] |
| docs | :badge[todo] |

The release is :badge[blocked] on review.

Its look, each attribute off unless set, each colour a name from the
palette `red orange yellow green blue violet pink grey` (tuned per theme, so
the text reads on the page and on a fill):

- `color`: the dot and the text.
- `background`: a fill behind them; the text takes the palette's readable
  shade for it, so `{background=red}` alone is a red pill.
- `border`: an outline.
- `live`: the dot pulses (still for a reader who asks for less motion).

A fill or an outline stands without the dot, unless it is `live`.

```markdown
:badge[busy]{color=green live} :badge[you]{background=red} :badge[on hold]{color=orange border=orange}
```

:badge[busy]{color=green live} :badge[you]{background=red} :badge[on hold]{color=orange border=orange}

**Presets** name looks, in the config: a badge whose word is the name takes
its preset (`:badge[you]`, the word as its text lowercased, other characters
a `-`), and so does one that names it (`:badge[Jonathan]{preset=person}`). A
preset sets any of the badge's own attributes, and nothing else.

```ts
// .workpad/config.ts
import badge from '@bigmistqke/workpad/badge'

export default defineConfig({
  plugins: [
    badge({
      presets: {
        you: { background: 'red' },
        'on hold': { color: 'orange', border: 'orange' },
        busy: { color: 'green', live: true },
        person: { color: 'violet' },
      },
    }),
  ],
})
```

The built-in words are presets too: `done ok yes good` green,
`active new info` blue, `open todo maybe warning` orange,
`blocked no bad error` red. A project's preset of the same word replaces one.

Most specific wins, attribute by attribute: the badge's own attributes, then
its `preset=`, then its word's preset. An unknown colour, preset or attribute
is listed by `workpad check` and shown above the page; a bad preset stops the
config from loading, saying which.

A badge that ends a heading sits at its right edge: a page's heading, a grid
card's, a timeline step's. A block of your own can have the same for a title
that isn't a heading, with a `data-wp-title` attribute on it. A badge is not
in a heading's anchor, nor in an item's: `### Parser :badge[done]` is
`#parser`, so a link to it holds while the badge changes.
