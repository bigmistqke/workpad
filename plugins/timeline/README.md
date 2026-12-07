Steps in order down a line, a dot per step: what was done and what it showed.
Each step has room for full sentences, unlike a diagram's boxes.

Each step is an `:::item[Title]` container (or an item of a list, see
below), titled by its label; without a
label it is untitled. The timeline takes one colon more than its steps:
`::::timeline` around `:::item`. Headings in a step are the step's own, at
any level, and stay headings in its body ("What it does", "Result"). A
step's body is any markdown, blocks too: a takeaway that should stand out
can be an alert, `> [!TIP] The takeaway`. A badge ending a step's label sits
at its right. A `:when[2026-11-21 10:43]` in a step's label is when it
happened: shown above the title, as written. It works in any heading too,
on the page or in a step's body: wherever it is written in the heading, it
shows above it, and it is not in the heading's anchor. A `:::form` or a `:::details` directly in the timeline is a
step as it is, its own label its title.

**A list as its steps.** A timeline that holds a markdown list takes the
list's items as its steps, without `:::item`. An item's first line is the
step's title, a `:when[…]` in it shown above the title as in a label; the
rest of the item is the step's body, any markdown, a `<details>` too. A
list inside an item is that step's sub steps. In a task list, `[x]` fills
the step's dot and `[ ]` leaves it open; the first `[ ]` is the current
step, its dot ringed (`aria-current="step"`), and in the sub steps of the
current step their first `[ ]` again. A plain `- ` item is an ordinary
step. The body starts on the line after the title, or after a blank line.
Each such step has an anchor, `#step:<its title's slug>` (its box and
`:when` left out, a repeat numbered `-1`, `-2`): a link goes to it, and
`workpad tick`, `add --after`, `move`, `set` and `remove` take it.

````markdown
:::timeline
- [x] Baseline :when[2026-12-07 18:40]

  Time the whole suite on main, on a quiet machine.

  <details><summary>How it went</summary>

  425 s, 284 tests.

  </details>
- [ ] Sleeps

  Replace fixed sleeps with waits for what the test can see.
  - [x] The form tests
  - [ ] The chat tests
- [ ] The slowest 15
:::
````

**Sub steps.** A timeline inside a step is that step's sub steps: drawn a level
in, on a thinner line, and a timeline inside one of those again a level
further, to any depth. Each container takes one colon more than what it
holds: the step around a timeline five, the timeline around that step six.
That is also how steps are grouped: a step for the group, its steps in a
timeline inside it.

````markdown
::::::timeline[Steps so far]
:::item[:when[2026-11-21 10:43] Made a minimal repro :badge[done]]
A chain of 6,400 closures overflows the stack: the crash is the chain, not
Solid.
:::

:::::item[Counted the visits]
5,150 visits for 100 links: each link walks the whole chain again.

::::timeline
:::item[With the probe off]
#### What it does
Runs the same chain with the probe switched off.

#### Result
The same 5,150: the probe isn't what walks it.
:::

:::item[With the cache on]
100 visits: one per link.
:::
::::
:::::
::::::
````
