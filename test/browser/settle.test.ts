// `whiteboard settle`: questions answered elsewhere stop counting as unanswered, on the page (dimmed,
// no counter) and for agents (status); an answer opens one again.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, until } from './project.ts'

const FORM = (name: string) => `:::form{name=${name}}\n:radio[Yes]{name=x} :radio[No]{name=x}\n:::\n`

test('settle: the open questions, or those named; dimmed, uncounted, out of status; an answer opens one again', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: `# P\n\n${FORM('one')}\n${FORM('two')}\n${FORM('three')}` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await until('three open', () => page.locator('form[data-wb-open]').count().then(n => n === 3 || null))
  const toast = page.locator('.wb-toast', { hasText: 'unanswered' })
  await until('counted', async () => ((await toast.textContent())?.includes('(3)') ? true : null))

  // one named; one that isn't there is refused, saying what is
  const wrong = proj.run(['settle', 'p', 'nope'])
  assert.equal(wrong.status, 1)
  assert.match(wrong.stderr, /no form nope on p: its questions are one, two, three/)
  assert.equal(proj.run(['settle', 'p', 'one']).stdout.trim(), 'settled on p: one')
  await until('one dimmed', () => page.locator('form[name=one][data-wb-settled]').count().then(n => n === 1 || null))
  await until('two counted', async () => ((await toast.textContent())?.includes('(2)') ? true : null))

  // no forms named: nothing settles, it asks for --all and says which are open
  const bare = proj.run(['settle', 'p'])
  assert.equal(bare.status, 1)
  assert.match(bare.stderr, /--all for every open one: open on p are two, three/)
  assert.equal(proj.run(['settle', 'p', 'two', '--all']).status, 1)

  // the rest: all that are open
  assert.equal(proj.run(['settle', 'p', '--all']).stdout.trim(), 'settled on p: two, three')
  await until('none counted', () => toast.isHidden().then(h => h || null))
  assert.equal(await page.locator('form[data-wb-settled]').count(), 3)
  assert.match(proj.cli('status', '--page', 'p'), /nothing open/)
  assert.equal(proj.run(['settle', 'p', '--all']).stdout.trim(), 'nothing to settle on p')

  // the reader answers one after all: it counts again, as an answer
  await page.locator('form[name=two] label', { hasText: 'Yes' }).click()
  await page.locator('form[name=two] button', { hasText: 'Send' }).click()
  await until('two answered', () => proj.events().find(e => e.type === 'two') ?? null)
  await until('no longer settled', () => page.locator('form[name=two][data-wb-settled]').count().then(n => n === 0 || null))
  assert.deepEqual(errors, [])
})
