// A reload keeps the reader's place: the page's own (its code changed) or theirs. Where they were
// is noted as the page goes and found again as it comes back, while its chats are still being
// drawn, not at the link in the address (a `#form:…` they came by long ago), nor at the top of a
// form; the box they were typing in has the focus again, their draft in it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { browser, project, steady, still, until } from './project.ts'

test('a reload keeps the reader where they were, typing in a chat, over the link in the address', { timeout: 60000 }, async t => {
  const filler = (n: number) => Array.from({ length: n }, (_, i) => `Paragraph ${i + 1}, to scroll past.`).join('\n\n')
  const proj = await project({
    pages: {
      q: `# Q\n\n${filler(20)}\n\n:::form[Which?]{name=pick}\n:radio[a]{name=x}\n:radio[b]{name=x}\n:::\n\n${filler(30)}\n`,
    },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // a tall chat under the form, so its box is far below the form's top
  const ts = (i: number) => new Date(Date.now() - (30 - i) * 1000).toISOString()
  fs.appendFileSync(
    path.join(proj.dir, '.workpad', 'events.ndjson'),
    Array.from({ length: 12 }, (_, i) =>
      JSON.stringify({ id: `m${i}`, ts: ts(i), page: 'q', type: 'chat:message', from: 'cli', data: { chat: 'pick', text: `Message ${i}: a line of talk, long enough to wrap once or twice in the chat's column.` } }),
    ).join('\n') + '\n',
  )
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('q') + '#form:pick')
  const box = page.locator('form[name=pick] .wp-chat-input textarea')
  await until('the chat drawn', () => page.locator('form[name=pick] .wp-chat-message').count().then(n => n === 12 || null))
  // the box towards the middle of the view, typed in
  await box.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await box.click()
  await page.keyboard.type('a draft')
  await steady('the box in place', () => box.evaluate(el => Math.round(el.getBoundingClientRect().top)))
  const before = await box.evaluate(el => Math.round(el.getBoundingClientRect().top))
  const formTop = await page.locator('form[name=pick]').evaluate(el => Math.round(el.getBoundingClientRect().top))
  assert.ok(before - formTop > 300, 'the box well below the form\'s top')
  await page.reload()
  await until('the chat drawn again', () => page.locator('form[name=pick] .wp-chat-message').count().then(n => n === 12 || null))
  // past the time a link's target is waited for (scroll.ts LATE)
  await still(3500) // past the time a link's target is waited for (scroll.ts LATE)
  const after = await box.evaluate(el => ({ top: Math.round(el.getBoundingClientRect().top), focused: el === document.activeElement, value: (el as HTMLTextAreaElement).value }))
  assert.ok(Math.abs(after.top - before) <= 4, `where it was (${after.top} vs ${before})`)
  assert.ok(after.focused, 'the box has the focus again')
  assert.equal(after.value, 'a draft')
  assert.deepEqual(errors, [])
})
