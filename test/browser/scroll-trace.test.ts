// The scroll trace (src/client/trace.ts) on a pad with a grown chat: the reader sends a message,
// then an agent's message comes in. Every move of the scroll is claimed by the code that made it
// (no move of more than a pixel the browser made on its own), the trace names the writers that
// keep the reader's place, and the server keeps what the tab sent for `workpad trace`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { becomes, browser, project, still, until } from './project.ts'
import { formatTrace, type TraceLine } from '../../src/trace.ts'
import type { ScrollRecord } from '../../src/client/trace.ts'

const filler = Array.from({ length: 20 }, (_, i) => `Paragraph ${i} of the pad, a line to read.`).join('\n\n')
const PAD = `# P\n\n${filler}\n\n:::chat{name=talk height=auto}\n:::\n\n${filler}\n`

/** How many records the tab's trace has had. */
const total = (page: Page) => page.evaluate(() => (window as any).__wpScrollTrace?.total ?? 0)
/** The records since the `from`th. */
const since = (page: Page, from: number): Promise<ScrollRecord[]> =>
  page.evaluate(from => {
    const s = (window as any).__wpScrollTrace
    const out = []
    for (let i = from; i < s.total; i++) out.push(s.ring[i % s.ring.length])
    return out
  }, from)

/** The moves no code claimed, of more than a pixel, that the browser made (not the reader). */
const unclaimed = (records: ScrollRecord[]) =>
  records.filter(r => !r.claimed && r.who === 'browser' && Math.abs(r.to - (r.from ?? r.to)) > 1)

/** Two claimed moves of the page in opposite directions within 100 ms: corrections fighting. */
const fights = (records: ScrollRecord[]) => {
  const page = records.filter(r => r.scroller === 'window' && r.from != null)
  return page.filter((r, i) => {
    const before = page[i - 1]
    return before && r.t - before.t < 100 && Math.sign(r.to - r.from!) * Math.sign(before.to - before.from!) < 0
  })
}

const printed = (records: ScrollRecord[]) => formatTrace(records.map(r => ({ ...r, tab: 'test', ua: '' }) as TraceLine))

test('sending in a grown chat and a message coming in: every scroll move is claimed', { timeout: 120000 }, async t => {
  const proj = await project({ pages: { p: PAD } })
  const { browser: b, page, errors } = await browser()
  t.after(async () => {
    await b.close()
    await proj.close()
  })
  proj.cliAll(
    Array.from({ length: 15 }, (_, i) => [
      'append', '--pad', 'p', '--type', 'chat:message',
      '--data', JSON.stringify({ chat: 'talk', text: `Message ${i}: a line or two from the agent, to make the chat tall.` }),
    ]),
  )
  await page.setViewportSize({ width: 1000, height: 800 })
  await page.goto(proj.url('p'))
  const win = page.locator('.wp-chat-window[data-chat=talk]')
  const messages = () => win.locator('.wp-chat-message').count()
  await until('its messages', async () => (await messages()) === 15 || null)
  const box = win.locator('.wp-chat-input textarea')
  // the reader at the chat's end: its box a little below the middle of the view
  await box.evaluate(el => scrollTo({ top: el.getBoundingClientRect().top + scrollY - innerHeight * 0.6, behavior: 'instant' }))
  await still(500)

  // the reader sends
  let from = await total(page)
  await box.click()
  await box.fill('A message from the reader.')
  await page.keyboard.press('Enter')
  await until('their message', async () => (await messages()) === 16 || null)
  await still(1500)
  const sent = await since(page, from)
  t.diagnostic(`send:\n${printed(sent)}`)
  assert.deepEqual(unclaimed(sent), [], 'no move the browser made on its own')
  assert.deepEqual(fights(sent), [], 'no two corrections the other way within 100 ms')
  assert.ok(
    sent.some(r => r.claimed && ['chat.keepPage', 'place.keep'].includes(r.who)),
    `the page kept the chat's end: ${sent.map(r => r.who).join(', ') || 'no moves'}`,
  )

  // an agent's message comes in
  from = await total(page)
  proj.cli('append', '--pad', 'p', '--type', 'chat:message', '--data', JSON.stringify({ chat: 'talk', text: 'An answer.\n\nIn two paragraphs.' }))
  await until('the answer', async () => (await messages()) === 17 || null)
  await still(1500)
  const came = await since(page, from)
  t.diagnostic(`message in:\n${printed(came)}`)
  assert.deepEqual(unclaimed(came), [], 'no move the browser made on its own')
  assert.deepEqual(fights(came), [], 'no two corrections the other way within 100 ms')
  assert.ok(
    came.some(r => r.claimed && ['chat.keepPage', 'place.keep'].includes(r.who)),
    `the page kept the reader's place: ${came.map(r => r.who).join(', ') || 'no moves'}`,
  )
  assert.ok(came.some(r => r.trigger?.startsWith('message added chat:talk')), 'the message is the trigger')

  // the server has what the tab sent, for `workpad trace`
  await becomes(
    () => proj.cli('trace', 'p', '--json').trim().split('\n').filter(Boolean).map(l => JSON.parse(l).who).includes('chat.keepPage') ||
      proj.cli('trace', 'p').includes('place.keep'),
    true,
    'the log has the moves',
  )
  assert.match(proj.cli('trace', 'p'), /message added chat:talk/)
  assert.deepEqual(errors, [])
})
