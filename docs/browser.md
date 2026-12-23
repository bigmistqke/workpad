# Showing the pad beside the conversation

Open the pad in a browser next to your pane instead of only printing the URL.
The user then reads the pad and talks to you side by side. Do this the first
time you show a pad in a session, or when the user asks to see one. In
workpad's own terminal drawer the pad is right around you; anywhere else,
the browser pane is whatever your environment or the user's instructions
name.

**One browser pane, a tab per pad.** The first pad opens a browser pane to
the right of yours; every later pad opens as a new tab in that same pane, not
in another pane or workspace. Later edits to a pad show up in its tab by
themselves, so open each pad once.

## In workpad's terminal drawer

When you run in a tab of the terminal drawer at the bottom of the user's
workpad pads (`WORKPAD_TERMINAL` is set, or the user says so), the
browser is right there:

```sh
workpad terminal open <file>     # the browser tab the user is in goes to that page; the drawer comes along
```

It works without `WORKPAD_TERMINAL` too (a sandbox may filter it out):
then it uses the drawer the user used last.

It replaces the pad the user is looking at, so open a pad when they asked
to see it or when you just wrote it for them, not while they read another.

## Anywhere else

Use the command your environment or the user's instructions (a CLAUDE.md, a
skill) give for opening a page in a browser pane beside yours. Do not guess
at one that nothing names: print the URL and say so.

- Open the pad without taking the keyboard from the conversation.
- If a command can read the open pad (a snapshot, a screenshot), use it to
  check how a pad renders instead of asking.
