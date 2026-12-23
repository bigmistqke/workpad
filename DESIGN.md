# workpad — design

A workpad for a person and an agent: when something is too much for text
in a terminal, the agent writes a pad and the person reads it live in a
browser. Pads can hold forms; submitting one appends an event to a log the
agent waits on, so both sides write on the pad. The terminal stays for
conversation; the pad holds overview, detail and decisions.

## Principles

- **Simple over easy: consistency first.** When a new thing resembles one
  that exists, it behaves like it, with no special case to make it read
  nicer: a task list's chat is a chat named `task-<id>`, listed as any chat.
- **One server, two uses.** There is one kind of server: serving one
  project (`createHub({ project })`) and serving a root of many are the same
  code, set up differently. A feature exists once and works in both uses:
  the hub carries it, reading what it needs from each project's config, and
  with a root from the machine config too. No command branches
  on which use serves a project, and words say "the server", not "the
  shared server" against "the project's server". Remotes were once built
  only for the server with a root, so dropping it silently took them away.

- **Markdown, read as stored.** A pad is stored as text and the core reads
  it as it is. The core renders it as markdown, with the blocks the
  project's plugins bring. It used to hand pads to renderers, of which
  markdown with templates was one; no second renderer was ever written, and
  three kinds of extension (renderers, templates, plugins) made every
  feature ask which kind it was. So there is one: plugins. Rendering stays
  behind one internal interface (`src/pages/`), so another way to show
  pads could come back without a public concept for it.
- **A small core.** The core keeps pads, renders them as markdown, keeps
  the event log and the live channel between them and a browser. It
  compiles nothing and depends on no UI framework; anything a pad shows
  beyond markdown is a plugin's block.
- **No agent concepts in the core.** There are no tasks, statuses or
  approvals. The one interaction primitive is appending an event to a pad's
  log: a submitted form is one, a plugin can append others. Everything else
  is a plugin or a convention between an agent and its pads.
- **Everything added is a module.** Plugins are objects (usually returned
  by a factory taking options) that a config imports from a package or a
  local file, the way bundler plugins work.
- **Agent-written pads must never break.** An unknown directive renders as
  its content, an unknown fence as a code block, a block that throws as an
  error box in place of that block only. A config that fails to load leaves
  pads as their raw text, with the error above it.
- **Plugins share what a block is, not what another plugin does.** They
  don't import each other, and the core holds no plugin's behaviour. A
  block says what it is, or what it can be (a capability it states, as
  HTML's `draggable`), in HTML and ARIA wherever those have a name for it,
  and each plugin picks by that what it acts on. The test for a name of our
  own: does it still mean something with the plugin that reads it gone? See
  [What plugins share](#what-plugins-share).
- **Lean on what already exists, with its meaning.** A syntax, an
  attribute, a flag or a contract takes a precedent people and agents
  already know, and means what it means there: selectors as in CSS
  (`form[name^=start-]`), a chat's `height=auto|stretch|<length>` as CSS's,
  editing inside a block as a Unix pipe (`workpad get … | sed … | workpad
  set … --file -`), a route as `(req, ctx) => Response` and its socket as
  Deno's `upgradeWebSocket`. Behaviour in the browser is the browser's:
  `<details>`, `popover`, an overflowing box, `scrollIntoView`, CSS; no
  script that fights it (follows a scroll, restores one the reader didn't
  ask for). A helper is sugar over the primitive (`sse()` writes the bytes
  anyone could), never a protocol of ours. Where nothing fits, say so
  before inventing.
- **No separator between parts; parts have roles; a footer is one line.**
  Facts shown together (a count, a time, a path, links, chosen options) are
  never joined with a middle dot, `|`, `•` or `-`, in the text or drawn by
  CSS: each is a part with a role (a chip, a labelled value, code, a link)
  laid out by `parts()` (`src/parts.ts`, `src/client/parts.ts`), a missing
  part simply absent. A footer stays on one line: the path shortens with an
  ellipsis, the links stay whole. Terminal text and tooltips are sentences.
- **No backwards compatibility.** We are workpad's only users, so a change
  never carries code for what was there before it: no fallback for an old
  name, no move of old files at start, no second way to read an old
  format. Our own projects (this one, the Mac mini's) are updated by hand
  when the change lands, and the release's note to the mini says what to
  do there.
- **The log holds general information, never how it was shown.** An event
  is something that happened to the document (said, answered, decided) or
  something a person did with it (read, received, handled, follows), and
  it is true wherever the thing shows up. "I have seen it" is about the
  message or the block, not the pad or the tab: seen in one place, it's
  seen everywhere it shows, on every device. So it is keyed by what was
  seen (its id), never by where. How one tab shows it (a scroll, a fold, a
  focus, a docked chat) stays with that tab: in its URL (see below), or as
  a message to the open tabs that isn't kept. `workpad scroll` is such a
  message.
- **How a pad is viewed is in its URL.** What's docked,
  a window's fold, the overview's view and search: in the URL's `?`, so a
  link, a reload, Back and Forward all show what the URL says, and a pad
  opened bare shows nothing docked. `#` is only the place the browser
  scrolls to, and where the pad takes the reader is always in it: a pill
  in the bar or on the overview puts the place's anchor there
  (`#form:x`, `#message:id`), replaced, not a new history entry. An
  anchor is always an exact id, the thing's own: never a stand-in (a chat
  for one of its messages, a made-up `#wp-…` swapped after load). What isn't
  one exact thing would be a `?search=<query>`. The browser's storage keeps only what holds across pads (light
  or dark, ☰'s switch) and what is the reader's own on this machine (an
  unsent draft); what can be read from the log is read from the log.
- **Clean cuts.** A rename or a changed format (an event type, a config
  key, a protocol, a file layout) changes every reader and writer at once.
  The old form isn't read any more, and there are no shims or aliases; the
  changelog says what stopped working. Below 1.0 older pads and logs are read
  as they are; a migration strategy comes later, as one place.
- **One package.** Everything is `@bigmistqke/workpad`, with subpath
  exports. A new feature is a plugin under `plugins/`, not a package, and a
  plugin knows as little of its domain as it can: a review is diff fences,
  line comments and a script in the skill, not a plugin that knows git.
- **Self-documenting.** The core says how pads are written and which
  plugin brings which block; each plugin documents its blocks, its events,
  commands and routes. All of it is served at `/_/docs` and printed by
  `workpad docs` (`workpad docs <name>` for one plugin), so agents read
  the current syntax instead of remembering it.

## Projects

A project is a folder (usually a repository) with a `.workpad/` folder.
Everything workpad keeps of a project is in that `.workpad/` folder;
outside any project are only the machine folder, which says which projects
one server of the root serves, and that server's state folder (see Entries):

```
<repo>/.workpad/
  config.ts     optional: defineConfig({ name, plugins, style, files }), only what differs
  pads/         the project's pads, served at /<pad>
  versions.json which migration steps the project has had (`workpad migrate`)
  pages         a migrated project's file saying where the pads went (an older workpad stops on it)
  events.ndjson the project's events: form submits, threads, comments, and what agents received and handled
  token         the secret for what runs code (the terminal)
  server.json   the port of the project's server, its process while it runs (and its URL, with $WORKPAD_URL)
  server.log    that server's output
  .gitignore    everything but config.ts: remove a line to keep it in git
```

`workpad init` creates it. Every command works on the project of the
current folder: the nearest folder upward with a `.workpad/` folder. In a
linked git worktree, that is the main checkout's project when it has a
`.workpad/`, unless the worktree's own `.workpad/` has a `pads/` folder.
A repository that commits its `config.ts` checks it out into every
worktree, so a `.workpad/` there says nothing about wanting a project apart:
a session started in a worktree (Claude Code's channel starts where the
session does) found that copy and ran a server of its own, which the
reader never had open. `pads/` is gitignored, so it is there only when
someone made it (`workpad init` in the worktree does): a rule read off the
folder, the same for every command and the channel, with no setting.
Without a config the project has the defaults: the built-in plugins and
the folder's name. `init` writes a config only for what differs (a name, or
`files: false` in the home folder); the config is looked up on every load,
so one added or removed while the server runs counts at once. Outside a
project the commands stop and point to `workpad init`. An agent working
in the repository can start the server, write pads and read answers without
access outside it.

**Security: workpad runs with the rights of whoever started it, and
adds none.** The server runs code from the project: it imports `config.ts`
and the local plugins that imports, and its plugins run more (the terminal
runs a program). An agent can write all of that, since it is in the
project, and the project's token is in the project too: it keeps other
websites out, not agents. So the boundary is wherever the server was
started, set from outside, where an agent can't change it. Start the server
inside the sandbox the agents run in (an agent starting it with `workpad
show` does), and everything it starts is boxed in the same way; then an
agent driving the terminal or editing the config can do nothing it couldn't
already do. A server started outside that sandbox lets an agent reach past
it, through the config alone. No setting in the project can be the boundary,
because an agent can change the project.

**One server.** A project outside the root is served by the same server,
serving that one project (`createHub({ project })` in `src/hub.ts`, served at
`/` with no folder in its address): not a second kind, so every route and
feature exists once. Whatever differs between serving one project and serving
the root follows from what it serves, never from a mode: a project at `/` has
`/` to itself, so there is no overview; only a server of the root reads the
machine config. Its state folder (record, lock, port claim, tunnels) is the
project's `.workpad/`, or the machine's state folder for the root, and one
start (`start(serves)` in `src/serve.ts`) runs either. `workpad show` starts it in the
background when it is not running: it takes its own port, else 4777
(`$WORKPAD_PORT`), else the next free one, and records it in `server.json`,
which keeps the port when the server stops. The command line checks that the
server on that port is this project's before using it. Two projects open at
once are two servers on two ports, and `/` lists only this project's pads.
Unless the machine config gathers them under one server: see Entries.

**A port is whose had it first** (`src/ports.ts`). Two projects used to swap
ports: a server whose port was taken fell back to 4777, the other's, and a tab
open at a port showed another project's pads. So a port, once a server took
it, is that project's: a file per port in the claims folder names its owner
(the project's `.workpad/`, or the root's server's state folder), made only
when absent, so of two servers starting at once one gets it. A server starting
up takes its own port, or one nobody has; never another project's, also when
that one is free at the moment (its server stopped, or still starting). When
something else listens on its own port, it takes a new one, which is its port
from then on. An owner gone for good (its folder removed: a project deleted, a
worktree cleaned up) has no port: the next server to look at that claim takes
it. The claims folder is in the user's temp folder (`workpad-<uid>/ports`),
which servers started inside an agent's sandbox can write as well as ones
started outside it; a throwaway machine (`$WORKPAD_STATE` or `$WORKPAD_HOME`
set) keeps it in its state folder. The claims are a help, not a lock: where
they can't be written every port counts as nobody's, and should the system
clear them, each project's `server.json` still names its port, which it takes
again unless another has it since.

A pad knows its project: its handoff names the project's folder, as the
server's health does. A tab whose live channel comes back to a server of
another project (one that took the port without asking, a workpad from
before the claims) doesn't take it for its own: it stops its live channel,
doesn't reload, and says in a toast that its server moved or stopped, rather
than showing another project's pads or sending its answers there.

### Entries: one server for many projects

Someone running many checkouts at once (git worktrees, job folders, with an
agent in each and one agent overseeing them) had a server per checkout: many
ports, no one place to see them all, and an old install's `wait` restarting an
old server whenever the current one stopped. So a machine can have one
server, for the projects a machine config names.

The machine folder is `$WORKPAD_HOME`, else `$XDG_CONFIG_HOME/workpad`,
else `~/.config/workpad`. In it, `config.json` names the server's port and
its root: `include` and `exclude` globs of folders (`~` is the home folder).
Every folder an include matches, that no exclude matches (nor a folder above
it) and that has a `.workpad/` folder, is a project of the root; a
folder two includes match is the first one's. The root's `files: false` is the default
`files` of its projects (`createServer(project, { filesDefault })`), which a
project's own config overrides: in a large folder, or on a mount whose file
events cost, its projects watch only `.workpad/`. Finding them is one function of
the config and the disk (`discover` in `src/entries.ts`). What the root's
server writes is apart from it, in its state folder (`$WORKPAD_STATE`, else
`$XDG_STATE_HOME/workpad`, else `~/.local/state/workpad`): its record
`server.json`, its log, the lock of a start, and the overview's project. The
config only says what the server serves, and so what boxes it may be given
(below): the server reads it and never writes it, so nothing that runs in it
(any project's plugins) can widen its own box for the next start.

- **A path per project.** A project is served at `/<folder>`, the folder's own
  name (`~/rg/develop/.claude/worktrees/cmux` is `/cmux`), with no group in
  front. `-2`, `-3` when the name is taken by an earlier folder, by a remote's
  name or by `api`, `_` or `-` (the server's own): one rule for every clash,
  rather than an error for some of them, since a folder's name is the disk's to
  choose and not the config's.
- **The root's server only routes** (`createHub` in `src/hub.ts`). For each
  project it makes the project's own server (`createServer(project, { base })`)
  and hands it the request without the project's path, so a project's config,
  plugins, listeners and log are its own, exactly as on a port of its own.
  Every URL a project's server makes starts with its `base`: links, assets,
  redirects, the token's cookie path; the pad's handoff says it, and the
  browser's requests, links and localStorage keys use it (`src/client/base.ts`).
  A plugin's browser module asks through `api.url('/api/<name>/…')`; a
  request for `/api/…` outside every project is the overview's.
- **Projects come and go.** The server runs discovery again when a folder
  whose listing can add or remove a project changes: it watches, without
  recursing, the folders an include's wildcards walk through and the
  folders it matches (for `.workpad/`), and the machine config
  (`rootWatches` in `src/entries.ts`). Looking every 1.5 s instead, with
  180 folders followed on a container's mount, kept the mount busy at
  rest. It also looks every 30 s, for a mount whose watches hear nothing
  and for folders below a `**`, and at once when a command asks for a
  project it doesn't have (`/api/wp/health?rescan`, for a worktree made a
  moment ago). A project that goes has its server closed.
- **The overview at `/`** is where the reader starts: every project's pads,
  as columns side by side that scroll sideways, the pad as wide as the
  window, laid out like a kanban (but nothing is dragged). It is a
  project's overview, of a project of the root's server's
  own (`overview/` in its state folder, `createServer` with `overview`):
  rendered by the same core, in the same pad around them, live through the same
  channel, which each project's server tells when its pads or log change
  (`onChange`). A project is named by its group, the include it came from
  (`develop`, `worktrees`, `jobs`), and what the wildcards matched, so it says
  what kind of checkout each is without a setting. With many worktrees and
  jobs one long list buried what waits for the reader, so by default there is
  a **column per state**: *Waiting for you* (a pad with an open question, an
  unread message, or an answer no agent received), *Active* (nothing waiting,
  changed in the last three hours) and *Quiet* (the rest). Each column is
  the window forms and chats are (`.wp-window`): its title in the bar in the
  windows' title face, how many pads where a form says where it stands,
  what it holds said on hover. Its pads are rows in it, ruled apart, no box
  each: the pad's title in the same face, its project under it small and
  muted, what waits on it as a chat's unread badge (one number: open questions,
  unread messages and answers no agent received together, its tooltip
  saying which), and how old it is, short ("4h", "12/1"). A switch shows a
  **column per project** instead: the project changed last first, its pads
  under it, what waits on them as the badge in its bar;
  its documents (the markdown files of its folder, as its overview lists
  them) folded at its foot, by the folder each is in. The grouping is
  `src/pages/board.ts`, a pure function of the index's projects; both layouts
  are on the pad, and the switch (`src/client/page/board.ts`) shows one, kept
  in the address (`?columns=project`) and in the browser. Projects without
  pads fold into one last column in either, since with a `.workpad/` in
  every checkout most have none. Which column a pad is in is decided when
  the overview renders, so a pad goes quiet at the next update after its
  three hours, not on the minute. A first
  version was a pad of its own, with a list of every open question by name:
  it looked like nothing else in workpad, and repeated the projects'
  overviews worse.
- **A project's own overview is laid out the same,** of its own pads
  (`src/project-index.ts` gives a project as the overview takes it, for both
  servers): the same columns, so a project looks the same whether its own
  server serves it or the root's server does, and what waits is in its first
  column rather than marked down a list. Its rows leave out the project's
  name, the one project there is; its documents and where it is stay under
  the overview. A project without pads keeps the plain "No pads yet".
- **Conversations above the pads.** Many sessions at once each talk on a
  pad of their own, so the overview lists the chats going on across them
  first (`src/conversations.ts` from the status and the log, drawn by
  `src/pages/conversations.ts`): a window of rows in the overview's style, the
  latest message first, each its pad and (unless it is the pad's own chat)
  the chat, as its question for a form's; the first line of its last message,
  when it came, the unread as the shared `.wp-count-pill`, and "agent listens"
  when the pad's subscribers (who hears it, roles included) aren't empty.
  The row is a link to `page#chat:<name>`. The eight latest show, the rest
  fold under *Show all*: a count, not a window of days, so a quiet week still
  shows where the talk stopped. An archived pad has left the pads and the
  log, so its chats are gone too. A folder's overview lists its own folder's.
- **What waits elsewhere, by project.** A pad's menu of other pads with
  something waiting (`src/client/page/elsewhere.ts`) asks the root's server
  for the root (`/api/wp/index?entry=root`) as well as its own project, and lists
  them under each project's name, its own first; the crumbs name the project
  by its folder, under the overview (`workpad / cmux / review`).
- **Root and remotes.** The *root* is this server and the folders it serves
  itself (the config's `root`); a *remote* (the config's `remotes`, each with
  a `type`) is another server it points at, lists and doesn't own. The two were
  one key, `entries`. It is gone, and read as an error that names `root` and
  `remotes` (below 1.0, no migration). The overview's *Servers ▾* menu has a row for
  the root and one for each remote (`serversOf` in `src/pages/board.ts`), with a
  remote's state at its end (a local one's: whether any of its servers runs),
  and shows once a remote is listed; a card is of a remote when it has a link of
  its own (`data-wp-remote`), else of the root. A remote can't be named `root`.
- **Another machine's server, over ssh.** A remote `{ "type": "ssh", "host":
  "mini", "localPort": 4779 }` (with `"path": "~/rg/develop"`, one project's own server). The
  root's server keeps `localhost:<port>` forwarded to that server
  (`src/tunnel.ts`: its record read over ssh, `ssh -N -L` restarted when it
  ends or the machine wakes, its pid kept in the state folder) and lists that
  server's `/api/wp/index` on its overview, read again on its `/api/wp/stream`
  (`src/remote-board.ts`), under the remote's name. The browser opens those pads at
  the tunnel's port, from that server itself: nothing is proxied or
  rewritten here, and that server answers at `localhost`, a name it is known
  by, so its pads there are its own origin. A port of its own was chosen over a path of this server's,
  which would have needed the remote to honour a prefix or this one to rewrite
  what comes back.
- **Remotes in a project's config.** A project's config takes `remotes` in the
  same shape. Every server follows the machine config's remotes (when it serves
  the root) and those of each project it serves, the first config naming a
  remote keeping it; its relay (`src/remote-relay.ts`, `/api/wp/remote/*`)
  passes those pads to the project's agents, a channel's or a listen's, so
  dropping the root's server takes no remote away from a project that names its
  own.
- **A server on this disk, without the tunnel.** A remote `{ "type": "local",
  "path": "~/rg/develop/.claude/worktrees/*" }` is the ssh remote minus the
  tunnel (`followLocal` in `src/remote-board.ts`): each folder the glob
  matches with a `.workpad/server.json` whose server answers
  `/api/wp/health` is read as an ssh remote's server is (its `/api/wp/index`,
  again on its `/api/wp/stream`, every 30 s), and its links go to that
  server's own port, so the pads and their rendering are that server's own,
  running that checkout's code (a change to how the overview draws a pad
  shows there, not through this server's older code). Its projects are
  named after the folder under the remote's name (`dev: cmux`, as `mini:
  develop`), with no mark of a branch. A match with no server running is not
  listed, and is when its server starts: the glob is followed as an include is
  (`rootWatches`), each matched folder's `.workpad/` is watched for a
  `server.json`, and it is looked at every 30 s; a server that stops is
  dropped. No token is involved: pads need none, and what runs code asks
  for it on that server, as for an ssh remote.
- **The command line is the same.** It finds its project as before; when the
  project is in the root (`matchesRoot`: the globs against its
  folder, no disk walk), the root's server is its server, at its path, and
  every command acts on its project there. Events stay in the project's log. A project outside every include runs its own server, as before. A config that is there but can't be read (a sandbox without a grant for it) is an error that says so, not no config: taken for none, a command started a server of the project's own beside the root's server that serves it, and nobody learned why.
- **A listen without a pad covers the whole root.** `workpad listen`
  without `--pad` in a project of the root listens on every pad of every
  project of the root: one agent overseeing the others runs one and hears everything. The command reads each project's
  log, with `project` (the folder) and the pad's `url` added to each event,
  so the agent knows where to answer; its received marks go to that
  project's log. The root's server holds it as a listener in the registry of
  every project of the root (`/api/wp/listen?entry=root`), also ones that appear
  later, so their pads say who listens; any number run. Its stream is told
  the root's projects, also when they come or go. It was once a
  *fallback*, taking only what no other listener would, one per group; with
  any number of listeners on a pad (see Listeners) that rule went.
- **Commands never start the root's server.** It serves every project of
  the root and runs their plugins, so where it runs is a boundary (see
  One trust domain below), and an agent's command runs inside that agent's
  sandbox: a server it started would be boxed in with it and miss the other
  folders. So `show` in a project of the root finds the server or says it
  isn't running; only `serve`, run by the person outside any project (in a
  terminal, or as a login service), starts it. A project outside every
  include starts its own with `show`, as before. A `listen` with no server
  reads the log as always and connects its listener once one appears, so a
  stray listen never brings an old server back. `status`, `docs` and the
  hooks behind them, which run on every prompt, ask a server made in the
  command's own process for that one question when none runs; it has no
  listeners, since nothing could have registered one. `url` and `scroll` say
  none runs. The first design had `show` start the root's server and take
  over an older one, as it does a project's; that put it in whichever agent's
  sandbox got there first.
- **Versions.** The root's server records its version in `server.json` in
  its state folder and says it at `/api/wp/health` and on the overview. `serve`
  from a newer workpad takes it over: it posts its version to
  `/api/wp/shutdown`, which the server accepts only from a newer version, not
  from a pad (no `Origin`), and with the token in its state folder
  (`overview/.workpad/token`, the user's alone), waits for it to go (else ends its process, for
  one from before that route), and listens in its place. A command from a
  newer workpad uses an older server and says to restart it; nothing older
  replaces a newer one. A workpad from before entries knows nothing of the
  machine folder and keeps starting a server per project, as it did.
- **One trust domain.** The root's server imports every project's config
  and plugins into one process, so whatever one project's config can do, it
  can do to all of them; and the projects share one origin, so a script on
  one project's pad can reach another's routes. The projects of a machine
  config are one boundary (see Security above). So the root's server is
  boxed on its own, by whatever starts it: a wrapper of the person's, as
  their agent has one (an alias around a sandbox), run by hand or by a login
  service. Then its plugins can reach what the agents together can, and no
  more. Workpad knows no sandbox and has no setting for one: it says what
  the server needs (`workpad paths`: to write, each include up to its
  first wildcard and the state folder; to read, the config and workpad
  itself), and the wrapper grants it, so the box follows the config.
  `$WORKPAD_SANDBOX`, set by the wrapper, is what the overview shows it is
  boxed to, or "not boxed". A setting in the config naming the wrapper was
  weighed: the config is the person's to edit, but the server could write
  it then (it was in the same folder as its record), and a login service
  that read it at each start would run whatever it said, outside every box.
- **A project per checkout.** A folder is a project once it has a
  `.workpad/`, so what makes checkouts (a worktree, a job folder) runs
  `workpad init` in each: its pads and log are then its own, inside the
  sandbox of the agent working there, and it appears on the index by itself.

Serving each project on a subdomain instead (`develop.rg.localhost`) was
weighed: it keeps every absolute URL working and each project its own origin,
but not every browser and not Node resolve `*.localhost`, and a path is what
one reads and types.

Any other file in the project folder is served from the repository at
`/-/<path>`: markdown files as pads, folders with their entries, other text
files as code, all rendered like any pad; images and other binary files
are served as they are. `.git` and credential files (`.env`, `.env.*`,
`.npmrc`, `.pypirc`, `.netrc`, `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`)
are never served, listed or watched, whatever `files` says. Paths are
checked on their real location: a symlink out of the project, or to
`.workpad/token`, serves nothing, and pads come only from inside the
project (a pads folder linked in from elsewhere holds none). The whole
project folder is watched so these views stay live.

`files: false` in the config turns that off: only `.workpad/` is served and
watched. It is for a project whose folder is not a repository, such as the
home folder, where serving every file would expose it and watching every file
would be slow. `workpad init` sets it when run in the home folder; a
project at `~` is also how to have pads for folders that have no project of
their own, since commands find the nearest project upward. A config that
fails to load serves no files either.

Several agents can work in one project at once, and a pad and its forms
are addressed by name only. So an agent makes a pad with `workpad new
<name>` instead of picking a file: it creates `pads/<name>.md`, or
`<name>-2.md`, `<name>-3.md` and so on when that exists, with an exclusive
create, so two agents asking at the same moment never get the same pad.
The skill tells agents to write only pads they made and to listen with
their pad's path, so they never write into each other's pads by accident;
working on one pad together is a choice (see Listeners). A person can still write a pad file directly. A name
that has submits in the log stays taken after its pad is deleted, so a new
pad never inherits the answers of an old one.

`workpad listen` hands out the reader's events, and other agents', without
the agent keeping track, and an event isn't done because it was printed. An
event an agent is handed is *not received*, then *received* once someone has
it (a `workpad:received` event naming it, saying `by` whom: a listen that
printed it, or a channel that delivered it), and *handled* once someone is
done with it: said so (`workpad handled`, a `workpad:handled` naming
it, also with `by`), or replied to it after it: an event of an agent's whose
`replyTo` is the event or its thread, or whose `chat` is its chat or, for a
form's answer, the form's name (`handledIds` in `src/status.ts`). The reader's
chat message or comment is handled only by the reply: `workpad handled`
refuses one and names the reply to write (`replyTo` in `src/status.ts`),
since agents answered in the pad and left the chat a bare "added it to the
pad", or nothing, where the reader had asked. Handled is
one for everyone; received is per listener, so each identity is handed what
it hasn't had, and what it had before comes again, marked `again`. The log is
the only record. The marks were once called taken and picked
(`workpad:taken`, `workpad:picked`); "acknowledge" read as received
while it meant handled, so they were renamed. A listen
on a pad returns every matching event not handled, also those from before it
started, at once, or with none, the first to come; then it says what is left
on the pad: answers to handle, chats whose last message is the reader's,
questions still open. This came from an agent that lost answers: printed
meant done, so a wait that died, a second wait that raced it, or a skimmed
batch dropped an answer for good. `listen --follow` follows the log and
prints each new one as it comes.
The backlog and the following split the log at one line boundary, so no
event falls between them, not even one being written as the command starts.

This is handing out (`handOut` in `src/events.ts`), and it is built only
from the log's primitives: read the log (to the end of its last whole
line), follow it from an offset, append to it, and mark an event received or
handled. Each primitive is a command too (`events`, `events --follow`,
`append`, `handled`) and a module (`@bigmistqke/workpad/log`), so an agent or
a script can use the log in a way workpad doesn't offer, without writing
a plugin. A plugin's command hands
out through `ctx.handOut`, the same function.

Relative links and images in any rendered markdown are resolved from that
file's own folder on disk and rewritten to the URL that serves the target
(a pad or a repository file; `name` also finds `name.md`), so links between
documents work the way they do in the repository. A link that points nowhere
is left as written.

## Core (`src/`)

The core reads a stored pad, renders it as markdown with the plugins'
blocks, and runs it in the browser with the plugins' modules.

The whole loop: an agent writes a pad, the reader answers on it, and the
answer comes back to the agent through the event log.

```mermaid
flowchart LR
  agent([agent]) -- "workpad new, add, set" --> md[".workpad/pads/*.md"]
  md --> server["the project's server"]
  server -- "HTML + live channel" --> browser([the reader's browser])
  browser -- "answers, chat messages, comments" --> log[(".workpad/events.ndjson")]
  log -- "its channel, or workpad listen" --> agent
  agent -- "workpad append" --> log
  hooks["its program's hooks<br/>(workpad claude hook)"] -- "what is left on its pads" --> agent
```

An answer, end to end:

```mermaid
sequenceDiagram
  participant Agent
  participant CLI as workpad
  participant Log as events.ndjson
  participant Server
  participant Page as the reader's pad
  Agent->>CLI: show plan.md (it now follows the pad)
  Page->>Server: the reader presses Send
  Server->>Log: { type: "ship", data: … }
  Server-->>Page: the event (every open tab of the pad updates)
  Server-->>Agent: the answer, through its channel (or a listen exits with it)
  CLI->>Log: workpad:received (the form shows "received")
  Agent->>CLI: append a reply, or handled <id>
  CLI->>Log: the reply, or workpad:handled
  Server-->>Page: the form folds as decided
```

### Stored pads

What the core reads is the pad as stored (`StoredPad` in `src/define.ts`):

| kind | what | served at |
| --- | --- | --- |
| `page` | a markdown file: `source`, its `body` (without frontmatter) and its `frontmatter`, YAML as parsed | `/<pad>`, `/-/<path>.md` |
| `file` | any other text file of the repository: `source` | `/-/<path>` |
| `folder` | a repository folder: its `entries` | `/-/<path>/` |
| `pages` | the overview, or a folder of pads without an `index.md`: the `pages` in it, with when each was last answered | `/`, `/<folder>/` |

Images and other binary files are served as they are.

Where they are is a site's to say (`src/site.ts`): a pad's id, its file and
its address, its frontmatter (parsed and cut off once, as `body`), a folder's
pads, and the address of a file a link names. The server serves a project
through `servedSite`, below its base; `workpad build` writes one out with
ids, files and addresses of its own (see Building a site). Neither patches a
finished pad: whatever names a file asks the site for its address.

### Showing a pad

- **One seam.** The server renders through one interface, made by the
  config loader for each loaded config (`createPages` in
  `src/pages/index.ts`): `render(page, ctx)` gives a stored pad's HTML, its
  title, its `<head>` additions and `data` for the browser; `docs(ctx)` says
  how pads are written and which plugin brings which block; `questions(page)`
  gives the event types a pad waits on the reader for. The server knows
  nothing else of markdown. It is internal, not a public concept: it is
  where another way to show pads would plug in, should one come back.
- **Server.** The render goes into `<div id="wp-root">`. `ctx.asset(file)`
  gives the URL a file is served at (a client module, a stylesheet), from
  `/_/file/…`. What is served: the core's own files (its pad module and
  styles, the project's stylesheet), and what is inside a plugin's public
  folder (see Plugins); nothing else. `ctx.urlFor(file)`
  gives the URL that shows a file or folder on disk, for links; a block's
  `fileUrl(src)` does the same for a file named relative to its pad (an
  image's `src`), and so does the markdown renderer for `src`, `href` and
  `poster` in a pad's own HTML. A URL, an address from the root, or a file
  that isn't there stays as written.
- **The pad around it** is put together in one place (`src/document.ts`),
  for a pad the server serves and for one a build writes: the render, what
  the plugins put in their slots, their browser modules, and the handoff the
  runtime starts from. What differs is told: how a file is addressed, whether
  the pad is live, which plugins a build leaves out, and that a plugin that
  fails is a notice on a served pad and a warning from a build.
- **Browser.** The core's runtime (`src/client/runtime.ts`) imports the pad
  module (`src/client/page/main.ts`) and calls `mount(root, page, api)`.
  `page` has the pad's id, kind, `data` and `frontmatter`, `onChange(fn)`,
  `render()` (the server render, afresh) and `stored()` (the stored pad,
  afresh). `api` has the pad's `events`, `last(type)` and `append(type,
  data, action)`, the `listeners`, `forms`, `attention` (what waits for the
  reader, see Events), `attentionIn(el)` (what of it is in an element),
  `flag(ids)`, and three
  things the pad's parts share:
  `rendered()` (the pad module says it patched its content, and plugins
  listening with `onRendered` change what they add to it, which the update
  kept), `slot(name,
  mount)` (the caller's own element in one of the pad's slots, see Slots)
  `jumpTo(el)` (go to a place on the pad as a link does: reveal what hides
  it, scroll below the header, light it up),
  and `badge(key, text, order)` with
  `title(title)` (counts in the tab title, in front of the pad's own
  title). Then the runtime starts the named forms and imports the plugins'
  modules, with the same arguments.
- **Changes.** The core only signals that a pad changed; the pad module
  fetches the new render and morphs it in place.
- **When the config fails.** There are no pads to render with, so the
  server shows the pad as stored, as text, under the error, and the
  runtime runs no pad module: it replaces the text when the pad changes.
  A render that throws falls back the same way.

### Building a site

`workpad build` (`src/build.ts`) renders pads once, through the same
render and the same pad assembly as the live server, with `live: false`, as
a site of its own: its ids and files come from the pads its globs name, a
README or index is its folder's `index.html`, and an address is a path
relative to the pad, to a copy beside it. The pad's handoff
says so, and the runtime then loads no events, opens no channel and tracks
no forms or reading; the pad module leaves out what is new, what waits and
what is elsewhere. What a pad loads is named relative to it and copied
beside it, the package's files under `_/workpad/`, the project's under
`_/project/`, at their places, so a stylesheet's `url()`s hold.

What a site leaves out is the build's to decide, not the plugins': its
`skip` names plugins or blocks, and a skipped block renders as nothing
(rather than as its markdown, as an unknown directive does), a skipped
plugin's stylesheet and browser module are not included. The default is
what the core knows is for writing: form, chat, comments and draft. What
plugins put in their slots is included, but a skipped plugin's: `slots` is
asked with a null request, since no browser asked for the pad, so what is
only for the project's own browser (the terminal's drawer, behind
`authorized`) leaves itself out. Nothing in a built pad is patched after
it is written: every address in it came from the built site.

### Slots

The core owns the places on a pad where something other than the pad's
content goes, and a plugin fills its own element in them instead of putting
things on the pad by hand:

| slot | where |
| --- | --- |
| `header` | the pad's header bar, after what waits elsewhere, before the theme button |
| `aside` | at the end of `<body>`: a panel beside the text (toc) |
| `bottom` | at the end of `<body>`: a drawer the pad makes room for (the terminal, through `--wp-inset-bottom`) |
| `overlay` | at the end of `<body>`: what goes over the pad (comments, the lightbox) |
| `corner` | the top right, under the header: floating labels and toasts |

Each plugin has its own element in each slot, in plugin order, and a slot
and its elements are laid out as if what is in them were where the slot is
(`display: contents`), so a fixed drawer, a panel or a comment placed in
document coordinates behaves as it would at the end of `<body>`.

A slot's part is shaped like a block: markup from the server, optional
(`slots(req)`: there on the first render, so the terminal's drawer takes part
in the view transition between two pads), and a mount in the browser on the
element that holds it (`api.slot(name, el => unmount)`), handed to it whether
the server filled it or not; what the mount returns runs when the core takes
the element away. A plugin never makes or looks up the element, and nothing
in its markup is an address. The `header` slot is in the pad's own render,
so it has no server markup; a plugin adds to it in the browser.

### Plugins

A window (`windowFrame` in `src/pages/window.ts`, exported to plugins) is a
header around what a block shows: its label, a button that opens it on its
own (an address, a file), one that fills the browser window (the pad does
that: `src/client/page/window.ts`, kept by the window's place across
updates; Esc puts it back). It was the iframe block's own; it is the pad's
now, so `::image`, `::video`, `:::window` around any markdown, and any
plugin's block share it. A block can put its own controls in the header:
`:::tabs` puts ‹ › and its tabs there.

Any block goes in a window with `compose=window`: the window plugin's
`compose`. A plugin composes itself around other blocks: a block whose
`compose` attribute names it is put in what `compose` returns, its HTML as
`children` (a component's children), several in the order written. One
attribute the core reserves, rather than one per plugin (`{window}`, which it
was first): a plugin's name could be an attribute of a block's own (`name`,
`height`), and `{window}` didn't say what answers it. The core only knows the
rule (`src/pages/markdown.ts`, `run`); the block knows nothing of what goes
around it, and says what it shows on its own (`open`) for a window's ↗. So
an image, a video and a frame are themselves, and in a window when asked:
the window was theirs before, with `bare` to leave it out.

A plugin adds to every block's context (`context`): `{ task: (ctx, pad, id)
=> … }` is `ctx.task(pad, id)` in any plugin's block, called with that
block's context. So a block draws what another plugin draws without
importing it, and the core keeps no word of it: the task plugin offers
`ctx.task`, the HTML of its `::task` block. A name the core's context has,
or another plugin's, fails the config (`src/loader.ts`).

Workpad's boxes are one window. A `:window` (and `compose=window`), a chat,
docked or not, and a form, open or finished, share one frame
and one set of classes (`.wp-window` in `base.css`): a bar on top with a
title (in one face for every window, the serif at the text's size, a
variable: `--wp-window-title-font`; ☰ and the dock name chats in it too), a state ("● open") or a chat's unread badge,
and icons flush right with nothing around them, among them a place
(`.wp-window-buttons`) for the buttons other plugins offer on the window
(the dock's ↘, ↖ and ✕, see the chat below); a body; bars at its foot
for what hangs off it (a finished form's chats); and a band, a window
drawn across the one it is in, edge to edge (a chat in a form). Each was
designed on its own before, with its own copy of the bar, and they had
drifted apart: the image window's icons had a hover background, the
chat's none, the finished question's box was a third copy. A form holds
several chats, each named in it (`<form>/<name>`, a bare `::chat` its own
chat put there), so a question can go prose, chat, prose, chat; a chat in
it is a band rather than a window in a window, which nested two frames
for what reads as one thing.

The lightbox is composed the same way, around a container rather than one
block: `:::grid{compose=lightbox}` makes the pictures in it open large and
step through the container's pictures and videos. Stepping is the
container's, as context is a component tree's, so a picture is just a
picture until something around it says otherwise; and the gallery, which was
a grid with its own lightbox, is a grid with the lightbox composed around
it. It marks the container (`data-lightbox` on its outer element) rather
than wrapping it, so the pad lays the container out as before.

A plugin's browser files live in its public folder (`public` on the plugin,
`src/public.ts`), and the server serves that folder and nothing else of the
plugin: its client modules, styles, images and fonts, never its server code,
nor the project's token, log or config beside it. `client` and `style`, the
plugin's and its blocks', name files in it; one named outside it is a config
error, rather than a file that quietly isn't served. `definePlugin` defaults
it to `public/` next to the module that calls it (from the call stack); a
plain object plugin, or one written inline in the config, has
`.workpad/public/`. A `.ts` file there has its types stripped as it is
served (`stripTypeScriptTypes`, as Node runs server code), so neither side
needs a build step. The built-in plugins' public folders are built:
`dist/plugins/<name>/public/`, their compiled modules beside their copied
`public/` files. An earlier version served a file's neighbours by type (any
`.js`, `.css`, image beside a served file), which served a plugin's server
code too, and needed an exception for `.ts`; an explicit folder needs no
judgement.

Every value of the browser api that changes is a `Reactive<T>`: call it for
what it is now (`api.events()`), and `.on(fn)` to hear each change
(`api.events.on(draw)`, which returns an unsubscribe). One shape for all of
them (events, listeners, forms, unread messages, the theme, a pad's data and
frontmatter), so none lacks its subscription, and a framework turns any of
them into its own reactive value with one helper (the Solid wrapper does).
Moments that aren't values keep a plain `on…`: `onRendered`, `onChange`.

Everything that extends workpad (`Plugin` in `src/define.ts`): an
object in the config's `plugins`, with a name and optional parts, all under
that name, so two plugins can't collide:

- `blocks`: syntax for pads, by name (see Blocks). Block names are unique
  across a project's plugins: two plugins bringing the same one is a config
  error.
- `events`: the event types it writes, `<plugin>:<what>`, each with a
  `description` and whether it is handed out (see Events). The loader
  checks the names.
- `style`: a stylesheet linked on every pad.
- `links({ dir })`: text that links somewhere as written (`#12` → an issue):
  a pattern, where a match links to and its hover text. The core applies them
  to plain text when it parses a pad, never inside code, links or inline
  directives (a button's label), so a plugin needs no hook into the markdown
  pipeline. Asked once per project folder, so it can read the project (the
  forge plugin reads the `origin` remote: `#n` issues and `!n` pull or merge
  requests on GitHub or GitLab; links only, nothing is fetched).
- `docs()`: markdown for whoever writes pads, printed by `workpad docs`
  under a `# Plugin: <name>` heading the core adds, with its events,
  commands and routes listed after it.
- `commands`: `workpad <name> [sub]`, with declared options the core
  parses and checks. A command gets the project, the log, the token, the
  server, the status (`ctx.status()`) and handing out (`ctx.handOut()`).
- `session()`: the agent session a command runs in (see Status and hooks).
- `setup(ctx)`, run once per loaded config on the server: its `routes` are
  mounted at `/api/<name>/…`, each `(req, ctx) => Response` (see Routes;
  the core checks a route's token before its code runs), `slots(req)` gives markup for its element in each of
  the pad's slots and for `<head>` (see Slots), and `client` is a module on
  every pad. It names its files (`client`, `style`) and never writes an
  address: the site makes them. Its data goes in `.workpad/<name>/`.

The built-in plugins are in `plugins/<name>/`: ansi, alert, chat, code,
comments, details, dock, draft, form (with its input blocks), grid, iframe,
lightbox, mermaid, quiet, tabs and window. Every project has them (`builtins()` in `plugins/index.ts`); a
config's `plugins` add to them, and one with a built-in's name replaces it
in its place, so options are given by replacing (`code({ themes })`, from
`@bigmistqke/workpad/code`). The terminal (`/terminal`) and the Claude
Code and opencode plugins (`/claude`, `/opencode`) are opt-in, since they run code or are about
one agent. The loader imports the built-ins afresh with every load of the
config, like what a config imports itself.

- **One kind of extension.** A block, a behaviour on every pad, a command
  and an event type are all parts of a plugin, so a feature that needs
  several (the chat: a block, its event, its docs) is one object, and a
  config has one list.
- **One contract, portable parts inside.** The object is the only thing the
  core knows. Inside it, a behaviour is built from pieces with no workpad
  in them where it can be: the terminal's server half is a plain request
  handler and its host a process of its own, so taking it elsewhere means
  dropping the ten lines that wire them in.
- **In the browser.** `setup`'s `client` is a module the runtime imports
  after the pad module has mounted, with the same `mount(root, page, api)`
  arguments. A plugin that works on the pad's content marks what it adds
  to it `data-wp-drawn`, on the outermost element of each part; an update
  parks it and keeps it, and the plugin changes it in place after
  `api.onRendered`. The pad module keeps the `data-wp-*` attributes a
  plugin set when it morphs. What it puts on the pad outside
  the content goes in its slots (`api.slot`), floating buttons in the
  `corner` one, and counts in the title through `api.badge()`, so the pad
  and plugins never need to know about each other.
- **A plugin owns a whole feature.** Its event types, what it draws
  and what it tells agents, end to end, so taking it out of the config
  removes the feature and breaks nothing else: the terminal, the Claude
  Code hooks, comments. A behaviour that is half a core protocol and half
  a pad's look is neither: named forms are the core's protocol, and how
  they look is the pad's.

### What plugins share

Behaviour that touches more than one plugin goes through a name the
browser already has, where there is one, and through our own only where
there is none. The map, each row checked in WebKit (Safari 27.2) as well as
Chromium:

| behaviour | HTML / ARIA | state |
|---|---|---|
| folding a window | `<details>` / `<summary>` (a button in the summary doesn't toggle it) | done: an open form's and a chat's window, also in a chat message |
| a link or Find opening what hides its target | `hidden="until-found"` + `beforematch` | done for tabs and folded windows; `same-height` tabs, a finished question and the comment badges' redirect still use `wp-reveal` |
| a button acting on another element | `command` / `commandfor` (invoker commands) | done: the dock's ↘, a `<template data-wp-window-button>` (see Pads), and ☰'s and a finished question's ↘, `--dock` and `--undock` sent to a chat's window |
| a window and its title | `<section aria-labelledby>`, its bar a `<header>` | to do: the core reads `.wp-window-title` |
| a chat: lines added at the end, in order | `role="log"`, each message an `<article>` | to do: `.wp-chat` checks in reading and progress |
| a finished question kept open while its chat is written in | `aria-busy` on what is being written in | to do: `writing()` in waiting.ts reaches into the chat's box |
| a docked chat | `popover` + `:popover-open`, in the top layer (not under `display: none`) | done: the chat's own window, `popover="manual"`, the way to it kept drawn where its place is hidden |
| the chat box typed in before a reload gets the keyboard back | `autofocus` | to do: the chat case in place.ts |
| ☰'s lines | headings and labelled regions (landmarks) | to do: the chat half of `outline.ts` |
| tabs, lightbox | `role=tablist/tab/tabpanel`, `<dialog>` | to do |
| a maximized window | `<dialog>` (`showModal`) or `:fullscreen` | a partial fit |
| a question that waits | `required` → `form:invalid` | a partial fit: only answers given on the pad |

Not in WebKit: `moveBefore()` and `<dialog closedby>`. Besides the
decoupling, a screen reader gets the structure ☰ shows. And a misused
name shows itself: `aria-live` put somewhere only so a plugin finds it
would make screen readers announce it.

Our own names, where HTML has none: `data-wp-dockable` (a block states it
can be docked), `data-wp-fills` (a block takes its part of a box's room:
see [Boxes and their room](#boxes-and-their-room)) and `data-wp-window-button for` (a plugin's button for other
plugins' windows), documented for plugin authors in `guide/plugins.md` and
`plugins/README.md`. A name no plugin reads is inert, as an unknown
attribute is. What happened in a block (unread, counts, threads) is never
put on the pad as names: those are facts in the event log, read through
the api. Unread is every unread message but those in a chat whose block is
gone: that is dangling, an error for the agent to settle (`workpad check`),
never something waiting for the reader. The chat plugin lists such a chat
after the pad, so the core knows nothing of chats there; what waits for the
reader leaves it out by the one rule in `danglingChats` (`src/status.ts`),
and a plugin that can place its items only in the browser (the comments
plugin: a thread whose passage is gone) says so with `api.dangling`.

What is no longer on the pad has one place, after its content: a
`<details>` the core draws (`data-wp-frame="gone"`), into which each
plugin puts a section of its own with a heading, found by that hook in the
browser: the chat plugin its chats whose block is gone, the comments plugin
its threads whose text is. The core reads no section's meaning. What is in
it is listed by ☰ under Dangling, not on the pad: while a section in it
shows (not `hidden`), the details is hidden until found
(`hidden="until-found"`); going to something in it (☰'s line, the bar's
pill, a #fragment: `jumpTo`, `reveal`) shows it, unfolded, and folded by
the reader it is hidden again. Its summary ("No longer on this pad")
names the sections' first headings ("1 chat, 2 comment threads"), so a
plugin says its own count in its own words. The sections are laid out in
a column by their CSS `order`, each plugin's stylesheet giving its own
(chats 1, comment threads 2), so which plugin draws first doesn't move
them; the summary follows that order. The core sets `hidden` on it by
script, beside the summary, rather than by a `:has()` rule, which WebKit
doesn't always lay out again (the bar's rule, `page/bar.ts`). What finds the pad's chats (☰, the dock,
a window's fold) looks in the reading area, `.wp-body`, which holds the
content and this place.

### Names a stylesheet can count on

**A class names a kind of element; a data attribute carries a value or a
state** (`data-chat="notes"`, `data-wp-folded`). An outside stylesheet (a
project's, a pad's own `style:`) selects on values, so the promises go
on data attributes:

| | promise | examples |
|---|---|---|
| hooks: data attributes | documented, changed only as a breaking change | `data-block="chat"` on every block, `data-wp-frame="header"`, `"bar"`, `"outline"`, `"toasts"`, `"dock-button"`, `"gone"` |
| class names: a structure | predictable from where they come from, not frozen | `wp-<plugin>-<part>` for a plugin's markup (`wp-chat-bubble`, `wp-form-option`), `wp-frame-<part>` for the frame, `wp-<name>` only for a short list of shared pieces (`wp-window`, `wp-window-bar`, `wp-count-pill`) |

A pad update keeps an element's `data-wp-*` attributes but not its
classes, so **a state must be a `data-wp-` attribute**, or the next update
loses it. Today's names follow this only in part: the renames are parked
on follow-ups (`start-renames`). Some names are also event names or storage
keys (`wp-theme`, `wp-elsewhere`), so a rename is never a search and
replace.

### Live blocks, removed

A ```` ```js live ```` block once held a script that ran in the reader's
browser, in a sandboxed frame, and showed what it fetched from the
config's routes or workpad's API, again when that changed. It went, with
no shim: it put code in a pad or a chat message where a fact belongs.
Something like it is a plugin's, with its own block, routes and browser
code. A pad that still has such a fence shows it as code. The fence
named by a bare attribute (`fence: 'attr'`) that only it used went with
it, and so did the config's `live`.

### Task lists, an event and not a marker (`plugins/task/`)

`workpad task log <pad> <id> …` (and `task done`, `task failed`) appends
a `task:update` to the log, and that is all a task list is on its pad. It
shows where events show: a quiet toast on its pad, `workpad status`, the
overview's line on the pad's card. Its steps, when it has them, are in the
log too, not the pad's text: a `task:plan` with their markdown and a
`task:tick` for each step ticked, folded together when it is read. They were
a file of their own once (`.workpad/tasks/<id>.md`), whose ticks wrote a
`:when` the event already has, and which needed a folder to skip. It was named
progress until "task list" took its place, one concept and one command:
`workpad progress` and the `progress:*` events went in one cut. It once was a
`:progress{id=…}` marker in the pad's text as well, a pill the
browser drew into a placeholder the server wrote. In use it sat badly: a
pill in mid-sentence, and a placeholder that flashed on every patch until
the core learnt to leave it alone (`data-wp-drawn`, gone with it). The id
is a name for the piece of work, needing nothing on the pad, and the
command says nothing when the pad doesn't mention it. A link to a
task list (`<pad>#task:<id>`, the overview's line) opens the pad and
lights its toast up; the pad stays at its top.

A block for it, `::tasklist{id=<id>}`, was built for 0.25.0 and taken out
before release: a task list is the work's running state, not part of what
the pad says, and it shows in its card and its docked window only. A click
on the card docks it (`?dock=task:<id>`), opened at the step it's on, with
the task list's chat (`task-<id>`) under its steps, folded to its bar each
time it docks.

### Routes (a plugin's `routes`)

Code that answers requests: what a plugin's browser code or the command
line asks of the project. Routes exist only on plugins. A route of the
project's own is a plugin written inline in the config, a name and its
routes. The config's own `routes` (at `/api/routes/<name>`) went with no
shim, and so did a plugin route's `run`/`stream`/`raw` object, with its
Node `req` and `res`: two shapes for one thing, and only one of them
could open a WebSocket. Before them, the config had commands marked
`live: true`, run without arguments and again `every: '30s'`: a shape of
its own, which took nothing in and could only poll.

- **A route is `(req, ctx) => Response`**, like `fetch` turned around: one
  shape everyone knows, and one a test calls with `new Request(…)`. The
  request carries arguments (a sub-path, a query, a body), so one route
  serves many questions; the response can stream, so a route pushes each
  new value the moment it exists (`sse(async send => …)`). `ctx` is what
  the plugin's setup got, and whether the request carries the token: the
  place for what a route needs from the running server (the core's own
  live channel is to be such a route).
- **Keyed by method and path, under the plugin's name.** `'POST /prune'`
  is `/api/chat/prune`, `'GET /'` the plugin's path itself. A path ending
  in `/*` takes everything below it too. Matching is exact first, then the
  longest `/*`: a route never loses its own path to a wider one, and a
  typo under a plugin that declares no `/*` is still a 404. What follows
  a route's path stays in the Request's URL. A plugin can't be named like
  a path of the core's API (`forms`, `events`, `page`…), which its routes
  would be mounted over (`CORE_API` in `src/plugins.ts`).
- **The token by default.** A route needs the project's token unless it
  says `auth: false`, and the core refuses before any of the plugin's code
  runs. The default is the safe one: a route that runs code and forgets to
  say so is still closed. A route without it is one any pad of the
  reader's may ask and that runs nothing (the chat's message, a picture
  pasted into it).
- **JSON is a wrapper, not a shape.** `json({ body, query, auth, raw }, fn)`
  returns a route: it checks the fields (`FieldType`), answers 400 with
  why, sends `fn`'s value as JSON and a thrown error as `{ error }` with
  its `status`. The core knows nothing of it: `workpad docs` reads the
  fields it leaves on the function.
- **A pad that holds a connection gets a WebSocket: `upgradeWebSocket(req)`**,
  with the shape of Deno's `Deno.upgradeWebSocket`, not `sse()`. A browser
  keeps at most six HTTP/1.1 connections to an origin and every workpad
  tab shares one, so each open stream takes one of six from every tab (why
  the pad's own channel, `/api/wp/live`, is a WebSocket too); WebSockets
  don't count. Deno's shape because it keeps a route `req => Response`:
  the server notes the upgrade's Request, `upgradeWebSocket` gives a socket
  not yet open and a Response that stands for the upgrade (Node can't make
  a 101 Response), and the server does the handshake when the route
  returns it, the way Hono's node-ws and crossws do. Another Response
  turns the upgrade down as written; a plain request throws. The socket is
  the browser's WebSocket turned around, an EventTarget with `on…`
  handlers. Text only, up to 1 MiB a message: workpad speaks JSON. An
  upgrade goes to the `GET` route of its path, checked as its request is
  (the token, unless `auth: false`), and its origin always, as
  the live channel's, since a WebSocket has no CORS.
- **What the server hears, a route hears: `ctx.onChange(fn)`**, each a
  `Change` (a pad, the log, who listens, a stylesheet, browser code, files
  beside the pads, a pad made, another project), until the function it
  gives is called; and **`ctx.follow(page)`**, a tab showing a pad, which
  the server watches and counts (`workpad scroll`'s and `workpad new`'s
  tabs). Subscribed per socket, not per setup: a config loaded anew sets
  the plugins up again, and a socket opened before keeps hearing. Both are
  arguments, not imports: the root's server runs several projects in one
  process, and an import couldn't tell whose server it is.
- **The core is a plugin too: `workpad`** (`src/core.ts`, its live channel
  in `src/live.ts`), its routes at `/api/wp/…`, written with what any
  plugin's are: the lists, the log, status, a pad and its render, the
  writes, the held streams (`stream`, `listen`, `channel`) and the live
  channel. It is loaded apart from the config, so a config that fails to
  load, which has no plugins, still has it, and the tabs hear the fix; no
  other plugin can take its name. The routes say what each answers and
  check what it is asked; the state stays the server's, which they reach
  through what the server hands the plugin when it makes it (`Core`), not
  through the context every plugin gets. The writes need the token, as any
  route that doesn't say `auth: false`; the reads, the browser's events and
  the streams are open, as pads are. The old paths (`/api/forms`,
  `/api/events`, …) answer nothing: no shim. The root's server's own
  endpoints moved alike (`/api/wp/index`, its lists, stream and
  listens), written by hand still, since it has no plugins. So are
  `/api/wp/health` and the root's server's `/api/wp/shutdown`; the
  old `/api/health` and `/api/shutdown` answer nothing either.
- **One URL.** The command line asks `workpad fetch 'feed/latest?n=5'`
  (`/api/feed/latest?n=5`), with curl's flags (`-X`, `-d`, `-H`), which are
  fetch's options by another name; `wp/…` is workpad's own API there.

### Sketches (`plugins/iframe/`)

An interface that doesn't exist yet was drawn in ASCII, or written to an
HTML file beside the pad and framed with `::iframe{src}`. Now its HTML
goes in the pad: `:::iframe[label]` around it shows it in a frame, loaded
from an address of its own (`/_/sandbox/<hash>.html`, `src/pages/sandbox.ts`),
in a window unless it says otherwise (`compose=""`).

- **Taken as written.** A container's content is markdown to every other
  block; here it is the lines between the fences (`source` on a
  container's context, which the core keeps from the parse), so blank
  lines and indentation in HTML mean nothing to markdown.
- **Sandboxed**, without the pad's origin: scripts,
  popovers and forms work; the pad, its cookies and its API are out of
  reach. The document is served with the same sandbox as its own policy, so
  opened on its own it is no less boxed in, and its inline scripts run there,
  which the pad's policy runs nowhere. Its relative addresses resolve from
  the pad's folder.
- **The sketch links the pad's look itself; nothing of the pad is put in it.**
  `<link rel="stylesheet" href="@workpad/theme.css">`: base.css's `:root`
  variables, each a light-dark() pair, and the pad's background, colour
  and font on html and body (`@workpad/base.css`: the whole base
  stylesheet). The block points each `href`/`src` of a tag that starts
  `@workpad/` at where the pad loads it from: the server's `/_/theme.css`
  under the project's base, or a build's copy under `_/`; `workpad check`
  names one workpad hasn't. Served without the token, as pads are: a
  sandboxed frame asks from no origin and sends no cookie. Weighed against
  injecting the theme: a link is the sketch's own choice, shows in its
  source, and leaves a sketch that wants the browser's defaults alone.
- **Light or dark follows the system.** A frame's prefers-color-scheme is
  the system's, not the pad's color-scheme, and the sandbox lets nothing
  of the pad in, so the pad's theme button doesn't reach a sketch.
  Following it would take a script rewriting every sketch (and reloading
  it) on each toggle; not worth it for a sketch.
- **As tall as it draws, said by the sketch.** Without a `height` the frame
  takes the sketch's height. The pad can't look into it (no origin), so a
  sketch without one ends with a script (`HEIGHT_SCRIPT`) that posts its
  document's height as it changes, and again when the pad asks (it may
  load first); the pad measures a frame of its own origin itself, with the
  same function (`measure.ts`). The one thing put in a sketch, and only
  where it is needed: a sketch with a `height` gets none. The height goes on
  the iframe, marked `data-wp-measured`, so a pad update keeps it.

### Comments (`plugins/comments/`)

A plugin too, so any pad can be commented on. Selecting text in the
pad's content (its `<main>`, else all of it) shows a "Comment" button; a
comment is an event (`comments:new`, with the quote and the text around
it), and so is closing a thread (`comments:resolve`). A thread is a chat,
`comment-<id>`, born about the comment (`chat:new` with `about`): the
popover draws the chat's own block (`::chat-thread`, through
`api.blocks`, as a task list's window draws its chat), so its messages,
the agent's forms in them, settling and `workpad status` are the chat's,
with nothing of them copied here; the plugin keeps the passage, its
badge and the popover. It had its own message list and reply events
(`comments:reply`), rendered as plain markdown: a form in a reply showed
as written, and every change to chats had a second place to go.
Passages are found again by quote and context after
edits, and highlighted with the CSS Highlight API, so the pad's markup
never changes for them. A badge in the margin opens each open thread; it
is filled when the agent spoke last, and has a dot while a reply in it is
unread. A thread whose passage is gone has no badge on the pad: it is
listed with its quote in its own section of the place for what is no
longer on the pad (`data-wp-frame="gone"`), which ☰ lists under
Dangling; its badge is beside its quote while that place shows. The badge
and the quote open the thread's part (`aria-controls`), which is how ☰
finds a comment and where to list it. How an agent answers is in its
`docs()`, which `workpad docs` prints with the other plugins': a plugin
documents what it sends to the log.

### Named forms

Workpad's one interaction primitive, so the core's, on every pad
(`src/client/forms.ts`). It draws nothing; how it looks is the pad's
(`src/client/page/`).

- **Submits.** A `<form name="…">` without an `action` attribute that a block
  draws (`:::form`, or a plugin's; one with an action submits normally) is a
  question. Raw HTML in a pad is text, so a hand-written one is none. Submitting it appends an
  event: its name as `type`, the button as `action`, the fields as `data`.
  `data-wp-state` says how sending went (sending, sent, failed).
- **Drafts and the last answer.** What the reader types is kept in
  localStorage until it is sent, so it survives a re-render and a reload;
  the last answer goes back into the form, its button in `data-wp-sent`. A
  form marked `data-wp-self` (or inside an element that is) keeps its own
  fields, for a block's client that shows them itself.
- **Where each stands.** Every form gets one of four attributes, from the
  log: `data-wp-open` when it has no answer, or when a listener asks for it
  by name after its answer was handled (the agent wants a new answer);
  `data-wp-not-received` when it is answered but no agent received the answer;
  `data-wp-received` once one did and hasn't handled it; `data-wp-handled`
  once it did; with either of the last two,
  `data-wp-outcome` quotes the answer as a JSON list of its parts: the button, each option chosen, what was written (the core marks events
  `received` and `handled` as the log says). The states are
  marked again when the log, the listeners or the pad change, and
  `api.forms` gives them to the pad and plugins, for drawing more than the
  attributes allow.
- **Open means it waits for the reader,** whether or not an agent listens.
  An earlier version marked a form "waiting for you" only while a wait
  covered it, and "nobody listening" otherwise: that told the reader about
  the agent's process, not about their to-do, and a catch-all watch made
  every question look urgent. Whether an agent listens is told where it
  helps when something goes wrong: beside what was sent, and
  `workpad status` (`unheard`).
- **Where a send went is said beside it.** Answers sent to a pad whose
  session was gone, whose channel was down, or while the server was under
  load reached no one, and the reader could not tell. So the core works
  out, for each of the reader's events for an agent (a form's answer, a
  chat message, a comment), where it went (`api.delivery`, one rule in
  `status.ts`, `deliveryOf`): waiting for an agent; "no one follows this
  pad — it waits until an agent listens" when no listener on the pad
  hears its type (the same rule as `unheard`, so a coordinator's listen on
  the unfollowed pads counts: it does receive it); "received by \<name>"
  (the server marks each event with who received it first, by the name the
  agent gave itself); handled. One no agent received after ten minutes
  (`NOT_RECEIVED_AFTER`) is late: said in the warning colour, and counted
  in the pad's bar (a clock and how many). Forms say it in their line beside
  the send button (and the finished question's bar, "received by …"); a chat
  and a comment thread under the reader's latest message, while the agent
  hasn't answered after it, and under any late one. A small muted line,
  not a toast: the toast after a send that nobody listened for went after
  seconds, and said nothing of what came after.
- **Which forms a pad asks** is read from its markdown (`questions`):
  `:::form{name=…}` blocks, parsed, so a form shown as an example in a code block doesn't count.

- **Actions are not questions.** Every named form waits for the reader
  until answered, which is wrong for a button that only has the agent do
  something (Investigate on each event of a dashboard). The action plugin
  (`:action[Investigate]{name=investigate call=c-8812}`, or `:::action`
  around inputs) renders a button, or a form without a `name`, marked
  `data-wp-action`: the pad's named forms never include it, so nothing
  about it is open, drafted or restored, and many of one name on a pad
  are fine. The same `forms.ts` sends its press, with the forms' button
  states and delivery line: an event of the action's name, its attributes
  (or inputs) as `data`, and `at`, where on the pad it was pressed (item
  title, heading, anchor), which only an action's press carries
  (`isAction`). It is handed out, received and handled as an answer is.

An earlier version made this a plugin. It held half of a core
protocol and half of the pad's look, so it was split between the two.

### Events

The core appends `{ id, ts, pad, type, action, data }` to
`.workpad/events.ndjson` when the browser calls `api.append`. A form's
submit is one: its `type` is the form's name, `action` the button that sent
it. `workpad listen` filters by pad and type, and hands out each event
to each listener once (see Projects); `--follow` keeps it going.

The log only grows, with three exceptions, all through one rewrite
(`rewrite` in `src/events.ts`): `workpad archive <pad>` and `destroy`
remove a pad that did its job, its file and its events, so it doesn't
linger in the overview, the status or the log (archived, its file is kept
in `.workpad/archive/` with what was answered on it written in, by the
core for forms and by each plugin's `archive` for its own events, so the
answers outlive the pad: they had been lost with it); `workpad prune <pad>`
removes its events (all, one type or one) and keeps the pad; and
`workpad edit <id>` changes an agent's own event in place, its id kept so
what refers to it still does. What the reader sent is never edited: it
stands as they said it. Agents had taken to editing the log by hand, which
loses an answer that arrives meanwhile. The log is written anew and put in place in one rename;
if an event was appended meanwhile, it starts over, so none is lost. A
`follow` running across it (a listen) sees the log replaced or
shorter, reads it again and goes on after the last event it passed on, so
it hands nothing out twice. A tab on a pad archived or destroyed reloads to the "Not
found" pad, which becomes the pad again if it is written back.

A pad whose file goes another way (`rm`, a git checkout, an editor) is archived the same
way by the server once its file has been gone a minute (`src/gone.ts`), so the log
doesn't keep a pad that isn't there for good, nor its name taken. The minute is for a
branch switch, which takes files away for a moment. Such an archive is marked by a
record beside the archives, `.workpad/archive/.gone/<pad>.json`, with the pad's events
as written: when a file is there again under its id, they go back into the log in their
place by time, and the archive and record go, so a long branch switch loses nothing. A
deliberate `workpad archive` writes no record, and a file later under its id starts
afresh; so does a pad made with `workpad new` under it, which drops the record (keeping
the archive) before it writes the file, so the server finds nothing to bring back. The
server's one watch over the pads folder tells it of each change (no watch of its own:
on Linux each is an inotify watch per folder). A server takes up the pads already gone when it starts.

A move is no exception: it is an event. `workpad mv <from> <to>` moves the
pad's file (only that: a file beside it stays) and appends
`workpad:moved` on `<to>` with `{ from }`. Rewriting every old event to
name the new id would have needed nothing else to know about moves, but it
edits the log in place, and a listener holding an event would name a pad
that is gone. Instead the log is read through its moves in one place,
where it is read (`read` in `src/events.ts`, the resolver in
`src/moves.ts`): each event is given its pad as it is now, so status,
unread, the overview and its conversations, `/api/wp/events`, a listen,
the subscriptions and roles, archive, destroy and `thread` see a moved
pad's past as its own without knowing a move happened. Normalizing there,
not in each consumer, was the choice because nearly everything reads the
log through `read`, and a consumer patched by hand is one forgotten. What
follows the log live (`follow`) gets events as they are appended, after
every move, so they need no resolving; a filter on a pad (a listen,
`/api/wp/stream`) moves along when a move event passes.

The rule is by position in the log, never by what is on disk when it is
read: an event follows the moves after it (a → b → c), an event written
after a move with the old id stays with the old id, so a pad made again
there is a new pad with none of the moved one's events. A cycle is no
loop: each move applies once, in order. On the writing side, an event
appended for an id that has no pad and that a pad moved away from is
written with the moved pad's id (`appendEvent`), and a command given the
old id (`listen --pad`, `archive`, `status`) takes it as the pad's new
id the same way: an agent or a tab that still knows the old id reaches the
pad, not nobody, until a pad is made there again. The old address
redirects (`/<from>` to `/<to>`, the
query kept, the hash kept by the browser) while no pad is at `<from>`, so
links in other pads still lead there, and a tab open on the pad reloads
into the redirect. Archive and destroy take the pad as it is now: its
events from before the move, and the moves, go with it.

Events the command line appends (`workpad append`, an agent's reply,
say) carry `from: "cli"`; waits skip them, so an agent never wakes on its
own events, and the pad and plugins can tell the two sides apart.

Event types share one namespace, so a colon is reserved: a form's name
has none, and every other type is named after its owner, `<owner>:<what>`.
That is workpad itself (`workpad:subscribe`, `workpad:handled`) or a
plugin (`chat:message`, `comments:new`,
`comments:resolve`), so a form's answers never mix with their events.
A form whose name has a colon is not a question: the form block shows
an error in its place, and the core leaves it alone.

Which agent events are messages for the reader is stated the same way:
`forReader: true` (of the built-ins, `chat:message`),
with where one shows on the pad, `anchor: (data) => id` (see What waits
for the reader). One from the agent waits for the reader until read. The
pad marks the element showing a message with `data-wp-message="<event
id>"`; once it has been mostly in view while the tab is visible (most of it
on screen, or, for a message taller than the window, filling most of the
window) and drawn (nothing in it `aria-busy`, as a bubble still rendering
is), the core sets the reader's `seen` flag on it: a `workpad:flag {
ids, flag: 'seen' }` event (several ids at once, a moment later). Reading
is in the log, not the browser, so it holds in every browser, the server
counts unread messages on every pad (the header, the overview), and an
agent can see what was read. A message the agent replaced (`replaces`) no
longer counts, and closing a comment thread reads its replies.

#### What waits for the reader

Built of four primitives and nothing else, as unread mail falls out of
IMAP's flags: an **id** (anything that can be pointed at: an event, a form,
a block's version), an **anchor** (where it shows on a pad: the id of an
element), a **flag** (the reader's mark on an id, in the log: `seen`,
`answered`) and a **scope** (a part of the pad, an element: what is in it
is counted with `contains`). And one declaration: an item asks for a flag,
said where the item is defined, never by who counts it. An agent's message
of a type declared `forReader` asks to be seen; an open question asks to be
answered (its answer, a settle or a hold is that flag, as the question's
state says: no event of its own); a block of the pad changed since the
reader saw it asks to be seen.

One event sets flags, `workpad:flag { ids, flag }`. It replaced
`workpad:read { ids }`, which was `seen` under another name.

A block's id is its **version**: its anchor and a short hash of its
markdown, `form:logger@3f9a01` (`versionsOf` in `src/set.ts`). Its anchor is
what names it (a heading's slug, a named block's `<type>:<name>`, as `workpad
set` finds blocks), else the heading of the section it is in. Worked out from
the pad, the same on the server and in the render, which puts each top-level
block's version on its first element (`data-wp-version`). An edit writes no
event: it makes a new version, which nobody has flagged. Seeing a block sets
`seen` on its version. A block is new to the reader only if it changed after
their first visit to the pad (a pad none of whose versions they flagged is
not visited), and not when fewer than a quarter of the pad's versions are
known to them: it is another pad to them, and marking all of it says nothing.

The server works it out (`attentionOf` in `src/status.ts`) into one list per
pad, `attention: { id, kind: 'answer' | 'read', anchor, since, view? }[]`, part of
the pad's status. `workpad status`, the overview and every tab read that
list: a tab gets it at load (`/api/wp/attention`) and on the live channel
(`attention`, after the pad, its events or who listens changed, only when it
changed), with the last event it was worked out from (`upTo`), so the tab
takes off at once what the reader did after it (an answer, a flag), and
never waits on the server to show it (`src/client/read.ts`, `api.attention`).

Where an item is, is one function too (`destinationOf`, `src/destination.ts`,
pure, shared by server and browser): the pad's address, the view params its
place needs and its `#anchor`. A place only drawn once a view is set, a task
list's chat in its window, docked, says so through its plugin
(`PluginChats.view`: `chat → { dock: 'task:<id>' }`); the server puts that on
the item (`AttentionItem.view`), so the browser needs no registry. The
overview's chat lines and pills (`src/conversations.ts`, the pad rows), the
bar's pills and ☰ all go by it: an item counts on the pad when its
destination is on this pad, whether or not its element is drawn yet, and
following it (`src/client/destination.ts`) sets the view, which draws what the
place needs (the task plugin docks its window), then goes to the anchor. So
what the overview lists, the pad can reach, by construction.

What waits for the agent is the mirror, one list per pad too, worked out
next to it (`forAgentOf`): `forAgent: { id, kind: 'answer' | 'reply', anchor,
since }[]`. An answer is a reader's event of a type handed to an agent that no
agent handled, `unreceived` or, once one has it, `unhandled`, with its type; a
reply is a chat whose latest message is the reader's, by that message, at
`chat:<name>`. What a message is, both lists ask one test (`isMessage`: a type
declared `forReader`, with the data it requires): asked in four places, each
its own way, a form's field named `chat` once made a chat nobody could answer.
`workpad status`, the turn-end check, a listen's hints, the overview's counts
and `chats()` all read that list. Who listens (`unheard`) is about listeners,
not events, and stays apart.

What waits in a part of the pad is counted by scope, never by what the
items are: an item counts for an element when its anchor is the element's
id, or that of an element inside it (`within` in `src/client/read.ts`,
`api.attentionIn(el)`), or that of the nearest element around it with an id:
a chat's window is drawn inside the element named `chat:<name>` (its block,
or its island in a form), and stands for it. So a chat's badge, its bar in the dock, its line in the
outline and its bar on a finished question count what is anchored in its
window, and the overview's conversations count the items anchored at
`chat:<name>`; none of them knows what a chat message is. `api.unread`, the
messages in the list, is gone: a part that wants the messages takes them from
`api.attention`.

An item's anchor is where it shows: the element it is drawn in if that is
always drawn, else its container, so that counting within a scope finds it
whether or not it is drawn. A chat message's is its chat (`chat:<name>`): its
own element (`#message:<id>`) is not there while the chat is folded, docked
elsewhere, or keeps only its latest messages; the chat is. A comment's reply's
is its thread's badge in the text (`comment:<thread id>`): the reply is drawn
only while its thread is open. A form's is the form (`form:<name>`); a block's
its own anchor, or its section's heading. A type with no `anchor` gets
`message:<event id>`.

An event type can say which fields of its `data` it can't be without
(`requires`, each a non-empty string: a chat message's `chat` and `text`, a
reply's `replyTo` and `text`). `workpad append` and `POST /api/wp/events`
refuse one that lacks any, saying what is missing and the shape it needs:
an agent's `--data` lost to the shell's quoting once put a chat message
with no chat and no text in the log, counted unread with nothing on the
pad to show it, so the toast went nowhere. One like that already in the
log is no message: nothing can show it, so it waits for nobody.

A message (a comment, a reply, a chat message) is markdown, rendered by the
server like a pad (`/api/wp/markdown`, `api.markdown` in the browser: batched,
cached), so code fences are highlighted and text links work as on a pad,
without a second markdown parser in the browser. A message is no pad: its
raw HTML is text, as on a pad, and its directives show as written, so a comment can't put
a form or a script on the pad. Until the server answers, it shows as its
plain text.

Which events reach an agent unasked is stated, not guessed. A form's
answers (types without a colon) always do. Of a plugin's events, only
those it declares `handOut: true` do (`forAgent` in `src/events.ts`): a
`listen` on the pad hands them out, `ctx.handOut` in a plugin's command
does, `workpad status` counts them, and so the channels deliver them. The
others stay in the log, for `workpad events` or a `listen --type` that
asks for them by name. Of the built-ins,
`chat:message` and `comments:new` are handed out;
`comments:resolve` is not: the reader closing a thread asks nothing of the
agent.

Only one server runs per project, also when several commands want one at
the same moment: the one that creates `server.lock` starts it and the others
wait for it, and a server that finds another of its project already up
exits.

The server itself is a request handler you create for a project
(`createServer(project)` in `src/server.ts`): nothing happens on import,
and its state (listeners, open pads, watchers) lives in it, so tests make
one for a throwaway project and send it requests (`src/server.test.ts`).
Listening on a port, `server.json` and the lock are `src/serve.ts`, and
finding a project's running server is `src/running.ts`, shared with the
command line.

### Listeners

While `workpad listen` runs, it holds a connection to the server's
`/api/wp/listen` with its filter and who it is (`as`): that connection is a
listener, and it is gone when the command is (it reconnects when the server
restarts). A plugin's channel holds one the same way. The server tells pads
when listeners come and go (`listeners` on the live channel), and
`api.listeners()` gives the ones covering the pad. So who listens is a fact
the command line knows, not something the agent has to mark. The pad shows
it in one place, small, for when something seems off: the dot at the end of
its header is green while it is live and someone listens on the pad, grey
while live with nobody listening, and a ring while it is not connected; a
click on it lists who listens, each by identity, with how far it listens
when that is more than the pad.

Any number listen on a pad, and each hears everything there: the reader's
answers, and the other agents' events, never its own (an agent's event says
who wrote it, `by`; one that doesn't reaches no one). A pad is a topic, as
in MQTT, and a project a place where agents work together, talking in the same
chats the reader uses. Who acts on an answer isn't enforced: handled is one
for everyone and says by whom, so an agent seeing "handled by A" leaves it.
It used to be one listener a pad, refusing a second unless `--force` took
the pad over (the older one exiting 3), with a project-wide *fallback* that
took only what no other listener would. That kept two agents from acting on
one answer, but a stale background wait, or a wait beside the agent's own
channel, got in the way, and it ruled out agents sharing a project; the rule
went, and `listen` without a pad is now just one more listener, on every
pad.

Who listens is an identity: `--agent`, else `WORKPAD_AGENT`, else the session
an agent plugin names, else nobody (an unnamed process). The first two work
from any harness, a shell or a script; a plugin only fills it in for the
agent programs it knows. An identity's received marks are its own, so what
it was handed before and hasn't handled comes again, marked `again`.

An id is made to be stable (a session's, so it can be reopened), not read,
so a name is separate: something an agent says about itself (`workpad
agent name`, a `workpad:name` event `by` its id), shown wherever the id
would be. A name given per command (an earlier `--as <name>`) let one id
show under several names; kept in the log instead, it is one per id. It is on
no pad, so deleting a pad keeps it, and setting one drops the one before
(through the log's rewrite), so names don't pile up. Everything about who
you are is under one command, `workpad agent` (`name`, `list`, `ping`),
so nothing reads as naming a project.

Who is *subscribed* to a pad is kept in the log: `workpad new`,
`listen --pad`, and `show` and `check` naming the pad subscribe who runs
them (`workpad:subscribe`, `by` the identity), once; a pad an agent
follows already, by name, from a pad above it or every pad, adds none.
Agents write pad files directly and then show and check them, as the
skill says, so a pad an agent writes is a pad it follows: a pad left
unfollowed had its answers sit "waiting until an agent listens" while its
agent went on. Following is an explicit command, not guessed: the server
can't tell who wrote a file, and with several agents on a project, or
worktrees beside it, guessing would give a pad to the wrong session.
Following hands out what waits already: a channel takes a pad on at its
next round and hands out its backlog, as a listen does, so the answers the
reader gave before come first; nothing marks an answer given while no one
followed. `show` and `check` say on stderr that the agent follows the
pad, and what brings its answers: its confirmed channel at this server,
a listen of its own there, or else the listen to run. That last line
matters: a session started in another folder (a worktree) has its channel
on that folder's server, so the pads here get nothing from it. A subscription outlasts the command: the turn-end check
looks at the pads the session hears, a channel follows them, and `status`
names each pad's subscribers.

What an agent *hears* is its subscriptions and its role. In nearly every
project it is one agent and one workpad, where following pad by pad is
a thing to get wrong; on a coordinator's machine it is a coordinator and an
agent per job. So roles in the config say what an agent hears (`roles: {
worker: { hears: ['jobs/{job}/', 'own'] } }`): `'*'`, a pad id, a folder
ending in `/`, and `'own'`, the pads it subscribed to by making, showing
or checking them (`{ own: true }` on the subscription; one by name, a
listen, counts whatever the role). An agent gets its role with its ping
(`--role`, `--set`, or `WORKPAD_ROLE` and `WORKPAD_SET`, which a spawner
sets without touching the command), kept in the log as `workpad:role`
`by` it; the server checks it against the config and writes it, since it
knows whose channel a code confirmed. A confirmed channel without a role
gets a role event with none: every pad. The role is kept, not what it
matched: who hears a pad is worked out from the log and the config each
time it is asked (`hearing()`, src/roles.ts), so a pad made later is
heard, and the channel, the pads' follower lists, the overview and the
turn-end check all read the one answer (`subscribers` in the status). A
channel catches up on a pad its role brings from the role event on
(Hearing.since), as from a `listen --channel`: the reader's answers
waiting there come once, other agents' talk someone received before
doesn't. Except a pad it hears through `'*'` alone, no role or a role of
`'*'` (Hearing.fresh): the project outlives sessions, and a new session
confirming was handed everything earlier ones left received-but-not-handled
or never received, other sessions' chats among them, and its turn-end
check sent it to reply there. So such a pad brings what comes after the
role event, nothing from before, and the turn-end check counts only what
came after or was handed to the agent. What waited is said once, in the
confirm (`backlogText`, from the status): per pad its counts, ages and
`workpad listen --channel --pad <pad>`. Taking the pad up (that, a
`listen --pad`, making, showing or checking it) makes it the agent's, and
the channel catches up with the past once (handOut's `upTo`). Nothing is
lost: it stays on the pad, in its counts and in `workpad status`. A pad it no longer hears is let go. They replaced claims (`workpad claim`, a
pad's one owner), which said whose answers they were; with broadcast, who
gets an answer is whoever listens, and a subscription only says what is
yours to see to.

Reading the log never depends on the connection, so no answer is missed
while the server is away. A listen on a pad registers before it reads the
log (when a server runs; without one it reads at once, and registers when
one appears), so from its first answer on, the pad says someone listens.

### Pointing at a place

An agent can show the reader a place on a pad they have open:
`workpad scroll <pad> <where>` posts to `/api/wp/scroll`, and the server
appends it to the log (`workpad:scroll`, `{ to }`), which tells every tab
of the pad, as any event does. A tab applies the latest scroll that came after
it loaded, so one that wasn't connected when it was sent (a server restarting,
a background tab whose browser held its timers) still scrolls there once it
is back, and a pad loaded later doesn't jump to a place shown before. The
command says how many tabs of the pad are connected now. The tab finds
the place, in this order: a heading or details title by its text (exact,
then containing), a form by its name, an id, then the first text containing
it; it opens the details around it, scrolls it in below the header and the
titles that stick above it, and lights it up a moment. The command checks the
rendered pad first, so a place that isn't there fails at once (exit 1), as
does a pad no tab is connected to now (it still scrolls once one is).

### Status and hooks

What is open is a fact the core can state without asking the agent, so the
agent forgetting to listen is caught from outside it:

- **Questions.** A question is a named form, so the pads say which a pad
  asks: `questions(page)` returns their event types. Where each stands
  (open, not-received, received, handled; see Named forms) is one function,
  `questionState` in `src/status.ts`, which the server and the pad both
  use, so `workpad status` and the pad never disagree. A question is
  open while it waits for the reader: it has no answer, or a running
  listen asks for it by name (the agent wants a new answer). Only the reader's
  events answer it.
- **Subscriptions.** `workpad new`, `listen --pad`, and `show` and
  `check` naming a pad append a `workpad:subscribe` event, `by` who runs them; the colon keeps it apart
  from form names. Who that is comes from `--agent` or `WORKPAD_AGENT` first;
  else the session, which only the agent's tooling knows, so the core asks
  the project's plugins (`session()`); with none, nobody is subscribed.
  A pad's subscribers in the status are who hears it: those subscribed,
  and those whose role hears it (see Listeners).
- **Status.** `/api/wp/status` and `workpad status` give, per pad: its open
  questions, those no listener covers (unheard), the agent's messages the
  reader hasn't read, the reader's events for an agent (see Events) nobody
  received, those received and not handled, the chats whose last message
  is the reader's, its listeners and its subscribers. Across pads it is the
  agent's inbox. What waits for the reader on a pad is its `attention`
  list (see What waits for the reader); `awaiting` counts its open questions
  and unread messages.
- **The turn-end check.** Reporting the status to an agent is a plugin,
  since how is particular to each agent, and the core has no
  agent-specific code. The Claude Code plugin (`plugins/claude/`) names the
  session from `CLAUDE_CODE_SESSION_ID`, and adds `workpad claude hook
  session|stop`, which Claude Code runs (`workpad claude install` adds
  them, with the channel: they only make sense together). `stop`: when a
  turn ends with something on the session's pads left for the agent (a
  question nobody listens for, an answer no agent received or that it was
  given and didn't handle, a chat where the reader wrote last), the turn
  goes on once, with that as the reason; a turn a hook already continued
  (`stop_hook_active`) ends, and the reader sees what is open. An earlier
  version only showed the reader, and agents kept forgetting to wait again:
  the reader saw the warning, the agent didn't. `listen` itself also says,
  on stderr with the answer it hands out, what is still open on the
  pad and the command to listen again. Hooks on the reader's messages and at a
  session's start once gave the agent, as context, the answers on its pads
  no agent received, and what was open on other sessions' pads; with the
  channel and the ping they mostly repeated what the agent already had, so
  they went. A plugin's command gets the status from the core
  (`ctx.status()`); the check looks at the session's own pads only, not
  the pads below them, which can be another session's.
- **The channel.** Pulling kept leaving gaps: an agent forgets to start its
  wait again, and the check only reminds it at the end of a turn. So the
  Claude Code plugin also pushes: `workpad claude channel` is an MCP
  server Claude Code starts with each session (`plugins/claude/
  channel.ts`), declaring Claude Code's `claude/channel` capability. It
  follows the pads the session is subscribed to (which session: the one its silent
  SessionStart hook, `hook session`, or the Stop one last recorded for
  their claude process, read every round, since on a
  resume the server starts with a provisional `CLAUDE_CODE_SESSION_ID`
  that it keeps), each with a listener at the server
  (`ctx.listen`, as a listen holds one), and sends each answer as a
  `notifications/claude/channel` message: one line in words (what was chosen
  or written), the pad, id and type as attributes, received as it is sent
  (see the ping, below). Tried first: `watch --send
  claude`, posting into Claude Code's cross-session socket; it worked,
  but the format was undocumented, every message came framed as one from
  another Claude session, and the agent had to start a watch per pad.
  Pushing into a session is particular to each agent program (MCP has no
  standard for it), so it stays in this plugin; the log, the states and
  `listen` work with any agent.
- **opencode.** The opencode plugin (`plugins/opencode/`) does both with what
  opencode gives a plugin, and needs no MCP server and no flag. opencode
  loads plugins into its own process (under Bun), so `workpad opencode
  install` writes a small one to `.opencode/plugins/workpad.js`
  (`shim.ts`) that holds no workpad and runs the project's: its
  `shell.env` hook puts the session in each command's environment
  (`OPENCODE_SESSION_ID`, what `session()` reads); one `workpad opencode
  channel` per opencode process is told the sessions to follow and says
  each answer on their pads; the shim brings them in as one message once
  the session is idle (`session.promptAsync`, with the agent and model the
  reader last used), and since that proves the message is in, the channel
  then marks them received: no `received` tool. At a turn's end
  (`session.idle`) with nothing to bring, `hook stop` says what is left, and
  the session goes on once with it (the shim's own messages start with a
  marker, so a message from the reader resets that). The wording is shared
  with Claude Code's (`src/agents.ts`).
- **The ping.** Whether what a channel pushes reaches the agent, the
  channel can't know: Claude Code starts the server also when the session
  didn't load it as a channel (no flag, `-p`, an organisation's policy, an
  account channels don't work with), drops what it sends without a word, and
  its handshake is the same either way (measured, and the docs say so). Its
  command line names the flag, but one present doesn't mean it loaded. So
  the agent closes the loop: `workpad agent ping` (the core's) sends each of the
  session's channels a ping with a code (`/api/wp/ping`, over the line each holds
  at `/api/wp/channel`: `ctx.channel`), the channel pushes it into the session
  as a pong, and the agent confirms with `workpad agent ping <code>`. Until
  then a channel listens on no pad, so the pads and `status` say nobody
  listens; once confirmed, it listens, and what
  it sends counts as received, for both plugins alike: the Claude Code
  channel marks on sending (a `received` tool the agent called for each
  answer is gone), the opencode one once the message is in. The confirmation
  is the channel process's, not the session's: a resume started without the
  flag starts a new, unconfirmed one; a channel confirmed before a server
  restart says so when it connects again. One command for every agent
  program, so the skill names it once; a plugin for another agent only
  pushes the pong and the answers.

### Loading and reloading

The config is loaded by Node itself, which runs its TypeScript
(`src/load.ts`); `src/loader.ts` makes of it the project's plugins (the
built-ins, then the config's), checks them, and makes the pads from their
blocks. Two resolve hooks help Node: `@bigmistqke/workpad/*` always means
the engine's own files (its source, or its build once installed; see
Layout), so a project needs no `node_modules`; and the config and the local
files it imports get a version in their URL, so a change loads them afresh.
Nothing compiles browser code: a plugin's or block's browser module is
served as the file it is, so packages ship JavaScript.

The browser listens on a WebSocket at `/api/wp/live`, the core
plugin's route (`src/live.ts`, `src/ws.ts`), each message `{ event, data }`: `change` (its pad changed), `events` (the log
grew by an event of its pad, or of a pad it lists), `status` (the log grew
by other pads' events only: its inbox of what waits elsewhere reloads, the
pad doesn't), `listeners`, `style` (a stylesheet changed: reloaded in place),
`reload` (browser code changed: the pad reloads) and, under a server of
several projects, `elsewhere` (what waits in another project changed: pushed, so no pad
polls every project). Not server-sent events: a browser keeps six HTTP/1.1
connections to an origin, every tab of the root's server is on the same one,
and a stream per tab left none for a seventh tab to load or a form to send.

Each message only says that something changed; what changed the pad reads
itself. So what a tab misses while it isn't connected (the server restarting,
or a background tab: its browser may hold its timers, its reconnecting among
them, until it is shown) it catches up on when it is back: its pad's
modification time, the log, who listens, what waits elsewhere, and two stamps
of what the browser runs and how it looks (`/api/wp/stamps`, also in the pad's
handoff: one over the browser code, one over the stylesheets, made from the
files). Different code reloads the pad; different stylesheets are refreshed
in place. Nothing about the tabs is kept on the server for this.
The config, `.workpad/` and the
folders of served files are watched; any other change in them loads the
config afresh and re-renders open pads.
A served pad's own folder is watched as well, once the pad is opened or
followed: a container's mount (OrbStack's) passes no events for a folder made
and written into at once, so the watch over `.workpad/` alone would leave
such a pad dead. A folder not there yet is watched through the nearest one
above it until it is made; then its pads are told they changed, for what was
written before its watch began.

Appending from the browser is optimistic: the event is in the pad's events
at once, marked `sending` (shown as on its way, not as done), with an id the
browser made. The server keeps that id and answers a repeat of it with what it
appended, so a send that heard nothing back is retried without appending it
twice; only when no try gets through does the event leave the pad again. It
knows the ids of the browser's latest events from the log when it starts, so a
retry that comes after a restart (the first try got in, its answer didn't get
out) is no second event either.

## Pads (`src/pages/`, `src/client/page/`)

How the core shows a pad. On the server, the markdown engine
(`src/pages/`: `markdown.ts`, `render.ts`, `blocks.ts`) behind the one
interface above; in the browser, the pad module (`src/client/page/`).

1. Turns markdown into HTML: remark (GFM + `remark-directive`), then rehype.
   Raw HTML shows as text (on a pad and in a message: the projects of a
   server share its origin, so a script on one pad could reach them all);
   `workpad check` names each raw tag and the block to write instead. A link
   or image goes only to http(s), mailto or the server's own addresses. HTML
   meant to run is a sketch (`:::iframe`). Pads are sent with a
   Content-Security-Policy: scripts only from the server and the frame's own
   inline ones by their hash (`pagePolicy`, `src/document.ts`).
   Frontmatter is not part of the pad: it is YAML, parsed (with `yaml`, as
   other markdown tools read it: nested fields, lists, booleans), for the
   pad handle; one that doesn't parse, or isn't fields, is read as none and
   said on the pad. Its top level is the core's and other tools' (`title`,
   `tags`, `layout`): a plugin's settings for a pad are under `plugins:`, by
   its name, handed to its browser module as `page.settings`. A plugin named
   like a field the core takes later, or like another tool's, can't collide,
   as its events (`name:type`) and routes (`/api/name/`) can't. Code blocks that no block handles render as
   plain `<pre><code>`, unless a block takes every fence (`fence: 'any'`,
   the built-in `code`).
2. Hands extension points to the plugins' blocks:
   - `:::name[label]{attrs}` … `:::` container directives, `::name[label]{attrs}`
     leaf directives, `:name[label]{attrs}` text directives
   - ```` ```name attrs ```` fences
3. Draws the frame: breadcrumbs, when the pad was updated, the theme
   toggle (light, dark or the system's) and the live indicator; the overview
   (the pads, then every markdown document in the project), folder listings
   with their README on top, and repository files as code. Its HTML is built
   with `html` tagged templates (`src/html.ts`), which escape every
   value unless it is marked as HTML (`raw()`, for markdown's output); the
   comment popover in the browser uses the same. Stylesheets are linked in
   this order: the pad's own (`base.css`), every plugin's `style`, the
   `style` of each block used on the pad, then the config's `style`.
4. Patches the pad in place when it changes, with idiomorph: focus, caret,
   typed values, open `<details>` (found by their heading and summary, so a
   block added above one keeps it open), the reader's place on the pad,
   and mounted islands whose props did not change all survive (islands
   carry a `data-wp-key` hashed from block + props), and so do the
   `data-wp-*` marks set in the browser (the core's form states). What the
   browser owns in the content is out of the patch. A mounted island is
   skipped whole while its key is the same, so what it holds is never
   moved; one whose key changed is disposed and mounted afresh. Each part
   the pad or a plugin drew into the content (marked `data-wp-drawn`
   where it is made: a finished question's box, a form's status line, the
   dock's bar) moves into a hidden holder in the pad before the patch
   (`park` in `main.ts`, with `moveBefore` where the browser has it), so
   the patch compares the server's render with the server's render. After
   it, each part goes back before the same element it was before, in the
   same parent; a part whose place is gone is let go, for its handler to
   draw again after `api.onRendered`. Nothing is drawn twice, and the
   reader never sees the pad without its parts. Idiomorph
   pairs elements by the ids inside them (the anchors of headings, forms,
   chats, tabs), and moves a block with `moveBefore` where the browser has
   it (Chromium, Firefox), so a moved block is never taken out of the pad:
   a chat keeps its iframes loaded, its scroll, its focus and its running
   animations. Before it patches, the pad's top-level blocks are lined up
   with the new render's (`lineUp` in `main.ts`): a block with no id in it
   pairs with one of the same content (its signature), by the longest run
   the two have in the same order, and a block with ids with the pad's
   block holding the first of them. So new content above a block is
   inserted before it rather than each block below being patched into the
   next, which replaced the field being typed in and lost a selection or a
   comment's highlight, and nothing is written that the update does not
   change. Should the patch take the
   focus anyway, it is given back, with the caret where it was. And the
   reader's place stays where it is on screen (`place.ts`): the field being
   typed in, else the innermost element at the top of the view. When
   anything on the pad changes or loads (an update, a chat message drawn
   above the reader, a bubble's markdown, an island that mounts) and it
   moved without the reader scrolling, the pad scrolls by as much. This is
   the browser's scroll anchoring done by the pad, turned off in the
   browser: WebKit has none, and Chromium's loses its anchor when a patch
   replaces elements. A place in a block an update replaced is found again
   in the new render by its path in the block. At the very top of the pad
   nothing is kept, so what comes in above shows.
   - **New content.** A top-level block whose content was not on the pad
     the last time the reader saw it gets a red bar on its left. It counts as
     seen after it has been at least half in view for 0.6s with the tab
     visible, then the bar fades. What was seen is in the log: the pad
     flags `seen` the version of each block with nothing unseen in it (see
     What waits for the reader), so reopening a pad later, in any browser,
     shows what changed: the blocks the pad's attention list names. A
     pad opened for the first time marks nothing, and neither does one
     where fewer than a quarter of the blocks are left from the last visit:
     it is effectively a new pad, and marking all of it says nothing.
     (It was kept per pad in localStorage, which only that browser knew,
     and nothing on the server could count.)
     In a block that changed in a live update and holds items, only what
     is new in it is marked. Items are a list's items and the children of
     an element the server marks `data-wp-items`: a grid's cards, the
     overview's columns. They nest: a card is an item, and so is each item
     of a list in it. Each block and item is judged by its own content,
     what it shows outside the items in it. The items whose own content was
     not on the pad before get the bar, the outermost of them (a new card,
     not also its items). A card (a framed box with a border on its left and
     rounded corners: a grid's card, a form or details as one, the
     overview's columns; or a window's row, `data-wp-row`, the overview's
     pads, which the window would clip a bar beside) has the bar on itself: its own left edge,
     3px inside its border, following its corners, taking no room, so it
     reads as part of the card and never lands on a card beside it. A card
     with a shadow of its own (a column that waits) keeps it under the bar.
     Any other item has its bar lined up with the blocks' bars, or beside
     an item to its left in the gap between, or, in a
     frame (a card, a column of the overview: a box with a background of
     its own), in that frame's left padding. Top-level blocks keep the bar
     beside them, framed or not. A card whose text changed is marked, one whose list item
     changed has that item marked, not itself. The block itself is marked
     only when its own content is new and nothing in it was there before
     (a new list), or when none of its items is new and something outside
     its items changed. A new block that shows nothing of its own and
     holds cards (a new grid) has each card marked on its own edge
     instead: a bar beside the whole grid looked like none of the card
     bars the reader knows. Items that only moved (sorted
     again, cards reordered, a card going to another column of the
     overview) or went are not news: they mark nothing, and neither does
     the card or column that held them. What the overview derives from its
     cards (a column's count of pads, its "Nothing here.") is quiet, so a
     card going from one column to another marks neither. A mark stays on
     its content: when an update reuses a marked element for other content,
     the mark does not go along; not yet seen, it goes with its content to
     the element that shows it now (a form put in above a marked one takes
     its element by the form's name, and the marked form moves into
     another), but not onto a copy of it the reader had seen. The bar fades in and out in its place; it
     never slides. Only what the reader sees counts: an item's own
     attributes (its place in a sort), what names an element (a form's name
     and its fields', ids, what a label is for), hidden fields and the value
     a button or a choice sends are not content. Forms are often named by
     their place, so a form put in, taken out or moved renamed the ones
     after it, and each was marked though nothing on it changed. A block's
     island that changes on its own and says so itself is quiet (the
     block's `quiet`: a form's chat, keyed by the form's name). Nor is a
     time: its text and title the pad writes as time passes, and its
     moment changes when nothing else does. A moment later than before is
     the one thing about it that is news: what shows it was written again
     (a pad's card on the overview, the pad updated); only older, it is
     not. Tabs keep their panels whole: a panel
     behind another tab can't be seen, so a mark on it would never be
     read; the tabs block is marked as a whole. Content inside a `[data-wp-quiet]` element (the `quiet` block writes
     one) does not count: it can appear, change or go without marking its
     block, and a block that is quiet as a whole is never marked. It is for
     what changes without being news to the reader.
   - **Navigator.** A `new` pill in the pad's bar goes from one unseen
     block to the next, top to bottom; the tab title gets a `(n)` badge.
5. Leaves comments to the comments plugin, which works on its `<main>`.
6. Forms are written as markdown with the `form` plugin's blocks; sending
   them and drafts are the core's. Chats are the `chat` plugin: a chat
   under each form, named after it, and `:::chat{name=…}` blocks anywhere.
   Messages are `chat:message` events (`{ chat, text }`, from the reader or
   the agent), never submits, so asking about a choice never makes it. An
   agent message can take the place of an earlier one (`replaces`), since
   the log only grows, and in a form's chat can name the submit whose typed
   text it answers (`replyTo`), shown as the reader's message before it.

   A chat is a window where its question is (`plugins/chat/client.tsx`): a
   title bar with its title only (its label, else its name in its form,
   `pick` and not `logger/pick`; the form's own chat, the form's name),
   how many of its messages are unread (one badge, `.wp-unread-badge`: an
   accent pill with the number, right-aligned left of the ↘, only while
   there are any; it replaced a "(3)" count, an "n new" and, in a finished
   question, the last message), and an icon (↘, no border or background,
   flush with the content's right edge) that docks it. In a form it is no
   window in a window but a band across the form's, edge to edge, the same
   bar ruled above and below it, a speech bubble (an inline SVG in the
   bar's colour) where its title would be: the form's bar already names
   the question, and the title said again added nothing; ☰ and the dock,
   which have no form around it, name it. Under the bar, every message and
   the box to reply in: the reader reads and answers a chat where it is,
   and the pad is the flow. It used to show only the last four, with
   "12 earlier · open in the dock" above them, which made the dock a
   necessity for any long talk.

   Docking is something the reader asks for, sometimes handy, never
   needed: ↘ lifts the chat's window to the bottom right, above the pad's
   bar (the dock plugin, `plugins/dock/`), where it stays while the pad
   scrolls, to keep talking while reading elsewhere (say, while the agent
   adds sketches further up). Its place in the pad is a slim bar, "in
   the dock"; a click on it, or ↘ again, brings it back, as does the
   docked window's ✕; its ↖ brings it back and goes there. One chat at a
   time: docking another puts the first back. The
   ↘ is the dock's, not the chat's. The chat used to draw it and send the
   dock an event, so the chat knew the dock and the dock the chat's
   markup. Now the chat's window only says it can be docked
   (`data-wp-dockable`, a capability it states, as HTML's `draggable`
   does), and the dock renders its ↘ once on the pad as a window button,
   `<template data-wp-window-button for="[data-wp-dockable]">`
   (`plugins/dock/buttons.ts`, in the dock's `overlay` slot), and its ↖ and ✕ as another, for the docked
   window (`for="[data-wp-dockable][data-wp-docked]"`, `--undock-to` and
   `--undock`). The pad copies each such template into the bar
   (`.wp-window-buttons`) of every window its `for` matches
   (`src/client/page/window-buttons.ts`), setting each `commandfor` in it
   to the window's id, so the button is an invoker command (`--dock`)
   sent to that window, which the dock takes. The rest of the pad reaches
   the dock the same way, never by importing it: ☰'s ↘ on a line with a
   chat and a finished question's ↘ on its bar for a chat are buttons with
   `command="--dock"` and `commandfor` the chat window's id; a finished
   question's chat opened in place sends its window `--undock` first, which
   puts it back only if it is docked. Whether a chat is docked they read off
   its window, `data-wp-docked`, which the dock sets. Nothing imports the
   dock: it is a plugin, and the core keeps only its names
   (`data-wp-dockable`, `data-wp-docked`, `--dock`, `--undock`,
   `--wp-dock-top`); as `data-wp-docked` changes, the pad shows the
   window's fold open and copies its buttons in. The core's part knows only
   "a template is copied into the bars it is for", never what the button
   does; another plugin offering a button on windows adds one more
   template. The copying is the browser's: a chat's window is an island
   the server never draws, so there is no bar to copy into on the server. It
   used to be a row of bubbles, a panel each, a (…) pill with a list of
   every chat, and docking on its own when a message was asked for: a
   second flow beside the pad, two speech bubbles in two corners. When
   the agent writes, nothing opens. Which window is docked is kept per
   pad in localStorage (`wp-dock:<path>`), by the window's anchor: its
   own id, else the nearest one around it (a chat's `chat:<name>`).

   Any window that says it can be docked docks, not only a chat: the dock
   knows nothing of what is in it. It names the window by its
   `aria-label`, else the title in its bar (a chat in a form, whose bar
   has only a speech bubble, puts its name there: the form's own chat its
   question), copies what the bar names it by into its slim bar, and counts
   what waits in it by scope (`api.attentionIn`).

   The docked chat is its own window, lifted into the browser's top layer:
   the dock marks it `data-wp-docked`, makes it `popover="manual"` and
   calls `showPopover()` on it; undocked, `hidePopover()` and the
   attribute goes (a closed popover is `display: none`). Where it sits and
   how large it is is CSS (`.wp-window[data-wp-docked]:popover-open`). It
   stays where it is in the DOM, so its messages, its box and draft, its
   unread marks, its focus and every link to a message in it are the
   window's own, and nothing else has to know it moved. It used to be drawn
   a second time in a panel of the dock's (`#wp-dock`): the chat's island
   handed the dock that drawing (`wp-chat-view`), the two boxes shared one
   draft, a jump to a message of the docked chat was redirected to the
   copy by `wp-reveal`, `jumpTo()` had a branch for the panel, and ☰ hid
   the panel while it was open. All of that went with the copy. The top
   layer orders what is in it by when it was opened, so ☰'s panel, a
   popover opened after the dock, is drawn above it; so is the lightbox,
   now a popover too. As a manual popover, Esc and a click outside leave
   it docked. A jump to something in an open popover shows only what
   hides it inside the popover, and moves only what scrolls in it
   (`src/client/scroll.ts`), the pad left still.

   The top layer ignores what an ancestor does to its place (a
   `transform`, which a wide block has, `overflow`), but not an ancestor
   that hides what it holds: under one with no box (`display: none`) or
   whose content is skipped (a closed `<details>`, a part hidden until
   found) a popover is not drawn. A chat can be in all of those: a folded
   details, a tab not showing, a finished question (whose form hides all
   but its card), the folded place for what is no longer on the pad. So
   the dock marks every ancestor of the docked window
   (`data-wp-dock-path`), and where one of those hides it, base.css draws
   that way with no box of its own (`display: contents`, a closed
   details' `::details-content` shown, `content-visibility: visible`) and
   hides everything beside it: the place looks as it did. A tab hidden by
   `visibility` (`same-height`) needs nothing: the window says `visibility:
   visible`. A window the reader folded shows whole while docked
   (`page/window.ts` keeps its fold for when it is back). In its place the
   dock leaves a slim bar of its own (`.wp-dock-place`), hidden with the
   rest where its place is hidden; a finished question has its own bar for
   the chat, which says "in the dock". The pad's patch leaves an island's
   children alone, so the window and the slim bar beside it stay; where
   the browser takes the island out and puts it back (no `moveBefore`),
   the dock shows the window again after the patch.

   A chat's messages keep to the newest message (`src/client/follow.ts`),
   on the pad and in the dock: while the reader is at the bottom, what
   comes in or grows keeps them there.

   On the pad a chat is as tall as its messages, and the pad scrolls
   them (a chat gets room of its own by docking). Its size is one
   attribute, `height`, with CSS's meanings, read as every block reads a
   `height` (`cssLength`, src/pages/window.ts): none, or `auto`, drops the
   box; a length is that box, its messages a glimpse in it (`--wp-chat-glimpse`
   is the task window's), scrolled with Alt and the wheel; `stretch` is the
   view under the pad's header and above its bar, its messages scrolling
   in it and its box in view. There were two words for these, `expand`
   and `fill`; they went without an alias, because a third word would have been a third way to say a height.

   None used to be a glimpse, a box of a fixed height, and only the pad's
   own chat at its end grew. The reader found the box cut off chats in the
   middle of a pad, and a box whose message input sticks to the view's
   bottom (tried before this) covered and was covered by the dock, the
   toasts and the bar. So every chat grows, its input stays at the end of
   its messages, and while that end is below the view its ↓ takes the pad
   there and puts the cursor in the box. A grown chat has nothing to
   scroll, so it has no Alt hint, and the wheel is the pad's.
   Nothing else changes for it: the list is no box that clips (`overflow:
   visible`), so `src/client/read.ts` reads its messages as the pad
   scrolls them into view, a jump to a message is a jump in the pad (one
   taller than the view puts the message at the top, under the chat's
   sticky bar, rather than centring the window), and keeping to the
   newest, a scroll of the list, moves nothing, so the pad isn't taken to
   the chat as it loads. Its ↓ means below in the pad: shown while the
   chat's end is under the view, it sticks to the view above the pad's bar
   and takes the pad down. Only the chat on the pad takes its height;
   docked, the panel scrolls it as any chat.

   A chat no longer on the pad (its form or block removed or renamed) keeps
   its talk in the log, and the chat plugin lists it after the pad's
   content (`::chats-gone`, which every pad ends with, puts its section in
   the folded "No longer on this pad", `data-wp-frame="gone"`), drawn as a
   chat, until one of its name is back. Unread is every unread message, wherever
   its chat is: the core doesn't ask which chats a pad shows, so what the
   agent wrote in such a chat counts in the pad's bar and the server's
   counts, and is read in that list. The list has a button that removes the
   chat (the plugin's route, as `workpad chat prune <pad> <name>` does). An
   agent that takes a question off for good prunes its chat; `workpad check`
   names each such chat as something wrong (exit 1), as the chat plugin's
   `check` reports it (the core asks each plugin's `check` and knows no
   chat), so an agent that
   rewrote a pad away from its forms notices and puts each back or prunes
   it.
7. Shows what waits for the reader: open questions and unread messages. An
   open form is a window (`plugins/form`): its bar holds the question's
   title and where it stands, "● open" and the rest, said there
   rather than floated at the right of the form's first line. The title is
   the form's label, else its first block when that is a title (a heading,
   a paragraph all in bold, or one that starts with a bold question, whose
   other words stay): that block moves into the bar, so it isn't said
   twice. A finished question, one an agent received
   or handled, or one settled in its chat, folds, since it is no longer the
   reader's to do: the pad puts what the window then shows in it. Both ways look the same,
   so a decision is found the same way: the bar (✓, the question's first
   sentence in the windows' serif title face, and only what the ✓ doesn't
   say, "received by …" or "in the chat", then ✎), the answer after a
   muted ↳, as a reply to it (what was chosen, with several answers the
   button and each answer a line; what was written; for a settled one the
   message that settled it), and a bar at its foot for each of the form's
   chats (its title, its unread badge, ↘). It holds none of the chats'
   messages: a click on a chat's bar opens that chat under it, every
   message and its box, the form still folded, to talk in there (the way
   to the chat's window marked `data-wp-path`, the rest hidden); a click on
   the chat's own bar folds it again, and its ↘ docks it. A new message
   from the agent is counted on the bar, as for any chat, opening nothing.
   Before this the
   answered form folded to one line with an "n messages ▸" chip that the
   agent's reply unfolded under it, and a settled one kept its options
   greyed with the whole chat open below, which hid what was decided.
   ✎, or a click on the window, opens the form again with its chats
   until a newer decision; its bar's ↩, or Esc in it, folds it back to the
   answer as it was, sending nothing, so looking or starting to change it
   commits to nothing. A form whose chat box (any of them) has the focus or
   unsent text doesn't fold from under it. Two pills in
   the pad's bar at the bottom right go from one open question to the
   next and from one unread message to the next (a message not shown, such as a reply in a
   closed thread, is found by the element holding it, `data-wp-holds`,
   which is sent `wp-reveal` to show it). They are drawn as the
   overview's rows show what waits (base.css `.wp-count-pill`): a solid
   pill with an icon and the number, a box with a tick for the open
   questions and a speech bubble for the unread, so one thing has one
   look everywhere. (Named, as in their title, "open questions", not
   "unanswered" as the form's own mark: alone in a pill, "unanswered"
   read as messages nobody had replied to.) The tab title gets a `(!n)`
   badge, and the header and the overview mark the other
   pads with something waiting. No line above the pad counts them as
   well: it said what the toasts say.

   Everything the reader uses often is at the bottom right, in one place:
   the pad's bar (`page/bar.ts`), one floating pill. What waits is one
   pill per kind in it, side by side, each only while there is any (open
   questions, unread, not received, new: `page/cycle.ts`): a click goes to
   the next, a shift-click to the one before, round at either end. Its
   number is how many; once the reader went to one, and while they stay
   there, it says where they are among them ("2/5"), and its title and its
   name for a screen reader say both. Separate up and down pills, and
   counts without a place, left the reader guessing which one they were
   at. After a rule, ☰ (`page/outline.ts`) opens the pad's table of
   contents above the bar, numbered as the pad is: a line per `##` and
   `###`, its number (2, 2.1) in a column of its own and its text in the
   pad's serif; under a heading, muted and in the sans, a line per
   question, per chat that is not a question's own and per comment,
   starting where the heading's text starts (the numbers pay for the
   indent, so a title loses nothing to it), its icon before it: a
   question's box, a chat's bubble, a comment's bubble with two lines;
   in the accent while it waits for the reader, and no counts. A question's own chat is a bubble at its line's
   end. ↘ on hover in a column of its own, and the pad's own chat last
   after a gap. The section being read is lit at the panel's left edge,
   following the scroll. At its foot, one row, **All · Forms · Chats ·
   Needs You · Dangling**: every heading and what is on the pad; the
   questions; the chats and comments (two icon toggles above the lines
   hide either kind); only what waits (the default, a dot on it while
   something does); what is no longer on the pad (there only while
   something is, and only there: not under Needs You, though the bar's
   pills count its unread). The headings above what a filter keeps go with it. The
   choice and the toggles are kept in localStorage. A heading's line goes to the heading; a
   question's to the question (as a pill does), a chat's to the chat open
   in place (a finished question's chat opened under it) with its unread
   messages marked. It was the pad's structure first: sections in small
   capitals that weren't links, two type systems and indents that didn't
   line up. The panel is the browser's own popover (auto), so Esc
   and a click outside close it with no script of ours; opened after the
   docked chat, which is a popover too, it is drawn above it by the
   browser, with no rule or call between them. These pills used to be toasts in the
   top-right corner, and the bottom right the dock's: two places, two
   speech bubbles.

   Toasts are the core's (`api.toast`): labels in the corner, at the top
   right under the header, that say what is going on and take the reader
   there. One goes after a few seconds, for a one-off ("no agent is
   listening"); one with `ms: 0` stays and changes, hides and shows again.
   The pad and the plugins use the same one, so they look and stack alike.

Containers are parsed as written: a `:::` closes the first open container
whose fence is no longer than its own, so a container around another needs
more colons (`::::grid` around `:::item`).

## Blocks

A plugin's `blocks` are its syntax: each handles the directive and fence
with its name (`:::name`, `::name`, `:name`, ```` ```name ````).

```ts
// .workpad/config.ts
import { defineConfig } from '@bigmistqke/workpad'
import chart from 'workpad-chart'   // a plugin package of someone else's
import timeline from './plugins/timeline/index.ts'

export default defineConfig({
  name: 'radio-garden',
  plugins: [chart({ palette: 'cool' }), timeline()],
})
```

```ts
export default () => definePlugin({
  name: 'chart',
  blocks: {
    chart: {
      props: ctx => ({ … }),     // server: JSON props for the client (optional)
      html: ctx => '…',          // server: the block's HTML; with a client, shown until it mounts (optional)
      client: 'client.js',       // browser, in the plugin's public/: default export mount(el, props, api) (optional)
      style: 'style.css',        // in public/ too, linked on pads that use it (optional)
    },
  },
  docs: () => '…',               // syntax and examples, for `workpad docs` (optional)
})
```

- The contract is in `src/define.ts` and exported from
  `@bigmistqke/workpad`: `Block`, `defineBlock`, `Mount`, the server
  context types (`ServerContext`, `DirectiveContext`, `FenceContext`,
  `Section`), the default props (`DirectiveProps`, `FenceProps`),
  `ClientApi` and `Theme`, with `html`, `raw` and `escape`.
  `definePlugin` and `defineBlock` only return their argument; a published
  package needs no runtime import from workpad.
- Files are referenced by URL relative to the module, so they resolve
  wherever the package is installed.
- The server context has `attrs`, `label`, `children` (mdast),
  `items()`, `toHtml(nodes)`, `markdown(src)`, `inline(src)`, `page`,
  `file`, `dir` and more.
- `items()` is what a block of several parts makes them of (the grid's
  cards, tabs, a timeline's steps), one rule for all: each is a container
  directly in the block, `:::item[Title]`, its label the title (a badge
  ending it at its right), without a label untitled. A `:::form` or a
  `:::details` directly in the block is an item as it is, its label the
  title: in a grid the form is the card, not a frame in a frame. The block
  takes one colon more than its items (`::::grid`). Each item says where it
  begins and ends, so headings in it are just content, at any level; it is
  what agents know from MyST (`tab-item`, `grid-item-card`) and MDX
  (`<TabItem>`). Before, a heading at the block's shallowest level or a
  `---` started an item; that went entirely (no second way, nothing read
  the old way): what is outside an item shows as an untitled item of its
  own, and the pad says what is wrong. Each item has a `key` (its title's
  slug without the inline blocks in it, a badge or a `:when`, so a status
  change keeps it; else its place), so a block remembers an item across updates: tabs keep showing
  the one you were on when one is added before it.
- Without `props`, a directive client gets
  `{ name, attrs, label, html, items: [{ title, text, html, block, key }] }`;
  a fence client gets `{ name, attrs, text }`.
- A block with only `html` is static: no JavaScript on the pad.
- A block gets the code fences of its name (```` ```mermaid ````) only when
  it says so, `fence: true`. Without that, a fence of its name is code like
  any other: ```` ```text ```` is code, not the form's text field of the
  same name. (An earlier version handed every fence to the block of its
  name, and code in a `text` fence came out as an empty input.)
- `fence: 'any'` makes a block the one for code in general: it also gets
  every fence no block claims by name, and the code view of repository
  files, with the fence's language in `ctx.lang`. Highlighting is a block
  for the same reason a diagram is: themes and colours are a choice. When
  several set it, the last plugin's wins. Without one, code renders plain,
  which is still a valid pad.
- Layout classes a block can put on its outermost element: `.wp-figure`
  runs up to `--figure` (920px) wide, like a standalone image or a diagram;
  `.wp-wide` runs up to `--wide` (1040px), like a grid of cards. Both centre
  on the text column and stay within the screen.
- A client's island is wrapped in `<div class="wp-island" data-block="name">`.
  The engine never adds `wp-<name>` classes, so a block owns its class names.
- `api` (a `ClientApi`) is the core's `Api` (the pad id, its events with a
  subscription, `last(type)`, `append(type, data)`) plus the pad's theme,
  with a subscription too. `@bigmistqke/workpad/solid` wraps it:
  `export default solid(Component)` and `useWorkpad()` for signals.
- A client is one module the browser loads as it is, so a package bundles
  what its client needs, UI framework included. The built-in Solid client
  (chat) carries its own copy of Solid; the cost is some
  bytes over a local connection, and in return a client needs nothing from
  the pad.
- A plugin's `docs` say how to write its blocks; there is no readme per
  block. The built-ins keep theirs in a `README.md` beside the plugin.

Block files are watched like any served file: a changed client reloads
the open pads (drafts keep what was typed), a changed style reloads in
place, anything else (server functions, docs) loads the config afresh
and re-renders.

## Boxes and their room

Sizes compose as flex does (decided on the `flex-layout` pad, from the
mini's pads). A block without a `height` is as tall as its content: a
frame as tall as what it shows, a picture at most the view's height
(`max-height: 100vh`). A `height` on a box, a window or tabs, makes it a
box that shares its room: its body (`data-wp-shares`, window.ts) is a flex
column, text keeps its size, and what takes the room shares what is left
in equal parts (`flex: 1`): a picture or a video (shrunk at its
proportions, `max-width` transferring to its height, and never grown past
its size, `max-height: max-content`; not `object-fit`, which would leave
its box, not the picture, rounded), and a block that says it does,
`data-wp-fills` (a frame, a diagram, a chat's block). A maximized window's
body is such a box too. Room passes down: a window or tabs in a box that
holds something that takes room takes its part and is a box for what is in
it (base.css spells the chain out three levels deep, as CSS can't recurse).
Inside a box the box decides: a block's own `height` gives way, and
a frame's in tabs without a height
is as tall as what it shows. A block that takes the room is, there, a flex
column and a size container named `wp-fill`, so its plugin styles its
inside with `@container wp-fill (…)` without knowing the box: the name is
the shared contract, as `data-wp-fills` is.

## Spacing and type

A pad is read, so how far apart things are says how they belong
together. These rules decide the space and the sizes on a pad; a new
block or plugin stylesheet follows them by using the variables in
`base.css`, not numbers of its own.

1. **The closer two things belong together, the less space between
   them.** Equal things sit closer than different things: paragraph to
   paragraph (`--gap-paragraph`, 14px) is less than a paragraph to a
   list, code or a table (`--gap-prose`, 22.5px), which is less than
   around a set-off block such as an alert or a form (`--gap-block`,
   31.5px).
2. **A heading belongs to what follows it.** The space before a heading
   is more than the space from it to its first item, which is at least
   the space between headings in a row, which is at least the space
   between the items under them. In the article: 72 before a section
   (`--gap-section`), 54 before a subsection (`--gap-subsection`), 36
   under a heading (`--gap-heading`), 18 between headings in a row
   (`--gap-heading-next`). What follows a heading adds no margin of its
   own, so headings in a row never add up.
3. **The space around a group is never smaller than any space inside
   it.** A timeline inside a step has the space between steps around it,
   since inside it headings have more space above them than a block
   would get.
4. **The same rules at every level.** Inside a container (a form, a list
   item, a card, a details, an alert, a timeline step) the same steps
   apply at half the rhythm: the steps are declared for the article and
   again for each container's children, where `--rhythm` is halved. A
   container repeats the order; it doesn't flatten it to one gap. Only
   `--gap-attach` (8px, a label to its explanation, a title to its card)
   is the same everywhere.
5. **Space comes from one place.** Decoration takes no space and nothing
   is counted twice: a form's state is a word at the right of its bar,
   centred in it as the bar's icons, however many lines the title takes,
   and the form keeps its rules and spacing whatever its state. A one-line
   field and the buttons in a row with it are one height
   (`--wp-control-height`), a chat's box beside Ask and Settle too.
6. **One size for text, multiples of it for the rest.** The article, its
   buttons, inputs and tables are one `--text-size`; headings are
   multiples of it, never smaller. Only small labels (`--ui-tiny`) are
   below it, and code, at `--code-size`, since monospace reads larger
   than the text's face at the same size.

All steps are multiples of `--rhythm` (1.2 × `--text-size`, not `em`, so
a step is the same on a heading as on a paragraph), so a project that
sets `--text-size` or `--rhythm` scales them together. Spacing inside
interface pieces (a chat's bubbles, the terminal's bar, a thread's
replies) uses the `--space-*` scale instead: those are controls, not
the article.

## Layout

```
src/              the core; the package's own entry (`@bigmistqke/workpad`: the contract and its types)
src/pages/        the markdown engine behind one interface: markdown.ts, render.ts, blocks.ts
src/client/       the core in the browser: the runtime, named forms
src/client/page/  the pad in the browser: morphing, islands, new-content marks, theme, waiting and folding
src/loader.ts     the config loader: the plugins, checked, and the pads made from their blocks
src/entries.ts    the machine config and its root's projects; src/hub.ts the root's server
plugins/<name>/   the built-in plugins (./plugins), and the opt-in ones: terminal, claude, opencode
bin/              the `workpad` command
solid/            ./solid: write block clients as Solid 2 components
build.ts          builds dist/: what the package ships as JavaScript (`npm run dev` watches)
skills/workpad the agent skill: what every pad needs; the rest it names as `workpad docs <topic>`
docs/          the core's docs topics (`workpad docs listen`): what the skill leaves out
.workpad/      this repository as a workpad project (dogfooding)
```

It is one package, `@bigmistqke/workpad`, with a subpath export per
part: `.`, `./log`, `./plugins`, `./code`, `./comments`, `./terminal`,
`./claude`, `./opencode` and `./solid`. The server resolves the package's own
exports itself, so a config in a repository without npm can import
`@bigmistqke/workpad/terminal`.

Everything is TypeScript, written so that Node can run it by stripping
its types (`erasableSyntaxOnly`: no enums, no namespaces), and `npm run
check` type-checks all of it; `npm test` runs the unit tests
(`node:test`, next to the code as `*.test.ts`), and `npm run test:browser`
runs forms, comments and the terminal in a browser (Playwright, in
`test/browser/`), each in a throwaway project with its own server. Node runs TypeScript, but not inside
`node_modules`, where an installed package lives; so everything the package
runs ships built in `dist/`, the engine and its plugins included, and its
`exports` and its `bin` point there. To work on workpad without
building, run `bin/workpad.ts` instead (link `workpad` to it): Node
runs it from source, and everything on the server follows, so a change
needs no build. Each export has a `source` condition (listed first,
pointing at the TypeScript) that the config loader picks when the engine
itself runs from source, as does `tsc` (`customConditions`); a build run
uses the build throughout, so the two never mix.
This is the usual way to run a TypeScript package from source during
development; the condition stays in the published `package.json`, where
nothing asks for it. Only browser code is always built (`npm run dev`), so
the pad module and the built-in plugins find their browser files in `dist/`
(a plugin's in `dist/plugins/<name>/public/`, `builtinPublic`), from source
and from the build alike.
Paths into the package are found from its root (`src/package.ts`), since a
module in `dist/` sits at another depth than its source.

## Code

- **No flaky tests.** A test that fails now and then is fixed (its cause
  found, in the test or in the code it tests) or cut, with a line saying
  what it covered and why it went. A retry that turns it green, or a flake
  that is known and lived with, is neither. `scratch/flaky.ndjson`, which
  the browser pool keeps, lists the files that needed a retry.
- **Experiments load one weak model, semi-realistically.** An experiment with agents (in
  `scripts/experiments/`) is a single run, with a weak model (Haiku), under
  a heavy but semi-realistic load: what one or two busy people could send,
  at a person's pace, with every kind of trouble in it. It's not a grid of
  models, load levels and repeats: a design that holds up there holds up with stronger
  models, and where it breaks, the run's transcript shows why. A run checks
  a settled design; while the design still moves, read one run and change
  the design rather than running more.
- **Sizes come from `base.css`.** Spacing, sizes and ratios in any
  stylesheet are its custom properties (`--space-*`, `--ui-small`,
  `--code-scale`, …). A factor that's needed and missing gets a name there,
  not a literal (`0.87`, `5.5rem`), and two places that do the same thing
  share one variable.
- **Load only what's needed.** A process loads the code of what it does,
  not of everything workpad can do: a command its own module and what that
  uses, the server and the markdown stack only for a command that serves
  or renders, a plugin's server or client half only where it runs. The CLI
  starts on every Claude Code hook and every agent's command, and tests
  start it by the hundreds, so what it loads on the way is paid each
  time. Where a light path would pull in a heavy module through a shared
  one, split the root's server rather than load the heavy one. A test guards
  the light paths (which modules `workpad --version` and a hook load).
- **Static imports.** `import`, and `import type` for types, at the top;
  never an inline `import('node:http').IncomingMessage`. A dynamic
  `import()` only where it serves "load only what's needed" or has to
  fail readably, with a comment saying which. Measure before claiming a
  cost.
- **Elements stay; their content changes.** Browser code that updates what
  it drew changes the text and attributes of the elements it has, and makes
  new ones only for what is new. Rebuilt on every update, an element held by
  a screen reader's place, the focus, the pad's place (`place.ts`) or a test
  is a stale one, no longer in the pad.
- **Short comments, short changelog.** A comment is one line where one line
  says it: what the code can't, such as why, a limit or a name's meaning,
  not what it does. A longer one earns its length with what a reader would
  otherwise get wrong, and says each thing once: a state or a rule is
  defined in one place and pointed to from the others. A `CHANGELOG.md`
  entry is one line per change, for the people who use workpad.
- **A browser test reads the pad with `becomes`.** After anything happened
  (an action, a command, a message), the pad may still be changing: a
  render comes a round trip later, a frame loads again, an element is
  swapped. So a test checks what the pad shows with `becomes(read,
  expected)` (`test/browser/project.ts`), which reads again until it
  matches and fails with the last value read; a one-shot `assert` is for
  values the test holds itself. What a listener of the test collects from
  the pad (its responses, its console) is the pad's: it fills in as the
  pad goes, so it is read with `becomes` too. `until` waits for a state to go on from,
  `still` for something that must not happen.

## Files

- `<repo>/.workpad/`: a project (see Projects).
- The machine folder (`$WORKPAD_HOME`, else `$XDG_CONFIG_HOME/workpad`,
  else `~/.config/workpad`): `config.json`, the root, the remotes and the root's
  server's port, which the server only reads (see Entries).
- The root's server's state folder (`$WORKPAD_STATE`, else
  `$XDG_STATE_HOME/workpad`, else `~/.local/state/workpad`):
  `server.json`, `server.log`, `server.lock` and `overview/`, the overview's
  project; with `$WORKPAD_STATE` or `$WORKPAD_HOME` set, also `ports/`.
- The claims of ports (see Projects): `workpad-<uid>/ports/` in the user's
  temp folder, a file per port naming its owner. There are no other files.
- `$WORKPAD_PORT` (default 4777): the port a project's server tries first,
  and the root's server when its config names none.
- `$WORKPAD_HOST` (else the machine config's `host`, else 127.0.0.1): the
  address the servers listen on; a server in a container takes 0.0.0.0.
- `$WORKPAD_URL` (else, for the root's server, the machine config's `url`):
  where a server is reached when not at `http://localhost:<port>`, recorded
  in its `server.json` (as `url`, beside `port`) for the command line.
  With the machine config's `origins`, it names what a server answers
  besides `localhost`, `127.0.0.1`, `[::1]` and the address it was reached
  at (`ownHost`, `src/auth.ts`): a request or WebSocket with another Host
  gets a 421, so a name pointed at this machine (DNS rebinding) never
  becomes a server's origin.
- `$WORKPAD_STOP_WITH=<pid>`: a server started with it leaves when that
  process ends. The tests set it to their own process
  (`test/servers.ts`), so a run killed before its cleanup leaves no server
  behind. A server also leaves when its folder is gone (a project's, or the
  root's server's state folder).
