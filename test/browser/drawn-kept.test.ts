// What the browser draws into the page's content goes through a page update as it is: a finished
// question's box (drawn by the page) and its chat (an island's inside) are the very same elements
// after a paragraph is put in at the top, and no frame shows the question without its box.
import { test } from 'node:test'
import { becomes, browser, project, until } from './project.ts'

const source = (top = '') =>
  `# Kept\n\n${top}:::form{name=go}\n**Build the new header now?**\n\n:radio[Yes, build it]{name=pick} :radio[Not yet]{name=pick}\n:::\n\nThe page goes on.\n`

test('a page update keeps the finished question\'s box and its chat, the same elements, the box in every frame', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { k: source() } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('k'))
  // the page's forms are live: an answer is sent
  await page.waitForSelector('form[name=go][data-wp-open]', { state: 'attached' })
  await page.check('input[value="Yes, build it"]')
  await page.click('form[name=go] button.wp-primary')
  await proj.handle('go')
  await page.waitForSelector('form[name=go][data-wp-folded] > .wp-folded')
  await page.waitForSelector('form[name=go] .wp-chat-window[data-chat=go]', { state: 'attached' })

  // each marked, to be found again after the update; every frame watched for the box
  await page.evaluate(() => {
    const w = window as unknown as { boxless: number; watching: boolean }
    ;(document.querySelector('form[name=go] > .wp-folded') as any).__kept = 'box'
    ;(document.querySelector('form[name=go] .wp-chat-window[data-chat=go]') as any).__kept = 'chat'
    w.boxless = 0
    w.watching = true
    const frame = () => {
      if (!w.watching) return
      if (!document.querySelector('form[name=go][data-wp-folded] > .wp-folded')) w.boxless++
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })

  proj.page('k', source('A paragraph put in at the top.\n\n'))
  await page.getByText('A paragraph put in at the top.').waitFor()
  // a few frames after it, for anything drawn late
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))))
  await until('the page settled', async () => (await page.locator('form[name=go] > .wp-folded').count()) === 1 || null)

  await becomes(
    () => page.evaluate(() => (document.querySelector('form[name=go] > .wp-folded') as any)?.__kept ?? null),
    'box',
    'the same box',
  )
  await becomes(
    () => page.evaluate(() => (document.querySelector('form[name=go] .wp-chat-window[data-chat=go]') as any)?.__kept ?? null),
    'chat',
    'the same chat',
  )
  await becomes(
    () =>
      page.evaluate(() => {
        const w = window as unknown as { boxless: number; watching: boolean }
        w.watching = false
        return w.boxless
      }),
    0,
    'no frame without the box',
  )
  await becomes(() => errors, [])
})
