/**
 * The help text of the built-in commands, for `workpad <command> --help` and `workpad help`.
 *
 * The help of the built-in commands: what each takes and does, for `workpad <command> --help`
 * (which prints it and exits before the command does anything), and the overview `workpad help`
 * lists from the same entries, so the two never drift. A plugin's commands have theirs from what
 * they declare (src/plugins.ts, commandHelp).
 */
import { FETCH_USAGE } from './fetch.ts'

export interface CommandHelp {
  /** what follows the command's name: `<pad|file> [--type <type>]` */
  usage: string
  /** one line, for the overview */
  summary: string
  /**
   * its options and what to know beyond the summary, for its own help; made when asked for where it
   * names what a heavy module holds
   */
  details?: string | (() => Promise<string>)
}

const FILTERS = `  --pad <pad|file>     only that pad and the pads below it
  --type <type>        only events of that type (a form's name, chat:message, comments:new…)`

/** What `set` and `remove` say of the answers of a form or chat they take off a pad. */
const ANSWERS = `A change that takes a form or chat off the pad while the log holds answers to it or messages
in its chat is refused (exit 1, saying what has how many), unless it says what becomes of them:
  --drop-answers       remove them from the log, as \`workpad chat prune\` does
  --keep-answers       leave them; \`workpad check\` then lists the chat as one the pad no longer shows
A form nobody answered goes without either.`

/** The ways `anchors`, `get`, `set` and `remove` take blocks: one by anchor or name, many by a selector. */
const SELECTORS = `Blocks are named by an anchor, or by a selector (CSS's attribute selectors, nothing more: no
pseudo-classes, descendants or commas):

  #form:logger         one block by its anchor (a heading's section: #open-questions)
  logger               one block by its bare name, when only one has it
  form                 every block of a type: the types \`workpad anchors\` prints (form, chat,
                       details, tab, heading, a plugin's own). A bare word that is a type on the
                       pad selects the type; name a block called that by #form:form
  form[parked]         ... that has the attribute, whatever its value
  form[name=logger]    ... whose attribute is that;  [a^=v] starts with;  [a$=v] ends with;
                       [a*=v] contains (a value with spaces or brackets: [title="a b"])
  form[name^=start-][parked]   several parts must all hold

The attributes are those the block is written with (:::form{name=logger parked}); \`name\` is the
anchor's name. A selector that matches nothing exits 1, listing the pad's blocks; one that
doesn't parse shows these forms. Quote it in the shell: 'form[name^=start-]'.`

export const COMMAND_HELP: Record<string, CommandHelp> = {
  init: {
    usage: '[name]',
    summary: 'make this folder a project: .workpad/pads/',
    details: 'Writes a config only for what differs from the defaults (a name; files: false in the home folder).',
  },
  where: { usage: '', summary: "print where pads go (this project's .workpad/pads)" },
  new: {
    usage: '<name> [--file <file|->]',
    summary: 'create a pad under a name no other pad has (name, name-2, …): with --file, checked and written, its URL printed; else empty, its path printed',
    details: `Subfolders are fine (task/plan). With --file, the pad's content from a file, or - for standard
input (a heredoc with a quoted delimiter: nothing in it passes through the shell's quoting). It is
checked as \`workpad check\` checks a pad, as it would render, before anything is written: with
problems they are printed as check prints them, it exits 1, no file is written and the name stays
free. Without, the pad is written, the server started if needed (as \`workpad show\`), and its URL
printed. Without --file, an empty pad, its path printed. Whoever runs it (--agent, WORKPAD_AGENT,
a plugin's session) is subscribed to the pad and follows it, and says so on standard error as
\`show\` does (\`you follow <pad>\`, with what brings its answers or the listen to run), with
--file or without; run by no one it names, it says nobody follows the pad, and the listen that
brings its answers. The reader's open tabs on other pads show a toast for it, which opens it.`,
  },

  agent: {
    usage:
      '[name <name> | name --clear | list | unsubscribe <agent> [--pad <p>…] | ping [<code> | --wait [--timeout <s>]] [--role <role> [--set <name>=<value>…]]]',
    summary: 'who you are on the pads: your id and name; name yourself, see who else is around, check a channel reaches you',
    details: `Your id is --agent, else WORKPAD_AGENT, else the session an agent plugin names (claude(),
opencode()). Alone, it says your id and your name.

  name <name>          the name you show as (the list on a pad's dot, status), one per agent: a new
                       one takes the old one's place; --clear drops it. Kept on no pad, so deleting a
                       pad keeps it
  list                 everyone on this project: their name and id, their role and what it hears, what
                       each is subscribed to, what each listens on now; subscribed and not listening
                       is said
  unsubscribe <agent>  take an agent (its id or name) off the pads named with --pad, else off all
                       of them and its role: one that is gone (a relay that stopped) stays a
                       subscriber otherwise
  ping [<code>]        does what a plugin pushes reach you? It pings your channel, which pushes a pong
                       into the session, the way answers will, with the code to confirm with. Once
                       confirmed, the channel listens on your pads, and the answers it brings count
                       as received. No channel (exit 1), or no pong: nothing brings answers here, so
                       listen for them. --wait: run it in the background; it pings and ends when
                       the pong is confirmed (exit 0), or --timeout seconds (120) after the
                       session's turn ended without one (exit 1): then listen. A pong comes only
                       once the turn ends, so it waits while the turn runs, 30 minutes at most;
                       where its plugin records no turn ends, it counts from the ping. With -C
                       <folder>, in a session whose channel serves another project (Claude Code's:
                       the project of the folder it started in): the channel lets go of that project
                       and moves to the folder's, and its pong names the -C to confirm with. From
                       the confirm on it hears that project's pads (by --role, from that project's
                       config), and the turn-end check reads them; \`workpad agent ping\` in its
                       own folder brings it back.
  --role <role>        with ping: your role from now on, one the config's roles name: what you hear
                       (whose answers your channel brings). Also WORKPAD_ROLE. Without one, a
                       confirmed channel hears every pad from the confirm on: what earlier
                       sessions left waiting isn't brought to you, nor yours at your turn's end;
                       the confirm lists it by pad, with the command that takes a pad up
                       (\`workpad listen --channel --pad <pad>\`): then it comes to you too
  --set <name>=<value> with --role: a value its {name}s take (--set job=42); also WORKPAD_SET,
                       pairs separated by spaces or commas`,
  },

  show: {
    usage: '<pad|file> [<anchor>] [--dock <window>]',
    summary: "start this project's server if needed, print the pad's URL",
    details:
      "Any file of the project renders too (README.md). Under a server of the root that isn't running, says so and starts nothing. With an anchor (`form:logger`, a heading's slug: see `workpad anchors`), the URL opens the pad there; one the pad doesn't have exits 1. With `--dock task:<id>` or `--dock chat:<name>`, the URL opens the pad with that task list's or chat's window docked (`?dock=…`). Whoever runs it (--agent, WORKPAD_AGENT, a plugin's session) follows the pad, as one that made it with `workpad new` does: it says so on standard error (`you follow <pad>`), with what brings its answers (your channel, a listen of yours, or the listen to run), those that waited before you followed it first.",
  },
  url: {
    usage: '<pad|file> [<anchor>] [--dock <window>] [--full]',
    summary: 'a link to a pad, or to a place on it, for a message or a pad: from the server\'s address',
    details:
      "The link leaves out the server's address (`/rg/jobs/x/decisions#form:logger`), so it works however the server is reached; --full prints the whole URL, for outside workpad. The pad can be another project's: name its file. An anchor the pad doesn't have exits 1, listing those it has. `--dock task:<id>` or `--dock chat:<name>` links to the pad with that task list's or chat's window docked (`?dock=…`).",
  },
  settle: {
    usage: '<pad|file> <form>… | --all | <form> --replace-with <file|->',
    summary: 'settle questions answered elsewhere (a chat, the design moving on): no longer open',
    details:
      "A form a chat settled, or the design moved past, would otherwise stay open for good: in `workpad status`, the pad's counter, the turn-end check. Settled, it counts as answered elsewhere. A chat reply that decided it settles it in the same step: `workpad append … --settles`. With `--all`, every open (or held) question on the pad; without forms or `--all` it settles nothing and says which are open. A form with an answer in is left as it is. If the reader answers a settled form after all, it is open again.\n\n  --replace-with <file|->  also replace the form on the pad with this markdown (a file, or - for\n                           standard input), such as a line saying what was decided: one form, named.\n                           The form is found as `workpad set` finds it; one the pad lacks settles\n                           nothing. A chat with messages stays where the form was:\n                           `::chat{name=<form>}` goes after it, unless it has a chat\n                           of that name. Refused for a form the reader answered: it\n                           stays, folded into its box with their answer. Refused too while its\n                           chat ends on a reader's message without an answer: answer it first.\n\n  workpad settle plan logger --replace-with - <<'EOF'\n  pino, for its speed.\n  EOF",
  },
  hold: {
    usage: '<pad|file> <form>… "<reason>"',
    summary: 'hold questions that wait on something else ("waits for !2145"): not waiting for the reader, not settled',
    details:
      "A held form shows on the pad with its reason, and counts nowhere as waiting for the reader: not in `workpad status`, the pad's counter, the turn-end check or the overview's waiting column. It isn't settled either: `workpad release` opens it again. Only a question that waits for the reader is held (one held already takes the new reason). If the reader answers it after all, the answer counts and the hold ends.",
  },
  release: {
    usage: '<pad|file> <form>…',
    summary: 'release held questions: they wait for the reader again',
  },
  check: {
    usage: '[<pad|file>…]',
    summary: "what is wrong on pads, as they render: a block nobody brings, an input outside its form, a block's error, a broken link, a chat the pad no longer shows",
    details:
      "Every pad of the project, or those named. Per pad, one line for each problem: a config or frontmatter that doesn't parse, a block that reports an error (a diagram that doesn't parse, a form's name used twice), a block nobody brings (`:::tabz`), a form's input or button outside any form (a block inside the form one colon short), an attribute a block doesn't read, a link to an anchor that isn't there: on the same pad (`#form:logger`, which the pad shows above it too) or on another pad of the project (`decisions.md#form:logger`), with the nearest anchors it does have; a link to a pad that doesn't exist; and what a plugin finds from the log (the chat plugin: a chat with messages that no form or chat block on the pad shows any more, its form rewritten away, until it is back or pruned with `workpad chat prune`). Links to other projects and sites aren't checked. Exits 1 when there is any. Run it after writing a pad. Whoever runs it (--agent, WORKPAD_AGENT, a plugin's session) follows the pads named, as `show` does, and says so on standard error: a pad you write is a pad you follow. A check of every pad follows none.",
  },
  anchors: {
    usage: '<pad|file> [<selector>] [--json]',
    summary: 'what a pad can be linked to: each #anchor, what it is and what it says',
    details: `Headings by their slug (\`#open-questions\`), and \`#<type>:<name>\` for the rest: \`#form:logger\`, \`#chat:notes\`, \`#tab:intro\`, \`#details:why\`, a timeline's step \`#step:<its title's slug>\`. A chat message is \`#message:<event id>\`, not listed. The pad can be another project's: name its file.

With a selector, only the blocks that fit. --json prints an array, one object per block in pad
order: { anchor, type, name, label, attrs? }: anchor as \`set\`, \`get\` and \`remove\` take it, attrs
the attributes the block is written with (always \`name\`), left out for what the pad makes itself
(a form's own chat).

${SELECTORS}

  workpad anchors plan 'form[name^=start-]'
  workpad anchors plan --json`,
  },
  get: {
    usage: '<pad|file> [<anchor|selector>]',
    summary: "print a pad's markdown, or one block of it by its name: a form, a heading's section, a chat or other named block",
    details: `The block is found as \`workpad set\` finds it (see its help): by its anchor, \`#form:logger\`,
\`#open-questions\` for a heading's section, \`#chat:notes\`, or a bare name when only one block has it.
It prints the block as written, to read it before replacing it with \`workpad set\`. Without a
name, the whole pad. A name the pad doesn't have exits 1, listing the blocks it has.

${SELECTORS}

A selector prints every block it fits, in pad order, a blank line between (a block inside another
that fits is printed in it and again on its own).

  workpad get plan '#form:logger'
  workpad get plan 'form[name^=start-]'`,
  },
  set: {
    usage: "<pad|file> <anchor|selector> (--file <file|-> | --replace '<old>' '<new>') [--all] [--dry-run] [--drop-answers | --keep-answers]",
    summary: "replace one block of a pad by its name, or one text in it: a form, a heading's section, a chat or other named block",
    details: `The markdown comes from a file, or with - from standard input (a heredoc with a quoted
delimiter: nothing in it passes through the shell's quoting). With --replace '<old>' '<new>'
instead, only that text in the block changes; it must be in the block exactly once (else exit 1,
saying how many times it is). The block is found by parsing the pad, as a link names it
(\`workpad anchors\`):

  #form:logger         the :::form{name=logger} container
  #open-questions      a heading's section: the heading and what follows, up to the next heading
                       of the same or a higher level (a deeper one is inside it)
  #chat:notes          a :::chat{name=notes}; any block with a name: #<type>:<name>, or with a
                       label: #details:why-not-mdx, #item:parser
  #step:baseline       a step of a timeline written as a list: the item, its body and sub steps
  logger               a bare name: the block whose anchor it is, or whose name it is (form:logger);
                       when it fits two (a heading and a form), name it by its anchor, with its #

${SELECTORS}

With a selector matching several blocks, the pad is written once, all or nothing:
  --file    puts the same content in every match: that needs --all (else exit 1, listing them)
  --replace is applied in each match; one without the text is left alone and counted, exit 0:
            "changed 2 of 3 forms (1 without the text)". One with it twice is an error and
            nothing is written. Given one anchor, a block without the text still exits 1.
  --dry-run prints a unified diff for each changed block (headed by its anchor) and a summary,
            and writes nothing. A match inside another match is part of it, and changes with it.

Everything else on the pad stays as it was, byte for byte; a form in a code fence is never touched.
On a pad no agent follows, whoever runs it (--agent, WORKPAD_AGENT, a plugin's session) follows it,
as \`show\` does, and says so on standard error. A name the pad doesn't have exits 1, listing the blocks it has. To settle a form and put what was
decided in its place in one step: workpad settle <pad> <form> --replace-with <file|->.
${ANSWERS}

  workpad set plan '#open-questions' --file - <<'EOF'
  ## Open questions

  None left.
  EOF
  workpad set plan '#form:logger' --replace 'pino' 'pino or winston'
  workpad set follow-ups.md 'form[name^=start-]' --replace ':button[Start it]' ':button[Start it] :button[Drop it]' --dry-run`,
  },
  add: {
    usage: '<pad|file> [--after <anchor> | --before <anchor> | --into <anchor>] --file <file|->',
    summary: 'put markdown in a pad as a block of its own: next to a block, at the end of a container, or at the end',
    details: `The markdown comes from a file, or with - from standard input. It goes in with a blank line
before and after it, so it never runs into the paragraph next to it:

  --after <anchor>     after that block (a heading's: after its whole section)
  --before <anchor>    before that block
  --into <anchor>      at the end of a container (a form, a grid, a details, a chat block), before
                       its closing fence; a heading or a block with no inside is refused
  (none)               at the end of the pad

Anchors as \`workpad set\` takes them. Refused, writing nothing: markdown that brings an anchor the
pad has already (a form's name taken, listed), and markdown that doesn't stand as a block of its
own there: a container left open, or, --into a ::::grid, blocks written with as many colons as its
fence (write :::item inside ::::grid).

  workpad add plan --into '#grid:tools' --file - <<'EOF'
  :::item[Parser]
  Parses.
  :::
  EOF`,
  },
  remove: {
    usage: '<pad|file> <anchor|selector> [--dry-run] [--drop-answers | --keep-answers]',
    summary: 'take one block off a pad by its name: a form, a heading\'s section, a chat or other named block',
    details: `The block goes with the blank lines after it, so none pile up where it was; the rest of the pad
stays byte for byte. Anchors as \`workpad set\` takes them.

${SELECTORS}

A selector removes every block it fits, in one write. The answers rule below applies to the lot:
refused, writing nothing, when any of them holds answers, the refusal listing those. --dry-run
prints a unified diff for each block and a summary, and writes nothing.
${ANSWERS}

  workpad remove plan '#form:logger' --drop-answers
  workpad remove plan 'form[name^=start-]' --dry-run`,
  },
  move: {
    usage: '<pad|file> <anchor|form> (--after <anchor> | --before <anchor> | --into <anchor>)',
    summary: 'move one block of a pad next to another, or into a container: its text, and its answers, as they were',
    details: `In one write: the block as \`workpad remove\` takes it out, put in as \`workpad add\` puts it
(see its help for the places). Its forms and chats keep their names, so their answers and
messages stay with them. A block can't move into or next to itself, nor a block inside it.

  workpad move plan '#form:logger' --after '#open-questions'`,
  },
  tick: {
    usage: '<pad|file> <anchor> [--untick]',
    summary: "tick a step of a timeline by its anchor (- [ ] to - [x]); --untick turns it back. Never a form's choice",
    details: `A timeline written as a list has a step per item, each with its anchor: \`#step:<its title's
slug>\` (\`workpad anchors\` lists them). This changes its box and nothing else on the pad, byte for
byte, and appends no event. A step ticked already (or unticked, with --untick) is left as it is.

Refused, exit 1, writing nothing: a form, or anything in one. A form's choices (a \`- [ ]\` or
\`- ( )\` item, a :checkbox, a :radio) are the reader's to tick, never a command's. Also refused: a
block that isn't a step, and a step without a box (\`- Title\`).

The other block commands take steps too: \`add --after '#step:…'\` puts a step (a list item) next to
one, \`move\` moves one among the steps, \`set\` and \`remove\` change and take one off. Taking a
ticked step off is refused unless --drop-answers.

  workpad tick plan '#step:baseline'
  workpad tick plan '#step:baseline' --untick`,
  },
  mv: {
    usage: '<pad|file> <new pad>',
    summary: 'move a pad to another id, with everything said on it: its comments, chats and answers follow it',
    details: `The pad's file moves (folders made as needed; refused when a pad is there already), and one
event says so in the log (workpad:moved, on the new id, { from }): the log is never rewritten, and
whatever reads it follows the move. Only the pad's file moves: a file beside it that it links to
stays where it is. The old address redirects to the new one while no pad is there; who listens
on the old id goes on hearing the pad. A pad made at the old id later is a new pad.
Use it for pads, never git mv or mv: those move the file and leave its history behind.`,
  },
  archive: {
    usage: '<pad|file>',
    summary:
      'a pad that did its job: it leaves the pads and its events the log, kept as markdown with what was answered on it',
    details:
      "The file goes to .workpad/archive/<pad>-<date>.md: the pad, then each form's answers with when they came, its chats, its comments. It reads without a server, and moves with the project's folder. A pad whose file is removed another way (rm, a git checkout) is archived the same way by the server once its file has been gone a minute, and its answers come back into the log if its file returns by itself (a pad made with workpad new under that name starts empty).",
  },
  destroy: {
    usage: '<pad|file>',
    summary: 'a throwaway pad: remove its file, and its events from the log; nothing is kept',
  },
  prune: {
    usage: '<pad|file> [--type <type>] [--id <event id>]',
    summary: "remove a pad's events from the log, keep the pad",
    details: `  --type <type>        only the events of that type
  --id <event id>      only that event

Without either, all of the pad's events: its questions are open again.
One chat's messages: workpad chat prune <pad|file> <chat>.`,
  },
  build: {
    usage: '[globs…] [--out <dir>] [--skip <a,b>]',
    summary: 'pads as a static site: plain HTML, links relative',
    details: `  --out <dir>          where to write it (default: the config's build.out)
  --skip <a,b>         plugins or blocks to leave out (default: form, chat, comments, draft)`,
  },
  edit: {
    usage: '<event id> --data <json> | --file <file|-> | --text-file <file|->',
    summary: "change an agent's own event in place (merged into its data)",
    details: `Keeps its id, so what refers to it still does. What the reader sent can't be edited.
The data is taken as append takes it: --data, --file (JSON from a file, or - for standard input),
--text-file (markdown as its text). It prints \`edited <id>\`. A chat message's or a comment
reply's new text is checked as append checks it: with problems, they are printed and the event is
left as it was (exit 1).`,
  },
  scroll: {
    usage: '<pad|file> <where>',
    summary: "scroll the tabs that have the pad open to a heading's text, a form's name or any text",
    details:
      'Opens details around it and lights it up. Exits 1 when nothing matches or no tab of the pad is connected.',
  },
  trace: {
    usage: '<pad|file> [--since <duration>] [--json]',
    summary: "print the scroll moves the pad's tabs recorded, each with who made it and after what",
    details: `Every tab records each move of its scroll and sends it to the server, which keeps the last ten
minutes per pad (.workpad/trace/). One line per move, under the trigger it followed (a server
change, a message added, a resize, a load, a focus, the reader's input): ms and frames since it,
who moved it and why, the scroller, its scroll before → after, its height, and the element the
pad kept in place. A move no code claimed is marked ! (the browser's) or ~ (the reader's own).
  --since <duration>   only the moves of the last 500ms, 30s, 5m, 1h
  --json               the records as ndjson
\`?trace=scroll\` in a pad's address shows the last moves in the pad itself.`,
  },
  docs: {
    usage: '[<topic|block|plugin> | --all]',
    summary: 'how to write pads here: markdown, and a line per block by what it is for; read it before writing one',
    details:
      "Without arguments, the menu: how pads are written, and each block's line under what an agent wants to do (ask, show, arrange, mark). With a topic's name, how to work with workpad beyond writing a pad (`workpad docs listen`; the menu lists the topics). With a block's name, the docs of the plugin that brings it (`workpad docs tabs`); a plugin's name works too. With `--all`, every topic and every plugin's docs.",
  },
  events: {
    usage: '[--pad <p>] [--type <t>] [--since <time|id>] [--last <n>] [--follow]',
    summary: 'print recorded events as ndjson; marks nothing received',
    details: `${FILTERS}
  --since <time|id>    only those after an ISO time or an event id
  --last <n>           only the last n
  --follow             then print each new one as it comes`,
  },
  listen: {
    usage: '[--pad <p>… | --unfollowed] [--type <t>] [--wait [--timeout <s>] | --channel] [--agent <who>]',
    summary:
      "print what you haven't handled on the pads (the reader's answers, other agents' messages) and each as it comes; --wait stops at the first, --channel hands over to your channel",
    details: `${FILTERS}
  --pad again          several pads in one listen: it listens on each, and takes what comes on any
  --wait               stop once it printed: all there are, or with none, the first to come
  --timeout <seconds>  with --wait: exit 2 when nothing came
  --channel            make the pads yours and exit: your session's channel brings their answers
  --unfollowed         the pads no live session follows, for a coordinator: see below
  --agent <who>           who listens (else WORKPAD_AGENT, else the session an agent plugin names)

It prints, one line each, everything on the pad you haven't handled, also from before it started,
then each new one as it comes, and runs on: run it in the background. To get the next answer and
your turn back, --wait. In a session whose channel is confirmed (workpad agent ping), --channel
makes the pads yours (without --pad, every pad, also those made later) and exits: the channel
brings the reader's answers waiting there and what comes; other agents' messages from before that
someone already received are skipped, and it says how many (listen --wait hands them out). Each
counts as received by you. One you
received before and still haven't handled comes again, with "again": true. You handle one by
replying in its chat (or to it), or with workpad handled <id>; the reader's chat message or
comment only by the reply. Then it lists what is left:
answers to handle, chats waiting for your reply, questions still open.

Any number listen on a pad, and each hears everything there but its own events: agents can talk
to each other in the same chats. Without --pad it listens on every pad (in a project of the
machine's root, every pad of the root).

--unfollowed is for a coordinator, so no pad swallows an answer: it listens on every pad no live
session follows (in a project of the machine's root, in every project of the root, each line
with its \`project\` and \`url\`), and hands out the reader's answers there that no other agent
received. Following is listening now: a running listen on the pad, or a confirmed channel of a
session it belongs to; a subscriber that is gone, between turns, or whose channel was never
confirmed follows nothing. A pad drops out while someone follows it, and joins when its last
follower goes, as do new pads. What it hands out counts as received by you. With --channel your
confirmed channel takes these pads on (none becomes yours) and it exits.

A pad of an ssh remote is named by the remote, a colon and its path on that server: \`--pad
mini:rg/develop/workpad-dev\` (pad workpad-dev of the project the mini serves at /rg/develop, \`mini:
develop\` on the overview). The remotes are those the project's config names (\`remotes\`), or for a
project of the machine's root its config's; the server that serves the project relays them. The pad
becomes yours, as one of the project would: first what waits there for you (the reader's answers
not handled; of other agents' messages only those after you first followed it), then what comes,
each received there by you; with --channel your channel takes it on instead. A remote no config
names, or one too old for the relay, ends the listen saying so; one being reached is waited for.
\`workpad status\` says when you follow a remote's pad and nothing listens on it. Reply there with
append, handled and thread, each with that --pad.`,
  },
  append: {
    usage: '--pad <p> --type <t> [--data <json> | --file <file|->] [--text-file <file|->] [--settles [<form>,…]] [--quiet]',
    summary: "add an event to a pad's log, as the agent (a reply, a chat message)",
    details: `  --data <json>          its data, as JSON on the command line: for short data without markdown
  --file <file|->        its data, as JSON from a file, or - for standard input
  --text-file <file|->   markdown from a file, or - for standard input, as the data's "text" (with
                         --data or --file for the rest): a chat reply, without shell quoting
  --settles [<form>,…]   a chat reply that decides questions settles them: alone, the form whose
                         chat it is in; with names, those forms of the pad. Each links to the
                         message. A name the pad lacks appends nothing (exit 1)
  --quiet                a chat message that is status, not prose (a tool call, a progress line):
                         it shows in its chat, but is never unread or marked new, no listen or
                         channel hands it out, and it is no reply ("quiet": true in its data).
                         Not with --settles: a reply that decides a question is news

  workpad append --pad plan --type chat:message --data '{"chat":"pad"}' --text-file - <<'EOF'
  It's **done**: see [the logger question](#form:logger).
  EOF

It prints the new event's id (\`appended <id>\`): what \`workpad edit\` and a message's "replaces"
take; with --settles, then \`settled <forms>\`. The pad must exist: --pad names it as \`workpad get\`
does (\`plan\`, \`design/docking.md\`, its file); one with no file appends nothing (exit 1).
A chat message or a comment's reply is checked as \`workpad new\` checks a pad, rendered as it will
show: one with problems (a diagram that doesn't parse, a link to a place that isn't there) prints
them and appends nothing (exit 1). Without a server running, one is started to render it.
On a remote's pad (\`--pad mini:rg/develop/workpad-dev\`, see listen) it is appended there, as you,
through the server that serves the project; not with --settles.`,
  },
  handled: {
    usage: '<event id> [<event id>…] [--pad <remote pad>]',
    summary:
      'you are done with these answers: handled, so no listen hands them out again and nothing reminds you of them',
    details:
      "Replying in an answer's chat (or to it) handles it too. The reader's chat message or comment it refuses (exit 1, handling none of the ids): that gets its answer in its chat or thread, which handles it. An answer on a remote's pad: --pad names it (`--pad mini:rg/develop/workpad-dev`, see listen), and it is handled there, through the server that serves the project.",
  },
  thread: {
    usage: '<event id> [--pad <remote pad>]',
    summary:
      'an answer or chat message with its question: the form as written, the chosen options marked, its answers and its chat',
    details:
      "For acting on an answer you were handed (a listen, the channel) without piecing the question together from the pad and the log. Reads the pad and the log: no server needed. An answer on a remote's pad: --pad names it (`--pad mini:rg/develop/workpad-dev`, see listen), read there through the server that serves the project.",
  },
  status: {
    usage: '[--pad <p>]',
    summary:
      'per pad: questions without an answer, answers not received or not handled, chats waiting for a reply, who listens',
  },
  serve: {
    usage: '',
    summary:
      "run this project's server in the foreground; outside a project or for a project of the machine's root, the root's server",
  },
  migrate: {
    usage: '[--diff] [--write | --undo] [--root]',
    summary:
      "bring this project's data up to this workpad: show what the steps not yet run would change; --write keeps a copy and runs them",
    details: `A migration step changes the shape of what workpad keeps (the log's events, the pads' blocks and
links, files in .workpad/), for one owner: workpad itself or a plugin, each numbering its own steps
1, 2, 3…. A project records, per owner, the number of the last step it had in
.workpad/versions.json (none: every owner at 0; \`workpad init\` writes the newest numbers). Every
other command refuses a project with workpad's own steps left, and a server, \`check\` and this
one every owner's, naming this command. The machine config (~/.config/workpad/config.json) has
steps of its own, recorded in versions.json beside it; a project's .workpad/config.ts is never
rewritten: a step that needs it changed says what to change, and --write waits for it.

Without --write, nothing is written: per step, what it would change, counted.
  --diff               each changed line too (the log: each changed event)
  --write              copy .workpad to .workpad/backup/<time>/ (the newest 5 kept; the copy
                       has the token, and ignores itself in git), run the steps in order on the
                       data in memory, then write it and the record. A step that throws writes
                       nothing; a write that fails puts the copy back. Refused while a server
                       serves the project, naming it. Run twice, the second does nothing.
  --undo               put .workpad back as the newest copy has it (the record with it)
  --root               every project the machine config's root includes, one after another`,
  },
  skill: { usage: '[dir]', summary: 'print where the agent skill is, or link it into a skills folder' },
  paths: {
    usage: '[--write|--read]',
    summary: "the folders the root's server needs, for a sandbox wrapper to grant",
    details: `  --write              the root's folders and the server's state
  --read               the machine config and workpad itself`,
  },
  fetch: {
    usage: FETCH_USAGE,
    summary: "ask a plugin's route (`feed/latest?n=5`) or the core's (`wp/forms`), like curl; print the answer",
    details: `A relative URL is a plugin's route, <plugin>/<path> with its query (feed/latest?n=5 is
/api/feed/latest?n=5; \`workpad docs <plugin>\` lists its routes); wp/<call> is workpad's own API
(wp/forms?state=open, wp/stream for the log as it grows). Anything else is refused. The
project's server is started if it isn't running, and the request carries the project's token.

  -X <method>          the method (default GET; POST with -d)
  -d <body>            the body: text, @<file> for a file's content, @- for standard input, sent as is
  -H '<name>: <value>' a header, as often as needed

The body is printed as it comes. A text/event-stream answer prints one event's data per line, as each
comes, until the stream ends (or Ctrl-C). An answer that isn't 2xx goes to standard error, and it exits 1.

  workpad fetch 'feed/latest?n=5'
  git diff | workpad fetch review/diff -X POST -d @- -H 'content-type: text/plain'`,
  },
  help: { usage: '[command]', summary: "this overview, with the plugins' commands; with a command, its help (as <command> --help)" },
}

/** What every command takes: the folder it works from. */
export const GLOBAL_HELP = `  -C <folder>          run as if started in that folder (as git -C): its project, without cd;
                       before the command (after it too, for the built-in ones). WORKPAD_PROJECT=<folder>
                       does the same for scripts and spawned agents; -C wins over it`

/** `workpad <name> --help`: its usage, what it does, its options, and what every command takes. */
export async function commandHelp(name: string): Promise<string> {
  const h = COMMAND_HELP[name]
  if (!h) throw new Error(`no command ${name}`)
  const details = typeof h.details === 'function' ? await h.details() : h.details
  return [
    `usage: workpad ${[name, h.usage].filter(Boolean).join(' ')}`,
    '',
    h.summary,
    details ? `\n${details}` : '',
    `\nevery command:\n${GLOBAL_HELP}`,
  ]
    .join('\n')
    .trimEnd()
}

/** The overview's list of commands, one line each. */
export function commandList(): string {
  const lines = Object.entries(COMMAND_HELP).map(([name, h]) => {
    const head = `  workpad ${[name, h.usage].filter(Boolean).join(' ')}`
    return head.length < 36 ? `${head.padEnd(36)} ${h.summary}` : `${head}\n${' '.repeat(37)}${h.summary}`
  })
  return lines.join('\n')
}
