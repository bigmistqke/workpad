# Contributing

## Working on workpad

To find which file does what, run `node_modules/.bin/codemap` (or `codemap <folder>`, `codemap <file>` for a folder or a file's exports) instead of reading the large files; the `codemap` skill from the [codemap repo](https://github.com/bigmistqke/codemap) teaches an agent the same. It reads the one-line JSDoc header at the top of each source file: give a new file a header that says what the file is for, in terms a code change won't outdate (no function names, lists or formats), and edit it only when the file's purpose changes. `npm run check` fails when a header is missing.

Workpad is TypeScript. An installed package runs its build from
`dist/`, because Node won't run TypeScript inside `node_modules`. A clone
can run from source instead, so a change needs no build:

```sh
git clone https://github.com/bigmistqke/workpad && cd workpad
npm install
ln -sf "$PWD/bin/workpad.ts" "$(npm prefix -g)/bin/workpad"   # your global `workpad` runs the source
npm run dev            # rebuilds the browser code as you change it
```

`workpad` then runs from source in every project on your machine. That
includes the server it starts, and what a project's config imports from
the package (the plugins), so a project needs nothing of its
own for this. What a change takes:

| what you change | what it takes |
| --- | --- |
| a plugin's server side (its blocks, commands, routes) | nothing: the server reloads open pages |
| browser code (a plugin's `client.ts`/`client.tsx`, `src/client/`) | `npm run dev` running; open pages reload |
| the core (`src/`, `bin/`, the markdown engine in `src/pages/`) | restart the project's server; commands pick it up on their next run |

Restarting a project's server: stop the process in
`.workpad/server.json` (`kill $(node -p "require('./.workpad/server.json').pid")`),
and the next `workpad show` starts it again from the current source.
Running commands that started before a change (a `listen`, the Claude
channel) keep the code they started with until they are started again;
they do pick up changes to the project's config and its local plugins.

Don't use `npm link` for this: it links `workpad` to the build, which
changes only when you run `npm run build`. Without a global command,
`node bin/workpad.ts <command>` works from inside the clone.

- Tests run the code from source: both runners start their processes with `--conditions=source`
  (in `NODE_OPTIONS`, so the servers and commands a test starts have it too), which makes
  `@bigmistqke/workpad*` imports mean the `source` files of `package.json`, not `dist/`. So there is
  one copy of each module, and no `npm run build` before a test. The browser bundles in `dist/` (the
  page, the runtime, each plugin's client and styles) are rebuilt by the runners, `node build.ts --browser`
  (3 s), when one is missing or a source is newer; don't rebuild `dist/` during a run, the test
  servers watch it. A test file run by hand with `node --test` needs `NODE_OPTIONS=--conditions=source`
- `npm test`: the unit tests (`node:test`). A test that fails runs again, and so does a browser
  test file: up to `WORKPAD_TEST_RETRIES` times (default 2, `0` turns it off). One that passes on a
  retry is reported as flaky at the end of the run and kept in `scratch/flaky.ndjson`; it doesn't fail the run
- `npm run test:browser`: forms, comments and the terminal in a real browser
  (Playwright; `npx playwright install chromium` once). Each test runs a
  throwaway project with its own server, from source. The files are dealt to
  lanes (`WORKPAD_TEST_CONCURRENCY`, else one per CPU up to 8, less the
  CPUs other work keeps busy as the run starts, at least 2), each lane about as long by
  the times earlier runs left in `scratch/test-times.json`, the slowest first;
  a lane runs its files one after the other in one process
  (`--test-isolation=none`), with one Chromium of its own
  (`WORKPAD_TEST_ISOLATION=process`: a process per file;
  `WORKPAD_CHROMIUM=shared`: one Chromium for every lane, slower). Each file's output is printed
  whole when it finishes. Name files to run only
  those; options (`--test-name-pattern=…`) go to each file's `node --test`
- `npm run test:changed`: only the tests for what changed against `main` (committed or not;
  `--since <ref>` for another commit): the unit tests that import a changed file, directly or
  through others, then the browser tests for it: a test file that changed, one named after a
  changed file or naming it. All of them when `package.json` changed, and every browser test
  when `test/browser/project.ts` or the build did. It prints which and why; `--list` stops
  there, `--unit` or `--browser` runs only those (`npm run test:browser:changed` is `--browser`).
  Use it while working; the full suites before a merge
- `npm run check`: type-check everything
- `npm run build`: build `dist/`, what the package ships; `node
  dist/bin/workpad.js` runs it as an installed copy would
- `npm run release`: type-check and test, then release the version at the top
  of `CHANGELOG.md`: bump `package.json` to it, commit and tag it as
  `Release vX.Y.Z`, push, publish to npm, and make the GitHub release with that
  section as its notes (`gh`). Write the section first, for the people who use
  workpad: what they can do now, not how it was built. Publishing reads the
  token from `NPM_TOKEN` (`.npmrc`); it needs a granular token that may publish
  without a one-time password

## Design

[DESIGN.md](https://github.com/bigmistqke/workpad/blob/main/DESIGN.md)
records how workpad works and why: the principles, the engine, the
plugin contract and the page in the browser.

## Working agreement

A design is settled on a one-page sketch before it is built. Draw the
design on one page (a workpad page, or a sketch in it: what it looks like,
what it does, what it leaves out), and the person reviewing it says go or
what to change. Build only after that, and when the build turns up
something the sketch didn't settle, go back to the page, not to a guess.
