// `workpad edit` and `workpad prune`: an agent's message changed in place, a page's events
// removed with the page kept; an open tab follows both.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { becomes, browser, project, until } from './project.ts'

test(
  'edit and prune: the tab shows the new text, then an empty chat; the answer and the page stay',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { p: '# Page\n\n:::form{name=q}\n:text[Why]{name=why}\n:::\n' } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.goto(proj.url('p'))
    await page.fill('input[name=why]', 'my answer')
    await page.click('form[name=q] button')
    await page.waitForSelector('form[name=q][data-wp-state=sent]')
    // the agent receives the answer, then replies in its chat
    proj.cli('listen', '--page', 'p', '--wait')
    const message = proj.logged(
      proj.cli(
        'append',
        '--page',
        'p',
        '--type',
        'chat:message',
        '--data',
        JSON.stringify({ chat: 'q', text: 'a rough draft' }),
      ),
    )
    // the agent's reply decides the answer: the form folds into its box, whose chat bar opens the chat under it
    await page.locator('form[name=q][data-wp-folded] .wp-folded-chat-open').click()
    await page.waitForSelector('form[name=q] .wp-chat-home .wp-chat-bubble >> text=a rough draft')

    const edited = proj.logged(proj.cli('edit', message.id, '--data', JSON.stringify({ text: 'a **formatted** reply' })))
    assert.equal(edited.id, message.id)
    assert.deepEqual(edited.data, { chat: 'q', text: 'a **formatted** reply' })
    await page.waitForSelector('form[name=q] .wp-chat-home .wp-chat-bubble[data-md] strong >> text=formatted')
    await becomes(() => page.locator('text=a rough draft').count(), 0)

    // the reader's answer is theirs
    const answer = proj.events().find(e => e.type === 'q')!
    assert.throws(() => proj.cli('edit', answer.id, '--data', '{"why":"not what they said"}'))

    // one chat's messages: another chat's name prunes nothing
    assert.match(proj.cli('chat', 'prune', 'p', 'other'), /pruned 0 messages of chat other on p/)
    assert.match(proj.cli('chat', 'prune', 'p', 'q'), /pruned 1 message of chat q on p/)
    await until('the chat is empty', async () => (await page.locator('.wp-chat-message').count()) === 0 || null)
    assert.deepEqual(
      proj
        .events()
        .map(e => e.type)
        .filter(t => t === 'q'),
      ['q'],
      'the answer stays',
    )
    await becomes(() => page.locator('form[name=q]').isVisible(), true, 'the page stays')
    assert.deepEqual(errors, [])
  },
)
