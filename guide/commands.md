# Commands

Every command works on the project of the current folder: the nearest folder
upward with a `.workpad/` folder (in a git worktree, its main checkout's,
unless the worktree's `.workpad/` has a `pages/` folder of its own).
`workpad -C <folder> <command> …` runs a command as if started in that
folder, as `git -C` does: another project's board, without `cd`
(`workpad -C ../round_table append …`). Its pages, its log, its server
(started there when none runs), its channel; paths on the command line are
read from that folder too. `-C` goes before the command, or after it for
the built-in ones. `WORKPAD_PROJECT=<folder>` in the environment does the
same, for scripts and spawned agents; `-C` wins over it. A folder that
isn't there, or isn't in a project, is an error that names it.
`-C <host>:<path>` (scp's form, `-C mini:~/rg/develop`, `host` as one types
it after `ssh`) runs the command on that machine's board, by its own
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
| `workpad root` | print the folder pages go into |
| `workpad new <name>` | create a page under a name no other page has (`name`, else `name-2`, …), print its path |
| `workpad show <page\|file> [<anchor>]` | start the project's server if needed (never the shared one), print the page's URL; with an anchor, one that opens the page there; whoever runs it follows the page, and is told so on stderr with what brings its answers |
| `workpad url <page\|file> [<anchor>] [--full]` | a link to a page or a place on it, from the server's root (`/rg/jobs/x/decisions#form:logger`), so it works however the board is opened; `--full` for the whole URL; checks the anchor |
| `workpad settle <page\|file> <form>… \| --all` | settle questions answered elsewhere (a chat, the design moving on): no longer unanswered; an answer opens one again. With one form and `--replace-with <file\|->`, the form on the page is replaced with that markdown (what was decided) in the same step; refused for a form the reader answered, which stays with their answer |
| `workpad hold <page\|file> <form>… "<reason>"` | hold questions that wait on something else ("waits for !2145"): shown held with the reason, not waiting for the reader, not settled; an answer ends the hold |
| `workpad release <page\|file> <form>…` | release held questions: they wait for the reader again |
| `workpad check [<page\|file>…]` | what is wrong on pages as they render, a line each: raw HTML (which shows as text) with the block to write instead, links to an anchor that isn't there included (on the page, or on another page of the project, with the nearest it has) and what the plugins find from the log (a chat the page no longer shows); exits 1 when there is any; whoever runs it follows the pages named, as with `show` |
| `workpad migrate [<folder\|file>…] [--write]` | after updating workpad, pages written in an older syntax in the current one (0.15: items as `:::item`, `steps` → `tabs`, callouts → alerts, `:check` → `:checkbox`, an ansi fence's title window; since: `:progress{id=…}` markers out of the text). The log's events too: `workpad:read` → `workpad:flag`, `progress:*` → `task:*`; code is left alone, a second run changes nothing. Before that, a project or machine still under the old name, whiteboard, moves to the new one (see above). A dry run lists each page and what would change, exiting 1 when any would; `--write` rewrites them. Default: `.workpad/pages` |
| `workpad anchors <page\|file> [<selector>] [--json]` | what a page can be linked to: `#open-questions` (a heading), `#form:logger`, `#chat:notes`, `#tab:intro`, `#details:why`; with a selector (below), only the blocks that fit; `--json` prints an array of `{ anchor, type, name, label, attrs? }`, one per block in page order |
| `workpad get <page\|file> [<anchor\|selector>]` | print a page's markdown, or one block of it by its anchor, as written; a selector prints each block it fits, a blank line between, in page order |
| `workpad set <page\|file> <anchor\|selector> --file <file\|-> [--all] [--dry-run]` | replace one block of a page, found by parsing it: a form (`form:logger`), a heading's section (`open-questions`, up to the next heading of its level), a named block (`chat:notes`), with markdown from a file or standard input; `--replace '<old>' '<new>'` instead changes one text inside the block, refused unless it is there exactly once; the rest of the page stays byte for byte; a name the page lacks exits 1, listing what it has; with a selector matching several blocks, `--file` needs `--all` (else exit 1, listing them) and `--replace` is applied in each, a block without the text left alone and counted (`changed 2 of 3 forms (1 without the text)`, exit 0); the page is written once, all or nothing; `--dry-run` prints a unified diff per changed block and writes nothing |
| `workpad add <page\|file> [--after\|--before\|--into <anchor>] --file <file\|->` | put markdown in a page as a block of its own: next to a block, at the end of a container, or at the end of the page; refused when it brings an anchor the page has, or doesn't stand as a block there (a container left open) |
| `workpad remove <page\|file> <anchor\|selector> [--dry-run]` | take one block off a page (a selector: every block it fits, in one write), with the blank lines after it; taking off a form or chat the log holds answers or messages of (here or with `set`) is refused unless `--drop-answers` (removed from the log) or `--keep-answers`, for the lot, the refusal listing which have answers; `--dry-run` prints the diffs and writes nothing |
| `workpad move <page\|file> <anchor\|form> --after\|--before\|--into <anchor>` | move one block next to another or into a container, its text and its answers as they were |
| `workpad mv <page> <new page>` | move a page to another id with everything said on it: its file moves (only the page's file, not files beside it), the log gets one `workpad:moved` event and is read through it, so its comments, chats and answers follow it; the old address redirects while no page is there, and who listens on the old id goes on hearing it. Never `git mv` or `mv` a page: its history stays behind |
| `workpad archive <page>` | a page that did its job: it leaves the pages and its events the log, kept in `.workpad/archive/` as markdown with what was answered on it. A page whose file is removed another way (`rm`, a git checkout) is archived so by the server once its file has been gone a minute, and comes back with its answers if its file returns by itself (a page made with `workpad new` under that name starts empty); `workpad migrate --write` does it for a board whose server isn't running |
| `workpad destroy <page>` | a throwaway page: remove its file, and all its events from the log |
| `workpad prune <page> [--type <t>] [--id <id>]` | remove a page's events from the log (all, one type, or one), keep the page |
| `workpad edit <event id> --data <json> \| --file <file\|-> \| --text-file <file\|->` | change an agent's own event in place: merged into its data, its id kept |
| `workpad thread <event id>` | an answer or chat message with its question: the form as written (chosen options marked), its answers and its chat, in order |
| `workpad scroll <page\|file> <where>` | scroll the tabs that have the page open to a heading's text, a form's name or any text on it; exits 1 when nothing matches or no tab has it open |
| `workpad docs [<topic\|block\|plugin> \| --all]` | print how to write pages in this project: a line per block, grouped by what it is for (ask, show, arrange, mark), and the topics; with a topic's name, that topic (`listen`, `status`, `agents`, `review`, `browser`); with a block's or plugin's name, that plugin's docs; with `--all`, all of them |
| `workpad events [filters] [--follow]` | print recorded events; with `--follow`, then each new one as it comes, marking nothing |
| `workpad listen [filters] [--wait \| --channel] [--agent <who>]` | print everything matching you haven't handled (the reader's answers, other agents' messages; one handed out before with `"again": true`), then each as it comes, never exiting; with `--wait`, exit once it printed what there is, or with nothing there the next; with `--channel`, make the pages yours and exit, your session's confirmed channel bringing their answers (without `--page`, every page, also later ones); any number listen on a page; with `--page`, subscribes you to it; without, every page (in a project of the machine config's entries, every page of the entry, each event with its `project` and `url`) |
| `workpad append --page <p> --type <t> [--data <json> \| --file <file\|->] [--text-file <file\|->]` | add an event to a page's log, such as a reply to a comment: its data as JSON on the command line, or from a file or standard input (`--file`), with markdown from a file or standard input as its `text` (`--text-file`); prints only its id (`appended <id>`); a page with no file is refused, and so is an agent's message with a problem `workpad check` would name (raw HTML, which would show as text, until written as the block or escaped as `\<`; a link to a place that isn't there), nothing appended |
| `workpad handled <event id…>` | you handled these answers (a reply in their chat does it too): no listen hands them out again; the reader's chat message or comment it refuses, naming the reply to write |
| `workpad agent [name <n> \| name --clear \| list \| unsubscribe <agent> [--page <p>…] \| ping [<code>] [--role <r> [--set <k>=<v>…]]]` | who you are (your id, `--agent`): alone, your id and name; `name` names you (one per agent, shown in the list of who listens and in `status`); `list` everyone on the board, with each one's role and what it hears, saying who is subscribed and not listening; `unsubscribe` takes an agent (id or name) off the pages named, else off all, its role too; `ping` checks that an agent plugin's channel reaches you (it pushes a pong with a code; with the code, confirms it, and the channel then brings the answers on the pages you hear, as received); `--role` (or `WORKPAD_ROLE`, values `WORKPAD_SET`) gives you a role of the config's ([Roles](configuration.md#roles-who-hears-what)) |
| `workpad status [--page <p>]` | per page: who is subscribed, questions without an answer, answers nobody received, answers received and not handled, chats waiting for a reply, who is listening |
| `workpad build [globs…] [--out <dir>] [--skip <a,b>]` | pages as a static site (see [Building a site](site.md#building-a-site)) |
| `workpad serve` | run the server in the foreground; for a project of the machine config's entries, or outside any project, the shared server |
| `workpad skill [dir]` | print where the agent skill is, or link it into a skills folder |
| `workpad paths [--write\|--read]` | the folders the shared server needs, `:` between them, for a sandbox wrapper to grant (see [Many projects, one server](projects.md#many-projects-one-server)) |

**Selectors.** `anchors`, `get`, `set` and `remove` take, besides an anchor (`#form:logger`, `#open-questions`) or a bare name, a CSS-like selector for many blocks at once: a type alone (`form`, `chat`, `details`, `tab`, `heading`: the types `workpad anchors` prints) is every block of that type, and attribute tests narrow it: `form[parked]` (present), `[name=x]`, `[name^=start-]` (starts with), `[name$=-mr]` (ends with), `[name*=ock]` (contains); several parts must all hold, `form[name^=start-][parked]`. The attributes are those the block is written with, and `name` is the anchor's name. Nothing more: no pseudo-classes, descendants or commas; a selector that doesn't parse shows the accepted forms, and one that matches nothing exits 1. A bare word that is a block type on the page selects that type (name a block called so by `#form:form`). Quote selectors in the shell:

```sh
workpad set follow-ups.md 'form[name^=start-]' --replace ':button[Start it]' ':button[Start it] :button[Drop it]' --dry-run
workpad get plan 'details[name*=why]'
workpad anchors plan form --json
```

Filters: `--page <page|file>` (includes pages below it), `--type <type>` (a form's type is its name).
`listen --wait` also takes `--timeout <seconds>` (exits 2 on timeout);
commands that act as someone take `--agent <who>` (else `WORKPAD_AGENT`, else the session an agent plugin names);
`events` takes `--since <time or event id>` and `--last <n>`.
