// A form in an agent's chat message is spaced as the same form on the page: its body's first block
// as far below its bar, its last as far above its foot, every block as far in from its left. The
// message's own paragraph spacing stays out of the form.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Locator } from 'playwright'
import { browser, project } from './project.ts'

const BODY = 'Some text.\n\n- :radio[A]{name=x}\n- :radio[B]{name=x}\n\n:button[Go]'

/** Where a form's body holds its blocks: each one's distance from the body's top, bottom and left. */
const insets = (form: Locator) =>
  form.evaluate(f => {
    const body = f.querySelector('.wp-form-body')!
    const box = body.getBoundingClientRect()
    return [...body.children].map(child => {
      const r = child.getBoundingClientRect()
      return {
        top: Math.round(r.top - box.top),
        bottom: Math.round(box.bottom - r.bottom),
        left: Math.round(r.left - box.left),
        height: r.height,
      }
    })
  })

test('a form in a chat message: its body spaced as the same form on the page', { timeout: 60000 }, async t => {
  const proj = await project({
    pages: { p: `# P\n\n:::form[Q?]{name=a chat=false}\n${BODY}\n:::\n\n:::chat{name=talk}\n:::\n` },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await page.waitForSelector('[data-chat=talk] textarea')
  proj.cli(
    'append',
    '--page',
    'p',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: 'talk', text: `:::form[Q?]{name=b}\n${BODY}\n:::` }),
  )
  const inMessage = page.locator('[data-chat=talk] form[name="talk/b"]')
  await inMessage.waitFor()
  const onPage = await insets(page.locator('form[name=a]'))
  const there = await insets(inMessage)
  assert.equal(there.length, onPage.length)
  // the first block as far below the bar, the last as far above the foot
  assert.equal(there[0].top, onPage[0].top)
  assert.equal(there.at(-1)!.bottom, onPage.at(-1)!.bottom)
  // and every block as far in from the left
  assert.deepEqual(
    there.map(i => i.left),
    onPage.map(i => i.left),
  )
  // nothing between them pushed apart: each block as far below the one before it (to a pixel: the
  // message's face sets its lines a little shorter)
  const gaps = (i: { top: number; height: number }[]) => i.slice(1).map((x, n) => x.top - (i[n].top + i[n].height))
  for (const [n, gap] of gaps(there).entries())
    assert.ok(Math.abs(gap - gaps(onPage)[n]) <= 1, `gap ${n}: ${gap} vs ${gaps(onPage)[n]}`)
  assert.deepEqual(errors, [])
})

test("a message's text sits as far from the bubble's bottom edge as from its top", { timeout: 60000 }, async t => {
  const proj = await project({ pages: { p: '# P\n\n:::chat{name=talk}\n:::\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('p'))
  await page.waitForSelector('[data-chat=talk] textarea')
  proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: 'One line.' }))
  const bubble = page.locator('[data-chat=talk] .wp-chat-bubble', { has: page.locator('p', { hasText: 'One line.' }) })
  await bubble.waitFor()
  const { top, bottom } = await bubble.evaluate(el => {
    const box = el.getBoundingClientRect()
    const p = el.querySelector('p')!.getBoundingClientRect()
    return { top: Math.round(p.top - box.top), bottom: Math.round(box.bottom - p.bottom) }
  })
  assert.equal(bottom, top)
  assert.deepEqual(errors, [])
})
