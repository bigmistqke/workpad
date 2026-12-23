# Building a site

Docs can be written as pads: the agent drafts, you comment on passages, a
form settles a choice, a chat clears up a question. Kept in a folder of the
repository (`docs/`), they are live pads at `/-/docs/…` while you write
them. `workpad build` turns them into a site: plain HTML files with their
images and styles, links between them relative, for GitHub Pages or any
file host.

```ts
export default defineConfig({
  build: {
    pads: ['docs/**/*.md', '!docs/notes/**'],     // which pads and files, as globs; ! leaves out
    skip: ['form', 'chat', 'comments', 'draft'],   // plugins or blocks left out (this is the default)
    out: 'site',                                   // where it goes (default: site)
  },
})
```

```sh
workpad build                                   # as configured
workpad build 'docs/guide/*.md' --out preview   # or what is given, over the config
```

- **What is for writing is left out:** the live channel and the event log
  (so no answers, chats or comments), new-content marks and toasts, and the
  plugins and blocks in `skip`: their blocks render as nothing, their
  stylesheets, browser modules and what they add to the pad aren't included.
  A plugin's `slots` is asked with no request, since no browser asked for the
  pad: the terminal's drawer, which is only for the project's own browser,
  isn't there. Files a pad names (its images, an iframe's page) are copied
  beside it.
- **What is for reading stays:** tabs, the lightbox, ⤢ on
  windows, the theme toggle, the contents, details. Code and diagrams were
  rendered on the server, so the site loads no highlighter.
- **`:::draft`** is for what is there while you write and not after: a note
  to check something, two versions of a paragraph. It shows marked as a
  draft, and the build leaves it out.
- **Where pads land:** at their places below the folder they share, a
  README.md or index.md as its folder's index.html (`docs/api/forms.md` →
  `site/api/forms.html`). A link to a pad outside the build, or to a file
  outside that folder, stays as written, and the build says so.
- **The folder is the build's:** it is replaced on each build, and one that
  holds files a build didn't write is refused.

Open the site through a web server (`npx serve site`) rather than as files:
browsers don't run JavaScript modules from `file://`. The pads read either
way, but tabs, the lightbox and the theme toggle need the server.
