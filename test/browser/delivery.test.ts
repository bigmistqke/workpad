// Delivery shown on the page: after a send (a form's answer, a chat message, a comment) the page says
// where it went, beside it: no one follows the page, received by whom, handled; one no agent
// received for long is flagged and counted; a send the server doesn't answer is retried, never
// appended twice, and one that never got there says so.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { START, becomes, browser, onTheClock, project, still, until } from './project.ts'

const PAGE = `# Delivery

:::form{name=pick}
- :radio[Apples]{name=fruit}
- :radio[Pears]{name=fruit}
:::

:::chat{name=talk}
:::
`

/** Where screenshots go, when asked for (WORKPAD_SHOTS): a folder. */
const SHOTS = process.env.WORKPAD_SHOTS
const shoot = async (page: import('playwright').Page, name: string, selector: string) => {
  if (SHOTS)
    await page
      .locator(selector)
      .first()
      .screenshot({ path: `${SHOTS}/${name}.png` })
}

const status = (page: import('playwright').Page) =>
  page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('form[name=pick] .wp-form-status')
    return el ? { text: el.textContent, state: el.dataset.wpDelivery ?? null, kind: el.dataset.kind ?? null } : null
  })

test(
  'a sent answer says where it went: no one follows, received by the agent by its name, handled',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { q: PAGE } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 900, height: 800 })
    await page.goto(proj.url('q'))
    await page.waitForSelector('form[name=pick][data-wp-open]')

    // nobody listens on the page: it waits in the log, and the page says so beside the button
    await page.check('input[value=Pears]')
    await page.click('form[name=pick] button')
    const nobody = await until('says no one follows', async () => {
      const s = await status(page)
      return s?.state === 'unfollowed' ? s : null
    })
    assert.equal(nobody.text, 'not received: no one follows this page — it waits until an agent listens')
    assert.equal(nobody.kind, null, 'quiet: muted, not a warning')
    await becomes(() => page.locator('[data-toast=sent]').count(), 0, 'no toast besides')
    await shoot(page, 'unfollowed-form', 'form[name=pick]')

    // the same in the chat, under the message
    await page.fill('section[data-chat=talk] textarea', 'is anyone there?')
    await page.click('section[data-chat=talk] .wp-chat-input button')
    const chatLine = page.locator('.wp-chat-message[data-from=you] .wp-chat-delivery')
    await until(
      'the chat says so too',
      async () => (await chatLine.textContent().catch(() => null))?.startsWith('not received: no one follows') || null,
    )
    await shoot(page, 'unfollowed-chat', 'section[data-chat=talk]')

    // an agent that named itself takes them: received by it, by its name
    const as = { WORKPAD_AGENT: 'helper-1', CLAUDE_CODE_SESSION_ID: '' }
    proj.cliWith(as, 'agent', 'name', 'Helper')
    const wait = proj.spawnWith(as, 'listen', '--wait', '--page', 'q')
    await until('the wait got them', () => wait.output(), START)
    await until('the folded form says who received it', () =>
      page.evaluate(
        () => document.querySelector('.wp-folded-how')?.textContent === 'received by Helper' || null,
      ),
    )
    await until(
      'the chat says who received it',
      async () => (await chatLine.textContent()) === 'received by Helper' || null,
    )
    await shoot(page, 'received-form', 'form[name=pick]')
    await shoot(page, 'received-chat', 'section[data-chat=talk]')

    // handled: the form is decided; the chat message, acknowledged, says handled
    await proj.handle('pick')
    await until('decided', () =>
      page.evaluate(() => document.querySelector('.wp-folded-how')?.textContent === '' || null),
    )
    const message = proj.events().find(e => e.type === 'chat:message')!
    // the command line wants a reply for it; the API, a script's, still marks it
    assert.equal(proj.run(['handled', message.id]).status, 1)
    const token = fs.readFileSync(path.join(proj.dir, '.workpad', 'token'), 'utf8').trim()
    const marked = await fetch(proj.url('api/wp/handled'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-workpad-token': token },
      body: JSON.stringify({ ids: [message.id] }),
    })
    assert.equal(marked.status, 200)
    await until('the chat says handled', async () => (await chatLine.textContent()) === 'handled' || null)
    // a quiet message of the agent's (a tool call, a status line) is no answer: the line stays
    const tool = proj.logged(
      proj.cli('append', '--page', 'q', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: 'Read q.md' }), '--quiet'),
    )
    await page.waitForSelector(`[data-wp-message="${tool.id}"]`, { state: 'attached' })
    await still()
    await becomes(() => chatLine.textContent(), 'handled', 'the line stays after a quiet message')
    // and once the agent answers in the chat, the answer says it all: no line
    proj.cli(
      'append',
      '--page',
      'q',
      '--type',
      'chat:message',
      '--data',
      JSON.stringify({ chat: 'talk', text: 'here' }),
    )
    await until('the line goes once the agent answered', async () => (await chatLine.count()) === 0 || null)
    assert.deepEqual(errors, [])
  },
)

test(
  "a page its agent made and doesn't listen on: the dot and what was sent say so, whoever else listens",
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: {} })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    // the job makes its page and runs no listen; an unnamed listen (following nothing) takes its chat only
    const job = { WORKPAD_AGENT: 'job-1', CLAUDE_CODE_SESSION_ID: '' }
    proj.cliWith(job, 'agent', 'name', 'Job')
    const made = proj.run(['new', 'q', '--file', '-'], { input: PAGE, env: job })
    assert.equal(made.status, 0, made.stderr)
    assert.match(made.stderr, /^you follow q; nothing of yours listens on it here: `workpad listen --wait --page \.workpad\/pages\/q\.md`/)
    const other = proj.spawnWith({ WORKPAD_AGENT: '', CLAUDE_CODE_SESSION_ID: '' }, 'listen', '--page', 'q', '--type', 'talk')
    t.after(() => void other.kill())
    await until(
      'the other listen runs',
      async () => (await (await fetch(proj.url('api/wp/listeners?page=q'))).json()).length === 1 || null,
      START,
    )
    await page.goto(proj.url('q'))
    await page.waitForSelector('form[name=pick][data-wp-open]')
    const dot = () =>
      page.$eval('.wp-live', d => ({
        agent: d.hasAttribute('data-agent'),
        unheard: d.hasAttribute('data-wp-unheard'),
        title: d.getAttribute('title'),
      }))
    await becomes(dot, { agent: false, unheard: true, title: "Live · Job isn't listening; answers wait unreceived" })
    await page.click('.wp-live')
    await becomes(
      () => page.locator('.wp-listeners:popover-open p').first().textContent(),
      "Job isn't listening on this page: what you send waits unreceived until it listens.",
    )
    await page.keyboard.press('Escape')
    await shoot(page, 'unheard-dot', 'header')

    // what the reader sends says it reached no one
    await page.check('input[value=Pears]')
    await page.click('form[name=pick] button')
    await becomes(async () => (await status(page))?.text ?? null, "not received: Job isn't listening — it waits until an agent listens")

    // the job listens: the dot is green, its answer reaches it
    const listen = proj.spawnWith(job, 'listen', '--page', 'q')
    t.after(() => void listen.kill())
    await until('the job got it', () => listen.output(), START)
    await becomes(dot, { agent: true, unheard: false, title: 'Live · 2 listen on this page' })
    await until('received', async () => (await page.$('form[name=pick][data-wp-received]')) || null)
    assert.deepEqual(errors, [])
  },
)

test(
  'an answer no agent received after 10 minutes is flagged beside it, and counted in the bar',
  { timeout: 60000 },
  async t => {
    const proj = await project({ pages: { q: PAGE } })
    const { browser: b, page, errors } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 900, height: 800 })
    // the page's clock, to move it on
    await page.clock.install()
    await page.goto(proj.url('q'))
    await page.waitForSelector('form[name=pick][data-wp-open]')
    await page.check('input[value=Apples]')
    await page.click('form[name=pick] button')
    await until('sent', async () => (await status(page))?.state === 'unfollowed' || null)
    const toast = page.locator('[data-pill=not-received]')
    await becomes(() => toast.isVisible(), false, 'nothing late yet')

    // nine minutes on: still just waiting
    await page.clock.fastForward('09:00')
    await becomes(async () => (await status(page))?.state, 'unfollowed')
    // past ten: late, in the warning colour, and the bar counts it
    await page.clock.fastForward('01:30')
    const late = await until('late', async () => {
      const s = await status(page)
      return s?.state === 'late' ? s : null
    })
    assert.equal(late.text, 'not received after 10 min, and no one follows this page')
    assert.equal(late.kind, 'warn')
    const colours = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('i'))
      probe.style.color = 'var(--warn)'
      const warn = getComputedStyle(probe).color
      probe.remove()
      return [getComputedStyle(document.querySelector('form[name=pick] .wp-form-status')!).color, warn]
    })
    assert.equal(colours[0], colours[1], 'in the warning colour')
    await toast.waitFor({ state: 'visible' })
    await becomes(() => toast.getAttribute('aria-label'), 'not received: 1')
    await becomes(() => toast.locator('svg').count(), 1, 'a clock, no word')
    await shoot(page, 'late-form', 'form[name=pick]')
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/late-page.png` })

    // an agent receives it after all: no longer late, no longer counted
    const wait = proj.spawn('listen', '--wait', '--page', 'q')
    await until('the wait got it', () => wait.output(), START)
    await until('received', async () => (await page.$('form[name=pick][data-wp-received]')) || null)
    await toast.waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
  },
)

test('a send the server took but whose answer was lost is retried, and appended once', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: PAGE } })
  const { browser: b, page } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // the first try reaches the server, and its answer never comes back
  let tries = 0
  await page.route('**/api/wp/events', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    if (tries++ === 0) {
      await route.fetch()
      return route.abort('failed')
    }
    return route.continue()
  })
  // the page's clock, to move it on past the wait before the retry
  await page.clock.install()
  await page.goto(proj.url('q'))
  await page.waitForSelector('form[name=pick][data-wp-open]')
  await page.check('input[value=Pears]')
  await page.click('form[name=pick] button')
  await onTheClock(page, 'sent after a retry', async () =>
    (await page.getAttribute('form[name=pick]', 'data-wp-state')) === 'sent' || null,
  )
  assert.ok(tries >= 2, 'it was sent again')
  assert.equal(proj.events().filter(e => e.type === 'pick').length, 1, 'one answer in the log')
  // and the page shows it once
  await becomes(() => page.evaluate(() => document.querySelectorAll('form[name=pick] .wp-form-status').length), 1)
})

test(
  'a send that never gets through says so, with a button to try again; that one goes through',
  { timeout: 90000 },
  async t => {
    const proj = await project({ pages: { q: PAGE } })
    const { browser: b, page } = await browser()
    t.after(async () => {
      await b.close()
      await proj.close()
    })
    await page.setViewportSize({ width: 900, height: 800 })
    // a server under load: every try fails
    let down = true
    let tries = 0
    await page.route('**/api/wp/events', async route => {
      if (route.request().method() !== 'POST' || !down) return route.continue()
      tries++
      return route.fulfill({ status: 503, body: 'busy' })
    })
    // the page's timers on a clock that runs as ever, but that the test can move on: the retries'
    // waits and the toast's 7 s below are skipped rather than waited out
    await page.clock.install()
    await page.goto(proj.url('q'))
    await page.waitForSelector('form[name=pick][data-wp-open]')
    await page.check('input[value=Apples]')
    await page.click('form[name=pick] button')
    await becomes(() => page.textContent('form[name=pick] button'), 'Sending…')
    await onTheClock(page, 'given up', async () =>
      (await page.getAttribute('form[name=pick]', 'data-wp-state')) === 'failed' || null,
    )
    assert.ok(tries > 1, 'tried more than once')
    await becomes(() => page.textContent('form[name=pick] button'), 'Try again')
    await becomes(async () => (await status(page))?.text, "couldn't send it")
    assert.equal(proj.events().filter(e => e.type === 'pick').length, 0)
    await shoot(page, 'failed-form', 'form[name=pick]')

    // a chat message that never got there is back in its box, said in a toast whose why unfolds
    await page.fill('section[data-chat=talk] textarea', 'lost?')
    await page.click('section[data-chat=talk] .wp-chat-input button')
    const toast = page.locator('[data-toast=chat-failed]')
    await onTheClock(page, 'the toast', () => toast.isVisible().then(v => v || null))
    await becomes(() => page.inputValue('section[data-chat=talk] textarea'), 'lost?')
    const details = toast.locator('.wp-toast-details')
    await becomes(() => details.isVisible(), false)
    await toast.locator('.wp-toast-more').click()
    await becomes(async () => /back in the box/.test((await details.textContent())!), true)
    // unfolded, it stays while it is read: past the 7 s it would have had
    await page.clock.fastForward(7500)
    await becomes(() => toast.isVisible(), true, 'unfolded, it stays')
    await toast.locator('.wp-toast-text').click()
    await toast.waitFor({ state: 'detached' })
    assert.equal(proj.events().filter(e => e.type === 'chat:message').length, 0)

    // the server is back: the button sends it
    down = false
    await page.click('form[name=pick] button')
    await until('sent', async () => (await status(page))?.state === 'unfollowed' || null, 15000)
    assert.equal(proj.events().filter(e => e.type === 'pick').length, 1)
  },
)
