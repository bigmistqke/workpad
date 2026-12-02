// `:progress` in an agent's chat message: the message is a small page, so the marker shows there,
// moves live with `workpad progress` like the page's, and is the same progress as the corner's card.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browser, project, until } from './project.ts'

test("progress: a marker in an agent's chat message is drawn and moves live", { timeout: 60000 }, async t => {
  const proj = await project({ pages: { jobs: '# Jobs\n\nNothing on the page about it.\n' } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('jobs'))
  await page.waitForSelector('[data-chat=page] textarea')
  proj.cli(
    'append',
    '--page',
    'jobs',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: 'page', text: 'Importing the fixtures now :progress{id=x}' }),
  )
  const marker = page.locator('[data-chat=page] .wp-chat-bubble .wp-progress[data-progress=x]')
  await marker.waitFor()
  await until('drawn as waiting', async () => (await marker.getAttribute('data-wp-progress')) === 'waiting')

  proj.cli('progress', 'jobs', 'x', '3/10', 'fixture 3')
  await until('running in the chat', async () => (await marker.getAttribute('data-wp-progress')) === 'running')
  assert.match(await marker.innerText(), /3 \/ 10/)
  assert.match(await marker.innerText(), /fixture 3/)
  assert.equal(await marker.locator('[role=progressbar]').getAttribute('aria-valuenow'), '3')

  proj.cli('progress', 'jobs', 'x', '7/10', 'fixture 7')
  await until('moved in the chat', async () => /7 \/ 10/.test(await marker.innerText()))

  // the corner's card is the same progress; a click goes to the marker in the chat, the only one
  const card = page.locator('[data-toast=progress-x]')
  await card.waitFor()
  assert.equal(await card.locator('.wp-toast-text').innerText(), 'x · 7 / 10')
  await page.evaluate(() => scrollTo(0, 0))
  await card.click()
  await until('the chat marker flashed', () => marker.evaluate(el => el.classList.contains('wp-flash') || null))

  proj.cli('progress', 'jobs', 'x', 'done', 'all 10')
  await until('done in the chat', async () => (await marker.getAttribute('data-wp-progress')) === 'done')

  // the message renders after the page has drawn its markers: on a reload it shows where the
  // progress stands at once, not "waiting to start" until the next update
  await page.reload()
  await marker.waitFor()
  await until('done after the reload', async () => (await marker.getAttribute('data-wp-progress')) === 'done', 2000)
  assert.deepEqual(errors, [])
})

test("progress: the corner card goes to the page's marker first, then to the chat's", { timeout: 60000 }, async t => {
  const filler = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}.`).join('\n\n')
  const proj = await project({ pages: { jobs: `# Jobs\n\nThe import :progress{id=x}\n\n${filler}\n` } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 900, height: 600 })
  proj.cli(
    'append',
    '--page',
    'jobs',
    '--type',
    'chat:message',
    '--data',
    JSON.stringify({ chat: 'page', text: 'Started it :progress{id=x}' }),
  )
  proj.cli('progress', 'jobs', 'x', '1/4', 'one')
  await page.goto(proj.url('jobs'))
  const inText = page.locator('#wp-root .wp-progress[data-progress=x]:not(.wp-chat .wp-progress)')
  const inChat = page.locator('.wp-chat .wp-progress[data-progress=x]')
  await inChat.waitFor()
  await until('both running', async () =>
    (await inText.getAttribute('data-wp-progress')) === 'running' &&
    (await inChat.getAttribute('data-wp-progress')) === 'running'
      ? true
      : null,
  )
  const card = page.locator('[data-toast=progress-x]')
  const flashed = (l: typeof inText) => l.evaluate(el => el.classList.contains('wp-flash') || null)
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  await card.click()
  await until("the page's marker", () => flashed(inText))
  await card.click()
  await until("then the chat's", () => flashed(inChat))
  assert.deepEqual(errors, [])
})
