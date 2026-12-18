# Writing a plugin

How to extend workpad. The plugins in this folder are the built-in ones,
and the best examples. Each one has a `README.md` that says what it does and
how to use it; for those that add to pages it is what `workpad docs` tells
an agent writing them. This file is for writing a plugin of your own.

Everything that extends workpad is a plugin: syntax for pages,
behaviour on every page, commands, events. A plugin is an object with a
name, and everything it adds lives under that name, so two plugins can't
collide: its block `:::name`, its events `name:…`, its command
`workpad name`, its routes `/api/name/…` and its data folder
`.workpad/name/`. Local plugins go in `.workpad/plugins/`.

## A block: a checklist the reader ticks

A block is syntax: `:::name` around content, `::name` on a line, `:name`
inside a line, or a code fence of that name. It renders on the server, and
with a `client` it is mounted in the browser too.

```ts
// .workpad/plugins/checklist/index.ts
import { definePlugin, html, type DirectiveContext } from '@bigmistqke/workpad'

const toText = (node: any): string => node.value ?? (node.children ?? []).map(toText).join('')

export default function checklist() {
  return definePlugin({
    name: 'checklist',
    blocks: {
      checklist: {
        // what the browser part gets: the block's list items as text
        props: ctx => {
          const c = ctx as DirectiveContext   // a block (`:::checklist`), not a code fence
          return {
            name: c.attrs.name ?? 'checklist',
            items: (c.children as any[]).filter(n => n.type === 'list')
              .flatMap(list => list.children.map((item: any) => toText(item))),
          }
        },
        // shown until the client mounts, then replaced
        html: () => html`<ul class="checklist"></ul>`,
        client: 'client.js',   // in its public/ folder
      },
    },
    // its events, and whether a `wait` on the page hands them out (a tick is information: no)
    events: { 'checklist:tick': { description: '`{ checklist, item, checked }`' } },
    // for `workpad docs`, under a `# Plugin: checklist` heading the core adds
    docs: () => 'A list the reader ticks:\n\n    :::checklist{name=launch}\n    - Write the changelog\n    :::\n',
  })
}
```

```js
// .workpad/plugins/checklist/public/client.js: its public/ folder is served, nothing else of it
export default function mount(el, { name, items }, api) {
  const ticked = () => {
    const state = new Map()
    for (const e of api.events()) if (e.type === 'checklist:tick' && e.data.checklist === name) state.set(e.data.item, e.data.checked)
    return state
  }
  const draw = () => {
    const state = ticked()
    el.replaceChildren(...items.map(item => {
      const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !!state.get(item) })
      box.addEventListener('change', () => api.append('checklist:tick', { checklist: name, item, checked: box.checked }))
      const label = document.createElement('label')
      label.append(box, ' ', item)
      return label
    }))
  }
  draw()
  // the page's events, also the ones it appends itself, come back here
  return api.events.on(draw)
}
```

```ts
// .workpad/config.ts
import { defineConfig } from '@bigmistqke/workpad'
import checklist from './plugins/checklist/index.ts'

export default defineConfig({ plugins: [checklist()] })
```

An agent can wait for a tick by asking for it: `workpad wait --page
<file> --type checklist:tick`.

## Behaviour on every page: votes

A plugin can also put something on every page, and add commands:

```ts
// .workpad/plugins/votes/index.ts
import { definePlugin } from '@bigmistqke/workpad'
import { read } from '@bigmistqke/workpad/log'

export default function votes() {
  return definePlugin({
    name: 'votes',
    events: { 'votes:up': { description: 'the reader voted the page up' } },
    commands: {
      '': {
        description: 'print the votes per page',
        run(ctx) {
          const counts = new Map<string, number>()
          for (const e of read(ctx.eventsFile).events) if (e.type === 'votes:up') counts.set(e.page, (counts.get(e.page) ?? 0) + 1)
          for (const [page, n] of counts) console.log(`${page}: ${n}`)
        },
      },
    },
    docs: () => 'The reader can vote a page up: a `votes:up` event. `workpad votes` counts them.',
    // from setup: what the running server adds (routes, what it puts in its slots, the browser module)
    setup: () => ({ client: 'client.js' }),
  })
}
```

```js
// .workpad/plugins/votes/public/client.js
export default function mount(root, page, api) {
  const button = document.createElement('button')
  const draw = () => { button.textContent = `👍 ${api.events().filter(e => e.type === 'votes:up').length}` }
  button.addEventListener('click', () => api.append('votes:up'))
  api.slot('corner', el => {   // its own element in the page's corner, for floating buttons
    el.append(button)
    return () => button.remove()
  })
  api.events.on(draw)
  draw()
}
```

## What a plugin can have

- **`blocks`**, by name. A block has `html(ctx)` (the server's HTML; `ctx`
  has the block's attributes, label, content as mdast nodes (and a
  container's as written, `source`: an iframe's HTML), `toHtml`,
  `items()` (its `:::item[Title]` containers, as a grid's cards and tabs
  are), `fileUrl(src)` for the address of a file beside the page,
  `workpadUrl(name)` for that of workpad's own `@workpad/theme.css` and
  `base.css`, and more), `props(ctx)` (JSON for its client), `client` (a
  browser module, mounted per block), `style` (linked on pages that use it),
  `fence: true` to also take the code fences of its name (```` ```mermaid ````),
  `fence: 'any'` for the block that takes every code fence nobody else
  claims, `open(ctx)`: what it shows on its own, for a window around it,
  and `quiet: true` for a client block whose island is not the page's news
  (it changes on its own and says so itself, as a chat's thread does): the
  page's marker for new content passes over it.
  Block names are unique across a project's plugins. A block that lays
  its items out side by side (a grid's cards) writes `data-wp-items` on
  the element that holds them, so that what is new in it is marked per
  item, as a list's items are, not the block as a whole.
- **`compose(ctx)`**: itself around any block that names the plugin in its
  `compose` attribute, that block's HTML as `ctx.children` (see below).
- **`events`**, by type (`<plugin>:<what>`): a description each, and
  `handOut: true` for those an agent should get unasked, like a chat
  message, and `requires: ['chat', 'text']` for the `data` fields one can't
  be without (each a non-empty string): `workpad append` and the API refuse
  an event that lacks one. `forReader: true` for those that, from the
  agent, are messages for the reader: each waits for them (in the page's
  attention list) until the page sets their `seen` flag (`workpad:flag`)
  once its element, marked `data-wp-message="<event id>"`, was in view; with
  `anchor: d => 'chat:' + d.chat` for where one shows on the page, an element
  that is there whether or not the message is drawn (else `message:<id>`).
  `workpad docs` lists them. Anything the reader says that wants an
  answer is best a `chat:message` in the plugin's own chat (`api.chat`,
  below). A chat message is its chat and its text, nothing more: what the
  plugin knows (the passage a comment is on, a note's stretch of time) is an
  event of its own, and the chat is born about it (`api.chat(name, { source,
  about: <its id> })`), opening with its text. That event says where a reply
  goes with `replyIn: e => 'comment-' + e.id`: `workpad handled`
  refuses it and names that chat, and status and the turn-end reminders
  wait for the reply. `workpad check` warns about a handed-out event that
  carries what the reader wrote (`requires` `text`, or `forReader`) without
  one.
- **`chats.context(about, message, page)`** (experimental): what a message
  in a chat the plugin opened about an event of its own (`api.chat(name, {
  source: <its name>, about: <event id> })`) is about, read from that event
  (`about`; `message` is the message, `about` itself for the chat's
  opening): `{ say, show? }`. `say`, one short line, goes to
  the agent with the message (the line a channel brings, `workpad thread`,
  the archive); `show`, markdown with blocks, is drawn inside the message's
  bubble above its text, on the page, docked and in the list of chats gone
  from the page. A note on a stretch of audio returns
  `{ say: 'on consonants 0.57–0.68 s (dry)', show: ':wave-at{start=0.57 end=0.68}' }`
  from the note's `start` and `end`.
- **`style`**: a stylesheet on every page.
- **`docs`**: markdown for agents: how to write its blocks, what its events
  mean, how to answer.
- **`commands`**: `workpad <name>` and `workpad <name> <sub>`, with
  declared options that the core parses and checks. A command gets the
  project, its event log (`ctx.eventsFile`, for
  `@bigmistqke/workpad/log`), its folders (`dataDir`, `assetsDir`), its
  token and server, what is open on each
  page (`ctx.status`), handing out (`ctx.handOut`, what `wait` does), and
  the project's state as data through its server (`ctx.wp`, the client of
  `@bigmistqke/workpad/api`: forms, chats, agents, a live stream, hold
  and release).
- **`session()`**: the agent session a command runs in, for a plugin that
  knows how its agent says so.
- **`removed(events, ctx)`**: events gone from the log for good, all that
  went at once: by `workpad prune`, `workpad destroy`, and a page written
  without a block whose answers `--drop-answers` drops. Not by `workpad
  archive`, which keeps the page with what was said on it. For what the
  plugin keeps beside the log for those events only: the chat removes the
  pictures the removed messages name. `ctx` has the project and the
  plugin's `assetsDir`. A command of the plugin's own that removes events
  (`workpad chat prune`) sees to its own.
- **`check(page)`**: what is wrong on a page for the plugin that a render
  can't see, since it doesn't read the log, one sentence each, saying how
  to settle it. `workpad check` asks it of every page it checks, with the
  page's id, its rendered HTML, the data the render hands the browser (its
  islands) and its events, and lists what it says with the page's other
  problems. The chat plugin names the chats with messages whose block is
  gone from the page.
- **`setup(ctx)`**, which runs once per loaded config on the server. Its
  `ctx` has the project, the plugin's folder for its state (`dataDir`,
  `.workpad/<name>/`) and for the files it keeps (`assetsDir`,
  `.workpad/assets/<name>/`: a picture, an attachment; made the first time
  it is read), both ignored in git, `authorized(req)`, the
  config as written (`config`), the project's state through its server
  (`wp`, as a command's), `onChange(fn)` (hear what the server hears: a
  page changed, the log grew, an agent listens, a stylesheet changed; it
  gives the function that stops it) and `follow(page, { dir })` (a tab shows
  the page: watched, and counted; it gives the function that ends it). A
  route gets the same in its own `ctx`, as the guide's ["Routes of the
  project's own"](../guide/plugins.md#routes-of-the-projects-own) says. It returns:
  - `routes`, by method and path (`'POST /start'` is mounted at
    `/api/<name>/start`, `'GET /'` at `/api/<name>`, `'GET /files/*'` at
    `/files` and all below it), each a function `(req, ctx) => Response`
    from a web Request, as the guide's ["Routes of the project's own"](../guide/plugins.md#routes-of-the-projects-own) says.
    A route needs the project's token unless it says `auth: false`, which
    the core checks before its code runs. `json({ body, query }, fn)` makes
    one that takes and answers JSON, its fields checked first;
    `upgradeWebSocket(req)` makes its answer a WebSocket;
  - `slots`, markup for its element in the page's slots, there on the first
    render (see below), and `head` for `<head>`;
  - `client`, a module on every page, run once per page load.

**A plugin puts what it adds to the page in slots**, places the core owns:
`header` (the header bar, before the theme button), `aside` (a panel beside
the text), `bottom` (a drawer the page makes room for), `overlay` (over the
page) and `corner` (floating buttons and toasts). Each plugin has its own
element in each. Its `slots(req)` can render markup into them on the server,
so it is there on the first paint; its browser module mounts on its element
with `api.slot('bottom', el => unmount)`, handed to it whether the server
filled it or not, and what the mount returns runs when the element is taken
away. A plugin never looks the element up, and its markup names no
addresses: it names its files (`client`, `style`) and the core makes them.

**Scripts come from files.** Pages are sent with a Content-Security-Policy
whose `script-src` is the server itself: a `<script>` or an `onclick=` in
the HTML a block renders doesn't run, so its browser code goes in its
`client` module. An inline script in `head` or in a slot's markup does run
(the core allows each by its hash), for what has to happen before the
first paint, as the theme does. A form a block draws sends only to this
server, `<object>` and `<embed>` load nothing, and `<base>` is ignored.
Styles are not limited: `style=` works. Raw HTML in a page's markdown is
text, so a block's HTML is the only HTML on the page besides the frame's.

```ts
// server: the drawer, there on the first render
setup: () => ({
  client: 'client.js',
  slots: () => ({ bottom: html`<aside class="drawer">…</aside>` }),
}),

// browser (client.js): mounts on it
export default (root, page, api) =>
  api.slot('bottom', el => {
    const drawer = open(el.firstElementChild)
    return () => drawer.close()
  })
```

**A plugin can compose itself around other blocks.** With `compose`, a
block whose `compose` attribute names the plugin is put in what it returns,
the block's HTML as `children`, as a component gets what it wraps. The
window plugin is one: `::image{src compose=window}`, ```` ```mermaid {compose=window} ````
and `:::grid{compose=window}` all go in a window, and none of those blocks
knows of windows. A block says what it shows on its own with `open` (an
image's file), which a window's ↗ opens. Several named compose in the order
written, the first innermost: `compose=lightbox,window`. A name no plugin
composes is said in place.

```ts
definePlugin({
  name: 'window',
  compose: ({ children, label, open }) => windowFrame({ label, open, body: children }),
})
```

**A plugin's browser files live in its `public/` folder**, and only that
folder is served: its client modules, styles, images and fonts, never its
server code or the project's files beside it. `client` and `style` (a
plugin's and a block's) name files in it: `'client.js'`. `definePlugin` puts
it next to the module that calls it (`plugins/checklist/public/` for
`plugins/checklist/index.ts`); say another with `public: new URL('./assets/',
import.meta.url)`; a plain object plugin, or one written in the config, has
`.workpad/public/`. A file named outside it is a config error. Browser
code is JavaScript or TypeScript: a `.ts` file is served with its types
stripped (Node's type stripping, as for server code: types only, so no
`enum` or `namespace`, and imports name their `.ts` files). JSX still needs
building first. A block's `client` gets
`mount(element, props, api)` and may return a cleanup, run when the block
is replaced on a live update; it replaces the server's HTML when it mounts.
A page module (`setup`'s `client`) gets `mount(root, page, api)`. Both get
the page's `api`: its `events` and `append` (which comes back through
`events.on`), the `listeners`, `forms`, `attention` (what waits for the
reader on the page: questions, messages, changed blocks, each with the id
of the element it shows in, its `anchor`), `attentionIn(el)` (what of it is
in an element: to count what waits in a part of the page without knowing
what it is), `flag(ids)` to set the reader's `seen` flag, `onRendered`
(after a live update, to put back what it adds), the page's `frontmatter`
on the page handle (YAML, as parsed) and the plugin's own `settings` in it
(under `plugins:` by its name: `plugins: { toc: true }` is `true` for toc), `slot()` for its elements in the page's slots, `toast()` for a label stacked in
the page's corner (top right, under the header) that says what is going on and goes there (one that hides after a
few seconds, or one that stays with a count), `badge()` for counts in the
tab title, `jumpTo(el)` to take the reader to a place on the page (as a link does), `blocks(markdown)` for workpad's own blocks inside what it draws
itself (HTML the server renders as on the page, whose blocks mount once it is
in the page's content: `::chat{name=…}` gives a thread under each of its own
notes), `chat(name, { source })` for a chat headless, to draw one of its
own (below), the `theme`, and `url(path)`: the address of one of the
project's server routes as this page requests it (`api.url('/api/votes/count')`).
Ask for the plugin's routes through it rather than writing `/api/…`: under a
shared server a project is served below a path (`/rg/develop`). Every value
that changes is called for what it
is now and has `.on(fn)` for each change: `api.events()`,
`api.events.on(draw)`, `page.frontmatter.on(…)`. Files beside a browser module that are browser
assets (scripts, styles, images, fonts) are served too.

Something that covers the bottom of the window says how much in
`--wp-inset-bottom`, and the page keeps clear of it. A plugin can't be
named like a built-in command or a folder of the core.

## Looking like the rest of the page

A block that draws its own interface looks like workpad when it leaves
the page's styles alone:

- **Plain elements are styled already.** `button`, `input`, `textarea` and
  `select` get the page's look (font, padding, border, focus ring, light
  and dark) from the base stylesheet. Use them bare: a block that sets their
  background, border or font looks home-made next to the forms around it.
  The same goes for the `kbd` and `code` it draws, and tables and lists in
  markdown it renders.
- **Colours and sizes are variables on `:root`:** `--text`, `--muted`,
  `--bg`, `--surface`, `--tint` (a subtle fill), `--border`, `--accent` (and
  `--accent-text` on it), `--ok`, `--warn`, `--bad`, `--wp-sending` (what
  is on its way), the type sizes `--text-size` and `--ui-tiny`, the spacing
  steps `--space-xs` … `--space-2xl`, and `--radius-sm`. Each one is right
  in both themes, so a block needs no dark mode of its own. A canvas reads
  them with `getComputedStyle`, and draws again when `api.theme` changes.
- **Don't build what workpad has.** A thread of messages is a chat:
  `::chat{name=…}` in the block's markdown, or through `api.blocks()` for
  things the reader makes in the browser (a note under each of them). It
  brings drafts, sending, unread marks and the agent's replies as small
  pages; one of the block's own has none of that.
- **A chat of its own, on workpad's** (experimental): `api.chat(name, {
  source: '<plugin>', about? })` is the chat without its window:
  `messages()` (each with `from`, `text`, `sending`, `quiet`; the first is
  the `about` event when there is one, marked `opening`), `unread()`,
  `delivery()` (where the reader's latest went), `send(text)` (optimistic;
  the first writes the chat's birth, so the chat is the plugin's and never
  "gone" from the page; `birth()` writes it on its own, as a new note
  does), `markRead()` and `bindComposer(textarea)`, which makes a textarea of the
  plugin's the chat's box: Enter sends, the draft is kept, pictures pasted
  go with the message, a message that never got there goes back in the box.
  In a Solid client, `useWorkpad().chat(name)` gives the same as signals.
  Keep each message's element on the page while it is hidden, with
  `id="message:<id>"` (and `data-wp-message="<id>"` on an agent's), or
  unread can't be read. To draw the messages as a chat does, without its
  window, put `::chat-thread{chat=<name> chrome=bare}` through
  `api.blocks()`.

## Keys and files

- **A button on other plugins' windows.** A plugin that offers an action on
  windows it doesn't draw (the dock's ↘ on a chat) renders its button once
  on the page, in a template:

  ```html
  <template data-wp-window-button for="[data-wp-dockable]">
    <button type="button" class="wp-window-button" command="--dock" commandfor>…</button>
  </template>
  ```

  The page copies its content into the button area of the bar
  (`.wp-window-buttons`) of every window that `for` matches, a CSS selector
  on the window itself, as each window appears and after every update, and
  takes the copy out once the window or the template is gone. In each copy
  every `commandfor` is set to that window's id (a window without one is
  given one), so a press sends the command (HTML's invoker commands) to the
  window: listen for `command` on the document, in the capture phase, as a
  command doesn't bubble, and read `event.command` and `event.target`. The
  core knows nothing of what the button does. Match `for` on what a block
  states it can be, the way HTML's `draggable` does: a chat's window says
  `data-wp-dockable`, and the dock offers ↘ on whatever does. A window
  drawn with `windowFrame` has the button area; a block that draws its own
  bar puts an empty `<span class="wp-window-buttons">` in it.

- **What is no longer on the page.** After the content the page has one
  `<details data-wp-frame="gone">`, "No longer on this page", for
  what a plugin keeps but the page no longer shows (the chat plugin's chats
  whose block is gone, the comments plugin's threads whose text is). Put a
  section of your own in it, found by that attribute in the browser, with a
  heading (an `<h3>`) that says what it holds and how many: "2 chats". Set
  `hidden` on it, or take it out, while it holds nothing. ☰ lists what is
  in it under Dangling (a chat window in it, and an element opening a
  thread in a slot, `aria-controls`); the page keeps the details hidden
  until something in it is gone to, and its summary names
  their headings ("2 chats, 1 comment thread"). The sections are laid out
  in a column by their CSS `order`, from your stylesheet (the chats' is 1,
  the comment threads' 2), so which plugin draws first doesn't move them.
  Going to something in it (`api.jumpTo`, a link) shows it, unfolded;
  folded by the reader, it is hidden again.

- **Keys.** The page has its own keys, and space scrolls it. A block that
  takes keys (play, switch) listens on its own element, made focusable
  (`tabIndex = 0`) and focused when the reader clicks in it, never on
  `window`; and it leaves keys alone while the target is a text field.
  Give each key a visible button too, so nothing depends on focus.
- **Files.** A file in the repository is served at `/-/<path>` as it is,
  any type (an image, a WAV, a PDF): `ctx.fileUrl(src)` gives its address
  from a path relative to the page, and a link in the block's markdown is
  rewritten to it already. Files the repository ignores in git are served
  too; the config's `files` setting is what leaves things out.

## Patterns in the built-in plugins

| want | look at |
| --- | --- |
| a block with a browser part | `checklist` above; `tabs/` |
| a block around other blocks (`compose`) | `window/`, `lightbox/` |
| markup there on the first paint, a drawer the page makes room for (`bottom`) | `terminal/` |
| a button in the header bar and a panel beside the text (`header`, `aside`) | `toc/` |
| things over the page, placed in document coordinates (`overlay`) | `comments/` |
| a browser module that works on every page's content | `code/` (measures code blocks), `lightbox/` |
| events an agent gets, answered in place | `chat/`, `comments/` |
| commands and routes | `terminal/` (both), `claude/`, `opencode/` (commands) |
