# opencode

The opencode plugin brings your answers to an
[opencode](https://opencode.ai) session without the agent having to wait
for them, and sends a turn that ends with something left on its pages on
once:

```ts
import opencode from '@bigmistqke/workpad/opencode'

export default defineConfig({
  plugins: [opencode()],
})
```

`workpad opencode install` writes the plugin opencode loads,
`.opencode/plugins/workpad.js` (`uninstall` removes it again). It runs
the project's own copy of workpad when it depends on one, so it can be
committed. opencode loads it when it starts in the project, with no flag:

- each command the agent runs is told its session (`OPENCODE_SESSION_ID`),
  so `workpad new` subscribes it to the page, and `workpad status` marks
  its pages;
- once the agent has run `workpad agent ping` and confirmed the pong that
  comes in (`workpad agent ping <code>`), your answers on its pages come into
  the session as a message as soon as it is idle, and count as received
  once they are in; no `listen` needs to run for the agent, and
  `workpad listen --channel` makes more pages its own;
- when a turn ends with something left on its pages, it goes on once, told
  what to do about it; a turn the plugin already sent on ends, and you see
  what is open (the Claude Code plugin's check does the same).

Problems (a hand-out that failed, say) are written to
`.workpad/opencode/channel.log`.

## How it works

opencode loads plugins into its own process, so the file `install` writes
holds no workpad of its own: it runs the project's. Its `shell.env` hook
sets the session; one `workpad opencode channel` per opencode process
answers each session's `workpad agent ping` with a pong, and once that is
confirmed listens on the session's pages, as a `listen` does, and says each
answer. The plugin sends these into their session once it is idle, with
the agent and model you last used there. At a turn's end it has the
channel look for the session's new pages at once and runs `workpad
opencode hook stop`, which says the same as the Claude Code plugin's. The
messages the plugin sends start with `[workpad]`, so
they are told apart from yours.
