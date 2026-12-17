# A terminal on every page

The terminal is a plugin: add it to the config.

```ts
import terminal from '@bigmistqke/workpad/terminal'

export default defineConfig({
  plugins: [terminal()],
})
```

`workpad terminal` prints a link that unlocks a terminal drawer at the
bottom of every page of the project, in that browser. Collapsed it's a bar;
open, it shows a terminal with tabs. Each tab is a session in a
pseudo-terminal, in a small host process of its own that the server starts.
So the sessions outlive the browser tab (switching pages, reloading or
opening a second browser tab shows the same ones) and the server: a
restarted server finds them where they were. The browser morphs the drawer
from one page into the next (a view transition across the page load), and
the server writes the current screens into each page, so it never shows
empty. Ctrl+\` opens and closes it.

Several browser windows can show the same tab. A tab has one size, the
size of the window you used last (opened the drawer, clicked or typed in
it); the others show it at that size, with a margin or cut off at the right,
until you use them.

Every tab is your shell. The tabs sit at the bar's right, "+" at its end
opens one, and "×" closes a tab and ends what runs in it. A tab started with
a program runs it inside your shell, and the shell takes over when it exits:
leaving `claude` leaves a prompt in the same tab, not a dead one. A tab whose
shell exited offers to start it again, as it was.

```sh
workpad terminal [page]             # the link that opens the drawer in this browser
workpad terminal --new              # a new tab with the shell
workpad terminal -- <program> …     # run a program in a new tab: -- claude --resume <id>
workpad terminal open <page>        # show a page where the drawer you used last is
workpad terminal stop               # end every tab and their host
```

An agent can show you a page: `workpad terminal open <page>` takes the
browser tab whose drawer you used last to that page, and the drawer comes
along. A program in a tab knows which tab it runs in (`WORKPAD_TERMINAL`)
and opens it where that tab's drawer is; without it, where you were last.

The terminal runs code, so it needs the project's token: `.workpad/token`,
made on first use and gitignored. The link (`/_/auth`) sets it as a cookie
that is only sent from the project's own pages (`Secure` when the server is
reached over https), and requests from another origin, another workpad
server on this machine included, are refused. Any plugin can ask the core whether a request has it.

It needs `node-pty`, an optional dependency; without it the drawer says what
to install. The host listens on `.workpad/terminal/host.sock`, which only
its owner can connect to, from the moment it is made, and leaves ten minutes after the last tab's program ended.

The token keeps other websites out, not agents: it is in the project, and so
is the config the server runs. **workpad runs with the rights of whoever
started its server, and adds none**, so start the server where your agents
run. If they run in a sandbox, start it from inside that sandbox (an agent
running `workpad show` does); the terminal and everything else it starts
are then boxed in the same way. A server started outside the sandbox lets an
agent reach past it, through the terminal or simply by editing `config.ts`.
