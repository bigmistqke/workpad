# Many projects, one server

See also: [Configuration](configuration.md), for a project's config.

With many checkouts at once (git worktrees, job folders), one server per
project means one port per project, and no place that shows them all. A
machine config gathers them under one server instead:

```json
// ~/.config/workpad/config.json  ($XDG_CONFIG_HOME/workpad, or $WORKPAD_HOME)
{
  "port": 4777,
  "root": {
    "include": ["~/rg/develop", "~/rg/develop/.claude/worktrees/*", "~/rg/worksite/jobs/*"],
    "exclude": ["~/rg/worksite/archive/**"]
  }
}
```

Every folder an include matches, that no exclude matches and that has a
`.workpad/` folder, is a project of the root, the folders this server serves
itself. It is served at `/<folder>/`, the folder's own name: `/develop/`,
`/cmux/`, `/2026-11-19-solid-port/`. A second folder with the same name gets
`-2`, then `-3`; so does one named like a remote or like `api`, `_` or `-`,
which are the server's own. The server looks for projects again every few seconds, so a new
worktree with a `.workpad/` shows up, and a removed one goes, without a
restart.

The root's `files` is the default `files` of each of its projects, with a
config and without: `"files": false` serves none of their own files and
watches only their `.workpad/`, and `"files": { "include": [...], "exclude":
[...] }` says which, as in a project's config (below). A project's config
that sets `files` still has its way. Left out, a project serves its files, as
without the machine config.

Besides its root, the machine config's `remotes` name other servers the
overview lists, that this one points at and doesn't serve. Each has a `type`.
An `ssh` remote is another machine's server, reached over ssh:

```json
"root": {
  "include": ["~/rg/develop"]
},
"remotes": {
  "mini": { "type": "ssh", "host": "mini", "localPort": 4779 }
}
```

`host` is the machine as `ssh` takes it (a name of `~/.ssh/config`, or
`user@host`), and the remote is its root's server; add `"path": "~/rg/develop"`
and it is that one project's own server there. `localPort` is where this machine
serves it. The root's server keeps an ssh tunnel open from
`localhost:<localPort>` (this machine only) to that server, found by reading its
`~/.local/state/workpad/server.json` (or the project's `.workpad/server.json`)
over ssh, and starts it again when it drops or the machine wakes. That server's
projects are on the overview under the remote's name, and their
links open its pads at `http://localhost:4779/…`, straight from its own
server. Their cards say their project as `mini: develop`, the `mini:` in
the remote's colour; in the search, a path on that machine
has the remote and a colon first, as ssh and `-C` write a host's
(`in:mini:rg/jobs`, `in:mini:` for all of it), so a local folder called
`mini` is never taken for it. The bar above the overview says how it stands (connecting, up, can't
reach, with ssh's error on hover); while it can't be reached, its pads stay
as they last were, dimmed. A remote that runs a workpad older than 0.31.0
(which renamed page to pad in the API) is shown the same way, with why, and
nothing of it reaches an agent's channel until it is updated. ssh runs without prompts (BatchMode), so the
machine needs a key ssh can use on its own, and a sandbox around the server
must let it read `~/.ssh`.

What needs that server's token (its terminal drawer, starting agents) needs a
sign-in in this browser, once per project, as on that machine: its command
line prints the link (`workpad -C mini:~/rg/develop terminal <pad>`); open it
with its address swapped for the tunnel's, `https://workpad.local/develop/_/auth?…`
as `http://localhost:4779/develop/_/auth?…`.

A project outside the root is served by the same server, serving that one
project: `workpad serve` and `workpad show` start it on a port of its own, the
project at `/` with no folder in its address. Every route the root's server
has answers there too (`/api/wp/index`, `stream`, `listen`, the lists, the
remotes' relay, `/api/wp/shutdown` with the project's token), so what reads
one reads the other; its health says `"hub": true`, with the project's `dir`
and `"base": ""`. The project at `/` has `/` to itself: there is no overview
of every project. Its remotes are those its config names
([Configuration](configuration.md#remotes-another-machines-pads)); the root's
server relays the machine config's and those of each project it serves.

A `local` remote is the same for servers on this machine, without the tunnel:

```json
"remotes": {
  "dev": { "type": "local", "path": "~/rg/develop/.claude/worktrees/*" }
}
```

`path` is a glob of folders (`~`, `*` and `**` as the includes have them).
Each folder it matches that has a `.workpad/server.json` whose server answers
is listed on the overview as `dev: <folder>`, whether it is a project's own
server (`workpad serve`, `workpad show`) or the root's, and its links open its pads at
its own port, so they are that server's own, running that folder's code. A
match whose server isn't running is left out, and appears when its server
starts. There is no sign-in to ask for: what runs code asks for the token on
that server, as always.

- **`/` is the overview of every project,** as a project's own overview is
  the overview of its pads, and it looks and updates the same: a column per state
  (*Waiting for you*, *Active*, *Quiet*), each pad a row saying its project
  and what waits on it, or, picked in the bar's *Group by* (State, Project,
  Label), a column per project, its
  documents folded under its pads. Projects without pads are folded at the
  end, under the server's version and the folders it is boxed to.
- **Chats are a column of the overview,** next to *Waiting for you*, in either
  view: every chat with messages, the newest first, each with its pad, when
  its last message came and how many you haven't read, its question for a
  form's chat, and the first line of that message. A click opens the chat in
  place. All of them, the column scrolling; a folder's
  overview lists its own above its pads.
- **A project's documents are a column too,** after *Quiet* in a project's
  own overview: its markdown files, each with its folder and when it was
  edited, sorted from the column's bar (by folder, last updated, by title;
  your choice is in the address, `?sort=`). By project, they are folded under the project's
  pads.
- **One project, no view by project.** The overview of a single project has
  no *Project* view: its columns are the state view.
- **Labels: a filter, and a column per label.** A pad's `labels` in its
  frontmatter (see [Configuration](configuration.md)) show as chips on its
  card, each coloured by its name. With any label in use, *Group by* has
  *Label*: a column per label, the one with most pads first, a pad with two
  labels in both, the pads without one in a column of their own at the end.
  *Labels ▾* beside the search is the same menu as *Servers ▾* (below): a
  row per label in use, its chip, how many pads have it, *only* to see
  that label alone, and last a row *No label* for the pads without one
  (plain text, no chip); *All* and *None* at the top include it. Pick any
  set and every view shows the pads with any of the labels picked, and
  the pads without a label when *No label* is picked; with everything
  picked (as at first) every pad shows. So with a single label in use,
  picking only it hides the unlabelled pads, and *No label* alone shows
  only those. A click on a label on a card picks that label alone. The
  button says what's picked (`Labels: all`, `Labels: design, bug`,
  `Labels: job, no label`). Both are in the address (`?columns=label`,
  `?labels=design,bug`; `(none)` is *No label*, so `?labels=job,(none)`;
  workpad leaves the word `(none)` out of a pad's labels), and the picks
  are remembered in the browser as the servers are. The *Label* view
  names its column of pads without one *No label* too.
  Labels and servers filter together. A label is a word with no meaning to
  workpad: a `done` column is yours, and changes nothing that waits.
- **Servers: pick whose pads you see.** Once a remote is listed,
  *Servers ▾* sits beside *Labels ▾*: a row for the root (this server and
  the folders it serves itself) and one for each remote, its name as a chip
  in its colour, how many pads it lists, *only* to see that server alone,
  and a remote's state as a dot at the row's end (an ssh remote's tunnel; a
  local remote's whether any of its servers runs); *All* and *None* at the
  top. The button says what's picked (`Servers: all`, `Servers: root,
  mini`), and every view, the chats too, shows only those servers' pads.
  The choice is in the address (`?servers=root,mini`) and remembered in the
  browser for your next visit; an address that names servers wins over what
  was remembered.
- **A path narrows the overview.** `in:<path>` typed in the search (and
  Enter), or `?in=` in the address, shows only the projects at that path
  or under it, by whole folders: `in:workpad` for this machine's,
  `in:mini:rg/jobs` for an ssh remote's.
- **Every pad's menu of what waits elsewhere** (the inbox in its header)
  lists the other projects of the root too, under each project's name.
- **Commands work as before,** in the project's folder: `show`, `url`,
  `listen`, `append`, `events`, `status` act on their own project and find the
  root's server. Events stay in each project's own `.workpad/events.ndjson`.
  A project outside every include runs its own server, as without the config.
- **A listen without a pad covers the whole root.** `workpad listen`
  without `--pad` in a project of the root listens on every pad of each of
  the root's projects, from each project's own log, and says where each
  answer is from (`project`, its folder, and the pad's `url`). So an agent
  overseeing the others runs `workpad listen` once (it runs on) and hears
  everything, also what the others hear.
- **Commands never start the root's server.** `show` without it says so; a
  `listen` waits for it to appear, and the answers in the log reach it either
  way; `status` and `docs` answer without it. A project outside every include
  still starts its own, with `show`.
- **You start it, outside the agents' sandboxes:** `workpad serve` outside
  any project, in a terminal or as a login service. It runs every project's
  config and plugins (the terminal runs programs), so it can do whatever any
  of them can; started from inside one agent's sandbox, it would be boxed in
  there and miss the other folders. Box it on its own instead, with a
  wrapper of your own, as you may do for your agent: `workpad paths
  --write` and `--read` print what it needs (`:` between folders), so the
  box follows the config:
  ```sh
  safehouse --workdir= --add-dirs="$(workpad paths --write)" \
    --add-dirs-ro="$(workpad paths --read)" \
    -- WORKPAD_SANDBOX="$(workpad paths --write)" workpad serve
  ```
  `$WORKPAD_SANDBOX`, when set, is what the overview says it is boxed to.
  The server writes only its state folder (`~/.local/state/workpad`:
  `server.json`, its log, the overview's project) and reads the config, so
  nothing running inside it can change how it is served or boxed next time.
  See [DESIGN.md](../DESIGN.md#entries-one-server-for-many-projects).
- **Versions.** The server records its version (in `server.json` in its state
  folder, and in the overview). `serve` from a newer workpad takes an older
  server over: it asks it to exit and starts in its place. A command from a
  newer workpad uses an older server and says to restart it; an older one
  never replaces a newer one.
- **In a container.** A server of the root in a container (Docker, OrbStack),
  with every folder mounted at its own path, is reached from outside it.
  These fields of the config say how; each one left out keeps the default:
  - `"host": "0.0.0.0"` (or `$WORKPAD_HOST`): the address the servers
    listen on, the root's server and a project's own. By default `127.0.0.1`:
    this machine alone.
  - `"origins": ["https://workpad.local"]`: the other addresses the
    servers are reached at, the root's server and a project's own. A server
    answers that name, and a pad there may follow its changes and use the
    project's token (the terminal). By default only the names below.
    Reached over https (an `https://` origin, or a proxy that says so),
    the token's cookie is `Secure`: the browser never sends it over plain
    http.
  - `"url": "https://workpad.local"` (or `$WORKPAD_URL`): where the
    root's server is reached, when not at `http://localhost:<port>`: a
    scheme, a host and a port, no path. The server records it in its
    `server.json`, and the commands reach it there and print it (`show`,
    `url --full`). `$WORKPAD_URL` does the same for a project's own server
    started with it. By default `http://localhost:<port>`.
  - `"files": false` on a root (see above) keeps its projects from
    watching more than their `.workpad/`; `"files": { "exclude": ["**/dist"]
    }` leaves out what nothing needs to show. A pad's own folder is watched
    besides, once it is opened, so a pad in a folder made and written into
    at once (which a container's mount may say nothing of) still goes live.
- **Only the names it is known by.** A server, the root's server and a
  project's own, answers only at `localhost`, `127.0.0.1`, `[::1]`, the
  address it was reached at (its IP, when it listens on the network), and
  the names in the machine config's `origins` and `url` (or
  `$WORKPAD_URL`). Any other name gets a 421, so a site whose name was
  pointed at your machine can't load its pads. If you reach a server by
  another name (`mac.local`, a proxy's), add it to `origins`:
  `"origins": ["http://mac.local:4777"]`. A pad's live channel and the
  token work only from the server's own pads: a pad of another workpad
  server on this machine (another port) can't use them, and a write without
  the token from another site's pad is refused.
- **A project per checkout.** A folder is a project once it has a
  `.workpad/`: have whatever makes worktrees and job folders run
  `workpad init` in each, and every one appears on the index by itself, its
  pads and answers its own.
