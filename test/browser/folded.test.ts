// A decided form folds into a card, and its chat with it: a message from the agent opens the chat,
// which stays open once read until the reader folds it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, until } from './project.ts'

const PAGE = `# Fold\n\n:::form{name=go}\n:radio[Yes, build it]{name=pick} :radio[Not yet]{name=pick}\n\n:textarea[Why]{name=why}\n:::\n\n:::form{name=note}\n:textarea[Anything]{name=text}\n:::\n`

test(
  'folded: a card with the choice and the text; the chat folds, opens for a message, stays open once read',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { f: PAGE } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('f'))
    const wait = proj.spawn('listen', '--page', 'f')
    await until(
      'a watch listens',
      async () => (await (await fetch(proj.url('api/listeners?page=f'))).json()).length === 1 || null,
    )

    await page.check('input[value="Yes, build it"]')
    await page.fill(
      'form[name=go] textarea',
      'because it ships together with the font and density fix in the same build',
    )
    await page.click('form[name=go] button.wp-primary')
    await proj.handle('go')
    await page.waitForSelector('form[name=go][data-wp-folded] .wp-folded')
    assert.equal(await page.textContent('form[name=go] .wp-folded-choice'), '✓ Yes, build it')
    assert.equal(
      await page.textContent('form[name=go] .wp-folded-text'),
      'because it ships together with the font and density fix in the same build',
    )
    assert.ok(await page.locator('form[name=go] .wp-folded-chat').isHidden(), 'no chat yet: no button')

    // only written: the text is the answer, said once, no "sent"
    await page.fill(
      'form[name=note] textarea',
      'just a remark, long enough to count as written text rather than a choice',
    )
    await page.click('form[name=note] button.wp-primary')
    await proj.handle('note')
    await page.waitForSelector('form[name=note][data-wp-folded] .wp-folded')
    assert.match((await page.textContent('form[name=note] .wp-folded-choice'))!, /^✓ just a remark/)
    assert.ok(await page.locator('form[name=note] .wp-folded-text').isHidden())

    // the agent answers in the chat: it opens, and stays open once read
    proj.cli(
      'append',
      '--page',
      'f',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'go', text: 'building it now' }),
    )
    await until('the chat opened', () => page.$eval('form[name=go]', f => f.hasAttribute('data-wp-chat-open')) || null)
    await until('read', () => proj.events().some(e => e.type === 'workpad:read') || null)
    await page.waitForTimeout(400)
    assert.ok(await page.$eval('form[name=go]', f => f.hasAttribute('data-wp-chat-open')), 'still open once read')
    assert.equal(await page.textContent('form[name=go] .wp-folded-chat'), '💬 1 message ▾')

    // folded by the reader, and opened again; neither opens the form
    await page.click('form[name=go] .wp-folded-chat')
    assert.ok(await page.locator('form[name=go] .wp-chat-message').isHidden(), 'folded')
    await page.click('form[name=go] .wp-folded-chat')
    assert.ok(await page.locator('form[name=go] .wp-chat-message').isVisible(), 'open again')
    assert.ok(await page.$eval('form[name=go]', f => f.hasAttribute('data-wp-folded')), 'the form stays decided')
    wait.kill()
    assert.deepEqual(errors, [])
  },
)

test(
  'folded: an answer sent with a button and several choices: the button is the title, each choice a line',
  { timeout: 60000 },
  async t => {
    const proj = await project({
      pages: {
        m: '# Many\n\n:::form{name=many}\n:radio[Option A]{name=one} :radio[Option B]{name=one}\n\n:radio[Option C]{name=two} :radio[Option D]{name=two}\n\n:button[Decide] :button[Talk first]\n:::\n',
      },
    })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('m'))
    const wait = proj.spawn('listen', '--wait', '--page', 'm')
    await until(
      'a wait listens',
      async () => (await (await fetch(proj.url('api/listeners?page=m'))).json()).length === 1 || null,
    )
    await page.check('input[value="Option B"]')
    await page.check('input[value="Option C"]')
    await page.click('button:text("Decide")')
    await proj.handle('many')
    await page.waitForSelector('form[name=many][data-wp-folded] .wp-folded')
    assert.equal(await page.textContent('.wp-folded-choice'), '✓ Decide')
    assert.deepEqual(await page.$$eval('.wp-folded-choices li', ls => ls.map(l => l.textContent)), [
      'Option B',
      'Option C',
    ])
    wait.kill()
    assert.deepEqual(errors, [])
  },
)

test("folded: a chat being written in doesn't fold when its form is decided", { timeout: 60000 }, async t => {
  const proj = await project({
    pages: { w: '# Writing\n\n:::form{name=ask}\n:radio[Yes]{name=pick} :radio[No]{name=pick}\n:::\n' },
  })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('w'))
  await page.check('input[value=Yes]')
  await page.click('form[name=ask] button.wp-primary')
  await page.waitForSelector('form[name=ask][data-wp-pending]')
  // writing in the chat while the answer waits for the agent
  const box = page.locator('form[name=ask] .wp-chat-new textarea')
  await box.click()
  await page.keyboard.type('one more thing')
  // the agent picks the answer up: the form folds, the chat being written in doesn't
  const wait = proj.spawn('listen', '--wait', '--page', 'w')
  await proj.handle('ask')
  await page.waitForSelector('form[name=ask][data-wp-folded] .wp-folded')
  await page.waitForTimeout(300)
  assert.ok(await box.isVisible(), 'the box is still there')
  assert.equal(await box.inputValue(), 'one more thing')
  assert.ok(await box.evaluate(b => document.activeElement === b), 'and still has the focus')
  wait.kill()
  assert.deepEqual(errors, [])
})
