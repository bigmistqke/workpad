# Showing the page beside the conversation

Open the page in a browser next to your pane instead of only printing the URL.
The user then reads the page and talks to you side by side. Do this the first
time you show a page in a session, or when the user asks to see one. Which
browser depends on where you run: in workpad's own terminal drawer, the
page around it; in cmux, its own browser pane; in herdr, terminal-browser.

**One browser pane, a tab per page.** The first page opens a browser pane to
the right of yours; every later page opens as a new tab in that same pane, not
in another pane or workspace. Later edits to a page show up in its tab by
themselves, so open each page once.

## In workpad's terminal drawer

When you run in a tab of the terminal drawer at the bottom of the user's
workpad pages (`WORKPAD_TERMINAL` is set, or the user says so), the
browser is right there:

```sh
workpad terminal open <file>     # the browser tab the user is in goes to that page; the drawer comes along
```

It works without `WORKPAD_TERMINAL` too (a sandbox may filter it out):
then it uses the drawer the user used last.

It replaces the page the user is looking at, so open a page when they asked
to see it or when you just wrote it for them, not while they read another.

## In cmux

When `CMUX_WORKSPACE_ID` is set, you run in cmux, and its browser pane is a
native web view beside your terminal. The `cmux` command works from a sandbox,
so run it directly.

Find out whether your workspace has a browser pane already:

```sh
cmux tree        # this workspace's panes, their surfaces (tabs) with [browser], title and URL
```

- **No browser pane yet:** `cmux browser open <url>` opens one in a split to
  the right, without taking focus. It prints `surface=surface:N pane=pane:M`.
- **A browser pane already:** add the page as a tab in it, without taking
  focus from the user's terminal:

  ```sh
  cmux new-surface --type browser --pane pane:M --url <url> --focus false
  ```

  Not `cmux browser … tab new`: that moves keyboard focus into the browser,
  away from the conversation.

- Each tab's title in `cmux tree` is the page's title: one starting with `(!n)`
  has n forms waiting for the user.
- `cmux browser --surface surface:N eval '…'` (or `snapshot`, `get text`,
  `click <css>`, `screenshot --out <file>`) works in the user's open tab, so
  you can check how a page actually renders instead of asking. `cmux help
  browser` lists the commands.

## In herdr

When you run inside herdr (`HERDR_ENV=1`, and `HERDR_PANE_ID` names your pane)
and `terminal-browser` is on the PATH, it is the browser:

```sh
terminal-browser new-tab <url>
```

With no browser in your herdr tab yet, this opens one in a split to the right;
with one, it adds a tab to it. When there are several, it asks for one:
`terminal-browser ls` lists them with their key, and
`terminal-browser new-tab --browser <key> <url>` picks it.

**From a sandbox.** `terminal-browser` may be blocked inside your sandbox
("Operation not permitted"). herdr starts panes outside it, so run the command
in a short-lived pane and read what it printed:

```sh
herdr pane split --current --direction down --cwd "$PWD"     # JSON; the new id is result.pane.pane_id
herdr pane run <id> 'terminal-browser new-tab <url> 2>&1; echo DONE_$((40+2))'
herdr pane wait-output <id> --match DONE_42                  # the marker is computed, so the echoed command doesn't match it
herdr pane read <id> --source recent-unwrapped --format text
herdr pane close <id>
```

- `terminal-browser ls` shows each browser's tabs and their titles: a title
  starting with `(!n)` has n forms waiting for the user.
- `terminal-browser action -- snapshot` (or `eval "…"`, `click @e14`) works
  in the user's open browser, so you can check how a page actually renders
  instead of asking. `terminal-browser action --help` has the selectors.
- `herdr pane read` returns no text for a pane showing the browser itself,
  since it draws with graphics.
