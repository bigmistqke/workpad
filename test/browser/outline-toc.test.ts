// ☰ is the page's table of contents, numbered as the page is: a line per `##` and `###` (1, 1.1),
// the headings in the page's serif; under them a line per question and per chat that is not a
// question's own, starting where the heading's text starts. A question's own chat shows on its
// line. All | Questions & chats | Needs you at its foot. A heading's line goes to the heading, and
// the section being read is lit, following the scroll while the panel is open.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { browser, project, until } from './project.ts'

const filler = (n: number) => 'A paragraph of the page, as you read it.\n\n'.repeat(n)

const PAGE =
  `# Contents\n\n${filler(2)}## Plan\n\n${filler(2)}` +
  `:::form{name=pick}\n**Which one?**\n\n:radio[A]{name=x} :radio[B]{name=x}\n:::\n\n${filler(4)}` +
  `### Details\n\n${filler(2)}::chat{name=notes}\n\n${filler(4)}` +
  `## Quiet\n\n${filler(8)}### Sub\n\n${filler(2)}::chat{name=idle}\n\n#### Deep\n\n${filler(8)}` +
  `## End\n\n${filler(30)}`

/** The lines of ☰ as they read: a heading by its number and text, a line by its kind, title and pills. */
const lines = (page: Page) =>
  page.$$eval('#wp-outline .wp-outline-line', els =>
    els.map(el => {
      const line = el as HTMLElement
      const title = el.querySelector('.wp-outline-title')!.textContent!.trim()
      if (line.dataset.kind === 'heading') return `${el.querySelector('.wp-outline-no')!.textContent} ${title}`
      const pills = [...el.querySelectorAll('.wp-count-pill')].map(p => p.textContent!.trim() || 'pill')
      return `  ${line.dataset.kind} ${title}${pills.length ? ` [${pills.join(' ')}]` : ''}`
    }),
  )

async function setUp(t: { after(fn: () => Promise<void>): void }) {
  const proj = await project({ pages: { c: PAGE } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  // the tab counts as hidden: nothing is read by being in view
  await page.addInitScript(() => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' }))
  await page.setViewportSize({ width: 1000, height: 760 })
  const say = (chat: string, text: string) =>
    proj.cli('append', '--page', 'c', '--type', 'chat:message', '--data', JSON.stringify({ chat, text }))
  say('pick', 'A is closer to what you said.')
  say('notes', 'A note for this section.')
  await page.goto(proj.url('c'))
  await page.locator('form[name=pick] .wp-chat-message').first().waitFor()
  await page.locator('.wp-chat-window[data-chat=notes] .wp-chat-message').first().waitFor()
  return { proj, page, errors }
}

const open = async (page: Page) => {
  await page.click('#wp-bar .wp-bar-menu')
  await page.locator('#wp-outline:popover-open').waitFor()
}
const show = (page: Page, which: string) =>
  page.locator(`#wp-outline .wp-outline-filter [data-filter=${which}]`).click()

test('numbered headings in the serif; questions and chats under them; three filters', { timeout: 60000 }, async t => {
  const { page, errors } = await setUp(t)
  await open(page)
  assert.equal(await page.locator('#wp-outline .wp-outline-filter [aria-pressed=true]').textContent(), 'Needs you')
  assert.deepEqual(await lines(page), [
    '1 Plan',
    // its own chat on the question's line, not a line of its own
    '  form Which one? [1 pill]',
    '1.1 Details',
    '  chat notes [1]',
  ])

  await show(page, 'all')
  const page_chat = 'chat Questions or remarks about this page'
  assert.deepEqual(await lines(page), [
    '1 Plan',
    '  form Which one? [1 pill]',
    '1.1 Details',
    '  chat notes [1]',
    '2 Quiet',
    '2.1 Sub',
    '  chat idle',
    '3 End',
    `  ${page_chat}`,
  ])
  // the headings in the page's serif, a ## strong and a ### regular; the rest in the sans
  const look = await page.evaluate(() => {
    const style = (s: string) => getComputedStyle(document.querySelector(s)!)
    return {
      h2: style('#wp-main > h2').fontFamily,
      sans: getComputedStyle(document.getElementById('wp-outline')!).fontFamily,
      two: style('.wp-outline-line[data-level="2"] .wp-outline-title'),
      three: style('.wp-outline-line[data-level="3"] .wp-outline-title'),
      chat: style('.wp-outline-line[data-chat=notes] .wp-outline-title').fontFamily,
      left: [...document.querySelectorAll('#wp-outline .wp-outline-line .wp-outline-title')].map(el =>
        Math.round(el.getBoundingClientRect().left),
      ),
    }
  })
  assert.equal(look.two.fontFamily, look.h2, 'a heading in the page serif')
  assert.equal(look.three.fontFamily, look.h2)
  assert.ok(Number(look.two.fontWeight) >= 600, '## strong')
  assert.equal(look.three.fontWeight, '400', '### regular')
  assert.equal(look.chat, look.sans, 'a chat in the sans')
  assert.equal(new Set(look.left).size, 1, `every line's text starts at one edge (${look.left})`)
  // the full title on hover
  assert.equal(
    await page.locator('.wp-outline-line[data-level="2"] .wp-outline-title').first().getAttribute('title'),
    'Plan',
  )

  await show(page, 'talk')
  assert.deepEqual(await lines(page), [
    '1 Plan',
    '  form Which one? [1 pill]',
    '1.1 Details',
    '  chat notes [1]',
    '2 Quiet',
    '2.1 Sub',
    '  chat idle',
    `  ${page_chat}`,
  ])
  // remembered
  await page.keyboard.press('Escape')
  await page.reload()
  await page.locator('form[name=pick] .wp-chat-message').first().waitFor()
  await open(page)
  assert.equal(
    await page.locator('#wp-outline .wp-outline-filter [aria-pressed=true]').textContent(),
    'Questions & chats',
  )
  assert.deepEqual(errors, [])
})

test('a heading line lands on its heading; the lit section follows the scroll', { timeout: 60000 }, async t => {
  const { page, errors } = await setUp(t)
  await open(page)
  await show(page, 'all')
  const here = () => page.locator('#wp-outline .wp-outline-line[data-here] .wp-outline-title').textContent()
  assert.equal(
    await page.locator('#wp-outline .wp-outline-line[data-here]').count(),
    0,
    'above the first heading: none',
  )

  await page.locator('#wp-outline .wp-outline-line[data-level="3"]', { hasText: 'Sub' }).click()
  assert.ok(await page.locator('#wp-outline').isHidden(), 'the panel closes')
  await until('at its heading', () =>
    page.evaluate(() => {
      const h = [...document.querySelectorAll('#wp-main > h3')].find(h => h.textContent === 'Sub')!
      const nav = document.querySelector('.wp-nav')?.getBoundingClientRect().bottom ?? 0
      const top = h.getBoundingClientRect().top
      return top >= nav && top < nav + 60
    }),
  )
  await open(page)
  assert.equal(await here(), 'Sub', 'the section being read is lit')
  // a 2px bar against the panel's left edge
  const bar = await page.evaluate(() => {
    const line = document.querySelector('#wp-outline .wp-outline-line[data-here]')!
    const before = getComputedStyle(line, '::before')
    return {
      width: before.width,
      left: Math.round(
        line.getBoundingClientRect().left - document.getElementById('wp-outline')!.getBoundingClientRect().left,
      ),
    }
  })
  assert.equal(bar.width, '2px')
  assert.ok(bar.left <= 1, `against the panel's left edge, inside its border (${bar.left})`)

  // scrolled while it is open: the lit line follows
  await page.evaluate(() => {
    const h = [...document.querySelectorAll('#wp-main > h2')].find(h => h.textContent === 'End')!
    scrollTo(0, scrollY + h.getBoundingClientRect().top - 100)
  })
  await until('lit at End', async () => (await here()) === 'End' || null)
  assert.ok(await page.locator('#wp-outline').isVisible(), 'still open')
  // and back up
  await page.evaluate(() => {
    const h = [...document.querySelectorAll('#wp-main > h2')].find(h => h.textContent === 'Plan')!
    scrollTo(0, scrollY + h.getBoundingClientRect().top - 100)
  })
  await until('lit at Plan', async () => (await here()) === 'Plan' || null)
  assert.deepEqual(errors, [])
})
