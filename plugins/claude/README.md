# Claude Code

The Claude Code plugin brings your answers to an agent session without the
agent having to wait for them, and tells it what is open on its pages:

```ts
import claude from '@bigmistqke/workpad/claude'

export default defineConfig({
  plugins: [claude()],
})
```

With it, the Claude Code session is who runs workpad's commands (unless
`WORKPAD_AGENT` names it otherwise): `workpad new` subscribes it to the
page it makes, `workpad show` and `workpad check` to the page they name, and `workpad status` marks that session's pages.
`workpad claude install` sets it up for the project: the channel, which
pushes your answers into the session, and the turn-end check, which sends a
turn on once when it ends with something left on its pages. `uninstall`
takes them out again, leaving other servers, hooks and settings as they
are. What they write runs the project's own copy of workpad when it
depends on one, so the files can be committed for everyone who works on it.
`install` says which files it wrote, and ends with what it cannot know: whether
the session it runs in loaded the server it just wrote. It gives the command
that starts a session with the channel and the one that checks it,
`workpad claude doctor`.

## Setting it up, in order

In a project where an agent should get your answers without waiting for
them:

1. `workpad init`, then add `claude()` to the plugins in
   `.workpad/config.ts` (example above).
2. `workpad claude install`: the channel in `.mcp.json`, the hooks in
   `.claude/settings.json`.
3. Start Claude Code with the channel:
   `claude --dangerously-load-development-channels server:workpad`. A
   session started before step 2 has no channel to load: start it again.
   At "New MCP server found", choose to use it; Esc disables it.
4. Nothing to run: the session's start pings the channel (the SessionStart
   hook), the channel pushes a pong into the session, and the end of the
   turn the pong came in confirms it (the Stop hook finds its code in the
   session's conversation), saying so in a line. The agent can also run
   `workpad agent ping` and confirm the pong with `workpad agent ping <code>`
   itself, as in a session without the hooks.
5. The channel then follows the session's pages: those it makes with
   `workpad new` or shows or checks by name, also later ones, and brings
   what waited on them first: your answers, messages and comments, not
   what other agents said there before (what they say from then on comes
   as it comes). The channel belongs to the project of the
   folder Claude Code started in: a session started in another folder (a
   worktree) gets nothing from this project's pages, and `workpad show`
   says so (`nothing of yours listens on it here`), until the session moves
   its channel here (below). `workpad claude doctor` says what
   is missing when answers don't arrive.

## The channel

An MCP server, `workpad claude channel`, that Claude Code starts
with each session. Once the agent has checked that it works (below), it
listens on the pages that session is subscribed to (also ones it subscribes
to later), as a `listen` does, and pushes each answer you give there into the session, as a
message:

```text
<channel source="workpad" page="plan" id="mwv…" type="scope">plan: form scope: "Smaller" (id mwv…; …)</channel>
```

No `listen` needs to run for the agent, and it gets your answer while it
works; the answer counts as received once it is sent, and the form folds.
The session's pages are those it made or listened on; `workpad listen
--channel` makes more its own (every page without `--page`, also later
ones) and exits at once. Confirmed without a role, it hears every page from
the confirm on: what earlier sessions left waiting there isn't pushed, and
the confirm lists it, by page, with the command that takes one up.

Claude Code starts the server also when the session was started without
the channel (without the flag below, with `-p`, or when an organisation's
policy turns channels off), and then drops what it sends without a word.
So the channel listens on nothing until the agent has run `workpad
ping`: the channel pushes a pong into the session, with a code, and the
agent confirms it with `workpad agent ping <code>`. Until then your pages say
nobody listens. The hooks do both for it: the SessionStart hook pings (when
`.mcp.json` or `~/.claude.json` has the `workpad` server; a channel that
comes up within a minute after the hook ran is pinged then), and the Stop hook
confirms the pong once its code is in the session's conversation (its
transcript), never without it, and only a code of that session's own
channel.

Channels are a research preview of Claude Code: a session loads one only
when started with

```sh
claude --dangerously-load-development-channels server:workpad
```

It works with Claude Code only: the push is
Claude Code's own extension of MCP. With many projects under one shared
server, registering it once for your user covers them all:
`claude mcp add --scope user workpad -- workpad claude channel`.
Problems (a hand-out that failed, say) are written to
`.workpad/claude/channel.log`.

It is two parts: the server in the project's `.mcp.json`, and a
SessionStart hook in its `.claude/settings.json` that tells it which
session it serves (on a resume, Claude Code starts it with an id the
conversation then leaves) and pings it, silently.

### Moving the channel to another board

A session hears the board of the folder it started in. To hear another
board instead, say the one of a worktree that is a project of its own, the
agent runs, in the running session:

```sh
workpad -C .claude/worktrees/acp agent ping [--role <role>]
```

The channel lets go of the board it served (its pages are no longer
listened on, a ping there no longer finds it) and moves to that folder's
board. Its pong comes into the session as always, naming the folder to
confirm with (`workpad -C <folder> agent ping <code>`), and the Stop hook
confirms it as it does any pong. From the confirm on, the channel hears that
board's pages: what the role given hears there, by that board's config, or
without one every page. `workpad agent ping` in the session's own folder
brings it back, confirmed the same way. It works for a folder with a server
of its own as for one of a shared server's projects. The other folder's
config must have `claude()` among its plugins (it names the session there),
or the agent says who it is with `WORKPAD_AGENT`.

The channel and the ping meet in a file of the machine (beside the port
claims, in the temp folder): each channel registers the folder whose board
it serves, and a ping on a board where the session has no channel, while
one of its serves another, leaves it a request to move. The channel then
runs `workpad -C <folder> claude channel` itself and passes on what that
pushes.

### A page of another machine

A page on another machine's board, an ssh remote of the machine config
(`mini: develop` on the overview), comes to the same channel. It is named by
the remote, a colon and the page's path on that server:

```sh
workpad listen --channel --page mini:rg/develop/workpad-dev
```

The session follows it (a subscription in this board's log), and the
channel holds a line to the shared server for its remote pages, which relays
what comes there from then on: the reader's answers and other agents'
messages, never the session's own, the page named `mini:rg/develop/workpad-dev`.
The shared server reads each remote project's token over the tunnel's ssh
when the tunnel opens, keeps it in memory only, and follows each remote
project with one connection however many sessions follow its pages. The
agent replies there with the same `--page`: `workpad append`, `workpad
handled <id>`, `workpad thread <id>`, which go through the shared server with
the remote's token and are written as the agent's. It works in a project the
shared server serves. What the relay brings is not marked received on the
remote, and the turn-end check doesn't count it.

### When answers don't arrive

```sh
workpad claude doctor
```

checks, in the session, everything the channel needs, a line each with
what to do about one that fails: the channel in `.mcp.json` and that its
command answers; the server approved and disabled in no settings file
(`.claude/settings.json`, `settings.local.json`, `~/.claude/settings.json`,
the project in `~/.claude.json`, and in a git worktree without its own
`settings.local.json`, the main checkout's, where Claude Code writes an Esc
on "New MCP server found"); the session started with the flag above; the
server up at the project's version; a channel for this session; and its
ping confirmed. `/mcp` doesn't list a disabled server at all, so this is
where to look. It changes nothing, and exits 1 when something is to fix.

`.mcp.json` and the settings are read where Claude Code runs, which need
not be the pages' project: a wrapper can start a session in one folder (a
git worktree) with the pages of another. That folder is
`CLAUDE_PROJECT_DIR` when set, else the one the session's claude process
runs in, else the project's. When it differs, the doctor names both
(`pages: …; Claude's project: …`), and its fixes point at Claude's:
`workpad claude install --claude-dir <folder>` writes `.mcp.json` and the
hooks there.

## The turn-end check

A Stop hook in the project's `.claude/settings.json`: when a turn ends with
something left on the session's pages (a question nobody listens for, an
answer the agent didn't handle, a chat waiting for its reply), the turn
goes on once, telling the agent what to do about it (agents forget). A turn
the hook already continued ends, and you see what is open. The open forms
whose chat talked this turn are marked in it (the talk may have decided
one, and `workpad append --settles` closes it); a chat that talked is no
reason by itself to go on. For a page nobody listens on it proposes, in
order and only what can work in that session: when the channel is set up and
not confirmed, to confirm it (`workpad agent ping --wait`); when none can work
(no `workpad` server in `.mcp.json` or `~/.claude.json`, or the session started
without the flag, which it reads from the claude process when it can), how to
get one; and `workpad listen --wait --page …` only for a session that stays
without a channel (with a confirmed channel, a page it doesn't bring yet is taken
on with `workpad listen --channel --page …`, which exits at once). A flag it cannot read it does not guess: the channel then counts as set
up, and the ping settles it. It is the safety
net for a session started without the channel, and for an answer the agent
received and then forgot. On a page the session hears only from its
confirm on (no role: every page), it counts what came after the confirm or
was handed to it, not what earlier sessions left there. An answer the channel sent that hasn't reached
the conversation yet (Claude Code holds a channel's message until the turn
ends) doesn't count: it comes as a turn of its own. While the channel
serves another board (`workpad -C <folder> agent ping`), the hooks run as
that folder's: the turn-end check reads the pages the channel brings, and
confirms its pong there.
