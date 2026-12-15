import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { MIGRATIONS, migrate, type Migration } from './migrate.ts'
import { parseMarkdown, type MdNode } from './pages/markdown.ts'

const CLI = fileURLToPath(new URL('../bin/workpad.ts', import.meta.url))
const only = (name: string): Migration[] => MIGRATIONS.filter(m => m.name === name)

/** `before` migrated (by `migrations`) is `after`, and `after` migrated again is itself. */
function migrates(before: string, after: string, migrations: Migration[] = MIGRATIONS) {
  assert.equal(migrate(before, migrations).source, after)
  const again = migrate(after)
  assert.equal(again.source, after, 'a second run changes nothing')
  assert.deepEqual(again.applied, [])
}

/** The directives of a parsed page, by name. */
function directives(source: string): string[] {
  const names: string[] = []
  const walk = (n: MdNode) => {
    if (n.type.endsWith('Directive')) names.push(n.name)
    n.children?.forEach(walk)
  }
  walk(parseMarkdown(source))
  return names
}

test('steps are tabs: count goes, other attributes stay, links to #step: go to #tab:', () => {
  migrates(
    `See [the copy](#step:copy).

:::::steps[Migration]{count wide}
:::item[Copy]
x
:::
:::::

[ref]: ./other.md#step:switch
`,
    `See [the copy](#tab:copy).

:::::tabs[Migration]{wide}
:::item[Copy]
x
:::
:::::

[ref]: ./other.md#tab:switch
`,
    only('steps → tabs'),
  )
  assert.equal(
    migrate(':::steps{count}\n:::item\nx\n:::\n:::\n', only('steps → tabs')).source.split('\n')[0],
    ':::tabs',
  )
})

test('a callout is an alert: its type from .class or type=, a note without; the title after the type', () => {
  migrates(
    `:::callout[Heads up]{.warning}
Solid 2 is a release candidate.

- one
- two
:::

:::callout{type=danger}
Careful.
:::

:::callout
A note.
:::
`,
    `> [!WARNING] Heads up
> Solid 2 is a release candidate.
>
> - one
> - two

> [!DANGER]
> Careful.

> [!NOTE]
> A note.
`,
  )
})

test('a callout in a list item keeps its indentation, and one in a callout is an alert in an alert', () => {
  migrates(
    `- an item

  :::callout[Inside]{.tip}
  Indented.
  :::
`,
    `- an item

  > [!TIP] Inside
  > Indented.
`,
  )
  migrates(
    `::::callout[Outer]
Before.

:::callout[Inner]{.success}
Nested.
:::
::::
`,
    `> [!NOTE] Outer
> Before.
>
> > [!SUCCESS] Inner
> > Nested.
`,
  )
})

test("a grid's items at its shallowest headings are items, deeper headings their content", () => {
  migrates(
    `:::grid{cols=2}
## Parser :badge[done]
Reads it.

### Details
More.

## Renderer
Writes it.
:::
`,
    `::::grid{cols=2}
:::item[Parser :badge[done]]
Reads it.

### Details
More.
:::

:::item[Renderer]
Writes it.
:::
::::
`,
  )
})

test('tabs split at --- have untitled items, and what comes before the first is one too', () => {
  migrates(
    `:::tabs
Intro.

---
Second.

---
Third.
:::
`,
    `::::tabs
:::item
Intro.
:::

:::item
Second.
:::

:::item
Third.
:::
::::
`,
  )
})

test('a lone form or details in a timeline is an item as it is; a container in an item gives it more colons', () => {
  migrates(
    `::::timeline
### Plan :when[Monday]
:::details[Why]
Because.
:::

---
:::form{name=go}
Go? :button[Yes]
:::
::::
`,
    `:::::timeline
::::item[Plan :when[Monday]]
:::details[Why]
Because.
:::
::::

:::form{name=go}
Go? :button[Yes]
:::
:::::
`,
  )
})

test('the containers around a converted block take more colons, and one indented in a list keeps its indentation', () => {
  migrates(
    `::::form{name=deploy}
Ship?

:::grid{cols=2}
### :radio[Staging]{name=env}
A copy first.

### :radio[Production]{name=env}
Reversible.
:::
::::
`,
    `:::::form{name=deploy}
Ship?

::::grid{cols=2}
:::item[:radio[Staging]{name=env}]
A copy first.
:::

:::item[:radio[Production]{name=env}]
Reversible.
:::
::::
:::::
`,
  )
  migrates(
    `- a list item

  :::grid
  ### A
  One.
  :::
`,
    `- a list item

  ::::grid
  :::item[A]
  One.
  :::
  ::::
`,
  )
})

test(':check is :checkbox', () => {
  migrates(
    ':::form{name=x}\n- :check[Android]{name=phones}\n- :check[iOS]{name=phones other}\n:::\n',
    ':::form{name=x}\n- :checkbox[Android]{name=phones}\n- :checkbox[iOS]{name=phones other}\n:::\n',
  )
})

test('an ansi fence with a title is put in a window, as its title did', () => {
  migrates('```ansi {title="npm test"}\nok\n```\n', '```ansi {compose=window title="npm test"}\nok\n```\n')
  migrates('```ansi title=build\nok\n```\n', '```ansi compose=window title=build\nok\n```\n')
})

test("a chat's expand is height=auto and its fill height=stretch; a height it says stays", () => {
  const m = only('chat height')
  migrates('::chat{name=page expand}\n', '::chat{name=page height=auto}\n', m)
  migrates('::chat[Talk]{name=page fill}\n', '::chat[Talk]{name=page height=stretch}\n', m)
  migrates(':::chat{expand name=notes}\nAbove.\n:::\n', ':::chat{height=auto name=notes}\nAbove.\n:::\n', m)
  migrates('> ::chat{name=a fill=""}\n', '> ::chat{name=a height=stretch}\n', m)
  migrates('::chat{name=a expand height=20rem}\n', '::chat{name=a height=20rem}\n', m)
  migrates('::chat{name=a expand fill}\n', '::chat{name=a height=auto}\n', m)
  // not a chat's, and code, stay
  const as = '::tabs{expand}\n\n```md\n::chat{expand}\n```\n\n`::chat{fill}`\n'
  assert.equal(migrate(as, m).source, as)
  assert.equal(migrate('::chat{name=a expand}\n\n::chat{name=b fill}\n', m).applied[0]!.changes, 2)
})

test("a frame's, a chat's or a box's height inside a box with a height goes: the box decides", () => {
  const m = only('heights in a box')
  // in tabs with a height: an item's frame, a chat, a window and what is in it
  migrates(
    '::::tabs{height=340}\n:::item[A]\n::iframe{src="a.html" height=640 wide}\n:::\n:::item[B]\n::chat{name=b height=20rem}\n:::\n::::\n',
    '::::tabs{height=340}\n:::item[A]\n::iframe{src="a.html" wide}\n:::\n:::item[B]\n::chat{name=b}\n:::\n::::\n',
    m,
  )
  migrates(
    '::::window[W]{height=500}\n:::iframe[S]{height=300}\n<p>x</p>\n:::\n::::\n',
    '::::window[W]{height=500}\n:::iframe[S]\n<p>x</p>\n:::\n::::\n',
    m,
  )
  // room passes down: a box in the box gives up its own, and so does what is in it
  migrates(
    ':::::window{height=600}\n::::tabs{height=300}\n:::item[A]\n::iframe{src="a.html" height=200}\n:::\n::::\n:::::\n',
    ':::::window{height=600}\n::::tabs\n:::item[A]\n::iframe{src="a.html"}\n:::\n::::\n:::::\n',
    m,
  )
  // a box without a height decides nothing; a frame in a details in the box is not in its room; code stays
  const as =
    '::::tabs\n:::item[A]\n::iframe{src="a.html" height=560}\n:::\n::::\n\n::::window{height=300}\n:::details[More]\n::iframe{src="b.html" height=200}\n:::\n::::\n\n```md\n::::tabs{height=1}\n::iframe{height=2}\n::::\n```\n'
  assert.equal(migrate(as, m).source, as)
})

test("a frame's height in tabs without a height goes: it is as tall as what it shows", () => {
  const m = only('frame heights in tabs')
  // in an item, a page's frame and a sketch; the rest of their attributes stay
  migrates(
    '::::::tabs\n::::item[A]\n::iframe[Cell label, A]{src="label-a.html" height=560 wide}\n::::\n::::item[B]\n:::iframe[S]{height=300 compose=""}\n<p>x</p>\n:::\n::::\n::::::\n',
    '::::::tabs\n::::item[A]\n::iframe[Cell label, A]{src="label-a.html" wide}\n::::\n::::item[B]\n:::iframe[S]{compose=""}\n<p>x</p>\n:::\n::::\n::::::\n',
    m,
  )
  migrates(
    '::::tabs{same-height}\n:::item\n::iframe{src="a.html" height=640}\n:::\n::::\n',
    '::::tabs{same-height}\n:::item\n::iframe{src="a.html"}\n:::\n::::\n',
    m,
  )
  // a frame outside tabs, one in a details in an item, tabs with a height (a box: the migration before), and code stay
  const as =
    '::iframe{src="a.html" height=560}\n\n::::tabs\n:::item[A]\n::details[More]\n:::\n::::\n\n::::tabs{height=340}\n:::item[A]\n::iframe{src="a.html" height=600}\n:::\n::::\n\n```md\n::::tabs\n::iframe{height=2}\n::::\n```\n'
  assert.equal(migrate(as, m).source, as)
})

test('a progress marker alone on its line goes with its line', () => {
  const only = MIGRATIONS.filter(m => m.name === 'progress markers')
  // between two paragraphs: the line, and one of the blank lines around it
  migrates('## The probe\n\n:progress{id=probe}\n\nCaptures 3 and 4.\n', '## The probe\n\nCaptures 3 and 4.\n', only)
  // under a paragraph's line, in a quote, at the page's end without a newline
  migrates('Building it:\n:progress{id=build}\nNext.\n', 'Building it:\nNext.\n', only)
  migrates('> Running\n> :progress{id=x}\n', '> Running\n', only)
  migrates('# Jobs\n\n:progress{id=x}', '# Jobs\n', only)
  migrates('# Jobs\n\n:progress{id=x}  \n', '# Jobs\n', only)
})

test('a progress marker in a sentence goes with the space before it', () => {
  const only = MIGRATIONS.filter(m => m.name === 'progress markers')
  migrates('Captures 3 and 4 :progress{id=probe}\n', 'Captures 3 and 4\n', only)
  migrates('The probe :progress{id="probe"} runs, then the build.\n', 'The probe runs, then the build.\n', only)
  // at the line's start: the space after it
  migrates(':progress{id=probe} captures 3 and 4\n', 'captures 3 and 4\n', only)
  // two side by side, and one with a label
  migrates('Both :progress{id=a} :progress{id=b} run.\n', 'Both run.\n', only)
  migrates('Done :progress[x]{id=x}.\n', 'Done.\n', only)
  assert.equal(migrate('Two :progress{id=a} and :progress{id=b}.\n', only).applied[0]!.changes, 2)
})

test('a page without progress markers is left as it is', () => {
  const page = '# Jobs\n\nThe progress of the import is in the corner.\n\n`:progress{id=x}` is how it was written.\n'
  assert.equal(migrate(page).source, page)
  assert.deepEqual(migrate(page).applied, [])
})

test('code fences and inline code are left as they are', () => {
  const page = `# The old syntax

Write \`:::steps\`, \`:check[x]\` and \`:::callout{.warning}\` no more.

\`\`\`\`markdown
:::steps{count}
### A
:::callout[Hi]{.warning}
x
:::
:check[y]{name=z}

---
B, see [it](#step:a)
:::
\`\`\`\`

~~~ansi
\`\`\`ansi {title=x}
~~~
`
  assert.equal(migrate(page).source, page)
  assert.deepEqual(migrate(page).applied, [])
})

test('a page in the current syntax is left exactly as it is', () => {
  const page = `- a list item

  :::details[Why]

  Spaced out.
  :::

::::grid
:::item[A]
x
:::

:::form[B]{name=b}
:checkbox[Yes]{name=y}
:::
::::

> [!WARNING] Careful
> Read this.

:::tabs
:::
`
  assert.equal(migrate(page).source, page)
})

test('every 0.14 syntax change in one page: nothing old is left, and the summary names each migration', () => {
  const before = `::::steps[Rollout]{count}
### Copy
:::callout{.warning}
Staging first.
:::

### Switch
:::form{name=go}
:check[Done]{name=done}
:::
::::

\`\`\`ansi {title=log}
ok
\`\`\`
`
  const { source, applied } = migrate(before)
  assert.deepEqual(
    applied.map(a => [a.migration.name, a.changes]),
    [
      ['steps → tabs', 1],
      ['callout → alert', 1],
      ['items', 1],
      ['check → checkbox', 1],
      ['ansi window', 1],
    ],
  )
  const names = directives(source)
  for (const gone of ['steps', 'callout', 'check']) assert.ok(!names.includes(gone), `no ${gone} left`)
  assert.deepEqual(
    names.filter(n => n === 'tabs' || n === 'item'),
    ['tabs', 'item', 'item'],
  )
  assert.equal(migrate(source).source, source)
})

test('workpad migrate: a dry run lists what would change and exits 1; --write rewrites, and then nothing is left', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-migrate-'))
  try {
    const pages = path.join(dir, '.workpad', 'pages')
    fs.mkdirSync(path.join(pages, 'task'), { recursive: true })
    const old = ':::steps\n### A\nOne.\n:::\n\nThe probe :progress{id=probe}\n'
    const current = '::::tabs\n:::item[A]\nOne.\n:::\n::::\n\nThe probe\n'
    fs.writeFileSync(path.join(pages, 'task', 'old.md'), old)
    fs.writeFileSync(path.join(pages, 'new.md'), current)
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [CLI, 'migrate', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env } })

    const dry = run()
    assert.equal(dry.status, 1, dry.stderr)
    assert.match(dry.stdout, /task\/old\.md\n {2}steps → tabs, items, progress markers\n/)
    assert.doesNotMatch(dry.stdout, /new\.md/)
    assert.match(dry.stdout, /1 page to migrate; workpad migrate --write rewrites it/)
    assert.equal(fs.readFileSync(path.join(pages, 'task', 'old.md'), 'utf8'), old, 'a dry run writes nothing')

    const write = run('--write')
    assert.equal(write.status, 0, write.stderr)
    assert.match(write.stdout, /migrated 1 page/)
    assert.equal(fs.readFileSync(path.join(pages, 'task', 'old.md'), 'utf8'), current)

    const again = run(path.join(pages, 'task'), path.join(pages, 'new.md'))
    assert.equal(again.status, 0, again.stderr)
    assert.match(again.stdout, /nothing to migrate: 2 pages in the current syntax/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('workpad migrate: pages gone with events left in the log are listed, and archived with --write', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-migrate-'))
  try {
    const wp = path.join(dir, '.workpad')
    fs.mkdirSync(path.join(wp, 'pages'), { recursive: true })
    fs.writeFileSync(path.join(wp, 'pages', 'kept.md'), '# Kept\n')
    const ev = (id: string, page: string) =>
      JSON.stringify({ id, ts: `2026-01-01T00:00:0${id.length}.000Z`, page, type: 'pick', action: 'Send', data: { x: 'A' } })
    fs.writeFileSync(path.join(wp, 'events.ndjson'), [ev('a', 'design/gone'), ev('bb', 'kept'), ev('ccc', 'design/gone')].join('\n') + '\n')
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [CLI, 'migrate', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env } })

    const dry = run()
    assert.equal(dry.status, 1, dry.stderr)
    assert.match(dry.stdout, /design\/gone\n {2}its file is gone; 2 events to archive\n/)
    assert.match(dry.stdout, /1 page whose file is gone to archive; workpad migrate --write rewrites it/)
    assert.equal(fs.readFileSync(path.join(wp, 'events.ndjson'), 'utf8').split('\n').length, 4, 'a dry run writes nothing')

    const write = run('--write')
    assert.equal(write.status, 0, write.stderr)
    assert.match(write.stdout, /design\/gone\n {2}its file is gone; 2 events archived in \.workpad\/archive\/design\/gone-.*\.md\n/)
    assert.match(write.stdout, /archived 1 page whose file is gone/)
    assert.equal(fs.readFileSync(path.join(wp, 'events.ndjson'), 'utf8'), ev('bb', 'kept') + '\n')
    assert.ok(fs.existsSync(path.join(wp, 'archive', '.gone', 'design', 'gone.json')), 'marked as gone, to come back')

    const again = run()
    assert.equal(again.status, 0, again.stderr)
    assert.match(again.stdout, /nothing to migrate/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
