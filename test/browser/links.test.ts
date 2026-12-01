// Against a running server: `workpad check` reports a link to an anchor another page of the project
// doesn't have (with the nearest it does have) and passes one it has.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { project } from './project.ts'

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
