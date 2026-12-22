// Optimistic: an answer is the form's at once, marked as still on its way (sending), whatever the
// server takes; confirmed once it has it. One that never gets there leaves the form again.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { becomes, browser, onTheClock, project, until } from './project.ts'

const PAGE = `# Test

:::form{name=pick}
- :radio[Apples]{name=fruit}
- :radio[Pears]{name=fruit}
:::

:::chat{name=talk}
:::
`

test('a slow send shows at once as sending, then sent; one that fails is taken back', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: PAGE } })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // no log until the first event
  const log = () => {
    try {
      return fs.readFileSync(path.join(proj.dir, '.workpad', 'events.ndjson'), 'utf8')
    } catch {
      return ''
    }
  }
  const form = () =>
    page.$eval('form[name=pick]', f => ({
      state: f.getAttribute('data-wp-state'),
      pending: f.hasAttribute('data-wp-pending'),
      open: f.hasAttribute('data-wp-open'),
      // what it came to, beside the send button
      label: f.querySelector('.wp-form-status')?.textContent ?? null,
      beside: f.querySelector('.wp-form-status')?.previousElementSibling === f.querySelector('button'),
      // the button it was sent with: what it says, and its colour
      button: f.querySelector('button')!.textContent,
      send: f.querySelector('button')!.getAttribute('data-wp-send'),
      fill: getComputedStyle(f.querySelector('button')!).backgroundColor,
      // the word in its bar saying where it stands, and its colour
      word: getComputedStyle(f.querySelector('.wp-form-state')!, '::before').content,
      outline: getComputedStyle(f.querySelector('.wp-form-state')!, '::before').color,
    }))
  const color = (name: string) =>
    page.evaluate(name => {
      const probe = document.body.appendChild(document.createElement('i'))
      probe.style.color = `var(${name})`
      const c = getComputedStyle(probe).color
      probe.remove()
      return c
    }, name)

  // a server that takes its time
  let release!: () => void
  const held = new Promise<void>(r => (release = r))
  await page.route('**/api/wp/events', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    await held
    return route.continue()
  })
  // the page's clock, to move it on past the label's few seconds and the send's retries
  await page.clock.install()
  await page.goto(proj.url('q'))
  await page.waitForSelector('form[name=pick][data-wp-open]')
  await page.check('input[value=Pears]')
  await page.click('form[name=pick] button')
  // at once, before the server answered: answered here, and saying it is still on its way
  const now = await form()
  assert.equal(now.state, 'sending')
  assert.equal(now.pending, true, 'the answer is the form’s already')
  // the button it was sent with says so, in grey; no line of its own above the form
  assert.equal(now.button, 'Sending…')
  assert.equal(now.send, 'sending')
  await until('grey', async () => (await form()).fill === (await color('--wp-sending')) || null)
  assert.equal(now.label, null, 'nothing beside it while the button says it')
  // its word grey, as its button
  await until('a grey word', async () => (await form()).outline === (await color('--wp-sending')) || null)
  await becomes(async () => (await form()).word, '"● sending"')
  assert.doesNotMatch(log(), /Pears/, 'the server has nothing yet')
  release()
  await until('confirmed', async () => (await form()).state === 'sent' || null)
  await becomes(async () => (await form()).button, '✓ Sent')
  await until('green', async () => (await form()).fill === (await color('--ok')) || null)
  // where it went: nobody listens on this page
  await becomes(
    async () => (await form()).label,
    'not received: no one follows this page — it waits until an agent listens',
    'not "sent" again',
  )
  await becomes(async () => (await form()).beside, true, 'beside the send button, where the eye is')
  // confirmed, waiting for an agent to receive it: still grey
  await becomes(async () => (await form()).outline, () => color('--wp-sending'), 'pending: grey')
  await becomes(async () => (await form()).word, '"● waiting for an agent"')
  // then the button is itself again
  await onTheClock(page, 'its own label', async () => ((await form()).button === 'Send' && !(await form()).send) || null)
  assert.equal(log().match(/Pears/g)?.length, 1, 'appended once')

  // a server that never takes it: shown at once, then taken back
  await page.unroute('**/api/wp/events')
  await page.route('**/api/wp/events', route => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await page.check('input[value=Apples]')
  await page.click('form[name=pick] button')
  await becomes(async () => (await form()).state, 'sending')
  await onTheClock(page, 'failed', async () => (await form()).state === 'failed' || null)
  await becomes(async () => (await form()).button, 'Try again')
  await becomes(async () => (await form()).send, 'failed')
  await becomes(async () => (await form()).pending, true, 'back to the answer the server has')
  // and it says so, over the line of the answer the server has
  await becomes(async () => (await form()).label, "couldn't send it")
  await until('a red word', async () => (await form()).outline === (await color('--bad')) || null)
  await becomes(async () => (await form()).word, '"● not sent"')
  assert.doesNotMatch(log(), /Apples/)
  await becomes(() => page.isChecked('input[value=Apples]'), true, 'what was chosen stays, to send again')

  // a chat message: in the chat at once, grey, the box empty; a second Send has nothing to send
  await page.unroute('**/api/wp/events')
  let let_go!: () => void
  const chatHeld = new Promise<void>(r => (let_go = r))
  await page.route('**/api/wp/events', async route => {
    if (route.request().method() === 'POST') await chatHeld
    return route.continue()
  })
  const chat = page.locator('.wp-chat').last()
  await chat.locator('textarea').fill('is it ripe?')
  // its send button, not the ↓ to the newest message
  const send = chat.locator('button:not(.wp-chat-latest)')
  await send.click()
  await send.click()
  const bubble = chat.locator('.wp-chat-message[data-from=you]')
  await bubble.waitFor()
  await becomes(() => chat.locator('textarea').inputValue(), '', 'the box is empty at once')
  await becomes(() => bubble.getAttribute('data-sending'), '')
  await becomes(bubble.locator('.wp-chat-who'), 'you', 'no "sending…" label')
  // grey while it is on its way; waited for, as the other colours are: the chat draws the bubble
  // again as the message comes in, and one read of an element it just replaced reads as nothing
  const grey = await color('--wp-sending')
  await until(
    'a grey bubble',
    async () =>
      (await bubble.locator('.wp-chat-bubble').evaluate(b => getComputedStyle(b).backgroundColor)) === grey || null,
  )
  let_go()
  await bubble.and(page.locator(':not([data-sending])')).waitFor()
  assert.equal(log().match(/is it ripe/g)?.length, 1, 'posted once')
  await becomes(() => bubble.count(), 1)
})
