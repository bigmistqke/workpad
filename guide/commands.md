# Commands

Every command works on the project of the current folder: the nearest folder
upward with a `.workpad/` folder (in a git worktree, its main checkout's,
unless the worktree's `.workpad/` has a `pads/` folder of its own).
`workpad -C <folder> <command> …` runs a command as if started in that
folder, as `git -C` does: another project, without `cd`
(`workpad -C ../round_table append …`). Its pads, its log, its server
(started there when none runs), its channel; paths on the command line are
read from that folder too. `-C` goes before the command, or after it for
the built-in ones. `WORKPAD_PROJECT=<folder>` in the environment does the
same, for scripts and spawned agents; `-C` wins over it. A folder that
isn't there, or isn't in a project, is an error that names it.
`-C <host>:<path>` (scp's form, `-C mini:~/rg/develop`, `host` as one types
it after `ssh`) runs the command on that machine, by its own
workpad over `ssh <host>` in a login shell; its output, standard input and
exit code come back. A file of this machine named with `--file`,
`--text-file`, `--replace-with`, `--reflection` or fetch's `-d @file` goes
to it as standard input (one at a time); images a message's markdown names
are not sent. `show` and `url` print the remote's URLs.
`workpad <command> --help` (or `workpad help <command>`) says what a
command takes and does, its options included, and runs nothing; a plugin's
commands answer it too.

| command | does |
| --- | --- |
| `workpad init [name]` | make this folder a project |
| `workpad where` | print the folder pads go into |
| `workpad new <name>` | create a pad under a name no other pad has (`name`, else `name-2`, …), print its path |
| `workpad show <pad\|file> [<anchor>]` | start the project's server if needed (never the root's server), print the pad's URL; with an anchor, one that opens the pad there; whoever runs it follows the pad, and is told so on stderr with what brings its answers |
| `workpad url <pad\|file> [<anchor>] [--full]` | a link to a pad or a place on it, from the server's address (`/workpad/decisions#form:logger`), so it works however the server is reached; `--full` for the whole URL; checks the anchor |
| `workpad settle <pad\|file> <form>… \| --all` | settle questions answered elsewhere (a chat, the design moving on): no longer open; an answer opens one again. With one form and `--replace-with <file\|->`, the form on the pad is replaced with that markdown (what was decided) in the same step; refused for a form the reader answered, which stays with their answer |
| `workpad hold <pad\|file> <form>… "<reason>"` | hold questions that wait on something else ("waits for !2145"): shown held with the reason, not waiting for the reader, not settled; an answer ends the hold |
| `workpad release <pad\|file> <form>…` | release held questions: they wait for the reader again |
| `workpad check [<pad\|file>…]` | what is wrong on pads as they render, a line each: raw HTML (which shows as text) with the block to write instead, links to an anchor that isn't there included (on the pad, or on another pad of the project, with the nearest it has) and what the plugins find from the log (a chat the pad no longer shows); exits 1 when there is any; whoever runs it follows the pads named, as with `show` |
| `workpad anchors <pad\|file> [<selector>] [--json]` | what a pad can be linked to: `#open-questions` (a heading), `#form:logger`, `#chat:notes`, `#tab:intro`, `#details:why`; with a selector (below), only the blocks that fit; `--json` prints an array of `{ anchor, type, name, label, attrs? }`, one per block in pad order |
| `workpad get <pad\|file> [<anchor\|selector>]` | print a pad's markdown, or one block of it by its anchor, as written; a selector prints each block it fits, a blank line between, in pad order |
| `workpad set <pad\|file> <anchor\|selector> --file <file\|-> [--all] [--dry-run]` | replace one block of a pad, found by parsing it: a form (`form:logger`), a heading's section (`open-questions`, up to the next heading of its level), a named block (`chat:notes`), with markdown from a file or standard input; `--replace '<old>' '<new>'` instead changes one text inside the block, refused unless it is there exactly once; the rest of the pad stays byte for byte; a name the pad lacks exits 1, listing what it has; with a selector matching several blocks, `--file` needs `--all` (else exit 1, listing them) and `--replace` is applied in each, a block without the text left alone and counted (`changed 2 of 3 forms (1 without the text)`, exit 0); the pad is written once, all or nothing; `--dry-run` prints a unified diff per changed block and writes nothing |
| `workpad add <pad\|file> [--after\|--before\|--into <anchor>] --file <file\|->` | put markdown in a pad as a block of its own: next to a block, at the end of a container, or at the end of the pad; refused when it brings an anchor the pad has, or doesn't stand as a block there (a container left open) |
| `workpad remove <pad\|file> <anchor\|selector> [--dry-run]` | take one block off a pad (a selector: every block it fits, in one write), with the blank lines after it; taking off a form or chat the log holds answers or messages of (here or with `set`) is refused unless `--drop-answers` (removed from the log) or `--keep-answers`, for the lot, the refusal listing which have answers; `--dry-run` prints the diffs and writes nothing |
| `workpad move <pad\|file> <anchor\|form> --after\|--before\|--into <anchor>` | move one block next to another or into a container, its text and its answers as they were |
| `workpad mv <pad> <new page>` | move a pad to another id with everything said on it: its file moves (only the pad's file, not files beside it), the log gets one `workpad:moved` event and is read through it, so its comments, chats and answers follow it; the old address redirects while no pad is there, and who listens on the old id goes on hearing it. Never `git mv` or `mv` a pad: its history stays behind |
| `workpad archive <pad>` | a pad that did its job: it leaves the pads and its events the log, kept in `.workpad/archive/` as markdown with what was answered on it. A pad whose file is removed another way (`rm`, a git checkout) is archived so by the server once its file has been gone a minute, and comes back with its answers if its file returns by itself (a pad made with `workpad new` under that name starts empty); `workpad migrate --write` does it for a project whose server isn't running |
| `workpad destroy <pad>` | a throwaway pad: remove its file, and all its events from the log |
| `workpad prune <pad> [--type <t>] [--id <id>]` | remove a pad's events from the log (all, one type, or one), keep the pad |
| `workpad edit <event id> --data <json> \| --file <file\|-> \| --text-file <file\|->` | change an agent's own event in place: merged into its data, its id kept |
| `workpad thread <event id>` | an answer or chat message with its question: the form as written (chosen options marked), its answers and its chat, in order |
| `workpad scroll <pad\|file> <where>` | scroll the tabs that have the pad open to a heading's text, a form's name or any text on it; exits 1 when nothing matches or no tab has it open |
| `workpad trace <pad\|file> [--since <duration>] [--json]` | print the scroll moves the pad's tabs recorded, one line per move under the trigger it followed (see [Debugging the scroll](#debugging-the-scroll)) |
| `workpad docs [<topic\|block\|plugin> \| --all]` | print how to write pads in this project: a line per block, grouped by what it is for (ask, show, arrange, mark), and the topics; with a topic's name, that topic (`listen`, `status`, `agents`, `review`, `browser`); with a block's or plugin's name, that plugin's docs; with `--all`, all of them |
| `workpad events [filters] [--follow]` | print recorded events; with `--follow`, then each new one as it comes, marking nothing |
| `workpad listen [filters] [--wait \| --channel] [--agent <who>]` | print everything matching you haven't handled (the reader's answers, other agents' messages; one handed out before with `"again": true`), then each as it comes, never exiting; with `--wait`, exit once it printed what there is, or with nothing there the next; with `--channel`, make the pads yours and exit, your session's confirmed channel bringing their answers (without `--pad`, every pad, also later ones); any number listen on a pad; with `--pad`, subscribes you to it; without, every pad (in a project of the machine config's root, every pad of the root, each event with its `project` and `url`) |
| `workpad append --pad <p> --type <t> [--data <json> \| --file <file\|->] [--text-file <file\|->]` | add an event to a pad's log, such as a reply to a comment: its data as JSON on the command line, or from a file or standard input (`--file`), with markdown from a file or standard input as its `text` (`--text-file`); prints only its id (`appended <id>`); a pad with no file is refused, and so is an agent's message with a problem `workpad check` would name (a link to a place that isn't there, a block that can't draw), nothing appended; raw HTML is no problem in a message: `<id>` shows as written |
| `workpad handled <event id…>` | you handled these answers (a reply in their chat does it too): no listen hands them out again; the reader's chat message or comment it refuses, naming the reply to write |
| `workpad agent [name <n> \| name --clear \| list \| unsubscribe <agent> [--pad <p>…] \| ping [<code>] [--role <r> [--set <k>=<v>…]]]` | who you are (your id, `--agent`): alone, your id and name; `name` names you (one per agent, shown in the list of who listens and in `status`); `list` everyone on the project, with each one's role and what it hears, saying who is subscribed and not listening; `unsubscribe` takes an agent (id or name) off the pads named, else off all, its role too; `ping` checks that an agent plugin's channel reaches you (it pushes a pong with a code; with the code, confirms it, and the channel then brings the answers on the pads you hear, as received); `--role` (or `WORKPAD_ROLE`, values `WORKPAD_SET`) gives you a role of the config's ([Roles](configuration.md#roles-who-hears-what)) |
| `workpad status [--pad <p>]` | per pad: who is subscribed, questions without an answer, answers nobody received, answers received and not handled, chats waiting for a reply, who is listening |
| `workpad build [globs…] [--out <dir>] [--skip <a,b>]` | pads as a static site (see [Building a site](site.md#building-a-site)) |
| `workpad serve` | run the server in the foreground; for a project of the machine config's root, or outside any project, the root's server |
| `workpad skill [dir]` | print where the agent skill is, or link it into a skills folder |
| `workpad paths [--write\|--read]` | the folders the root's server needs, `:` between them, for a sandbox wrapper to grant (see [Many projects, one server](projects.md#many-projects-one-server)) |
| `workpad migrate [--diff] [--write \| --undo] [--root]` | bring the project's data up to this workpad: what the migration steps not yet run would change (see [Migrating a project](#migrating-a-project)); `--write` keeps a copy and runs them |

**Selectors.** `anchors`, `get`, `set` and `remove` take, besides an anchor (`#form:logger`, `#open-questions`) or a bare name, a CSS-like selector for many blocks at once: a type alone (`form`, `chat`, `details`, `tab`, `heading`: the types `workpad anchors` prints) is every block of that type, and attribute tests narrow it: `form[parked]` (present), `[name=x]`, `[name^=start-]` (starts with), `[name$=-mr]` (ends with), `[name*=ock]` (contains); several parts must all hold, `form[name^=start-][parked]`. The attributes are those the block is written with, and `name` is the anchor's name. Nothing more: no pseudo-classes, descendants or commas; a selector that doesn't parse shows the accepted forms, and one that matches nothing exits 1. A bare word that is a block type on the pad selects that type (name a block called so by `#form:form`). Quote selectors in the shell:

```sh
workpad set follow-ups.md 'form[name^=start-]' --replace ':button[Start it]' ':button[Start it] :button[Drop it]' --dry-run
workpad get plan 'details[name*=why]'
workpad anchors plan form --json
```

Filters: `--pad <pad|file>` (includes pads below it), `--type <type>` (a form's type is its name).
`listen --wait` also takes `--timeout <seconds>` (exits 2 on timeout);
commands that act as someone take `--agent <who>` (else `WORKPAD_AGENT`, else the session an agent plugin names);
`events` takes `--since <time or event id>` and `--last <n>`.

## Debugging the scroll

When a pad jumps (as a message is sent, or as something comes in), the **scroll trace** says what
moved it. Every tab records each move of its scroll, the page's and each scrolling box's: the code
that made it and why (`place.keep`, `chat.keepPage`, `follow`, …), or `browser` when no code did
(the browser's own anchoring, a field focused into view, a pad grown shorter). Each move names the
trigger it followed (a server change, a message added, a resize, a font or image loaded, a focus,
the reader's input) and the ms and frames since it, with the scroll and height before → after and,
for a move that keeps the reader's place, the element kept and its top before → after.

- **`?trace=scroll`** in a pad's address shows the last eight moves live in a strip at the bottom
  left (a move no code claimed is red) and a dashed box around the element the pad keeps in place.
  × closes it.
- **`workpad trace <pad>`** prints what the pad's tabs sent the server, which keeps the last ten
  minutes per pad in `.workpad/trace/`: one line per move, `!` marking the browser's and `~` the
  reader's own scrolling. `--since 2m` for the last two minutes, `--json` for the records as
  ndjson, `-C mini:<path>` for another machine's. Each record carries its tab and browser, so
  several tabs can be told apart.

Recording is always on and cheap: a fixed ring in the tab, sent about once a second while moves come.

## Migrating a project

When a release changes the shape of what workpad keeps (the log's events,
the blocks and links in pads, the files in `.workpad/`), it brings a
migration step that changes a project's data to the new shape: workpad's
own, or a plugin's for its own data. Each owner numbers its steps 1, 2, 3…,
and a project records in `.workpad/versions.json` the number of the last
step it had, per owner (`{ "workpad": 1, "chat": 1 }`; none is every owner
at 0). `workpad init` writes the newest numbers, so a new project has
nothing to run.

A newer workpad on a project with steps left refuses it, naming the
command: every command does for workpad's own steps (`migrate`, `where`,
`help` and `init` still run), and a project's server and `workpad check`
for every owner's, the plugins' too. It never reads the old shape as if it
were new.

```sh
workpad migrate            # what each step would change, counted; nothing is written
workpad migrate --diff     # each changed line too (the log: each changed event)
workpad migrate --write    # a copy first, then the steps, then the record
workpad migrate --undo     # put the newest copy back
workpad -C ../other migrate --write
```

`--write` copies `.workpad` to `.workpad/backup/<time>/` (the newest five
kept; the copy holds the token, and its folder ignores itself in git), runs
the steps in order on the data in memory, then writes it and the record: a
step that throws writes nothing, and a write that fails puts the copy back.
It refuses while a server serves the project, naming the server to stop,
and while listens or channels hold it: `workpad migrate` lists them (the
listens and channels the server has, and the Claude Code channels
registered for the project's folder), each with its agent and a channel's
pid, to stop or restart before `--write`. A listen running without a
server is seen by nothing. Run again, it finds nothing to do.

A process started before an update keeps its old code in memory. Once the
project is migrated past that code, its writes to the log are refused
("This project was migrated by a newer workpad (workpad 3; this process's
code reaches workpad 2): restart this process on the current workpad."),
and a long-running listen or channel stops with that line on stderr (a
channel also in its `channel.log`) rather than retry. `--root` runs on every project the
machine config's root includes, one after another.

The machine config (`~/.config/workpad/config.json`) has steps of its own,
recorded in a `versions.json` beside it; `migrate` lists them apart and
keeps a copy in `backup/` beside it. A project's `.workpad/config.ts` is
code its user writes and is never rewritten: a step that needs it changed
says what to change, and `--write` waits until it is.
