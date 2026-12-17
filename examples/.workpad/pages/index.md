---
labels: [home]
---

# Example pads

Each pad here is a page an agent wrote for a real job. Find your job, read its pad, then write yours the same way. Its markdown is one command away: `workpad -C examples get <pad>`.

*Why a grid: seven jobs side by side, each a card with where to go and when.*

::::grid{cols=2}
:::item[Ask for a decision]
[ask](ask): you need the reader to choose before you go on. Forms, their chats, a parked idea.
:::

:::item[Compare options]
[compare](compare): two or more ways to do it, shown rather than told. Sketches in tabs, cards, a gallery.
:::

:::item[Report progress]
[progress](progress): work that runs for a while. A task list, a timeline, a board of columns.
:::

:::item[Review code]
[review](review): a change for the reader to read and comment on, line by line.
:::

:::item[Explain]
[explain](explain): how something works, for someone new to it. Diagrams, folds, notes.
:::

:::item[Discuss]
[discuss](discuss): talk that isn't one question. Chats, comments on a passage.
:::

:::item[Act]
[act](act): the reader says "do it now". Action buttons, the terminal drawer, the running app.
:::
::::

## Before you write

*Why an alert: the one rule that holds for every pad.*

> [!TIP] Write blocks, not HTML
> Raw HTML shows as text on a page. A block does the job: `:::details`, `:::form`, `::image`. HTML runs only inside an `:::iframe` sketch. `workpad check <page>` says what is wrong before the reader sees it.

*Why a table: a few commands, looked up rather than read.*

| to | run |
| --- | --- |
| see the blocks, by what they are for | `workpad docs` |
| read one block's syntax | `workpad docs <block>` |
| serve these pads | `workpad -C examples show index` |
| bring them to life (task lists, chats, answers) | `examples/seed.sh` |
| put a pad away once it did its job | `workpad archive <page>`, or `workpad destroy <page>` for a throwaway |

Every pad carries `labels` in its frontmatter, and the overview makes a column per label; its first heading is its title.
