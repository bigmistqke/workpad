# Configuration

See also: [Pages](pages.md), for a page's own stylesheet.

A project needs no config. Without one it has the defaults: the built-in
plugins and the folder's name. Add `.workpad/config.ts` to change any of
that; it takes effect at once, also while the server runs. Every field is
optional:

```ts
// .workpad/config.ts
import { defineConfig } from '@bigmistqke/workpad'
import terminal from '@bigmistqke/workpad/terminal'
import code from '@bigmistqke/workpad/code'

export default defineConfig({
  name: 'my-project',            // shown in titles (default: the folder name)
  plugins: [                     // added to the built-in ones
    terminal(),
    code({ themes: { light: 'github-light', dark: 'github-dark' } }),   // same name: replaces the built-in
  ],
  style: new URL('./site.css', import.meta.url),   // a stylesheet on every page, after the others
  files: true,                   // serve and watch the rest of the project at /-/ (default: true, or its machine config entry's files)
  build: { pages: ['docs/**/*.md'] },   // what `workpad build` makes (see Building a site)
  roles: {                       // what an agent given a role hears (see Roles)
    coordinator: { hears: '*' },
    worker: { hears: ['jobs/{job}/', 'own'] },
  },
})
```

## Roles: who hears what

`roles` names roles by what an agent given one hears: whose answers its
channel brings, and which pages it is reminded of when its turn ends. A
`hears` entry is one of:

- `'*'`: every page, also those made later;
- a page id: that page (`inbox`);
- a folder ending in `/`: the pages below it (`jobs/42/`);
- `'own'`: the pages the agent made, showed or checked.

`{name}` is filled from the values the agent was given. An agent gets its
role with its ping, `workpad agent ping --role worker --set job=42`, or
from the environment, so a spawner needn't touch the command:
`WORKPAD_ROLE=worker WORKPAD_SET="job=42"` (`WORKPAD_SET` takes pairs
separated by spaces or commas; `--set` wins). The role is kept with the
agent, `workpad agent list` shows it, and a later ping with another role
changes it. A role the config doesn't name is an error that lists those
it does. What an agent hears is worked out when an answer comes, so a page
made later under `jobs/42/` reaches the worker for job 42; the reader's
answers waiting on a page an agent starts to hear come to it once.

Without a role, an agent hears every page once its channel is confirmed;
before that, the pages it made, showed, checked or listened on. Every page
from the confirm on: the board outlives sessions, so what earlier ones
left waiting (their chats, old forms) isn't brought to a new one, nor
counted by its turn-end check. The confirm lists it instead, by page, with
the counts and the command that takes the page up (`workpad listen
--channel --page <page>`); making, showing, checking or listening on a page
takes it up too, and then what waits there comes. A role's `'*'` works the
same; a page or folder a role names brings what waits there. Nothing is
lost: it stays on the page, in its counts and in `workpad status`. Besides
its role, an agent always hears what it listened on by name (`workpad
listen --channel --page <file>`).

A coordinator with job agents, each in a git worktree of the project:

```sh
# the coordinator, in the main checkout
WORKPAD_ROLE=coordinator claude --dangerously-load-development-channels server:workpad
# each job agent it spawns, in the job's worktree
git worktree add ../jobs/42 && cd ../jobs/42
WORKPAD_ROLE=worker WORKPAD_SET="job=42" claude --dangerously-load-development-channels server:workpad
```

Each confirms its channel with its first `workpad agent ping`, which
gives it its role; the worker then hears `jobs/42/…` and the pages it
writes. A worktree reaches the main checkout's board (below), so all of
them are on one board.

**A git worktree uses its main checkout's board.** Commands and a channel
started in a linked git worktree (`git worktree add`) use the main
checkout's project when that has a `.workpad/`: its pages, its log, its
server. A `.workpad/` in the worktree without a `pages/` folder of its own
is only the config git checked out. A worktree that should have a board of
its own gets one with `workpad init` there, which makes that `pages/`
folder; write pages where `workpad new` and `workpad root` say, never into
a worktree's `.workpad/pages/` by hand.

A command of the project's own is a plugin's: a plugin in
`.workpad/plugins/` with `commands` (see
[plugins/README.md](../plugins/README.md)).

The page's look is CSS custom properties, set in the base stylesheet and
used by every built-in plugin, which a project's stylesheet overrides:

- colours: `--bg`, `--text`, `--muted`, `--border`, `--accent`,
  `--accent-text`, `--ok`, `--warn`, `--bad`;
- type: `--serif`, `--sans`, `--mono`; `--text-size`, one size for the
  article and the interface beside it (buttons, inputs, tables; `--ui-small`
  and `--ui-text` follow it), with headings as multiples of it, never
  smaller; the article's `--line-height` (its margins are in `em`, so they
  follow); small labels' `--ui-tiny`, and `--ui-line-height`;
- space: the article's `--rhythm` (1.2 × `--text-size`) and the steps made
  of it, from far to close: `--gap-section` (above a section's heading),
  `--gap-subsection` (above a subsection's), `--gap-heading` (under a
  heading), `--gap-block` (a set-off block: an alert, a form, a grid),
  `--gap-prose` (around a list, code, a table among paragraphs),
  `--gap-paragraph` (paragraph to paragraph),
  `--gap-group` (things side by side) and `--gap-attach` (a part attached to
  what is above it); inside a form, list item, card, details, alert or
  timeline step, the block and prose steps are the attach step; the interface's `--space-2xs` … `--space-3xl` (2, 4,
  6, 8, 10, 12, 16, 24px);
- shape: `--radius-sm`, `--radius`, `--radius-lg`, `--radius-pill`,
  `--hairline`, `--shadow-pop`; tints `--tint-faint`, `--tint-soft`,
  `--tint-strong`; `--speed`;
- widths: `--measure` (the text's, growing from 680 to 900px with a window
  past 1200px), `--wide`, `--wp-dock-width` (a docked window's on a wide
  screen); layers: `--layer-aside`,
  `--layer-popover`, `--layer-window`, `--layer-top` (for a plugin's own
  floating things).

Every colour is a `light-dark()` pair, so one line sets it for both themes:

```css
/* .workpad/site.css */
:root { --accent: light-dark(#c2410c, #fb923c); --serif: "Source Serif 4", Georgia, serif; }
/* denser: smaller text, tighter blocks */
:root { --text-size: 14px; --rhythm: 1em; }
```

## Hooks a stylesheet can count on

A project's stylesheet (or a page's own, see below) can find the page's frame
and its blocks by attribute, not by class name:

- `data-wp-frame="header"` the bar at the top, `bar` the bar at the bottom
  right, `outline` ☰'s panel, `toasts` the toasts at the top right,
  `dock-button` the dock's buttons in a chat's bar (its ↘, copied into every
  window marked `data-wp-dockable`, and ↖ and ✕ in the docked one), `gone`
  "No longer on this page" after the content, where plugins list what is
  gone from the page (the chat plugin its chats whose form or block was
  removed, the comments plugin its threads whose text was). `toasts`
  exists once one is shown; `gone` shows only once something in it is gone
  to (☰ lists what is in it under Dangling), until it is folded. The docked chat is no part of the frame: it is the chat's own window,
  lifted out of the page (`[data-wp-docked]`);
- `data-block="<block name>"` on every block (`data-block="form"`,
  `data-block="alert"`, ...).

```css
[data-wp-frame] { display: none }               /* the page, without its frame */
[data-wp-frame="bar"], [data-block="comments"] { display: none }
```

These change only as a breaking change. Class names (`.wp-nav`, `#wp-bar`)
are not a promise.

A page can bring its own stylesheet: `style: session.css` in its frontmatter
links that file, resolved from the page's own folder, on that page alone,
after every other stylesheet (the project's included). It must be a `.css`
file inside the project; a missing one, or a value that is not a path, is
reported on the page and by `workpad check`. It reloads as you save it.

```markdown
---
style: session.css
---
```

```css
/* session.css: this page, without its frame */
[data-wp-frame] { display: none }
```

A page can carry labels: `labels: [design, chat]` in its frontmatter (or one
word, `labels: design`). Any word is a label, with no list to keep: each
shows as a chip on the page's card on the overview, coloured by its name, so
the same word is the same colour everywhere. The overview filters by a label
and has a column per label (see [Projects](projects.md)). Labels mean
nothing to workpad itself: `done` or `open` are words like any other, and a
page moves between columns when its labels change. They travel with the
file, through `workpad mv` and git.

```markdown
---
labels: [design, chat]
---
```

The built-in plugins are alert, ansi, badge, chat, code, columns, comments, details, dock, draft,
forge, form, grid, iframe, lightbox, mermaid, quiet, tabs, task, timeline, toc and window: every
project has them, and `workpad docs` shows how to write each. A config's `plugins` add to
them, and one with a built-in's name replaces it. The table of contents (`toc`) shows on a page
that asks for it in its frontmatter (`plugins: { toc: true }`), or on every page with
`toc({ always: true })` in the config. The terminal and the agent plugins (Claude Code, opencode) are opt-in, since
they run code or are about one agent.

Named forms need nothing in the config: the core sends a submit of any
`<form name>` a block draws as an event, on any page.

Set `files: false` for a project whose folder is not a repository, such as
your home folder. Then only `.workpad/` is served and watched.
`workpad init` sets it when run in the home folder.

Or say which of the project's files are shown (listed, served at `-/…`,
linked to and watched), with globs relative to the project folder:

```ts
export default defineConfig({
  files: { include: ['docs/**', '*.md'], exclude: ['docs/drafts'] },
})
```

Without `include`, all files are shown but what `exclude` names; the
overview's list of documents keeps to them too. `node_modules`, `.git` and
credential files (`.env`, `.env.*`, `.npmrc`, `.pypirc`, `.netrc`, `*.pem`,
`*.key`, `id_rsa*`, `id_ed25519*`) are always left out, at any depth (in
folders whose name starts with a dot too), whatever `include` says: never
served, listed, linked to or watched. On Linux each folder that can hold
something shown is watched on its own, so what is left out costs no
watches; `WORKPAD_WATCH=folders` does the same elsewhere.

Only what is inside the project is served. A symlink in it that leads
outside the project, or to `.workpad/token`, serves nothing under `-/` and
isn't listed. The pages come only from inside the project too: a pages
folder (`.workpad/pages`, or a folder in it) that links to elsewhere holds
no pages. Keep it in the project, or mount it there instead of linking it.
A page name with `..` in it is refused.
