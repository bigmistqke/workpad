// `whiteboard hold` and `release`: a question that waits on something else shows held, with its
// reason, and counts nowhere as waiting for the reader; released, it is open again.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, until } from './project.ts'

const FORM = (name: string) => `:::form{name=${name}}\n:radio[Yes]{name=x} :radio[No]{name=x}\n:::\n`

test('hold: shown on the form with its reason, uncounted, out of status; release opens it again', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${FORM('merge')}\n${FORM('other')}` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await until('two open', () => page.locator('form[data-wb-open]').count().then(n => n === 2 || null))
  const toast = page.locator('.wb-toast', { hasText: 'unanswered' })
  await until('counted', async () => ((await toast.textContent())?.includes('(2)') ? true : null))

  // what the command refuses: no reason, a form the page doesn't have, a release of one not held
  const bare = proj.run(['hold', 'p', 'merge'])
  assert.equal(bare.status, 1)
  assert.match(bare.stderr, /usage: whiteboard hold <page\|file> <form>… "<reason>"/)
  const wrong = proj.run(['hold', 'p', 'nope', 'waits'])
  assert.equal(wrong.status, 1)
  assert.match(wrong.stderr, /no form nope on p: its questions are merge, other/)
  const free = proj.run(['release', 'p', 'merge'])
  assert.equal(free.status, 1)
  assert.match(free.stderr, /merge isn't held on p/)

  assert.equal(proj.cli('hold', 'p', 'merge', 'waits for !2145').trim(), 'held on p: merge (waits for !2145)')
  const held = page.locator('form[name=merge][data-wb-held]')
  await until('merge held', () => held.count().then(n => n === 1 || null))
  assert.equal(await held.getAttribute('data-wb-held'), 'waits for !2145')
  assert.equal((await page.locator('form[name=merge] .wb-form-held').textContent())?.trim(), '⏸ on hold: waits for !2145')
  assert.equal(await page.locator('form[name=merge][data-wb-open]').count(), 0)
  await until('one counted', async () => ((await toast.textContent())?.includes('(1)') ? true : null))
  // status says only the other is waiting for the reader
  const status = proj.cli('status', '--page', 'p')
  assert.match(status, /nobody listens for other/)
  assert.ok(!status.includes('merge'), status)
  // the log has it as the agent's event, with the reason
  const hold = proj.events().find(e => e.type === 'whiteboard:hold')!
  assert.deepEqual(hold.data, { forms: ['merge'], reason: 'waits for !2145' })
  assert.equal(hold.from, 'cli')

  // released: open again, counted again, the reason gone
  assert.equal(proj.cli('release', 'p', 'merge').trim(), 'released on p: merge')
  await until('merge open again', () => page.locator('form[name=merge][data-wb-open]').count().then(n => n === 1 || null))
  assert.equal(await page.locator('form[name=merge] .wb-form-held').count(), 0)
  await until('two counted', async () => ((await toast.textContent())?.includes('(2)') ? true : null))
  assert.deepEqual(errors, [])
})
