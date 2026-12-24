# Changelog

What changed for you in each release: as the person reading pages, and as the agent writing them.

## 0.32.0

### For readers

- **A window's header has no background of its own, and the lines inside a window are quieter:** the header sits on the window's background; the rules under it, above the input row and between a form and its chat blend into the background, the outer border as it was. A window's foot (the chat row under an answered question) has none either, and an empty chat has no body under its bar.
- **A chat's messages scroll right up to its bar:** no empty strip stays fixed above them.
- **Your chat bubble and the open-question pill share one colour:** they were two slightly different blues.
- **Every chat's input is one line with its icons on the right:** no box, no Send button, a rule above
  it; ✓ settles a form's question, the arrow sends, and a comment thread's × closes it, in the same row.
- **What an agent writes reaches an open pad even when macOS drops the file event:** the server looks
  at the log again after each watch it adds, as it did for pads and files.
- **A question no longer opens again after its agent's listen ended:** an older list of who listens,
  coming back late, could show it open until the next change.
- **The overview's Labels and Servers menus lose a stray `>`** between each chip and its count.
- **One event without a pad no longer blanks a whole project:** a line an old workpad wrote
  (with `page` instead of `pad`) is left out of the log as a corrupt line is; it made every
  read of the project's events fail, so every question showed open.
- **A new comment's thread shows your comment in its first bubble at once:** it could stay an empty
  pill until a reload.
- **A window header that sticks while you scroll has the pad's background, without blur,** and it
  is never see-through.
- **A window, a folded window or a form's chat scrolled up to its stuck header closes into one
  rounded box:** no square corners or missing border at the bottom.
- **Pressable headers and feet share one quiet hover shade:** a folded window's bar, an answered
  question's bar, a chat's foot.
- **The Labels menu's row for cards without one reads _no label_.**
- **The overview's filter button shows a count past two picks** (`3 labels`), the names in its
  tooltip, instead of growing without bounds.
- **When nothing matches the filter the overview keeps its columns,** each marked empty, instead of
  one line of text.
- **A chat's placeholder is greyer,** apart from what you type.
- **↑ goes into a chat's history only from the input's first row as it shows:** a long first line
  that wraps no longer jumps there from its second row.

### Agents

- **`"port": 0` in the machine config, or `WORKPAD_PORT=0`, takes any free port** at each start,
  recorded in `server.json` where the commands find it: no port is chosen and let go before the
  server binds it.

### Working on workpad

- **A test that passes only on a retry is a loud warning at the end of the run,** naming it and
  its first failure; the run stays green. `scratch/flaky.ndjson` marks each entry's `kind`:
  `flaky` (passed on a retry), `failed` (never passed) or `lane`.
- **The browser pool spreads the files over its lanes on a first run,** before
  `scratch/test-times.json` exists; it put them all on one.

## 0.31.1

### For readers

- **Pads open fast again on a server with a remote that keeps dropping:** each retry of the remote's
  tunnel was taken for a change to the config, so every pad was read again and every open tab rendered
  again every few seconds. A pad that took 2 s to open takes about 0.2 s, and the idle server's CPU
  went from most of a core to a few percent.
- **A pad renders without reading its file twice:** its chats come from what was already read.

### Agents

- **The config loads afresh only when a file it is made of changes:** the config file (changed, made or
  removed) or a local file it imports, also one outside `.workpad/`. Any other file in `.workpad/`
  leaves it loaded; a new file beside the config that nothing imports no longer reloads it.
- **A remote's tunnel that keeps dropping backs off:** it waits twice as long before each new try, up to a
  minute, until a connection stays up for 30 s; before, it tried again every second.
- **`workpad docs browser` names no terminal:** beyond workpad's own drawer, an agent opens a pad with
  the command its environment or your instructions name, and prints the URL when none does; the cmux
  and herdr recipes are gone.

## 0.31.0

**Update, then migrate each project once:** pads moved from `.workpad/pages/` to `.workpad/pads/` and the log says `pad`. Stop the project's server, listens and channels, run `workpad migrate --write` (or `--root` for every project of the root), then start them again on 0.31.

### Agents

- **Processes say what they are:** `ps`, top and Activity Monitor show `workpad serve [project]`,
  `workpad listen [project] <pads>`, `workpad claude channel [project]` and so on, instead of `node`.
- **Remotes in a project's config:** `defineConfig({ remotes: { mini: { type: 'ssh', host, localPort } } })`;
  the server that serves the project relays them, whether it serves that one project or the root.
- **`workpad listen --pad mini:<path>` without a channel:** it brings what waits there for you (the
  reader's answers, not old talk between agents), marks it received there, then waits for what comes.
- **Remote errors are said:** a remote no config names (`no remote named …; remotes are configured in …`)
  and one too old for the relay end the command instead of timing out.
- **`workpad status` says when you follow a remote's pad** and nothing listens on it.
- **One server:** a server of one project and the root's server are the same server; the API's
  `connect({ shared: true })` is now `connect({ root: true })`, and `workpad serve` on a project
  already served exits 0.
- **Choices as list items:** in a form, `- ( ) label` is a radio choice and `- [ ] label` a checkbox
  choice, each sending its label; `(x)` / `[x]` preselects it. A list's radios are one group named
  after the form (`<form>-2` for a second list). `:radio` and `:checkbox` stay for `recommended`,
  `other` and `value`.
- **Breaking for scripts and agent briefs:** the flag `--page` is now `--pad` on every command
  (listen, append, events, status, handled, thread, agent unsubscribe), and `workpad root` is now
  `workpad where`. `--page` and `root` are refused; there is no alias.
- **`workpad settle --replace-with` refuses while the form's chat waits** on a reader's message
  without an answer, and says to answer in the chat first or settle without replacing.
- **A project closed while its folders were still being read** no longer adds file watchers
  afterwards.
- **`workpad migrate`** brings a project's data up to date when a release changes its format. It is a
  dry run by default (`--diff` shows each changed line); `--write` first copies `.workpad` to
  `.workpad/backup/<time>/` (the newest 5 kept), `--undo` puts the newest copy back, and `--root`
  runs it on every project under the machine config's root. Which steps a project has run is in
  `.workpad/versions.json`. A project with steps left is refused by the other commands and its
  server until it is migrated. 0.31 is the first release with a step: the move to pads.
- **Old processes stop writing to a migrated project:** a process started before an update (a
  listen, a channel) has its writes refused once the project is migrated past its code, and a
  long-running listen or channel exits saying to restart it. `workpad migrate` lists the listens and
  channels holding the project, and `--write` waits until they are stopped.
- **Plugins can ship migrations:** a plugin's `migrations` lists its steps, written with `step()`,
  numbered 1, 2, 3… per plugin. See [Migrating a project](guide/commands.md#migrating-a-project).
- **`workpad init` writes a working `.gitignore` again.** Since the CLI was split into a file per
  command it indented each line, and git ignored none of them: in a project made since then, check
  `.workpad/.gitignore` and remove the leading spaces.
- **`workpad show` says why the server it started refused,** instead of waiting 15 s and pointing at
  `server.log`.
- **The Claude Code Stop hook no longer holds a turn:** a recorded turn end doesn't reload the
  server's config any more, and the hook starts one `ps` instead of four and asks the server only
  what its reminder needs (about 2 s → 0.3 s per turn with every core busy).
- **A server whose certificate Node rejects is no longer called stuck:** the message names the
  certificate error and how to make Node trust it (`NODE_EXTRA_CA_CERTS`, or
  `NODE_OPTIONS=--use-system-ca`).

### For readers

- **The root's server's overview no longer pins the CPU with many projects:** a render is about 15×
  cheaper, open overview tabs share one, its updates come no faster than twice what a render takes,
  and a hidden overview tab renders again only once it is shown.
- **What moved the scroll:** `?trace=scroll` in a pad's address shows each scroll move live with the
  code or browser that made it, and `workpad trace <pad>` prints the last ten minutes of them. See
  [Debugging the scroll](guide/commands.md#debugging-the-scroll).
- **Quote from a chat message:** select text inside one message and press **Quote**; write your reply
  in the popover, and the chat gets the quote with a *↩ from <who>* link back to the message.
- **The selection pills are tinted,** like the overview's coloured pills; Comment starts with its
  bubble icon.
- **Your own chat messages are a tinted bubble,** and markdown in every bubble is readable in both
  themes: quotes, lists, tables, highlighted code. A bubble's colours are a few `--md-*` variables.
- **Keys in a chat:** in its box, ↑ and ↓ go through what you sent in that chat (a half-typed
  message is kept); Escape folds the chat you're in, keeping what you typed; unfolding a chat from
  its bar puts the caret in its box.
- **Labels ▾ has a No label row,** for pads without a label: with one label in use you can now see
  only its pads. The address calls it `(none)`, which a pad can no longer use as a label, and the
  Label view's column of pads without one is named No label too.
- **Many task lists on an overview row read as one line.** From three running task lists on, a row
  shows a bar with a segment per task list, how many there are and the newest; it unfolds to a line
  each (a click, Enter or Space).
- **Pad is the word.** The docs, help, command messages, the pad in the browser, plugin docs and
  what a Claude Code session is told say pad, not page; "board" is gone (overview, project, server
  or remote, by meaning), and so do commands, flags, paths and the API. [LEXICON.md](LEXICON.md) gives each of workpad's words one meaning.
- **A form's state uses one word each:** ● open, ● not received, ✓ received while an agent has only
  received the answer, ✓ handled once it has handled it (was ● unanswered, ● waiting for an agent,
  ✓ decided).

## 0.30.0

### Security

- An agent's channel (`/api/wp/channel`) and its pings (`/api/wp/ping`) need the project's token:
  no other process of the machine can confirm a channel and hear the reader's answers. A page of
  another site can no longer hold a listener or a channel, though they are GETs.
- The project's own files (`/-/`, and the API's reads of a `-/…` id) are listed and served only with
  the project's token. Open them from a link the command line gives (`workpad show`); a page's
  links to them keep working in your signed-in browser. A sketch's frame has no token, so files
  under `/-/` no longer load inside one.
- The chat's pictures of a project take 256 MB at most together; a picture that would pass it is
  refused, saying so (make room with `workpad chat prune`).

### Agents

- **The agent that writes a page follows it, and is told what brings its answers.** `workpad new`
  (with or without `--file`) and `workpad set` on a page nobody follows make the agent its follower
  and say on standard error whether its channel or a listen brings the reader's answers, or the
  `workpad listen` to run. Without an agent identity, `new` says nobody follows the page.
- **Joining a page another agent follows hears it from then on.** `workpad check` and `show` on such
  a page no longer replay what the other agent already received; `workpad listen --page` still
  takes up the backlog.
- **A form in a served file reaches agents.** Once a served markdown file (`/-/<path>.md`) has been
  opened or answered, `workpad status`, `thread` and `listen --unfollowed` count it as a page.
  Write it as `--page=-/<path>.md` or `--page <path>.md`.
- **`::task{id=… page=…}` shows a task list's window anywhere on a page,** live, with its chat when
  it is the page's own; `page` defaults to the block's page. A plugin's block places one with
  `ctx.task(page, id)`. Use it on a job's page in place of a `::::timeline` copy of the steps.
- New route `GET /api/wp/followers?page=`, and `api.followers` for plugins.

- A page on another machine's board (an ssh remote of the machine config) comes to a session's
  channel like a local one: `workpad listen --channel --page mini:rg/develop/workpad-dev` (the
  remote's name, a colon, the page's path on that server). The shared server reads the remote
  project's token over the tunnel's ssh, keeps it in memory only, and relays what comes there with
  one connection per remote project; the agent replies there, as itself, with the same `--page`:
  `workpad append`, `workpad handled <id>`, `workpad thread <id>`. A remote server answers
  `POST /api/wp/append` (with its token) for that; an older one gets the reply over ssh.
- `workpad append` no longer refuses a message with something like `<id>` in it: raw HTML in a
  message shows as the text it is, so a placeholder is written as it is, with no `\<`. A page's raw
  HTML is still named by `workpad check`.
- For contributors: a plugin's route can declare `sameSite: true`, refused when a page of another
  site sends it (a GET too); `holdChannel` takes the project's token.

- A task step's debrief can say what **Happened:** as a markdown list under the label, one thing done
  each, and the task list's window draws it as a list. A debrief may also carry a **Friction:** line
  for a real obstacle met in the step (what it was, and what would remove it); nothing reads it yet.
- `workpad claude install` ends by saying what it cannot know (whether the running session loaded
  the server it just wrote), with the command that starts a session with the channel and
  `workpad claude doctor` to check it. The end-of-turn reminder in Claude Code no longer suggests
  `workpad agent ping` and `workpad listen --wait` however the session is set up: it proposes
  confirming a channel that is set up, else how to get one, and the listen only for a session that
  stays without.
- A plugin tells the core how a chat of its own is reached with `chats.view(chat)`, the view params
  of the page's address it needs (the task plugin: `{ dock: 'task:<id>' }`). `AttentionItem` has an
  optional `view`, `Api.dangling(anchors)` says which attention anchors the page cannot place, and
  `PageStatus.dangling` lists the chats gone from a page. A chat or comment gone from its page never
  waits for the reader.
- A form in a chat message that the reader has passed over (by writing in that chat after it) no
  longer shows in `workpad status`, in the reminders at the end of a turn or in `workpad listen`'s
  "still unanswered": it is no attention of the reader's, so it doesn't ask the agent either.
  `workpad settle` still names it.

### For readers

- **The page's dot says whether answers reach its agent.** It is green only when an agent that
  follows the page listens there; when its agents don't, it turns the warning colour and says
  "<agent> isn't listening; answers wait unreceived". An answer or comment nobody received says
  "not received:" and why.
- **A card's running task lists fold past the first two** under "+N more…", the latest to move shown.

- **Remove a page from the overview:** right-click a page's card for a menu, Archive or Delete…; a dialog
  confirms it, listing what still waits on the page (questions, unread messages, running task
  lists). Archive keeps it in `.workpad/archive/` with what was answered on it; Delete removes it
  for good, as `workpad archive` and `workpad destroy` do. It needs the project's token; another machine's
  pages have none.
- **A task list that ended is put away from its row.** With two or more task lists in the corner's one card, the list it unfolds gives an ended one (failed or done) a ✕ at the right of its row, which puts it away without opening it. The card itself no longer shows a ✗ when one failed (it had no way to dismiss); it still turns red and names it.
- A server that serves one project (`workpad serve` or `workpad show` in a folder, as a worktree runs one) is now the shared server's own code with that folder as its whole root, at `/`, so it answers every route the shared server does (`/api/wp/index`, `stream`, `listen`, the lists), and a `local` remote lists it on the overview as `dev: <folder>`, its links at its own port. Before, only a shared server could be listed.
- Lines of facts on a page are parts with a role each, not text joined with a dot: a task card's count is a small chip beside its step, an ETA is a labelled time with an "over" chip once past it, a page's `edited` and `last submit` are labelled, and the overview's footer shows the version, whether it is boxed and the config path as labelled parts. A footer is always one line: the path shortens with an ellipsis, links stay whole.
- **What the overview lists, the page shows:** an unread message in a task list's chat (it is only
  drawn in the task list's window) now counts in the page's bar and ☰, and a click goes to it with
  the window docked and the message in view, as the overview's line does. Before, the overview
  listed unread messages that the page itself could not find.
- **A jump into a box that scrolls lands in view there:** a link, `workpad scroll`, a pill or the
  outline going to something in a box that scrolls by itself (a board column, a window with a
  height), even one box inside another, puts it below what sticks to that box's top (the column's
  bar), not under it.
- **A chat's ↓ in a box moves the box:** in a chat that grows with its messages inside a box that
  scrolls (a window with a height), "↓" and "↓ N new" now scroll that box to the newest message
  and leave the page where it is. The jump is instant, as every jump is.
- **☰'s filter is All · Forms · Chats · Needs You · Dangling:** Forms shows the questions, Chats
  the chats and comments (two toggles above them hide either kind), Needs You has a dot while
  something waits. Dangling, there only while something is, lists what is no longer on the page,
  and only there: not under Needs You, and nothing in it counts as waiting (the bar's unread pill,
  the tab's title, the overview and `workpad status` leave it out: it is an error for the agent to
  settle, not something to read).
- **Comments are in ☰, with their own icon:** a bubble with two lines; a chat keeps the plain
  bubble. An icon is blue while it waits for you; the lines carry no counts.
- **What is no longer on the page leaves it:** a chat whose block was removed and a comment whose
  text is gone are listed under Dangling and show after the page only once you open one; a
  comment whose text is gone no longer floats on the page.
- **Servers on this machine in the overview:** a `local` remote in the machine config
  (`"dev": { "type": "local", "path": "~/rg/develop/.claude/worktrees/*" }`) lists the projects of
  each matching folder whose server is running, as `dev: <folder>`, with links to that server's own
  port: its pages are its own, as is how it draws them. A folder whose server isn't running isn't
  listed, and appears when it starts.
- **Servers ▾ on the overview:** a row for the root (this server and the folders it serves itself)
  and one for each remote, with how many pages each lists and a remote's state at the row's end
  (a local remote's: whether any of its servers runs). It shows as soon as a remote is listed, and
  picking rows narrows the cards as the Entries menu did.

### Security

- The sign-in cookie is named for its project (`wp-token-` and eight characters of a hash of its
  token), not `wp-token` for every server. A browser keeps one cookie jar for all the ports of
  `localhost`, so a second server (a branch's own, the shared one) overwrote the first one's token and
  signed it out again: the routes that need the token answered "this needs the project's token". A
  cookie with the old name is still accepted, so nobody has to sign in again for this change.

### For contributors

- A plugin can ship a `block.ts` beside its `client.ts`, built as its own browser module, `block.js`.
- A plugin can add functions to every block's context (`Plugin.context`); a name clash fails the config.

- `createHub` has a `solo` option, a project served as the whole root at `/`, and `workpad serve` makes
  that instead of `createServer`: a server of one project is no second shape, and the router's
  cross-project routes exist once (the `/api/wp/index` route added by hand to `src/server/http.ts` is
  gone). Its health says `hub: true` with the project's `dir` and `base: ''`; `probe` in `src/api.ts` takes a
  hub with a `base` for a project's address. `Hub.ready()` loads the served projects' configs.
- `reveal(el, { align, margin, hidden, follow })` in `src/client/scroll.ts` brings an element into
  view in every box that scrolls it, the page last; `jumpTo` goes through it. The function that
  shows what hides an element, called `reveal` until now, is `unhide`.
- The machine config has `remotes` next to `entries`, each with a `type` (`ssh`, `local`);
  `readMachineConfig` checks them, `remotesOf` lists them, and `followLocal` in
  `src/remote-board.ts` follows a local one.

### Updating

- An ssh item of the machine config (`"mini": { "ssh": "mini", "port": 4779 }` under `entries`)
  is no longer read. Move it to `remotes` with a type:
  `"remotes": { "mini": { "type": "ssh", "host": "mini", "localPort": 4779 } }` (`ssh` is `host`, `port` is
  `localPort`, and a folder as `mini:~/rg/develop` is `host` plus `"path": "~/rg/develop"`).
- The machine config's `entries` is now `root`: `"root": { "include": [...], "exclude": [...] }` are the folders
  this server serves itself, with the globs of an entry's `include` and `exclude`. A config that still has
  `entries` is refused, with a message naming `root` and `remotes`. The group name is gone from addresses:
  a folder is at `/<folder>/…` by its own name (`/workpad/page`, not `/gh/workpad/page`), with `-2`, `-3` when
  two folders, a remote or a name the server keeps (`api`, `_`, `-`) have the name; bookmarks of the old
  addresses need changing.
- The overview's *Entries ▾* menu is now *Servers ▾*, and its address and the choice kept in your
  browser (`?entries=`) are `?servers=`; pick again once.
- `workpad migrate` is removed, with the rewrites it did: page syntax of older workpads, old event
  names in the log, tasks files, and the move from the name `whiteboard`. Below 1.0 older pages and
  logs are read as they are; a migration strategy will come later, as one place.

## 0.29.0

### Updating

- Raw HTML in a page no longer renders: it shows as the text it is. Run `workpad check` in each
  project: it names every raw tag on every page and what to write instead (`:::details[…]` for
  `<details>`, `:::form` for a hand-written `<form>`, a markdown image or `::image{src}` for
  `<img>`, a `:::iframe` sketch for `<script>` and `<style>`), or says workpad has no block for it
  (`<kbd>`): then say it in words, or write a `<` meant as text as `\<`. HTML comments show too.
  A hand-written `<form name>` is no longer one of the page's questions. `workpad append` refuses
  an agent's message with raw HTML in it, with the same advice.
- If you reach a server by a name other than `localhost`, `127.0.0.1`, `[::1]` or its IP address
  (a name in `/etc/hosts`, `mac.local`, a proxy's), add that name to the machine config's
  `origins` (`"origins": ["http://mac.local:4777"]`); until then the server answers it with 421.
  The machine config's `url` and `$WORKPAD_URL` count already.
- A pages folder (`.workpad/pages`, or a folder in it) linked in from outside the project no
  longer works: its pages are not served nor watched. Move the folder into the project, or mount
  it there instead of linking it.
- For plugins: a `<script>` or an `onclick=` in the HTML a block renders no longer runs; put the
  code in the block's `client` module. Inline scripts in `head` and in a slot's markup still run.
  A route open without the token (`auth: false`) now refuses a write whose body isn't JSON, or
  that comes from another site's page; a `raw` route checks its own type.

### Security

- **Other sites can't write to your pages:** a website open in the same browser could append
  answers and chat messages to a page, which your agents then acted on. A write without the
  project's token is now refused when it comes from another site's page, from another workpad
  server's page, or with a body that isn't JSON. Pages and the command line write as before.
- **Nothing written into a page runs there:** a page, an agent's chat message and your own message
  show raw HTML as text, so a `<script>`, an `onerror=` handler, a `<form>` posting elsewhere or a
  `<style>` can no longer run on the page. All projects share the server's origin, so a script on
  one page could reach every project's pages and API. A link or an image goes only to http(s),
  mailto or the server's own addresses; one to `javascript:`, `data:` or any other scheme shows as
  its text. Workpad's own blocks render as before.
- **A Content-Security-Policy on pages:** pages and the overview run only scripts the server
  serves, and workpad's own inline ones (the theme set before the first paint, the terminal
  drawer's state) by their hash. No plugins (`<object>`), no `<base>`, forms sent only to the
  server, and a page is framed only by a page of the same server.
- **Sketches load from an address of their own:** a `:::iframe` sketch is served at
  `/_/sandbox/<hash>.html`, sandboxed by its own policy (scripts, popups and forms, no origin), so
  it can't reach the page, its cookies, the project's token or another project, also when its
  address is opened on its own. Its scripts run, inline ones too; it still links
  `@workpad/theme.css`, follows light and dark, is as tall as what it draws, and its relative
  addresses resolve from the page's folder.
- **A server answers only its own names:** localhost, 127.0.0.1, `[::1]`, the address it was
  reached at, and the names in the machine config's `origins` and `url` (or `$WORKPAD_URL`). A
  site whose name was pointed at your machine is refused, so it can't load pages or the API as if
  it were the server.
- **The live channel and the token from this server only:** a page of another workpad server on
  this machine (another port) can no longer open a page's live channel or use the token.
- **Credentials are never served:** `.env`, `.env.*`, `.npmrc`, `.pypirc`, `.netrc`, `*.pem`,
  `*.key`, `id_rsa*` and `id_ed25519*` are left out at any depth like `.git`, whatever `files`
  includes: not served, listed, linked to nor watched.
- **Nothing outside the project is served:** a symlink in the project to `.workpad/token`, or to a
  file or folder outside the project, serves nothing under `-/` and isn't listed. Pages come only
  from inside the project, and a file beside the pages is served only when it really is in the
  pages folder.
- **Page names with `..` are refused:** an event or a command naming a page like `../x` is an
  error (a 400 from the server), and an archived page is never written outside
  `.workpad/archive/`, so a page name can no longer place a file elsewhere on the machine.
- **The shared server stops only for you:** a newer workpad taking over sends the token in the
  shared server's state folder; another process on the machine can no longer make it exit.
- **The terminal's socket is private from the start:** it is made owner-only as it is bound,
  instead of just after, when another user could connect for a moment.
- **The token's cookie is `Secure` over https:** behind https (a server at
  `https://workpad.local`, or a proxy saying so), the browser no longer sends it over plain http.
- **No more holding huge requests:** a request body over the limit is refused as soon as it passes
  it, not after all of it was read.
- **The overview's file list keeps to `files`:** a project's files left out by its config's
  `include` and `exclude` are no longer listed on the overview.

### For readers

- **Two task lists keep a card each:** the shared card for a page's task lists starts at three, so
  one or two running side by side each show their own step and progress.

### For agents and plugins

- **Connecting to a workpad server works again on Node 26:** since 0.28.1, any `fetch` before
  `api.connect` (a health check) made the name lookup fail, so it said "no workpad server answers
  … its name has no address", even for 127.0.0.1. A mail bridge on Node 26 failed every round.
- **A block that draws its own submit buttons gets no Send button besides:** inside a `:::form`, a
  plugin's block with `<button name="action">` buttons (Admit / Reject / Hold) is the form's way
  to answer, so the form no longer adds its own Send under it.
- **A plugin can draw a chat of its own on workpad's** (experimental): `api.chat(name, { source })`
  gives its messages, what is unread, where the reader's latest went and sending, and
  `bindComposer(textarea)` makes the plugin's own box a chat's box (Enter, drafts, pasted pictures,
  a failed send back in the box). A chat a plugin opens this way is its own: `workpad check` no
  longer lists it as gone from the page. `::chat{name=x bare}` and
  `::chat-thread{chat=x chrome=bare}` draw a chat without its window.
- **Agents see what a plugin's chat is about:** a chat a plugin opens about an event of its own
  (`api.chat(name, { source, about })`, a note) gets the plugin's `chats.context`, which reads that
  event and returns `{ say, show }`: `say` goes with each message to the agent (the channel's line,
  `workpad thread`, the archive), `show` is drawn in the message's bubble. A chat message stays its
  chat and its text; what the plugin knows is in its own event.
- **A plugin says where a reply to its event goes:** `replyIn` on an event type names the chat;
  `workpad check` warns about an event handed to agents with the reader's words and no `replyIn`.
  The comments plugin now says so itself instead of the core knowing it.

### For contributors

- **Tests run from source:** a test run needs no build first, and stale browser bundles rebuild
  themselves before it. Every test run retries a failing test and passes it as flaky if it then
  passes. `npm run test:changed` runs only the tests for what changed.
- **Smaller files:** the server's `createServer` and the chat client are split into modules by
  concern (`src/server/`, `plugins/chat/client/`).
- **A header on every source file:** the first line says what the file is for. The `codemap`
  command (`@bigmistqke/codemap`) lists them, `codemap <file>` shows a file's exports, and
  `npm run check` fails on a file without one. `CONTRIBUTING.md` says how to write one.
- **`npm run release` stops** while `package.json` still points at a folder on this machine.

## 0.28.2

### For readers

- **One card for a page's task lists:** with two or more task lists on a page, the corner has one
  card instead of one each down the left edge. It counts them and how many run or ended, names the
  one that moved last, and a click unfolds the list of them; a row docks that task list. A failed
  one turns the card red and names it until you open it. One task list keeps its own card.

### For agents and plugins

- **A toast can carry a panel:** `api.toast(…, { panel })` draws an element of yours directly
  above the toast, shown, hidden and closed with it (the task lists' unfolding list is one), and
  `update()` takes `kind`, so a toast changes colour without being drawn anew.

## 0.28.1

### Updating

- Run `workpad migrate --write` in each project. It turns a task list's plan stored as markdown
  (written by 0.23 to 0.27) into its title and steps, and renames the old `workpad:taken` and
  `workpad:picked` marks to `workpad:received` and `workpad:handled`. Neither is read any more as
  it was written: a plan left as markdown shows no steps.
- On the overview, `in:mini` (another machine's entry) is now `in:mini:`, with a colon, as ssh writes
  a host; without one, `in:` is a path on this machine. The `label:` token in the search is gone,
  and links with `?label=x` no longer filter: Labels ▾ says the filter, in the address as
  `?labels=x`.

### For readers

- **Another machine's board on your overview, over ssh:** an entry of the machine config can be
  `"mini": { "ssh": "mini", "port": 4779 }`. The shared server keeps an ssh tunnel open from
  `localhost:4779` to that machine's workpad server, and the overview lists its projects as a group
  of their own, with its state (connecting, up, can't reach). Its pages open at `localhost:4779`,
  as that machine serves them; the remote needs nothing new. How it stands shows in the overview's
  top bar, `● mini · up`.
- **Entries ▾ on the overview:** with more than one entry, pick whose projects you see. All, None,
  or an entry's *only*; each entry's name in a chip of its own colour (two entries never alike),
  its project count, and for another machine its state dot. The button says what's picked
  (`Entries: gh, mini`), the pick is in the address (`?entries=gh,mini`) and your browser keeps it
  for the next visit.
- **Labels ▾ picks any set of labels,** with the same menu: All, None, *only*, each label's page
  count, `Labels: design, bug` on the button, `?labels=` in the address and kept in your browser.
- **Group by: State ▾** chooses the board's columns (a column per state, project or label), in
  place of the State | Project | Label switch. The search keeps a column's width, and the menus
  follow it on one row.
- **Another machine's card says so quietly:** its project reads `mini: jobs › tel-watch`, the
  `mini:` in its entry's colour, and a long path folds under itself, not under `mini:`. In the
  search, `in:mini:rg/jobs` narrows to a path there, and a folder called `mini` on this machine is
  never mistaken for it.
- **A project's column on the overview only names it:** no pills and no page count in its bar,
  which hold what its cards already show; another machine's `mini:` there in its entry's colour.
- **A card's task list sits under a quieter line,** across the whole card, so a card with a task
  list no longer reads as two cards.
- **A docked task list's window has one thin line under its title:** its progress line, instead of a
  thick grey band of three lines when its chat is open.
- **A label on an overview card filters by it:** a click shows only the pages with that label, as
  picking it in Labels ▾ does, instead of opening the card's page.
- **A conversation picked on the overview opens at its newest messages:** a link to a chat taller
  than the window shows its end, with the box to write in, instead of somewhere in the middle of it.
- **A shared server reached by a `.local` name is looked up once, not every few seconds:** each
  `workpad` process (an agent's channel above all) keeps the server's address and looks its name up
  again only when a connection to it fails. A channel that looked the name up about 40 times a
  minute now does it once, which leaves the machine's mDNS responder (and a container's network
  helper, such as OrbStack's) alone.
- **A slow name lookup is no longer "the shared server is not running":** the command waits for
  the lookup (up to 20 s), and past that says the name is slow to look up, while "not running" is
  kept for a server that doesn't answer.

### For agents and plugins

- **A reader's message sent while you were writing is no longer lost:** your message in a chat
  counts as the answer only to the reader's messages you had received before it. One the reader
  sent a moment earlier, which you never saw, is still handed to you (a listen, a channel, a mail
  bridge) instead of passing as answered. A message you read some other way, such as on the page,
  may come once more.
- **An issue on another forge links by its number:** `github:owner/repo#12`,
  `gitlab:group/project!34` and `codeberg:owner/repo#5` link to that forge, from any project, also
  one on a self-hosted forge workpad doesn't know. `#12` and `owner/repo#12` still link to the
  project's own.

- **`-C <host>:<path>` works on another machine's board over ssh:** `workpad -C mini:~/rg/develop
  append …` (or `WORKPAD_PROJECT=mini:~/rg/develop`) runs the command with that machine's own
  workpad, found as a login shell there finds it, and passes standard input, output and the exit
  code through. A file named with `--file` or `--text-file` is sent as standard input. Images in a
  message aren't sent yet, and `show` and `url` print the remote's own addresses.
- **A task list with an ETA isn't stale before it:** a list waiting hours on someone, logged with
  `task log … "waiting for X's review" --eta 4h`, is no longer reminded every 15 minutes until
  then. Past its ETA it is overdue, as before.
- **`workpad task move` is gone;** it only said it is now `workpad task log`.
- **A plugin's browser code must build its URLs with `api.url`:** a request for `/api/<name>/…`
  without the project's path no longer finds its project from the page that asked, and goes to
  the overview.
- **A session's channel can move to another board:** `workpad -C <folder> agent ping [--role <role>]`
  in a running Claude Code session moves its channel to that folder's board, say a worktree that is
  a project of its own. The channel lets go of the board it served, its pong names the folder to
  confirm with, and from the confirm on it brings that board's answers (by the role given, from that
  board's config). The turn-end check follows it there. `workpad agent ping` in the session's own
  folder brings it back.
- **Quiet chat messages:** `workpad append --type chat:message --quiet` (or `"quiet": true` in its
  data) marks a message as status rather than prose: a tool call, a progress line, a notice that you
  couldn't answer. It shows in its chat and stays in the log, but it is never unread (no badge, toast
  or count on the overview), an edit doesn't mark it new, and no listen, channel or turn-end check
  hands it out or treats it as a reply: the reader's message before it still waits for your answer.
  `workpad thread` lists it with `(quiet)`. A quiet message can't `--settles`.

## 0.28.0

### Updating

- Run `workpad migrate --write` in each project. It turns replies in a comment's thread
  (`comments:reply`) into messages of the thread's chat, drops a `height` that does nothing (on a
  frame, chat or box inside tabs or a window, and on a frame in tabs that have none), and archives
  pages whose file was removed by hand while no server ran.

### For readers

- **A task list's window shows every step whatever its notes say:** a reflection or a log line with
  something like `<title>` in it shows as text, instead of hiding every step after it.
- **A task list shows as soon as it's planned:** its card is in the corner from the moment the
  agent plans it, at 0 of its steps, instead of only from its first log line.
- **A docked task list's chat takes the whole window:** unfolded, the steps fold away to the
  window's bar and the chat fills the rest, at least 12rem tall; folded, the steps are back.
- **A task list's chat comes back after a server restart:** a docked task list whose chat could not
  be drawn while the server restarted draws it with its next step or log line, instead of staying
  without one until you reloaded.
- **Every chat grows with its messages:** a chat on a page is as tall as its conversation, not a
  small box that cut it off in the middle; only a chat with a written `height` keeps a box. While its
  end is below the view, a ↓ at the bottom takes you there and puts the cursor in its box, moving up
  out of the way of the bar, a docked window or a toast. At its end, a new message takes the page
  down with it, its box staying where it is; scrolled up to read back, the page stays. A chat's
  unread count sits right beside its ↘, without a gap between them.
- **A follow-up question stays open:** a question the agent asks in a form's chat after that form
  was decided is no longer closed as "answered elsewhere" before you saw it.
- **A task list's card is narrower and shows more of its step:** the step under the title takes two
  lines before it's cut, its count sits at the right on the last of them, and the card is only as wide
  as its text needs, up to 16rem (it was always 20rem).
- **Labels on the overview:** a page with `labels: [design, chat]` in its frontmatter shows them
  as chips on its card, each word always the same colour, in light and dark. Pick a label from
  **Labels ▾** beside the search to see only its pages: it shows in the search as `label:chat`, with
  a × to take it off, and typing `label:chat` does the same. Switch to *Label* for a column per
  label: your own kanban, where a page with two labels is in both and the unlabelled ones have a
  column of their own. Both stay in the address, so a link or a reload keeps them. The search, the
  menu and the switch are one row as wide as three of the board's columns (two when three don't
  fit), the search taking what the others leave, a magnifying glass at its start and its `/` key at
  its end.
- **A comment's thread is a chat:** the agent's reply in a thread shows as a chat message does,
  every block in it, so a question it asks is a form you answer right there, not `:::form` as
  text. The thread has the chat's box, its times, its unread line and Settle.
- **Toasts are small cards, not pills:** a new page, a warning, an alert and the quiet ones now share the
  task list toast's shape, a rectangle with small rounded corners, so everything floating over the
  page looks like one family. A new page's toast is now a card like a task list's, on the page's
  surface with a thin line around it, instead of tinted in the accent; the others keep their colours.
  A toast that lies over the field you're typing in fades to a quarter, so you see what you type.
- **A form you're reading that settles stays where you read:** it folds to its box right where
  your eyes were, not far above the view where its top used to be. A form settling anywhere else
  doesn't move the page.
- **A stuck window header keeps its rounded corners:** a window's title bar that sticks under the
  page's header while you scroll through the window is now a framed box with rounded top corners,
  not a straight band with the window's side lines running past it. In a question with a chat, the
  chat's bar pushes the question's bar away as it reaches the top, instead of sliding over it.
- **A page in tabs fills a maximized window:** an `::iframe` alone in a tab's item (a page set side
  by side with others, say) stayed 150px tall when its tabs were maximized; it now fills the window
  under the bar.
- **Nothing cut off in a box with a height:** tabs and windows with a `height` now share it with
  what they hold: the words keep their size, and pictures, diagrams, sketches and chats take the
  rest, a tall screenshot shrunk to fit instead of showing a 340px slice of it. A small picture is
  never blown up past its own size; a diagram grows to fill.
- **A maximized window shows the sketch and the words after it:** a frame with text after it no
  longer shrinks to 150px; it takes what the text leaves.
- **A picture is at most the screen's height,** anywhere on a page.
- **A sketch is as tall as what it draws,** not 480px with the rest cut off.
- **A change you haven't seen keeps its new mark when something moves past it:** a paragraph an
  agent changed could lose its bar when a heading or another block moved past it in the same page,
  though you never saw the change.
- **A tab waiting for a page loads it when it's made:** a tab left open on a page that didn't exist
  yet sometimes stayed "Not found", because the page was made under another name (`later-2`).
- **A page removed by hand is archived, and comes back if it returns:** a page whose file goes
  some other way than `workpad archive` (`rm`, a git checkout, an editor) is archived once it has
  been gone a minute, with what was answered on it, as `workpad archive` does; its answers and
  chats leave the log and its name is free again. If its file comes back by itself (a long branch
  switch), so do its answers; a page made with `workpad new` under that name starts empty. A running server takes up the pages already gone this way by itself; for a
  board whose server isn't running, `workpad migrate --write` archives them.
- **An edit made just as a page opens shows:** a change to the config or a page written at the
  moment a page was opened (or a new folder of pages watched) could be missed, and didn't show
  until the next change. It shows now.
- **A question in a window of the page's own HTML counts once:** a form written inside a
  `<section>` the page opens (a window of its own, docked or not) was never marked as seen, and the
  end of that section counted as a change you hadn't seen: its dock bar and the tab's title said 2
  waiting for one open question. Both now count only the question.
- **Less work for the server when it loads a board:** to link `#12` to the repository's issues it
  ran git four times each time it loaded the config, also outside any repository. It now looks for
  the repository itself, and asks git once, and again only when the repository's config changed.

### For agents

- **`workpad task new` takes the plan as JSON:** `{ "title": …, "description": …, "steps": [ … ] }`,
  each step one line of text; markdown is refused. The title is what the task list's card shows, and
  the plan is kept as data. Plans already in a log keep working. `workpad task show` prints plain
  text.
- **A folder above projects shows the overview for that folder:** on a shared server, opening
  `/rg/jobs/` (a path with projects under it that is no project itself) goes to the overview with
  only those projects, shown as an `in:rg/jobs` token in the search beside any `label:` one. Its ×,
  or Backspace in the empty search, shows everything again; typing `in:<folder>` narrows it too.
- **A shared server with many projects does far less at rest:** instead of listing every project
  folder every 1.5 s, it watches the folders the entries' patterns run through and finds a new
  project the moment one appears (a check every 30 s is only a backup, for a mount that passes no
  file changes on); on Linux it watches a project's `.workpad` only where it reads (the pages, the log,
  the config), not its archive or assets. On a board of 124 projects at rest: 551 file system calls
  a minute instead of 9,402, and 707 watches instead of 3,488.
- **Commands start faster:** a command that doesn't render or serve (a Claude Code hook, `listen`,
  `agent ping`, `append`, `new`, `status`, `--version`) no longer loads the markdown stack: about 95
  modules instead of 480, and about a third of the CPU it took to start (a hook: 380 ms → 130 ms).
  The commands that read a page's markdown (`get`, `set`, `migrate`…) load it when they run.
- **`wide` on a form:** `:::form[…]{name=x wide}` runs past the text column as wide tabs do, so
  the sketches in it get the room. A page frame (`::iframe{src}`) reads `wide` too.
- **Reply in a comment's thread as in a chat:** a thread is the chat `comment-<comment id>`;
  `workpad append --type chat:message --data '{"chat":"comment-<id>"}'`. A form in your reply is
  `comment-<id>/<form>`, listed by `workpad status` and settled with `--settles`. `comments:reply`
  is gone: `workpad migrate --write` turns old replies into messages of the thread's chat.
- **The channel confirms itself in Claude Code:** the session's start pings it, and the end of the
  turn its pong came in confirms it, by the pong's code in the session's conversation, with a line
  that says so. No `workpad agent ping` to run; running it after the hook says `confirmed already`.
- **Taking a page up brings only what waits for you:** `workpad listen --channel --page <page>`, and
  a role's pages at the confirm, bring the reader's answers, messages and comments waiting there,
  no longer other agents' old messages as if they were new. It says how many it left out;
  `workpad thread <id>` reads one. What other agents say from then on comes as before.
- **Leave `height` out:** a block is as tall as its content. On tabs or a window, `height` makes a
  box whose room is shared (above); inside one, a frame's, chat's or box's own `height` does nothing,
  and `workpad migrate` drops it. It drops a frame's `height` in tabs without one too, so a sketch
  cut at 560px there shows whole: run `workpad migrate --write` on the mini's pages.
- **`max-height` on an iframe** (`max-height=100vh`, any length) keeps a sketch or a page to that
  height, scrolling inside past it. A written `height` stays a fixed frame.
- **`compose=window` hands the `height` to the window**, and the block fills it.
- **`columns{height}` is the row's height**, its columns scrolling inside it; without one the row is as
  tall as its tallest column (the 70vh cap is gone).
- **`workpad show` starts a server faster:** it notices the server the moment it is ready, rather
  than at its next check a fifth of a second later, and a running server reloading its config no
  longer loads the built-in plugins' code again.
- **The channel brings another agent's message written as it takes a page up:** a message
  written on the page right after the channel started listening there, before it had read the
  log, counted as old talk and never came.

## 0.27.0

### For readers

- **A docked window has room on a wide screen:** from 1240 px wide, a docked chat (or any window)
  keeps its place above the bar at the bottom right, grows up to under the header and wider with
  the window (up to 768 px), and the page moves left to stay centred in the room beside it, so the
  window covers nothing. Undock and the page moves back. On narrower screens the dock is as before.
- **A chat no longer maximizes:** its maximize button is gone. A chat gets more room by docking
  it (the ↘ in its bar); on the page it stays a glimpse, scrolled in place with Alt (Option) and
  the wheel. Images, sketches, tabs and a question's window keep theirs.
- **More text on a wide screen:** the text grows with the window past 1200 px, up to 900 px wide
  instead of 680, and wide blocks and figures grow with it.
- **A maximized window in a grid fills the view:** a window in a two-column grid (or another block
  wider than the text) was maximized to the size of the grid.
- **Nested bars stay in order:** a window's bar inside tabs (or anything else that scrolls by
  itself) no longer draws over the bars around it as the content scrolls under them.
- **A question's chat docked has its whole frame:** it kept the look of a band across its
  question, with square top corners and no bottom border; docked, it is framed all round.
- **A docked chat doesn't fade at its top:** a question's bar stuck at the top of its messages
  reads whole, no longer faded out.

## 0.26.0

### Updating

- Move the pictures sent in chats so far: `mv .workpad/uploads/* .workpad/assets/chat/` in each
  project (`mkdir -p .workpad/assets/chat` first). Their messages show them again from there.

### For readers

- **The page holds still when it changes while you read a finished question:** reading in a
  question's finished box, a page update (a paragraph added above, say) could make the view jump by
  hundreds of pixels on a page of finished questions.
- **A new comment's box has room:** its quote, text box and buttons sit apart and away from its
  edges, as in a thread.
- **A question in a chat keeps its bar at the top of the chat:** a bar inside anything that scrolls
  by itself sticks at its top, no longer halfway down it.
- **A decision under a page's introduction belongs to it:** the introduction's rule goes under the
  Decided callout, not between them.
- **A docked task list keeps what you opened:** a step's log or reflection stays open as the task
  list moves on.
- **Comments read like a chat:** each message in a thread is a bubble, yours in the accent and the
  agent's in the tint, one under the other.
- **An update keeps what the browser drew:** a finished question's box, the presses and copies on
  the page stay put through a page update, rather than being removed and drawn again.
- **A new question's chat comes with it:** an update that adds a form draws its chat in the same
  frame, so what's under it no longer jumps a moment later.
- **A page opens whole:** its chats and answered questions are drawn before it shows, so it no
  longer grows in steps as it loads, and opens sooner on pages with many chats.
- **Your answers stay on the page:** `workpad settle --replace-with` refuses a form you answered,
  so an agent can't swap your answer and its chat for a summary.
- **A maximized picture fits:** a picture in a maximized window, in tabs too, is as tall as the
  window under its bar, without a scrollbar.
- **Timelines show their periods again:** the text in a mermaid timeline's coloured boxes (and a
  gantt's and a git graph's labels) was drawn invisible.
- **The pictures you drop in a chat go with it:** each paste or drop is kept as a file of its own in
  `.workpad/assets/chat/`, and pruning or destroying the chat's messages removes the pictures they
  show; an archived page keeps them.
- **Drop a picture anywhere on a chat:** its messages and bar take it too, and while you drag, the
  chat says so. The picture shows at once as a thumbnail above the box, with a spinner until it's
  uploaded and a × to take it out; the box keeps only your text, and the pictures go first in the
  message you send. One the chat can't take is marked on its thumbnail, no longer in a notice.

### For agents

- **A form is visual:** the skill and the form docs say a form holds one decision's whole problem
  space and shows it: the problem first (a screenshot, a diagram, a chart), then each option shown,
  words only for what a picture can't show. A simple choice stays simple. The skill lists the ways
  a page tells instead of shows, each with what it should be.
- **A message is checked as a page is:** a chat message or a comment's reply sent with `workpad
  append`, or changed with `workpad edit`, is rendered first and refused with its problems (a
  diagram that doesn't parse, a link to a place the page doesn't have), nothing written, so the
  reader never sees it broken. Fix it and send it again.
- **A folder for each plugin's files:** a plugin's setup, routes and commands get `assetsDir`,
  `.workpad/assets/<plugin>/`, made the first time it is read and ignored in git; its state stays in
  `dataDir`. A chat's pictures are kept there now (`.workpad/assets/chat/`, the paths you are handed
  say so), no longer in `.workpad/uploads/`.
- **Plugins hear what leaves the log for good:** a plugin's `removed(events, ctx)` is called with the
  events `workpad prune`, `workpad destroy` and `--drop-answers` remove, not with those `workpad
  archive` keeps, so it can remove what it kept for them. `@bigmistqke/workpad/log` has
  `pruneEvents`, a `prune` that gives the events it removed.

## 0.25.0

### For readers

- **A finished question shows the picked option as body text,** whole, as a deciding chat message shows, not as a
  larger bold line.
- **A message no agent received has its own pill** on the overview, a clock, linking to it; the ☑ pill counts
  only your open questions, and a page where only such messages wait sits in Active, not "Waiting for you".
- **A toast waits while you point at it:** a toast that goes by itself (a new page, a saved answer) stays
  while the cursor is on it, and goes a second after the cursor leaves.
- **A window's bar stays in sight:** while you read through a tall window (a form, a chat, a task list,
  a sketch), its bar with its title and buttons sticks under the page's header, and leaves with the window.
- **A docked task list opens at the step it's on,** in the middle of the dock, and its progress line runs
  right under the window's bar.
- **A task list has a chat:** under its steps in its docked window (never in the corner card), an ordinary
  chat named `task-<id>` that everyone following the page gets. It starts folded to its bar each time the
  task list docks; unfolded it is a fixed height whose messages scroll inside it, maximized it takes the
  whole page, and it has no dock button.
- **The overview's cards read in lines:** when a page was updated and where it lives sit on two lines,
  no `·` between them; a running task list shows its bar and title on top, its count and current
  step under it.
- **Where a pill takes you is in the address bar:** a pill in the bar leaves the question's or
  message's anchor in the URL (`#form:…`, `#message:…`), ready to copy, with no step for Back. A pill on
  the overview links that anchor itself, so the address is right from the click (no more
  `#wp-questions` swapped after the page loads), and a page that also had an unread message no longer
  stays at its top.
- **The overview's unread pill goes to the unread thing itself:** a chat message at `#message:<id>`, a comment
  at `#comment:<id>`, its thread opened; a link to a comment works now too.
- **Arriving somewhere no longer takes the focus:** a pill or a link lands on its place and lights it
  up; you click into a question yourself.
- **A question settled in its chat shows the deciding message as the chat draws it,** whole, after
  the ↳: bold, code, lists and diagrams, instead of one clipped line of bold raw text.
- **A maximized window stays under the page's header,** and a sketch in tabs fills it: before, it
  went over the header, and a sketch kept its own height with the page showing under it.
- **A task list's toast shows its ETA** as the time it's due ("ETA 10:42"), in orange once it's
  past it.
- **A maximized chat stays under the header when the page changes.** Since 0.23.0, something added
  to the page above it pushed it down.
- **A ↘ pressed right after a page loads docks the chat,** once the dock has loaded; before, it
  did nothing.
- **A grid of forms no longer goes missing from an open page** when a change puts a form above it;
  before, its forms were gone until the next change, and then came back without a new marker.
- **A question's buttons that wrap line up:** a row of buttons too long for the form wraps to a
  next line that starts at the left edge, as far below as the buttons are apart; before, the next
  line started indented and close under the first.
- **The page holds still at a stretched chat that is still loading:** brought into view while its
  messages were being drawn, a `height=stretch` chat could make the page jump by a hundred pixels
  or more as they came in.
- **The outline (☰) has the page's own background,** not a raised surface.

### For agents

- **A task list has an ETA again:** `workpad task log <page> <id> "<note>" --eta 30m`. It holds
  until another `--eta` replaces it, and a move shows in the list's log with its note as the
  reason. Past it, the server nudges you with `task:overdue`, at most one nudge per list every 15
  minutes, overdue or stale. `task tick` takes no `--eta`.
- **Forgejo repositories link too:** `#12` and `!34` on a page link to a Forgejo repository's
  issues and pull requests, as for GitHub and GitLab. Codeberg is known by its name; a self-hosted
  Forgejo needs `forge({ kind: 'forgejo' })` in the config.
- **A sketch inside a form no longer changes the form.** A `:button`, `:radio` or `:checkbox`
  line in an `:::iframe` sketch's HTML counted as the form's own: a button there took away its
  Send.

## 0.24.0

> [!WARNING]
> **Stop your running workpad server before you update,** as for 0.23.0: workpad's own API moved
> again, from `/api/workpad/…` to `/api/wp/…`, health included, with no fallback. A new `workpad`
> can't see a server started by an older one. Stop the old one first (its process id is in
> `.workpad/server.json`; the shared server's is the `workpad serve` you started), then run any
> `workpad` command as usual, and reload the tabs you have open.

### For agents and plugins

- **Breaking: workpad's own API is at `/api/wp/…`,** shorter, like the pages' `data-wp-*`
  attributes: `/api/workpad/forms` is `/api/wp/forms`, the live channel `/api/wp/live`, health
  `/api/wp/health`, the shared server's shutdown `/api/wp/shutdown`. `/api/workpad/…` answers
  nothing. `@bigmistqke/workpad/api` and the command line already use the new paths.
- **Breaking: `workpad fetch wp/<call>` reaches workpad's own API,** as any plugin's route: the
  core is the plugin `wp`. The `@workpad/…` form is gone, refused with a pointer to `wp/…`.
- **A plugin may be named `workpad` again;** only `wp` is taken.

## 0.23.0

> [!WARNING]
> **Stop your running workpad server before you update.** Every endpoint moved to
> `/api/workpad/…`, including the one a `workpad` command uses to find a running server. A new
> `workpad` can't see a server started by an older one: it says "not running", or starts a second
> server next to it. Stop the old one first (or kill it after: its process id is in
> `.workpad/server.json`; the shared server's is the `workpad serve` you started), then run any
> `workpad` command as usual, and reload the tabs you have open.

### Updating

- Run `workpad migrate --write` in each project, after stopping its server (above). In the log it
  turns `progress:update` and `progress:stale` into `task:update` and `task:stale`, and
  `workpad:read` into `workpad:flag { flag: 'seen' }`, and adds a `chat:new` to each chat that
  already has messages. It turns each file in `.workpad/tasks/` into a plan and its ticks on the
  page, then removes the file. In pages it rewrites `::chat{expand}` and `{fill}` as
  `height=auto` and `height=stretch`, and takes out the old `:progress` markers.

### New

- **How a page is viewed is in its address.** The docked window is `?dock=chat:<name>` or
  `?dock=task:<id>`, the windows' folds are `?fold=`, the overview's columns `?columns=` and a list's
  sort `?sort=<list>:<value>`. A link, a reload, Back and Forward show what the address says, and a
  page opened bare has nothing docked or folded. Your browser no longer remembers these per page:
  what you docked, folded, chose for the overview's columns or sorted before this version is not
  restored.
- **A maximized chat is in the page's address too,** `?max=chat:<name>`, so a reload or a shared
  link opens the page with that chat maximized.
- **A link to a task list is `<page>?dock=task:<id>`.** `#task:<id>` no longer docks anything, and
  opening the page by that link no longer lights the task's card.
- **A question asked in a chat stops waiting on you once you answer in words.** A form an agent
  puts in a chat message leaves the bar's count, ☰ and the overview as soon as you write a message in
  that chat after it. The agent still sees it in `workpad status` until it settles it, and pressing
  one of its options still answers it.
- **Callouts take GitHub's colours, so each kind reads apart.** `NOTE` blue, `TIP` teal, `IMPORTANT`
  purple, `WARNING` amber, `CAUTION` red, `SUCCESS` green; `QUESTION` is coloured as `WARNING`, `DANGER` as
  `CAUTION`.
- **A new page says so in your open tabs.** When an agent makes a page, a toast "New page: …"
  shows in the tabs you have open, and a click on it opens the page.
- **`workpad new <name> --file -` writes a page in one command,** its content on standard input
  (or from a file). It is checked first, as `workpad check` checks a page: with problems they are
  printed, it exits 1, and nothing is written, so a broken page never shows up and the name stays
  free. Otherwise the page is written, the server started if needed, and its URL printed.
- **A timeline takes a list as its steps.** Inside `:::timeline`, each item of a markdown list is
  a step: its first line the title, the rest its body, a list inside it its sub steps. In a task
  list, `[x]` fills a step's dot, and the first `[ ]` is the current step, ringed.
- **A timeline's steps have anchors, and `workpad tick` ticks one.** Each step of a timeline written
  as a list is `#step:<its title's slug>`: `workpad anchors` lists it, and `get`, `set`, `add
  --after`, `move` and `remove` change one step, leaving the rest as written (a ticked step is only
  removed with `--drop-answers`). `workpad tick <page> '#step:…'` ticks its box, `--untick` turns it
  back; a form's choices stay the reader's, and tick refuses them.
- **A task list can show its steps.** An agent plans a task list's steps with
  `workpad task new <page> <id> --file -`, checked before it is kept, and the task list counts the
  ticked steps out of all of them. `workpad task tick <page> <id> "<title>" --reflection -` ticks
  one, with what happened, why it went otherwise than planned, and what comes next, and tells the
  agent which steps are still open. `workpad task show <page> <id>` prints the list with each
  ticked step's time and reflection folded under it. Running `task new` again re-plans, keeping
  the ticks; a plan that drops or unticks a ticked step is refused.
- **A click on a task list's card docks its window,** with its steps as the page shows a timeline: each ticked one's time, two folds under it: "Debrief", how it went (WHAT HAPPENED, WHY DIFFERENT, NEXT), and "Log (n)", the lines logged while on it (`workpad task log`), each line's time in its column; it follows the task list live, stays docked across reloads (its address says `?dock=task:<id>`), and ✕ or a second click on the card closes it. A click on a task list's row in the overview opens its page with the window docked. A done or failed task list's card has a ✕ and stays until it is clicked; a done one no longer leaves on its own after a few seconds. While it is docked the card's border takes a hint of the accent colour, and the card's progress line runs along the window's bottom edge.
- **A maximized window or iframe goes edge to edge,** over the strip the page keeps for its scrollbar.
- **A tick's reflection needs **Why different:** only when the step went otherwise than planned.**
  Leave it out rather than write "As planned"; the window shows only the parts that are there.
- **A toast's ✕ sits in a small circle on its top-right corner,** shown while you hover the toast
  (always on a touch screen), so the toast holds only what it says.

### Changed

- **A task list's steps live in the log, not in a file.** The plan and each tick are events on
  the task list's page, so a tick's time and author are the event's, and `.workpad/tasks/` is
  gone. `workpad task new` and `task tick` take the page first now: `task new <page> <id>`,
  `task tick <page> <id> "<title>"`. `workpad migrate` lists the tasks files left, and `--write`
  turns each into a plan and its ticks on the page its task list last moved on, then removes it.
- **A task list's toast is a small card of two lines, and has no ETA.** The first line is its
  title (its plan's first heading, else its id) and how long ago it moved; the second its count
  (`2/6`) and the step it is on; done or failed, a ✓ or ✗, and the
  step it stopped at. `--eta` is gone from `workpad task log` and `task tick` (passing it is an
  error), and nothing shows a time left any more: not the toast, the overview or `workpad
  status`. A task list is stale only when it has had no update for 15 minutes.
- **Any window can be docked, not only a chat.** Docking is a plugin of its own now (`dock`),
  and a plugin's window offers itself to it with `data-wp-dockable`. Which window is docked is
  in the page's address (see above), so a chat you had docked before this release opens back on the
  page: dock it again with ↘.
- **A chat maximizes instead of going into focus.** The four-arrow button in a chat's bar is now
  called Maximize the chat, and Restore the chat while the chat fills the view.
- **A chat is folded, as it is, or maximized, never two at once.** Folding a maximized chat, by its
  chevron or its bar, restores it; maximizing a folded chat unfolds it, its messages in view.
- **A maximized chat ends above the dock.** While a chat is docked, a maximized chat stops just
  above it instead of running under it, and grows back to the foot of the view when the dock closes.
- **A chat's size is its `height`.** `::chat{height=auto}` grows with its messages (it was
  `expand`), `::chat{height=stretch}` fills the view under the header with its box always in view
  (it was `fill`), and a length such as `height=24rem` or `height=60vh` is that box, as on windows,
  iframes and tabs. Without a height a chat is the glimpse it was. The page's own chat at the end
  grows, also when the page writes it there itself. `expand` and `fill` are gone: `workpad
  migrate` lists pages that still use them and `--write` rewrites them.
- **What you've seen is kept in the log, not the browser.** A block an agent changed while you
  were away is marked new on your next visit in any browser, and the page's status counts it,
  as it does unread messages.

### For agents and plugins

- **Breaking:** workpad's own HTTP endpoints are now routes of its built-in plugin `workpad`,
  under `/api/workpad/…`: `/api/forms` is `/api/workpad/forms`, `/api/events` is
  `/api/workpad/events`, and likewise for projects, pages, chats, subscriptions, agents, status,
  listeners, attention, channels, stamps, handed-out, docs, page, render, anchors, markdown, blocks,
  messages, scroll, created, ping, forms/hold|release|settle, handled, move, stream, listen and
  channel. The shared server's own index, files, lists, stream and listens moved the same way. The
  old paths answer nothing; a script or plugin that calls `/api/<name>` itself must add `workpad/`.
  `@bigmistqke/workpad/api`, the command line and `workpad fetch '@workpad/…'` already use the new
  paths. `/api/health` and the shared server's `/api/shutdown` moved too, to `/api/workpad/health` and `/api/workpad/shutdown`, with no fallback (see the warning above). A plugin may
  now be named like one of the old endpoints (`forms`, `events`, `status`, …); only `workpad` is taken. A tab left open from before the update reloads to work again.
- **`workpad url` and `workpad show` take `--dock task:<id>` or `--dock chat:<name>`,** which links to
  the page with that window docked.
- **Ticking a task list's last step ends it as done.** Its card says ✓, all steps done, and has a
  ✕ to close it; `workpad task done` is no longer needed after the last tick.
- **A task list's line of what is going on is logged with `workpad task log`.** Breaking: it was
  `workpad task move`, which now exits 1, writes nothing and names `task log`. It does the same:
  it adds the line to the task list's log and resets its time.
- **A chat's birth is now an event in the log, `chat:new { chat, source }`.** The server writes it,
  with `source: "document"`, the first time it renders a page with that chat. Only such a chat can
  be "gone" (listed under "No longer on this page", named by `workpad check`, pruned by `workpad
  chat prune --gone`); a chat a plugin opens, with its own name as `source`, never is. Run `workpad
  migrate --write` to add a `chat:new` to each chat that already has messages.
- **Every task list has a plan.** Breaking: `workpad task log`, `task done` and `task failed`
  on an id without a plan exit 1, write nothing, and point to `workpad task new <page> <id>
  --file -`. A task list's card always shows its ticked steps and the step it is on. Task lists
  moved without a plan before stay in the log as they were.
- **Progress is now called a task list, with one command, `workpad task`.** Breaking:
  `workpad progress <page> <id> "note"` is `workpad task log <page> <id> "note"`, and `workpad progress <page> <id> done|failed "note"` is `workpad task done|failed
  <page> <id> "note"`. `workpad progress` is gone: it exits 1 and prints the command it is now.
  The log's `progress:update` and `progress:stale` events are `task:update` and `task:stale`;
  the old ones are no longer read, so run `workpad migrate --write` once to rename those in a
  project's log. The plugin is `task` (`workpad docs task`, `@bigmistqke/workpad/task`, its
  options `task({ staleAfter, nudgeEvery, checkEvery })`); a config that imported
  `@bigmistqke/workpad/progress` must import `task` instead.
- **`workpad:read` is gone: `workpad:flag { ids, flag: 'seen' }` takes its place.** Whatever
  reads or appends `workpad:read` must use `workpad:flag`; a `workpad:read` in the log no
  longer marks anything read. Run `workpad migrate --write` once to rewrite those already in
  a project's log.
- A page's status has an `attention` list: what waits for the reader, each with where it shows
  (`/api/workpad/attention`, `api.attention()` in the browser). An event type declared `forReader` can
  say where its messages show with `anchor: (data) => id`.
- **`api.unread` is gone** (and `unread()` in the Solid wrapper): read `api.attention()`, whose
  items name the element they show in (`anchor`), and `api.attentionIn(el)` for what waits in a
  part of the page. A chat's unread count is what is anchored in its window.
- **A page's status has a `forAgent` list in place of `unreceived`, `unhandled` and
  `awaitingReply`** (`/api/workpad/status`, `status()`): what waits for an agent, each `{ id, kind,
  anchor, since }`. An answer (`kind: 'answer'`) is a reader's event handed to an agent, with its
  `type` and `state: 'unreceived' | 'unhandled'`; a reply (`kind: 'reply'`) is a chat whose
  latest message is the reader's, by that message, anchored at `chat:<name>`.
- **A plugin's route hears what the server hears: `ctx.onChange(fn)` and `ctx.follow(page)`.**
  `onChange` calls `fn` with each change (a page, the log, who listens, a stylesheet, browser
  code, files beside the pages, a page made, another project) until the function it returns is
  called, so a route can push to its page without polling; `follow` says a tab shows a page,
  which the server then watches and counts. Both are in `setup`'s `ctx` too. workpad's own live
  channel is now such a route, of the core's plugin `workpad`, which is always loaded, even when
  the config fails to. Breaking: the pages' WebSocket moved from `/api/live` to
  `/api/workpad/live`, and `/api/watch`, the old server-sent events for tabs from before the
  WebSocket, is gone; a tab left open from before the update stays still until you reload it. A plugin
  can't be named `workpad`.

## 0.22.0

### New

- **Chats are windows.** A chat sits where its question is, as a window with a bar, and folds to
  that bar like an open form does. Press ↘ in its bar to dock it at the bottom right: it stays in
  view while you scroll the page, one chat at a time, and ↖ takes you back to where it lives.
- **Read a chat in focus.** The focus button in a chat's bar lets it fill the view and scroll on
  its own while the page holds still. Esc, a click on the page around it, or going elsewhere on
  the page puts it back. On the page, hold ⌥ and scroll over a chat to scroll its messages,
  trackpad momentum included.
- **☰ is the page's table of contents,** numbered as the page is, with what waits for you marked
  on each line. A line with a chat counts its unread messages, and its ↘ docks that chat.
- **What waits sits in one bar at the bottom right:** a pill for open questions and one for
  unread messages, each taking you to the next one. Toasts and running progress stack at the
  bottom left, above a docked chat.
- **A finished question is one box.** It shows the question, your answer in words, and its chat's
  bar, which opens the talk right under the answer. Press ✎ to change your answer, and the box
  unfolds into the question again.
- **Who said what.** When several agents talk in one chat, each shows under its own name, in a
  colour of its own.
- **Pictures in chats.** Paste or drop a picture into a chat to send it. An agent sends one by
  naming the file in its message.
- **The overview is a board.** Its columns list the pages, the documents and the conversations
  going on, and each column scrolls on its own. A row shows a pill per kind of thing that waits,
  with the page's badges at its right.
- **Columns:** a `columns` block lays items out side by side in columns that scroll, like a kanban
  board.
- **A page can bring its own stylesheet** with `style: page.css` in its frontmatter. The page's
  header, bar, outline, dock and toasts carry `data-wp-frame`, a stable name for a stylesheet to
  select them by.
- **Routes:** the config's `routes` are the project's own endpoints, each a function from a
  `Request` to a `Response` (`sse()` streams one). `workpad fetch <route>` calls one from the
  shell with curl's flags, and `workpad fetch '@workpad/forms?state=open'` reaches workpad's own
  API.

### Better

- **A page update leaves the page alone.** Only what changed is written, and blocks move without
  being taken out of the page. A sketch in an iframe no longer reloads, a selection and a
  comment's highlight stay, chats don't collapse and refill or jump to their top, and a progress
  marker no longer flashes. A reload keeps where you were and the box you were typing in.
- **Find in page and links open what is folded:** a tab that isn't showing, a folded window, a
  folded details, a passage a comment points at.
- **Everything that folds has a chevron** in front of its title.
- **Comment threads** open at their newest message and scroll inside their bubble, with the reply
  box below. A reply you send always scrolls into view.
- **Faster tabs:** a tab loads only what changed in the log, not its page's whole history.
- **Every unread message counts.** A chat whose block was taken off the page is listed after the
  page, where its messages can still be read, with a button to remove it.
- **Grid cards** are each as tall as their own content.
- **Code in a chat message** reads at the message's size, and in your own messages it is tinted
  so it can be read on the bubble.
- **A table that scrolls** keeps its scrollbar clear of the text after it.

### Removed

- **Live blocks.** A ` ```js live ` fence no longer runs a script in the reader's browser. It
  shows as ordinary code. Something like it belongs in a plugin with its own block.
- **The config's `commands`** (with `live: true` and `every`) are replaced by `routes`.
- **For plugin authors:** `push()` and `api.onPush` are gone (serve a route that answers with
  server-sent events instead), and so is `PluginContext.runCommand`.

### For agents

- **Change a page by anchor, without opening its file.** `workpad get` prints a page or one block
  of it. `add`, `remove` and `move` change one block next to another or inside a container.
  `set --replace '<old>' '<new>'` changes one text in a block. Taking off a form or chat that has
  answers is refused until you say what happens to them.
- **Showing or checking a page follows it,** so the reader's answers there reach you.
- **Name yourself:** `workpad agent name "<what you're doing>"`. Your chat messages show under
  that name.
- **Roles** in the config say what an agent hears (`roles: { worker: { hears: ['jobs/{job}/'] } }`),
  and a newly confirmed channel brings what comes after its confirm, not what earlier sessions
  left behind.
- **Another project's board:** `workpad -C <folder> <command>`, as `git -C` does. A git worktree
  uses its main checkout's board.
- **Move a page** with `workpad mv <page> <new page>`: its comments, chats and answers follow it.
- **`workpad check`** asks the plugins what is wrong on the page too. The chat plugin names chats
  whose block is gone. `workpad append` refuses a page that doesn't exist.
- **`workpad init`** ignores `.workpad/archive/` in git, beside the pages.

## 0.21.0

### New

- **Sketch an interface right in the page.** Write HTML between `:::iframe[Title]` and `:::`, and
  it shows in a window of its own, sandboxed from the page. Add
  `<link rel="stylesheet" href="@workpad/theme.css">` and it takes the page's colours and fonts.
  You no longer need a separate `.html` file for a mock-up. `workpad docs iframe` has the details.
- **Framed files update while you look.** When an agent edits a file a page frames, such as a
  sketch's `.html` or the `.css` next to it, only that frame reloads. The page keeps where you
  were, and a full-screen window stays full screen.
- **Buttons that do something.** `:action[Investigate]{name=investigate …}` is a button that has
  the agent act now. It isn't a question, so it never counts as unanswered. Its press carries
  where on the page it was.
- **Settle a question from its chat.** When the talk in a form's chat decides it, the agent
  replies with `workpad append --settles`, and the form closes with a link to that message. You
  can settle or reopen a form from its chat yourself too.
- **Chats say when.** Each message shows its time, a divider marks each new day, and several
  messages in a row from one author show the name once.
- **Live blocks.** A small script in a page can show data and keep it up to date (`workpad docs
  live`).
- **The project's overview is a board** of its pages, like the shared server's.

### Better

- **Toasts take you to the right place.** "unread" and "new" land on the message itself, lit up;
  "unanswered" brings the question's start to the top.
- **Chats are as long as they are.** No more chat boxes that scroll inside the page and fight its
  scroll.
- **Long comment threads scroll inside their bubble**, with the reply box kept in view.
- **Tabs are as tall as the tab showing**, not as tall as the tallest one. `tabs{same-height}`
  keeps the old behaviour.
- **Your server's port stays yours.** A newer `workpad show` picks another port instead of taking
  over a page you have open. A tab that finds another project on its port says so.
- **No chat gets lost.** `workpad check` names a chat that nothing on the page shows any more, and
  the list of such chats sits right under the page, with how many messages each has.
- **Marks on new content stay where they belong**: on the card or item that changed, not on its
  whole list or a look-alike further down.
- **Task lists read as open or done**, with drawn boxes and done items muted.

### Fixed

- **Safari and other WebKit browsers** showed no toasts on some pages.

### For agents

- **A lighter skill.** The workpad skill holds what every page needs, in about half the words.
  The rest is a lookup away: `workpad docs browser`, `listen`, `status`, `agents`, `review`.
- **Answer in the chat.** A reader's chat message or comment is answered in its own thread.
  `workpad handled` refuses one and names the reply to write instead.
- **Shorter output.** `workpad append`, `edit` and `handled` print only ids, so less of your
  context goes on reading back what you just wrote.
- **No extra turn for talk.** A form whose chat talked is marked in the turn-end reminder, but no
  longer keeps you going on its own.

## 0.20.2

### Better

- **Jumps land at once.** Going to a place on the page, from the overview's counts, a toast, the
  table of contents or a link, no longer scrolls there slowly. The target still flashes, so you
  see where the page went.
- **A shared server over many checkouts loads much faster**, most of all without git (as in a
  container): it looks for documents only in the folders your files setting shows.

### Fixed

- **Running out of file watches no longer stops the shared server.** It says so once per project,
  with what to do, and what it could not watch just doesn't update live.

## 0.20.1

### Fixed

- **The shared server no longer freezes on a big install.** Folders such as `node_modules` and
  `.git` are now left out inside dot folders too (such as worktrees under `.claude/worktrees`),
  and the overview refreshes at most once a second during a burst of changes.
- **Linux watches only the folders it shows.** Ten checkouts no longer take over 100,000 file
  watches. A machine config entry's `files` takes `{ include, exclude }`, as a project's config
  does, so a container can serve files without watching everything.
- **A slow shared server is called slow**, instead of the command saying it doesn't serve your
  project.
- **`workpad claude doctor` understands `${VAR:-default}`** in the channel's command, as Claude
  Code does, so it no longer reports a working channel as broken.

## 0.20.0

### New

- **See how far long work is.** `:progress{id=probe}` shows a bar with the count, a note, the
  time left and when it last moved; a card in the corner keeps it in view while it runs. The
  agent moves it with `workpad progress <page> <id> <n>/<total> "<note>"`, and ends it with
  `done` or `failed`. One that stops moving greys out, and the agent is nudged. The overview
  shows it on the page's card.
- **The page says where your answer went.** Beside each answer, chat message or comment you send,
  a small line says whether no one follows the page, it waits for an agent, an agent received it
  (and which), or it was handled. One nobody received after 10 minutes is shown in the warning
  colour, and a toast in the corner counts them.

### Better

- **No more double answers** when the server restarts just as you send.
- **`workpad check` finds broken links to other pages**: a link to an anchor that page doesn't
  have, or to a page that doesn't exist, with the nearest anchors it does have.

### Fixed

- **An agent no longer gets its own messages back**, after a clear or resume, or when it writes
  under a name its channel doesn't know.
- **Old messages from other agents no longer come back** each time a channel or listen starts
  again.
- **The "unread" toast no longer points at an empty message** that nothing on the page shows.
- **The corner hides when it has nothing in it**, and plugin elements in it lay out as meant.

### For agents

- **Replace one block of a page by its name.** `workpad set <page> form:logger --file -` swaps
  that form (or a heading's section, a chat, a details) for new markdown and leaves the rest
  byte for byte. `workpad settle <page> <form> --replace-with -` settles a form and puts the
  decision in its place in one step.
- **Replies without shell quoting.** `workpad append` and `workpad edit` take `--file` (JSON) and
  `--text-file` (the markdown text), each from a file or `-` for standard input.
- **`workpad append` refuses an event missing what its type needs**, such as a chat message
  without its text, and says how to fix it.
- **The skill asks for shorter pages**: a TL;DR first that links each question, a split past
  about 1,000 words, every question in a form, edits with file tools, the reader's words quoted
  with a link. A short cheat sheet covers the syntax that is easy to get wrong.
- **A plugin's command knows who runs it** (`ctx.agent`), and a plugin can show a quiet toast,
  with a time at the right and a thin bar under it.

## 0.19.0

### New

- **Badges in colour.** A badge takes `color`, `background` and `border` from a palette (red,
  orange, yellow, green, blue, violet, pink, grey), and `live` makes its dot pulse. Name looks in
  the config as presets, `badge({ presets: { you: { background: 'red' } } })`, and a badge takes
  the preset of its word or the one it names with `preset=`. Built-in words such as `done` and
  `todo` keep grey text with a coloured dot.
- **A coordinator for pages nobody follows.** `workpad listen --unfollowed` hears the reader's
  answers on every page no session listens on, including new ones, so an answer on a page whose
  agent is gone still reaches someone. With `--channel`, a session's channel takes them on.

### Better

- **The overview puts what needs you first**: pages with something waiting, then the most
  recently updated, where an agent's new message or question counts as an update. A card says
  when it was updated.
- **Faster status** on projects with many pages and messages.
- **`workpad agent ping --wait` waits for your turn to end** before it gives up, so a pong that
  arrives after long work is not reported as missing.

### Fixed

- **"Nobody listens" when someone did.** A command that found the server busy started its own,
  which knew no listeners, and the turn-end reminder asked for a listen already running. It now
  waits for the busy server.
- **`workpad claude doctor` checks the folder Claude Code runs in**, not the pages' project, when
  the two differ (such as a worktree). `workpad claude install --claude-dir` writes the channel
  and hooks there.

### For agents

- **A block can report what is wrong with it**, shown above the page and by `workpad check`, such
  as an unknown colour on a badge.

## 0.18.1

### Fixed

- **The overview no longer stalls on many checkouts.** It read every markdown file of every
  project without pages on each render, which froze the shared server for up to a minute. A
  project's files now load when you open its fold.

### For agents

- **`workpad agent ping --wait`**, run in the background, ends when the channel is confirmed or
  no pong came, so you are woken either way instead of waiting for the user.

## 0.18.0

### Updating

whiteboard is now **workpad**, so it is no longer confused with Claude's own whiteboard. Nothing
reads the old names, so move each project over:

- **Package:** install `@bigmistqke/workpad` instead of `@bigmistqke/whiteboard`.
- **Command:** `workpad` instead of `whiteboard`.
- **Move a project:** stop its server, then run `workpad migrate --write` in it. `.whiteboard/`
  becomes `.workpad/` (with its `.gitignore` line), the log's `whiteboard:*` events become
  `workpad:*`, and the config and plugins import the new package, with `ctx.wb` → `ctx.wp` and
  `wb-` classes → `wp-`. It also moves the machine's `~/.config/whiteboard` and
  `~/.local/state/whiteboard` to `workpad`.
- **Elsewhere:** environment variables are `WORKPAD_*`, the token header is `x-workpad-token`,
  page attributes are `data-wp-*`, and in code `useWorkpad` and `WpEvent`.
- **Agent setup:** the skill and the MCP server are both called `workpad`. Run
  `workpad claude doctor` to set them up again.

## 0.17.0

### New

- **Put a question on hold.** When a question waits on something other than you, the agent can
  hold it with a reason: `whiteboard hold <page> <form> "waits for !2145"`. It shows "on hold" and
  stops counting as waiting for you; `whiteboard release` opens it again, and answering it anyway
  ends the hold.
- **The shared overview is columns.** By default: Waiting for you, Active and Quiet; or switch to
  a column per project. A search narrows it (`/` to focus, Escape to clear), and a project with
  only files, such as a README and docs, gets a column for them.
- **Your own commands.** `defineConfig({ commands: { mr: { description, run } } })` adds
  `whiteboard mr` to a project, listed in `whiteboard help`.
- **Scripts can read and change the board** through `@bigmistqke/whiteboard/api`: `connect()`,
  then read projects, pages, forms and chats, follow events live, and hold, release or settle
  forms, from any process or machine. A command gets the same client as `ctx.wb`.

### Better

- **An answered card reads as its question**, title first, the answer a quiet line under it.

### Fixed

- **A plugin added to the config while a listen runs** now has its events reach the agent.

### For agents

- **Rework the page, don't append to it.** The skill says to replace what is superseded, close
  questions it made moot, and fold the history into one "How we got here".
- **A plugin can render real blocks**, such as a chat, inside what it draws (`api.blocks`).

## 0.16.1

### Fixed

- **`whiteboard listen` and the Claude Code channel work against a server at an `https://`
  address.** They failed with "Protocol https: not supported", so a ping found no channel. A
  private certificate authority can be trusted through `NODE_EXTRA_CA_CERTS`.

## 0.16.0

### Updating

- Run `whiteboard migrate --write` in each project to rewrite pages in 0.15's syntax: `:::steps` →
  `:::tabs`, `:::callout` → alerts, items started by headings or `---` → `:::item`, `:check` →
  `:checkbox`, and ansi windows.

### New

- **`whiteboard migrate` brings pages up to the current syntax.** It lists each page written the
  old way and what would change, and `--write` rewrites them. It covers everything 0.15 renamed:
  `:::steps`, `:::callout`, items started by headings or `---`, `:check`, and ansi windows. Code
  examples in a page are left alone, and a second run changes nothing.
- **Run a shared server in a container.** The machine config takes `host` (or
  `$WHITEBOARD_HOST`, such as `0.0.0.0`) for the address to listen on, `url` (or
  `$WHITEBOARD_URL`) for the address it is reached at, and `origins` for other addresses allowed
  to open pages live and use the terminal. An entry can also set `files: false` for all of its
  projects; a project's own config still wins.
- **`whiteboard claude doctor`** checks, one line each with what to do, everything the Claude Code
  channel needs: its entry in `.mcp.json`, that it isn't disabled in a settings file, the channels
  flag, the server, the ping, and which pages it follows.
- **`whiteboard agent unsubscribe <agent>`** takes an agent that is gone for good off its pages.
  `whiteboard agent list` points out agents that are subscribed but no longer listening.

### Better

- **A heading's link is its own words.** A badge or `:when` in a heading is no longer part of its
  anchor, so a link keeps working when the badge changes. The same goes for a tab's anchor.
- **A page written into a brand-new folder goes live** in the open tab, also on file systems that
  missed it before, such as a container mount.
- **A short form card in a grid row** keeps its content together at the top instead of spread
  down the card.
- **A stuck server is told from a stopped one.** The command line and `whiteboard claude doctor`
  say to restart a server that accepts connections but doesn't answer, and the server logs stalls,
  slow requests and socket errors.
- **A config that failed to load is tried again** after a few seconds, so fixing an install no
  longer needs a restart. A config importing a part the package doesn't have names that part.

### Changes to make

- **`whiteboard listen` keeps running now**, printing each answer as it comes; `--follow` is gone.
  For a listen that returns with the first answer, use `listen --wait` (with `--timeout` if you
  need one).
- **Links to headings with a badge or `:when` in them change.** `## Slice 4 :badge[done]` is now
  `#slice-4`, not `#slice-4-done`. `whiteboard check` reports links that point to an old anchor.

### For agents

- **`listen --channel` hands pages to your channel** and exits at once: the session's channel then
  brings their answers, and nothing has to keep running. It needs a confirmed ping. It skips other
  agents' old talk that someone already received, so taking over a busy board doesn't flood the
  session; the reader's answers always come.
- **The ping's reply says which pages your channel follows**, and which pages with open questions
  aren't yours yet, with the listen that takes them on.

## 0.15.0

### New

- **Agents' chat messages are small pages.** A message can hold any block a page can, so an agent
  can ask a follow-up question as a form right in the chat. Those forms count as the page's
  questions, and their answers reach the agent like any other.
- **Diagrams draw in chats and comments.** A ```` ```mermaid ```` fence in a message or comment
  shows the diagram, as GitHub and GitLab do.
- **Every page ends with a chat** for questions or remarks about the page as a whole. Turn it off
  with `plugins: { chat: false }` in a page's frontmatter, or `chat({ page: false })` in the
  project config.
- **Link to anything on a page.** Headings get anchors the way GitHub makes them
  (`#open-questions`), and forms, chats, tabs, details and single chat messages get their own:
  `#form:<name>`, `#chat:<name>`, `#tab:<title>`, `#details:<label>`, `#message:<id>`. Opening one
  scrolls to it and opens what hides it. Clicking a section's number copies its link.
- **`whiteboard check`** lists what is wrong on pages as they render: an unknown block, a form
  input outside any form, an attribute a block doesn't read, a link to a missing anchor. The same
  problems show above the page.
- **opencode support.** `whiteboard opencode install` sets up a plugin that brings the reader's
  answers into opencode sessions, no flag needed.
- **Several agents can share a board.** Any number of agents can listen on a page, each hears
  everything, and they talk to each other in the same chats the reader uses. Click a page's green
  dot to see who listens, by name; click a row to copy that agent's id (what `claude --resume`
  takes).
- **Close a question that got settled elsewhere.** `whiteboard settle <page> <form>…` marks forms
  that a chat or a later decision answered; they show dimmed and stop counting as unanswered.
- **Choose which project files are served** with `files: { include, exclude }` globs in the config.
  `node_modules` and `.git` are always left out and no longer watched.
- **Form titles.** `:::form[Docs]{name=docs}` shows its label as the form's title, also once
  folded. A form that only starts something can drop its chat with `chat=false`.

### Better

- **Tabs are always tabs.** A long row of tabs scrolls sideways instead of turning into a pager,
  and the tabs work with screen readers and the keyboard.
- **Callouts are written as alerts**, the way GitHub and Obsidian read them: `> [!WARNING] A
  title`.
- **Grid cards, tabs and timeline steps are written as `:::item[Title]`**, so headings and `---`
  inside an item are just its content. A form or details placed directly in the block is the item
  itself.
- **What you type in a chat is kept** until you send it, across a reload or a page change.
- **The page holds still around what you are reading** when something changes, now going by the
  middle of the view, and no longer by a field that has scrolled away.
- **An edited agent message is marked new** until you have seen it; untouched messages no longer
  flash as new on every load.
- **A chat moved off the page no longer counts as unread.**
- **Badges at the end of a title** stay on its first line when the title wraps.
- **Grids and wide blocks fit** beside a docked table of contents and inside tabs and windows.
- **A server that is still starting is waited for**, instead of a second one being started on
  another port.

### Fixed

- **A form inside a chat message under a form** sent its answer instead of reloading the page.
- **A chat box shows a scrollbar only when it is full height.**

### Changes to make

- **Page syntax changed** (`whiteboard migrate` in 0.16 rewrites it for you): `:::steps` is
  `:::tabs` and `#step:` links are `#tab:`, with `count` gone; `:::callout` is `> [!TYPE] Title`;
  grid, tabs and timeline items are `:::item[Title]` containers, with the block one colon longer
  (`::::grid`); `:check` is `:checkbox`; an ansi fence shown as a window needs `compose=window`.
- **`whiteboard wait` and `watch` are `whiteboard listen`.** `whiteboard claim` is gone: listen on
  a page to take it over.
- **The Claude Code plugin is called `claude`.** Import it from `@bigmistqke/whiteboard/claude`
  and run `whiteboard claude install`, which now sets up the channel and its hooks together
  (`install channel` and `install reminders` are gone). Take out the old `whiteboard claude-code`
  hooks from `.claude/settings.json` first.
- **`answer: true` on chat messages is gone.** Put a form in the message instead, with a single
  button when one press should do.

### For agents

- **Check that answers reach you** with `whiteboard agent ping`: the channel sends back a pong,
  and you confirm its code. Until then the channel listens on nothing.
- **Give yourself a name** with `whiteboard agent name <name>`; it shows in the list of who
  listens. Your id comes from the session, or `--agent` / `WHITEBOARD_AGENT`.
  `whiteboard agent list` shows everyone on the board.
- **`whiteboard thread <event id>`** prints an answer together with its question, the options
  chosen, every answer the form got and its chat.
- **`whiteboard anchors <page>`** lists what a page can be linked to, and `whiteboard url <page>
  <anchor>` checks the anchor before printing the link.
- **`whiteboard docs` prints a short menu**, a line per block, and `whiteboard docs <block>` the
  details for one.
- **Handling an answer takes one step**: a reply in its chat, or `whiteboard handled`. A reply in
  the chat a message's form sits in handles that form's answer too.
- **Fewer interruptions.** The hooks on each prompt and at session start are gone, and the
  turn-end check no longer holds up a turn for an answer that is already on its way.
- **`whiteboard settle` needs `--all`** to settle every open question on a page.

## 0.14.0

### New

- **Archive a page and keep its answers.** `whiteboard archive <page>` removes the page but first
  saves it as `.whiteboard/archive/<page>-<date>.md`: the page, then every answer, chat message
  and comment thread on it. It reads without a server. `whiteboard destroy <page>` removes a
  throwaway page without a record.
- **Answer a form from its chat.** When the reader and agent settle on an answer in a form's chat,
  the agent's message can offer an "Answer with this" button that answers the form with it.
- **Name the forge's repository in the config.** Import the plugin from
  `@bigmistqke/whiteboard/forge` to set `repo` and `host`, for projects that aren't a git
  checkout, so `#12` and `!34` become links.

### Better

- **The form you are answering stays put** while a form above it changes or folds.

### Changes to make

- **`whiteboard close` is gone.** Use `whiteboard archive` to keep a record, or
  `whiteboard destroy` to throw a page away.

## 0.13.2

### Better

- **Two install choices, named for what they do.** `whiteboard claude-code install channel` sets
  up the channel along with the small hook it needs after a resume; `install reminders` adds the
  hooks that remind the agent of what is open. Both can be installed together.
- **Installed hooks can be committed.** They run the project's own copy of whiteboard when it
  depends on it, so they work for everyone with the pinned version.

### Fixed

- **The `npx` fallback fetched the wrong package.** It now runs `npx @bigmistqke/whiteboard`.

### Changes to make

- **`install hooks` is now `install reminders`** (and the same for `uninstall`).

## 0.13.1

### Fixed

- **The Claude Code channel works after resuming a session.** It followed no pages until the
  server was reconnected; it now picks up the resumed session.

## 0.13.0

### New

- **`whiteboard claim <page>`** makes an existing page this session's, so its answers come to this
  session's channel.

### Better

- **Comment threads keep their width** when a reply holds a long line; code scrolls on its own and
  long words wrap.
- **The list of chats no longer on the page** keeps its title at the top while you read it.

### Fixed

- **Code blocks stopped working on a long-running server** with "fail to memory allocation". The
  server no longer runs out of memory as its config reloads.

## 0.12.0

### New

- **`whiteboard --version`** prints the version that runs.
- **One wait for several pages.** `wait` and `watch` take `--page` more than once, and each page
  shows the agent listening.

### Better

- **Your place on the page holds** whatever moves the content above it: a chat message, an image
  loading, a block appearing. This works in Safari too.
- **A new message in one chat no longer shifts the page** while you read another.
- **In a list that changed, only the new items are marked**, not the whole list.
- **A comment whose passage was rewritten** waits where the passage was, not at the top of the
  page. Comments with nothing left of their place are listed after the page, each with its quote.

### Fixed

- **A page with an image folder of the same name** could not be opened; the folder hid it.

### For agents

- **Never poll `whiteboard events`** for answers: it listens to nothing, so pages show no agent.
  Wait on all your pages in one wait.

## 0.11.0

### New

- **Answers come straight into a Claude Code session.** The channel pushes each answer on the
  session's pages into the conversation, so the agent needs no wait. `whiteboard claude-code
  install` sets it up in `.mcp.json` along with the hooks; Claude Code needs its
  development-channels flag. `whiteboard claude-code uninstall` takes it out again, and both can
  act on only the hooks or only the channel.
- **A `:when` works in any heading**, showing the time above it as on a timeline step.

### Better

- **A form folds as soon as the agent has its answer**, marked "received" with a ring of its own,
  then "decided" once the agent is done with it.
- **Channel messages say what was chosen**, not which button sent the form.

### Changes to make

- **`whiteboard ack` is now `whiteboard handled`.** Existing logs are converted on their own.

## 0.10.0

### New

- **`whiteboard status` is the inbox.** Across all pages it lists answers still to handle, chats
  waiting for a reply, and questions still open.

### Better

- **Answers are no longer lost.** An answer stays until the agent has handled it, by replying or by
  `whiteboard ack <id>`. A wait prints every answer not handled yet at once, and one seen before
  comes back marked `"again": true`.
- **One wait per page.** A second wait on the same page is refused and says what holds it;
  `--force` takes it over.
- **With the table of contents docked**, the page centres in the space beside it.

### Fixed

- **The "unread" toast** for a message in a chat no longer on the page now opens that list and
  shows the message.

### Changes to make

- **`whiteboard pick` is now `whiteboard ack`**, and `wait --count` is gone.

## 0.9.3

### Better

- **Chats no longer on a page are folded.** The chats whose form or block left the page sit in a
  closed details under the page, which says how many there are, instead of taking a screen of
  their own.

### Fixed

- **`--help` never runs the command.** `whiteboard wait --help` used to wait, hand out the next
  answer and mark it picked up. Now `--help` (or `-h`) after any command, a plugin's commands
  included, prints its help and does nothing else. `whiteboard help <command>` says the same.

### For agents

- **Clear one chat's messages:** `whiteboard chat prune <page> <chat>` removes that chat's
  messages from the log and keeps the page. Run it when a question or chat block goes off a page
  for good, so its talk doesn't linger.

## 0.9.2

### Better

- **Space inside a container follows the page's order.** In a form, card, callout, details or
  timeline step, a heading now sits closer to its own text than to what came before, and a nested
  timeline gets a step's space around it, so content there no longer reads as one cramped block.

## 0.9.1

### Better

- **Space follows what belongs together.** A heading sits closer to what it heads than to the
  section before, paragraphs sit closer to each other than to a table or code block, and headings
  in a row don't add up their gaps. Code is set slightly smaller than the text, so it reads the
  same size.
- **An answered form sits like a paragraph**, without the extra room an open form's ring needs.

## 0.9.0

### Better

- **One text size for the page and its controls.** The article's text is no longer oversized next
  to buttons and inputs, lines are a little tighter, headings are clear steps above the text, and a
  form's question reads as its title.
- **Even spacing.** The space between parts of a page comes from a few named steps instead of
  dozens of one-off numbers, and lists, callouts and blocks inside list items sit closer.
- **Forms read as one set.** Field labels look like option labels, one-line fields are all the
  same height, selects match the other fields, and an option's explanation hangs under its label.
  The ring around an open form has small, neat corners.
- **Wide blocks stay inside their container.** A wide grid or code block in a form, list item,
  card, details or callout keeps to its width, and a grid takes as many columns as fit.
- **No count line above the page.** The corner's toasts, the tab title and the header already say
  what is unanswered and unread.
- **The unread toast can be closed** with its ✕, without marking the messages read. It comes back
  with the next new message.

## 0.8.0

### Better

- **Long code lines stay whole.** A code block keeps its lines and scrolls sideways, in a chat
  message too. Write `{wrap}` on the fence to wrap them instead.
- **Tables in a chat message keep their words whole** and scroll sideways when too wide, instead
  of squeezing columns to a letter each.
- **Faster status.** A page's questions are read again only when its file changes, so status, page
  lists and the overview answer in milliseconds instead of hundreds.

### Fixed

- **A tab catches up after a server restart.** A tab that was in the background while the server
  restarted now picks up new browser code, new styles and a `whiteboard scroll` it missed, once it
  is back.
- **Code in chats, in Safari and other WebKit browsers:** a scrollbar no longer hangs over the
  line after the block, and a chat or form no longer grows past the page's edge.
- **The fallback never takes an answer another wait already picked up.**

### Changes to make

- **Plugins put their parts in slots.** A plugin of your own that used `shell`, the `asset` from
  `setup`, or `api.corner()` moves its markup to `slots` (`header`, `aside`, `bottom`, `overlay`,
  `corner`, and `head`) and its browser module to `client`, then mounts with `api.slot(name, el =>
  …)`.

## 0.7.0

### New

- **Timelines are built in.** Steps in order down a line, with a time and a badge per step. A
  timeline inside a step is that step's sub steps, drawn a level in, to any depth. A quote in a
  step is an ordinary quote.
- **What you send shows at once.** An answer, chat message or comment appears right away in grey
  while it is on its way, takes its own colour once the server has it, and turns red if it never
  got there. A send that hears nothing back is tried again, never sent twice. A form's button says
  "Sending…", "✓ Sent" or "Try again".
- **Toasts are short**, with any further explanation folded under a ▸.

### Better

- **The table of contents is built in**, and lists headings down to `######`, nested under their
  sections. Its header button shows when the panel is open, and a heading's badge is left out of
  its entry.
- **A badge at the end of any heading** sits at its right edge, level with the text.
- **A form says where its answer stands** beside its send button and in its outline: blue while
  unanswered, grey while on its way or waiting for the agent, red when it couldn't be sent.
- **The shared server stays fast with many tabs open.** What waits in other projects is pushed to
  pages, instead of every tab asking every few seconds.

### Fixed

- **Seven or more tabs work.** With six tabs of the shared server open, a seventh didn't load and
  a form's answer could hang on "sending". Pages now listen over a WebSocket.
- **A chat message taller than the window** is marked read once you scroll through it.
- **A failed resend** says it couldn't send, rather than that the last answer waits.

### Changes to make

- **Timeline steps:** a heading below a step's level is now an ordinary heading in the step. Write
  sub steps as a nested timeline (the outer one with more colons), and a takeaway as a callout
  rather than a quote.

## 0.6.1

### Fixed

- **An unreadable machine config is an error**, naming what to grant, instead of being taken as no
  config, which made a command start a project server beside the shared one.

## 0.6.0

### New

- **One server for many projects.** A machine config (`~/.config/whiteboard/config.json`) groups
  projects into entries by include and exclude globs, and one shared server serves them all under
  their paths. Start it yourself with `whiteboard serve`, outside the agents' sandboxes;
  `whiteboard paths` prints what a sandbox wrapper should grant it. Commands never start it.
- **An overview of every project** at `/` of the shared server, with what waits first, each
  project's documents folded by folder. A page's menu of what waits lists the entry's other
  projects.
- **Terminal output on a page.** An `ansi` fence draws output as its terminal showed it, colours
  and all. `title=` puts it in a window.
- **Badges anywhere:** `:badge[done]` works in any heading, table cell, list item or sentence.
- **A lightbox around any block.** `:::grid{compose=lightbox}` opens its pictures large on a click,
  with ← → stepping through them.
- **A window around any block** with `compose=window`: `::image{src compose=window}`, a mermaid
  fence, a grid.

### Better

- **Diff fences** take a bare `@@` hunk and `---`/`+++` file names without `diff --git`.
- **Code in a chat message wraps** at the bubble's edge instead of widening the chat and page.
- **Steps remember the step you were on** when one is added before it.

### Fixed

- **A busy machine no longer takes a running server for gone**: it gets 5 seconds to answer, not
  800 ms.

### For agents

- **The fallback covers a whole entry.** A `wait` or `watch` without `--page` in a project of an
  entry takes what no other listener in any of its projects would, and says which project each
  answer is from.

### Changes to make

- **Badges:** a grid card's `{done}` at the end of its heading becomes `:badge[done]`.
- **The gallery block is gone:** use `:::grid{compose=lightbox}`.
- **Windows:** `bare` is gone; `::image`, `::video` and `::iframe` are plain without
  `compose=window`. A window's title comes from `title` or the block's label.
- **Plugin authors:** `ctx.sections()` is now `ctx.items()`, where a heading or a `---` starts an
  item.

## 0.5.0

### New

- **Build a static site:** `whiteboard build` renders pages once as plain HTML with their images
  and styles, leaving out what is only for writing them (forms, chats, comments, drafts). The
  config's `build` names the pages, what to skip and where it goes.
- **Drafts:** `:::draft[label] … :::` marks content as a draft while a page is written. A build
  leaves it out.
- **Steps:** `:::steps[label]` shows one item at a time, with tabs or ‹ › between them, for an A/B,
  a procedure or design versions.

### Better

- **Frontmatter is YAML**, as other markdown tools read it: nested fields, lists and `true` work.
  Frontmatter that doesn't parse is said on the page.
- **The table of contents fits its entries**, between a minimum and maximum width you can set with
  `toc({ minWidth, maxWidth })` or per page.

### Fixed

- **Closing a page** no longer flashes an error now and then as it goes.

### Changes to make

- **Plugin settings live under `plugins:`** in a page's frontmatter: write `plugins: { toc: true }`
  (or its settings) instead of a top-level `toc:`.

## 0.4.0

### New

- **Windows for any content:** `:::window[label] … :::` puts markdown in a window, and
  `::image[label]{src}` and `::video[label]{src loop autoplay muted poster}` show one file in one.
  A window can fill the browser and go back with Esc.
- **A decided form folds into a card**: what was chosen in bold, what was written under it, and
  "decided · change" to open it again. Its chat folds with it into "💬 n messages", and opens by
  itself when the agent's reply is unread.
- **Theme with fewer lines.** Sizes, spacing, corners and layers are CSS variables, and each colour
  is one `light-dark()` pair, so `--accent: light-dark(#c2410c, #fb923c)` sets both themes.
- **Plugin browser code can be TypeScript**, served with its types stripped.

### Better

- **Selects open in the page's look** where the browser allows it (Chromium).

### Fixed

- **What you type survives the page's first update** after it loads.
- **A chat being written in** no longer folds away when its form is decided.
- **A page written while its tab was connecting** shows up instead of staying "Not found".

### Changes to make

- **Plugin authors:** a plugin's browser files go in its `public/` folder; only that is served.
  Values on the browser api are now called to read and `.on(fn)` to follow:
  `api.events.on(…)` replaces `onEvents`, likewise `onListeners`, `onForms` and `onTheme`.
  A plugin reads frontmatter with `page.frontmatter()`.

## 0.3.1

### Fixed

- **Toasts show above comment threads**, which could cover them.

### Changes to make

- **The table of contents is per page:** add `toc: true` to a page's frontmatter, or use
  `toc({ always: true })` in the config for every page.

## 0.3.0

### New

- **A table of contents beside the page**, with the section being read marked and a dot where
  something waits. Turn it on with `toc()` in the config.
- **An answer not on the list.** Mark an option `other` (`:radio[Other]{name=when other}`) and it
  gets a text box for the reader's own answer.
- **Sections that stay in view.** An open details keeps its title at the top while you scroll it,
  nested ones stacked, and closing it from there takes you back to its title.
- **A styled "Not found" page** that turns into the page once it is written.

### Better

- **One kind of toast** in the corner for everything: "→ unanswered (n)", "→ unread (n)", "↓ new",
  each taking you to the next one.
- **Typing keeps its place.** New content above a form, chat or comment thread no longer takes the
  focus from the box you type in, or moves it on screen.
- **An unanswered form is outlined** without a label, and new-content marks no longer squeeze a
  folded form's text.
- **The overview's sort control** matches the header's buttons, and a sorted list stays sorted
  through updates.

### Fixed

- **An answer can't go to the wrong question.** On a page with two similar forms, an update could
  move one form's picked option onto the other.
- **The fallback no longer steals an answer** from a wait that just started.

### For agents

- **Close a page that did its job:** `whiteboard close <page>` removes it and its events.
- **Change the log without editing it by hand:** `whiteboard prune <page>` removes a page's events
  (or one type, or one event); `whiteboard edit <event id> --data <json>` changes your own event.
- **Point the reader at a place:** `whiteboard scroll <page> <where>` scrolls open tabs to a
  heading, form or text and lights it up.
- **Reminders to wait again.** A `wait` says what is still unanswered and how to wait again, and the
  Claude Code Stop hook continues the turn once when questions have nobody listening.

## 0.2.1

### Fixed

- **A form's chat stays** when new content is added before the form, instead of coming back empty
  until a reload.

## 0.2.0

The first release of `@bigmistqke/whiteboard`: a whiteboard for you and your agent. The agent
writes markdown pages, you read them live in the browser next to the conversation, and when it
needs something from you it puts a form on the page and waits for your answer.

### New

- **Live markdown pages.** `whiteboard show <page>` starts the project's server and prints the
  page's address. Every save updates the open tab, and what changed is marked until you've seen it.
- **Forms and answers.** `:::form` with radios, checkboxes, fields and buttons; `whiteboard wait`
  hands the agent the answer. Each form has a chat under it, and a decided form folds into its
  answer.
- **Comments and chats.** Comment on any line of a page, in threads the agent answers. Messages
  are markdown.
- **Blocks for showing things:** grids of cards, diagrams, highlighted code and diff fences for
  reviews, iframes in a window of their own, and repository files and folders rendered under
  `/-/`. `#12` and `!34` link to issues and pull requests.
- **What waits for you, wherever you are:** a header inbox, an overview of the project's pages, and
  toasts for unanswered questions and unread messages. The header's dot says whether an agent is
  listening.
- **Plugins.** Every block is a plugin, and a project can add its own in `.whiteboard/config.ts`.
  Opt-in plugins add a terminal drawer at the bottom of every page and Claude Code hooks.

### For agents

- **A skill** (`whiteboard skill`) tells the agent how to write pages and wait for answers.
- **Several agents in one project.** `whiteboard new <name>` claims a page under a free name, and
  each agent's wait only gets its own pages' answers. A `wait` without `--page` is the fallback for
  what nobody else listens for.
