---
labels: [progress]
---

# Moving the orders database to Postgres 17

The copy to the new cluster runs; its task list is in the corner, a step ticked as each one ends. This page is the picture around it: what's done, what's copying, and the one thing that needs you before the cut-over.

::quiet[Last checked 14:05]

*Why a task list, not text: it moves on its own as I tick steps, docks beside the page, and its chat is for questions about the run. I start it with `workpad task new progress migrate`.*

> [!NOTE] In the corner
> The task list "Postgres 17 migration" is there while the copy runs, with its ETA. A click docks it.

## Tables :badge[copying]{color=blue live}

*Why columns: a small board, one column per stage, each table a card that moves across.*

::::columns{width=240}
:::item[Copied :badge[3]{color=green}]
- `customers` :quiet[2.1 M rows]
- `products` :quiet[48 k rows]
- `addresses` :quiet[3.4 M rows]
:::

:::item[Copying :badge[1]{color=blue}]
- `orders` :quiet[61% of 92 M rows]
:::

:::item[Waiting :badge[2]{color=grey}]
- `order_lines`
- `payments`
:::
::::

## What happened

*Why a timeline of ticked steps: each step done has its time, what it showed, and the detail folded under it; the first open one is where we are.*

::::timeline
- [x] Snapshot of production :when[2026-12-17 09:12]

  A logical dump, 41 GB, taken from the replica so production never waited.

  :::details[The command]
  ```sh
  pg_dump --format=directory --jobs=8 --file=/backups/orders-1217 orders
  ```
  :::
- [x] The new cluster :when[2026-12-17 10:03]

  Three nodes on Postgres 17.2, the same settings as today but `max_wal_size`.
- [ ] Copy the tables

  Largest last, so a problem shows on a small one first.
  - [x] customers, products, addresses
  - [ ] orders
  - [ ] order_lines, payments
- [ ] Compare row counts and checksums
- [ ] Cut over
::::

## Before the cut-over

*Why an alert: the one risk the reader must know, above the question it is about.*

> [!WARNING] Writes stop for about four minutes
> Switching the app to the new cluster needs a moment with no writes. Checkout shows "try again in a minute" meanwhile.

*Why a form with buttons: one decision, its answer is which button.*

:::form[Cut over tonight at 22:00, when orders are lowest?]{name=cutover}
Last Tuesday 22:00 to 22:05 saw 3 orders; 14:00 to 14:05 saw 212.

:button[Tonight at 22:00] :button[Wait for the weekend]
:::
