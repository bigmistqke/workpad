# Claude Code

The Claude Code plugin brings your answers to an agent session without the
agent having to wait for them, and tells it what is open on its pages:

```ts
import claude from '@bigmistqke/whiteboard/claude'

export default defineConfig({
  plugins: [claude()],
})
```

With it, the Claude Code session is who runs whiteboard's commands (unless
`WHITEBOARD_AGENT` names it otherwise): `whiteboard new` subscribes it to the
page it makes, and `whiteboard status` marks that session's pages.
`whiteboard claude install` sets it up for the project: the channel, which
pushes your answers into the session, and the turn-end check, which sends a
turn on once when it ends with something left on its pages. `uninstall`
takes them out again, leaving other servers, hooks and settings as they
are. What they write runs the project's own copy of whiteboard when it
depends on one, so the files can be committed for everyone who works on it.

## Setting it up, in order

In a project where an agent should get your answers without waiting for
them:

1. `whiteboard init`, then add `claude()` to the plugins in
   `.whiteboard/config.ts` (example above).
2. `whiteboard claude install`: the channel in `.mcp.json`, the hooks in
   `.claude/settings.json`.
3. Start Claude Code with the channel:
   `claude --dangerously-load-development-channels server:whiteboard`. A
   session started before step 2 has no channel to load: start it again.
   At "New MCP server found", choose to use it; Esc disables it.
4. In the session, the agent runs `whiteboard agent ping`, and confirms the
   pong with `whiteboard agent ping <code>`.
5. The channel then follows the session's pages: those it makes with
   `whiteboard new`, also later ones. `whiteboard claude doctor` says what
   is missing when answers don't arrive.

## The channel

An MCP server, `whiteboard claude channel`, that Claude Code starts
with each session. Once the agent has checked that it works (below), it
listens on the pages that session is subscribed to (also ones it subscribes
to later), as a `listen` does, and pushes each answer you give there into the session, as a
message:

```text
<channel source="whiteboard" page="plan" id="mwv…" type="scope">plan: form scope: "Smaller" (id mwv…; …)</channel>
```

No `listen` needs to run for the agent, and it gets your answer while it
works; the answer counts as received once it is sent, and the form folds.
The session's pages are those it made or listened on; `whiteboard listen
--channel` makes more its own (every page without `--page`, also later
ones) and exits at once.

Claude Code starts the server also when the session was started without
the channel (without the flag below, with `-p`, or when an organisation's
policy turns channels off), and then drops what it sends without a word.
So the channel listens on nothing until the agent has run `whiteboard
ping`: the channel pushes a pong into the session, with a code, and the
agent confirms it with `whiteboard agent ping <code>`. Until then your pages say
nobody listens.

Channels are a research preview of Claude Code: a session loads one only
when started with

```sh
claude --dangerously-load-development-channels server:whiteboard
```

(an alias saves typing it). It works with Claude Code only: the push is
Claude Code's own extension of MCP. With many projects under one shared
server, registering it once for your user covers them all:
`claude mcp add --scope user whiteboard -- whiteboard claude channel`.
Problems (a hand-out that failed, say) are written to
`.whiteboard/claude/channel.log`.

It is two parts: the server in the project's `.mcp.json`, and a silent
SessionStart hook in its `.claude/settings.json` that tells it which
session it serves (on a resume, Claude Code starts it with an id the
conversation then leaves).

### When answers don't arrive

```sh
whiteboard claude doctor
```

checks, in the session, everything the channel needs, a line each with
what to do about one that fails: the channel in `.mcp.json` and that its
command answers; the server approved and disabled in no settings file
(`.claude/settings.json`, `settings.local.json`, `~/.claude/settings.json`,
the project in `~/.claude.json`, and in a git worktree without its own
`settings.local.json`, the main checkout's, where Claude Code writes an Esc
on "New MCP server found"); the session started with the flag above, in
the project's folder; the server up at the project's version; a channel
for this session; and its ping confirmed. `/mcp` doesn't list a disabled
server at all, so this is where to look. It changes nothing, and exits 1
when something is to fix.

## The turn-end check

A Stop hook in the project's `.claude/settings.json`: when a turn ends with
something left on the session's pages (a question nobody listens for, an
answer the agent didn't handle, a chat waiting for its reply), the turn
goes on once, telling the agent what to do about it (agents forget). A turn
the hook already continued ends, and you see what is open. It is the safety
net for a session started without the channel, and for an answer the agent
received and then forgot. An answer the channel sent that hasn't reached
the conversation yet (Claude Code holds a channel's message until the turn
ends) doesn't count: it comes as a turn of its own.
