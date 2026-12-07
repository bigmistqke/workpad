// `workpad new <name> --file <file|->`: the content checked as the page would render before anything
// is written. With problems: exit 1, the problems as `workpad check` prints them, no file and no name
// taken. Without: the file written, its URL printed, as `workpad show` does.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { project } from './project.ts'

const BAD = '# Plan\n\nSee [the form](../other.md#form:nope).\n\n```mermaid\nflowchart LR\n  A -->\n```\n'
const GOOD = '# Plan\n\nSee [the other](../other.md#other).\n'

test(
  'new --file -: refused content leaves no file and takes no name; good content is written and its URL printed',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { other: '# Other\n\nText.\n' } })
    t.after(() => proj.close())
    const file = (id: string) => path.join(proj.dir, '.workpad', 'pages', `${id}.md`)

    const refused = proj.run(['new', 'design/plan', '--file', '-'], { input: BAD })
    assert.equal(refused.status, 1, refused.stderr)
    assert.match(refused.stdout, /^design\/plan\n {2}/)
    assert.match(refused.stdout, /mermaid: Parse error/)
    assert.match(refused.stdout, /a link to `other#form:nope`, which other doesn't have/)
    assert.match(refused.stderr, /nothing was written/)
    assert.equal(fs.existsSync(file('design/plan')), false, 'no file')
    assert.equal(proj.events().filter(e => e.page === 'design/plan').length, 0, 'nothing in the log for it')

    // the same name again, from standard input: it is still free
    const made = proj.run(['new', 'design/plan', '--file', '-'], { input: GOOD })
    assert.equal(made.status, 0, made.stderr)
    assert.equal(made.stdout.trim(), proj.url('design/plan'))
    assert.equal(fs.readFileSync(file('design/plan'), 'utf8'), GOOD)

    // a file, and a name that is taken now: the next one
    const from = path.join(proj.dir, 'plan.md')
    fs.writeFileSync(from, GOOD)
    const second = proj.run(['new', 'design/plan', '--file', from])
    assert.equal(second.status, 0, second.stderr)
    assert.equal(second.stdout.trim(), proj.url('design/plan-2'))
    assert.equal(fs.readFileSync(file('design/plan-2'), 'utf8'), GOOD)

    // without --file, as before: an empty page and its path
    const empty = proj.run(['new', 'notes'])
    assert.equal(empty.status, 0, empty.stderr)
    assert.equal(fs.realpathSync(empty.stdout.trim()), fs.realpathSync(file('notes')))
    assert.equal(fs.readFileSync(file('notes'), 'utf8'), '')
  },
)
