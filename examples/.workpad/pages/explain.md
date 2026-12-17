---
labels: [explain]
plugins:
  toc: true
---

# How a request gets through the cache

For someone new to the image service: where a request goes, why it is fast most of the time, and what to look at when it isn't. Read the diagrams first; the folds are for when you need them.

*Why `toc: true` in the frontmatter: a long page gets its table of contents beside it, made from its headings.*

## The path of a request

*Why a flowchart: where a request can go is a picture, not a paragraph.*

```mermaid
flowchart LR
  C[Client] --> E[Edge cache]
  E -- hit --> C
  E -- miss --> O[Origin]
  O --> R[(Redis)]
  R -- hit --> O
  R -- miss --> S[Resize from S3]
  S --> R
  O --> E
```

Nine in ten requests end at the edge. Of the rest, most find the resized image in Redis; only a new size of a new image is resized.

*Why a details: the numbers back the sentence above, for whoever wants them.*

:::details[The hit rates, last 7 days]
| layer | hit rate | p50 | p99 |
| --- | --- | --- | --- |
| edge | 91% | 8 ms | 40 ms |
| Redis | 82% of misses | 3 ms | 15 ms |
| resize | the rest | 180 ms | 1.4 s |
:::

## A miss, step by step

*Why a sequence diagram: the order of calls is the point, and who waits on whom.*

```mermaid
sequenceDiagram
  participant E as Edge
  participant O as Origin
  participant R as Redis
  participant S as S3
  E->>O: GET /img/42?w=640
  O->>R: GET img:42:640
  R-->>O: nil
  O->>S: GET originals/42.jpg
  S-->>O: 2.3 MB
  O->>O: resize to 640
  O->>R: SET img:42:640 (7 days)
  O-->>E: 640 px, cache 1 day
```

*Why a tip: the one thing to remember from this section, set apart.*

> [!TIP] Reading a slow request
> The `x-cache` header says where it ended: `edge`, `redis` or `resize`. A slow `resize` is normal; a slow `redis` is not.

## When an image changes

*Why a state diagram: an entry is in one of a few states, and only some moves are allowed.*

```mermaid
stateDiagram-v2
  [*] --> Fresh: resized
  Fresh --> Stale: original replaced
  Stale --> Fresh: next request resizes
  Fresh --> [*]: 7 days unused
```

*Why alerts of different kinds: each says how much it matters, before the reader reads it.*

> [!IMPORTANT] Purge the edge too
> Replacing an original marks Redis stale, but the edge keeps its copy for a day unless you purge it: `make purge ID=42`.

> [!CAUTION] Never flush Redis in the day
> Every request becomes a resize at once; the origin falls over in about a minute.

## What changed in March :when[2026-03-04]

*Why `:when` on a heading: when it happened, shown above the heading, out of its anchor.*

The resize moved from the origin to a worker pool, so a burst of misses no longer slows the hits.

*Why nested details: the reasons, and under them the numbers, each only for whoever opens it.*

::::details[Why a worker pool]
Resizing on the origin held a request thread for up to 1.4 s, and a burst of new uploads made every request wait.

:::details[Before and after]
p99 of all requests in a burst: 3.1 s before, 45 ms after.
:::
::::

*Why a draft: a note to myself while I write; `workpad build` leaves it out.*

:::draft[Check with ops]
Is the purge still `make purge`, or did it move into the deploy tool?
:::

*Why quiet: a line that isn't news, never marked as changed.*

::quiet[Written for the onboarding of December 2026]
