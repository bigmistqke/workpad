// Against a running server: `workpad check` reports a link to an anchor another page of the project
// doesn't have (with the nearest it does have) and passes one it has; the names `workpad set` finds
// blocks by are the anchors the page renders; and `workpad settle --replace-with` settles a form and
// puts what was decided in its place, in one step.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { project } from './project.ts'
import { blocksOf } from '../../src/set.ts'

const DECISIONS = `# Decisions

## Docker

:::form{name=docker-mr}
:button[Merge]
:::

:::details[Why not podman]
Because.
:::

:::chat{name=notes}
:::
`

test(
  'check: a link to an anchor another page lacks is reported with the nearest; a right one passes',
  { timeout: 60000 },
  async t => {
    const proj = await project({
      pages: {
        decisions: DECISIONS,
        plan: `# Plan\n\nSee [the docker question](decisions.md#form:docker-mr), [why](decisions#details:why-not-podman) and [the page's chat](decisions.md#chat:page).\n`,
        broken: `# Broken\n\nSee [the docker question](decisions.md#form:whiteboard-docker-mr), [gone](nowhere.md#form:x), [out](https://example.com/a#b) and [here](#broken).\n`,
      },
    })
    t.after(() => proj.close())

    const right = proj.run(['check', 'plan'])
    assert.equal(right.stdout.trim(), 'nothing wrong on plan', right.stdout + right.stderr)
    assert.equal(right.status, 0)

    const wrong = proj.run(['check', 'broken'])
    assert.equal(wrong.status, 1)
    assert.match(
      wrong.stdout,
      /a link to `decisions#form:whiteboard-docker-mr`, which decisions doesn't have; nearest: #form:docker-mr/,
    )
    assert.match(wrong.stdout, /a link to `nowhere#form:x`: there is no page nowhere/)
    assert.doesNotMatch(wrong.stdout, /example\.com/, 'a link to another site is not checked')

    // every page at once: only the broken one is listed
    const all = proj.run(['check'])
    assert.equal(all.status, 1)
    assert.match(all.stdout, /^broken$/m)
    assert.doesNotMatch(all.stdout, /^plan$/m)
  },
)

test(
  "set's names are the page's anchors; settle --replace-with settles a form and puts the decision in its place",
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { decisions: DECISIONS } })
    t.after(() => proj.close())

    const file = path.join(proj.dir, '.workpad', 'pages', 'decisions.md')
    const rendered = proj
      .cli('anchors', 'decisions')
      .trim()
      .split('\n')
      .map(l => decodeURIComponent(l.split(/\s+/)[0].slice(1)))
    const named = blocksOf(fs.readFileSync(file, 'utf8')).map(b => b.id)
    for (const id of named) assert.ok(rendered.includes(id), `${id} is an anchor of the page: ${rendered.join(' ')}`)

    const settled = proj.run(['settle', 'decisions', 'docker-mr', '--replace-with', '-'], {
      input: "**Decided:** merge it, as it's `ready`.\n",
    })
    assert.equal(settled.status, 0, settled.stderr)
    assert.match(settled.stdout, /settled on decisions: docker-mr/)
    assert.equal(
      fs.readFileSync(file, 'utf8'),
      DECISIONS.replace(':::form{name=docker-mr}\n:button[Merge]\n:::', "**Decided:** merge it, as it's `ready`."),
    )
    assert.ok(
      proj.events().some(e => e.type === 'workpad:settle'),
      'a settle in the log',
    )

    // a form the page doesn't have: nothing settled, nothing written
    const before = fs.readFileSync(file, 'utf8')
    const missing = proj.run(['settle', 'decisions', 'nope', '--replace-with', '-'], { input: 'x' })
    assert.equal(missing.status, 1)
    assert.match(missing.stderr, /no block #form:nope on the page/)
    assert.equal(fs.readFileSync(file, 'utf8'), before)
  },
)

test('anchors: a selector lists only the blocks that fit; --json is one object per block in page order', { timeout: 60000 }, async t => {
  const page = `${DECISIONS}\n:::form{name=docker-later parked}\n:button[Later]\n:::\n`
  const proj = await project({ pages: { decisions: page } })
  t.after(() => proj.close())

  const forms = proj.cli('anchors', 'decisions', 'form[name^=docker-]')
  assert.deepEqual(
    forms.trim().split('\n').map(l => l.split(/\s+/)[0]),
    ['#form:docker-mr', '#form:docker-later'],
  )
  assert.equal(proj.cli('anchors', 'decisions', 'form[parked]').trim().split('\n').length, 1)

  const all = JSON.parse(proj.cli('anchors', 'decisions', '--json'))
  assert.deepEqual(
    all.map((a: { anchor: string }) => a.anchor),
    [
      '#decisions',
      '#docker',
      '#form:docker-mr',
      '#chat:docker-mr', // each form's own chat, which the page makes
      '#details:why-not-podman',
      '#chat:notes',
      '#form:docker-later',
      '#chat:docker-later',
      '#chat:page',
    ],
  )
  assert.deepEqual(all[2], { anchor: '#form:docker-mr', type: 'form', name: 'docker-mr', label: 'docker-mr', attrs: { name: 'docker-mr' } })
  assert.deepEqual(all[1], { anchor: '#docker', type: 'heading', name: 'docker', label: 'Docker', attrs: { name: 'docker' } })
  assert.equal(all[6].attrs.parked, '')
  assert.equal(all[3].attrs, undefined)

  const some = JSON.parse(proj.cli('anchors', 'decisions', 'form[parked]', '--json'))
  assert.deepEqual(some.map((a: { anchor: string }) => a.anchor), ['#form:docker-later'])
})
