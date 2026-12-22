// Quoting a chat message: a selection inside one message's text offers Quote (the comments plugin's
// pill, tinted and opaque, its icon first), not Comment; one across messages or out of the chat
// offers nothing; Quote opens the composer, which sends one message in that chat, the quote, a link
// back to the message and the reply; the chat shows that link as "↩ from <who>", which goes to the
// message. Also in a docked chat, over which the pill and the composer are drawn.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { becomes, browser, project, still, until } from './project.ts'

const PAGE = `# Quote

Some page text to comment on here.

::chat{name=talk}

The paragraph after the chat.
`

const line = (e: Record<string, unknown>) => JSON.stringify({ action: null, ...e }) + '\n'
const EVENTS =
  line({ id: 'b1', ts: '2026-01-01T00:00:00.000Z', page: 'q', type: 'chat:new', data: { chat: 'talk', source: 'document' }, from: 'cli' }) +
  line({ id: 'm1', ts: '2026-01-01T00:00:01.000Z', page: 'q', type: 'chat:message', data: { chat: 'talk', text: 'The build is green. I moved the sort into its own file and left the export.' }, from: 'cli' }) +
  line({ id: 'm2', ts: '2026-01-01T00:00:02.000Z', page: 'q', type: 'chat:message', data: { chat: 'talk', text: 'Thanks, ship it.' } }) +
  line({ id: 'm3', ts: '2026-01-01T00:00:03.000Z', page: 'q', type: 'chat:message', data: { chat: 'talk', text: 'Shipped.\n\nThe second paragraph of it.' }, from: 'cli' })

/** Select `word` in the text of the first element `sel` whose text has it, through `to` in the one `toSel` names. */
const select = (page: Page, sel: string, word: string, toSel = sel, to = word) =>
  page.evaluate(
    ([sel, word, toSel, to]) => {
      const textNode = (s: string, w: string) => {
        for (const el of document.querySelectorAll(s)) {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
          for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null)
            if (n.data.includes(w)) return n
        }
        throw new Error(`no ${w} in ${s}`)
      }
      const a = textNode(sel, word),
        b = textNode(toSel, to)
      const r = document.createRange()
      r.setStart(a, a.data.indexOf(word))
      r.setEnd(b, b.data.indexOf(to) + to.length)
      getSelection()!.removeAllRanges()
      getSelection()!.addRange(r)
    },
    [sel, word, toSel, to],
  )

const PILL = '.wp-comment-start'
const COMPOSER = '.wp-comment-new'
const message = (id: string) => `[id="message:${id}"] .wp-chat-bubble`

/** The pill as it shows: hidden, or its word. */
const pill = (page: Page) =>
  page.$eval(PILL, b => ((b as HTMLElement).hidden || !b.checkVisibility() ? '' : b.textContent!.trim()))

test('the pill: Comment on the page, Quote in one chat message, nothing across messages or out of the chat', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: PAGE }, files: { '.workpad/events.ndjson': EVENTS } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('q'))
  await page.waitForSelector(message('m3'))
  await page.waitForSelector(PILL, { state: 'attached' })

  await select(page, 'main p', 'page text')
  await becomes(() => pill(page), 'Comment', 'Comment on the page')
  // tinted and opaque, its icon first: the comment bubble with its lines
  const look = await page.$eval(PILL, b => {
    const s = getComputedStyle(b)
    return {
      // no alpha in it (rgb(…), color(srgb …)), or a whole one
      opaque: !/(,|\/)\s*0?\.\d+\)$|(,|\/)\s*0\)$/.test(s.backgroundColor),
      background: s.backgroundColor,
      shadow: s.boxShadow !== 'none',
      round: parseFloat(s.borderTopLeftRadius) >= b.getBoundingClientRect().height / 2,
      text: s.color,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
      icon: b.firstElementChild?.tagName.toLowerCase(),
      lines: b.querySelectorAll('svg path').length,
    }
  })
  assert.deepEqual(
    [look.opaque, look.shadow, look.round, look.icon, look.lines],
    [true, true, true, 'svg', 2],
    JSON.stringify(look),
  )

  await select(page, message('m1'), 'moved the sort')
  await becomes(() => pill(page), 'Quote', 'Quote in a message')
  await becomes(() => page.$eval(`${PILL} svg`, s => s.getAttribute('fill')), 'currentColor', 'the quote mark, filled')
  // across two paragraphs of one message: still that message
  await select(page, message('m3'), 'Shipped', message('m3'), 'second')
  await becomes(() => pill(page), 'Quote', 'two paragraphs of one message')
  // across two messages
  await select(page, message('m1'), 'export', message('m2'), 'ship')
  await becomes(() => pill(page), '', 'nothing across messages')
  // from the page's text into the chat, and from the chat out of it
  await select(page, 'main p', 'page text', message('m1'), 'build')
  await becomes(() => pill(page), '', 'nothing from the page into the chat')
  await select(page, message('m3'), 'second', 'main p', 'after the chat')
  await becomes(() => pill(page), '', 'nothing from the chat out of it')
  // a message's header (who wrote it, when) is not its text
  await select(page, '[id="message:m1"] .wp-chat-who', 'agent')
  await becomes(() => pill(page), '', 'nothing in a header')
  // back on the page: Comment again
  await select(page, 'main p', 'after the chat')
  await becomes(() => pill(page), 'Comment')
  assert.deepEqual(errors, [])
})

test('Quote: the composer at the selection, Escape and a click outside keep the draft, Enter sends one message; ↩ from goes to it', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: PAGE }, files: { '.workpad/events.ndjson': EVENTS } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.goto(proj.url('q'))
  await page.waitForSelector(message('m3'))
  await page.waitForSelector(PILL, { state: 'attached' })

  await select(page, message('m1'), 'I moved the sort into its own file')
  await becomes(() => pill(page), 'Quote')
  await page.click(PILL)
  const composer = page.locator(COMPOSER)
  await composer.waitFor({ state: 'visible' })
  await becomes(() => composer.locator('blockquote').textContent(), 'I moved the sort into its own file')
  await becomes(() => composer.locator('button[type=submit]').textContent(), 'Send')
  await page.type(`${COMPOSER} textarea`, 'Why not leave')

  // Escape closes it, keeping what was typed
  await page.keyboard.press('Escape')
  await composer.waitFor({ state: 'hidden' })
  await select(page, message('m1'), 'I moved the sort into its own file')
  await becomes(() => pill(page), 'Quote')
  await page.click(PILL)
  await composer.waitFor({ state: 'visible' })
  await becomes(() => page.inputValue(`${COMPOSER} textarea`), 'Why not leave')
  // so does a click outside it
  await page.mouse.click(5, 5)
  await composer.waitFor({ state: 'hidden' })
  await select(page, message('m1'), 'I moved the sort into its own file')
  await becomes(() => pill(page), 'Quote')
  await page.click(PILL)
  await composer.waitFor({ state: 'visible' })
  await becomes(() => page.inputValue(`${COMPOSER} textarea`), 'Why not leave')
  // Comment's box has its own draft: empty
  await page.keyboard.press('Escape')
  await select(page, 'main p', 'page text')
  await becomes(() => pill(page), 'Comment')
  await page.click(PILL)
  await becomes(() => page.inputValue(`${COMPOSER} textarea`), '')
  await becomes(() => composer.locator('button[type=submit]').textContent(), 'Comment')
  await page.keyboard.press('Escape')

  // Shift+Enter is a new line, Enter sends
  await select(page, message('m1'), 'I moved the sort into its own file')
  await becomes(() => pill(page), 'Quote')
  await page.click(PILL)
  await page.focus(`${COMPOSER} textarea`)
  await page.keyboard.press('End')
  await page.type(`${COMPOSER} textarea`, ' it where it was?')
  await page.press(`${COMPOSER} textarea`, 'Shift+Enter')
  await page.type(`${COMPOSER} textarea`, 'Just asking.')
  await page.press(`${COMPOSER} textarea`, 'Enter')
  await composer.waitFor({ state: 'hidden' })
  const sent = await until('the message is in the log', () =>
    proj.events().find(e => e.type === 'chat:message' && e.from !== 'cli' && e.id !== 'm2'),
  )
  assert.equal(sent.data.chat, 'talk')
  assert.equal(
    sent.data.text,
    '> I moved the sort into its own file\n[from](#message:m1)\n\nWhy not leave it where it was?\nJust asking.',
  )

  // in the chat: the quote with its rule, "↩ from agent" under it, then the reply
  const bubble = page.locator(message(sent.id))
  await bubble.waitFor()
  await becomes(
    () =>
      bubble.evaluate(b => [...b.children].map(c => `${c.tagName.toLowerCase()}${c.className ? `.${c.className}` : ''}: ${c.textContent!.trim()}`)),
    [
      'blockquote: I moved the sort into its own file',
      'a.wp-chat-from: ↩ from agent',
      'p: Why not leave it where it was?\nJust asking.',
    ],
  )
  await becomes(() => bubble.locator('blockquote').evaluate(q => getComputedStyle(q).borderLeftStyle), 'solid', 'a rule at the side')
  // the next time it opens, its box is empty
  await select(page, message('m3'), 'Shipped')
  await becomes(() => pill(page), 'Quote')
  await page.click(PILL)
  await becomes(() => page.inputValue(`${COMPOSER} textarea`), '')
  await page.keyboard.press('Escape')

  // the link goes to the message quoted, and flashes it
  await bubble.locator('a.wp-chat-from').click()
  await becomes(() => new URL(page.url()).hash, '#message:m1')
  await until('flashed', () => page.$('[id="message:m1"].wp-flash'))

  // a quote of the reader's own message names them as the chat does
  await select(page, message('m2'), 'ship it')
  await becomes(() => pill(page), 'Quote')
  await page.click(PILL)
  await page.fill(`${COMPOSER} textarea`, 'done')
  await page.press(`${COMPOSER} textarea`, 'Enter')
  await until('its from', () => page.$('.wp-chat-from:text("↩ from you")'))

  // elsewhere such a link stays a link: in the middle of a message
  proj.cli('append', '--pad', 'q', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: 'See [from](#message:m1) above.' }))
  await until('the agent\'s', () => page.$('.wp-chat-bubble a[href="#message:m1"]:text-is("from")'))
  await still()
  assert.deepEqual(errors, [])
})

test('Quote in a docked chat: the pill and the composer over it, the message sent there', { timeout: 60000 }, async t => {
  const proj = await project({ pages: { q: PAGE }, files: { '.workpad/events.ndjson': EVENTS } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(`${proj.url('q')}?dock=chat:talk`)
  const docked = '.wp-chat-window[data-wp-docked]:popover-open'
  await page.waitForSelector(`${docked} ${message('m1')}`)
  await page.waitForSelector(PILL, { state: 'attached' })
  await select(page, `${docked} ${message('m1')}`, 'moved the sort')
  await becomes(() => pill(page), 'Quote')
  await becomes(() => page.$eval(PILL, b => b.matches(':popover-open')), true, 'in the top layer')
  // drawn over the docked chat: what is at the pill's middle is the pill
  await becomes(
    () =>
      page.$eval(PILL, b => {
        const r = b.getBoundingClientRect()
        return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
      }),
    true,
  )
  await page.click(PILL)
  await page.waitForSelector(`${COMPOSER}:popover-open`)
  await page.fill(`${COMPOSER} textarea`, 'ok')
  await page.press(`${COMPOSER} textarea`, 'Enter')
  const sent = await until('sent', () => proj.events().find(e => e.type === 'chat:message' && e.from !== 'cli' && e.id !== 'm2'))
  assert.equal(sent.data.text, '> moved the sort\n[from](#message:m1)\n\nok')
  await becomes(() => page.$eval(COMPOSER, c => c.matches(':popover-open') || c.hasAttribute('popover')), false, 'out of the top layer')
  assert.deepEqual(errors, [])
})
