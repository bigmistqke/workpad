#!/usr/bin/env bash
# Brings the example pads to life: what an agent and a reader would have done on them by now.
#
#   examples/seed.sh [<project folder>]      the examples project by default
#
# The agent's side is the commands an agent runs (`workpad task`, `workpad append`, `workpad
# handled`), so this file is an example too. The reader's side (an answer, a message, a comment, a
# press) is what their browser sends, posted to the page's server. It all goes into the project's
# log, .workpad/events.ndjson, which git ignores: the pads in git stay as an agent first wrote them.
# To start over: `workpad -C examples prune <page>` for each pad, or remove the log.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
dir=${1:-$here}
export WORKPAD_AGENT=${WORKPAD_AGENT:-agent}
wp() { ${WORKPAD:-node "$here/../bin/workpad.ts"} -C "$dir" "$@"; }

if wp task show progress migrate >/dev/null 2>&1; then
  echo "seeded already: $dir/.workpad/events.ndjson has the task list"
  exit 0
fi

# the agent: a chat message, its markdown on standard input
say() { wp append --page "$1" --type chat:message --data "{\"chat\":\"$2\"}" "${@:3}" --text-file - >/dev/null; }
# the reader: an event as their browser posts it (JSON on standard input); prints its id
reader() {
  wp fetch wp/events -X POST -H 'content-type: application/json' -d @- |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).id))'
}

wp show index >/dev/null 2>&1
wp agent name Claude >/dev/null

# ---- progress: a task list with its plan, three steps ticked, an ETA, a question in its chat

wp task new progress migrate --file - >/dev/null <<'EOF'
{
  "title": "Postgres 17 migration",
  "description": "Copy the orders database to the new cluster, check it, cut over.",
  "steps": [
    "Snapshot of production",
    "The new cluster",
    "Copy customers, products, addresses",
    "Copy orders",
    "Copy order_lines and payments",
    "Compare row counts and checksums",
    "Cut over"
  ]
}
EOF
wp task tick progress migrate "Snapshot of production" --reflection - >/dev/null <<'EOF'
**Happened:** a 41 GB dump from the replica in 38 minutes.
**Next:** the new cluster.
EOF
wp task tick progress migrate "The new cluster" --reflection - >/dev/null <<'EOF'
**Happened:** three nodes on 17.2, settings copied.
**Why different:** `max_wal_size` doubled: the copy writes faster than the old default lets it.
**Next:** the small tables first.
EOF
wp task tick progress migrate "Copy customers, products, addresses" --reflection - >/dev/null <<'EOF'
**Happened:** 5.5 M rows in 9 minutes, counts match.
**Next:** orders, the big one.
EOF
wp task log progress migrate "orders: 61% of 92 M rows" --eta 2h >/dev/null
reader >/dev/null <<'EOF'
{"page":"progress","type":"chat:message","data":{"chat":"task-migrate","text":"Does the copy slow the shop down at the 14:00 peak?"}}
EOF
say progress task-migrate <<'EOF'
No: it reads from the replica, and the shop reads from the primary. The replica's lag stays under a second.
EOF

# ---- ask: numbers in a form's chat, one form answered and handled

say ask logger/speed <<'EOF'
Logging 100,000 lines on my laptop:

| logger | lines a second |
| --- | --- |
| pino | 410,000 |
| console + JSON.stringify | 160,000 |
| OpenTelemetry | 95,000 |
EOF
cleanup=$(reader <<'EOF'
{"page":"ask","type":"cleanup","action":"A follow-up","data":{}}
EOF
)
wp handled "$cleanup" >/dev/null

# ---- discuss: a talk with a status line, a form in a message, a comment on a passage

reader >/dev/null <<'EOF'
{"page":"discuss","type":"chat:message","data":{"chat":"merging","text":"Merging lines sounds risky for checklists. What if both devices reorder the same list?"}}
EOF
say discuss merging --quiet <<'EOF'
Ran a line merge on last month's 31 conflicts.
EOF
say discuss merging <<'EOF'
27 of the 31 merge cleanly. The 4 that don't are all reordered lists, as you guessed: a merge would put an item in twice.

:::form{name=lists}
**Keep both copies for lists, merge everything else?**

:button[Yes, keep both for lists]
:::
EOF
say discuss others <<'EOF'
**Apple Notes** keeps the newer one, as we do now.
EOF
say discuss others <<'EOF'
**Obsidian Sync** merges lines, and keeps both when lines overlap.
EOF
say discuss others <<'EOF'
**Dropbox** keeps both: "Note (conflicted copy)".
EOF
comment=$(reader <<'EOF'
{"page":"discuss","type":"comments:new","data":{"quote":"all from people who edit on two devices within a minute","before":"31 of 120,000 syncs last month, ","after":".","block":-1,"text":"Is that 31 people, or a few people many times?"}}
EOF
)
say discuss "comment-$comment" <<'EOF'
Four people. One of them accounts for 22: a phone and a laptop, both open on the same shopping list.
EOF

# ---- review: a comment on a line of the diff, answered in its thread

line=$(reader <<'EOF'
{"page":"review","type":"comments:new","data":{"quote":"keyGenerator: req => req.get('x-api-key') ?? req.ip,","before":"","after":"","block":-1,"at":"src/upload.ts:11","text":"Behind the load balancer `req.ip` is always the balancer. Without a key, every client shares one limit."}}
EOF
)
say review "comment-$line" <<'EOF'
Right. Requests without a key are refused before this, so the fallback never runs; I'll drop it rather than trust `x-forwarded-for`.
EOF

# ---- act: an action pressed and handled

pressed=$(reader <<'EOF'
{"page":"act","type":"investigate","action":"Investigate","data":{"alert":"a-311"}}
EOF
)
wp handled "$pressed" >/dev/null

echo "seeded: $dir/.workpad/events.ndjson"
