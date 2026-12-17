# Example pads

A pad per job an agent has: each is the page an agent would write for real work, a line before each block on why that block. Agents: read the one for your job before writing a page.

```sh
workpad -C examples show index   # serve them (from a checkout of this repository)
examples/seed.sh                 # bring them to life: a task list, chats, answers, comments
```

The pads are in [`.workpad/pages/`](.workpad/pages/). The screenshots show them after `seed.sh`.

## Ask for a decision: [ask.md](.workpad/pages/ask.md)

A wide form with its options in tabs, checkboxes, the inputs of a rollout, a yes or no in buttons, a parked idea.

![The ask pad](screenshots/ask.png)

## Compare options: [compare.md](.workpad/pages/compare.md)

A gallery of today's screenshots, three layouts sketched in HTML in tabs inside the form, cards with what each costs.

![The compare pad](screenshots/compare.png)

## Report progress: [progress.md](.workpad/pages/progress.md)

A task list docked beside the page, a board of columns, a timeline of ticked steps, a question before the cut-over.

![The progress pad](screenshots/progress.png)

## Review code: [review.md](.workpad/pages/review.md)

A diff per file with its chat, a comment on a line, the test run in colour, links to issues, the verdict.

![The review pad](screenshots/review.png)

## Explain: [explain.md](.workpad/pages/explain.md)

A table of contents, a flowchart, a sequence and a state diagram, alerts, folds, a draft note.

![The explain pad](screenshots/explain.png)

## Discuss: [discuss.md](.workpad/pages/discuss.md)

Named chats, a status line and a question in a message, a comment on a passage.

![The discuss pad](screenshots/discuss.png)

## Act: [act.md](.workpad/pages/act.md)

An action per alert, a redeploy with inputs, the running status page in a frame, the terminal drawer.

![The act pad](screenshots/act.png)

## Keeping them right

`npm run test:browser -- test/browser/examples.test.ts` checks every pad with `workpad check`. With `WORKPAD_EXAMPLE_SHOTS=1` it draws the screenshots again, from a seeded copy.
