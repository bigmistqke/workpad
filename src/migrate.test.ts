import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { MIGRATIONS, migrate, type Migration } from './migrate.ts'
import { parseMarkdown, type MdNode } from './pages/markdown.ts'

const CLI = fileURLToPath(new URL('../bin/whiteboard.ts', import.meta.url))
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

test('whiteboard migrate: a dry run lists what would change and exits 1; --write rewrites, and then nothing is left', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-migrate-'))
  try {
    const pages = path.join(dir, '.whiteboard', 'pages')
    fs.mkdirSync(path.join(pages, 'task'), { recursive: true })
    const old = ':::steps\n### A\nOne.\n:::\n'
    const current = '::::tabs\n:::item[A]\nOne.\n:::\n::::\n'
    fs.writeFileSync(path.join(pages, 'task', 'old.md'), old)
    fs.writeFileSync(path.join(pages, 'new.md'), current)
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [CLI, 'migrate', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env } })

    const dry = run()
    assert.equal(dry.status, 1, dry.stderr)
    assert.match(dry.stdout, /task\/old\.md\n {2}steps → tabs, items\n/)
    assert.doesNotMatch(dry.stdout, /new\.md/)
    assert.match(dry.stdout, /1 page to migrate; whiteboard migrate --write rewrites it/)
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
