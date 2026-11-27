# Claude Code

The Claude Code plugin brings your answers to an agent session without the
agent having to wait for them, and tells it what is open on its pages:

```ts
import claudeCode from '@bigmistqke/whiteboard/claude-code'

export default defineConfig({
  plugins: [claudeCode()],
})
```

With it, `whiteboard new` claims the page it makes for the Claude Code
session that ran it, and `whiteboard status` marks that session's pages.
It gets your answers to the agent in two ways, and `whiteboard claude-code
install` sets up both: the channel, which pushes them into the session, and
the reminders, which remind the agent of them as its turns end and with your
messages. `install channel` or `install reminders` sets up only one, and
`uninstall` (with the same choice) takes them out again, leaving other
servers, hooks and settings as they are. What they write runs the project's
own copy of whiteboard when it depends on one, so the files can be
committed for everyone who works on it.

## The channel

An MCP server, `whiteboard claude-code channel`, that Claude Code starts
with each session. Once the agent has checked that it works (below), it
listens on the pages that session claimed (also ones it claims later), as a
`watch` does, and pushes each answer you give there into the session, as a
message:

```text
<channel source="whiteboard" page="plan" id="mwv…" type="scope">plan: form scope: "Smaller" (id mwv…; …)</channel>
```

The agent needs no `wait`, and gets your answer while it works; the answer
counts as received once it is sent, and the form folds.

Claude Code starts the server also when the session was started without
the channel (without the flag below, with `-p`, or when an organisation's
policy turns channels off), and then drops what it sends without a word.
So the channel listens on nothing until the agent has run `whiteboard
ping`: the channel pushes a pong into the session, with a code, and the
agent confirms it with `whiteboard ping <code>`. Until then your pages say
nobody listens, and a `wait` can take them.

Channels are a research preview of Claude Code: a session loads one only
when started with

```sh
claude --dangerously-load-development-channels server:whiteboard
```

(an alias saves typing it). It works with Claude Code only: the push is
Claude Code's own extension of MCP. With many projects under one shared
server, registering it once for your user covers them all:
`claude mcp add --scope user whiteboard -- whiteboard claude-code channel`.
Problems (a page another wait holds, say) are written to
`.whiteboard/claude-code/channel.log`.

It is two parts: the server in the project's `.mcp.json`, and a silent
SessionStart hook in its `.claude/settings.json` that tells it which
session it serves (on a resume, Claude Code starts it with an id the
conversation then leaves).

## The reminders

Hooks in the project's `.claude/settings.json`:


- when a turn ends with something on the session's pages nobody listens for,
  the turn goes on once, telling the agent to start its wait (agents forget);
  a turn the hook already continued ends, and you see what is open;
- when you send a message, answers on the session's pages that no agent
  received come with it, and count as received from then on; answers it was given
  and hasn't handled, and chats waiting for its reply, are named;
- a new session starts with the same, plus what is open on other sessions'
  pages (not handed over: those answers stay for whoever waits on them).

With the channel, the reminders are the safety net: for a session started
without the flag, or an answer the agent received and then forgot.
