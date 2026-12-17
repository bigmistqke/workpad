# workpad

A workpad for you and your agent.

Some things are too much for text in a terminal: a plan with open questions,
a comparison, the state of a long-running task. With workpad the agent
writes them as a markdown page, and you read the page live in your browser
next to the conversation. Every save updates the open page, and what changed
is marked until you've seen it. When the agent needs something from you, it
puts a form on the page. Your answer goes into a log the agent is waiting on.

It stays small: markdown files, one server per project, and one way to
interact (submitting a form). Everything else, from cards and diagrams to a
terminal at the bottom of the page, is a plugin.

> **Formerly whiteboard.** The package was `@bigmistqke/whiteboard`. To move a
> project over, install `@bigmistqke/workpad`, stop its server, and run
> `workpad migrate --write` in it: `.whiteboard/` becomes `.workpad/`, the
> log's events and the config's imports (`ctx.wb` → `ctx.wp`, `wb-` → `wp-`)
> take the new names, and the machine's folders move from `whiteboard` to
> `workpad`. Re-run `workpad claude doctor` for the MCP server and the skill.

## Install

In the repository you work in:

```sh
npm i -D @bigmistqke/workpad
npx workpad init                # creates .workpad/ with a pages folder
```

Then give your agent the skill that tells it how to use the workpad
([below](#the-agent-skill)).

Requires Node 22.18 or later (it runs the TypeScript config itself).

Without npm in the repository, or for every project at once, install the
command globally instead and run it as `workpad`:

```sh
npm i -g @bigmistqke/workpad
workpad init
```

A project needs no `node_modules` of its own: the server resolves the
package's imports in `.workpad/config.ts` itself, so a Rust or Go
repository can have a workpad too.

## Quick start

Write a page:

````sh
cat > .workpad/pages/plan.md <<'EOF'
# Release plan

::::grid{cols=2}
:::item[Parser :badge[done]]
Rewritten, all tests pass.
:::

:::item[Docs :badge[todo]]
Not started.
:::
::::

:::form[When do we ship the docs?]{name=ship}
- :radio[This week]{name=when recommended}
- :radio[Next week]{name=when}

:button[Decide]
:::
EOF
npx workpad show plan           # starts the server, prints http://localhost:4777/plan
````

Open the URL, then listen for the answer in another terminal:

```sh
npx workpad listen --wait --page plan --type ship
# {"id":"…","ts":"…","page":"plan","type":"ship","action":"Decide","data":{"when":"this week"}}
```

That round trip is the whole idea. In practice the agent writes the page and
runs `listen`; you read and answer.

Agents make their pages with `workpad new <name>`, which creates the file
under a name no other page has: `plan`, else `plan-2`, and so on, and
subscribes whoever runs it (`--agent`, `WORKPAD_AGENT`, or the session an
agent plugin names) to it. `workpad show <page>` and `workpad check
<page>` do too, so a page an agent writes is a page it follows, also one
it wrote straight into `.workpad/pages/`: following it hands the agent
what the reader answered there before, then each new answer. Several agents can work in one project without
writing into each other's pages, or on one page together: any number listen
on a page, and each hears the reader's answers and the other agents'
messages there.

What an agent **hears** (the answers its channel brings, and the pages it
is reminded of) follows from its role. With no role, an agent hears every
page once its channel is confirmed (`workpad agent ping`): one agent, one
workpad, nothing more to do. Several agents on one board get roles from the
config (`roles`, [guide](guide/configuration.md#roles-who-hears-what)): a coordinator hears every
page, a worker its job's pages and its own.

## How it works

A project is a folder with a `.workpad/` folder in it. Everything workpad keeps of a project is there; outside a project it
writes only the shared server's state, when you run one
([guide](guide/projects.md#many-projects-one-server)).

```
.workpad/
  config.ts       optional: what differs from the defaults (plugins, a stylesheet, options)
  pages/          the pages: pages/plan.md is served at /plan
  events.ndjson   the events, one JSON object per line: form submits, comments, replies,
                  and which ones an agent received and handled
  token           the secret for what runs code (the terminal)
  server.json     the port and process of the running server
  server.log      that server's output
```

Pages, the event log and the server files are gitignored by default.

- **One server per project,** or one for many ([guide](guide/projects.md#many-projects-one-server)).
  `workpad show` starts the project's server when it isn't running. It
  takes the port it had last time, else 4777 (or `$WORKPAD_PORT`), else
  the next free one.
- **Markdown, extended by plugins.** A page is markdown, and plugins add
  blocks to it: `:::form`, `:::grid`, `:::chat`, ```` ```mermaid ```` and
  the rest are built-in plugins, and a project can add its own.
- **Live pages.** Every save of a page updates the open tab in place, and
  blocks that changed are marked until you've seen them.
- **Repository files render too.** `/-/README.md` shows that file as a page,
  `/-/src/` lists a folder, and other text files show as highlighted code.
  Relative links between documents work the way they do in the repository.
  Credential files (`.env`, `*.pem`, `id_rsa`…) are never served, and
  nothing outside the project is.
- **Markdown never breaks a page.** A block nobody brings renders its
  content as plain markdown, and one that throws shows an error in place of
  that block only. A config that fails to load leaves pages as their raw
  text, with the error above it.
- **No HTML runs on a page.** Raw HTML in a page or a chat message shows as
  the text it is: workpad's blocks are the way to fold, ask or show a
  picture (`workpad check` names what to write instead). HTML meant to run,
  such as a sketch of an interface, goes in a `:::iframe`, sandboxed.

## Guide

- [Many projects, one server](guide/projects.md): one server for several projects, worktrees and folders.
- [Forms and answers](guide/forms.md): how a form asks and how its answer reaches the agent.
- [The API](guide/api.md): workpad's state as data, in JavaScript and over HTTP.
- [Commands](guide/commands.md): every `workpad` command and its options.
- [Configuration](guide/configuration.md): the project's config, roles and the hooks a stylesheet can count on.
- [Plugins](guide/plugins.md): the routes of the project's own, and writing a plugin.
- [Building a site](guide/site.md): pages as a static site.
- [Pages](guide/pages.md): the syntax of a page.
- [Contributing](CONTRIBUTING.md): working on workpad, and its design.

## A terminal on every page

The terminal plugin (`@bigmistqke/workpad/terminal`) puts a terminal
drawer at the bottom of every page, with tabs whose sessions outlive the
browser tab and the server; an agent can show you a page where your
drawer is. See [its README](plugins/terminal/README.md).

## Claude Code

The Claude Code plugin (`@bigmistqke/workpad/claude`) brings your
answers to an agent session without the agent having to listen for them,
through a channel that pushes them into the session, and sends a turn that
ends with something left on its pages on once, through a hook. See
[its README](plugins/claude/README.md).

## opencode

The opencode plugin (`@bigmistqke/workpad/opencode`) does the same for
an [opencode](https://opencode.ai) session, with a plugin opencode loads,
and needs no flag. See [its README](plugins/opencode/README.md).

## The agent skill

The package includes a skill: instructions that teach an agent where pages
go, how to write them, and how to wait for answers. It is a folder with a
`SKILL.md`, the format several coding agents read.

```sh
npx workpad skill                      # prints where the skill folder is
npx workpad skill ~/.claude/skills     # links it into Claude Code's skills folder
```

Link it into whichever folder your agent reads skills from. The link points
into the installed package, so the skill updates when you update workpad.
Agents that don't read skills can be pointed at the `SKILL.md` file directly.

## License

MIT
