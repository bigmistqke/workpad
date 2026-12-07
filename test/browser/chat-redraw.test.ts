// A chat drawn again by a page update shows its messages rendered at once: never a bubble with their
// raw text (or raw HTML, an iframe sketch) while the server renders them again.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, still, until } from './project.ts'

const source = (text: string, extra = '') =>
  `# P\n\n${extra}\n\n:::form[Which one?]{name=pick}\n${text}\n\n- (  ) a\n- (  ) b\n:::\n\nElsewhere.\n`

test('a chat drawn again shows its messages rendered, never their raw text', { timeout: 120000 }, async t => {
  const proj = await project({ pages: { p: source('The question.') } })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  const say = (text: string) =>
    proj.logged(proj.cli('append', '--page', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'pick', text })))
  say('A **bold** claim.\n\n<iframe srcdoc="<p>sketch</p>"></iframe>')
  say('Second `code` message.')
  await page.goto(proj.url('p'))
  const bubbles = page.locator('.wp-chat-window[data-chat=pick] .wp-chat-bubble[data-md]')
  await until('rendered', async () => ((await bubbles.count()) === 2 ? true : null))
  // record every frame and mutation where a bubble is drawn without its rendered HTML
  await page.evaluate(() => {
    const seen: string[] = []
    ;(window as any).__raw = seen
    const check = () => {
      for (const el of document.querySelectorAll('.wp-chat-window .wp-chat-bubble:not([data-md])'))
        seen.push(el.textContent || '(empty)')
      for (const el of document.querySelectorAll('.wp-chat-window .wp-chat-bubble[data-md]'))
        if (/\*\*bold\*\*|<iframe/.test(el.textContent ?? '')) seen.push(el.textContent!)
    }
    // a node added and gone again within one task is still in the records
    new MutationObserver(records => {
      for (const r of records)
        for (const n of r.addedNodes) {
          if (!(n instanceof Element)) continue
          const hit = n.matches('.wp-chat-bubble:not([data-md])') ? [n] : [...n.querySelectorAll('.wp-chat-bubble:not([data-md])')]
          for (const el of hit) seen.push(el.textContent || '(empty)')
        }
      check()
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
    const frame = () => (check(), requestAnimationFrame(frame))
    frame()
    ;(window as any).__mark = document.querySelector('.wp-chat-window[data-chat=pick]')
  })
  const raw = () => page.evaluate(() => (window as any).__raw as string[])
  const same = () => page.evaluate(() => (window as any).__mark === document.querySelector('.wp-chat-window[data-chat=pick]'))

  // (the settle moves the chat out of the form, a new element: it is drawn again, from the cache)
  // an edit of the text inside the form, one elsewhere, the form settled and replaced
  proj.page('p', source('The question, edited.'))
  await page.getByText('The question, edited.').waitFor()
  await still()
  assert.equal(await same(), true, 'an edit in the form keeps the chat window')
  proj.page('p', source('The question, edited.', 'A line above.'))
  await page.getByText('A line above.').waitFor()
  await still()
  assert.equal(await same(), true, 'an edit elsewhere keeps the chat window')
  proj.run(['settle', 'p', 'pick', '--replace-with', '-'], { input: '**Decided:** a.\n' })
  await page.getByText('Decided:').waitFor()
  await until('its messages drawn', async () => ((await bubbles.count()) === 2 ? true : null))
  await still()
  assert.equal(await bubbles.count(), 2, 'its messages are still drawn')
  assert.deepEqual(await raw(), [], 'no raw text drawn')
})
